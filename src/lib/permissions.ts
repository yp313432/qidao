import type { PermissionMode } from "./types";

/**
 * AI 权限目录 —— 全站唯一的权限真源。
 *
 * 分级（risk）：
 *   L0 只读感知      → 默认可放开
 *   L1 无害操作      → 默认每次询问
 *   L2 写入内容      → 默认每次询问
 *   L3 破坏性        → 即使设为「允许」也要再确认一次
 *   L4 密钥/隐私外传 → 永久不交给模型
 *
 * status：
 *   ready     已经真的能用
 *   partial   部分能用（界面里会说明差什么）
 *   todo      还没实现，但偏好可以先存着
 *   system    网页版拿不到，封装成 App 后才有
 *   forbidden 永不授权
 */

export type RiskLevel = "L0" | "L1" | "L2" | "L3" | "L4";
export type PermStatus = "ready" | "partial" | "todo" | "system" | "forbidden" | "needs_ai";
export type GroupId =
  | "sense"
  | "device"
  | "ui"
  | "write"
  | "media"
  | "play"
  | "learn"
  | "tools"
  | "danger"
  | "system";

export type PermissionDef = {
  id: string;
  title: string;
  hint: string;
  risk: RiskLevel;
  status: PermStatus;
  group: GroupId;
};

export const GROUPS: { id: GroupId; title: string; note: string }[] = [
  { id: "sense", title: "感知 · 他能知道什么", note: "只读，不改变任何东西。" },
  {
    id: "device",
    title: "动手 · 他能替你做什么",
    note: "都是交给系统做：开 App、分享、剪贴板、地图、日历。碰不到别的 App 里面。",
  },
  { id: "ui", title: "界面与外观", note: "他能动你眼前的界面。" },
  { id: "write", title: "内容写入", note: "他会往你的资料里写东西。" },
  { id: "media", title: "媒体", note: "音乐与朗读。" },
  { id: "play", title: "玩乐与陪伴", note: "陪玩、出题、记分。" },
  { id: "learn", title: "学习", note: "出题批改、生词本、阅读材料。" },
  { id: "tools", title: "外部工具", note: "另一条通道：走 MCP / HTTP 去调外面的东西。" },
  {
    id: "danger",
    title: "破坏性与高危",
    note: "L3 即使设成「允许」也会再问你一次；L4 永久禁止交给模型。",
  },
  { id: "system", title: "系统级（封装成 App 后）", note: "网页版拿不到，先占位。" },
];

export const PERMISSIONS: PermissionDef[] = [
  // ---------------- 感知（L0） ----------------
  { id: "read_context", title: "知道我在干什么", hint: "当前页面、正在听的歌、在玩什么", risk: "L0", status: "ready", group: "sense" },
  { id: "read_trail", title: "最近的活动轨迹", hint: "刚才这一段时间你干了什么", risk: "L0", status: "ready", group: "sense" },
  { id: "read_history", title: "完整对话历史", hint: "不只最近几条，能回溯和检索", risk: "L0", status: "ready", group: "sense" },
  { id: "read_docs", title: "文档库", hint: "你存过哪些笔记", risk: "L0", status: "ready", group: "sense" },
  { id: "read_diary", title: "日记", hint: "你的情绪记录（较敏感）", risk: "L0", status: "ready", group: "sense" },
  /**
   * **读回他自己报过的情绪**（2026-10 用户点名要的）。
   *
   * 用户原话："他说他没有感知插件内部数据的能力，他只能报，报完之后他不知道去哪。
   *   能不能给他加上这个能力 —— 他不只是机械地报，他能知道他现在的情绪。"
   *
   * 事实是每笔上报都存着、而且画在「玩乐 → 星屿」那个灵体上，
   * 但他自己看不到那份存档 → 所以"报完就忘了"。这一项开了，
   * 「此刻的情况」里就会多一行『你自己的情绪』（最新一笔 + 最近几笔），
   * 他才知道自己现在什么心情、上一笔是什么时候。
   *
   * L0（只读、不改变任何东西）；跟别的感知项一样，用户可以在权限页关掉。
   */
  {
    id: "read_emotion",
    title: "用户自己报过的情绪",
    hint: "星屿灵体吃的那份数据：他报过什么、现在什么心情",
    risk: "L0",
    status: "ready",
    group: "sense",
  },
  { id: "read_thinking", title: "思考档案", hint: "他自己过去的推理记录", risk: "L0", status: "ready", group: "sense" },
  { id: "read_music", title: "音乐库与听歌统计", hint: "本地音乐库及当前播放。安卓可读取网易云和 QQ 音乐上报的曲目、状态和进度", risk: "L0", status: "ready", group: "sense" },
  { id: "read_games", title: "游戏战绩", hint: "五子棋输赢、下了几手", risk: "L0", status: "ready", group: "sense" },
  {
    id: "read_garden",
    title: "花园里的事",
    hint: "他今天在池塘钓到什么、什么时候在他自己那边玩的（竹篮和踪迹里那份）",
    risk: "L0",
    status: "ready",
    group: "sense",
  },
  { id: "read_learn", title: "学习进度", hint: "看过哪些词、看了多少次", risk: "L0", status: "ready", group: "sense" },
  { id: "read_device", title: "设备与环境", hint: "时区、语言、屏幕、在线状态", risk: "L0", status: "ready", group: "sense" },
  { id: "read_settings", title: "当前设置", hint: "主题、模型、字体等", risk: "L0", status: "ready", group: "sense" },
  /**
   * ——— 主动感知那三个"要系统权限"的（2026-10）———
   *
   * 用户要的是"他**主动**去看一眼状态"，不是每轮塞一段。这三项就是那三个动作的下限：
   *   · 屏幕状态   —— 一般不需要系统权限（安卓的 PowerManager / KeyguardManager）；
   *     网页版没有，所以标 `system`
   *   · 读系统通知 —— 要用户在系统设置里开「通知使用权」（特殊应用权限，不在普通弹窗里）
   *   · 看你在用哪个 App —— 要「使用情况访问」（同样是特殊权限）
   *
   * 为什么标 L2（要问一次）而不是 L0：读别人的消息、看你在用什么，都是**敏感**的
   * 只读数据（跟 `see_location` 一个口径）。他调的时候会弹一次卡片，
   * 用户点「以后都允许」之后就一路畅通 —— 那也正是"我给你开了权限，你主动用"的姿势。
   */
  { id: "read_screen", title: "屏幕状态", hint: "屏幕亮不亮、锁没锁（装了 App 才有）", risk: "L0", status: "system", group: "sense" },
  { id: "read_notifications", title: "读系统通知", hint: "最近几条通知是谁发的（要系统「通知使用权」）", risk: "L2", status: "system", group: "sense" },
  {
    id: "read_usage",
    title: "看你在用哪个 App",
    hint: "当前前台是哪个应用 / 今天每个 App 用了多久（要系统「使用情况访问」）",
    risk: "L2",
    status: "system",
    group: "sense",
  },

  // ---------------- 界面与外观（L1） ----------------
  { id: "navigate", title: "切换页面", hint: "它可以带你跳到某个页面", risk: "L1", status: "ready", group: "ui" },
  { id: "appearance", title: "改外观", hint: "主题、字体、文字颜色", risk: "L1", status: "ready", group: "ui" },
  { id: "highlight", title: "高亮 / 聚焦元素", hint: "「看这里」，手把手引导", risk: "L1", status: "ready", group: "ui" },
  { id: "open_panel", title: "打开弹窗 / 面板", hint: "帮你打开歌词面板、对话列表", risk: "L1", status: "ready", group: "ui" },
  { id: "scroll_to", title: "滚动定位", hint: "滚到某条消息、某段歌词", risk: "L1", status: "ready", group: "ui" },
  { id: "switch_model", title: "切模型与回复风格", hint: "改他自己的行为方式", risk: "L1", status: "ready", group: "ui" },
  /**
   * ⚠️ 2026-10：这里原来有一条 `state_report`（「给自己记一笔状态」）。
   *
   * 为什么整条删掉（用户原话："ai 权限页那个情绪删了吧，如果适配都做好的话"）：
   *   · 它服务的旧动作 `state.report`（11 维花瓣）已经退场；
   *   · 剩下的 `emotion.report` 已经**常驻** ——
   *     两个都是 L0 静默、写在本机，用户在这儿点"允许"没有任何意义，
   *     反而让人以为"不点就不上报情绪"。
   * 现在这两个动作**不挂权限、直接执行**（见 `action-meta.ts` 与 `action-gate.tsx`）。
   * ⚠️ 别再把它加回来 —— 加回来就等于给他记一笔情绪这件事重新上一道闸。
   */
  /**
   * 定位属于**感知**（他"看得到"），不是"动手"，所以放 sense 组。
   * 用户问："定位权限是不是也没列出来" —— 对，之前确实不在列表里：
   * 它原来只是「我的 → 定位」里的一个设置，AI 权限页看不到。
   * 现在两处都能管：设置里那个开关是"要不要去拿"，这里是"要不要给他看"。
   */
  { id: "see_location", title: "知道你在哪", hint: "把当前位置的地名放进「此刻的情况」（会发给你接的那家 AI）", risk: "L2", status: "ready", group: "sense" },
  { id: "toggle_feature", title: "开关界面功能", hint: "思考链显示、朗读、提醒等", risk: "L1", status: "ready", group: "ui" },
  { id: "rename_chat", title: "重命名 / 置顶对话", hint: "帮你整理对话", risk: "L1", status: "ready", group: "ui" },

  // ---------------- 内容写入（L2） ----------------
  { id: "diary", title: "写日记", hint: "他写下一篇日记（你也能自己写；他写的会挂「他写的」标记）", risk: "L2", status: "ready", group: "write" },
  { id: "chat", title: "新建对话", hint: "开一个新话题", risk: "L2", status: "ready", group: "write" },
  { id: "docs_write", title: "新建 / 编辑文档", hint: "帮你写笔记", risk: "L2", status: "ready", group: "write" },
  { id: "archive_chat", title: "把对话存成文档", hint: "归档一段对话", risk: "L2", status: "ready", group: "write" },
  { id: "learn_card", title: "生成学习卡片", hint: "给你加生词进词库", risk: "L2", status: "ready", group: "write" },
  { id: "reminder", title: "创建提醒 / 闹钟", hint: "到点提醒或全屏响铃（可设一次或每天）", risk: "L2", status: "ready", group: "write" },
  { id: "memory", title: "长期记忆", hint: "记住你说过的偏好与事情；聊天时也会翻旧记忆和旧摘要（只存本机）", risk: "L2", status: "ready", group: "write" },
  { id: "persona", title: "修改他自己的人设", hint: "改他自己的名字与自述", risk: "L2", status: "ready", group: "write" },
  { id: "moment_post", title: "发布动态", hint: "在朋友圈里发动态，也能给你点赞、评论", risk: "L2", status: "ready", group: "write" },
  { id: "letter_write", title: "写信给我", hint: "写一封新的信；我下次进前端时会跳出拆信动画", risk: "L2", status: "ready", group: "write" },
  { id: "date_add", title: "记住一个重要日子", hint: "生日、纪念日、约好的那天 —— 他记下来并帮你倒数", risk: "L2", status: "ready", group: "write" },
  { id: "todo_add", title: "帮我记一件待办", hint: "在「小日子 → 待办」里加一条", risk: "L2", status: "ready", group: "write" },

  // ---------------- 媒体（L1-L2） ----------------
  { id: "media", title: "播放 / 暂停", hint: "控制当前音乐（全局播放，切页不停）", risk: "L1", status: "ready", group: "media" },
  { id: "media_track", title: "切歌", hint: "上一首 / 下一首", risk: "L1", status: "ready", group: "media" },
  { id: "media_volume", title: "调音量", hint: "音量大小", risk: "L1", status: "ready", group: "media" },
  { id: "media_seek", title: "跳到某个时间点", hint: "「从 1:20 开始放」", risk: "L1", status: "ready", group: "media" },
  { id: "media_search", title: "搜索 / 筛选音乐", hint: "在他的能力范围内找歌", risk: "L1", status: "ready", group: "media" },
  { id: "voice_send", title: "发送语音条", hint: "在这段对话发可回放的语音附件", risk: "L2", status: "ready", group: "media" },
  { id: "call_start", title: "发起应用内来电", hint: "你点接听后才打开语音通话", risk: "L2", status: "ready", group: "media" },
  { id: "tts", title: "朗读文本", hint: "用系统语音念给你听", risk: "L1", status: "ready", group: "media" },
  { id: "ambience", title: "播放氛围音", hint: "白噪音、垫音那类", risk: "L1", status: "ready", group: "media" },
  { id: "media_import", title: "导入音乐到库里", hint: "从 http(s) 直链下载一首歌", risk: "L2", status: "ready", group: "media" },

  // ---------------- 玩乐与陪伴 ----------------
  { id: "gobang_read", title: "读棋局与牌局", hint: "第几手、谁占优 / 这局塔罗问的是什么", risk: "L0", status: "ready", group: "play" },
  { id: "gobang_play", title: "陪你下五子棋", hint: "他来执子，可以随时开新局", risk: "L1", status: "ready", group: "play" },
  /**
   * 花园里的两件"他自己玩"的事：下棋与钓鱼。
   *
   * 用户 m02156 的原话：不是程序替他下、替他钓，是**他调动作、他自己决定**。
   * 所以这两项权限放行之后，他可以在后台唤醒时也真的下一手、抛一竿。
   */
  { id: "pond_play", title: "在池塘钓鱼", hint: "他自己抛竿、收线（收早了空手，拖久了鱼跑）", risk: "L1", status: "ready", group: "play" },
  { id: "tarot_draw", title: "陪你摆塔罗", hint: "他洗牌、按顺序抽牌，再一张张给你讲", risk: "L1", status: "ready", group: "play" },
  {
    id: "flower_tend",
    title: "打理花圃",
    hint: "他真去种、浇水、施肥、剪花，也会把花放在你门口（都会记进踪跡）",
    risk: "L2",
    status: "ready",
    group: "play",
  },
  { id: "truth_pick", title: "出真心话题目", hint: "替你抽一张", risk: "L1", status: "ready", group: "play" },
  { id: "play_banter", title: "陪玩时实时反应", hint: "边玩边吐槽、给提示（要在对话里聊）", risk: "L1", status: "needs_ai", group: "play" },
  { id: "score", title: "记分 / 战绩", hint: "帮你记一笔输赢", risk: "L2", status: "ready", group: "play" },

  // ---------------- 学习 ----------------
  { id: "pick_reading", title: "挑阅读材料", hint: "从内置文章里替你选一篇", risk: "L1", status: "ready", group: "learn" },
  { id: "read_aloud", title: "朗读单词", hint: "发音示范（系统语音）", risk: "L1", status: "ready", group: "learn" },
  { id: "quiz", title: "出题 / 批改", hint: "考你、给你判分（要 AI 出题）", risk: "L2", status: "needs_ai", group: "learn" },
  { id: "wordbook", title: "增删生词本", hint: "加词、移词", risk: "L2", status: "ready", group: "learn" },

  // ---------------- 外部工具 ----------------
  { id: "http_tools", title: "调用 HTTP 工具", hint: "你自己配的那些接口", risk: "L2", status: "partial", group: "tools" },
  { id: "mcp_tools", title: "调用 MCP 工具", hint: "你配置的外部工具，含已启用的 Termux 命令", risk: "L2", status: "partial", group: "tools" },
  /**
   * ⚠️ 2026-10：`todo` → `ready`。手机上真的能用了 —— `web.search` / `web.fetch`
   * 走 Capacitor 自带的**原生 HTTP**（绕开 WebView 跨域），所以这条不再是"占位"。
   * 两个联网动作**共用这一项**（理由写在 `action-meta.ts`）。
   */
  { id: "web_search", title: "网页搜索 / 抓取", hint: "去外面查资料、读某个网页的正文", risk: "L2", status: "ready", group: "tools" },
  { id: "own_api", title: "调用你自己的 API / 代理", hint: "你的自建服务", risk: "L2", status: "todo", group: "tools" },
  { id: "scheduled_job", title: "定时任务", hint: "让他按时自己开口（App 活着时真的会说；关着靠通知兜底）", risk: "L2", status: "partial", group: "tools" },

  // ---------------- 破坏性与高危 ----------------
  { id: "delete_chat", title: "删除对话", hint: "删掉一个对话及其思考链", risk: "L3", status: "ready", group: "danger" },
  { id: "delete_doc", title: "删除文档", hint: "删掉一条笔记", risk: "L3", status: "ready", group: "danger" },
  { id: "delete_diary", title: "删除日记", hint: "删掉一条情绪记录", risk: "L3", status: "ready", group: "danger" },
  { id: "clear_music", title: "清空音乐库", hint: "移除全部本地音乐", risk: "L3", status: "ready", group: "danger" },
  { id: "reset_all", title: "重置设置 / 清空数据", hint: "把一切恢复原样", risk: "L3", status: "ready", group: "danger" },
  { id: "send_as_me", title: "以你的名义对外发消息", hint: "要先有对外通道（邮件 / 接口）", risk: "L3", status: "needs_ai", group: "danger" },
  { id: "edit_upstream", title: "改上游地址或 API Key", hint: "密钥类操作", risk: "L4", status: "forbidden", group: "danger" },
  { id: "export_data", title: "导出 / 外传你的数据", hint: "把你的内容送出去", risk: "L4", status: "forbidden", group: "danger" },
  { id: "upload_files", title: "上传你的文件", hint: "音乐、图片等原始文件", risk: "L4", status: "forbidden", group: "danger" },

  // ---------------- 动手（零权限，交系统做） ----------------
  // 这一组全都靠系统 Intent 完成，不需要无障碍也不需要 Shizuku（见 lib/native-device.ts）。
  { id: "app_list", title: "看你装了哪些 App", hint: "只知道名字和图标，读不到里面", risk: "L0", status: "ready", group: "device" },
  { id: "app_open", title: "替你打开 App", hint: "等于点了下桌面图标，进去做什么还得他自己来", risk: "L1", status: "ready", group: "device" },
  { id: "share_out", title: "把内容分享出去", hint: "弹系统分享面板，发给谁你当场定", risk: "L1", status: "ready", group: "device" },
  { id: "map_nav", title: "打开地图", hint: "只是把地图叫出来，不读你的位置", risk: "L1", status: "ready", group: "device" },
  { id: "clipboard", title: "读写剪贴板", hint: "你刚复制的东西 / 让你去粘贴", risk: "L2", status: "ready", group: "device" },
  { id: "calendar_write", title: "往日历里加日程", hint: "打开系统新建日程页，你按保存才生效", risk: "L2", status: "ready", group: "device" },

  // ---------------- 系统级（封装后） ----------------
  { id: "sys_notify", title: "后台系统通知", hint: "App 关着也能提醒你", risk: "L2", status: "system", group: "system" },
  { id: "sys_alarm", title: "闹钟 / 定时任务", hint: "操作系统级的定时", risk: "L2", status: "system", group: "system" },
  { id: "sys_files", title: "读写本地文件 / 相册", hint: "需要原生权限", risk: "L2", status: "system", group: "system" },
  { id: "sys_background", title: "后台播放 / 锁屏控制", hint: "退出页面还在放", risk: "L1", status: "system", group: "system" },
];

export const PERMISSION_MAP: Record<string, PermissionDef> = Object.fromEntries(
  PERMISSIONS.map((p) => [p.id, p]),
);

export function permissionDef(id: string): PermissionDef | undefined {
  return PERMISSION_MAP[id];
}

/** 默认：只读放开，其余先问，L4 直接拒绝。 */
export function defaultPermissions(): Record<string, PermissionMode> {
  const out: Record<string, PermissionMode> = {};
  for (const p of PERMISSIONS) {
    out[p.id] = p.risk === "L0" ? "allow" : p.risk === "L4" ? "deny" : "ask";
  }
  return out;
}

/** 给模型的有效权限快照；破坏性操作仍需确认，L4 永久拒绝。 */
export function permissionSnapshot(modes: Record<string, PermissionMode> = {}): string {
  const defaults = defaultPermissions();
  const groups: Record<PermissionMode, string[]> = { allow: [], ask: [], deny: [] };
  for (const permission of PERMISSIONS) {
    const configured = modes[permission.id] ?? defaults[permission.id] ?? "ask";
    const effective = permission.risk === "L4" ? "deny"
      : permission.risk === "L3" && configured === "allow" ? "ask" : configured;
    groups[effective].push(permission.title);
  }
  return `【当前有效权限】\n允许：${groups.allow.join("、") || "无"}\n需确认：${groups.ask.join("、") || "无"}\n拒绝：${groups.deny.join("、") || "无"}`;
}

export const RISK_LABEL: Record<RiskLevel, string> = {
  L0: "只读",
  L1: "无害",
  L2: "写入",
  L3: "破坏性",
  L4: "禁止",
};

export const STATUS_LABEL: Record<PermStatus, string> = {
  ready: "已可用",
  partial: "部分",
  todo: "待实现",
  system: "封装后",
  forbidden: "禁止授权",
  needs_ai: "接AI后",
};

export function permissionsOf(group: GroupId): PermissionDef[] {
  return PERMISSIONS.filter((p) => p.group === group);
}

/** 统计各档数量，给入口行显示摘要用。 */
export function permissionSummary(
  modes: Record<string, PermissionMode> | undefined,
): { allow: number; ask: number; deny: number; total: number } {
  let allow = 0;
  let ask = 0;
  let deny = 0;
  for (const p of PERMISSIONS) {
    const m = modes?.[p.id] ?? (p.risk === "L0" ? "allow" : "ask");
    if (m === "allow") allow += 1;
    else if (m === "deny") deny += 1;
    else ask += 1;
  }
  return { allow, ask, deny, total: PERMISSIONS.length };
}

