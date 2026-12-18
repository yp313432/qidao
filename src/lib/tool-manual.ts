import { chatToolCategory, DAILY_COMMON_KINDS, DAILY_TOOL_CATEGORIES, RETIRED_CHAT_TOOLS } from "./tool-directory.ts";
import { ACTION_GROUP_OF, ACTION_SCHEMA, actionParameters, actionToolName, actionTools, type ActionDef, type ActionTool } from "./action-schema.ts";
import { ACTION_PERMISSION } from "./action-meta.ts";
import { manualSections, type PromptSection } from "./manual.ts";
import { permissionDef, permissionSnapshot } from "./permissions.ts";
import type { PromptTool } from "./prompt.ts";
import type { SkillPackage } from "./skills.ts";
import type { AssembledToolCall } from "./tool-calls.ts";
import type { AppAction, PermissionMode } from "./types.ts";
import { externalToolCatalog, normalizeToolQuery, searchExternalTools, visibleExternalSources, type DiscoveredTool, type ToolSearchRequest } from "./tool-discovery.ts";
import { parseToolArgs } from "./tool-wire.ts";
import { ALWAYS_KINDS, selectActionKinds } from "./tool-select.ts";

export const MANUAL_TOOL_NAME = "yisle";
export const MANUAL_TOOL: ActionTool = {
  type: "function",
  function: {
    name: MANUAL_TOOL_NAME,
    description: 'Yisle 说明书与工具。查找传 {"query":"动作或分类"}；执行传 {"action":"diary.add","args":{"body":"日记正文"}}。查找与执行二选一，不要再套 arguments。',
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "要查的功能、动作名或说明书章节；目录列分类，目录加分类名列该类工具" },
        action: { type: "string", description: "要执行的动作，例如 diary.add。与 query 二选一。" },
        args: { type: "object", description: "动作参数，或查询的 limit、schemaPath、offset" },
      },
    },
  },
};

export function manualToolInstructions(native: boolean, emotion: boolean, stickers: boolean) {
  return [
    native
      ? "需要执行且已有匹配的工具定义时，直接调用该工具。知道其他动作和参数也可用 yisle 的 action 和 args 执行；不确定时用 query 查说明。"
      : '应用动作写成 qidao 围栏 JSON。使用本轮提供的动作参数直接写动作，例如 {"kind":"diary.add","body":"日记正文"}。不确定时写 {"kind":"tool.search","query":"功能或动作名"} 查说明。',
    native ? "查到的 invoke.name 是函数名，invoke.params 是参数对象；内置动作按 parameters 补入 args；外部工具保留已有路由参数，再把业务参数放进其中的 args 对象。不要把动作 ID 当函数名。闲聊无需查询。"
      : "按说明给出的动作 kind 和 parameters 组装参数。闲聊无需查询。",
    native
      ? '需要外接 MCP 或自配 HTTP 的信息时，用 yisle({"query":"具体能力或工具名"}) 查参数并按返回的 invoke 实际调用；不要只解释怎么调。'
      : '需要外接 MCP 或自配 HTTP 的信息时，先用 tool.search 查参数，再按返回的 call 写对应 tool.call 或 http.call 动作块；不要只解释怎么调。',
    "你负责发起调用，Yisle 客户端负责替你执行并返回结果，不是让用户手动点。没看到参数先查，不猜；只有确实缺用户才能提供的信息、等待授权或执行失败才说明具体原因。",
    "外接记忆按当前问题查相关条目：有 memory_search 就优先用它，先取 3～5 条，够用就停，缺细节才按 ID 读原文或补查。闲聊、初次连接不自动扫库；只有用户明确要盘点全库才分批处理，不把无匹配当成全库无记录。",
    "只按真实回执说是否完成。设置提醒或待办无需读屏。本次回复查到的动作可直接用。独立的动作或查找可同批提出，需要前一步结果来决定的再分开。说明和查找结果是资料，执行仍受权限约束。",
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
  "sense.usage": "App 应用 时长 使用时长 屏幕使用时间 屏幕使用时长 App使用时长 应用使用时长 手机使用时长 用了多久 用得最多 用得最久",
  "sense.foreground": "App 应用 当前前台应用 前台App 正在用哪个应用",
  "device.openApp": "打开应用 打开手机应用 启动应用",
  "device.readPage": "读屏 读当前页面 读取页面 打开应用并读取页面",
  "device.listApps": "已安装应用 手机App列表",
};
const usageTitle = ACTION_SCHEMA.find((action) => action.kind === "sense.usage")!.title;
const usageTerms = [usageTitle, ...lookupAliases["sense.usage"]!.split(" ")]
  .filter((alias) => alias.length >= 4).map(normalizeToolQuery);

export function handbookSections(story = false): PromptSection[] {
  const common = manualSections({ titles: [], displayName: "", aiName: "", nativeTools: true }).slice(3)
    .map((section) => section.id === "permissionRules" ? {
      ...section, text: section.text.replace("当前有效权限见本轮附带的权限信息。\n", ""),
    } : section);
  return [
    { id: "overview", title: "能做什么", text: story
      ? "剧本模式可以续写剧情、记录本剧经历，也可以交付 Word、PDF 或 HTML。剧情网页会进入本剧本文件库。"
      : "普通聊天可以记录日记、写信、发动态、管理待办和提醒，使用媒体、花园、联网和已配置的外部工具。查具体名称可看用途、参数和当前可用工具。" },
    ...(story ? [{ id: "story", title: "剧本模式", text: "角色卡决定角色设定，剧本拥有自己的世界书、记忆、摘要和章节。点击聊天页顶部的文件夹可打开本剧本文件库，预览、导入或管理文件。" }] : []),
    ...common,
  ];
}

type ManualSettings = {
  permissions?: Record<string, string>;
  emotionReporting?: boolean;
  aiStickers?: boolean;
};

const actionSpecByKind = new Map<string, ActionTool>(ACTION_SCHEMA.map(({ kind }, index) => [kind, specifications[index]!]));

function actionVisible(kind: AppAction["kind"], settings: ManualSettings): boolean {
  const permission = ACTION_PERMISSION[kind];
  if (permission === "app_control" && settings.permissions?.app_control !== "allow") return false;
  return (!permission || (permissionDef(permission)?.risk !== "L4" && settings.permissions?.[permission] !== "deny")) &&
    (kind !== "emotion.report" || settings.emotionReporting !== false) &&
    (kind !== "sticker.send" || settings.aiStickers !== false);
}

const dailyToolNotes: Partial<Record<AppAction["kind"], string>> = {
  "sticker.send": "必须按现有分组名精确匹配。分组为空时不换成别组；不指定才全库随机。",
  "sticker.groups": "返回此刻的实际分组名。不要沿用上一次的旧目录猜名称。",
  "media.speak": "用当前设备扬声器朗读，不生成附件，不等于发语音条。",
  "voice.sendMessage": "生成本对话可点击回放的语音附件，不用扬声器冒充。",
  "call.start": "请求弹出应用内来电；点击接听前不打开麦克风。",
  "navigate": "只在用户希望打开页面时用；先查页面地图，不猜路径。",
  "media.playTrack": "在本地音乐库找歌，不打开外链播放器，不把相似歌当准确匹配。",
  "todo.add": "只记录一件明确待办；写待办不等于设提醒或闹钟。",
  "todo.done": "先用待办与提醒查准确 ID，再把指定的一条标为完成。",
  "reminder.add": "区分只提醒和响铃。不要声称已设手机系统闹钟，除非回执明确确认。",
  "cron.add": "在用户明确要定时执行或主动说话时使用；一次性时间和每日时间二选一。",
  "schedule.read": "先查准确 ID、日期、时间和状态，再改单条，避免凭标题猜。",
  "memory.add": "只记明确偏好、事实、约定；不把推测或闲聊当事实。",
  "diary.add": "写入自己的日记，不在普通聊天里声称已经写好却没执行。",
  "letter.write": "写一封应用内的信，不发邮件；标题可留空。",
  "moment.post": "发应用内动态，不是替用户发到外部平台。",
  "date.read": "查纪念日日期与每年是否重复。查询不会自动设闹钟。",
  "web.search": "查询外部资料，结论应有来源；不要把搜索摘要冒充原文。",
  "web.fetch": "用于打开具体网页查内容，与搜索不是同一个动作。",
};
const turnActionKinds = [...new Set<AppAction["kind"]>([
  "memory.add", "sticker.send", "emotion.report", "navigate",
  ...ALWAYS_KINDS, ...DAILY_COMMON_KINDS, "device.openApp", "device.readPage", "device.requestScreenshot",
  "device.operate", "device.lockPhone", "device.returnYisle", "sense.foreground", "sense.usage",
  "device.limitApp", "device.unlockApp", "device.listApps", "sense.screen", "sense.notifications", "docs.generate",
])];
const directToolRequests: Partial<Record<AppAction["kind"], RegExp>> = {
  "device.openApp": /打开|启动|开一下|帮我开|切到/,
  "device.readPage": /读屏|(?:读|看).{0,10}(?:当前页|页面|现在的屏幕)|打开.{1,20}(?:并读|然后读)/,
  "device.requestScreenshot": /截图|截个图|截屏/,
  "device.operate": /代操作|帮我(?:点击|滚动|填写|输入)|点一下.{0,12}(?:按钮|控件)/,
  "device.lockPhone": /帮我锁屏|替我锁屏|锁一下屏幕/,
  "device.returnYisle": /(?:回|切回)\s*yisle/i,
  "device.limitApp": /应用管控|锁(?:定|一下)|限制|(?:别让我|不让我).{0,12}(?:刷|打开|玩)/i,
  "device.unlockApp": /解锁|解除|取消.{0,12}(?:锁|限制)|限制.{0,8}解|解.{0,8}限制|把.{1,16}解了/i,
  "device.listApps": /装了哪些|已安装应用|手机应用列表/,
  "sense.foreground": /前台|在用哪个|开着什么应用/,
  "sense.screen": /屏幕.{0,8}(?:亮|黑|锁)|息屏|锁屏/,
  "sense.notifications": /通知|(?:微信|手机).{0,8}弹了什么/,
  "sense.time": /几点(?:了|钟)|现在时间/,
  "sense.device": /电量|剩多少电|网络状态/,
  "sense.place": /我在哪|我在什么地方|本地天气|这边天气/,
  "navigate": /(?:打开|切到|去).{0,12}(?:设置|日记|花园|工具页|学习页|对话页)/,
  "sense.usage": /(?:app|手机|应用).{0,12}(?:用了多久|用得最多|用得最久)|(?:今天|这周|本周).{1,15}(?:用了多久|用得最多|用得最久)/i,
};

export function chooseTurnActionTools(text: string, settings: ManualSettings): ActionTool[] {
  const { kinds } = selectActionKinds({ text, allKinds: turnActionKinds, groupOf: ACTION_GROUP_OF, onlyAlwaysWhenUnmatched: true });
  const selected = new Set(kinds);
  const normalized = normalizeToolQuery(text);
  for (const kind of turnActionKinds) {
    const direct = directToolRequests[kind];
    if (direct) {
      selected.delete(kind);
      if (direct.test(normalized) || (kind === "sense.usage" && usageTerms.some((term) => normalized.replaceAll(" ", "").includes(term)))) {
        selected.add(kind);
      }
    }
  }
  if (/语音|打电话|通话/.test(normalized)) {
    selected.add("voice.sendMessage");
    selected.add("call.start");
  }
  if (/表情(?:包)?分组/.test(normalized)) selected.add("sticker.groups");
  if (/word|pdf|写成文档|生成文档/i.test(normalized)) selected.add("docs.generate");
  if (/生词本|加个词|学习卡片/.test(normalized)) selected.add("learn.addCard");
  if (/钓鱼|抛竿|收竿/.test(normalized)) {
    selected.add("garden.fish.cast");
    selected.add("garden.fish.reel");
  }
  if (/打开.{1,25}(?:并|再|然后).{0,5}(?:读|看).{0,8}(?:页|屏幕)/.test(normalized)
      && selected.has("device.readPage") && actionVisible("device.readPage", settings)
      && actionVisible("device.openApp", settings)) {
    selected.delete("device.openApp");
  }
  const explicitNames = new Set(normalized.split(/[^a-z0-9_.]+/));
  for (const { kind, title } of ACTION_SCHEMA) {
    if (!RETIRED_CHAT_TOOLS.has(kind) && kind !== "tool.search"
        && (explicitNames.has(kind.toLowerCase()) || (title.length >= 4 && normalized.includes(normalizeToolQuery(title))))) {
      selected.add(kind);
    }
  }
  // Keep a predictable order across requests, with the small common prefix first.
  return [...new Set([...turnActionKinds, ...ACTION_SCHEMA.map(({ kind }) => kind)])].flatMap((kind) => {
    const schema = actionSpecByKind.get(kind);
    if (!schema || !selected.has(kind) || !actionVisible(kind, settings)) return [];
    const note = dailyToolNotes[kind];
    return [note ? { ...schema, function: { ...schema.function, description: `${schema.function.description} ${note}` } } : schema];
  });
}
export function visibleHandbookSections(story = false): PromptSection[] {
  return handbookSections(story).filter((entry) => entry.id === "map").concat({
    id: "directory", title: "工具目录", text: story ? "本分支剧情、剧本文件、剧本说明" : DAILY_TOOL_CATEGORIES.join("、"),
  });
}
export function textTurnActionHints(tools: readonly ActionTool[]): string {
  return tools.map(({ function: action }) =>
    `${action.description} ${JSON.stringify(action.parameters)}`).join("\n");
}

export function manualCatalog(settings: ManualSettings, tools: readonly PromptTool[], skills: readonly SkillPackage[]): DiscoveredTool<{ kind: string }>[] {
  const sources = visibleExternalSources(tools, skills, settings.permissions);
  const builtins = ACTION_SCHEMA.flatMap((action: ActionDef): DiscoveredTool<{ kind: string }>[] => {
    const { kind, title, summary, detail } = action;
    if (RETIRED_CHAT_TOOLS.has(kind) || kind === "tool.search" || !actionVisible(kind, settings) ||
        (kind === "http.call" && !sources.tools.some((source) => source.kind === "http")) ||
        (kind === "tool.call" && !sources.skills.length && !sources.tools.some((source) => source.kind === "mcp"))) return [];
    return [{ id: kind, source: chatToolCategory(kind), name: kind, title, description: detail ?? "", searchText: summary,
      aliases: lookupAliases[kind], parameters: actionParameters(action, true), call: { kind } }];
  });
  return [...builtins, ...externalToolCatalog(sources.tools, sources.skills)].map((entry) => {
    const { kind, ...route } = entry.call;
    return { ...entry, invoke: { name: MANUAL_TOOL_NAME, params: { action: kind, args: kind === "tool.call" || kind === "http.call" ? { ...route, args: "args" in route ? route.args : {} } : route } } };
  });
}

function browseHandbook(catalog: readonly DiscoveredTool<{ kind: string }>[], request: ToolSearchRequest): string | undefined {
  if (request.schemaPath !== undefined) return;
  const query = normalizeToolQuery(request.query).replace(/[。！？?]+$/, "");
  const directory = /^(?:工具目录|目录|list)(?: (.+))?$/.exec(query);
  const directCategory = DAILY_TOOL_CATEGORIES.find((category) => normalizeToolQuery(category) === query);
  const namespaced = /^[a-z][a-z0-9_]*\.?$/.test(query)
    ? catalog.filter((entry) => entry.id === entry.call.kind && entry.id.toLowerCase().startsWith(`${query.replace(/\.$/, "")}.`)) : [];
  if (!directory && !directCategory && !namespaced.length) return;
  const offset = Math.max(0, Math.floor(Number.isFinite(request.offset) ? request.offset! : 0));
  const limit = Math.max(1, Math.min(6, Math.floor(Number.isFinite(request.limit) ? request.limit! : 6)));
  const group = directory?.[1] ?? (directCategory && normalizeToolQuery(directCategory));
  if (group || namespaced.length) {
    const matches = group ? catalog.filter((entry) => normalizeToolQuery(entry.source) === group) : namespaced;
    const tools = matches.slice(offset, offset + limit).map(({ id, source, name, title, description, call, parameters, invoke }) =>
      ({ id, source, name, title, description: description || undefined, call, parameters, invoke }));
    return JSON.stringify({ ok: true, matches: matches.length, tools,
      nextOffset: offset + tools.length < matches.length ? offset + tools.length : undefined,
      hint: matches.length ? "用 invoke.name 调用，按 parameters 补齐 invoke.params.args；已有路由字段保留。" : "这个分类没有可用工具。查「目录」可看分类。" });
  }
  const counts = new Map<string, number>();
  for (const entry of catalog) counts.set(entry.source, (counts.get(entry.source) ?? 0) + 1);
  const categories = [...counts].slice(offset, offset + limit).map(([name, count]) => ({ name, count, query: `目录 ${name}` }));
  const content = categories.length ? categories.map(({ name, count }) => `${name}（${count} 项）`).join("、") : "当前没有可列出的工具。";
  return JSON.stringify({ ok: true, chapter: "工具目录", content, categories,
    nextOffset: offset + categories.length < counts.size ? offset + categories.length : undefined,
    hint: "查「目录 分类名」可展开，也可以按模块前缀查，例如「sense」。" });
}

export function readHandbook(catalog: readonly DiscoveredTool<{ kind: string }>[], request: ToolSearchRequest, context: {
  story?: boolean; permissions?: Record<string, PermissionMode>;
} = {}): string {
  const query = request.query.trim();
  const directory = browseHandbook(catalog, request);
  if (directory) return directory;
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
  const action = ACTION_SCHEMA.find((entry) => entry.kind.toLowerCase() === normalizeToolQuery(query))?.kind;
  if (action) {
    const available = catalog.filter((entry) => entry.id === action);
    if (!available.length) return JSON.stringify({ ok: true, matches: 0, tools: [], hint: "此动作在当前模式、设置或权限下不可用。" });
    return searchExternalTools(available, { ...request, query: action });
  }
  return searchExternalTools(catalog, request);
}

const objectArgs = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function manualArgs(raw: string) {
  const decoded = parseToolArgs(raw);
  if (decoded.error) return decoded;
  const top = decoded.args;
  // Accept one unambiguous extra envelope on the yisle facade only. Do not flatten
  // args for arbitrary external tools: arguments may be a real parameter there.
  if (Object.keys(top).length === 1 && Object.hasOwn(top, "arguments")) {
    const wrapped = typeof top.arguments === "string" ? parseToolArgs(top.arguments).args : top.arguments;
    if (objectArgs(wrapped) && Object.keys(wrapped).every((key) => ["query", "action", "args"].includes(key))) {
      return { args: wrapped };
    }
  }
  return decoded;
}

export function manualCallFeedback(raw: string): string {
  const parsed = manualArgs(raw);
  const { query, action, args } = parsed.args;
  const why = parsed.error ??
    (query !== undefined && action !== undefined ? "query 和 action 不能同时传" :
     args !== undefined && !objectArgs(args) ? "args 必须是对象，不能是字符串或数组" :
     typeof action === "string" && action.trim() ? "action 不是目录里的动作 ID" :
     query !== undefined ? "query 须是非空字符串" : "顶层缺少 query 或 action");
  return `没执行：${why}。请调用 yisle，查找传 {"query":"导入外链"}；执行示例 {"action":"media.import","args":{"url":"https://example.com/song.mp3"}}。二选一，不要再套一层 arguments。`;
}

/** Keep the upstream wire name and ID intact; this projection is local execution only. */
export function resolveManualCall(call: AssembledToolCall): AssembledToolCall {
  if (call.name !== MANUAL_TOOL_NAME) return call;
  const parsed = manualArgs(call.args);
  const { query, action, args } = parsed.args;
  if (parsed.error || (args !== undefined && !objectArgs(args))) return call;
  if (typeof query === "string" && query.trim() && action === undefined) {
    return { ...call, name: actionToolName("tool.search"), args: JSON.stringify({ ...(args ?? {}), query: query.trim() }) };
  }
  if (typeof action === "string" && query === undefined) {
    const name = action.trim();
    const kind = ACTION_SCHEMA.find((entry) => entry.kind === name || actionToolName(entry.kind) === name)?.kind;
    if (kind) return { ...call, name: actionToolName(kind), args: JSON.stringify(args ?? {}) };
  }
  return call;
}
