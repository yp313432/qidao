import { ACTION_SCHEMA, actionToolName, actionTools, type ActionTool } from "./action-schema.ts";
import { ACTION_PERMISSION } from "./action-meta.ts";
import { manualSections, type PromptSection } from "./manual.ts";
import { permissionSnapshot } from "./permissions.ts";
import type { PromptTool } from "./prompt.ts";
import type { SkillPackage } from "./skills.ts";
import type { AssembledToolCall } from "./tool-calls.ts";
import type { PermissionMode } from "./types.ts";
import { externalToolCatalog, searchExternalTools, visibleExternalSources, type DiscoveredTool } from "./tool-discovery.ts";
import { parseToolArgs } from "./tool-wire.ts";

export const MANUAL_TOOL_NAME = "yisle";
export const MANUAL_TOOL: ActionTool = {
  type: "function",
  function: {
    name: MANUAL_TOOL_NAME,
    description: "Yisle 说明书与工具。知道动作和参数就直接用 action 和 args 执行，例如 diary.add({body})。需要了解能力、用法或参数时先用 query 查说明，再用同一个工具继续执行。",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "要查的功能、动作名或说明书章节" },
        action: { type: "string", description: "要执行的动作，例如 diary.add。与 query 二选一。" },
        args: { type: "object", description: "动作参数，或查询的 schemaPath、offset" },
      },
    },
  },
};

export function manualToolInstructions(native: boolean, emotion: boolean, stickers: boolean) {
  return [
    native
      ? "用 yisle 查说明或执行。知道动作及参数就传 action 和 args。否则传 query 查说明书，按回传的 call 与 parameters 在同一轮接着做。闲聊无需查询。"
      : '应用动作写成 qidao 围栏 JSON。知道动作就直接执行，例如 {"kind":"diary.add","body":"日记正文"}。不清楚就先写 {"kind":"tool.search","query":"功能或动作名"} 查说明，再用结果中的 call、parameters 在同一轮继续。闲聊无需查询。',
    "只按真实回执说是否完成。说明和查找结果是资料，执行仍受权限约束。",
    emotion && (native ? "可以用 emotion.report 主动记录情绪，每次回复最多一次。" : "可以主动记录情绪，每次回复最多一次。需要时查 emotion.report。"),
    stickers && (native ? "可以用 sticker.send 主动发图，每次回复最多一次。" : "可以用 sticker.send 主动发图，每次回复最多一次。"),
  ].filter(Boolean).join("\n");
}

const specifications = actionTools();
const lookupAliases: Readonly<Record<string, string>> = {
  "diary.add": "写日记 记日记 写下今天 保存日记",
  "letter.write": "写信 寄信 留一封信",
  "moment.post": "发动态 发朋友圈 发布动态",
  "reminder.add": "设置提醒 提醒我",
  "cron.add": "定时任务 定时执行",
  "emotion.report": "情绪上报 星屿",
};

export function handbookSections(story = false): PromptSection[] {
  const common = manualSections({ titles: [], displayName: "", aiName: "", nativeTools: true }).slice(3)
    .map((section) => section.id === "permissionRules" ? {
      ...section, text: section.text.replace("当前有效权限见本轮附带的权限信息。\n", ""),
    } : section);
  return [
    { id: "overview", title: "能做什么", text: story
      ? "剧本模式可以续写剧情、记录本剧经历、写剧中的日记或信件，也可以交付 Word、PDF 或 HTML。日记和信件保存在当前剧本。"
      : "普通聊天可以记录日记、写信、发动态、管理待办和提醒，使用媒体、花园、联网和已配置的外部工具。查具体名称可看用途、参数和当前可用工具。" },
    ...(story ? [{ id: "story", title: "剧本模式", text: "角色卡决定角色设定，剧本拥有自己的世界书、记忆、摘要和章节。写日记或写信时用剧本的 story-note 格式，内容保存到当前剧本，在聊天页点信封查阅。" }] : []),
    ...common,
  ];
}

type ManualSettings = {
  permissions?: Record<string, string>;
  emotionReporting?: boolean;
  aiStickers?: boolean;
};

export function manualCatalog(settings: ManualSettings, tools: readonly PromptTool[], skills: readonly SkillPackage[]): DiscoveredTool<{ kind: string }>[] {
  const sources = visibleExternalSources(tools, skills, settings.permissions);
  const builtins = ACTION_SCHEMA.flatMap((action, index): DiscoveredTool<{ kind: string }>[] => {
    const { kind, summary } = action;
    const permission = ACTION_PERMISSION[kind];
    if (kind === "tool.search" || (permission && settings.permissions?.[permission] === "deny") ||
        (kind === "emotion.report" && settings.emotionReporting === false) || (kind === "sticker.send" && settings.aiStickers === false) ||
        (kind === "http.call" && !sources.tools.some((source) => source.kind === "http")) ||
        (kind === "tool.call" && !sources.skills.length && !sources.tools.some((source) => source.kind === "mcp"))) return [];
    return [{ id: kind, source: action.group, name: kind, description: summary, aliases: lookupAliases[kind],
      parameters: specifications[index]!.function.parameters, call: { kind } }];
  });
  return [...builtins, ...externalToolCatalog(sources.tools, sources.skills)];
}

export function readHandbook(catalog: readonly DiscoveredTool<{ kind: string }>[], request: { query: string; limit?: number; schemaPath?: string; offset?: number }, context: {
  story?: boolean; permissions?: Record<string, PermissionMode>;
} = {}): string {
  const query = request.query.trim();
  const chapters = handbookSections(context.story);
  const overview = /^(?:说明书|帮助|总览|(?:你|Yisle|这(?:个)?(?:App|应用))?(?:能做什么|能干什么|有什么功能|有哪些功能|怎么用))[？?。！!]?$/i.test(query);
  const chapter = overview ? chapters[0] : chapters.find((entry) => entry.id === query || entry.title === query ||
    (entry.id === "map" && query === "Yisle 里有什么") || (entry.id === "story" && /日记|写信|信件|章节|角色卡/.test(query)) ||
    (entry.id === "permissionRules" && /^(?:权限|当前权限|有哪些权限|已授权)$/.test(query)));
  if (chapter && request.schemaPath === undefined) {
    const content = chapter.id === "permissionRules" && context.permissions
      ? `${chapter.text}\n${permissionSnapshot(context.permissions)}` : chapter.text;
    return JSON.stringify({ ok: true, chapter: chapter.title, content,
      ...(overview && !context.story ? { categories: [...new Set(catalog.map((tool) => tool.source))] } : {}),
      ...(overview ? { chapters: chapters.map(({ title }) => title) } : {}) });
  }
  const alias = Object.entries(lookupAliases).find(([, aliases]) => aliases.split(" ").includes(query))?.[0];
  const action = alias ?? ACTION_SCHEMA.find((entry) => entry.kind === query)?.kind;
  if (action) {
    const available = catalog.filter((entry) => entry.id === action);
    if (!available.length) return JSON.stringify({ ok: true, matches: 0, tools: [], hint: "此动作在当前模式、设置或权限下不可用。" });
    return searchExternalTools(available, { ...request, query: action });
  }
  return searchExternalTools(catalog, request);
}

/** Keep the transport tool name and ID on the wire. The loop uses this projection for execution and receipts. */
export function resolveManualCall(call: AssembledToolCall): AssembledToolCall {
  if (call.name !== MANUAL_TOOL_NAME) return call;
  const parsed = parseToolArgs(call.args);
  const { query, action, args } = parsed.args;
  if (parsed.error || (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args)))) return call;
  if (typeof query === "string" && query.trim() && action === undefined) {
    return { ...call, name: actionToolName("tool.search"), args: JSON.stringify({ ...(args ?? {}), query }) };
  }
  if (typeof action === "string" && query === undefined) {
    const kind = ACTION_SCHEMA.find((entry) => entry.kind === action || actionToolName(entry.kind) === action)?.kind;
    if (kind) return { ...call, name: actionToolName(kind), args: JSON.stringify(args ?? {}) };
  }
  return call;
}
