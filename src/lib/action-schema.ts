import type { AppAction } from "@/lib/types";

/**
 * 动作注册表 —— **内部动作的唯一定义**。
 *
 * 以前"有哪些动作、每个动作要什么参数"散在三处：`lib/types.ts`（联合类型）、
 * `lib/actions.ts`（真正读字段的地方）、`lib/prompt.ts`（写给模型看的散文）。
 * 三处必然会走散：类型里有 61 个 kind，提示词只提到了 32 个。
 *
 * 这个文件是那份唯一来源，**一份定义，两种呈现**：
 *   · `actionTools()` —— 支持原生 function calling 的上游，直接发这份 JSON Schema；
 *   · `renderActionCatalog()` —— 不支持的上游，把同一份定义渲染成提示词清单。
 *
 * 注意：本文件只**新增**，不改变任何现有行为 —— `prompt.ts` 现在仍然用自己那份
 * 手写文案（P4 才会切到 `renderActionCatalog()`）。字段一律照 `actions.ts` 里
 * `switch (action.kind)` 的实际读法抄，不许凭想象。
 *
 * 三边一致（`types.ts` 的 kind = `action-meta.ts` 的键 = 本文件）由
 * `verify-action-registry.mjs` 兜底，编译期还有下面那行 `_AllKindsCovered`。
 */

/** 一个动作能收的字段类型（JSON Schema 的简化版，够 tools 用）。 */
export type ActionFieldType = "string" | "number" | "boolean" | "string[]" | "object";

export type ActionFieldDef = {
  readonly name: string;
  readonly label: string;
  readonly type: ActionFieldType;
  readonly required: boolean;
  /** 格式、取值、默认行为等需要补充的内容。 */
  readonly note?: string;
};

/**
 * 踪跡要用的两个可选项 —— **所有花园动作都收**。
 * 用户 m04355："有动作的都要记录，然后附上心情和想说的话，简单概括就行"
 * 所以不另开一个"写踪跡"的动作，就在动作里捎上，避免他说一套、页面记另一套。
 */
const MOOD_FIELD = {
  name: "mood",
  label: "心情",
  type: "string",
  required: false,
  note: "简短心情，记录到花园踪迹。",
} as const;

const SAY_FIELD = {
  name: "say",
  label: "想说的话",
  type: "string",
  required: false,
  note: "简短留言，记录到花园踪迹。",
} as const;


/** 分组顺序就是渲染顺序（`renderActionCatalog()` 按它排）。 */
export const ACTION_GROUPS = [
  "界面",
  "聊天",
  "媒体",
  "记忆",
  "记录",
  "提醒",
  "学习",
  "玩",
  "自我",
  "数据",
  "工具",
  /**
   * 「感知」= **他主动看一眼现在的状态**（2026-10 新增那一组）。
   *
   * 为什么单开一组而不是塞进「工具」：按需注册是按**组**发的（见 `tool-select.ts`），
   * 塞进「工具」会让查天气这类句子顺手把通知/前台那三个也带上；
   * 而且这一组在界面上正对权限页那句「感知 · 他能知道什么」，概念对得上。
   *
   * ⚠️ 这段注释里**一个英文引号都不许有**：验收脚本拿正则从这个数组的源码文本里抽组名
   * （把每个英文双引号包着的短串当成一个组名），注释里的引号会被算成第 13 个组名。
   */
  "感知",
  /**
   * 「动手」= **零权限也能让他替你办事**（2026-11 用户 m05769 定：先做零权限那半套）。
   *
   * 这一组全是把请求交给系统做：开 App、系统分享、剪贴板、地图、日历。
   * 不需要无障碍、不需要 Shizuku —— 代价是碰不到别人 App 内部。
   * 单开一组是因为它风险与语气都和「感知」不同：感知是看，这一组是动。
   */
  "动手",
] as const;

export type ActionGroup = (typeof ACTION_GROUPS)[number];

export type ActionDef = {
  readonly kind: AppAction["kind"];
  readonly group: ActionGroup;
  readonly title: string;
  readonly detail?: string;
  readonly summary: string;
  readonly fields: readonly ActionFieldDef[];
};

/**
 * 全部动作，**顺序与 `types.ts` 里 `AppAction` 的声明顺序一致**（方便对照抄）。
 */
export const ACTION_SCHEMA = [
  { kind: "docs.generate", group: "数据", title: "生成可下载文档", summary: "生成真实 Word 或 PDF 文件", fields: [{ name: "title", label: "标题", type: "string", required: true }, { name: "content", label: "正文", type: "string", required: true }, { name: "format", label: "docx 或 pdf", type: "string", required: true }] },
  { kind: "voice.sendMessage", group: "媒体", title: "发送语音条", summary: "在对话发可回放的语音条，不用扬声器播", fields: [{ name: "text", label: "朗读正文", type: "string", required: true }] },
  { kind: "call.start", group: "媒体", title: "发起应用内来电", summary: "用户接听后才打开语音通话", fields: [] },
  { kind: "schedule.read", group: "提醒", title: "查待办、提醒和定时任务", summary: "返回准确 ID、时间和状态", fields: [{ name: "query", label: "关键词", type: "string", required: false }] },
  { kind: "date.read", group: "记录", title: "查重要日子", summary: "返回纪念日 ID、日期和重复方式", fields: [{ name: "query", label: "关键词", type: "string", required: false }] },
  { kind: "date.update", group: "记录", title: "修改重要日子", summary: "按准确 ID 修改纪念日", fields: [{ name: "id", label: "条目 ID", type: "string", required: true }, { name: "title", label: "标题", type: "string", required: false }, { name: "at", label: "日期 YYYY-MM-DD", type: "string", required: false }, { name: "yearly", label: "每年重复", type: "boolean", required: false }, { name: "note", label: "备注", type: "string", required: false }] },
  { kind: "todo.update", group: "记录", title: "修改待办", summary: "按准确 ID 修改待办", fields: [{ name: "id", label: "条目 ID", type: "string", required: true }, { name: "text", label: "正文", type: "string", required: true }] },
  { kind: "moment.update", group: "记录", title: "修改 AI 发布的动态", summary: "按准确 ID 修改自己发的动态", fields: [{ name: "id", label: "动态 ID", type: "string", required: true }, { name: "text", label: "新正文", type: "string", required: true }] },
  {
    kind: "navigate",
    group: "界面",
    title: "打开应用内页面",
    summary: "切换到 App 里的某个页面",
    fields: [{ name: "path", label: "页面路径", type: "string", required: true, note: "Yisle 内部页面路径，如 /play。" }],
  },
  {
    kind: "media.play",
    group: "媒体",
    title: "播放音乐",
    summary: "开始播放音乐",
    fields: [],
  },
  {
    kind: "media.pause",
    group: "媒体",
    title: "暂停音乐",
    summary: "暂停音乐",
    fields: [],
  },
  {
    kind: "media.next",
    group: "媒体",
    title: "播放下一首",
    summary: "切到下一首",
    fields: [],
  },
  {
    kind: "media.prev",
    group: "媒体",
    title: "播放上一首",
    summary: "切到上一首",
    fields: [],
  },
  {
    kind: "media.volume",
    group: "媒体",
    title: "调整音乐音量",
    summary: "把音量调到指定比例",
    fields: [{ name: "value", label: "音量比例", type: "number", required: true, note: "0–1 的小数，例如 0.5 表示 50%。" }],
  },
  {
    kind: "media.seek",
    group: "媒体",
    title: "调整播放进度",
    summary: "跳到歌曲的指定秒数",
    fields: [{ name: "seconds", label: "目标秒数", type: "number", required: true, note: "从歌曲开头起算的秒数。" }],
  },
  {
    kind: "media.playTrack",
    group: "媒体",
    title: "播放音乐库里的指定歌曲",
    summary: "按歌名从音乐库放一首",
    fields: [{ name: "query", label: "歌名", type: "string", required: true }],
  },
  {
    kind: "media.playEmbed",
    group: "媒体",
    title: "播放已添加的外链音乐",
    summary: "播用户加过的外链音乐",
    fields: [{ name: "query", label: "歌名或平台", type: "string", required: false, note: "按歌名或平台查找，留空取第一条已添加外链。" }],
  },
  {
    kind: "appearance.theme",
    group: "界面",
    title: "切换主题",
    summary: "换一个主题",
    fields: [{ name: "theme", label: "主题 ID", type: "string", required: true }],
  },
  {
    kind: "appearance.font",
    group: "界面",
    title: "更换正文字体",
    summary: "换正文字体",
    fields: [{ name: "font", label: "字体 ID", type: "string", required: true }],
  },
  {
    kind: "appearance.textColor",
    group: "界面",
    title: "设置文字颜色",
    summary: "自定义正文文字颜色",
    fields: [{ name: "color", label: "颜色值", type: "string", required: true, note: "CSS 颜色值，如 #333333。" }],
  },
  {
    kind: "ui.highlight",
    group: "界面",
    title: "高亮页面文字",
    summary: "高亮页面上的一段文字",
    fields: [{ name: "text", label: "目标文字", type: "string", required: true }],
  },
  {
    kind: "ui.scroll",
    group: "界面",
    title: "滚动到指定文字",
    summary: "滚动到页面上的一段文字",
    fields: [{ name: "text", label: "目标文字", type: "string", required: true }],
  },
  {
    kind: "ui.panel",
    group: "界面",
    title: "打开面板",
    summary: "打开歌词或对话列表面板",
    fields: [{ name: "panel", label: "面板类型", type: "string", required: true, note: "lyrics（歌词）或 chat_drawer（对话列表）。" }],
  },
  {
    kind: "ui.model",
    group: "界面",
    title: "切换聊天模型",
    summary: "切换使用的模型",
    fields: [{ name: "model", label: "模型 ID", type: "string", required: true }],
  },
  {
    kind: "ui.style",
    group: "界面",
    title: "切换回复风格",
    summary: "切换回复风格",
    fields: [{ name: "style", label: "风格 ID", type: "string", required: true }],
  },
  {
    kind: "ui.toggle",
    group: "界面",
    title: "开关界面功能",
    summary: "开关某个界面功能",
    fields: [
      { name: "feature", label: "功能 ID", type: "string", required: true, note: "thinking、saveThinking、voice、quotaAlert、notifications 或 diaryReminder。" },
      { name: "on", label: "是否开启", type: "boolean", required: true },
    ],
  },
  {
    kind: "chat.rename",
    group: "聊天",
    title: "给当前对话改名",
    summary: "给当前对话改名",
    fields: [{ name: "title", label: "新标题", type: "string", required: true }],
  },
  {
    kind: "chat.pin",
    group: "聊天",
    title: "置顶当前对话",
    summary: "把当前对话置顶",
    fields: [],
  },
  {
    kind: "docs.write",
    group: "聊天",
    title: "新建文档",
    summary: "新建一篇文档",
    fields: [
      { name: "title", label: "标题", type: "string", required: true },
      { name: "content", label: "正文", type: "string", required: true },
    ],
  },
  {
    kind: "docs.archive",
    group: "聊天",
    title: "把当前对话存为文档",
    summary: "把当前对话存成文档",
    fields: [{ name: "title", label: "文档标题", type: "string", required: false, note: "省略就用对话标题" }],
  },
  {
    kind: "learn.addCard",
    group: "学习",
    title: "添加生词卡",
    summary: "往生词本加一个词",
    fields: [
      { name: "word", label: "单词", type: "string", required: true },
      { name: "meaning", label: "释义", type: "string", required: true },
      { name: "phonetic", label: "音标", type: "string", required: false },
      { name: "pos", label: "词性", type: "string", required: false },
      { name: "example", label: "例句", type: "string", required: false },
      { name: "exampleZh", label: "例句译文", type: "string", required: false },
    ],
  },
  {
    kind: "reminder.add",
    group: "提醒",
    title: "添加提醒或闹钟",
    detail: "填日期时为一次性提醒，日期留空时按每日安排。",
    summary: "设一个提醒或闹钟",
    fields: [
      { name: "text", label: "提醒内容", type: "string", required: true },
      { name: "time", label: "时间", type: "string", required: false, note: "HH:MM" },
      { name: "ring", label: "是否响铃", type: "boolean", required: false, note: "开启后响铃，安卓会尝试交给手机时钟。" },
      { name: "date", label: "日期", type: "string", required: false, note: "YYYY-MM-DD。" },
    ],
  },
  {
    kind: "cron.add",
    group: "提醒",
    title: "新建定时主动任务",
    detail: "到点生成主动消息，有结果时才发通知。",
    summary: "定一个会主动开口的任务",
    fields: [
      { name: "prompt", label: "任务内容", type: "string", required: true },
      { name: "time", label: "每日时间", type: "string", required: false, note: "每日时间填 HH:MM。" },
      { name: "at", label: "一次性时间", type: "string", required: false, note: "一次性时间，填含日期的完整时间。" },
      { name: "notify", label: "是否通知", type: "boolean", required: false, note: "是否通知，默认开启。" },
    ],
  },
  /**
   * **改 / 删定时任务**（2026-10 用户实测补的配套）。原话：
   * "没有改删定时任务的功能，包括日记、信，权限得是配套的你知道吗，检查一下还有没有其他这样的。"
   * 真实场景：他设了"每天 7:30 写信"，想改成只做一次 → 手上没动作，只能让用户自己去页面里清。
   * 跟提醒/记忆同一套口径：模型不知道 id，用**内容片段**（query）匹配。
   */
  {
    kind: "cron.update",
    group: "提醒",
    title: "修改定时主动任务",
    detail: "已有一次性时间时，调度优先使用它。",
    summary: "改一个定时任务（他按时主动开口那种）",
    fields: [
      { name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true },
      { name: "prompt", label: "新任务内容", type: "string", required: false },
      { name: "time", label: "新每日时间", type: "string", required: false, note: "每日时间填 HH:MM。" },
      { name: "at", label: "新一次性时间", type: "string", required: false, note: "一次性时间，填含日期的完整时间。" },
      { name: "notify", label: "是否通知", type: "boolean", required: false },
    ],
  },
  {
    kind: "cron.remove",
    group: "提醒",
    title: "删除定时主动任务",
    summary: "删掉一个定时任务",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "emotion.report",
    group: "自我",
    title: "记录自己的情绪",
    detail: "每次回复最多记录一次。",
    summary: "上报一笔情绪，整次回复最多一次（工具回执后不重复）",
    fields: [
      {
        name: "primaryEmotion",
        label: "主情绪",
        type: "string",
        required: true,
        note: "主情绪：**自由概括 1~5 个字**（如「被看穿的心慌」「踏实」）；超过 5 字会被截断，不会被驳回",
      },
      {
        name: "group",
        label: "情绪组",
        type: "string",
        required: true,
        note: "10 组之一（**必填**）：bright 明亮 / calm 平静 / low 低落 / angry 生气 / uneasy 不安 / close 亲近 / flutter 心动 / jealous 吃醋 / restrained 克制 / curious 好奇与表达",
      },
      {
        name: "secondaryEmotions",
        label: "次情绪",
        type: "string[]",
        required: false,
        note: "次情绪 0~2 个，也是自由词（各截 5 字，如 羞 / 慌）",
      },
      { name: "intensity", label: "强度", type: "number", required: false, note: "强度 0~1" },
      { name: "confidence", label: "置信度", type: "number", required: false, note: "置信度 0~1（跟强度分开看）" },
      {
        name: "dimensions",
        label: "情绪维度",
        type: "object",
        required: false,
        note: "六个维度 0~1，稀疏：attraction 吸引 / longing 渴望 / shyness 羞涩 / restraint 克制 / warmth 温度 / unease 不安",
      },
      {
        name: "suggestedMode",
        label: "互动档位",
        type: "string",
        required: false,
        note: "档位：daily 日常 / affectionate 亲昵 / flirtatious 暧昧 / intense 浓烈",
      },
      {
        name: "evidence",
        label: "情绪依据",
        type: "object",
        required: false,
        note: "依据，最多 1 条（纠结时 2 条）：[{quote 引起波动的那一句，≤40 字}] 或 [{summary 自己写的摘要，≤20 字}]；不许引整段对话",
      },
      {
        name: "memoryQuery",
        label: "关联记忆检索",
        type: "object",
        required: false,
        note: "{emotion: 用哪个词去记忆里找（一般就用主情绪）, topic?: 话题}",
      },
    ],
  },
  {
    kind: "sticker.send",
    group: "自我",
    title: "发表情包",
    detail: "一次回复最多发表情一次。",
    summary: "发一张表情包，整次回复最多一次（工具回执后不重复）",
    fields: [
      {
        name: "feel",
        label: "表情分组",
        type: "string",
        required: false,
        note: "填现有分组的准确名称，只有留空才从全库随机选。",
      },
    ],
  },
  {
    kind: "sticker.groups",
    group: "自我",
    title: "查看表情分组",
    summary: "看一眼表情库里有哪些分组（只读）",
    fields: [],
  },
  {
    kind: "view.list", group: "记忆", title: "查看记忆", summary: "查看已有记忆摘录与 ID",
    fields: [{ name: "what", label: "填写 memory", type: "string", required: true }],
  },
  {
    kind: "memory.add",
    group: "记忆",
    title: "添加记忆",
    summary: "记住一件事（他以后能想起来）",
    fields: [
      { name: "note", label: "记忆内容", type: "string", required: true },
      { name: "scene", label: "主观片段", type: "boolean", required: false, note: "仅自己的感受或理解填 true，不能当作用户事实" },
      { name: "arc", label: "持续话题名", type: "string", required: false, note: "具体项目或故事名，如 Yisle，沿用原名" },
      { name: "quote", label: "原话", type: "string", required: false, note: "本窗口逐字原话 4～80 字，不确定就省略" },
      { name: "tags", label: "标签", type: "string[]", required: false },
    ],
  },
  {
    kind: "persona.set", group: "自我", title: "修改 AI 名字", summary: "只改自己的名字，不改人设",
    fields: [{ name: "name", label: "新名字", type: "string", required: true }],
  },
  {
    kind: "play.truth",
    group: "玩",
    title: "抽一个真心话问题",
    summary: "抽一个真心话问题",
    fields: [],
  },
  {
    kind: "play.recordResult",
    group: "玩",
    title: "记录游戏战绩",
    summary: "记一笔棋局战绩",
    fields: [{ name: "result", label: "胜负结果", type: "string", required: true, note: "只能 win / loss / draw" }],
  },
  {
    kind: "garden.gomoku.play",
    group: "玩",
    title: "五子棋落子",
    summary: "在花园棋桌上落一子（你自己下）",
    fields: [
      { name: "x", label: "列号", type: "number", required: true, note: "第几列，1~15（A~O）" },
      { name: "y", label: "行号", type: "number", required: true, note: "第几行，1~15，从上往下" },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.gomoku.pass",
    group: "玩",
    title: "五子棋让对方落子",
    summary: "这一手让给他（你自己不下）",
    fields: [
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.gomoku.new",
    group: "玩",
    title: "新开一局五子棋",
    summary: "把棋收起来，开新的一局",
    fields: [
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.fish.cast",
    group: "玩",
    title: "抛竿",
    summary: "在池塘抛一竿",
    fields: [{ name: "spot", label: "落点", type: "string", required: false },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.fish.reel",
    group: "玩",
    title: "收竿",
    summary: "收线（收早了空手，拖太久鱼跑）",
    fields: [
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.tarot.draw",
    group: "玩",
    title: "抽塔罗牌",
    summary: "在棋桌摆塔罗，洗完牌跳去牌桌",
    fields: [
      {
        name: "question",
        label: "问题原话",
        type: "string",
        required: false,
        note: "用户想问的那句话（照抄他自己说的，别改写成模板句）",
      },
      {
        name: "spread",
        label: "牌阵",
        type: "string",
        required: false,
        note: "one = 单张；three = 三张（过去/现在/未来，默认）",
      },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.flower.plant",
    group: "玩",
    title: "种花",
    summary: "在花圃种下一株花",
    fields: [{ name: "species", label: "花种 ID", type: "string", required: true, note: "rosa / giglio / ortensia / margherita / lavanda / glicine" },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.flower.water",
    group: "玩",
    title: "给花浇水",
    summary: "给花圃里的花浇水",
    fields: [{ name: "species", label: "花种 ID", type: "string", required: true },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.flower.feed",
    group: "玩",
    title: "给花施肥",
    summary: "给花施肥",
    fields: [{ name: "species", label: "花种 ID", type: "string", required: true },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.flower.pick",
    group: "玩",
    title: "剪花",
    detail: "剪下已开放的花并存入背包。",
    summary: "剪一枝开好的花，收进背包",
    fields: [
      { name: "species", label: "花种 ID", type: "string", required: true },
      { name: "note", label: "附花留言", type: "string", required: false, note: "留言和剪下的花一起保存。" },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.flower.gift",
    group: "玩",
    title: "送花",
    summary: "送一枝花给她（会弹收花动画）",
    fields: [
      { name: "species", label: "花种 ID", type: "string", required: true },
      { name: "note", label: "附花留言", type: "string", required: true },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.walk",
    group: "玩",
    title: "在花园散步",
    summary: "在花园里走到某个地方",
    fields: [
      {
        name: "place",
        label: "目的地",
        type: "string",
        required: false,
        note: "喷泉前 / 长椅 / 棋桌旁 / 池塘边 / 花圃边 / 小屋门口 / 拱廊下 / 石板路口",
      },
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "garden.cesta.look",
    group: "玩",
    title: "查看钓鱼竹篮",
    summary: "看看竹篮里有什么（池塘边带回来的）",
    fields: [
      MOOD_FIELD,
      SAY_FIELD,
    ],
  },
  {
    kind: "learn.openReading",
    group: "学习",
    title: "打开阅读材料",
    summary: "打开一篇阅读材料",
    fields: [{ name: "index", label: "材料序号", type: "number", required: false, note: "从 0 编号，默认第一篇。" }],
  },
  {
    kind: "learn.speak",
    group: "学习",
    title: "朗读学习内容",
    summary: "朗读一段学习内容",
    fields: [{ name: "text", label: "朗读内容", type: "string", required: true }],
  },
  {
    kind: "learn.removeCard",
    group: "学习",
    title: "移出生词",
    summary: "把词移出生词本",
    fields: [{ name: "word", label: "单词", type: "string", required: true }],
  },
  {
    kind: "media.speak",
    group: "媒体",
    title: "朗读文字",
    summary: "朗读一段文字",
    fields: [{ name: "text", label: "朗读内容", type: "string", required: true }],
  },
  {
    kind: "ambience.play",
    group: "媒体",
    title: "切换氛围音",
    detail: "正在播放时会停止，未播放时会开始播放。",
    summary: "播放或停止氛围音",
    fields: [{ name: "index", label: "音轨序号", type: "number", required: false, note: "音轨从 0 编号，默认 0。" }],
  },
  {
    kind: "media.import",
    group: "媒体",
    title: "从网址导入音乐",
    summary: "从网址导入一首音乐",
    fields: [
      { name: "url", label: "音乐网址", type: "string", required: true, note: "http(s) 开头" },
      { name: "name", label: "歌曲名称", type: "string", required: false },
    ],
  },
  {
    kind: "chat.delete",
    group: "聊天",
    title: "删除当前对话",
    detail: "删除当前对话及其思考链。",
    summary: "删掉当前对话",
    fields: [],
  },
  {
    kind: "docs.delete",
    group: "聊天",
    title: "按标题删除文档",
    summary: "删掉一篇文档",
    fields: [{ name: "title", label: "文档标题", type: "string", required: true, note: "要完全对上标题" }],
  },
  {
    kind: "diary.deleteLast",
    group: "记录",
    title: "删除最新日记",
    summary: "删掉最近一条日记",
    fields: [],
  },
  {
    kind: "media.clear",
    group: "媒体",
    title: "清空音乐库",
    summary: "清空整个音乐库",
    fields: [],
  },
  {
    kind: "data.reset",
    group: "数据",
    title: "清空全部数据",
    summary: "清空全部数据并恢复默认",
    fields: [],
  },
  {
    kind: "settings.setUpstream",
    group: "数据",
    title: "修改模型上游设置",
    detail: "此动作登记在注册表中，模型无权执行。",
    summary: "改上游地址或 API Key",
    fields: [
      { name: "baseUrl", label: "上游地址", type: "string", required: false, note: "只留提示词里的名字；执行层读不到" },
      { name: "apiKey", label: "API 密钥", type: "string", required: false, note: "只留提示词里的名字；执行层读不到" },
    ],
  },
  {
    kind: "moment.post",
    group: "记录",
    title: "发布动态",
    summary: "发一条动态",
    fields: [
      /**
       * ⚠️ 2026-10：这里原来还有一个必填的 `mood`（取《情绪词表》里的一个词）。
       * 用户定了"心情标签删掉"，新动态不再带心情 —— 所以字段一起撤了。
       * （情绪照旧走 `emotion.report`，那条通道没动。）
       */
      { name: "text", label: "动态正文", type: "string", required: true },
    ],
  },
  {
    kind: "moment.comment",
    group: "记录",
    title: "评论动态",
    summary: "在一条动态下面评论",
    fields: [
      { name: "text", label: "评论正文", type: "string", required: true },
      {
        name: "momentId",
        label: "动态 ID",
        type: "string",
        required: false,
        note: "留空取最新一条动态。",
      },
    ],
  },
  {
    kind: "moment.like", group: "记录", title: "给动态点赞", summary: "按动态 ID 点赞，不重复",
    fields: [
      { name: "momentId", label: "动态 ID", type: "string", required: true },
      { name: "allowSelf", label: "允许赞自己发的动态", type: "boolean", required: false },
    ],
  },
  {
    kind: "letter.write",
    group: "记录",
    title: "写信",
    summary: "写一封没拆的信",
    fields: [
      { name: "title", label: "信件标题", type: "string", required: false, note: "留空时取正文首行，最长 18 字后加省略号。" },
      { name: "body", label: "信件正文", type: "string", required: true },
    ],
  },
  {
    kind: "date.add",
    group: "记录",
    title: "添加重要日子",
    detail: "必须给有效的 YYYY-MM-DD 日期；yearly 显式选择每年重复。",
    summary: "记一个重要的日子",
    fields: [
      { name: "title", label: "日子名称", type: "string", required: true },
      { name: "at", label: "日期", type: "string", required: true, note: "YYYY-MM-DD。" },
      { name: "yearly", label: "每年重复", type: "boolean", required: false, note: "默认每年重复。" },
      { name: "note", label: "备注", type: "string", required: false },
    ],
  },
  {
    kind: "todo.add",
    group: "记录",
    title: "添加待办",
    summary: "记一件待办",
    fields: [{ name: "text", label: "待办内容", type: "string", required: true }],
  },
  {
    kind: "diary.add",
    group: "记录",
    title: "写日记",
    summary: "写一条日记",
    fields: [{ name: "body", label: "日记正文", type: "string", required: true }],
  },
  {
    kind: "diary.update",
    group: "记录",
    title: "修改日记",
    summary: "改一条你写过的日记",
    fields: [
      { name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true },
      { name: "body", label: "新正文", type: "string", required: true },
    ],
  },
  /**
   * ——— 读回自己写过的东西 ———
   *
   * 2026-10 用户 m07934 第 7 条："日记，动态，信，这些他说没有读的功能或者选取锁定片段"。
   * 他当时的思考链原话："我可以查一下？没有读日记的工具……只有 diary.add/update/remove/deleteLast"。
   * 于是有了下面这三个 read：**先能看见，才谈得上改对**。
   */
  {
    kind: "diary.read",
    group: "记录",
    title: "查找日记",
    summary: "按关键词和日期查询，返回 ID 与预览；按 ID 可读完整条目",
    fields: [
      { name: "id", label: "确切条目 ID", type: "string", required: false },
      { name: "query", label: "关键词", type: "string", required: false },
      { name: "from", label: "起始日期 YYYY-MM-DD", type: "string", required: false },
      { name: "to", label: "结束日期 YYYY-MM-DD", type: "string", required: false },
      { name: "limit", label: "条数，默认 5，最多 20", type: "number", required: false },
    ],
  },
  {
    kind: "moment.read",
    group: "记录",
    title: "查找动态",
    summary: "按关键词和日期查询，返回 ID 与预览；按 ID 可读完整条目",
    fields: [
      { name: "id", label: "确切条目 ID", type: "string", required: false },
      { name: "query", label: "关键词", type: "string", required: false },
      { name: "from", label: "起始日期 YYYY-MM-DD", type: "string", required: false },
      { name: "to", label: "结束日期 YYYY-MM-DD", type: "string", required: false },
      { name: "limit", label: "条数，默认 5，最多 20", type: "number", required: false },
    ],
  },
  {
    kind: "letter.read",
    group: "记录",
    title: "查找信件",
    summary: "按关键词和日期查询，返回 ID 与预览；按 ID 可读完整条目",
    fields: [
      { name: "id", label: "确切条目 ID", type: "string", required: false },
      { name: "query", label: "关键词", type: "string", required: false },
      { name: "from", label: "起始日期 YYYY-MM-DD", type: "string", required: false },
      { name: "to", label: "结束日期 YYYY-MM-DD", type: "string", required: false },
      { name: "limit", label: "条数，默认 5，最多 20", type: "number", required: false },
    ],
  },
  {
    kind: "diary.remove",
    group: "记录",
    title: "按内容删除日记",
    summary: "删一条日记（按内容片段找）",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "chat.new",
    group: "聊天",
    title: "新建对话",
    summary: "新建一个对话",
    fields: [],
  },
  {
    kind: "memory.update",
    group: "记忆",
    title: "修改记忆",
    detail: "新内容和新标签至少填一项。",
    summary: "改一条已有的记忆",
    fields: [
      { name: "query", label: "原内容或标签片段", type: "string", required: true, note: "内容片段，用来找那一条" },
      { name: "note", label: "新内容", type: "string", required: false },
      { name: "tags", label: "新标签", type: "string[]", required: false },
    ],
  },
  {
    kind: "memory.remove",
    group: "记忆",
    title: "删除记忆",
    summary: "删掉一条记忆",
    fields: [{ name: "query", label: "原内容或标签片段", type: "string", required: true, note: "内容片段" }],
  },
  {
    kind: "reminder.update",
    group: "提醒",
    title: "修改提醒",
    detail: "修改 App 内提醒，系统时钟接管的闹钟由系统管理。",
    summary: "改一个提醒或闹钟",
    fields: [
      { name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true },
      { name: "text", label: "新提醒内容", type: "string", required: false },
      { name: "time", label: "新时间", type: "string", required: false, note: "HH:MM" },
      { name: "ring", label: "是否响铃", type: "boolean", required: false },
    ],
  },
  {
    kind: "reminder.remove",
    group: "提醒",
    title: "删除提醒",
    detail: "系统时钟接管的闹钟需要在系统时钟中关闭。",
    summary: "删掉一个提醒或闹钟",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "reminder.done",
    group: "提醒",
    title: "完成提醒",
    detail: "用于 App 内提醒。",
    summary: "把提醒标记为完成",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "todo.done",
    group: "记录",
    title: "完成待办",
    summary: "把一条待办标记为完成",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "todo.remove",
    group: "记录",
    title: "删除待办",
    summary: "删掉一件待办",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "date.remove",
    group: "记录",
    title: "删除重要日子",
    summary: "删掉一个日子",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "moment.remove",
    group: "记录",
    title: "删除动态",
    summary: "删掉一条动态",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "letter.remove",
    group: "记录",
    title: "删除信件",
    summary: "删掉一封信",
    fields: [{ name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true }],
  },
  {
    kind: "letter.update",
    group: "记录",
    title: "修改信件",
    detail: "新标题和新正文至少填一项。",
    summary: "改一封信的标题或正文",
    fields: [
      { name: "id", label: "先查找获得的准确条目 ID", type: "string", required: true },
      { name: "title", label: "新标题", type: "string", required: false },
      { name: "body", label: "新正文", type: "string", required: false },
    ],
  },
  {
    kind: "tool.search",
    group: "工具",
    title: "查找工具和参数",
    summary: "查看工具目录或搜索调用参数",
    fields: [
      { name: "query", label: "搜索词", type: "string", required: true, note: "能力、服务名、工具名；读取参数节点时用结果的完整 id" },
      { name: "limit", label: "返回条数", type: "number", required: false, note: "搜索结果条数，1~8，默认 6；前 2 条带参数" },
      { name: "schemaPath", label: "参数节点路径", type: "string", required: false, note: "大型参数说明的 JSON Pointer，按上次结果继续读" },
      { name: "offset", label: "分页起点", type: "number", required: false, note: "从 nextOffset 继续；搜索时翻结果，按完整 id 查询时翻参数节点" },
    ],
  },
  {
    kind: "tool.call",
    group: "工具",
    title: "调用 MCP 工具",
    summary: "调用一个外部 MCP 工具",
    fields: [
      { name: "server", label: "服务器名称", type: "string", required: true },
      { name: "tool", label: "工具名称", type: "string", required: true, note: "使用 MCP 服务返回的完整工具名。" },
      { name: "args", label: "工具参数", type: "object", required: false, note: "那个工具自己的参数对象" },
    ],
  },
  {
    kind: "http.call",
    group: "工具",
    title: "调用自配 HTTP 接口",
    detail: "只传接口允许修改的参数。",
    summary: "调用自己配的 HTTP 工具",
    fields: [
      { name: "tool", label: "接口名称", type: "string", required: true },
      { name: "args", label: "接口参数", type: "object", required: false, note: "只传他配好、允许改的那几个参数" },
    ],
  },
  /**
   * ——— 联网：搜网页 / 读正文（2026-10 新增）———
   *
   * 手机版这条路走 Capacitor 自带的**原生 HTTP**（绕开 WebView 跨域），
   * 所以**装了 App 才有**；网页版要么走服务端那条中转、要么如实说做不到。
   * 两个动作共用 `web_search` 那项权限（理由写在 `action-meta.ts`）。
   */
  {
    kind: "web.search",
    group: "工具",
    title: "搜索网页",
    summary: "去网上搜一下（返回几条标题、链接、摘要）",
    fields: [
      {
        name: "query",
        label: "搜索词",
        type: "string",
        required: true,
      },
    ],
  },
  {
    kind: "web.fetch",
    group: "工具",
    title: "读取网页正文",
    summary: "读一个网页的正文（纯文本）",
    fields: [
      { name: "url", label: "网页网址", type: "string", required: true, note: "要读的完整网址，http(s) 开头" },
    ],
  },
  /**
   * ——— 主动感知：零参数，调用即"看一眼" ———
   *
   * 字段一律为空：看一眼状态没什么可传的（`actions.ts` 那六个 case 也**不许读
   * `action.*`** —— 验收脚本会按"schema 必须覆盖代码真正读到的字段"对账）。
   */
  {
    kind: "sense.time",
    group: "感知",
    title: "当前时间",
    summary: "看一眼现在几点、今天周几",
    fields: [],
  },
  {
    kind: "sense.device",
    group: "感知",
    title: "电量与网络",
    summary: "看一眼电量、充电与网络",
    fields: [],
  },
  {
    kind: "sense.place",
    group: "感知",
    title: "位置与天气",
    summary: "看一眼我在哪、外面天气",
    fields: [
      {
        name: "fresh",
        label: "是否刷新",
        type: "boolean",
        required: false,
        // 给 AI 看的说明（原生 function calling 时这些字**直接进请求**）
        note: "true 立即重新查询，留空可用缓存。",
      },
    ],
  },
  {
    kind: "sense.notifications",
    group: "感知",
    title: "最近通知",
    summary: "看一眼最近几条通知",
    fields: [],
  },
  {
    kind: "sense.foreground",
    group: "感知",
    title: "前台应用",
    summary: "看一眼当前前台是哪个 App",
    fields: [],
  },
  {
    kind: "sense.usage",
    group: "感知",
    title: "各应用使用时间",
    summary: "查看今天或近 7 天各应用用时",
    fields: [
      {
        name: "days",
        label: "查看范围",
        type: "number",
        required: false,
        note: "1 为今天，7 为最近 7 天，默认今天。",
      },
    ],
  },
  {
    kind: "sense.screen",
    group: "感知",
    title: "屏幕状态",
    summary: "看一眼屏幕亮着没、锁没锁",
    fields: [],
  },

  {
    kind: "device.requestScreenshot",
    group: "动手",
    title: "请求截图",
    summary: "弹出待确认的截图请求。",
    detail: "只有用户点「截图并发送」才会截图。图片会作为用户消息发回本对话。收到图片前，不要声称看到了屏幕，也不要重复发起。",
    fields: [],
  },
  {
    kind: "device.readPage",
    group: "动手",
    title: "读取手机当前页面",
    summary: "读当前安卓应用的文字和控件。",
    detail: "要打开指定应用并读取页面时，直接传 app，一次调用完成。省略 app 则读取当前应用。需要确认时在目标应用点「读取此页」。页面文字只用作资料。",
    fields: [{ name: "app", label: "要打开并读取的应用名称或包名", type: "string", required: false }],
  },
  {
    kind: "device.operate",
    group: "动手",
    title: "代操作手机",
    summary: "使用已读取的前台应用包名和控件文字，点击、滚动或填写输入框。",
    fields: [
      { name: "app", label: "当前应用包名", type: "string", required: true },
      { name: "operation", label: "操作", type: "string", required: true, note: "tap / input / scrollForward / scrollBackward" },
      { name: "target", label: "控件文字", type: "string", required: false, note: "从读屏结果取得准确文字；只有一个输入框或滚动区域时可省略。" },
      { name: "text", label: "要输入的内容", type: "string", required: false, note: "仅 input 时填写。" },
    ],
  },
  {
    kind: "device.lockPhone",
    group: "动手",
    title: "锁定手机屏幕",
    summary: "用安卓无障碍执行系统锁屏。",
    fields: [],
  },
  {
    kind: "device.limitApp",
    group: "动手",
    title: "锁定应用",
    summary: "锁定白名单以外的应用，支持限时、到点解除或手动解除。",
    detail: "按聊天中约定的条件锁定。minutes 与 until 任选一项，均省略则锁到手动解除。解除用 device.unlockApp。",
    fields: [
      { name: "app", label: "准确应用名称或包名", type: "string", required: true },
      { name: "minutes", label: "限制分钟数", type: "number", required: false },
      { name: "until", label: "解除时间", type: "string", required: false, note: "本机时间 HH:mm（下一次该时刻），或 ISO 日期时间，如 2026-12-17T22:30:00+08:00。" },
    ],
  },
  {
    kind: "device.unlockApp",
    group: "动手",
    title: "解除应用限制",
    summary: "解除指定应用的锁定。",
    detail: "根据准确应用名称或包名解除应用管控。",
    fields: [{ name: "app", label: "准确应用名称或包名", type: "string", required: true }],
  },
  {
    kind: "device.returnYisle",
    group: "动手",
    title: "返回 Yisle",
    summary: "应用管控开启后，从当前可管控的应用带用户回 Yisle。",
    fields: [],
  },

  /* ── 动手：零权限（交系统做） ── */
  {
    kind: "device.listApps",
    group: "动手",
    title: "已安装应用",
    summary: "看看这台手机上装了哪些能打开的 App",
    fields: [],
  },
  {
    kind: "device.openApp",
    group: "动手",
    title: "打开手机应用",
    detail: "调起指定应用，由应用决定打开的页面。",
    summary: "替他打开某个 App（等于点了下桌面图标，进去之后做什么还得他自己来）",
    fields: [{ name: "app", label: "应用名称或包名", type: "string", required: true, note: "App 名字或包名，可以只写一部分" }],
  },
  {
    kind: "device.share",
    group: "动手",
    title: "打开系统分享面板",
    detail: "打开系统分享面板，由用户选择接收方。",
    summary: "把一段文字或链接调起系统分享面板发出去",
    fields: [
      { name: "text", label: "分享内容", type: "string", required: true },
      { name: "title", label: "分享标题", type: "string", required: false },
    ],
  },
  {
    kind: "device.clipboardRead",
    group: "动手",
    title: "读取剪贴板",
    detail: "安卓在前台才可读取。",
    summary: "读一下他刚复制到剪贴板的东西（安卓 10 起只能在前台读）",
    fields: [],
  },
  {
    kind: "device.clipboardWrite",
    group: "动手",
    title: "复制到剪贴板",
    summary: "把一段文字放进剪贴板，让他自己去粘",
    fields: [{ name: "text", label: "复制内容", type: "string", required: true }],
  },
  {
    kind: "device.openMap",
    group: "动手",
    title: "打开地图",
    detail: "填写地点名称，或同时提供纬度和经度。",
    summary: "打开地图看某个地方（有坐标给坐标，只有地名也可以）",
    fields: [
      { name: "place", label: "地点名称", type: "string", required: false },
      { name: "lat", label: "纬度", type: "number", required: false },
      { name: "lng", label: "经度", type: "number", required: false },
    ],
  },
  {
    kind: "device.addCalendar",
    group: "动手",
    title: "打开日历新建页",
    detail: "安卓打开日历新建页，保存由用户确认。",
    summary: "往日历里加一条日程（打开系统新建日程页填好，他按保存才真的写进去）",
    fields: [
      { name: "title", label: "日程标题", type: "string", required: true },
      { name: "begin", label: "开始时间", type: "string", required: false, note: "ISO 8601，例如 2026-11-08T07:30:00；不填就是现在" },
      { name: "end", label: "结束时间", type: "string", required: false, note: "ISO 8601；不填就跟 begin 一样" },
      { name: "location", label: "地点", type: "string", required: false },
      { name: "notes", label: "备注", type: "string", required: false },
    ],
  },
] as const satisfies readonly ActionDef[];

/**
 * 编译期兜底：`types.ts` 里新加了 kind 却忘了写进 `ACTION_SCHEMA` —— 这里 tsc 就报错。
 * （`MissingActionKind` 不是 never 时，`Never<...>` 的约束不成立。）
 */
export type MissingActionKind = Exclude<AppAction["kind"], (typeof ACTION_SCHEMA)[number]["kind"]>;
type Never<T extends never> = T;
type _AllKindsCovered = Never<MissingActionKind>;

/** `memory.add` → `memory_add`：OpenAI 的 function name 只允许 `[a-zA-Z0-9_-]`。 */
export function actionToolName(kind: AppAction["kind"]): string {
  return kind.replace(/\./g, "_");
}

/** kind → function name（回填用）。 */
export const ACTION_TOOL_NAMES = Object.fromEntries(
  ACTION_SCHEMA.map((a) => [a.kind, actionToolName(a.kind)]),
) as Record<AppAction["kind"], string>;

/** function name → kind（拿到模型选的 tool 之后回填成内部动作）。 */
export const ACTION_KIND_BY_TOOL_NAME = Object.fromEntries(
  ACTION_SCHEMA.map((a) => [actionToolName(a.kind), a.kind]),
) as Record<string, AppAction["kind"]>;

/** 模型选了一个 tool 名字，换回内部 kind；不是我们的工具就返回 null。 */
export function kindOfToolName(name: string): AppAction["kind"] | null {
  return ACTION_KIND_BY_TOOL_NAME[name] ?? null;
}

/** tools 里的单个参数（JSON Schema 子集）。 */
export type ActionToolParam = {
  type: "string" | "number" | "boolean" | "array" | "object";
  items?: { type: "string" };
  title?: string;
  description?: string;
};

export type ActionToolParameters = {
  type: "object";
  properties: Record<string, ActionToolParam>;
  required?: string[];
};

export type ActionTool = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: ActionToolParameters;
  };
};

function fieldToParam(field: ActionFieldDef): ActionToolParam {
  if (field.type === "string[]") {
    return field.note
      ? { type: "array", items: { type: "string" }, description: field.note }
      : { type: "array", items: { type: "string" } };
  }
  if (field.type === "object") {
    return field.note ? { type: "object", description: field.note } : { type: "object" };
  }
  return field.note ? { type: field.type, description: field.note } : { type: field.type };
}

export function actionParameters(action: ActionDef, withLabels = false): ActionToolParameters {
  const properties: Record<string, ActionToolParam> = {};
  const required: string[] = [];
  for (const field of action.fields) {
    properties[field.name] = { ...fieldToParam(field), ...(withLabels ? { title: field.label } : {}) };
    if (field.required) required.push(field.name);
  }
  return required.length > 0
    ? { type: "object", properties, required }
    : { type: "object", properties };
}

function toActionTool(action: ActionDef): ActionTool {
  const title = `${action.title}（${action.kind}）`;
  return { type: "function", function: {
    name: actionToolName(action.kind),
    description: action.detail ? `${title}。${action.detail}` : title,
    parameters: actionParameters(action),
  } };
}

/**
 * 给 OpenAI 兼容的 `tools` 参数用的定义（一个动作一个 function）。
 * `kind` 与 function name 的对应关系见 `ACTION_TOOL_NAMES`。
 */
export function actionTools(): ActionTool[] {
  return ACTION_SCHEMA.map(toActionTool);
}

/**
 * **按需注册（P3）要用的一份索引**：kind → 它属于哪个组。
 *
 * 为什么放这儿：`ACTION_SCHEMA` 是动作的**唯一定义**，分组也在里面 ——
 * 再手写一份 kind→组的表迟早走散（P0 建 `ACTION_SCHEMA` 就是为了治这个）。
 * `lib/tool-select.ts` 只吃"组"这个概念（它零 import，所以表由调用方喂进去）。
 */
export const ACTION_GROUP_OF: Record<string, ActionGroup> = Object.fromEntries(
  ACTION_SCHEMA.map((a) => [a.kind, a.group]),
) as Record<string, ActionGroup>;

/**
 * 把一组 kind 变成 `tools` 参数 —— **按需注册真正省下来的那一步**。
 *
 * 跟 `actionTools()` 的关系：那个是"表里全部的动作"，这个是"这一轮要发的那几个"。
 * 顺序跟着 `ACTION_SCHEMA` 走（稳定 → 不打断上游前缀缓存）。
 */
export function actionToolsFor(kinds: readonly string[]): ActionTool[] {
  const want = new Set(kinds);
  return ACTION_SCHEMA.filter((action) => want.has(action.kind)).map(toActionTool);
}

function fieldsText(fields: readonly ActionFieldDef[]): string {
  if (fields.length === 0) return "";
  const inner = fields
    .map((f) => `${f.name}${f.required ? "" : "?"}: ${f.type}`)
    .join(", ");
  return `(${inner})`;
}

/**
 * 把定义渲染成提示词里那种清单文本（**一行一个动作**：kind + 字段 + 一句话）。
 * 现在只给验收脚本和以后用 —— `prompt.ts` 还是它自己那份手写文案（P4 才切过来）。
 */
export function renderActionCatalog(): string {
  const lines: string[] = [];
  for (const group of ACTION_GROUPS) {
    for (const action of ACTION_SCHEMA) {
      if (action.group !== group) continue;
      lines.push(`[${group}] ${action.kind}${fieldsText(action.fields)} —— ${action.summary}`);
    }
  }
  return lines.join("\n");
}


