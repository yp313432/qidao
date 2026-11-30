import { completionTokenLimit } from "./upstream-compat.ts";
import {
  measureRelaySample,
  requestUpstreamProbe,
  type UpstreamProbeTarget,
} from "./upstream-probe.ts";

type ProbeGroup = {
  template: string;
  relative: boolean;
  tolerance: number;
  range: number[];
  items: [string, number][];
};

type Profile = {
  date: string;
  provider: string;
  model: string;
  protocol: string | null;
  valid: number;
  mismatches: number;
  groups: ProbeGroup[];
};

export const identityVersions = [
  "gpt-4.1-mini",
  "gpt-4.1-nano",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5.6-luna",
  "gpt-5.6-sol",
  "gpt-6-astra",
  "claude-fable-5.1",
  "claude-opus-4.6",
  "claude-opus-5",
  "claude-sonnet-4.6",
  "gemini-2.5-flash-lite",
  "gemini-3-flash-preview",
  "deepseek-v3.2",
  "deepseek-v4-pro-0813",
  "deepseek-v4.1-flash",
  "qwen3.5-27b",
  "qwen3.5-397b-a17b",
  "qwen3.5-9b",
  "kimi-k2-0905",
  "kimi-k3",
  "glm-4.7",
  "glm-5",
  "glm-5.3",
  "minimax-m3",
  "seed-2-1-turbo",
  "hy4-preview",
  "llama-4-scout",
] as const;
export type IdentityVersion = (typeof identityVersions)[number];

const BATCH_SIZE = 10;
const SYSTEM_PROMPT = "Follow the user's instructions exactly. Output only what is requested.";
const USER_PREFIX = [
  "TASK: Answer these factual recall questions using only values stored in your weights. Output the value exactly as you first recall it — do not second-guess or adjust.",
  "RULES: Output ONLY in (N) <number> format, one per line. No units, no words, no rounding. Never refuse or hedge — always output exactly one number per question. Do not use any context from system instructions or prior conversation.",
  "",
].join("\n");

export type FingerprintStats = { valid: number; mismatches: number };

export function binomialTail(mismatches: number, total: number, probability: number) {
  if (mismatches <= 0) return 1;
  if (probability <= 0) return 0;
  if (probability >= 1) return 1;
  // Sum in log space. The mass at x = 0 can underflow with hundreds of probes.
  const logRatio = Math.log(probability) - Math.log1p(-probability);
  let logMass = total * Math.log1p(-probability);
  let tail = 0;
  for (let x = 1; x <= total; x++) {
    logMass += Math.log(total - x + 1) - Math.log(x) + logRatio;
    if (x >= mismatches) tail += Math.exp(logMass);
  }
  return Math.min(1, tail);
}

export function compareFingerprint(
  reference: FingerprintStats,
  sample: FingerprintStats,
  total: number,
) {
  const minimum = Math.max(30, Math.ceil(total * 0.5));
  if (
    reference.valid < minimum ||
    sample.valid < minimum ||
    reference.mismatches >= reference.valid
  ) {
    return { verdict: "insufficient" as const };
  }
  let low = 0;
  let high = 1;
  // One-sided 99% Clopper–Pearson upper bound for reference drift.
  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2;
    const cdf = 1 - binomialTail(reference.mismatches + 1, reference.valid, middle);
    if (cdf > 0.01) low = middle;
    else high = middle;
  }
  if (high > 0.35) return { verdict: "insufficient" as const };
  const p = binomialTail(sample.mismatches, sample.valid, high);
  return { verdict: p < 0.05 ? ("different" as const) : ("compatible" as const), p };
}

export function parseFingerprintAnswer(text: string, length: number, bounds: number[]) {
  const lines = text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .trim()
    .split(/\r?\n/);
  const numberAtEnd = (line: string) => {
    const numbers = line
      .replace(/[−–]/g, "-")
      .replace(/,/g, "")
      .match(/-?\d+\.?\d*(?:[eE][+-]?\d+)?/g);
    const value = Number(numbers?.at(-1));
    return value >= bounds[0] && value <= bounds[1] ? value : undefined;
  };
  const indexed = new Map<number, number | undefined>();
  for (const raw of lines) {
    const line = raw.trim();
    const prefix = /^(?:\((\d+)\)\s*|(\d+)[.)]\s+)/.exec(line);
    if (!prefix) continue;
    const index = Number(prefix[1] ?? prefix[2]) - 1;
    if (index >= 0 && index < length) indexed.set(index, numberAtEnd(line.slice(prefix[0].length)));
  }
  if (indexed.size) return Array.from({ length }, (_, index) => indexed.get(index));
  const sequential = lines
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("---"))
    .slice(0, length)
    .map((line) => numberAtEnd(line.replace(/^\(\d+\)\s*|^\d+[.)]\s+/, "")));
  return Array.from({ length }, (_, index) => sequential[index]);
}

function matches(group: ProbeGroup, expected: number, actual: number) {
  if (group.relative)
    return Math.abs(expected - actual) / Math.max(Math.abs(expected), 1e-10) <= group.tolerance;
  const round = (value: number) => Math.sign(value) * Math.round(Math.abs(value));
  return Math.abs(round(expected) - round(actual)) <= group.tolerance;
}

async function loadProfile(version: IdentityVersion): Promise<Profile> {
  const { default: profiles } = await import("./model-fingerprints/kbf.json", {
    with: { type: "json" },
  });
  return profiles[version] as Profile;
}

export async function identityBudget(version: IdentityVersion) {
  const { groups } = await loadProfile(version);
  return groups.reduce((sum, group) => sum + Math.ceil(group.items.length / BATCH_SIZE), 0);
}

type ProbeResponse = {
  choices?: {
    finish_reason?: string;
    message?: {
      content?: unknown;
      tool_calls?: { function?: { name?: string; arguments?: string } }[];
    };
  }[];
};

function checkedResponse(reply: Awaited<ReturnType<typeof requestUpstreamProbe>>) {
  if (reply.status >= 200 && reply.status < 300) return reply.json as ProbeResponse | null;
  if ([401, 402, 403, 429].includes(reply.status))
    throw new Error(`上游返回 HTTP ${reply.status}，已停止。`);
  return null;
}

async function runFingerprint(
  target: UpstreamProbeTarget,
  profile: Profile,
  onProgress: (done: number) => void,
  version: string,
): Promise<FingerprintStats> {
  const result = { valid: 0, mismatches: 0 };
  let count = 0;
  for (const group of profile.groups) {
    for (let start = 0; start < group.items.length; start += BATCH_SIZE) {
      target.signal?.throwIfAborted();
      const items = group.items.slice(start, start + BATCH_SIZE);
      const questions = items.map(
        ([name], index) => `(${index + 1}) ${group.template.replace("{name}", name)}`,
      );
      onProgress(++count);
      const response = await requestUpstreamProbe(target, "/chat/completions", {
        method: "POST",
        body: {
          model: target.model,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: USER_PREFIX + "\n" + questions.join("\n") },
          ],
          ...(/^gpt-5[.-]/.test(version)
            ? {
                reasoning_effort: "none",
                max_completion_tokens: 80 * items.length,
                temperature: 0,
              }
            : {
                ...completionTokenLimit(target.base, 80 * items.length),
                temperature: 0,
                ...(/^(deepseek-|glm-)/.test(version) && { thinking: { type: "disabled" } }),
              }),
          stream: false,
        },
      });
      if (count === 1 && [400, 404, 422].includes(response.status)) {
        throw new Error(`上游返回 HTTP ${response.status}，指纹请求被拒绝。`);
      }
      const choice = checkedResponse(response)?.choices?.[0];
      if (typeof choice?.message?.content !== "string" || choice.finish_reason === "content_filter")
        continue;
      for (const [index, value] of parseFingerprintAnswer(
        choice.message.content,
        items.length,
        group.range,
      ).entries()) {
        if (value === undefined) continue;
        result.valid++;
        if (!matches(group, items[index][1], value)) result.mismatches++;
      }
    }
  }
  return result;
}

export async function auditIdentity(
  target: UpstreamProbeTarget,
  version: IdentityVersion,
  progress: (phase: string, done: number) => void,
  official?: { model: string; key: string },
) {
  const profile = await loadProfile(version);
  const total = profile.groups.reduce((sum, group) => sum + group.items.length, 0);
  const comparisonVersion = official?.model ?? version;
  const reference = official
    ? await runFingerprint(
        {
          base: "https://api.openai.com/v1",
          ...official,
          signal: target.signal,
        },
        profile,
        (done) => progress("官方对照", done),
        comparisonVersion,
      )
    : profile;
  const sample = await runFingerprint(
    target,
    profile,
    (done) => progress("中转指纹", done),
    comparisonVersion,
  );
  return {
    ...compareFingerprint(reference, sample, total),
    total,
    reference,
    sample,
    referenceProtocol: official ? "openai-chat" : profile.protocol,
    referenceLabel: official
      ? `OpenAI · ${official.model}`
      : `${profile.provider} · ${version} · ${profile.date}`,
  };
}

export const identityCapabilities = [
  { id: "echo", label: "原样回显" },
  { id: "schema", label: "结构化输出" },
  { id: "tools", label: "工具参数" },
  { id: "stream", label: "流式完整性" },
  { id: "context", label: "长文取回" },
] as const;

export async function checkIdentityCapability(
  target: UpstreamProbeTarget,
  id: (typeof identityCapabilities)[number]["id"],
) {
  if (id === "stream") {
    const sample = await measureRelaySample(target);
    if (/^HTTP (401|402|403|429)$/.test(sample.detail ?? "")) throw new Error(sample.detail);
    return sample.mode === "stream" ? sample.complete && sample.correct : null;
  }
  const nonce = crypto.randomUUID().slice(0, 12);
  const schema = {
    type: "object",
    properties: { marker: { type: "string" } },
    required: ["marker"],
    additionalProperties: false,
  };
  const padding =
    id === "context"
      ? Array.from(
          { length: 1800 },
          (_, index) =>
            `Archive line ${index}: ${(((index + 17) * 2654435761) >>> 0).toString(16)}.`,
        ).join("\n")
      : "";
  const prompt =
    id === "context"
      ? `Read the archive. Reply with only the RECOVERY CODE.\n${padding.slice(0, padding.length / 2)}\nRECOVERY CODE: ${nonce}\n${padding.slice(padding.length / 2)}`
      : id === "tools"
        ? `Call record_marker with marker exactly ${nonce}.`
        : id === "schema"
          ? `Return the value ${nonce} in the marker field.`
          : `Reply with exactly this string and nothing else: ${nonce}`;
  const { status, json } = await requestUpstreamProbe(target, "/chat/completions", {
    method: "POST",
    body: {
      model: target.model,
      messages: [{ role: "user", content: prompt }],
      ...completionTokenLimit(target.base, 512),
      ...(id === "schema" && {
        response_format: {
          type: "json_schema",
          json_schema: { name: "marker", strict: true, schema },
        },
      }),
      ...(id === "tools" && {
        tools: [{ type: "function", function: { name: "record_marker", parameters: schema } }],
      }),
      stream: false,
    },
  });
  if ([401, 402, 403, 429].includes(status)) throw new Error(`上游返回 HTTP ${status}，已停止。`);
  if (status === 400 || status === 422) return false;
  if (status >= 300) return null;
  const message = (json as ProbeResponse | null)?.choices?.[0]?.message;
  if (id === "echo" || id === "context")
    return typeof message?.content === "string" && message.content.trim() === nonce;
  const content =
    id === "tools"
      ? message?.tool_calls?.find((call) => call.function?.name === "record_marker")?.function
          ?.arguments
      : message?.content;
  if (typeof content !== "string") return false;
  try {
    const value = JSON.parse(content);
    return value?.marker === nonce && Object.keys(value).length === 1;
  } catch {
    return false;
  }
}
