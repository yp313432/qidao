import type { DailyRollover } from "./chat-rollover";
import type { ModelId } from "./models";
import type { SummaryBlock } from "./summary";
import type { BackgroundFraming } from "./background-framing";

export type ChatRole = "user" | "assistant";

export type DocumentText = {
  sections: { text: string; page?: number }[];
  pages?: number;
  unreadablePages?: number;
  truncated?: boolean;
};

/** 一条消息上的附件：图片、文件、表情。 */
export type Attachment = {
  id: string;
  kind: "image" | "file" | "sticker" | "audio";
  name: string;
  mime: string;
  size: number;
  /** 图片 / 表情：dataURL */
  dataUrl?: string;
  /** 文本类文件：抽出来的正文（截断过） */
  text?: string;
  /** 正文是否因为太长被截断 */
  truncated?: boolean;
  document?: DocumentText;
  generatedFile?: boolean;
  readError?: string;
  /** 语音消息时长（毫秒） */
  durationMs?: number;
};

/**
 * 心情。日记、动态、信都用这一套。
 *
 * 2026-10：旧的 11 维词表（`lib/state-dims.ts` 的 `DimId`）**连同 `state.report`
 * 一起退场**（用户原话："就是那 11 个就不用了"）—— 现在心情只有一份词表：
 * `lib/emotion-lexicon.ts` 的 10 组（星屿插件那一份；2026-10 起上报改自由词）。
 *
 * 这里刻意**不收窄成字面量联合**：那些参考说法由插件持有，收窄等于在这里抄第二份
 * （正是这次要除掉的东西）。显示走 `emotion-lexicon.ts` 的 `moodDisplay()`，
 * 表外的旧值原样显示、不留空白。
 */
export type MoodId = string;

/** 谁给这条动态点了赞（同一个人只留一条） */
export type MomentLike = { by: "ai" | "me"; at: number };

/** 一条动态下面的评论（多轮：他评我、我评他都在这里，按时间正序） */
export type MomentComment = { id: string; by: "ai" | "me"; text: string; at: number };

/**
 * 一条「动态」（朋友圈里那一条）。
 *
 * by 表示是他发的还是我自己发的。
 *
 * ── 2026-10 改成"仿微信朋友圈"的两处（见 `qidao-docs/4号方案-动态改朋友圈.md`）──
 *   · **心情标签退役**：`mood` 变可选、**新动态不再写**、界面也不显示。
 *     旧存档里那份心情**留在数据里不删**（切回老存储还要原样拼回去），只是不再出现。
 *   · **新增点赞与评论**：`likes` / `comments` 缺省就是"没有"——
 *     ⚠️ 旧动态没有这两个键，读的时候一律 `(m.likes ?? [])` 兜底（别直接 `.length`）。
 */
export type Moment = {
  id: string;
  /** ⚠️ 已退役的旧字段：只读旧数据、不再新增、不显示（理由见上） */
  mood?: MoodId;
  text: string;
  at: number;
  by: "ai" | "me";
  /** 点赞（谁点的、什么时候）。缺省 = 没人点过 */
  likes?: MomentLike[];
  /** 评论（多轮）。缺省 = 还没有评论 */
  comments?: MomentComment[];
};

/** 一封他写给我的信。 */
export type Letter = {
  id: string;
  title: string;
  body: string;
  at: number;
  /** 有没有"拆开"看过 —— 没看过的，一进前端就会跳出信封动画 */
  seen: boolean;
};

/** 一个重要日子：生日、纪念日、约好的那天。 */
export type ImportantDate = {
  id: string;
  title: string;
  /** 那一天的 0 点 */
  at: number;
  /** 每年重复（生日、纪念日）；false = 就那一天 */
  yearly: boolean;
  note?: string;
};

/** 待办：一件要做的事。 */
export type Todo = {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
  doneAt?: number;
};

/** 外链歌单：一条官方外链播放器。 */
export type MusicEmbed = {
  id: string;
  service: "netease" | "qq" | "spotify";
  serviceLabel: string;
  kind: "song" | "playlist" | "album" | "radio" | "artist";
  sourceId: string;
  /** 官方外链播放器地址（iframe src） */
  embedUrl: string;
  height: number;
  /** 用户粘进来的原始链接，方便回看与重贴 */
  sourceUrl: string;
  addedAt: number;
};

/** 一次请求的用量与提示词指纹。 */
export type RequestLogEntry = {
  cacheTrace?: import("./prompt-cache.ts").ClaudeCacheTrace;
  at: number;
  promptHash: string;
  systemTokens: number;
  model: string;
  prompt?: number;
  completion?: number;
  cached?: number;
  cacheWritten?: number;
  cacheWritten5m?: number;
  cacheWritten1h?: number;
  /** 这一轮发给上游的工具定义（JSON Schema）约多少 token —— 没走原生工具就是 0 */
  tools?: number;
  /** 一条回复可能请求模型多次；逐次记录，避免合计与单次输入混用。 */
  requestId?: string;
  purpose?: "chat" | "tool" | "continuation" | "recovery" | "summary";
  replyId?: string;
  conversationId?: string;
  requestIndex?: number;
  upstream?: string;
  inputEstimate?: import("./request-accounting").InputEstimate;
};

/**
 * 原生 tools 循环里**一次工具调用**的记录（调了什么、什么参数、结果如何）。
 *
 * 放在 `types.ts` 而不是 `lib/tool-loop.ts` 是为了破循环依赖：
 * 消息里要存它（`ChatMessage.rounds`），而 tool-loop 又要读 `AppAction`。
 */
export type ToolCallRecord = {
  /** 执行器解析出的显示标题；外部工具的名字不必从原始参数里猜。 */
  title?: string;
  /** 上游给的工具名（内部动作是 `navigate` 这种点号换下划线的形式） */
  name: string;
  /** 换回内部 kind；不是我们的工具就是 null（模型瞎编的） */
  kind: string | null;
  /** 模型给的原始参数字符串（**不解析**，原样留着才看得出它到底写了什么） */
  args: string;
  /** 回灌给模型的那句人话结果 */
  result: string;
  /**
   * ⭐ 界面上那一行"永远有回话"的结论：`✅ 动作名 · 结果` / `❌ …` / `⚠️ 没有叫 … 的动作`。
   *
   * 跟 `result` 分开的原因：`result` 是给**模型**看的（可以说长、说细），
   * 这一行是给**用户**看的（一眼看完成没成）。两边说的是同一个事实。
   * 老存档里没有这一格（那时只有 result），界面上会退回按 `result` 渲染。
   */
  notice?: string;
  /** 结局分类（没匹配上 / 参数错 / 被拒绝 / 其实没做成 …），界面上用来上色 */
  category?: "ok" | "denied" | "unknown" | "badargs" | "refused" | "pending" | "skipped";
  /** 有没有真的执行成功（被拒绝、参数坏、认不出工具名都是 false） */
  ok: boolean;
};

/**
 * 一条回复里**按发生顺序**记下来的一步（用户 m12579 定的形态）。
 *
 * Claude 那种思考链不是"思考区 + 动作区"两块，而是一条线：
 * 想 → 做 → 想 → 做。要在界面上还原这个顺序，就得在流式的时候**当场记下来**，
 * 而不是收尾时把"整段思考 + 全部调用"分别存两格（那样顺序永远是"先想后做"）。
 *
 * ⚠️ 老消息没有 `ChatMessage.steps` —— 界面退回"先把思考整段显示，再列调用"，
 *    跟以前一样，不重写历史。
 */
export type ChatStep =
  | { kind: "think"; text: string }
  | { kind: "call"; call: ToolCallRecord };

export type ChatMessage = {
  /** Local display group for user messages confirmed with one press of the paper plane. */
  sendBatchId?: string;
  cacheIncomplete?: boolean;
  id: string;
  role: ChatRole;
  content: string;
  thinking: string;
  thinkingDurationMs: number;
  /** Request diagnostics are UI data, never assistant dialogue sent upstream. */
  requestError?: string;
  /** Final assistant round only; display thinking can span multiple tool rounds. */
  reasoningContent?: string;
  createdAt: number;
  model?: ModelId;
  savedToDocs?: boolean;
  /** Summary source IDs stored by older versions. */
  summarySources?: string[];
  recallIds?: string[];
  recallTrace?: { id:string; route:string; tokens:number; hash:string; length:number }[];
  storyWritings?: StoryWriting[];
  /** 用户对这条回复的反馈 */
  feedback?: "up" | "down";
  /** 这条消息带的图片 / 文件 / 表情 */
  attachments?: Attachment[];
  /** 上游返回的用量（输入/输出/缓存命中），用于可视化 */
  usage?: {
    /** 本次回复实际发出的模型请求数；工具估算与输入合计按同一批请求统计。 */
    requests?: number;
    prompt?: number;
    completion?: number;
    cached?: number;
    cacheWritten?: number;
    total?: number;
    /**
     * 这一轮压在 tools 字段里的工具定义占多少 token（用户 m08850："能把这部分算出来吗，
     * 就写在输入输出命中那一行"）。降级模式没有 tools 字段 → 不写，界面也就不显示。
     */
    tools?: number;
  };
  /** 这条是**定时任务**让他主动说的，不是用户问的（聊天里会带一个小标记） */
  scheduled?: boolean;
  /**
   * `wake` 是主动唤醒，兼容旧版后台已入库的消息。`cron` 是定时任务。
   */
  origin?: "wake" | "cron";
  /**
   * 这一轮他"真的动过手"的记录（原生 tools 循环里每一轮调了什么、成没成）。
   *
   * 为什么要存进消息里：**动作闸门那张卡片是瞬时的**（点完就没了），
   * 事后回看这条回复时"他刚才到底干了什么"就查不到了。用户报过
   * "他说他执行了，但什么都没发生" —— 有了这份记录，"哪一步没成"当场看得见。
   */
  rounds?: { round: number; calls: ToolCallRecord[] }[];
  /**
   * 这条回复的过程线（想 → 做 → 想 …），点开思考链时按这个顺序显示。
   * 只在原生 tools 那条路上有；降级模式没有工具调用，只有一段思考。
   */
  steps?: ChatStep[];
  /**
   * **分段回复**：这条正文该切成几个气泡显示（一条一个）。
   *
   * ⚠️ 它只是**渲染提示** —— `content` 仍然是完整原文（= `parts.join("")` 的那份内容）。
   * 所以记忆 / 总结 / 导出 / 搜索 / 上下文拼装**一处都不用改**，它们只读 `content`。
   * 只有真的切成 2 条以上才会写这一格；老消息没有它 → 按一条显示（向后兼容）。
   */
  parts?: string[];
  /**
   * 他说这句话的时候**在干什么**（"钓鱼中" / "浇花" / "空闲"）。
   *
   * 由收尾那一刻的 `aiStatus` 抄进来（见 `lib/ai-status.ts`）：状态是**按条**留痕的，
   * 所以回头看历史时能知道他当时在花园还是在棋桌，而不是全都显示"现在"的状态。
   */
  status?: string;
};

/**
 * 世界书条目（也叫"思考引导"）。
 *
 * 用户的原话："把思考链做一个注入信息，像世界书一样，引导修改他的思考方式"。
 * 于是每条 = 关键词 + 内容 + 注入位置：
 *   · position "system"（或关键词留空）→ **每轮都进系统提示词**，
 *     适合放"别想太久""先给结论""不确定就说不确定"这类**行为准则**
 *   · position "tail"（关键词非空）→ 只有聊到关键词才注入，
 *     而且挂在**最后一条用户消息的尾部**（系统提示词不动 → 前缀缓存不受影响）
 * 默认都关着，用户自己开 —— 不然就是悄悄改他的性格。
 */
export type WorldEntry = {
  id: string;
  /** 给用户看的名字（可空，列表里会拿内容开头当标题） */
  title?: string;
  /**
   * 触发关键词；留空 = 常驻。
   *
   * ⚠️ 2026-10 起是**可选**的，别写 `e.keywords.length`：
   * 搬家那一版曾经把这个键整个丢掉（旧档/搬坏的档里就是没有），
   * 而"世界书"那一页直接读 `.length` → **整页红屏**（用户真机截图）。
   * 读的时候一律 `(e.keywords ?? [])`；进 store 的那道口会把它补齐（见 store.ts 的 normalizeWorldBook）。
   */
  keywords?: string[];
  content: string;
  position: "system" | "tail";
  enabled: boolean;
  createdAt: number;
};

/* ------------------------- 情绪事件（新词表） ------------------------- */

/**
 * 情绪事件的六个维度（跟插件的 `EmotionDimensions` 一一对应）。
 * 都是 0~1。**稀疏上报**：没报的当 0。
 */
export type EmotionDimensionScores = {
  attraction: number;
  longing: number;
  shyness: number;
  restraint: number;
  warmth: number;
  unease: number;
};

/**
 * 一条依据。**要么引原话、要么自己写摘要**，不许两样都塞。
 * · `quote`：只引引起波动的那一句，≤ 40 字（截断在 `lib/emotion-lexicon.ts`）
 * · `summary`：他自己写的一句摘要，≤ 20 字
 */
export type EmotionEvidenceInput = { quote?: string; summary?: string };

/** 去记忆里检索相关条目的钥匙。 */
export type EmotionMemoryQuery = { emotion: string; topic?: string };

/** 氛围档位（跟插件 `IntimacyMode` 同一套值）。 */
export type EmotionSuggestedMode = "daily" | "affectionate" | "flirtatious" | "intense";

/** 五个大类（跟插件 `SceneCategory` 同一套值）。 */
export type EmotionSceneCategory = "base" | "intimacy" | "tension" | "cognition" | "expression";

/**
 * AI 上报的一笔情绪事件（2026-10 起：自由词 + 10 组）。
 *
 * 谁写的：AI 自己，用 `emotion.report` 动作（L0 静默，见 lib/actions.ts）。
 * 给谁看：「星屿」插件 —— `src/plugins/emotion-lifeform/lib/emotion/qidao-scenes.ts`
 * 把它映射成插件要的 `EmotionEvent`（0~1 → 0~100 之类的换算也在那一层）。
 *
 * ⚠️ 2026-10：这是**唯一**一份情绪档案了 —— 旧的 `StateSample`（那朵花的 11 个维度）
 *    跟着 `state.report` 一起删掉，不再"两套各存各的"。
 */
export type EmotionEventRecord = {
  turn?: { conversationId: string; messageId: string };
  id: string;
  /** 事件时间（ms）—— 插件的时间轴用它，别用"读出来的时间" */
  at: number;
  /** 主情绪：**自由概括 1~5 字**（超 5 字截断；2026-10 用户 m08526 定的） */
  primaryEmotion: string;
  /** 10 组互斥的分组 id（bright / calm / low / angry / uneasy / close / flutter / jealous / restrained / curious） */
  group?: string;
  /** 次情绪 0~2 个，同样是自由词（各截 5 字） */
  secondaryEmotions: string[];
  /** 0~1 */
  intensity: number;
  /** 0~1 */
  confidence: number;
  dimensions: EmotionDimensionScores;
  suggestedMode: EmotionSuggestedMode;
  category: EmotionSceneCategory;
  /** 最多 2 条（通常 1 条） */
  evidence: EmotionEvidenceInput[];
  memoryQuery: EmotionMemoryQuery;
  /** 目前只有这一种来源（当前文本推断） */
  sourceType: "conversation_inference";
};

/**
 * 定时任务：到点让他自己醒过来说一句 / 做一件事。
 *
 * 说清能做到哪一层（安卓的限制）：
 *   · App 活着（或刚打开）→ 真的到点生成一句话，发进对话 ✅
 *   · App 完全关闭 → 由**原生通知**准时响，点开时把那句话补上 ✅
 *     （WebView 里的 JS 被系统停掉后，没人能替它调模型 —— 这是安卓的规矩）
 */
export type ScheduledTask = {
  id: string;
  /** 云端只生成一条消息，结果写入这里指定的普通对话。 */
  cloudConversationId?: string;
  /** 让他做什么：自由描述，例如「跟我说句早安，顺便提一下今天该干的事」 */
  prompt: string;
  /** 每天几点（HH:MM）。空表示"一次性"，用 at 字段 */
  time?: string;
  /** 一次性任务的时间戳 */
  at?: number;
  enabled: boolean;
  /** 要不要同时推一条系统通知 */
  notify: boolean;
  /** 每天最多跑几次这种护栏由守护进程统一管；这里记最后一次跑的时间 */
  lastRunAt?: number;
  /** 今天已经跑过的日期（YYYY-M-D），避免同一天重复触发 */
  lastRunDay?: string;
  createdAt: number;
};

export type Conversation = {
  rollover?: DailyRollover;
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  incognito: boolean;
  storyId?: string;
  chapter?: number;
  storyWindow?: StoryWindow;
  storyWindowTitle?: string;
  continuation?: { sourceId: string; summary: string; recent: string[]; uncovered: string[] };
  /**
   * **更早那部分的滚动摘要**（见 `lib/summary.ts`）。
   *
   * 长对话超预算时，原来是把更早的消息**整条丢掉**（"忘掉"）——
   * 而前面那些"我们定过什么、他喜欢什么、还有什么事没做完"恰恰最值钱。
   * 现在丢掉之前先让 AI 压成一份**只记事实**的摘要，挂在历史最前面继续用。
   *
   * 界面上：对话顶部一条可展开的线，**能看、能改**（用户明确要求能编辑）。
   */
  summaryArchive?: NonNullable<Conversation["summary"]>[];
  summary?: {
    rolloverCovered?: number;
    title?: string;
    fromIndex?: number;
    text: string;
    /** 独立要点。空数组表示没有可用要点，未定义时按旧摘要兼容。 */
    blocks?: SummaryBlock[];
    /** 已经摘到第几条（不含）—— 之前那些消息都在摘要里了 */
    upToIndex: number;
    /** 一共吸收了多少条 */
    covered: number;
    /** 摘要自身 token（估算）—— 界面上用它说明"省了多少" */
    tokens: number;
    /** 生成时那批原文的 token —— 跟上面一比就是省了多少 */
    sourceTokens: number;
    /**
     * 第几次摘要（0 = 第一次）。仅用于记录总结次数，不再按记忆年龄分配删减配额：
     * 此前重要的经历和约定由自然回顾继续保留。
     */
    passes?: number;
    updatedAt: number;
  };
};

export type MessageStyle = "bubble" | "plain";

export type StoryWindow = {
  id: string;
  title: string;
  opening?: string;
  start?: "branch" | "fresh";
  roleIds?: string[];
};

export type StoryWorldBook = { id: string; title: string; entries: WorldEntry[] };
export type StoryWorldSelection = { bookId: string; entryIds?: string[] };

export type StoryRole = {
  id: string;
  name: string;
  background: string;
  personality: string;
  voice: string;
  goal: string;
  avatar?: string;
  worldEntries?: WorldEntry[];
  hiddenFromPicker?: boolean;
};

export type StoryFile = { id: string; title: string; kind: "html" | "svg" | "image"; source: string; updatedAt: number };

export type Story = {
  id: string;
  title: string;
  roleId: string;
  roleIds?: string[];
  playerRoleId?: string;
  player: { name: string; background: string; relationship: string; avatar?: string };
  messageStyles?: { ai?: MessageStyle; user?: MessageStyle };
  worldSelection?: StoryWorldSelection[];
  opening: string;
  perspective: "first" | "third";
  supportingCast: boolean;
  readGlobalMemory: boolean;
  worldEntries: WorldEntry[];
  memories: (Memory & { storyWindowId?: string })[];
  files?: StoryFile[];
};

export type StoryWriting = { kind: "letter" | "diary"; title: string; author: string; body: string };

export type ThemeId = "dawn" | "dusk" | "ink";

/**
 * 材质（2026-11 收敛成两档，取代原来三档）：
 *
 * - `solid`  纯色：实色卡，不模糊、不开 backdrop-filter，靠线和一点阴影分层
 * - `liquid` 液态玻璃：极透、**一点模糊都不要**，背景的彩色直接映进来（未上线）
 *
 * 半磨砂 `frost` 已下线（用户 m06619）。老存档里的 `frost` 由
 * `src/lib/material.ts` 的 `normalizeMaterial()` 在存档边界落回 `solid`。
 *
 * 跟 `theme`（配色）是正交的两件事：`data-theme` 管底/字/强调色，
 * `data-material` 管卡片怎么画 —— 每个材质一套变量，写在
 * `src/styles/modes/<id>.css`，文件里**只有变量、没有选择器**，两套互不引用。
 */
export type MaterialId = "solid" | "liquid";

/** 正文字体族 */
export type FontId = "system" | "serif" | "kai" | "mono";

/** 文字颜色：auto 跟随主题，dark/light 强制明暗，custom 用 textColor */
export type TextTone = "auto" | "dark" | "light" | "custom";

/**
 * 小宇宙里行星/星环的颜色。
 *
 * 跟**文字色**是两回事 —— 用户："球体颜色和字体颜色做个切割吧，
 * 她两分开，不放一起，不然不好同时兼顾"。
 *
 *   auto   跟随文字色（默认）—— 换深色背景时不会出现"背景黑了、行星还黄"
 *   mist   冷薄荷青（跟视觉 Skill 的"冷薄荷青为主"一致）
 *   violet 雾紫（Skill 里的辅色）
 *   gold   暖金（Skill 里的点缀色）
 *   custom 自定义，用 planetColor
 */
export type PlanetTone = "auto" | "mist" | "violet" | "gold" | "custom";

export type BackgroundSettings = {
  /** 用户上传的自定义背景图（dataURL，空字符串表示未上传） */
  image: string;
  framing?: BackgroundFraming;
  /** 背景模糊程度 px */
  blur: number;
  /** 背景暗化程度 0..0.8（对应 brightness(1 - dim)） */
  dim: number;
  /** 背景不透明度 0..1 */
  opacity: number;
};

export type ReplyStyle = "default" | "concise" | "explanatory";

/**
 * 用户自己加的**插件**（玩乐 → 插件）。
 *
 * 用户原话："点进去写上地址和名字，就能插进去了"。
 * 存的就这三样：名字、一句说明、地址（外加一个开关）。
 */
export type CustomPlugin = {
  openMode?: "browser" | "embed";
  id: string;
  name: string;
  hint: string;
  /** 要打开的地址（http(s)://…） */
  url: string;
  /** 从聊天保存的网页源码。此类插件使用隔离预览。 */
  htmlSource?: string;
  enabled: boolean;
  createdAt: number;
};

export type ChatSurface = "bubble" | "composer";
export type ChatSurfaceStyle = Partial<Record<"radius" | "border" | "blur" | "fill" | "refraction", number>>;
export type ChatStyle = Partial<Record<ChatSurface, ChatSurfaceStyle>>;

export type ChatModeSettings = Pick<Settings,
  "contextBudget" | "keepRecent" | "autoCompact" | "summaryEarlyTokens" | "compactAt" | "recallEnabled"
  | "segmentReply" | "segmentMaxParts" | "segmentMaxSentences" | "segmentDelayMs"
  | "segmentSmartDelay" | "segmentPacing" | "segmentCharDelayMs"
>;

export type Settings = {
  storyChat?: ChatModeSettings;
  aiMessageStyle?: MessageStyle;
  userMessageStyle?: MessageStyle;

  displayName: string;
  /**
   * **他该用哪个"她/他"称呼你**（2026-10 用户点名要的）。
   *
   * 用户原话："我是女的，凡事跟我相关的应该是女她，包括之前他思考链里我没提醒也是用的男他，
   * 说了才改。要不要给我头像下面设置个性别设置，让 AI 能知道的。"
   *
   * 取 ""（不说）/ "女" / "男"。老存档没有这个字段 → 当 "" 处理（不提，别瞎猜）。
   * 系统提示词 + 说明书都带上（`prompt.ts` / `manual.ts`）——
   * ⚠️ 思考链里的字是他自己写的，只能靠提示词约束，界面无从替换。
   */
  userGender?: "" | "女" | "男";
  /** AI 的名字（用户自填，空则用默认名） */
  aiName: string;
  /** AI 的头像（dataURL，空表示用默认标识） */
  aiAvatar: string;
  /** 他的人设/自述（他可以自己改，会进系统提示词） */
  /** 我自己的头像（dataURL，空表示用名字首字） */
  userAvatar: string;
  theme: ThemeId;
  /** 材质两档，默认为纯色。 */
  material?: MaterialId;
  font: FontId;
  /**
   * **对话框（玻璃输入框）自选的渐变色**（2026-11 用户要的）。
   *
   * 用户原话："能不能把对话框的彩色渐变效果改成可选择的啊，就是我任选几种颜色组成渐变，
   * 这样我换背景时，他能搭起来。"
   *
   * 存 2~3 个 hex（如 `["#f3a4c5", "#a7dbe4", "#a8baf0"]`）；空/缺省 = 默认那套粉青蓝。
   * 只影响 `.glass-float` 那层渐变（背景色、模糊不变），由 `ComposerTint` 写成
   * `--q-tint-1..3` 三个 CSS 变量 —— 换主题/换背景时它会跟着用户挑的色走。
   */
  composerTint?: string[];
  chatStyle?: ChatStyle;
  /** 纯色消息气泡填充的不透明度，0–100。 */
  solidBubbleOpacity?: number;
  textTone: TextTone;
  textColor: string;
  /**
   * 小宇宙里行星/星环的颜色（跟文字色独立，见 PlanetTone 的说明）
   */
  planetTone: PlanetTone;
  planetColor: string;
  /**
   * 「认识的日子」—— 玩乐区首页那个 `NNN DAYS TOGETHER` 用它算天数。
   *
   * 用户自己填（"用户自己填日子"）。格式 YYYY-MM-DD，空表示没填 ——
   * 那时卡片会显示一句"去我的空间填个日子"，而不是编一个数字出来。
   */
  togetherSince: string;
  showThinking: boolean;
  saveThinking: boolean;
  /**
   * 引用（我引他 / 他引我）总开关，默认开（2026-11 用户要求「已经有功能要有开关」）。
   *
   * 关掉 = 长按菜单里没有「引用这一句」，提示词里也不教他引用；
   * 已经存进历史的老消息照常显示（不删数据）。
   */
  quoteEnabled?: boolean;
  notifications: boolean;
  capsuleOverlayEnabled?: boolean;
  /**
   * 定位。默认**关**。
   *
   * 开了之后，地名会进"此刻的情况"给模型看 —— 也就是说会发给你接的那家 AI。
   * 这是隐私相关的事，所以默认关、设置里随时能关，开启时界面会明确说明。
   */
  geoEnabled: boolean;
  /** 最近一次拿到的地名（如「北京市朝阳区」） */
  geoLabel?: string;
  /** 什么时候拿到的 */
  geoAt?: number;
  /**
   * `geoLabel` 是**哪条路**来的（"system" = 系统定位，"ip" = 按 IP 认的城市）。
   *
   * 为什么要记（2026-11 真机 bug）：IP 只能给到城市级、而且经常认错（用户人在河北，
   * IP 库把他认成海南）。原来它和系统定位**共用同一个 30 分钟缓存**，于是一次 IP 失败
   * 就把好地点覆盖掉、并且**粘住半小时**（用户："我点刷新还是刷到了海南"）。
   * 现在按来源分开算新鲜度（见 where-am-i.ts 的 IP_PLACE_TTL）。
   */
  geoSource?: "system" | "ip";
  /**
   * `geoPlaceId` 是**为哪个手填地点**查出来的。
   *
   * 为什么要这个（2026-11 真机 bug）：原来只有 `geoPlaceId`，谁留下的都分不清 ——
   * 用户在手填框里换了地方，代码仍然拿**上一个地方**的和风编号去查天气，
   * 表现就是"名字变了、天气没变"。现在编号必须跟"它是为哪串文字查的"对得上才敢用。
   */
  geoPlaceFor?: string;
  /**
   * `weatherText` 是**为哪个查询**查出来的（和风 id 或「经度,纬度」）。
   *
   * 同一个 bug 的另一半：天气缓存原来只按"15 分钟内"判新鲜，不认地点 ——
   * 换个地方点刷新，15 分钟内照样把旧天气端出来。现在查询对不上就重查。
   */
  weatherFor?: string;
  quotaAlerts: boolean;
  diaryReminders: boolean;
  /** 旧活跃度设置，用于兼容已有的次数与自由活动选项。 */
  wakeLevel?: "quiet" | "daily" | "active";
  /** 旧版自主行为总开关，用于恢复自由活动的选择。 */
  autonomyEnabled?: boolean;
  freeActivityEnabled?: boolean;
  /** 旧版动态回响开关，用于迁移前台主动回应。 */
  echoEnabled?: boolean;
  /** 日记提醒时间，形如 "21:00" */
  reminderTime: string;
  /** 上下文预算（估算 token 数） */
  contextBudget: number;
  /** 至少保留最近多少条消息（预算再紧也不裁） */
  keepRecent: number;
  /** 超预算时自动折叠更早的消息 */
  autoCompact: boolean;
  /** 自动摘要开始整理的未摘要历史 token 数。 */
  summaryEarlyTokens?: number;
  /**
   * 对话时要不要翻旧记忆/旧摘要（默认开）。
   *
   * 用户 m00490："记得加上开关，我可以控制"。关掉之后这一轮完全不检索：
   * 旧记忆、旧摘要都不带；当前会话的近期摘要仍照旧接上下文（不然会断片）。
   */
  recallEnabled?: boolean;
  /**
   * 每次最多带回多少 token 的旧回忆（400/800/1200/1600，默认 800）。
   * 按真实估算累计，超了就从相关度最低的块开始丢。
   */
  recallBudget?: number;
  /**
   * 二次检索（默认开）：第一轮命中的块里有没讲清的专名/指代时，再查一次旧摘要。
   * 只跳一跳，第二次最多 2 块，仍然受上面的总预算限制。
   */
  recallHop?: boolean;
  /** 用到预算的百分之多少开始折叠 */
  compactAt: number;
  /** 思考档案保留天数，0 = 永久保留 */
  thinkingKeepDays: number;
  /** 语音语言（zh-CN / en-US / … / auto） */
  voiceLang: string;
  /** 语音页是否显示字幕 */
  voiceSubtitles: boolean;
  /** 外链播放页上那句装饰用的句子（可自己改） */
  embedQuote: string;
  /**
   * 「时感」网页的地址。
   *
   * 留空 = 自动：按你现在访问栖岛用的主机名推到 :8081 ——
   * 电脑上打开就是 localhost:8081，手机上打开就是局域网IP:8081，
   * 免得在两台设备上来回改。
   */
  shiganUrl: string;
  /**
   * 和风天气的 API Key（只存这台设备）。
   *
   * 为什么换成和风：原来「知道你在哪」用 OpenStreetMap 反查地名，
   * 那个服务**国内经常连不上**（用户实测："定位订不了"）——
   * 坐标拿得到，卡在"坐标 → 地名"这一步。
   * 和风是国内服务、免费额度每月 5 万次，而且它的 GeoAPI 顺便把
   * 反查地名也解决了，一次配好两件事都能用。
   */
  qweatherKey: string;
  /**
   * 和风的**专属 API Host**（形如 `xxxxx.re.qweatherapi.com`）。
   *
   * 必须让用户填：和风早就不是统一的 `devapi.qweather.com` 了，
   * 每个账号一个专属域名，填错就直接调不通。
   */
  qweatherHost: string;
  /** 缓存的天气一句话（"晴 22°C"）—— 进"此刻的情况"，首页也用它 */
  weatherText: string;
  /** 上面那条天气的时间戳；超时就不提了，免得说"现在晴"其实是昨天 */
  weatherAt: number;
  /** 手动指定的地点（不想用自动定位时填它，例如"北京市朝阳区"） */
  manualPlace: string;
  /**
   * 当前地点的**和风编号**（例如北京 101010100）。
   *
   * 查天气要用它 —— 比用文字名再搜一次省一次请求，
   * 而且自动定位那条路本来就能从 GeoAPI 顺手拿到。
   */
  geoPlaceId: string;
  /** 音乐播放页自己的背景图（没设就用主页背景） */
  musicImage: string;
  musicBackgroundFraming?: BackgroundFraming;
  /** 日记动态页自己的背景图（没设就用主页背景） */
  diaryImage: string;
  diaryBackgroundFraming?: BackgroundFraming;
  /**
   * **朋友圈的封面图**（2026-10 用户要的仿微信朋友圈："上面是一个背景，
   * 点击还可以从相册换"）。dataURL，存在设置里 —— 跟 `diaryImage` 同一个路数。
   * 空 = 还没设过，页面显示"点一下选一张"的占位。
   */
  momentsCover: string;
  /**
   * 动画：auto = 跟随系统的「减弱动态效果」；on = 始终开启；off = 关闭。
   * 系统开了「减弱动态效果」时，浏览器会把所有动画压成 0.01ms —— 那就是"看不到动态"。
   */
  motion: "auto" | "on" | "off";
  splashMotion?: Settings["motion"];
  /**
   * 对话正文字号。
   *
   * 用户反馈："铺满屏幕看着局促，字大一点更大气" —— 所以给四档，
   * 默认「标准」，想要舒展就调大（顺便留白也更好看）。
   */
  chatFontSize: "small" | "normal" | "large" | "xlarge";
  /**
   * 最大输出长度（token）。0 = 跟随所选档位的默认值。
   *
   * 用户报过两次"思考链太长被掐断、只剩空回复"。
   * 有些网关把思考也算进这个额度，所以调大能缓解；
   * 但调太大某些模型会直接报错，所以做成可调、默认跟随档位。
   */
  maxTokens: number;
  voiceReplies: boolean;
  /** 朗读语速（0.5~2，1 = 正常） */
  voiceRate: number;
  /** 朗读音调（0.5~1.8，1 = 原声；调低更沉稳，调高更年轻） */
  voicePitch: number;
  /** 指定的音色（浏览器里 voiceURI；留空 = 自动挑一个） */
  voiceURI?: string;
  /**
   * 独立的**语音服务**（语音转文字 + 文字转语音）。
   *
   * 为什么需要它：安卓 WebView 没有语音识别；而荣耀手机的系统识别就是 YOYO ——
   * 它会自己接话、不把文字还回来，等于堵死。所以改走"自己录音 → 上传转文字"。
   * 一家（比如硅基流动）同时提供 ASR 和 TTS，所以共用一个地址 + key。
   */
  voiceBaseUrl?: string;
  voiceApiKey?: string;
  /** Saved separately so switching voice providers does not submit a key to another provider. */
  voiceProviderProfiles?: Partial<Record<"openai" | "elevenlabs" | "dashscope" | "minimax", {
    voiceBaseUrl?: string;
    voiceApiKey?: string;
    voiceAsrModel?: string;
    voiceTtsModel?: string;
    voiceTtsVoice?: string;
  }>>;
  /**
   * "听"单独指一家（用户 m11063 选定"混搭"）。
   *
   * 百炼只有"说"，所以想用它的嗓子又说得出话，就得让转文字走别家。
   * 留空就跟随上面的主配置。
   */
  voiceAsrBaseUrl?: string;
  voiceAsrApiKey?: string;
  /**
   * 按情绪调整语气（百炼专用，默认开）。
   *
   * 用户 m10841：百炼的语音能"按情绪念"。实现是合成时带一句 `instruction`
   * （自然语言描述怎么念），取自最近一次情绪上报的 group。
   * 关掉就一律平着念。
   */
  voiceEmotionTags?: boolean;
  /**
   * 他**用语音气泡回**的时机（用户 m11313 定的规则）。
   *
   * - `whenVoice`（默认）：只要你先发过语音，他这一轮就用语音回 —— 像微信对讲；
   * - `always`：他每条都用语音回（贵，但全程语音）；
   * - `off`：只发文字（长按他/我的语音气泡仍能转文字）。
   */
  voiceBubbleReply?: "off" | "whenVoice" | "always";
  /** 转文字的模型名，如 FunAudioLLM/SenseVoiceSmall */
  voiceAsrModel?: string;
  /** 合成的模型名，如 FunAudioLLM/CosyVoice2-0.5B */
  voiceTtsModel?: string;
  /** 合成用的音色名（CosyVoice2 的叫 alex / bella 这种） */
  voiceTtsVoice?: string;
  replyStyle: ReplyStyle;
  /**
   * ── **分段回复**（2026-11 用户要的："一句就跟发消息似的，可以发好几条"）──
   *
   * 客户端按标点分句并依次发送，保留旧分隔符兼容。数量和节奏由设置页控制。
   * 不填 = 开启、最多 6 条、每条 1 句，按每字 60 毫秒安排节奏。
   */
  chatCrab?: { enabled: boolean; size: 28 | 32 | 36 | 44 | 52; activity: "lively" | "quiet"; speech?: boolean; draggable?: boolean; motion?: "on" | "auto" | "off"; anchor?: { x: number; y: number } };
  segmentReply?: boolean;
  /** 旧存档兼容字段；气泡不再限制总数，也不把尾部合并。 */
  segmentMaxParts?: number;
  /** **每条最多几句**（1–4）—— 超过就按句末标点再切 */
  segmentMaxSentences?: number;
  /** 关闭智能节奏时的固定间隔（毫秒，400–4000） */
  segmentDelayMs?: number;
  segmentSmartDelay?: boolean;
  segmentPacing?: boolean;
  segmentCharDelayMs?: number;
  mergeSend?: boolean;
  replyWhileBusy?: boolean;
  aiStickers?: boolean;
  /** 是否记录 AI 上报的新情绪，旧存档默认开启。 */
  emotionReporting?: boolean;
  assistantAutoClean?: boolean;
  /** 用户忙到什么时候（毫秒时间戳，0 或空表示不忙）。 */
  busyUntil?: number;
  /** 两次主动说话至少隔多久（分钟，默认 40） */
  wakeMinGapMin?: number;
  /** 一天最多主动说几条（默认 8） */
  wakeDailyMax?: number;
  /**
   * 表情包入库时**自动去白底**（默认开）。
   * 白底照片存进表情库会带一块白边，看起来就不是表情包 —— 见 `lib/white-removal.ts`。
   */
  stickerRemoveWhite?: boolean;
  defaultModel: ModelId;
  chatGptPlanEnabled?: boolean;
  chatGptPlanModel?: string;
  chatGptPlanModels?: { id: string; label: string }[];
  customBaseUrl: string;
  upstreamProtocol?: "openai" | "anthropic";
  upstreamClaudeCache?: boolean;
  claudeCacheTtlByRoute?: Record<string, import("./prompt-cache.ts").ClaudeCacheTtl>;
  savedUpstreamAddresses?: string[];
  customApiKey: string;
  /** 自定义上游的真实模型名（例如 deepseek-v4-pro）；留空则用服务端配的 QIDAO_UPSTREAM_MODEL */
  upstreamModel: string;
  /**
   * 上游可用的模型名列表（从 /models 拉来的）。
   * 对话框那个模型选择器显示的就是它 —— **真实可用的名字**，不是摆设的档位。
   */
  upstreamModels: string[];
  /**
   * 内部动作走哪条通道：
   *   · `auto`（默认）—— 看 `toolProbeOk`（P1 探测按钮写进来的结论）；没测过就走文本
   *   · `native` —— 强制走原生 `tools`（function calling）
   *   · `text` —— 强制走老路子（正文里的 ```qidao 动作块）
   *
   * 为什么默认 `auto` 而不是 `native`：上游支持参差（很多中转会把 tool_call 吞掉、
   * 变成一坨普通文字，或者直接报 400）。判断依据必须是**测出来的**，不是猜的。
   */
  toolProtocol?: "auto" | "native" | "text";
  /**
   * P1「测一测这个上游支不支持工具调用」的结论，**缓存下来给聊天链路读**。
   *
   * 为什么必须落进设置：探测结果原来只存在设置页的 useState 里，
   * 一刷新就没了 —— 而聊天那侧要在每次发请求前判断"这把上游能不能发 tools"。
   */
  toolProbeOk?: boolean;
  /** 上面那条结论是什么时候测的（界面上要说清"上次测的是什么时候"） */
  toolProbeAt?: number;
  /**
   * 「这三档推理强度在你这台上游是真的」的结论 —— 点「检测强度支持」测出来后写入。
   *
   * 为什么要有它：`thinking` / `reasoning_effort` 是可选参数，老网关和只认
   * OpenAI 原始形状的上游会因为多出来的字段直接 400。没验证过就不发，
   * 宁可不生效，也不能让一轮对话因为"想调深一点"而整轮失败。
   *
   * `undefined` = 还没测过（不发参数）；`true` = 测过能用（按档位发）；
   * `false` = 测过不认（界面提示"这台不支持，三档不摆档位"，也不发）。
   */
  effortProbeOk?: boolean;
  /** 上面那条结论是什么时候测的 */
  effortProbeAt?: number;
  /**
   * 原生 tools 发多少：**按需**还是一股脑全发。
   *
   *   · `auto`（默认）—— **按需注册**（P3）：按当前对话挑相关的组。
   *     实测 61 个动作的 tools 定义每轮 ≈ 4007 token，按需能砍到 1/3 左右
   *   · `all` —— 全发（诊断用：怀疑"按需漏了动作"时切到这档对比一下）
   *   · `off` —— 同 `all`（留一格是为了以后能一键退回，不必改代码）
   *
   * 用户原话（P3 的需求）："就是根据对话判断我需要什么样的工具才会调用，
   * 其他的就不每一轮都发给它"。
   */
  toolCatalog?: "auto" | "all" | "off";
  /**
   * 用户自己加的**插件**（玩乐 → 插件里那些 iframe 型）。
   *
   * 用户原话："点进去写上地址和名字，就能插进去了"。
   * 内置的两个（时感 / 记忆宇宙）写在代码里（`lib/plugins.ts` 的 `BUILTIN_PLUGINS`），
   * 不占这里 —— 它们是随 App 一起发布的。
   */
  customPlugins?: CustomPlugin[];
  /** 旧版主动唤醒开关，用于迁移前台主动回应。 */
  wakeEnabled?: boolean;
  foregroundResponseEnabled?: boolean;
  /** 前台主动唤醒的安静时段，起止相同表示不限。 */
  wakeQuietStart?: number;
  /** 夜间不打扰：结束小时（0~23） */
  wakeQuietEnd?: number;
  background: BackgroundSettings;
  /** AI 的各项权限：询问 / 允许 / 拒绝（清单见 lib/permissions.ts） */
  permissions: Record<string, PermissionMode>;
};

/* ------------------------------- 记忆库 ------------------------------- */

/**
 * 记忆的类别。照着用户自己的说法定的（他给的样本正好覆盖五类）：
 *   「我叫 yan」          → profile
 *   「你叫小克」          → relationship
 *   「生日 3.21」         → timeline
 *   「INFP 带点 J」       → profile
 *   「喜欢躺平、精力低」   → preference
 *   「最近要忙论文」       → project
 */
export type MemoryKind = "profile" | "preference" | "project" | "relationship" | "timeline";

/**
 * 一条记忆。
 *
 * 这不是"对话片段"——是一句提炼出来的事实。设计目标不是存得多，
 * 而是**像人脑那样**：常提到的越来越牢，无关的慢慢淡出，相关的自动连在一起。
 */
export type MemoryOrigin = { conversationId: string; messageId: string; quote: string };
export type Memory = {
  perspective?: "fact" | "scene";
  arc?: string;
  origin?: MemoryOrigin;
  id: string;
  kind: MemoryKind;
  /** 一句话事实，例如「喜欢躺平，精力比较低」 */
  content: string;
  /** 从哪来的：对话 / 手动 / 导入 */
  source?: string;
  /** 置信度 0~1：推断出来的不该当成确定事实 */
  confidence: number;
  /** 记忆强度 —— 被反复确认/唤起会变高，越大越难淡忘 */
  strength: number;
  status: "active" | "archived";
  /** 情绪色彩（来自日记心情或对话语气），用于"心情一致时更容易想起" */
  mood?: MoodId;
  /** timeline 类专用：YYYY-MM-DD，用来做"每年自动浮现" */
  at?: string;
  tags: string[];
  /** 关联的记忆 id —— 这就是"神经元之间的连线" */
  links: string[];
  /** 被唤起的次数（反复提到就加深） */
  recallCount: number;
  /**
   * **这条事实什么时候成立的 / 什么时候不算了**（Zep 式有效期）。
   *
   * 用户 m15129 之后定的做法：改口**不删旧的**，只把旧的 `validUntil` 关掉。
   * 这样他嘴里的"你以前说过…"才拿得出证据，而不是把过去擦干净装作一直都知道。
   */
  validFrom?: number;
  validUntil?: number;
  /** 钉住的记忆永不淡化（用户自己钉的） */
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
  /** 最后一次被确认是"现在仍然成立" */
  lastConfirmedAt?: number;
  /** 最后一次被唤起（塞进提示词）的时间 */
  lastRecalledAt?: number;
};

/**
 * MCP 传输方式。
 *
 * ⚠️ 界面现在**只提供 `http`**（Streamable HTTP）。
 * `sse` 和 `stdio` 是历史值，只为不破坏已存的老记录而留着：
 *   · `stdio` 要起本地进程，网页 / 手机 App 里实现不了
 *   · `sse`（老的 HTTP+SSE）已经去掉 —— 在本机没法实测，
 *     留着一个没验证过的传输方式就是误导
 * 用户原话："假的和实现不了的就不留了，别误导"。
 */
export type McpTransport = "http" | "sse" | "stdio";

/**
 * MCP 的 OAuth 授权结果。
 *
 * ⚠️ 令牌就存在这里，而 `mcp` 是**整体持久化**的（store.ts 的 partialize），
 * 所以令牌会落进 IndexedDB。个人自用可以接受，但这**不是**安全存储 ——
 * 没有用系统钥匙串。将来要收紧，就把令牌单独挪出去。
 */
export type McpOAuth = {
  /** 动态注册拿到的客户端 id（按规范，公开客户端不需要密钥） */
  clientId: string;
  accessToken?: string;
  refreshToken?: string;
  /** 过期时间戳（ms）。没有值 = 对方没说，就先用着 */
  expiresAt?: number;
  /** 授权服务器的 issuer（排查问题时看） */
  issuer?: string;
  /** 换令牌的地址 —— 续期要用它，存下来省得每次重新发现 */
  tokenEndpoint?: string;
  /** 授权时带的 resource 参数（规范要求 MUST 带，见 RFC 8707） */
  resource?: string;
  /** 授权完成时间，只在界面上展示 */
  at?: number;
};

/**
 * 一个 MCP 工具的定义（`tools/list` 的原样结果里我们关心的部分）。
 *
 * 为什么要留 `inputSchema`：光有名字，模型**没法知道该传什么参数** ——
 * 提示词里必须把参数结构告诉它，它才可能一次调对。
 */
export type McpTool = {
  name: string;
  description?: string;
  /** JSON Schema（服务端给的原始结构，按需压缩后再进提示词） */
  inputSchema?: unknown;
};

/**
 * 一条真实的 MCP 服务器配置（用户自己填）。
 *
 * 配置能真实保存，也能真实握手（initialize → initialized → tools/list）；
 * 对方要认证时还能走 OAuth（发现 → 动态注册 → PKCE → 浏览器授权 → 换令牌）；
 * **模型也能真的调用**它的工具（`tool.call` 动作 → `tools/call`）。
 */
export type McpServer = {
  id: string;
  name: string;
  description: string;
  transport: McpTransport;
  /** http 用（sse 是历史值） */
  url: string;
  /** stdio 历史字段，界面已不再填写 */
  command: string;
  args: string;
  /** stdio services are started by the user's Termux bridge. */
  env?: Record<string, string>;
  cwd?: string;
  bridgeToken?: string;
  /** Explicit opt-in to the locally started terminal MCP runtime. */
  bridgeRole?: "terminal";
  /** 每行一个 "Key: Value" */
  headersText: string;
  enabled: boolean;
  /** 握手成功后回填的工具定义（`tools/list` 的真实结果） */
  tools: McpTool[];
  /** OAuth 授权结果（对方要令牌时才有） */
  oauth?: McpOAuth;
  /** 最近一次握手结果，仅用于界面展示 */
  status?: {
    ok: boolean;
    at: number;
    message: string;
    /** 对方要求认证、而且它是标准 OAuth → 界面给一个「去授权」的入口 */
    needsAuth?: boolean;
  };
  kind: "mcp" | "plugin";
};

export type SavedDoc = {
  id: string;
  title: string;
  content: string;
  source: "chat" | "manual";
  createdAt: number;
  conversationId?: string;
};

export type DiaryEntry = {
  id: string;
  mood: MoodId;
  body: string;
  createdAt: number;
  /**
   * **谁写的**（2026-10 用户要求）。
   *
   * 用户原话："日记他写吧，入口别删，我要能看到他写的。"
   * 所以这一页两条路都留着（他自己写 / 你也能写），但要能一眼分出哪条是他写的。
   * 老存档没有这个字段 → 当"你写的"，界面就不打标签（只有他写的才挂「他写的」）。
   */
  by?: "ai" | "me";
};

export type QuotaState = {
  used: number;
  windowStart: number;
};

/**
 * 用户可以自己添加的 HTTP 工具：填好地址和请求头，点一下真的发一次请求。
 * 这部分不依赖 AI，现在就能用；以后接上 AI 之后，同一个定义可以直接
 * 暴露成模型可调用的工具。
 */
export type HttpTool = {
  id: string;
  name: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  url: string;
  /** 每行一个 "Key: Value" */
  headersText: string;
  body: string;
  enabled: boolean;
};

/* ------------------------- AI 权限 / 感知 / 动作 ------------------------- */

/** 权限 id —— 具体清单见 lib/permissions.ts（那里是唯一真源）。 */
export type PermissionId = string;

/** 询问（每次问） / 允许（直接做） / 拒绝（永远不做） */
export type PermissionMode = "ask" | "allow" | "deny";

/** 他可以让你打开的页面 / 面板，或替你在页面上做的动作。 */
export type PanelId =
  | "lyrics"
  | "chat_drawer"
  | "truth_card"
  | "gobang_new"
  | "learn_reading";

/** 他可以帮你开关的界面功能。 */
export type FeatureId =
  | "thinking"
  | "saveThinking"
  | "voice"
  | "quotaAlert"
  | "notifications"
  | "diaryReminder";

/** AI 能请求 App 做的事。全部由前端执行，所以最终把关在前端。 */export type AppAction =
  | { kind: "navigate"; path: string }
  | { kind: "media.play" }
  | { kind: "media.pause" }
  | { kind: "media.next" }
  | { kind: "media.prev" }
  | { kind: "media.volume"; value: number }
  | { kind: "media.seek"; seconds: number }
  | { kind: "media.playTrack"; query: string }
  /**
   * 播外链音乐（用户自己加过的那些）。
   *
   * 外链是别人网站 iframe 里的播放器，**同源限制下我们控制不了它内部**
   * （不能暂停/切歌/调音量）—— 能做的只是"挑一条开始播"。
   */
  | { kind: "media.playEmbed"; query?: string }
  | { kind: "appearance.theme"; theme: ThemeId }
  | { kind: "appearance.font"; font: FontId }
  | { kind: "appearance.textColor"; color: string }
  | { kind: "ui.highlight"; text: string }
  | { kind: "ui.scroll"; text: string }
  | { kind: "ui.panel"; panel: PanelId }
  | { kind: "ui.model"; model: ModelId }
  | { kind: "ui.style"; style: ReplyStyle }
  | { kind: "ui.toggle"; feature: FeatureId; on: boolean }
  | { kind: "chat.rename"; title: string }
  | { kind: "chat.pin" }
  | { kind: "docs.write"; title: string; content: string }
  | { kind: "docs.archive"; title?: string }
  | {
      kind: "learn.addCard";
      word: string;
      meaning: string;
      phonetic?: string;
      pos?: string;
      example?: string;
      exampleZh?: string;
    }
  | { kind: "reminder.add"; text: string; time?: string; ring?: boolean; date?: string }
  /** 定时任务：到点让他自己开口（App 活着时真的会说话；关掉时靠通知兜底） */
  | { kind: "cron.add"; prompt: string; time?: string; at?: string; notify?: boolean }
  /**
   * **改 / 删定时任务**（2026-10 用户实测补的配套）。
   *
   * 用户原话："没有改删定时任务的功能，包括日记、信，权限得是配套的你知道吗，
   * 检查一下还有没有其他这样的。"
   * 真实场景：他设了一条"每天 7:30 写信"，用户想改成"只明天一次" →
   * 他手上**没有改删的动作**，只能说"你去「玩乐 → 小日子 → 定时任务」里清一条"。
   * 跟提醒/记忆同一套口径：模型不知道 id，用**内容片段**匹配。
   */
  | { kind: "cron.update"; query: string; prompt?: string; time?: string; at?: string; notify?: boolean }
  | { kind: "cron.remove"; query: string }
  /**
   * **上报一笔情绪**（新词表）。
   *
   * 2026-10 起这是**唯一**的情绪上报通道：旧的 `state.report`（那朵花的 11 个维度）
   * 已经整条退场（用户："就是那 11 个就不用了"），它的数据源 `lib/state-dims.ts`
   * 与 store 里的 `stateSamples` 一并删掉。
   * 10 组 id 清单在 `lib/emotion-lexicon.ts` 里（很短，跟着说明书一起给）。
   */
  | {
      kind: "emotion.report";
      /** 自由概括 1~5 字（超了截断，不驳回） */
      primaryEmotion: string;
      /** 10 组之一，**必填**：bright/calm/low/angry/uneasy/close/flutter/jealous/restrained/curious */
      group: string;
      secondaryEmotions?: string[];
      /** 0~1 */
      intensity?: number;
      /** 0~1 */
      confidence?: number;
      /** 六个维度 0~1，稀疏（没报的当 0） */
      dimensions?: Partial<EmotionDimensionScores>;
      suggestedMode?: EmotionSuggestedMode;
      /** 最多 1 条（纠结时 2 条）；每条要么 quote（≤40 字）要么 summary（≤20 字） */
      evidence?: EmotionEvidenceInput | EmotionEvidenceInput[];
      memoryQuery?: EmotionMemoryQuery;
    }
  /** **取一份情绪词表**（按需翻手册里那一节；只读，不改任何数据） */
  /**
   * **发一张表情包**（零参数）。
   *
   * 用户原话（2026-11）："他们自己就可以调用表情包，而且发的就是他的表情包格式。"
   * 挑哪张由客户端决定（`lib/stickers.ts`：随机、避开上次那张）——
   * 表情库在手机本地，**不把目录塞进提示词**（那是几百上千 token）。
   * 「按情绪挑」要等"给表情打标签"那一步（下一步）。
   */
  | { kind: "sticker.send"; feel?: string }
  /**
   * **看一眼表情库有哪些分组**（零参数，只读）。
   * 分组清单不常驻提示词，要挑得准时现取一次。
   */
  | { kind: "sticker.groups" }
  /**
   * **只读的"列出来"**（2026-10 用户："你看看其他的有没有列出功能，检查一遍，都加上"）。
   * 一个动作覆盖九类，**只读**：不写、不改、不删。
   */
  | {
      kind: "view.list";
      what: "cron" | "diary" | "letter" | "moment" | "reminder" | "todo" | "memory" | "date" | "chat";
    }
  | { kind: "memory.add"; note: string; tags?: string[]; scene?: boolean; arc?: string; quote?: string }
  | { kind: "persona.set"; name: string }
  | { kind: "docs.generate"; title: string; content: string; format: "docx" | "pdf" }
  | { kind: "voice.sendMessage"; text: string }
  | { kind: "call.start" }
  | { kind: "schedule.read"; query?: string }
  | { kind: "date.read"; query?: string }
  | { kind: "date.update"; id: string; title?: string; at?: string; yearly?: boolean; note?: string }
  | { kind: "todo.update"; id: string; text: string }
  | { kind: "moment.update"; id: string; text: string }
  | { kind: "garden.cesta.look"; mood?: string; say?: string }
  | { kind: "garden.walk"; place?: string; mood?: string; say?: string }
  | { kind: "play.truth" }
  | { kind: "play.recordResult"; result: "win" | "loss" | "draw" }
  /**
   * 花园里的棋 —— **他自己下**。
   *
   * 用户 m02156：「ai 不能控制棋局，是程序在下，我要的是 ai 自己下，
   * 他能控制下哪里，比如我要他让我两手，他就不下子」。
   * `x` = 第几列（1~15，A~O），`y` = 第几行（1~15，从上往下数）。
   * 他不想下/要让手，就别调这个，调 `garden.gomoku.pass`。
   */
  | { kind: "garden.gomoku.play"; x: number; y: number; mood?: string; say?: string }
  | { kind: "garden.gomoku.pass"; mood?: string; say?: string }
  | { kind: "garden.gomoku.new"; mood?: string; say?: string }
  /** 在池塘抛一竿（`spot` 是他自己说的位置，只用于记述，不影响概率） */
  | { kind: "garden.fish.cast"; spot?: string; mood?: string; say?: string }
  /** 收线。收早了空手，拖太久鱼跑 —— 时机由他挑 */
  | { kind: "garden.fish.reel"; mood?: string; say?: string }
  /**
   * 棋桌上摆一副塔罗（洗牌 + 按顺序抽牌）。
   *
   * 抽牌是程序按真规则随机的，**不是他编的牌**；他负责的是"翻开来怎么讲"。
   * 抽完会跳 `/play/garden/tarot`，那一页把牌一张张翻开、写解读。
   */
  | { kind: "garden.tarot.draw"; question?: string; spread?: "one" | "three"; mood?: string; say?: string }
  /**
   * 花圃里的活（2026-10 用户 m04036："动作你要有知道吧，就是 ai 真的能种，能浇水施肥"）。
   * 这几个是**真动作**：改了花圃状态、写进踪跡，还会把"长成什么样了"回给他。
   *   · plant 种下（要有种子）
   *   · water / feed 浇水 / 施肥（两次照料就开花）
   *   · pick 剪下来收进背包（没开的花剪不得）
   *   · gift 送一枝过来（必须带一句话，会触发 app 级收花动画）
   */
  | { kind: "garden.flower.plant"; species: string; mood?: string; say?: string }
  | { kind: "garden.flower.water"; species: string; mood?: string; say?: string }
  | { kind: "garden.flower.feed"; species: string; mood?: string; say?: string }
  | { kind: "garden.flower.pick"; species: string; note?: string; mood?: string; say?: string }
  | { kind: "garden.flower.gift"; species: string; note: string; mood?: string; say?: string }
  | { kind: "learn.openReading"; index?: number }
  | { kind: "learn.speak"; text: string }
  | { kind: "learn.removeCard"; word: string }
  | {
      kind: "media.speak";
      text: string;
      /**
       * 发成**语音气泡**而不是"念一遍"（用户 m11313："或者直接跟 ai 说发语音给我"）。
       * true 时合成音频挂到这一轮的回复上，正文只当气泡下方的转写文字。
       */
      asBubble?: boolean;
    }
  | { kind: "ambience.play"; index?: number }
  | { kind: "media.import"; url: string; name?: string }
  | { kind: "chat.delete" }
  | { kind: "docs.delete"; title: string }
  | { kind: "diary.deleteLast" }
  | { kind: "media.clear" }
  | { kind: "data.reset" }
  | { kind: "settings.setUpstream"; baseUrl?: string; apiKey?: string }
  /**
   * **发一条动态**（进朋友圈）。
   *
   * ⚠️ 2026-10：`mood` 这个字段**退役了** —— 用户定的"心情标签删掉"，
   * 新动态不再带心情，界面也不再显示旧的那份（`emotion.report` 照旧管情绪）。
   */
  | { kind: "moment.post"; text: string }
  /**
   * **在他/我的某条动态下面评论**（仿微信朋友圈；不带 id = 最新一条）。
   *
   * 用户要的"他也可以看到回复"就靠这两个动作 + 上下文里那份动态清单：
   * 他看得到最近几条动态、每条的点赞/评论、以及**哪条是用户发的**（别给自己点赞）。
   * 每条动态他最多评论 3 条（用户定的上限，落在 `actions.ts` 里拒绝）。
   */
  | { kind: "moment.comment"; text: string; momentId?: string }
  /** **给某条动态点赞**（不带 id = 最新一条；已经赞过就说一声、不会重复） */
  | { kind: "moment.like"; momentId?: string; allowSelf?: boolean }
  | { kind: "letter.write"; title?: string; body: string }
  | { kind: "date.add"; title: string; at: string; yearly?: boolean; note?: string }
  | { kind: "todo.add"; text: string }
  | { kind: "diary.add"; body: string }
  /** 改 / 删日记（2026-10 配套：以前只能"删最近一条"，不能按条改删） */
  | { kind: "diary.update"; id?: string; query: string; body: string }
  /**
   * 读回自己写过的东西（2026-10 用户 m07934 第 7 条）。
   *
   * 他以前只有写入和删除，没有"看"—— 于是改一篇日记只能凭记忆猜 `query` 里该填什么片段，
   * 思考链里原话："没有读日记的工具……只有 diary.add/update/remove/deleteLast"。
   */
  | { kind: "diary.read"; id?: string; query?: string; from?: string; to?: string; limit?: number }
  | { kind: "moment.read"; id?: string; query?: string; from?: string; to?: string; limit?: number }
  | { kind: "letter.read"; id?: string; query?: string; from?: string; to?: string; limit?: number }
  /**
   * 锁住某一句：之后改/删碰到它会直接被拒（同上第 7 条）。
   * 只在"用户明确要求别改这段"时调用 —— 锁是保护，不是摆设。
   */
  | { kind: "diary.remove"; id?: string; query: string }
  /** 改一封信（标题/正文）；删信用 `letter.remove` */
  | { kind: "letter.update"; id?: string; query: string; title?: string; body?: string }
  | { kind: "chat.new" }
  /**
   * ——— 改与删 ———
   *
   * 用户的原话："他没有删除修改权限，你找找其他的功能权限，
   * 写入和删除、更新和删除都同时要有，不然只能记，改不了。"
   *
   * 所以每条都能改、能删。query 是**内容片段**（模型不知道 id），
   * 匹配不到时应该如实告诉他"没找到那条"，而不是装作改了。
   */
  | { kind: "memory.update"; query: string; note?: string; tags?: string[] }
  | { kind: "memory.remove"; query: string }
  | { kind: "reminder.update"; query: string; text?: string; time?: string; ring?: boolean }
  | { kind: "reminder.remove"; query: string }
  | { kind: "reminder.done"; query: string }
  | { kind: "todo.done"; query: string }
  | { kind: "todo.remove"; id?: string; query: string }
  | { kind: "date.remove"; id?: string; query: string }
  | { kind: "moment.remove"; id?: string; query?: string }
  | { kind: "letter.remove"; id?: string; query?: string }
  /**
   * **调用一个外部 MCP 工具**（这是让 MCP "真能用"的那一环）。
   *
   * 模型不知道内部 id，也用不着知道 —— 按**名字**指定就行：
   * `server` 是服务器名、`tool` 是工具名（都来自提示词里的清单），
   * `args` 是那个工具的参数对象（结构见提示词里给它的参数说明）。
   *
   * 权限落在 `mcp_tools`（L2）：默认要用户点一下确认。
   */
  | { kind: "tool.search"; query: string; limit?: number; schemaPath?: string; offset?: number }
  | { kind: "tool.call"; server: string; tool: string; args?: Record<string, unknown> }
  /**
   * **调用一个自己配的 HTTP 工具**（「工具 → HTTP」里那些）。
   *
   * 为什么跟 MCP 分成两种动作、而不是一个动作里分叉：
   *   · 权限不一样 —— MCP 落 `mcp_tools`、HTTP 落 `http_tools`，
   *     用户可以在权限页里分别放行/拒绝（闸门弹的卡片也才对得上）
   *   · 两者"参数"的含义也不一样：MCP 的参数结构是服务端给的；
   *     HTTP 的参数是**从用户配好的请求里推出来的**（见 lib/http-tools.ts）
   *
   * `args` 可以整个不传 = 「按他配好的原样发一次」，跟手动点「调用」等价。
   */
  | { kind: "http.call"; tool: string; args?: Record<string, unknown> }
  /**
   * ——— **搜网页 / 读网页正文**（2026-10 新增，手机版第一次真的有这条能力）———
   *
   * 为什么这两个是**动作**而不是"再配一条 HTTP 工具"：手机上原来根本没有这条路
   * （服务端路由在 APK 里不存在），让他自己去「工具 → HTTP」配一条指向
   * `/api/search` 的接口，在一个**没有服务端**的 App 里是说不通的。
   *
   * 实现：走 Capacitor 自带的 `CapacitorHttp`（原生 OkHttp，**绕开 WebView 的跨域**），
   * 抽正文跟服务端 `/api/read` 用**同一份** `htmlToText`。
   * 读法在 `lib/web-http.ts`，执行器在 `lib/web-actions.ts`。
   *
   * `web.search`：`query` 是搜索词 → 返回 ≤8 条（标题/链接/摘要）。
   * `web.fetch` ：`url` 是要读的网页 → 返回正文文本（截断到 6000 字并说明）。
   *
   * 权限：两个都落在 `web_search`（L2，默认要用户点一下确认）——
   * 它们本质上是**同一件事的两半**（先搜到、再读进去），
   * 分成两项权限只会让用户多点一次而没有任何额外保护。
   */
  | { kind: "web.search"; query: string }
  | { kind: "web.fetch"; url: string }
  /**
   * ——— 主动感知（他自己调一下就能看一眼现在的状态）———
   *
   * 用户的原话：
   *   "他现在只能感知，没有办法接到回执……所有的都是被动接收的，而不是主动去用这些权限。"
   *   "我给开他那么多权限，其实是希望他**主动的去用**。"
   *   "主动的感知就是知道目前的一个状态。"
   *
   * 所以这六个动作跟「此刻的情况」是**两回事**：那一段是每轮被系统塞进上下文的
   * （被动接收，别动它）；这六个是**他主动开口问一句**，结果跟别的动作一样
   * 当轮当成工具回执给他（见 `lib/tool-loop.ts`）。
   *
   * 全部**零参数** —— "看一眼"本来就没什么可传的。
   * 结果统一是**一行 JSON**（结构化字段 + `summary` 一句话），
   * 判定与措辞在 `lib/sense-core.ts`，读法在 `lib/sense.ts`。
   *
   * 权限（见 `action-meta.ts`）：前三个落在只读的「设备与环境」/「知道你在哪」，
   * 后三个落在系统级那两项（通知使用权 / 使用情况访问），
   * 拿不到就**如实失败并说清去哪个设置页开**，绝不静默。
   */
  | { kind: "sense.time" }
  | { kind: "sense.device" }
  | { kind: "sense.place"; /** true = 现在就真查一次（跳过缓存）；给用户说"刷新/实时"时用 */ fresh?: boolean }
  | { kind: "sense.notifications" }
  | { kind: "sense.foreground" }
  | {
      kind: "sense.usage";
      /**
       * 统计窗口：1 = 今天（默认，从本地 0 点起算）、7 = 最近 7 天。
       * 用户原话（2026-11）："我还加个功能，就是能看到屏幕使用时长，
       * 就是知道我一天每个app用了多久那个" —— 后来确认他要的是**他自己能查到**，
       * 不一定要在 App 里做一页界面，所以这里是 AI 主动查的入口。
       */
      days?: number;
    }
  | { kind: "sense.screen" }
  /**
   * **零权限的"动手"层**（2026-11 用户 m05769）。
   *
   * 这些都是"把请求交给系统做"：开 App、系统分享、剪贴板、地图、日历。
   * 不需要无障碍、不需要 Shizuku —— 但也正因为如此，**碰不到别人 App 内部**
   * （点不了它的按钮、读不到它的字）。那部分留给 P2b/P2c。
   */
  | { kind: "device.requestScreenshot" }
  | { kind: "device.readPage"; app?: string }
  | { kind: "device.operate"; app: string; operation: "tap" | "input" | "scrollForward" | "scrollBackward"; target?: string; text?: string }
  | { kind: "device.lockPhone" }
  | { kind: "device.limitApp"; app: string; minutes?: number; until?: string }
  | { kind: "device.unlockApp"; app: string }
  | { kind: "device.returnYisle" }
  | { kind: "device.listApps" }
  | { kind: "device.openApp"; app: string }
  | { kind: "device.share"; text: string; title?: string }
  | { kind: "device.clipboardRead" }
  | { kind: "device.clipboardWrite"; text: string }
  | { kind: "device.openMap"; place?: string; lat?: number; lng?: number }
  | {
      kind: "device.addCalendar";
      title: string;
      /** ISO 8601（2026-11-08T07:30:00）；不传就是现在 */
      begin?: string;
      end?: string;
      location?: string;
      notes?: string;
    };

/** 一条「用户在干什么」的记录。 */
export type ActivityEntry = {
  id: string;
  label: string;
  detail: string;
  path: string;
  at: number;
};

/** 等待用户批准的动议。 */
export type ActionOrigin = { conversationId: string; replyId: string };

export type PendingAction = {
  origin?: ActionOrigin;
  id: string;
  action: AppAction;
  title: string;
  /**
   * 落在哪项权限上。
   * ⚠️ **可以是 undefined** —— 那就是"这个动作不需要授权"（如 `emotion.report`），
   * 闸门会直接执行、不弹卡片（见 `action-gate.tsx`）。
   */
  permission?: PermissionId;
  from: string;
  at: number;
};

/** 动作执行留痕。 */
export type ActionLogEntry = {
  id: string;
  title: string;
  /** 同上：无权限的动作这里是 undefined */
  permission?: PermissionId;
  result: "allowed" | "denied" | "auto";
  message: string;
  at: number;
};

