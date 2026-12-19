import { estimateTokens, shortHash } from "./tokens.ts";

type CacheMessage = { role: string; content: unknown; tool_calls?: unknown; tool_call_id?: string };
type CacheStop = "attachment" | "unfinished" | "unstable-content";
type CacheBarrier = { historyMessage: number; reason: CacheStop };
export type ClaudeCacheTtl = "5m" | "1h";
export type ClaudeCacheTrace = { requestedTtl?: ClaudeCacheTtl; fixed: boolean; historyThrough?: number; stoppedAt?: CacheBarrier };
export type PromptCacheHint = { fixed: string; sessionId: string; ttl?: ClaudeCacheTtl; rolling?: { index: number; hash: string }; stoppedAt?: CacheBarrier };
const volatile = new WeakMap<object, CacheStop>();
export const markHistoryVolatile = <T extends object>(message: T, reason: CacheStop = "unstable-content") => {
  volatile.set(message, reason); return message;
};
export const historyVolatility = (message: object) => volatile.get(message);
export const isHistoryVolatile = (message: object) => volatile.has(message);

/** Only immutable image bytes in stored messages. URLs can point to changing images. */
function stableHistoryContent(message: CacheMessage): boolean {
  if (typeof message.content === "string") return true;
  return message.role === "user" && Array.isArray(message.content) && message.content.length > 0
    && message.content.every((part) => part?.type === "text" && typeof part.text === "string"
      || part?.type === "image_url" && typeof part.image_url?.url === "string"
        && /^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]/i.test(part.image_url.url));
}

function cacheTextTokens(content: unknown): number {
  if (typeof content === "string") return estimateTokens(content);
  return Array.isArray(content) ? content.reduce((tokens, part) =>
    tokens + (part?.type === "text" && typeof part.text === "string" ? estimateTokens(part.text) : 0), 0) : 0;
}

export function describeClaudeCache(points: ReadonlySet<number>, messages: readonly CacheMessage[], hint: PromptCacheHint, requestedTtl?: ClaudeCacheTtl): ClaudeCacheTrace {
  const first = messages.findIndex((m) => m.role !== "system");
  const last = [...points].find((i) => i > 0);
  return { fixed: points.has(0),
    ...(points.size && requestedTtl && { requestedTtl }),
    ...(last !== undefined && first >= 0 && { historyThrough: last - first + 1 }),
    ...(hint.stoppedAt && { stoppedAt: hint.stoppedAt }) };
}
const hash = (messages: readonly CacheMessage[], end: number) => shortHash(JSON.stringify(messages.slice(0, end + 1)));

export function usesExplicitClaudeCache(base?: string, model?: string): boolean {
  try {
    const url = new URL(base ?? "");
    return url.origin === "https://openrouter.ai" && url.pathname.replace(/\/$/, "") === "/api/v1" &&
      !url.search && !url.hash && !url.username && !url.password && /^anthropic\/claude-/i.test(model ?? "");
  } catch { return false; }
}

export function wantsClaudeCache(base?: string, model?: string, protocol?: string, preference?: boolean): boolean {
  if (preference === false) return false;
  return preference === true || protocol === "anthropic" || usesExplicitClaudeCache(base, model);
}

/** Limit selectable durations to documented routes and modern Claude model families. */
export function claudeCacheTtlRoute(base?: string, model?: string, protocol = "openai", preference?: boolean): string | undefined {
  if (!wantsClaudeCache(base, model, protocol, preference)) return;
  if (!/^(?:anthropic\/)?claude-(?:haiku|sonnet|opus|fable|mythos)-(?:4[.-][5-9]|[5-9](?:[.-]\d{1,2})?)(?=$|[-:@])/i.test(model ?? "")) return;
  try {
    const url = new URL(base ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return;
    const path = url.pathname.replace(/\/+$/, "");
    if (url.origin === "https://api.anthropic.com" && protocol === "anthropic" &&
        ["", "/v1", "/v1/messages", "/v1/models"].includes(path)) return "anthropic";
    if (["https://aihubmix.com", "https://www.aihubmix.com"].includes(url.origin) &&
        (protocol === "anthropic" ? ["", "/v1", "/v1/messages", "/v1/models"] : ["/v1"]).includes(path)) return `aihubmix:${protocol}`;
    if (url.origin === "https://openrouter.ai" && path === "/api/v1" &&
        (protocol === "anthropic" || usesExplicitClaudeCache(base, model))) return `openrouter:${protocol}`;
  } catch { /* Unknown/unverified upstream: preserve existing default. */ }
}

export function selectedClaudeCacheTtl(
  upstream: { customBaseUrl?: string; upstreamModel?: string; upstreamProtocol?: string; upstreamClaudeCache?: boolean },
  saved?: Readonly<Record<string, ClaudeCacheTtl>>,
): ClaudeCacheTtl | undefined {
  const route = claudeCacheTtlRoute(upstream.customBaseUrl, upstream.upstreamModel, upstream.upstreamProtocol, upstream.upstreamClaudeCache);
  return route ? (saved?.[route] === "1h" ? "1h" : "5m") : undefined;
}

export function claudeCacheControl(ttl?: ClaudeCacheTtl) {
  return ttl === "1h" ? { type: "ephemeral", ttl: "1h" } as const : { type: "ephemeral" } as const;
}

export function planPromptCache(messages: readonly CacheMessage[], history: readonly object[], sessionId: string, ttl?: ClaudeCacheTtl): PromptCacheHint | undefined {
  if (!sessionId || messages[0]?.role !== "system") return;
  const hint: PromptCacheHint = { fixed: hash(messages, 0), sessionId, ...(ttl && { ttl }) };
  const first = messages.findIndex((m) => m.role !== "system");
  const omitted = history.length - (messages.length - first);
  if (first < 0 || omitted < 0) return hint;
  let newestUser = messages.length - 1;
  while (newestUser >= first && messages[newestUser]?.role !== "user") newestUser--;
  let rolling = -1;
  for (let i = first; i < newestUser; i++) {
    const m = messages[i]!, raw = history[omitted + i - first];
    const reason = raw && volatile.get(raw);
    if (!raw || reason || !stableHistoryContent(m) ||
      (m.role !== "user" && m.role !== "assistant") || m.tool_calls || m.tool_call_id) {
      hint.stoppedAt = { historyMessage: i - first + 1, reason: reason ?? "unstable-content" };
      break;
    }
    if (m.role === "assistant" && typeof m.content === "string" && m.content.trim()) rolling = i;
  }
  if (rolling > 0) hint.rolling = { index: rolling, hash: hash(messages, rolling) };
  return hint;
}

function minimumClaudeTokens(model: string): number {
  // Anthropic and relays publish hyphenated IDs; some OpenAI gateways use dots.
  // Normalize just the version, not vendor route suffixes or unrelated models.
  model = (model.trim().split("/").at(-1) ?? "")
    .replace(/^claude-(\d+)-(\d+)-(haiku|sonnet|opus)(?=-|$)/i, "claude-$3-$1.$2")
    .replace(/^(claude-(?:fable|haiku|opus|sonnet)-\d+)-(\d{1,2})(?=$|[-:@])/i, "$1.$2")
    .replace(/-(?:20\d{6}|think|thinking|latest)(?=$|[:@])/i, "");
  if (/claude-(?:fable-5(?:\.1)?|opus-5(?:\.5)?|sonnet-5\.5|haiku-5\.5)(?:$|[:/@])/i.test(model)) return 512;
  if (/claude-(?:opus-4\.7|haiku-3\.5|3\.5-haiku)(?:$|[:/@])/i.test(model)) return 2048;
  if (/claude-(?:sonnet-(?:4(?:\.[56])?|5)|opus-4(?:\.1|\.8)?)(?:$|[:/@])/i.test(model)) return 1024;
  return 4096;
}

export function claudeCachePoints(messages: readonly CacheMessage[], tools: unknown, model: string, hint?: PromptCacheHint) {
  const points = new Set<number>();
  if (!hint || messages[0]?.role !== "system" ||
    typeof messages[0].content !== "string" || hash(messages, 0) !== hint.fixed) return points;
  const min = minimumClaudeTokens(model);
  let tokens = estimateTokens(Array.isArray(tools) ? JSON.stringify(tools) : "") + estimateTokens(messages[0].content);
  if (tokens >= min) points.add(0);
  const r = hint.rolling;
  if (r && Number.isInteger(r.index) && r.index > 0 && r.index < messages.length - 1 &&
    messages[r.index]?.role === "assistant" && typeof messages[r.index]?.content === "string" && hash(messages, r.index) === r.hash) {
    for (const m of messages.slice(1, r.index + 1)) tokens += cacheTextTokens(m.content);
    if (tokens >= min) points.add(r.index);
  }
  return points;
}

export function wirePromptCache<T extends CacheMessage>(messages: readonly T[], tools: unknown, base: string, model: string, hint?: PromptCacheHint, preference?: boolean, observe?: (trace: ClaudeCacheTrace) => void) {
  if (!hint || !wantsClaudeCache(base, model, "openai", preference)) return { messages };
  const points = claudeCachePoints(messages, tools, model, hint);
  const ttl = claudeCacheTtlRoute(base, model, "openai", preference) ? hint.ttl : undefined;
  observe?.(describeClaudeCache(points, messages, hint, ttl));
  return {
    messages: points.size ? messages.map((m, i) => points.has(i)
      ? { ...m, content: [{ type: "text", text: String(m.content), cache_control: claudeCacheControl(ttl) }] }
      : m) : messages,
    ...(usesExplicitClaudeCache(base, model) && /^yisle-[a-z0-9_-]{1,180}$/i.test(hint.sessionId) ? { session_id: hint.sessionId } : {}),
  };
}
