import { traceRequest } from "./permission-trace";
import type { ActionOrigin } from "./types";
import { RETIRED_CHAT_TOOLS } from "./tool-directory";
import { makeDailyRollover } from "@/lib/chat-rollover";
import { DEFAULT_CHAT_BUDGET } from "./summary";
import { isSystemWake } from "@/lib/wake-schedule";
import { partsFor } from "@/lib/segment";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { currentStatusText } from "@/lib/ai-status";
import { kvSetRaw } from "@/lib/data/local-kv";
import { pushActionLog, pushRequestLog } from "@/lib/data/retention";
import { inferGroupId } from "@/lib/emotion-lexicon";
import { createQidaoPersistStorage } from "@/lib/idb-storage";

/**
 * 保存时给每个对话保留多少条消息的思考链（更老的思考会被丢掉）。
 * 见 partialize 里的说明：思考链是本地占用的大头，老思考没人回看。
 */
const THINKING_KEEP = 40;

// Store 更新采用不可变对象；未变化的会话不必在每次吐字/切页时重新遍历历史。
const savedConversationCache = new WeakMap<Conversation, Conversation>();
const savedListCache = new WeakMap<Conversation[], Conversation[]>();
function conversationsForStorage(conversations: Conversation[]): Conversation[] {
  const cached = savedListCache.get(conversations);
  if (cached) return cached;
  const saved = conversations.filter((c) => !c.incognito).map((c) => {
    const previous = savedConversationCache.get(c);
    if (previous) return previous;
    const next = { ...c, messages: c.messages.map((m, i) =>
      i >= c.messages.length - THINKING_KEEP || (!m.thinking && !m.reasoningContent)
        ? m : { ...m, thinking: "", reasoningContent: undefined },
    ) };
    savedConversationCache.set(c, next);
    return next;
  });
  savedListCache.set(conversations, saved);
  return saved;
}

/**
 * 申请「持久化存储」。
 *
 * 不申请的话，浏览器在磁盘紧张时**可能自己把我们的数据清掉** ——
 * 这个 App 里装的是用户的聊天记录、记忆、日记，丢了很要命。
 * 申请失败也没关系（继续用，只是没那么稳），所以不 await、不报错。
 */
if (typeof navigator !== "undefined" && navigator.storage?.persist) {
  void navigator.storage.persist().catch(() => undefined);
}
import { ACTION_PERMISSION, actionTitle } from "./action-meta";
import { DEFAULT_MCP, normalizeTools, closeMcpSession } from "./mcp";
import type { SkillPackage } from "./skills";
import { isOwnApi, QUOTA_LIMIT, QUOTA_WINDOW_MS, type ModelId } from "./models";
import { holdScreenResult } from "./screen-result";
import { defaultPermissions, permissionDef } from "./permissions";
import { kindLabel, parseMusicLink } from "./music-embed";
import { startOfDay } from "@/lib/days";
import {
  autoLinks,
  confirmMemory as confirmMem,
  fromLegacy,
  guessKind,
  reinforce,
  sweepMemories as sweepMem,
} from "@/lib/memory";
import { autoTag } from "@/lib/synonyms";
import { worldPresets } from "@/lib/world-presets";
import { DEFAULT_STICKER_GROUP, type Sticker } from "@/lib/stickers";
import type { WordCard } from "./learn-data";
import { thinkingToPrune } from "./tokens";
import { drawCards, type DrawnCard } from "@/lib/tarot";
import { dailyConversation, inStoryWindow, latestStoryChapter, makeContinuation, migrateStoryWorldBooks, resourcesAfterStoryDeletion, storyCast, storyWindowName } from "@/lib/story";
import { inheritedStoryMemories, storyContextFilter } from "@/lib/story-context";
import type {
  ActionLogEntry,
  ActivityEntry,
  AppAction,
  Attachment,
  ChatMessage,
  Conversation,
  CustomPlugin,
  DiaryEntry,
  HttpTool,
  McpServer,
  ImportantDate,
  Todo,
  MusicEmbed,
  Moment,
  Letter,
  Memory,
  MemoryKind,
  EmotionEventRecord,
  PanelId,
  PendingAction,
  PermissionId,
  PermissionMode,
  QuotaState,
  RequestLogEntry,
  SavedDoc,
  ScheduledTask,
  Story,
  StoryRole,
  StoryWorldBook,
  StoryWindow,
  Settings,
  ChatModeSettings,
  WorldEntry,
  ThemeId,
} from "./types";
import { uid } from "./utils";
import { chatModeSettings, copyChatModeSettings, migrateContextSettings } from "./chat-mode-settings";
import { MAX_HTML_CHARS } from "./file-blocks";
import { addNewStoryFiles, collectStoryFiles, storyFilesFromMessage } from "./story-files";
import { materialOf, normalizeMaterial } from "./material";
import { applyChatStyle, solidBubbleOpacity } from "./chat-style";
import { BOARD as GOBANG_BOARD, boardFull, emptyBoard, idx, inb, lineOfFive } from "./gobang";

const defaultSettings: Settings = {
  displayName: "yan",
  theme: "dawn",
  /** 材质只剩两档：纯色（在线）/ 液态（未上线）。`frost` 已下线，见 lib/material.ts */
  material: "solid",
  showThinking: true,
  saveThinking: true,
  quoteEnabled: true,
  echoEnabled: true,
  notifications: true,
  geoEnabled: false,
  quotaAlerts: true,
  /** 2026-10 起它表示「他每天写一篇日记」（不再是提醒用户）—— 默认开 */
  diaryReminders: true,
  reminderTime: "21:00",
  /**
   * 整轮预算（**系统提示词 + 工具定义 + 历史** 都算在里面）。
   *
   * 2026-10 从 6000 提到 12000：原来的口径只算历史，而系统提示词 2889 +
   * 这一轮工具 900~4000 早就把 6000 吃光了 —— 实测长对话稳在 11550 还在涨，
   * 用户却以为自己在 6000 以内。改口径的同时把默认提上来，才装得下正常对话。
   */
  contextBudget: DEFAULT_CHAT_BUDGET,
  keepRecent: 16,
  autoCompact: true,
  /* 旧记忆/旧摘要的检索（2026-11 记忆细化）：开关 + 每次最多带回多少 token */
  recallEnabled: true,
  recallBudget: 800,
  recallHop: true,
  compactAt: 80,
  thinkingKeepDays: 0,
  voiceLang: "zh-CN",
  voiceSubtitles: true,
  embedQuote: "雨落在城市的肩上，我们各自听同一首歌。",
  shiganUrl: "",
  // 自建插件（玩乐 → 插件）；内置的时感/记忆宇宙写在 lib/plugins.ts，不占这里
  customPlugins: [],
  wakeEnabled: true,
  wakeQuietStart: 1,
  wakeQuietEnd: 8,
  /*
    和风天气 —— 一次解决「知道你在哪」和「天气」两件事。
    （原来反查地名用的 OpenStreetMap 国内连不上，用户实测定位一直失败。）
    key 只存这台设备，跟自定义上游的 api key 同样的处理方式。
  */
  qweatherKey: "",
  qweatherHost: "",
  /** 缓存下来的天气文字（进"此刻的情况"和首页都用它） */
  weatherText: "",
  /** 上面那条天气是什么时候拿的 —— 太旧就不提了 */
  weatherAt: 0,
  /** 手动指定的地点（不想用自动定位时填它） */
  manualPlace: "",
  /** 当前地点的和风编号（查天气用，省一次请求） */
  geoPlaceId: "",
  /** 上面那个编号是**为哪串手填文字**查的（对不上就不敢用，见 types.ts 的说明） */
  geoPlaceFor: "",
  /** 上面那条天气是**为哪个地点查询**查的（对不上就重查） */
  weatherFor: "",
  musicImage: "",
  diaryImage: "",
  /** 朋友圈封面（仿微信那种整块背景图）；空 = 还没设过 */
  momentsCover: "",
  motion: "auto",
  splashMotion: "auto",
  chatFontSize: "normal",
  maxTokens: 0,
  voiceReplies: false,
  voiceRate: 0.95,
  voicePitch: 1,
  replyStyle: "default",
  /**
   * 分段回复的默认值（用户可调，见 `lib/segment.ts` 与设置页「说话方式」）。
   * 默认开：用户要的就是"像真人一样连发几条"；一句能说完的回复不会被切开
   * （切分只在**真的出现分隔符**或**超过"每条最多几句"**时才发生）。
   */
  segmentReply: true,
  segmentMaxParts: 0,
  segmentMaxSentences: 1,
  segmentDelayMs: 1200,
  segmentSmartDelay: true,
  segmentPacing: true,
  replyWhileBusy: true,
  aiStickers: true,
  emotionReporting: true,
  segmentCharDelayMs: 60,
  mergeSend: true,
  assistantAutoClean: true,
  /** 表情包入库自动去白底（用户要的是"表情包格式"，不是白底照片） */
  stickerRemoveWhite: true,
  /** 前台主动回应的忙碌时段和频率限制。 */
  busyUntil: 0,
  wakeMinGapMin: 40,
  wakeDailyMax: 8,
  defaultModel: "sonnet",
  customBaseUrl: "",
  customApiKey: "",
  upstreamModel: "",
  upstreamModels: [],
  // 通道默认 auto：**没测过就走文本协议**（老路子，绝不冒险）——
  // 判错要比现在多花 ~1800 token 更糟的是"一个字都回不出来"。见 lib/use-chat 的 shouldUseNativeTools。
  toolProtocol: "auto",
  // 按需注册（P3）：默认只发跟当前对话相关的动作（61 个全发每轮 ≈ 4007 token）
  toolCatalog: "auto",
  background: { image: "", blur: 24, dim: 0.15, opacity: 0.9 },
  font: "system",
  textTone: "auto",
  textColor: "#1c1917",
  planetTone: "auto",
  planetColor: "#7fa8b8",
  togetherSince: "",
  aiAvatar: "",
  userAvatar: "",
  aiName: "",
  permissions: defaultPermissions(),
};

/**
 * 示例 HTTP 工具 —— **都在浏览器里实测过能真的调通**（CORS 放行）。
 *
 * 为什么要给示例：这个面板以前是"自己填地址"，用户根本不知道该填什么
 * （原话："HTTP 工具一般是用来干嘛的？我对他不是很了解"）。给几个真能用的，
 * 一看就明白它是干什么的。
 *
 * ⚠️ 挑示例的标准很硬：**必须亲测过能读到响应**。像"抓普通网页"
 * （example.com、百度）在浏览器里会被跨域拦住 —— 网络是通的（绕开跨域能拿到
 * 不透明响应），只是对方没开 CORS。留那种示例只会让人以为工具坏了。
 *
 * 另外每条都刻意留了**可改的参数**（见 `lib/http-tools.ts` 的 `paramsOfTool`）：
 *   · 天气：网址里的 latitude / longitude → 星芒能改坐标
 *   · 搜 GitHub：网址里的 q → 星芒能改搜索词（这就是"自动搜索"能落地的那部分）
 *   · 汇率 / 一言：没留参数 → 只能按原样调（演示"参数是可选的"）
 */
export const EXAMPLE_HTTP_TOOLS: HttpTool[] = [
  {
    id: "tool_demo_weather",
    name: "示例 · 天气（可改经纬度）",
    description: "Open-Meteo 免费接口，不用 key。经纬度写在网址里，所以星芒能改坐标换城市。",
    method: "GET",
    url: "https://api.open-meteo.com/v1/forecast?latitude=31.23&longitude=121.47&current=temperature_2m,wind_speed_10m",
    headersText: "",
    body: "",
    enabled: true,
  },
  {
    id: "tool_demo_github",
    name: "示例 · 搜 GitHub 仓库",
    description: "GitHub 公开搜索接口，不用 key（有频率限制）。改 q 就能搜别的词。",
    method: "GET",
    url: "https://api.github.com/search/repositories?q=react&per_page=3",
    headersText: "Accept: application/vnd.github+json",
    body: "",
    enabled: true,
  },
  {
    id: "tool_demo_fx",
    name: "示例 · 人民币汇率",
    description: "open.er-api 免费汇率接口，不用 key。这条**没留可改参数**，所以只能按原样调。",
    method: "GET",
    url: "https://open.er-api.com/v6/latest/CNY",
    headersText: "",
    body: "",
    enabled: true,
  },
  {
    id: "tool_demo_hitokoto",
    name: "示例 · 随机一言",
    description: "一言（hitokoto）免费接口，不用 key。适合当「随口一句」的小东西。",
    method: "GET",
    url: "https://v1.hitokoto.cn/?c=d&encode=json",
    headersText: "",
    body: "",
    enabled: true,
  },
  {
    id: "tool_demo_news",
    name: "示例 · 今日新闻（免 key）",
    description: "60秒读懂世界，不用 key。返回当天 15 条新闻标题 —— 想知道「今天发生了什么」就调它。",
    method: "GET",
    url: "https://60s.viki.moe/v2/60s",
    headersText: "",
    body: "",
    enabled: true,
  },
  /*
    下面两条**默认关着**，因为要用户自己的 key。
    为什么还是放进来：这样用户拿到 key 之后只需要"改一处 + 打开开关"，
    不用去抄网址。关着的工具不会进提示词，所以模型看不到、也不会乱调。
  */
  {
    id: "tool_demo_weibohot",
    name: "示例 · 微博热搜（要填自己的 key）",
    description:
      "天行数据接口。去 tianapi.com 免费注册拿 key，把网址里的 key=test 换成你的，再打开右边开关就能用。",
    method: "GET",
    url: "https://apis.tianapi.com/weibohot/index?key=test",
    headersText: "",
    body: "",
    enabled: false,
  },
  {
    id: "tool_demo_douyinhot",
    name: "示例 · 抖音热榜（要填自己的 key）",
    description:
      "同上，天行数据的抖音热榜。抖音上的梗和热点基本都在这个榜上（同样是换 key 后打开开关）。",
    method: "GET",
    url: "https://apis.tianapi.com/douyinhot/index?key=test",
    headersText: "",
    body: "",
    enabled: false,
  },
];

function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.slice(0, 28) || "新对话";
}

function rotateQuota(q: QuotaState, now = Date.now()): QuotaState {
  if (now - q.windowStart >= QUOTA_WINDOW_MS) {
    return { used: 0, windowStart: now };
  }
  return q;
}

/**
 * 把世界书条目抹平成**一定能用**的形状（2026-10 真机红屏之后加的）。
 *
 * ── 为什么需要它（两个后果，一个看得见一个看不见）───────────────
 * 搬到"新存储"那一版曾经把 `keywords / position / enabled` 整块丢掉：
 *   1. **看得见**：「世界书」那一页读 `e.keywords.length` → 整页红屏
 *      （用户截图："AI 概览 → 怎么和你相处 → Something went wrong /
 *       Cannot read properties of undefined (reading 'length')"）；
 *   2. **看不见**：`pickWorldEntries()` 要求 `enabled && content`，
 *      这两个也没了 → 他那几条规矩**静默失效**（提示词里一条都不进）。
 *
 * 数据层已经修好（`migrate.ts` 两条腿都补了 + 守恒校验加上"世界书内容"），
 * 但**已经搬坏的那份档**还得能自己站起来 —— 所以进 store 的这一道统一补齐。
 * 它是**唯一**的入口（persist 的 merge），一处定义、全局受益。
 *
 * 三条口径：
 *   · 正文：`content` 没有就用旧键 `text` 顶上（搬坏的档正文就落在 text 里）
 *   · keywords / position 缺了就补 `[]` / "system"
 *   · **enabled 缺了一律当"关"** —— 宁可让他手动再开一次，
 *     也不许偷偷把他 AI 的行为改了（这跟"不许凭空补字段"是同一条精神）
 *   · 内置预设（id 是 `preset_*`）能按 id 从 `worldPresets()` 找回完整原文
 */
function normalizeWorldBook(raw: unknown): WorldEntry[] {
  const list = Array.isArray(raw) ? (raw as unknown[]) : [];
  if (list.length === 0) return worldPresets();
  const presets = new Map(worldPresets().map((p) => [p.id, p]));
  return list
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
    .map((e): WorldEntry => {
      const id = typeof e.id === "string" ? e.id : uid("wb");
      const preset = presets.get(id);
      const content =
        typeof e.content === "string" && e.content.trim()
          ? e.content
          : typeof e.text === "string"
            ? e.text
            : "";
      return {
        id,
        ...(typeof e.title === "string" && e.title.trim()
          ? { title: e.title }
          : preset?.title
            ? { title: preset.title }
            : {}),
        keywords: Array.isArray(e.keywords)
          ? (e.keywords as unknown[]).filter((k): k is string => typeof k === "string")
          : (preset?.keywords ?? []),
        content: content || preset?.content || "",
        position:
          e.position === "tail" ? "tail" : e.position === "system" ? "system" : (preset?.position ?? "system"),
        enabled: e.enabled === true,
        createdAt:
          typeof e.createdAt === "number" ? e.createdAt : (preset?.createdAt ?? Date.now()),
      };
    })
    .slice(0, 60);
}

/** 棋盘上的一手（`side` 是"谁下的"） */
export type GardenChessMove = { r: number; c: number; side: "you" | "ai" };

/**
 * 花园棋局。持久化 —— 跳出棋桌再回来，棋还在，他也记得。
 *
 * `turn` 是"该谁了"；`result` 从**你**的角度记（跟他打，所以"我赢了"=你的 loss）。
 */
export type GardenChess = {
  moves: GardenChessMove[];
  turn: "you" | "ai";
  result: "win" | "loss" | "draw" | null;
  /** 第几局（按战绩算，见 `finishChess`） */
  gameNo: number;
  at: number;
};

/**
 * 池塘的一局。`phase`：
 *   idle    → 还没抛（他在岸边看水）
 *   waiting → 抛出去了，等咬钩（`biteAt` 到点变 bite）
 *   bite    → 咬钩了，等他决定收不收
 *   caught / empty / lost → 收上来了 / 空手 / 拖太久鱼跑了（页面演完回 idle）
 */
export type GardenPond = {
  phase: "idle" | "waiting" | "bite" | "caught" | "empty" | "lost";
  /** 抛到哪儿（"柳树下水深处"这种，只用来给他自己/别人描述） */
  spot: string;
  castAt: number;
  /** 到点咬钩（毫秒时间戳） */
  biteAt: number;
  at: number;
};

/**
 * 棋桌上摆的一副塔罗。
 *
 * 为什么放 store 而不是页面里：牌是**他**洗、**他**抽的（`garden.tarot.draw` 动作），
 * 抽完跳页/刷新还得在，解读也得跟着牌走。页面只是把这一副牌演出来。
 */
export type GardenTarot = {
  question: string;
  spread: "one" | "three";
  /** 按抽牌顺序（= 牌阵位置顺序） */
  cards: DrawnCard[];
  /** 已经翻开几张（页面一张一张翻） */
  revealed: number;
  /** 他的解读（写完存下，来回切页不用重问） */
  reading: string;
  at: number;
};

/** 把 store 里的手数还原成一张棋盘（1 = 你执黑，2 = 他执白） */
export function boardOf(moves: GardenChessMove[]): ReturnType<typeof emptyBoard> {
  const board = emptyBoard();
  for (const m of moves) board[idx(m.r, m.c)] = m.side === "you" ? 1 : 2;
  return board;
}

export type AppState = {
  hydrated: boolean;
  /**
   * **他现在醒着还是打盹**（用户 m10324 要求：头像旁边要能看出来）。
   *
   * 只由 `lib/awake.ts` 写：页面可见 + 用户最近 2 分钟有动作 = `"awake"`，
   * 否则 `"asleep"`。**不持久化**（见 persist 的 partialize）—— 这是"此刻"的状态，
   * 存下来的话下次冷启动会显示一个假的上次状态。
   */
  awakeState: "awake" | "asleep";
  setAwakeState: (state: "awake" | "asleep") => void;
  settings: Settings;
  quota: QuotaState;
  conversations: Conversation[];
  activeId: string | null;
  model: ModelId;
  mcp: McpServer[];
  httpTools: HttpTool[];
  skills: SkillPackage[];
  addSkills: (skills: SkillPackage[]) => void;
  patchSkill: (id: string, patch: Partial<Pick<SkillPackage, "enabled">>) => void;
  removeSkill: (id: string) => void;
  /** 用户当前在干什么（供 AI 感知） */
  activity: ActivityEntry | null;
  recentActivity: ActivityEntry[];
  pendingActions: PendingAction[];
  actionLog: ActionLogEntry[];
  /** 战绩（供「感知」读取） */
  gameStats: { gobang: { win: number; loss: number; draw: number; lastAt: number } };
  /** 学习进度（供「感知」读取） */
  learnStats: { seen: number; recent: string[]; lastAt: number };
  /** 他给你加的生词卡 */
  customWords: WordCard[];
  /** 输入框草稿：按对话存，跳到别的页面再回来字还在 */
  chatDrafts: Record<string, string>;
  setChatDraft: (id: string, text: string) => void;
  /**
   * 正在打字（输入框聚焦 / 键盘弹起）。
   *
   * 用途：把底部导航收起来 —— 用户反馈"导航和输入框加起来占了快半个屏幕，
   * 打字时看不到几条消息"。不收起来就没地方给消息。
   * 这是瞬时状态，**不持久化**。
   */
  keyboardUp: boolean;
  setKeyboardUp: (v: boolean) => void;
  /** 定时任务：到点让他自己开口 */
  tasks: ScheduledTask[];
  /**
   * 他上报的**情绪事件**（自由词 + 10 组）—— 「星屿」插件的数据源。
   *
   * ⚠️ 2026-10：这是**唯一**一份情绪档案。旧的 `stateSamples`（那朵花的 11 个维度）
   * 跟着 `state.report` 一起删掉了 —— 用户："就是那 11 个就不用了"，
   * 而且他明说"数据都是测试数据，没啥要保存的"，所以**没写迁移**。
   * 存的是 `EmotionEventRecord`（0~1 的原始值）；换算成插件要的 0~100、
   * 拟标题之类的映射在插件侧的 `lib/emotion/qidao-scenes.ts` 里做。
   */
  emotionEvents: EmotionEventRecord[];
  /** 删掉一笔（用户在情绪页里长按 / 详情里删） */
  removeEmotionEvent: (id: string) => void;
  /** 清空：scope=today 只清今天，all 全清 */
  clearEmotionEvents: (scope: "today" | "all") => void;
  addEmotionEvent: (e: Omit<EmotionEventRecord, "id" | "at"> & { at?: number }) => string;
  /** 世界书 / 思考引导（默认只留几条关着的预设，用户自己开） */
  worldBook: WorldEntry[];
  addWorldEntry: (e: {
    title?: string;
    keywords: string[];
    content: string;
    position: "system" | "tail";
  }) => string;
  updateWorldEntry: (id: string, patch: Partial<WorldEntry>) => void;
  removeWorldEntry: (id: string) => void;
  toggleWorldEntry: (id: string) => void;
  addTask: (t: { prompt: string; time?: string; at?: number; notify?: boolean; cloudConversationId?: string }) => string;
  updateTask: (id: string, patch: Partial<ScheduledTask>) => void;
  removeTask: (id: string) => void;
  toggleTask: (id: string) => void;
  /** 记一次"今天跑过了" */
  markTaskRun: (id: string) => void;
  /**
   * 开一条"他主动说的"回复：先建一条空的助手消息（带 scheduled 标记），
   * 返回对话 id 与消息 id，交给守护进程去流式写入。
   */
  beginScheduledReply: (prompt: string) => { conversationId: string; messageId: string } | null;
  /** 提醒 / 闹钟（ring = 到点全屏响铃；snoozeUntil = 再响的时间点）
   *  date 只在"一次性闹钟"上用（YYYY-MM-DD）；空 = 每天都响 */
  reminders: {
    id: string;
    text: string;
    time: string;
    done: boolean;
    createdAt: number;
    firedAt: number;
    ring?: boolean;
    date?: string;
    snoozeUntil?: number;
    /** 已发送到手机时钟的显示记录。 */
    systemClock?: boolean;
  }[];
  /** 正在响的那个闹钟（驱动全屏响铃页） */
  ringing: { id: string; text: string; time: string } | null;
  setRinging: (r: { id: string; text: string; time: string } | null) => void;
  /** 再响 N 分钟 */
  snoozeReminder: (id: string, minutes: number) => void;
  /** 改一条提醒/闹钟的字段（守护进程用来清掉贪睡标记） */
  patchReminder: (
    id: string,
    patch: Partial<{ ring: boolean; date: string | undefined; text: string; time: string; snoozeUntil: number | undefined; done: boolean }>,
  ) => void;
  /** 长期记忆（只存本机）—— 结构见 lib/types.ts 的 Memory，引擎见 lib/memory.ts */
  memories: Memory[];
  /** 用户自己传的表情图（dataURL） */
  /**
   * ── **表情库**（2026-11：用户要"传到库里、我自己分组、他按分组挑"）──
   *
   * `stickerLib` 是图本身（带分组），`stickerGroups` 是**空分组**也记得住的那份名单
   * （他刚建好一个组、还没传图时，界面上得看得见它）。
   * 老版本存的是 `stickers: string[]`（没有分组）——在 `merge` 里平滑迁到"未分组"，
   * **一张都不丢**。
   */
  stickerLib: Sticker[];
  stickerGroups: string[];
  /** 往库里加一张（不传分组就进「未分组」） */
  addSticker: (dataUrl: string, group?: string) => void;
  /** 按 **id** 删（图本身可能是重复的，按 url 删会连坐） */
  removeSticker: (id: string) => void;
  /** 把一张挪到别的分组 */
  moveSticker: (id: string, group: string) => void;
  /** 新建空分组 / 改名 / 删（删组时组里的图挪回「未分组」，**不删图**） */
  addStickerGroup: (name: string) => void;
  renameStickerGroup: (from: string, to: string) => void;
  removeStickerGroup: (name: string) => void;
  /**
   * **他这一轮挑好的表情**（`sticker.send` 写、`use-chat` 收尾时读走并挂到回复上）。
   * 只是本轮的中转：**不持久化**（不在导出的字段表里），也不会留在消息里 ——
   * 挂完之后图就属于那条消息的 `attachments` 了。
   */
  replyStickerUrl?: string;
  replyStickerUrls?: string[];
  lastStickerUrl?: string;
  setReplySticker: (dataUrl: string) => void;
  takeReplySticker: () => string | undefined;
  takeReplyStickers: () => string[];
  addCustomWord: (card: Omit<WordCard, "id">) => void;
  removeCustomWord: (id: string) => void;
  addReminder: (r: { text: string; time?: string; ring?: boolean; date?: string; systemClock?: boolean }) => void;
  toggleReminder: (id: string) => void;
  removeReminder: (id: string) => void;
  fireReminder: (id: string) => void;
  addMemory: (text: string) => void;
  removeMemory: (id: string) => void;
  /** 手动加一条（可指定类别；不指定就按内容猜） */
  addMemoryItem: (kind: MemoryKind, content: string, extra?: Partial<Memory>) => void;
  updateMemory: (id: string, patch: Partial<Memory>) => void;
  archiveMemory: (id: string) => void;
  unarchiveMemory: (id: string) => void;
  /** 彻底删掉（连带清掉别处指向它的连线） */
  deleteMemory: (id: string) => void;
  /** 确认"现在还成立" —— 相当于又记了一次，会更牢 */
  confirmMemory: (id: string) => void;
  /** 钉住 / 取消钉住（钉住的永不淡化） */
  togglePinMemory: (id: string) => void;
  /** 本地体检：合并重复 + 归档淡掉的，返回一句话结果（没人看就算了） */
  sweepMemories: () => { archived: number; merged: number };
  /** 标记"刚被想起"（加深记忆曲线，由检索那一步调用） */
  reinforceMemory: (ids: string[]) => void;
  /** 界面效果（高亮 / 滚动），由 UiEffects 消费 */
  uiEffect: { kind: "highlight" | "scroll"; text: string; at: number } | null;
  /** 请求某个页面打开面板 / 做一步操作，由页面消费后置空 */
  openPanel: { id: PanelId; index?: number } | null;
  /** 当前正在玩的游戏状态（供「感知」读取） */
  gameContext: { game: string; detail: string; at: number } | null;
  setUiEffect: (e: { kind: "highlight" | "scroll"; text: string }) => void;
  setPanel: (p: PanelId | null, index?: number) => void;
  setGameContext: (g: { game: string; detail: string } | null) => void;
  renameChat: (id: string, title: string) => void;
  /** 最近几次请求的用量与提示词指纹（缓存命中可视化用） */
  requestLog: RequestLogEntry[];
  /** 外链歌单：一条条官方外链播放器 */
  musicEmbeds: MusicEmbed[];
  /** 小日子：重要日子与待办 */
  dates: ImportantDate[];
  todos: Todo[];
  addDate: (title: string, at: number, yearly: boolean, note?: string) => string;
  deleteDate: (id: string) => void;
  addTodo: (text: string) => string;
  toggleTodo: (id: string) => void;
  deleteTodo: (id: string) => void;
  clearDoneTodos: () => number;
  /** 动态（朋友圈）：他或我发的 */
  moments: Moment[];
  /** 他写的信 */
  letters: Letter[];
  /**
   * 发一条动态；返回 id。
   *
   * ⚠️ 2026-10：**不再收 mood**（心情标签退役，旧动态里那份仍在数据里、只是不显示）。
   */
  addMoment: (text: string, by: "ai" | "me") => string;
  deleteMoment: (id: string) => void;
  /**
   * 给某条动态点赞 / 取消赞（微信那颗心就是**开关**）；返回**变完之后**赞没赞。
   * 找不到那条动态返回 false。
   */
  toggleMomentLike: (id: string, by: "ai" | "me") => boolean;
  /** 在某条动态下面评论；返回新评论的 id（找不到动态返回 ""） */
  addMomentComment: (id: string, by: "ai" | "me", text: string) => string;
  /** 他写一封新信；返回 id */
  writeLetter: (title: string, body: string) => string;
  markLetterSeen: (id: string) => void;
  deleteLetter: (id: string) => void;
  /** 今天写过没有（可以写多篇，但期望至少一天一篇） */
  todayDiary: () => DiaryEntry | null;
  /** 连续写了多少天：今天写了就从今天算，今天没写就从昨天往回算 */
  diaryStreak: () => number;
  /** 当前正在播放的那条外链（null = 本地音乐） */
  currentEmbedId: string | null;
  setCurrentEmbed: (id: string | null) => void;
  /** 解析并加入一条外链，返回给用户看的结果文字 */
  addMusicEmbed: (url: string) => string;
  removeMusicEmbed: (id: string) => void;
  logRequest: (e: Omit<RequestLogEntry, "at"> & { at?: number }) => void;
  clearRequestLog: () => void;
  /** 按保留天数清理思考档案，返回清掉几条 */
  pruneThinking: (keepDays: number) => number;
  docs: SavedDoc[];
  diary: DiaryEntry[];
  thinkingArchive: { id: string; conversationId: string; title: string; thinking: string; createdAt: number }[];
  setHydrated: (v: boolean) => void;
  patchSettings: (p: Partial<Settings>) => void;
  patchStoryChat: (p: Partial<ChatModeSettings>) => void;
  setTheme: (theme: ThemeId) => void;
  setModel: (id: ModelId) => void;
  stories: Story[];
  storyRoles: StoryRole[];
  storyWorldBooks: StoryWorldBook[];
  lastDailyChatId: string | null;
  enterStory: (id: string, windowId?: string) => void;
  updateStoryFiles: (storyId: string, change?: (files: NonNullable<Story["files"]>) => NonNullable<Story["files"]>) => void;
  deleteStory: (storyId: string) => void;
  enterDailyChat: () => void;
  addStoryMemory: (storyId: string, content: string, source?: string, windowId?: string) => void;
  newChat: (opts?: { incognito?: boolean; storyId?: string; daily?: boolean; rollover?: boolean; branch?: { window: StoryWindow; sourceId?: string } }) => string;
  /** 退出临时对话：丢掉所有临时会话，回到最近一次正常对话 */
  exitIncognito: () => void;
  setActive: (id: string | null) => void;
  deleteChat: (id: string) => void;
  pinChat: (id: string) => void;
  addUserMessage: (
    text: string,
    attachments?: Attachment[],
  ) => { conversationId: string; user: ChatMessage; assistant: ChatMessage };
  appendUserMessage: (text: string, attachments?: Attachment[], conversationId?: string, sendBatchId?: string) => { conversationId: string; user: ChatMessage };
  beginAssistantReply: (conversationId: string) => ChatMessage | null;
  patchMessage: (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => void;
  finalizeAssistant: (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => void;
  /**
   * 撤掉一条消息（只给"定时唤醒让路"用）。
   *
   * 用户 m02731 第 3 条：他正在回消息，突然冒出来一句"定时 · 他自己说的"，很割裂。
   * 生成要几十秒，开始生成时用户可能不在对话页、生成期间又切回来了 ——
   * 落库前再判一次，还在对话页就把占位消息撤掉，这一条不落。
   */
  dropMessage: (conversationId: string, messageId: string) => void;
  /** 写入/更新这条对话的「更早的对话摘要」（用户也能手改，所以是 patch 语义） */
  patchSummary: (conversationId: string, patch: Partial<NonNullable<Conversation["summary"]>>, archivePrevious?: boolean) => void;
  /** 丢掉摘要（回到"整条丢"的老行为）—— 摘错了他可以一键撤 */
  clearSummary: (conversationId: string) => void;
  bumpQuota: () => boolean;
  quotaResetAt: () => number;
  toggleMcp: (id: string) => void;
  addMcp: (server: Omit<McpServer, "id">) => void;
  patchMcp: (id: string, patch: Partial<McpServer>) => void;
  removeMcp: (id: string) => void;
  addHttpTool: (tool: Omit<HttpTool, "id">) => void;
  patchHttpTool: (id: string, patch: Partial<HttpTool>) => void;
  removeHttpTool: (id: string) => void;
  setActivity: (a: { label: string; detail?: string; path?: string }) => void;
  setPermission: (id: PermissionId, mode: PermissionMode) => void;
  requestAction: (action: AppAction, from?: string, origin?: ActionOrigin) => void;
  resolveAction: (id: string, allow: boolean, remember: boolean, message: string) => void;
  clearActionLog: () => void;
  /** 加一个插件（玩乐 → 插件 → 添加）：只填名字 + 地址就够了 */
  addPlugin: (p: { name: string; hint?: string; url: string; openMode?: "browser" | "embed" }) => string;
  saveHtmlPlugin: (name: string, source: string) => Promise<string>;
  patchPlugin: (id: string, patch: Partial<CustomPlugin>) => void;
  removePlugin: (id: string) => void;
  recordGame: (result: "win" | "loss" | "draw") => void;
  /**
   * 花园里的棋局 —— **AI 自己下**。
   *
   * 用户 m02156 的原话：「ai 不能控制棋局，是程序在下，我要的是 ai 自己下，
   * 他能控制下哪里，比如我要他让我两手，他就不下子」。
   * 所以棋盘状态放在 store 里（跨页面、跨后台都读得到），落子只认
   * `garden.gomoku.play` 这个动作（`actions.ts`）+ 你点棋盘（`chessYou`）。
   * 本地 `aiMove()` 不再代他下 —— 只在"没接模型"的提示里说明他没动。
   */
  gardenChess: GardenChess;
  /** 你落一子（页面点棋盘走这条） */
  chessYou: (r: number, c: number) => boolean;
  /** 他落一子（只由 `garden.gomoku.play` 动作调用） */
  chessAi: (r: number, c: number) => { ok: true; result: GardenChess["result"] } | { ok: false; why: string };
  /** 他选择不下（让手）。用户要的"让他让两手"就靠这个 */
  chessPass: () => void;
  /** 开新局 */
  chessReset: () => void;
  /**
   * 棋桌的塔罗：他洗牌、按顺序抽，页面只负责翻和显示。
   * 抽牌规则在 `lib/tarot.ts`（78 张、不放回、逆位约 1/3）。
   */
  gardenTarot: GardenTarot | null;
  startTarot: (q: { question: string; spread: "one" | "three" }) => void;
  revealTarot: () => void;
  setTarotReading: (text: string) => void;
  clearTarot: () => void;
  /**
   * 花园池塘的当前一局 —— 同样是**他**抛竿、**他**收线。
   * 页面只负责把状态演出来（抛出去的水花、咬钩、鱼翻出水）。
   */
  gardenPond: GardenPond;
  pondCast: (spot: string, biteInMs: number) => void;
  pondBite: () => void;
  pondSettle: (result: "caught" | "empty" | "lost") => void;
  /** 他在花园里站/走到哪儿（画面百分比，见 lib/garden-walk.ts） */
  gardenWalk: { x: number; y: number; place: string };
  walkTo: (p: { x: number; y: number; place: string }) => void;
  pondReset: () => void;
  recordWord: (word: string) => void;
  saveDoc: (doc: Omit<SavedDoc, "id" | "createdAt">) => void;
  deleteDoc: (id: string) => void;
  /**
   * 写一条日记。`by` 是"谁写的"（2026-10 用户要求："日记他写吧，入口别删，
   * 我要能看到他写的"）—— 界面只给他写的那条挂「他写的」标签；默认按用户写的算。
   */
  /**
   * 把花园里（棋桌这种"二级空间"）的对话**并回主对话**。
   *
   * 用户 m01840 的原话："这些对话要在上下文里显示出来吧，不然一局下完了，
   * 我问他，还是不知道"。所以棋桌里说的每句都要落进正在用的那条对话，
   * 下一轮主对话拼上下文时自然就带上了（`historyForApi` 读的就是这份 messages）。
   */
  appendGardenTalk: (turns: Array<{ role: "user" | "assistant"; content: string }>) => void;
  addDiary: (mood: DiaryEntry["mood"], body: string, by?: "ai" | "me") => string;
  /** 改一条日记的正文（改与删的配套，见 `diary.update` 动作） */
  patchDiary: (id: string, patch: { body?: string; mood?: DiaryEntry["mood"] }) => void;
  deleteDiary: (id: string) => void;
  /** 改一封信的标题/正文（不碰 `seen` —— 改完不该又变成"没拆过"） */
  patchLetter: (id: string, patch: { title?: string; body?: string }) => void;
  markSavedToDocs: (conversationId: string, messageId: string) => void;
  enabledTools: () => McpServer[];
};

/**
 * 示例数据用**固定时间戳**。
 *
 * 不能写成 `Date.now() - 8h`：这个默认状态是在**模块加载时**求值的 ——
 * 服务端启动时算一次、客户端水合时又算一次，渲染出来的时间不一样，
 * React 判定水合失败并整棵树重渲染。（日记页曾经就是这样挂的：
 * 服务端渲染 11:21、客户端渲染 11:26，报 hydration mismatch。）
 */
const SEED_AT = Date.parse("2026-10-01T09:00:00+08:00");

const appPersistence = createQidaoPersistStorage<Partial<AppState>>();
export const commitAppPersistence = appPersistence.commit;

export const useApp = create<AppState>()(
  persist(
    (set, get) => ({
      hydrated: false,
      awakeState: "asleep",
      setAwakeState: (state) => set({ awakeState: state }),
      settings: { ...defaultSettings, storyChat: copyChatModeSettings(defaultSettings) },
      quota: { used: 0, windowStart: Date.now() },
      conversations: [],
      activeId: null,
      model: "sonnet",
      mcp: DEFAULT_MCP,
      httpTools: EXAMPLE_HTTP_TOOLS,
      skills: [],
      addSkills: (skills) => set((s) => {
        const names = new Set(s.skills.map((skill) => skill.name));
        for (const skill of skills) {
          if (names.has(skill.name)) throw new Error(`已有同名 Skill：${skill.name}，请先删除旧版再导入`);
          names.add(skill.name);
        }
        return { skills: [...s.skills, ...skills] };
      }),
      patchSkill: (id, patch) => set((s) => ({ skills: s.skills.map((skill) => skill.id === id ? { ...skill, ...patch } : skill) })),
      removeSkill: (id) => set((s) => ({ skills: s.skills.filter((skill) => skill.id !== id) })),
      activity: null,
      recentActivity: [],
      pendingActions: [],
      actionLog: [],
      gameStats: { gobang: { win: 0, loss: 0, draw: 0, lastAt: 0 } },
      gardenChess: { moves: [], turn: "you", result: null, gameNo: 1, at: Date.now() },
  gardenTarot: null,
      gardenPond: { phase: "idle", spot: "", castAt: 0, biteAt: 0, at: Date.now() },
      gardenWalk: { x: 20, y: 44.8, place: "长椅" },
      learnStats: { seen: 0, recent: [], lastAt: 0 },
      customWords: [],
      reminders: [],
      ringing: null,
      tasks: [],
      emotionEvents: [],
      // 预设全都默认关着（用户自己开），见 lib/world-presets.ts
      worldBook: worldPresets(),
      keyboardUp: false,
      chatDrafts: {},
      memories: [],
      stickerLib: [],
  stickerGroups: [],
      requestLog: [],
      musicEmbeds: [],
      dates: [],
      todos: [],
      moments: [],
      letters: [],
      currentEmbedId: null,
      setCurrentEmbed: (id) => set({ currentEmbedId: id }),
      uiEffect: null,
      openPanel: null,
      gameContext: null,
      docs: [
        {
          id: "doc_welcome",
          title: "Yisle 使用备忘",
          content:
            "左上角展开侧边栏：对话历史，以及工具、动态、岁序、音乐、学习、花园、插件、桌宠。思考链会随每条回复永久保存在本地；可在工具区的思考档案里回看。",
          source: "manual",
          createdAt: SEED_AT - 86400000,
        },
      ],
      diary: [
        {
          id: "d1",
          // 心情取新词表里的「平静」（lib/emotion-lexicon.ts 的 B 组代表词）
          mood: "平静",
          body: "把界面做成清晨纸页的感觉。它应该安静，而不是吵。",
          createdAt: SEED_AT - 3600_000 * 8,
        },
      ],
      thinkingArchive: [],
      setHydrated: (v) => set({ hydrated: v }),
      patchSettings: (p) =>
        set((s) => ({
          settings: { ...s.settings, ...p },
          model: p.defaultModel ?? s.model,
        })),
      patchStoryChat: (patch) => set(({ settings }) => ({
        settings: { ...settings, storyChat: { ...copyChatModeSettings(chatModeSettings(settings, true)), ...patch } },
      })),
      setTheme: (theme) => set((s) => ({ settings: { ...s.settings, theme } })),
      setModel: (id) => set({ model: id }),
      addHttpTool: (tool) =>
        set((s) => ({ httpTools: [...s.httpTools, { ...tool, id: uid("tool") }] })),
      patchHttpTool: (id, patch) =>
        set((s) => ({
          httpTools: s.httpTools.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        })),
      removeHttpTool: (id) =>
        set((s) => ({ httpTools: s.httpTools.filter((t) => t.id !== id) })),
      setActivity: ({ label, detail = "", path = "" }) =>
        set((s) => {
          if (s.conversations.find((chat) => chat.id === s.activeId)?.storyId) return s;
          const entry: ActivityEntry = { id: uid("act"), label, detail, path, at: Date.now() };
          const last = s.recentActivity[0];
          const same = Boolean(last && last.label === label && last.detail === detail);
          return {
            activity: entry,
            recentActivity: same ? s.recentActivity : [entry, ...s.recentActivity].slice(0, 8),
          };
        }),
      setPermission: (id, mode) =>
        set((s) => ({
          settings: { ...s.settings, permissions: { ...s.settings.permissions, [id]: mode } },
        })),
      requestAction: (action, from = "AI", origin) =>
        set((s) => {
          if (RETIRED_CHAT_TOOLS.has(action.kind)) return {};
          /**
           * ⚠️ `undefined` = 这个动作**不挂权限**（现在只有 `emotion.report` /
           * ）→ 不是"默认 ask"，而是"不需要授权"：
           * `action-gate.tsx` 见到没有权限就直接执行、不弹卡片。
           */
          const permission = ACTION_PERMISSION[action.kind];
          // L4（密钥、数据外传、上传文件）永不入队 —— 从源头就拦掉，
          // 连「问一次」的机会都不给。
          if (permission && permissionDef(permission)?.risk === "L4") {
            return {
              actionLog: [
                {
                  id: uid("log"),
                  title: actionTitle(action),
                  permission,
                  result: "denied" as const,
                  message: "这类操作永远不会交给模型，已直接拒绝",
                  at: Date.now(),
                },
                ...s.actionLog,
              ].slice(0, 30),
            };
          }
          const id = uid("req");
          if (permission) traceRequest(id, "发出 · " + action.kind);
          return {
            pendingActions: [
              ...s.pendingActions,
              {
                id,
                action,
                origin,
                title: actionTitle(action),
                permission,
                from,
                at: Date.now(),
              },
            ],
          };
        }),
      resolveAction: (id, allow, remember, message) =>
        set((s) => {
          const item = s.pendingActions.find((p) => p.id === id);
          if (!item) return {};
          const nextMode: PermissionMode = allow ? "allow" : "deny";
          const logId = item.id;
          const entry: ActionLogEntry = {
            id: logId,
            title: item.title,
            permission: item.permission,
            result: allow ? (remember ? "auto" : "allowed") : "denied",
            message: item.action.kind === "device.readPage" ? holdScreenResult(logId, message) : message,
            at: Date.now(),
          };
          /** 没有权限的动作不存在"记住这次选择"（`item.permission` 是 undefined） */
          const remembered =
            remember && item.permission
              ? { permissions: { ...s.settings.permissions, [item.permission]: nextMode } }
              : {};
          return {
            pendingActions: s.pendingActions.filter((p) => p.id !== id),
            actionLog: pushActionLog(s.actionLog, entry),
            settings: remember ? { ...s.settings, ...remembered } : s.settings,
          };
        }),
      clearActionLog: () => set({ actionLog: [] }),
      /**
       * 加一个插件（玩乐 → 插件 → 添加）。
       *
       * 用户的想法："点进去写上地址和名字，就能插进去了"——所以这里**只要求名字 + 地址**，
       * 说明留空就自动写一句"自己加的插件"。地址做个基本校验（必须是 http(s)），
       * 免得存进去一个点开必然失败的串（那种失败最难查）。
       */
      addPlugin: ({ name, hint, url, openMode = "browser" }) => {
        const id = uid("plg");
        const clean = url.trim();
        set((s) => ({
          settings: {
            ...s.settings,
            customPlugins: [
              ...(s.settings.customPlugins ?? []),
              {
                id,
                name: name.trim().slice(0, 20) || "未命名插件",
                openMode,
                hint: (hint ?? "").trim().slice(0, 40) || "自己加的插件",
                url: clean,
                enabled: true,
                createdAt: Date.now(),
              },
            ],
          },
        }));
        return id;
      },
      saveHtmlPlugin: async (name, source) => {
        if (!source.trim() || source.length > MAX_HTML_CHARS) throw new Error("网页内容无法保存");
        const existing = get().settings.customPlugins?.find((plugin) => plugin.htmlSource === source);
        if (existing) {
          if (await commitAppPersistence()) return existing.id;
          throw new Error("网页未能写入存储");
        }
        const id = uid("plg");
        set((s) => ({ settings: {
          ...s.settings,
          customPlugins: [...(s.settings.customPlugins ?? []), {
            id, name: name.trim().slice(0, 20) || "保存的网页", hint: "从聊天保存的网页", url: "",
            htmlSource: source, enabled: true, createdAt: Date.now(),
          }],
        } }));
        if (!(await commitAppPersistence())) {
          get().removePlugin(id);
          throw new Error("网页未能写入存储");
        }
        return id;
      },
      patchPlugin: (id, patch) =>
        set((s) => ({
          settings: {
            ...s.settings,
            customPlugins: (s.settings.customPlugins ?? []).map((p) =>
              p.id === id ? { ...p, ...patch } : p,
            ),
          },
        })),
      removePlugin: (id) =>
        set((s) => ({
          settings: {
            ...s.settings,
            customPlugins: (s.settings.customPlugins ?? []).filter((p) => p.id !== id),
          },
        })),
      logRequest: (e) =>
        set((s) => ({
          requestLog: e.requestId && s.requestLog.some((old) => old.requestId === e.requestId)
            ? s.requestLog.map((old) => old.requestId === e.requestId ? { ...old, ...e, at: e.at ?? old.at } : old)
            : pushRequestLog(s.requestLog, { ...e, at: e.at ?? Date.now() }),
        })),
      clearRequestLog: () => set({ requestLog: [] }),
      addMusicEmbed: (url) => {
        const r = parseMusicLink(url);
        if (!r.ok) return r.message;
        // 同一个播放器粘两次很常见（不同格式的同一条链接），别叠两份 iframe
        if (get().musicEmbeds.some((e) => e.embedUrl === r.embed.embedUrl)) {
          return "这条已经在列表里了，没有重复添加。";
        }
        set((s) => ({ musicEmbeds: [r.embed, ...s.musicEmbeds].slice(0, 10) }));
        return `已加入：${r.embed.serviceLabel} · ${kindLabel(r.embed.kind)}`;
      },
      removeMusicEmbed: (id) =>
        set((s) => ({
          musicEmbeds: s.musicEmbeds.filter((e) => e.id !== id),
          currentEmbedId: s.currentEmbedId === id ? null : s.currentEmbedId,
        })),
      pruneThinking: (keepDays) => {
        const ids = new Set(thinkingToPrune(get().thinkingArchive, keepDays));
        if (ids.size === 0) return 0;
        set((s) => ({ thinkingArchive: s.thinkingArchive.filter((t) => !ids.has(t.id)) }));
        return ids.size;
      },
      setUiEffect: (e) => set({ uiEffect: { ...e, at: Date.now() } }),
      setPanel: (p, index) => set({ openPanel: p ? { id: p, index } : null }),
      setGameContext: (g) => set({ gameContext: g ? { ...g, at: Date.now() } : null }),
      renameChat: (id, input) => {
        const title = input.trim().slice(0, 40);
        if (!title) return;
        set((state) => {
          const target = state.conversations.find((chat) => chat.id === id);
          if (!target) return state;
          return { conversations: state.conversations.map((chat) => {
            if (target.storyId && inStoryWindow(chat, target.storyId, target.storyWindow?.id)) {
              return { ...chat, storyWindowTitle: title, ...(chat.id === id ? { title, updatedAt: Date.now() } : {}) };
            }
            return chat.id === id ? { ...chat, title, updatedAt: Date.now() } : chat;
          }) };
        });
      },
      appendGardenTalk: (turns) => {
        if (!turns.length) return;
        const st = get();
        const now = Date.now();
        const msgs: ChatMessage[] = turns.map((t, i) => ({
          id: uid("msg"),
          role: t.role,
          content: t.content,
          thinking: "",
          thinkingDurationMs: 0,
          createdAt: now + i,
        }));
        const conversationId = dailyConversation(st)?.id ?? null;
        if (!conversationId) {
          // 一条对话都没有（新装的 App）：给花园里这几句单独开一条，别丢
          const id = uid("chat");
          set((s) => ({
            conversations: [
              {
                id,
                title: "花园里说过的",
                messages: msgs,
                createdAt: now,
                updatedAt: now,
                pinned: false,
                incognito: false,
              },
              ...s.conversations,
            ],
            activeId: s.activeId ?? id,
            lastDailyChatId: id,
          }));
          return;
        }
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : { ...c, updatedAt: now, messages: [...c.messages, ...msgs] },
          ),
        }));
      },
      recordGame: (result) =>
        set((s) => ({
          gameStats: {
            gobang: {
              ...s.gameStats.gobang,
              [result]: s.gameStats.gobang[result] + 1,
              lastAt: Date.now(),
            },
          },
        })),
      chessYou: (r, c) => {
        const s = get().gardenChess;
        if (s.result || s.turn !== "you") return false;
        if (!inb(r, c)) return false;
        const board = boardOf(s.moves);
        if (board[idx(r, c)] !== 0) return false;
        board[idx(r, c)] = 1;
        const win = lineOfFive(board, r, c);
        const full = !win && boardFull(board);
        set({
          gardenChess: {
            ...s,
            moves: [...s.moves, { r, c, side: "you" }],
            result: win ? "win" : full ? "draw" : null,
            turn: win || full ? s.turn : "ai",
            at: Date.now(),
          },
        });
        if (win) get().recordGame("win");
        if (full) get().recordGame("draw");
        return true;
      },
      chessAi: (r, c) => {
        const s = get().gardenChess;
        if (s.result) return { ok: false, why: "这局已经结束了，开新局才能接着下" };
        if (s.turn !== "ai") return { ok: false, why: "现在还没轮到你" };
        if (!inb(r, c)) return { ok: false, why: `坐标超出棋盘（1~${GOBANG_BOARD}）` };
        const board = boardOf(s.moves);
        if (board[idx(r, c)] !== 0) return { ok: false, why: "那里已经有子了，换一个点" };
        board[idx(r, c)] = 2;
        const win = lineOfFive(board, r, c);
        const full = !win && boardFull(board);
        set({
          gardenChess: {
            ...s,
            moves: [...s.moves, { r, c, side: "ai" }],
            result: win ? "loss" : full ? "draw" : null,
            turn: win || full ? s.turn : "you",
            at: Date.now(),
          },
        });
        if (win) get().recordGame("loss");
        if (full) get().recordGame("draw");
        return { ok: true, result: win ? "loss" : full ? "draw" : null };
      },
      chessPass: () => {
        const s = get().gardenChess;
        if (s.result || s.turn !== "ai") return;
        set({ gardenChess: { ...s, turn: "you", at: Date.now() } });
      },
      chessReset: () => {
        const s = get().gardenChess;
        set({
          gardenChess: {
            moves: [],
            turn: "you",
            result: null,
            gameNo: s.gameNo + 1,
            at: Date.now(),
          },
        });
      },
      startTarot: ({ question, spread }) => {
        /**
         * 洗牌 + 抽牌**一次做完**（不是页面抽）：这样聊天里调动作、页面点按钮，
         * 走的是同一段规则，不会两套结果。
         */
        const count = spread === "three" ? 3 : 1;
        set({
          gardenTarot: {
            question: question.trim().slice(0, 200),
            spread,
            cards: drawCards(count),
            revealed: 0,
            reading: "",
            at: Date.now(),
          },
        });
      },
      revealTarot: () => {
        const t = get().gardenTarot;
        if (!t) return;
        if (t.revealed >= t.cards.length) return;
        set({ gardenTarot: { ...t, revealed: t.revealed + 1 } });
      },
      setTarotReading: (text) => {
        const t = get().gardenTarot;
        if (!t) return;
        set({ gardenTarot: { ...t, reading: text } });
      },
      clearTarot: () => set({ gardenTarot: null }),
      walkTo: (p) => set({ gardenWalk: p }),
  pondCast: (spot, biteInMs) => {
        const now = Date.now();
        set({
          gardenPond: {
            phase: "waiting",
            spot,
            castAt: now,
            biteAt: now + Math.max(1_500, biteInMs),
            at: now,
          },
        });
      },
      pondBite: () => {
        const s = get().gardenPond;
        if (s.phase !== "waiting") return;
        set({ gardenPond: { ...s, phase: "bite", at: Date.now() } });
      },
      pondSettle: (result) => {
        const s = get().gardenPond;
        /**
         * 允许从 `waiting` 结算（= "收早了，空手"）：
         * 用户 m02156 要的是"他自己挑时机收线"，那早收就是一种结果，不能被静默丢掉。
         * 但**没咬钩不可能上鱼** —— waiting 时只接受 empty / lost。
         */
        if (s.phase !== "bite" && s.phase !== "waiting") return;
        if (s.phase === "waiting" && result === "caught") return;
        set({ gardenPond: { ...s, phase: result, at: Date.now() } });
      },
      pondReset: () => {
        const s = get().gardenPond;
        set({
          gardenPond: { ...s, phase: "idle", spot: "", castAt: 0, biteAt: 0, at: Date.now() },
        });
      },
      recordWord: (word) =>
        set((s) => ({
          learnStats: {
            seen: s.learnStats.seen + 1,
            recent: [word, ...s.learnStats.recent.filter((w) => w !== word)].slice(0, 20),
            lastAt: Date.now(),
          },
        })),
      addCustomWord: (card) =>
        set((s) => ({
          customWords: [
            { ...card, id: uid("w") },
            ...s.customWords.filter((w) => w.word.toLowerCase() !== card.word.toLowerCase()),
          ].slice(0, 200),
        })),
      removeCustomWord: (id) => set((s) => ({ customWords: s.customWords.filter((w) => w.id !== id) })),
      setChatDraft: (id, text) =>
        set((s) => {
          if ((s.chatDrafts[id] ?? "") === text) return {};
          const next = { ...s.chatDrafts };
          if (text) next[id] = text;
          else delete next[id];
          return { chatDrafts: next };
        }),
      addWorldEntry: ({ title, keywords, content, position }) => {
        const id = uid("wb");
        set((s) => ({
          worldBook: [
            { id, title, keywords, content: content.trim(), position, enabled: true, createdAt: Date.now() },
            ...s.worldBook,
          ].slice(0, 60),
        }));
        return id;
      },
      updateWorldEntry: (id, patch) =>
        set((s) => ({ worldBook: s.worldBook.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
      removeWorldEntry: (id) => set((s) => ({ worldBook: s.worldBook.filter((e) => e.id !== id) })),
      toggleWorldEntry: (id) =>
        set((s) => ({
          worldBook: s.worldBook.map((e) => (e.id === id ? { ...e, enabled: !e.enabled } : e)),
        })),
      /**
       * 他上报的一笔情绪事件（新词表）—— 插件的「当前状态」看第 0 条、轨迹看整列。
       *
       * 留最近 400 条：原来只留 60 条，用户 m04214 翻轨迹发现"再往前就没了"。
       * 每条都很小（几个词 + 六个 0~1 的数，约 200 字节），400 条 ≈ 80KB，
       * 存档放得下。**分页交给展示层**（`panels.tsx` 的轨迹一次先给 30 条），
       * 这里不必再截到"一屏的量"。
       */
      addEmotionEvent: (e) => {
        const id = uid("emo");
        const at = e.at ?? Date.now();
        set((st) => ({
          emotionEvents: [{ ...e, id, at }, ...st.emotionEvents].slice(0, 400),
        }));
        return id;
      },
      removeEmotionEvent: (id) =>
        set((st) => ({ emotionEvents: st.emotionEvents.filter((e) => e.id !== id) })),
      clearEmotionEvents: (scope) => {
        if (scope === "all") {
          set({ emotionEvents: [] });
          return;
        }
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const from = start.getTime();
        set((st) => ({ emotionEvents: st.emotionEvents.filter((e) => e.at < from) }));
      },
      setKeyboardUp: (v) => set((s) => (s.keyboardUp === v ? {} : { keyboardUp: v })),
      addTask: ({ prompt, time, at, notify, cloudConversationId }) => {
        const id = uid("task");
        const task: ScheduledTask = {
          id,
          prompt: prompt.trim(),
          time: time?.trim() || undefined,
          at,
          cloudConversationId,
          enabled: true,
          notify: notify ?? true,
          createdAt: Date.now(),
        };
        set((s) => {
          let automatic = 0;
          let manual = 0;
          const tasks = [task, ...s.tasks].filter((entry) =>
            isSystemWake(entry) ? ++automatic <= 20 : ++manual <= 20,
          );
          return { tasks };
        });
        return id;
      },
      updateTask: (id, patch) =>
        set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
      removeTask: (id) => set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),
      toggleTask: (id) =>
        set((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t)) })),
      markTaskRun: (id) =>
        set((s) => {
          const now = new Date();
          const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
          return {
            tasks: s.tasks.map((t) =>
              t.id === id ? { ...t, lastRunAt: Date.now(), lastRunDay: day } : t,
            ),
          };
        }),
      beginScheduledReply: (prompt) => {
        const st = get();
        // 优先接在最近用过的那个对话后面（上下文连着，他记得你们刚聊过什么）
        let conversationId = dailyConversation(st)?.id ?? null;
        if (!conversationId) {
          conversationId = uid("chat");
          set((s) => ({
            conversations: [
              {
                id: conversationId!,
                title: "他主动说的",
                messages: [],
                createdAt: Date.now(),
                updatedAt: Date.now(),
                pinned: false,
                incognito: false,
              },
              ...s.conversations,
            ],
            activeId: s.activeId ?? conversationId,
            lastDailyChatId: conversationId,
          }));
        }
        const messageId = uid("msg");
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [
                    ...c.messages,
                    {
                      id: messageId,
                      role: "assistant" as const,
                      content: "",
                      thinking: "",
                      thinkingDurationMs: 0,
                      createdAt: Date.now(),
                      scheduled: true,
                    },
                  ],
                },
          ),
        }));
        void prompt;
        return { conversationId, messageId };
      },
      setRinging: (r) => set({ ringing: r }),
      patchReminder: (id, patch) =>
        set((s) => ({ reminders: s.reminders.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
      snoozeReminder: (id, minutes) =>
        set((s) => ({
          reminders: s.reminders.map((r) =>
            r.id === id ? { ...r, snoozeUntil: Date.now() + minutes * 60_000 } : r,
          ),
          ringing: null,
        })),
      addReminder: ({ text, time, ring, date, systemClock }) =>
        set((s) => ({
          reminders: [
            {
              id: uid("rem"),
              text: text.trim(),
              time: time || "21:00",
              done: false,
              ring: Boolean(ring),
              systemClock,
              date: /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? date : undefined,
              createdAt: Date.now(),
              firedAt: 0,
            },
            ...s.reminders,
          ].slice(0, 50),
        })),
      toggleReminder: (id) =>
        set((s) => ({ reminders: s.reminders.map((r) => (r.id === id ? { ...r, done: !r.done } : r)) })),
      removeReminder: (id) => set((s) => ({ reminders: s.reminders.filter((r) => r.id !== id) })),
      fireReminder: (id) =>
        set((s) => ({ reminders: s.reminders.map((r) => (r.id === id ? { ...r, firedAt: Date.now() } : r)) })),
      addMemory: (text) => get().addMemoryItem(guessKind(text), text),
      addMemoryItem: (kind, content, extra) =>
        set((s) => {
          const trimmed = content.trim();
          if (!trimmed) return {};
          const now = Date.now();
          const item: Memory = {
            id: uid("mem"),
            kind,
            content: trimmed,
            source: extra?.source ?? "手动",
            pinned: extra?.pinned, perspective: extra?.perspective, arc: extra?.arc, origin: extra?.origin,
            confidence: extra?.confidence ?? 0.9,
            strength: 1,
            status: "active",
            mood: extra?.mood,
            at: extra?.at,
            // 没给标签就用同义词表自动认几个 —— 这样"好累"以后才命得中"精力低"
            tags: extra?.tags ?? autoTag(trimmed),
            links: [],
            recallCount: 0,
            createdAt: now,
            updatedAt: now,
          };
          // 自动连线：和已有的那几条像，就牵一条 —— 神经元就是这么长出来的
          item.links = autoLinks(s.memories, item);
          return { memories: [item, ...s.memories] };
        }),
      updateMemory: (id, patch) =>
        set((s) => ({
          memories: s.memories.map((m) => (m.id === id ? { ...m, ...patch, updatedAt: Date.now() } : m)),
        })),
      archiveMemory: (id) =>
        set((s) => ({
          memories: s.memories.map((m) =>
            m.id === id ? { ...m, status: "archived" as const, updatedAt: Date.now() } : m,
          ),
        })),
      unarchiveMemory: (id) =>
        set((s) => ({
          memories: s.memories.map((m) =>
            m.id === id ? { ...m, status: "active" as const, validUntil: undefined, updatedAt: Date.now() } : m,
          ),
        })),
      deleteMemory: (id) =>
        set((s) => ({
          // 彻底删掉，并把别处指向它的连线一起清掉（免得留下断头线）
          memories: s.memories
            .filter((m) => m.id !== id)
            .map((m) => (m.links.includes(id) ? { ...m, links: m.links.filter((x) => x !== id) } : m)),
        })),
      confirmMemory: (id) =>
        set((s) => ({ memories: s.memories.map((m) => (m.id === id ? confirmMem(m) : m)) })),
      togglePinMemory: (id) =>
        set((s) => ({
          memories: s.memories.map((m) => (m.id === id ? { ...m, pinned: !m.pinned, updatedAt: Date.now() } : m)),
        })),
      sweepMemories: () => {
        const r = sweepMem(get().memories);
        if (r.archived.length || r.merged.length) set({ memories: r.list });
        return { archived: r.archived.length, merged: r.merged.length };
      },
      reinforceMemory: (ids) => set((s) => ({ memories: reinforce(s.memories, ids) })),
      removeMemory: (id) => set((s) => ({ memories: s.memories.filter((m) => m.id !== id) })),
      /**
       * 表情库：加/删/挪/分组。
       *   · 上限 200 张（每张是 dataURL，几十 KB 到几百 KB —— 不能无限涨）
       *   · 删分组**不删图**（把组里的图挪回「未分组」）—— 用户删的可能是"这个分类不要了"
       */
      addSticker: (dataUrl, group) =>
        set((s) => {
          const g = (group ?? "").trim() || DEFAULT_STICKER_GROUP;
          const entry = { id: uid("stk"), url: dataUrl, group: g };
          return {
            stickerLib: [entry, ...s.stickerLib].slice(0, 200),
            stickerGroups: s.stickerGroups.includes(g) ? s.stickerGroups : [...s.stickerGroups, g],
          };
        }),
      removeSticker: (id) => set((s) => ({ stickerLib: s.stickerLib.filter((x) => x.id !== id) })),
      moveSticker: (id, group) =>
        set((s) => {
          const g = (group ?? "").trim() || DEFAULT_STICKER_GROUP;
          return {
            stickerLib: s.stickerLib.map((x) => (x.id === id ? { ...x, group: g } : x)),
            stickerGroups: s.stickerGroups.includes(g) ? s.stickerGroups : [...s.stickerGroups, g],
          };
        }),
      addStickerGroup: (name) =>
        set((s) => {
          const g = (name ?? "").trim();
          if (!g || s.stickerGroups.includes(g)) return {};
          return { stickerGroups: [...s.stickerGroups, g] };
        }),
      renameStickerGroup: (from, to) =>
        set((s) => {
          const f = (from ?? "").trim();
          const t = (to ?? "").trim();
          if (!f || !t || f === t) return {};
          return {
            stickerLib: s.stickerLib.map((x) => (x.group === f ? { ...x, group: t } : x)),
            stickerGroups: s.stickerGroups.map((g) => (g === f ? t : g)),
          };
        }),
      removeStickerGroup: (name) =>
        set((s) => {
          const g = (name ?? "").trim();
          if (!g) return {};
          return {
            stickerLib: s.stickerLib.map((x) =>
              x.group === g ? { ...x, group: DEFAULT_STICKER_GROUP } : x,
            ),
            stickerGroups: s.stickerGroups.filter((x) => x !== g),
          };
        }),
      setReplySticker: (dataUrl) => set((s) => ({ replyStickerUrl: dataUrl, replyStickerUrls: [...(s.replyStickerUrls ?? []), dataUrl], lastStickerUrl: dataUrl })),
      takeReplyStickers: () => {
        const s = get();
        const urls = s.replyStickerUrls?.length ? s.replyStickerUrls : s.replyStickerUrl ? [s.replyStickerUrl] : [];
        set({ replyStickerUrl: undefined, replyStickerUrls: [] });
        return urls;
      },
      takeReplySticker: () => {
        return get().takeReplyStickers().at(-1);
      },
      newChat: (opts) => {
        const state = get();
        const id = uid("chat");
        const active = state.conversations.find((item) => item.id === state.activeId);
        const storyId = opts?.incognito || opts?.daily ? undefined : opts?.storyId ?? active?.storyId;
        const branch = storyId ? opts?.branch : undefined;
        const storyWindow = storyId ? branch?.window ?? (active?.storyId === storyId ? active.storyWindow : undefined) : undefined;
        const chapters = storyId ? state.conversations.filter((item) => inStoryWindow(item, storyId, storyWindow?.id)) : [];
        const previous = storyId ? latestStoryChapter(chapters) : dailyConversation(state);
        const source = branch
          ? state.conversations.find((item) => item.id === branch.sourceId && item.storyId === storyId && !item.incognito)
          : previous;
        const story = branch && state.stories.find((item) => item.id === storyId);
        const fullCast = story ? storyCast(story, state.storyRoles) : [];
        const selected = story ? storyCast(story, state.storyRoles, storyWindow) : [];
        const sourceCast = story && source ? storyCast(story, state.storyRoles, source.storyWindow) : [];
        const inherit = story && source && storyWindow?.start === "branch"
          ? storyContextFilter(fullCast, selected, Boolean(sourceCast.length && sourceCast.every((role) => selected.includes(role))))
          : undefined;
        const sourceChapters = inherit && source && storyId
          ? state.conversations.filter((item) => inStoryWindow(item, storyId, source.storyWindow?.id)) : [];
        const scope = inherit && source ? {
          include: inherit,
          singleSpeaker: sourceCast.length === 1 ? sourceCast[0].name : undefined,
          previousChapters: sourceChapters.filter((item) => (item.chapter ?? 1) < (source.chapter ?? 1))
            .sort((a, b) => (a.chapter ?? 1) - (b.chapter ?? 1)),
        } : undefined;
        const inheritedMemories = inherit && source && story && storyWindow
          ? inheritedStoryMemories(story.memories, source, sourceChapters, inherit, scope?.singleSpeaker).map((memory) => ({
              ...memory, id: uid("storymem"), source: undefined, storyWindowId: storyWindow.id,
            })) : [];
        const chapter = storyId ? (previous?.chapter ?? 0) + 1 : undefined;
        const rollover = opts?.rollover && !storyId && !opts.incognito ? makeDailyRollover(source) : undefined;
        const conv: Conversation = {
          id,
          rollover,
          title: chapter ? `第 ${chapter} 章` : opts?.incognito ? "临时对话" : "新对话",
          messages: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          pinned: false,
          incognito: Boolean(opts?.incognito),
          storyId,
          chapter,
          storyWindow,
          storyWindowTitle: chapters.length ? storyWindowName(chapters) : undefined,
          continuation: opts?.incognito || rollover ? undefined : makeContinuation(source, chatModeSettings(state.settings, Boolean(storyId)).keepRecent, scope),
        };
        set((s) => ({ conversations: [conv, ...s.conversations], activeId: id,
          stories: inheritedMemories.length ? s.stories.map((item) => item.id === storyId
            ? { ...item, memories: [...inheritedMemories, ...item.memories] } : item) : s.stories,
          lastDailyChatId: !storyId && !opts?.incognito ? id : s.lastDailyChatId }));
        return id;
      },
      stories: [],
      storyRoles: [],
      storyWorldBooks: [],
      lastDailyChatId: null,
      enterStory: (id, windowId) => {
        const state = get();
        if (!state.stories.some((story) => story.id === id)) return;
        const daily = dailyConversation(state);
        if (daily && !daily.incognito) set({ lastDailyChatId: daily.id });
        const recent = latestStoryChapter(state.conversations.filter((item) => inStoryWindow(item, id, windowId)));
        if (recent) state.setActive(recent.id);
        else state.newChat({ storyId: id });
      },
      updateStoryFiles: (storyId, change) => set((state) => {
        const story = state.stories.find((item) => item.id === storyId);
        if (!story || (story.files && !change)) return state;
        const files = story.files ?? collectStoryFiles(state.conversations, storyId);
        return { stories: state.stories.map((item) => item.id === storyId
          ? { ...item, files: change ? change(files) : files } : item) };
      }),
      deleteStory: (storyId) => set((state) => {
        const removed = state.stories.find((story) => story.id === storyId);
        if (!removed) return state;
        const stories = state.stories.filter((story) => story.id !== storyId);
        const resources = resourcesAfterStoryDeletion(removed, stories, state.storyRoles, state.storyWorldBooks);
        const conversations = state.conversations.filter((chat) => chat.storyId !== storyId);
        const activeDeleted = state.conversations.some((chat) => chat.id === state.activeId && chat.storyId === storyId);
        if (!activeDeleted) return { ...resources, stories, conversations };
        const nextStory = conversations.reduce<Conversation | undefined>((latest, chat) =>
          chat.storyId && !chat.incognito && (!latest || chat.updatedAt > latest.updatedAt) ? chat : latest, undefined);
        const daily = dailyConversation({ ...state, conversations, activeId: null });
        return { ...resources, stories, conversations, activeId: nextStory?.id ?? daily?.id ?? null };
      }),
      enterDailyChat: () => {
        const state = get();
        const daily = dailyConversation(state);
        if (daily && !daily.incognito) state.setActive(daily.id);
        else state.newChat({ daily: true });
      },
      addStoryMemory: (storyId, input, source, windowId) => {
        const content = input.trim();
        if (!content) return;
        const now = Date.now();
        set((state) => ({ stories: state.stories.map((story) => {
          if (story.id !== storyId || story.memories.some((memory) => memory.content === content && memory.storyWindowId === windowId)) return story;
          const memory: Story["memories"][number] = { id: uid("storymem"), content, kind: "timeline", source, storyWindowId: windowId,
            confidence: 1, strength: 1, status: "active", tags: [], links: [], recallCount: 0, createdAt: now, updatedAt: now };
          return { ...story, memories: [memory, ...story.memories] };
        }) }));
      },
      setActive: (id) => set((state) => {
        const chat = state.conversations.find((item) => item.id === id);
        return { activeId: id, lastDailyChatId: chat && !chat.storyId && !chat.incognito ? chat.id : state.lastDailyChatId };
      }),
      exitIncognito: () => {
        const s = get();
        const kept = s.conversations.filter((c) => !c.incognito);
        // 临时对话本来就不进抽屉，所以必须给一条明确的退路
        if (kept.length === 0) {
          set({ conversations: [], activeId: null });
          get().newChat();
          return;
        }
        const back = kept.find((c) => c.id === s.activeId) ?? kept[0]!;
        set({ conversations: kept, activeId: back.id });
      },
      deleteChat: (id) =>
        set((state) => {
          const removed = state.conversations.find((chat) => chat.id === id);
          if (!removed) return state;
          const conversations = state.conversations.filter((chat) => chat.id !== id);
          let activeId = state.activeId !== id ? state.activeId : null;
          if (state.activeId === id && removed.storyId) {
            const storyId = removed.storyId;
            const sameWindow = latestStoryChapter(conversations.filter((chat) => inStoryWindow(chat, storyId, removed.storyWindow?.id)));
            const sameStory = conversations.filter((chat) => chat.storyId === storyId && !chat.incognito)
              .sort((a, b) => b.updatedAt - a.updatedAt)[0];
            activeId = (sameWindow ?? sameStory)?.id ?? null;
            if (!activeId) {
              activeId = uid("chat");
              const now = Date.now();
              conversations.unshift({
                id: activeId,
                title: "第 1 章",
                messages: [],
                pinned: false,
                incognito: false,
                createdAt: now,
                updatedAt: now,
                storyId,
                chapter: 1,
                storyWindow: removed.storyWindow,
                storyWindowTitle: storyWindowName([removed]),
              });
            }
          }
          return {
            conversations, activeId,
            lastDailyChatId: state.lastDailyChatId === id ? dailyConversation({ ...state, conversations, activeId })?.id ?? null : state.lastDailyChatId,
            thinkingArchive: state.thinkingArchive.filter((item) => item.conversationId !== id),
          };
        }),
      pinChat: (id) =>
        set((s) => ({
          conversations: s.conversations.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c)),
        })),
      appendUserMessage: (text, attachments, targetId, sendBatchId) => {
        let conversationId = targetId ?? get().activeId;
        if (!conversationId || !get().conversations.some((c) => c.id === conversationId)) {
          conversationId = get().newChat();
        }
        const user: ChatMessage = { id: uid("m"), role: "user", content: text,
          ...(sendBatchId ? { sendBatchId } : {}),
          attachments: attachments?.length ? attachments : undefined,
          thinking: "", thinkingDurationMs: 0, createdAt: Date.now() };
        set((s) => {
          const chat = s.conversations.find((item) => item.id === conversationId);
          const storyId = chat && !chat.incognito ? chat.storyId : undefined;
          const files = storyId ? storyFilesFromMessage(text, user.id, user.createdAt, attachments) : [];
          return {
            stories: files.length ? s.stories.map((story) => story.id === storyId
              ? { ...story, files: addNewStoryFiles(story.files ?? collectStoryFiles(s.conversations, story.id), files) } : story) : s.stories,
            conversations: s.conversations.map((c) => c.id !== conversationId ? c : {
              ...c, title: c.messages.length === 0 && !c.incognito && !c.storyId ? titleFrom(text || (attachments?.length ? "附件" : "")) : c.title,
              updatedAt: Date.now(), messages: [...c.messages, user],
            }),
          };
        });
        return { conversationId: conversationId!, user };
      },
      beginAssistantReply: (conversationId) => {
        if (!get().conversations.some((c) => c.id === conversationId)) return null;
        const assistant: ChatMessage = { id: uid("m"), role: "assistant", content: "", thinking: "",
          thinkingDurationMs: 0, createdAt: Date.now(), model: get().model };
        set((s) => ({ conversations: s.conversations.map((c) => c.id !== conversationId ? c
          : { ...c, updatedAt: Date.now(), messages: [...c.messages, assistant] }) }));
        return assistant;
      },
      addUserMessage: (text, attachments) => {
        const { conversationId, user } = get().appendUserMessage(text, attachments);
        const assistant = get().beginAssistantReply(conversationId)!;
        return { conversationId, user, assistant };
      },
      patchMessage: (conversationId, messageId, patch) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  updatedAt: Date.now(),
                  messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)),
                },
          ),
        })),
      patchSummary: (conversationId, patch, archivePrevious) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  updatedAt: Date.now(),
                  summaryArchive: archivePrevious && c.summary?.text
                    ? [...(c.summaryArchive ?? []), c.summary]
                    : c.summaryArchive,
                  summary: {
                    text: "",
                    upToIndex: 0,
                    covered: 0,
                    tokens: 0,
                    sourceTokens: 0,
                    ...(c.summary ?? {}),
                    ...patch,
                    updatedAt: Date.now(),
                  },
                },
          ),
        })),
      clearSummary: (conversationId) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId ? c : { ...c, summary: undefined },
          ),
        })),
      finalizeAssistant: (conversationId, messageId, patch) => {
        set((s) => {
          const chat = s.conversations.find((item) => item.id === conversationId);
          const story = chat?.storyId && !chat.incognito ? s.stories.find((item) => item.id === chat.storyId) : undefined;
          const generated = story && chat?.messages.some((message) => message.id === messageId)
            ? storyFilesFromMessage(patch.content ?? "", messageId, Date.now(), patch.attachments) : [];
          const stories = story && generated.length ? s.stories.map((item) => item.id === story.id
            ? { ...item, files: addNewStoryFiles(item.files ?? collectStoryFiles(s.conversations, item.id), generated) }
            : item) : s.stories;
          // 思考链**不再归档**：回复时当场就能看到，再存一份纯占地方。
          // 老版本存下的那些会在迁移里清掉（见 persist 的 migrate）。
          return {
            stories,
            conversations: s.conversations.map((c) => {
              if (c.id !== conversationId) return c;
              const mode = chatModeSettings(s.settings, Boolean(c.storyId));
              return {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === messageId
                    ? {
                        ...m,
                        ...patch,
                        parts: typeof patch.content === "string" && !patch.parts
                          ? partsFor(patch.content, {
                              enabled: mode.segmentReply !== false,
                              maxParts: mode.segmentMaxParts,
                              maxSentences: mode.segmentMaxSentences,
                            })
                          : patch.parts ?? m.parts,
                        // 思考过程**留在这一条消息里**（折叠块要靠它才展得开），
                        // 但不再另存一份档案 —— 省掉的就是那份重复的。
                        thinking: patch.thinking ?? m.thinking,
                        // 「他说这句时在干什么」：收尾那一刻的状态，按条留痕；
                        // 已经写过就不覆盖（后续 patchMessage 不该冲掉它）
                        status: patch.status ?? m.status ?? currentStatusText(),
                      }
                    : m,
                ),
              };
            }),
          };
        });
      },
      dropMessage: (conversationId, messageId) => {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : { ...c, messages: c.messages.filter((m) => m.id !== messageId), updatedAt: Date.now() },
          ),
        }));
      },
      bumpQuota: () => {
        /**
         * **按模式决定拦不拦**（用户提的："用 API 就算 token，用订阅就显示额度"）。
         *
         *   · 自己填了 key → 花的是他自己的钱 → 只计数，**永不拦** ✅
         *   · 没填（走内置服务端）→ 花的是服务端那把 key → 按窗口上限拦一下 ✅
         *
         * 原来是无条件按 40/5h 拦 —— 结果他用自己 API 测试功能时被拦在门外 ✅
         */
        const s = get();
        const q = rotateQuota(s.quota);
        if (isOwnApi(s.settings)) {
          set({ quota: { ...q, used: q.used + 1 } });
          return true;
        }
        if (q.used >= QUOTA_LIMIT) {
          set({ quota: q });
          return false;
        }
        set({ quota: { ...q, used: q.used + 1 } });
        return true;
      },
      /**
       * 配额重置时间。
       *
       * ⚠️ 这里**绝对不能**调 rotateQuota：窗口一旦过期，它就用 `Date.now()`
       * 造一个新的 windowStart，于是这个选择器每毫秒返回不同的数字 ——
       * zustand 认为快照一直在变，React 会无限重渲染，直接崩到错误边界。
       * （实测：配额过期时打开「我的」必崩，报 Maximum update depth exceeded。）
       * 真正的轮转交给发送消息时的 bumpQuota 去做。
       */
      quotaResetAt: () => get().quota.windowStart + QUOTA_WINDOW_MS,
      toggleMcp: (id) => {
        closeMcpSession(id);
        set((s) => ({
          mcp: s.mcp.map((m) => (m.id === id ? { ...m, enabled: !m.enabled } : m)),
        }));
      },
      addMcp: (server) => set((s) => ({ mcp: [...s.mcp, { ...server, id: uid("mcp") }] })),
      patchMcp: (id, patch) => {
        if (patch.url !== undefined || patch.headersText !== undefined || patch.transport !== undefined || patch.oauth !== undefined || patch.enabled === false) closeMcpSession(id);
        set((s) => ({ mcp: s.mcp.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
      },
      removeMcp: (id) => { closeMcpSession(id); set((s) => ({ mcp: s.mcp.filter((m) => m.id !== id) })); },
      saveDoc: (doc) =>
        set((s) => ({
          docs: [{ ...doc, id: uid("doc"), createdAt: Date.now() }, ...s.docs],
        })),
      deleteDoc: (id) => set((s) => ({ docs: s.docs.filter((d) => d.id !== id) })),
      addDiary: (mood, body, by = "me") => {
        const id = uid("dy");
        set((s) => ({
          diary: [{ id, mood, body, createdAt: Date.now(), by }, ...s.diary],
        }));
        return id;
      },
      patchDiary: (id, patch) =>
        set((s) => ({
          diary: s.diary.map((d) => (d.id === id ? { ...d, ...patch } : d)),
        })),
      deleteDiary: (id) => set((s) => ({ diary: s.diary.filter((d) => d.id !== id) })),
      patchLetter: (id, patch) =>
        set((s) => ({
          letters: s.letters.map((l) => (l.id === id ? { ...l, ...patch } : l)),
        })),

      /* ---------- 动态空间：动态 / 一天一篇日记 / 信 ---------- */

      /* ---------- 小日子：重要日子 / 待办 ---------- */

      addDate: (title, at, yearly, note) => {
        const id = uid("dt");
        set((s) => ({
          dates: [
            ...s.dates,
            {
              id,
              title: title.trim() || "一个日子",
              at: startOfDay(at),
              yearly,
              note: note?.trim() || undefined,
            },
          ],
        }));
        return id;
      },
      deleteDate: (id) => set((s) => ({ dates: s.dates.filter((d) => d.id !== id) })),

      addTodo: (text) => {
        const t = text.trim();
        if (!t) return "";
        const id = uid("td");
        set((s) => ({ todos: [{ id, text: t, done: false, createdAt: Date.now() }, ...s.todos] }));
        return id;
      },
      toggleTodo: (id) =>
        set((s) => ({
          todos: s.todos.map((t) =>
            t.id === id ? { ...t, done: !t.done, doneAt: t.done ? undefined : Date.now() } : t,
          ),
        })),
      deleteTodo: (id) => set((s) => ({ todos: s.todos.filter((t) => t.id !== id) })),
      clearDoneTodos: () => {
        const n = get().todos.filter((t) => t.done).length;
        set((s) => ({ todos: s.todos.filter((t) => !t.done) }));
        return n;
      },

      addMoment: (text, by) => {
        const t = text.trim();
        if (!t) return "";
        const id = uid("mo");
        set((s) => ({
          // 只留最近 60 条，免得本地存储被刷爆
          moments: [{ id, text: t, at: Date.now(), by }, ...s.moments].slice(0, 60),
        }));
        return id;
      },
      deleteMoment: (id) => set((s) => ({ moments: s.moments.filter((m) => m.id !== id) })),

      /**
       * 点赞 / 取消赞（微信那颗心是开关，所以这里做成 toggle）。
       *
       * ⚠️ 两种人都能用：我在界面上点、他走 `moment.like` 动作。
       * 空集合一律**显式写成 `[]`**，不许"删掉这个键"——
       * 页面对 `likes`/`comments` 到处 `.length`，缺键就是红屏（8 号 bug 的根因）。
       */
      toggleMomentLike: (id, by) => {
        const hit = get().moments.find((m) => m.id === id);
        if (!hit) return false;
        const likes = hit.likes ?? [];
        const liked = likes.some((l) => l.by === by);
        set((s) => ({
          moments: s.moments.map((m) =>
            m.id === id
              ? {
                  ...m,
                  likes: liked
                    ? likes.filter((l) => l.by !== by)
                    : [...likes, { by, at: Date.now() }],
                }
              : m,
          ),
        }));
        return !liked;
      },

      /** 评论一条动态（多轮都落在这里）；返回新评论 id */
      addMomentComment: (id, by, text) => {
        const t = text.trim();
        const hit = get().moments.find((m) => m.id === id);
        if (!t || !hit) return "";
        const cid = uid("mc");
        set((s) => ({
          moments: s.moments.map((m) =>
            m.id === id
              ? { ...m, comments: [...(m.comments ?? []), { id: cid, by, text: t, at: Date.now() }] }
              : m,
          ),
        }));
        return cid;
      },

      writeLetter: (title, body) => {
        const id = uid("lt");
        set((s) => ({
          letters: [
            { id, title: title.trim() || "给你的信", body: body.trim(), at: Date.now(), seen: false },
            ...s.letters,
          ].slice(0, 40),
        }));
        return id;
      },
      markLetterSeen: (id) =>
        set((s) => ({
          letters: s.letters.map((l) => (l.id === id ? { ...l, seen: true } : l)),
        })),
      deleteLetter: (id) => set((s) => ({ letters: s.letters.filter((l) => l.id !== id) })),

      todayDiary: () => {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        return get().diary.find((d) => d.createdAt >= start.getTime()) ?? null;
      },
      /**
       * 连续天数。
       *
       * 日记**不限制一天一篇** —— 想写随时写，一条一个时间戳。
       * 这个只用来提醒「至少一天一篇」：今天写了从今天算，没写就从昨天往回算，
       * 所以今天还没写也不会立刻把连续记录打断。
       */
      diaryStreak: () => {
        const days = new Set(
          get().diary.map((d) => {
            const t = new Date(d.createdAt);
            t.setHours(0, 0, 0, 0);
            return t.getTime();
          }),
        );
        if (days.size === 0) return 0;
        const day = new Date();
        day.setHours(0, 0, 0, 0);
        if (!days.has(day.getTime())) day.setDate(day.getDate() - 1);
        let n = 0;
        while (days.has(day.getTime())) {
          n += 1;
          day.setDate(day.getDate() - 1);
        }
        return n;
      },
      markSavedToDocs: (conversationId, messageId) =>
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id !== conversationId
              ? c
              : {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === messageId ? { ...m, savedToDocs: true } : m,
                  ),
                },
          ),
        })),
      enabledTools: () => get().mcp.filter((m) => m.enabled),
    }),
    {
      name: "aster-app",
      version: 1,
      /**
       * 存到 **IndexedDB**，不是 localStorage。
       *
       * 用户实测 localStorage 已占 8.66MB（上限通常 5~10MB）→ 随时写满，
       * 而 localStorage 写满是**静默失败**（新消息存不进去、界面还不报错）。
       * IndexedDB 的额度按磁盘算（用户机器上约 131GB），换算约四百万条消息。
       * 用户说"没啥要备份的，都是测试的记录"，所以老的 localStorage 那份
       * 在第一次写入成功后会被删掉（见 idb-storage.ts）—— 不用做数据迁移。
       */
      /**
       * ⚠️ 这里**不能用 `createJSONStorage`**（2026-10，真机"卡死闪退"的修复）。
       *
       * `createJSONStorage` 会先把整份状态**序列化**成字符串；而我们写新库那条路
       * （`saveLegacyShaped`）拿到字符串后还要 `JSON.parse` **再解析回来** ——
       * 数据一大（背景图/表情都是 base64，几 MB），这一来一回就是两次全量搬运，
       * 手机上是秒级卡顿（真机痕迹：`主线程堵了 6788ms`，堆内存却只有 10MB）。
       *
       * 现在直接用 `PersistStorage`（对象进对象出）+ **写入合并 1 秒一次**：
       * 序列化、解析都省了，写库次数也从"每次变化"降到"每秒最多一次"。
       * 细节见 `idb-storage.ts` 的 `createQidaoPersistStorage`。
       */
      storage: appPersistence,
      // 老快照可能缺 font / textTone / textColor / background 等新字段，
      // 用默认值补齐，避免升级后读到 undefined。
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<AppState> & { memories?: unknown };
        const { palette: _retiredPalette, storyChat, ...storedSettings } = (saved.settings ?? {}) as Partial<Settings> & { palette?: unknown; summaryEvery?: number };
        const savedSettings = migrateContextSettings(storedSettings);
        /**
         * 记忆的结构升级过：老版本存的是 { id, text, createdAt }。
         * 这里平滑转成新结构（自动猜类别、自动找日期），**一条都不丢**。
         */
        const raw = Array.isArray(saved.memories) ? saved.memories : [];
        const looksLegacy =
          raw.length > 0 && typeof (raw[0] as { text?: unknown })?.text === "string";
        const migrated: Memory[] = looksLegacy
          ? fromLegacy(raw as unknown as { id: string; text: string; createdAt: number }[])
          : (raw as Memory[]);
        // 老记忆迁过来时没有连线 —— 按内容补一次，让它们也进"神经网络"
        const memories: Memory[] = looksLegacy
          ? migrated.map((m) => ({
              ...m,
              tags: m.tags.length ? m.tags : autoTag(m.content),
              links: autoLinks(
                migrated.filter((x) => x.id !== m.id),
                m,
              ),
            }))
          : migrated.map((m) => (m.tags.length ? m : { ...m, tags: autoTag(m.content) }));
        /**
         * 世界书是后加的：老存档没有这个字段。
         * 这里补上预设（**全部默认关着**），用户去「我的 → 世界书」自己开。
         *
         * ⚠️ 2026-10：不再直接把存档里那份拿来用 —— 先过 `normalizeWorldBook()`。
         * 起因是"搬家把 keywords/position/enabled 丢掉"→「世界书」那一页红屏 +
         * 他那几条规矩静默失效（详见那个函数的注释）。已经搬坏的档也靠这一步站起来。
         */
        const worldBook: WorldEntry[] = normalizeWorldBook(saved.worldBook);
        /**
         * MCP 的 `tools` 字段升级过：老存档里是**工具名字符串数组**
         * （`["remember","recall"]`），现在是 `McpTool[]`（带说明和参数结构）。
         *
         * 不转的话，老数据在界面上会渲染出一排空白、提示词里会写出一串
         * `- undefined`，模型更调不动。**丢一条都不行**，所以在这里一次性抹平。
         */
        const mcp = (Array.isArray(saved.mcp) ? (saved.mcp as unknown[]) : []).map((raw) => {
          const s = raw as McpServer & { tools?: unknown };
          return {
            ...(raw as McpServer),
            tools: normalizeTools(s.tools),
          };
        });
        return {
          ...current,
          ...saved,
          ...migrateStoryWorldBooks(saved.stories ?? [], saved.storyRoles ?? [], saved.storyWorldBooks ?? []),
          memories,
          worldBook,
          mcp,
          skills: Array.isArray(saved.skills) ? saved.skills.filter((skill) => skill && typeof skill.name === "string" && Array.isArray(skill.files)) : [],
          /**
           * **表情库**：老版本存的是 `stickers: string[]`（那时候还没有分组）。
           * 这里平滑迁到 `{id,url,group}` —— 全部进「未分组」，**一张都不丢**。
           * 新格式已经在用就不动它（用户自己分好的组不能被覆盖）。
           */
          stickerLib: (() => {
            const lib = Array.isArray(saved.stickerLib) ? (saved.stickerLib as Sticker[]) : [];
            if (lib.length > 0) return lib;
            const legacy = (saved as { stickers?: unknown }).stickers;
            return (Array.isArray(legacy) ? legacy : [])
              .filter((u): u is string => typeof u === "string" && u.length > 0)
              .map((url) => ({ id: uid("stk"), url, group: DEFAULT_STICKER_GROUP }));
          })(),
          stickerGroups: Array.isArray(saved.stickerGroups) ? (saved.stickerGroups as string[]) : [],
          /**
           * **情绪记录**：2026-10 词表从 13 组换成 10 组 · 自由词，老记录没有 `group`。
           * 不补的话星屿插件按组上色时历史点全落默认灰蓝。能按主情绪查到组就查，
           * 查不到按旧大类兜底（`inferGroupId`）—— 一条都不丢（用户 m09312 第 6 条）。
           */
          emotionEvents: (Array.isArray(saved.emotionEvents)
            ? (saved.emotionEvents as EmotionEventRecord[])
            : []
          ).map((e) => {
            const group = inferGroupId(e);
            return e.group === group ? e : { ...e, group };
          }),
          // 思考链已经不再归档了（存了也只看得到一次，纯占地方）——
          // 每次加载都清空，把老版本存下的那 18.8KB 腾出来。
          thinkingArchive: [],
          /**
           * 材质在存档边界统一兜一次：老档里的 `frost`（半磨砂，2026-11 下线）
           * 在这里落回纯色 —— 不让一条已下线的值活到 `applyAppearance()` 里
           * 去 `data-material="frost"`（那套变量已经删了，页面会变成裸样式）。
           */
          settings: {
            ...current.settings,
            ...savedSettings,
            storyChat: { ...copyChatModeSettings({ ...current.settings, ...savedSettings }), ...(storyChat ? migrateContextSettings(storyChat) : {}) },
            splashMotion: savedSettings.splashMotion ?? savedSettings.motion ?? "auto",
            material: normalizeMaterial(saved.settings?.material),
          },
        };
      },
      partialize: (s) => ({
        settings: s.settings,
        quota: s.quota,
        // 聊天记录：保存时把**老消息的思考链**丢掉（只留最近 40 条）
        //
        // 为什么必须做：用户实测 localStorage 已占 8.66MB（上限通常 5~10MB），
        // 而里面**思考链占最多**（一条思考经常一两千字），老思考又没人会回去看。
        // 不清的话随时会写满 —— 而且 localStorage 写满是**静默失败**，很危险。
        conversations: conversationsForStorage(s.conversations),
        activeId: s.conversations.find((c) => c.id === s.activeId && !c.incognito)?.id ?? null,
        lastDailyChatId: s.lastDailyChatId,
        stories: s.stories,
        storyRoles: s.storyRoles,
        storyWorldBooks: s.storyWorldBooks,
        model: s.model,
        mcp: s.mcp,
        httpTools: s.httpTools,
        skills: s.skills,
        actionLog: s.actionLog,
        gameStats: s.gameStats,
        gardenChess: s.gardenChess,
        gardenPond: s.gardenPond,
        gardenWalk: s.gardenWalk,
        gardenTarot: s.gardenTarot,
        learnStats: s.learnStats,
        customWords: s.customWords,
        reminders: s.reminders,
        tasks: s.tasks,
        emotionEvents: s.emotionEvents,
        worldBook: s.worldBook,
        chatDrafts: s.chatDrafts,
        memories: s.memories,
        stickerLib: s.stickerLib,
        stickerGroups: s.stickerGroups,
        requestLog: s.requestLog,
        musicEmbeds: s.musicEmbeds,
        dates: s.dates,
        todos: s.todos,
        moments: s.moments,
        letters: s.letters,
        currentEmbedId: s.currentEmbedId,
        docs: s.docs,
        diary: s.diary,
        thinkingArchive: s.thinkingArchive,
      }),
    },
  ),
);

export function applyTheme(_theme?: ThemeId) {
  if (typeof document === "undefined") return;
  /*
    2026-10：深色主题（黄昏/墨色）下线，由「材质」三档取代。
    这里恒定为 dawn（浅色纸底）—— 但**不删** dusk/ink 那两个 CSS 块，
    将来要做夜间模式可以直接复用。
  */
  const theme: ThemeId = "dawn";
  document.documentElement.dataset.theme = theme;
  const color = "#f6f3ee";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", color);
  try {
    /** 主题属于"首屏就要用"的小键：`__root` 里那段同步脚本直接读 `aster-theme`（不能改键名） */
    kvSetRaw("aster-theme", theme);
  } catch {
    /* ignore */
  }
}

const TONE_COLORS: Record<"dark" | "light", string> = {
  dark: "#17130f",
  light: "#f7f4ef",
};

/**
 * 行星/星环的预设颜色。
 *
 * 取自视觉 Skill 的配色原则："冷薄荷青为主 + 雾紫为辅 + 暖金点缀"。
 * 都是中间调，亮主题暗主题都看得见（默认的「跟随文字」则完全随主题走）。
 */
const PLANET_COLORS: Record<"mist" | "violet" | "gold", string> = {
  mist: "#7fa8b8", // 冷薄荷青
  violet: "#9a8cba", // 雾紫
  gold: "#c9a227", // 暖金
};

/**
 * 一个颜色的相对亮度（0~1）。用来判断"这个字色算深还是浅"，
 * 进而决定整套组件要不要翻成深色 —— 文字和底色的对比从这儿开始绑定。
 */
function relativeLum(color: string): number {
  const hex = color.replace("#", "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * 弹层底色要**跟着文字颜色走**，不能跟着主题走。
 *
 * 典型翻车现场：深色背景图 + 强制浅色文字 —— 画布色还是浅的，
 * 弹层就成了白底白字，什么都看不见。所以：浅色文字 ⇒ 深色弹层。
 */
function menuFillFor(textColor: string): string {
  return relativeLum(textColor) > 0.6
    ? "color-mix(in oklab, #131010 90%, transparent)"
    : "color-mix(in oklab, #fffcf8 94%, transparent)";
}

/**
 * 应用外观偏好：正文字体族 + 文字颜色。
 *
 * 文字颜色走 `--aster-fg / --aster-muted / --aster-subtle` 三个变量覆盖，
 * 这样深色背景图上小字看不清时，用户可以强制换成浅色或自定义颜色。
 */
export function applyAppearance(settings: Settings) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const material = materialOf(settings);
  root.dataset.material = material;
  // 液态钩子同时挂到 <html>：抽屉/模型选择/世界书/思考链都 portal 到 body，
  // 不在 AppShell 那颗 .lq-skin 里，只挂根节点时 glass.css 一条都够不着（m02187）。
  root.classList.toggle("lq-skin", material === "liquid");
  root.dataset.font = settings.font ?? "system";
  // 动画开关：auto 时由 CSS 里的 prefers-reduced-motion 决定，on/off 由这里强制定
  root.dataset.motion = settings.motion ?? "auto";
  root.dataset.splashMotion = settings.splashMotion ?? "auto";
  applyChatStyle(root, settings.chatStyle, material);
  if (material === "solid") {
    root.style.setProperty("--k-solid-bubble-opacity", `${solidBubbleOpacity(settings.solidBubbleOpacity)}%`);
  } else {
    root.style.removeProperty("--k-solid-bubble-opacity");
  }

  /**
   * 行星/星环的颜色 —— 跟文字色**独立**。
   *
   * auto（默认）就把覆盖撤掉，让它回到 CSS 里那条
   * `--decor-planet: color-mix(文字色 78%, 强调色 22%)`，也就是跟着文字走；
   * 其余预设/自定义直接给一个固定色。这样调球色永远不会牵动正文文字。
   */
  const planetTone = settings.planetTone ?? "auto";
  if (planetTone === "auto") {
    root.style.removeProperty("--decor-planet");
  } else {
    const color =
      planetTone === "custom"
        ? settings.planetColor || PLANET_COLORS.mist
        : PLANET_COLORS[planetTone];
    root.style.setProperty("--decor-planet", color);
  }

  const tone = settings.textTone ?? "auto";
  if (tone === "auto") {
    root.style.removeProperty("--aster-fg");
    root.style.removeProperty("--aster-user-fg");
    root.style.removeProperty("--aster-muted");
    root.style.removeProperty("--aster-subtle");
    // 弹层底色回到主题自带的那份
    root.style.removeProperty("--aster-menu");
    /*
     * 自动模式：字色跟着主题（深字），组件也保持浅色 —— 两边是一致的。
     * （以后要"按背景图亮度自动翻转"，在这里换成采样结果即可。）
     */
    root.dataset.scheme = "light";
    return;
  }

  const color = tone === "custom" ? settings.textColor || TONE_COLORS.dark : TONE_COLORS[tone];
  root.style.setProperty("--aster-fg", color);
  /**
   * **用户选的字色原值**（另一份拷贝）。
   *
   * 白玻璃（气泡/卡片/输入条/导航）里的字要固定用深色（用户 m02995：白玻璃配浅字看不清），
   * 玻璃容器会把 `--aster-fg` 覆盖成深色；但弹层、选项胶囊还得用"用户原本选的那个颜色"，
   * 所以这里另存一份，别让玻璃那层把原色吃掉。
   */
  root.style.setProperty("--aster-user-fg", color);
  root.style.setProperty("--aster-muted", `color-mix(in oklab, ${color} 76%, transparent)`);
  root.style.setProperty("--aster-subtle", `color-mix(in oklab, ${color} 55%, transparent)`);
  // 文字被强制改色了，弹层底色也得跟着翻，否则白底白字
  root.style.setProperty("--aster-menu", menuFillFor(color));
  /*
   * 选中胶囊用的「字色的对比色」：深字配浅胶囊、浅字配深胶囊。
   * 不这么写的话，浅字模式下 bg-fg + text-bg 会变成白底白字（用户实机截图 m01835）。
   */
  root.style.setProperty("--aster-on-fg", relativeLum(color) > 0.6 ? "#1c1917" : "#f7f2ea");
  /*
   * **基调联动**（2026-10-29）：光把字改成浅色还不够 ——
   * 卡片、按钮、选中态还是浅色玻璃，于是"浅字压浅底"，按钮上的字就糊了。
   * 这里让字色定整套基调：浅字 ⇒ 深组件（data-scheme="dark"），深字 ⇒ 浅组件。
   */
  root.dataset.scheme = relativeLum(color) > 0.6 ? "dark" : "light";
}

/* ══════════════════════════════════════════════════════════════════
   **数据安全带**（2026-10）：设置一变就抄两份
   （小份进 localStorage、整份进独立库 `qidao-safety` —— 见 `lib/data/safety.ts`）
   起因：真机上"搬家后设的背景/模型/密钥"只存在新存储那一份，那份空了就全丢。
   ⚠️ 节流 1.5 秒：设置页拖滑块时不要每秒写十几次。
   ══════════════════════════════════════════════════════════════════ */
if (typeof window !== "undefined") {
  let lastMirror = 0;
  let pending: ReturnType<typeof setTimeout> | null = null;
  useApp.subscribe((state, previous) => {
    if (state.settings === previous.settings) return;
    const now = Date.now();
    const run = () => {
      lastMirror = Date.now();
      /**
       * ⚠️ **现读**设置，不用订阅回调带进来的那份快照：
       * 节流会把这次写推迟 1.5 秒，而"1.5 秒前的设置"可能已经不是最新的了
       * （拖滑块、连着改两处就是这样 → 镜子存了一份半旧的）。
       */
      const latest = useApp.getState().settings as unknown as Record<string, unknown>;
      void import("@/lib/data/safety").then((m) => m.mirrorSettings(latest));
    };
    if (now - lastMirror > 1500) {
      if (pending) { clearTimeout(pending); pending = null; }
      run();
      return;
    }
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      run();
    }, 1500);
  });
}

