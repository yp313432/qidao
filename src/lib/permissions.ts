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

export const GROUPS: { id: GroupId; title: string }[] = [
  { id: "sense", title: "读取与感知" },
  { id: "ui", title: "界面与对话" },
  { id: "write", title: "内容、记忆与日程" },
  { id: "media", title: "音乐、语音与通话" },
  { id: "play", title: "花园与陪玩" },
  { id: "learn", title: "学习" },
  { id: "device", title: "手机操作" },
  { id: "tools", title: "联网与工具" },
  { id: "danger", title: "受限操作" },
];

export const PERMISSIONS: PermissionDef[] = [
  // ---------------- 感知（L0） ----------------
  { id: "read_context", title: "读取来信与动态", hint: "", risk: "L0", status: "ready", group: "sense" },
  { id: "read_trail", title: "读取近期活动", hint: "查看你在 Yisle 内最近的 6 条活动。", risk: "L0", status: "ready", group: "sense" },
  { id: "read_history", title: "读取近期会话", hint: "只读取近期普通会话的标题和消息条数。", risk: "L0", status: "ready", group: "sense" },
  { id: "read_docs", title: "读取文档目录", hint: "只读取文档标题。", risk: "L0", status: "ready", group: "sense" },
  { id: "read_diary", title: "读取日记", hint: "", risk: "L0", status: "ready", group: "sense" },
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
    title: "读取 AI 情绪",
    hint: "读取 AI 自己上报的情绪。",
    risk: "L0",
    status: "ready",
    group: "sense",
  },
  { id: "read_thinking", title: "读取思考记录", hint: "", risk: "L0", status: "ready", group: "sense" },
  { id: "read_music", title: "读取音乐信息", hint: "读取音乐库和当前曲目；识别其他 App 需安卓授权。", risk: "L0", status: "ready", group: "media" },
  { id: "read_games", title: "读取游戏战绩", hint: "", risk: "L0", status: "ready", group: "play" },
  {
    id: "read_garden",
    title: "读取花园记录",
    hint: "",
    risk: "L0",
    status: "ready",
    group: "play",
  },
  { id: "read_learn", title: "读取学习进度", hint: "", risk: "L0", status: "ready", group: "learn" },
  { id: "read_device", title: "读取设备信息", hint: "", risk: "L0", status: "ready", group: "sense" },
  { id: "read_settings", title: "读取应用设置", hint: "", risk: "L0", status: "ready", group: "sense" },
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
  { id: "read_screen", title: "读取屏幕状态", hint: "只读取亮屏和锁屏状态。", risk: "L0", status: "system", group: "device" },
  { id: "read_notifications", title: "读取手机通知", hint: "允许 AI 读取已采集的手机通知。", risk: "L2", status: "system", group: "sense" },
  {
    id: "read_usage",
    title: "读取应用使用情况",
    hint: "包含前台应用和各 App 的使用时长。",
    risk: "L2",
    status: "system",
    group: "sense",
  },

  // ---------------- 界面与外观（L1） ----------------
  { id: "navigate", title: "切换页面", hint: "", risk: "L1", status: "ready", group: "ui" },
  { id: "appearance", title: "改外观", hint: "主题、字体、文字颜色", risk: "L1", status: "ready", group: "ui" },
  { id: "highlight", title: "高亮元素", hint: "", risk: "L1", status: "ready", group: "ui" },
  { id: "open_panel", title: "打开弹窗 / 面板", hint: "帮你打开歌词面板、对话列表", risk: "L1", status: "ready", group: "ui" },
  { id: "scroll_to", title: "滚动定位", hint: "", risk: "L1", status: "ready", group: "ui" },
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
  { id: "see_location", title: "读取位置", hint: "读取你开启定位后取得的地名。", risk: "L2", status: "ready", group: "sense" },
  { id: "toggle_feature", title: "开关界面功能", hint: "思考链显示、朗读、提醒等", risk: "L1", status: "ready", group: "ui" },
  { id: "rename_chat", title: "重命名 / 置顶对话", hint: "帮你整理对话", risk: "L1", status: "ready", group: "ui" },

  // ---------------- 内容写入（L2） ----------------
  { id: "diary", title: "编辑日记", hint: "可新增和修改日记。", risk: "L2", status: "ready", group: "write" },
  { id: "chat", title: "新建对话", hint: "开一个新话题", risk: "L2", status: "ready", group: "write" },
  { id: "docs_write", title: "生成文档", hint: "生成并保存 Word、PDF 等文档。", risk: "L2", status: "ready", group: "write" },
  { id: "archive_chat", title: "把对话存成文档", hint: "归档一段对话", risk: "L2", status: "ready", group: "write" },
  { id: "learn_card", title: "添加生词", hint: "", risk: "L2", status: "ready", group: "learn" },
  { id: "reminder", title: "管理提醒", hint: "可查看、新建、编辑和删除提醒。", risk: "L2", status: "ready", group: "write" },
  { id: "memory", title: "管理记忆", hint: "可读取、添加、修改和删除长期记忆。", risk: "L2", status: "ready", group: "write" },
  { id: "persona", title: "修改 AI 人设", hint: "", risk: "L2", status: "ready", group: "ui" },
  { id: "moment_post", title: "管理动态", hint: "可发布、编辑、删除、点赞和评论。", risk: "L2", status: "ready", group: "write" },
  { id: "letter_write", title: "管理来信", hint: "可写信、改信和删信。", risk: "L2", status: "ready", group: "write" },
  { id: "date_add", title: "管理纪念日", hint: "可查看、新建、编辑和删除纪念日。", risk: "L2", status: "ready", group: "write" },
  { id: "todo_add", title: "管理待办", hint: "可添加、修改、完成和删除待办。", risk: "L2", status: "ready", group: "write" },

  // ---------------- 媒体（L1-L2） ----------------
  { id: "media", title: "控制播放", hint: "", risk: "L1", status: "ready", group: "media" },
  { id: "media_track", title: "切歌", hint: "", risk: "L1", status: "ready", group: "media" },
  { id: "media_volume", title: "调节音量", hint: "", risk: "L1", status: "ready", group: "media" },
  { id: "media_seek", title: "调节播放进度", hint: "", risk: "L1", status: "ready", group: "media" },
  { id: "media_search", title: "查找音乐", hint: "", risk: "L1", status: "ready", group: "media" },
  { id: "voice_send", title: "发送语音", hint: "", risk: "L2", status: "ready", group: "media" },
  { id: "call_start", title: "发起通话", hint: "你接听后才开始应用内通话。", risk: "L2", status: "ready", group: "media" },
  { id: "tts", title: "朗读文本", hint: "", risk: "L1", status: "ready", group: "media" },
  { id: "ambience", title: "播放氛围音", hint: "白噪音、垫音那类", risk: "L1", status: "ready", group: "media" },
  { id: "media_import", title: "导入音乐", hint: "", risk: "L2", status: "ready", group: "media" },

  // ---------------- 玩乐与陪伴 ----------------
  { id: "gobang_read", title: "读取棋局与牌局", hint: "", risk: "L0", status: "ready", group: "play" },
  { id: "gobang_play", title: "下五子棋", hint: "", risk: "L1", status: "ready", group: "play" },
  /**
   * 花园里的两件"他自己玩"的事：下棋与钓鱼。
   *
   * 用户 m02156 的原话：不是程序替他下、替他钓，是**他调动作、他自己决定**。
   * 所以这两项权限放行之后，他可以在后台唤醒时也真的下一手、抛一竿。
   */
  { id: "pond_play", title: "池塘钓鱼", hint: "", risk: "L1", status: "ready", group: "play" },
  { id: "tarot_draw", title: "抽塔罗牌", hint: "", risk: "L1", status: "ready", group: "play" },
  {
    id: "flower_tend",
    title: "打理花圃",
    hint: "",
    risk: "L2",
    status: "ready",
    group: "play",
  },
  { id: "truth_pick", title: "抽取真心话", hint: "", risk: "L1", status: "ready", group: "play" },
  { id: "play_banter", title: "陪玩时实时反应", hint: "边玩边吐槽、给提示（要在对话里聊）", risk: "L1", status: "needs_ai", group: "play" },
  { id: "score", title: "记录战绩", hint: "", risk: "L2", status: "ready", group: "play" },

  // ---------------- 学习 ----------------
  { id: "pick_reading", title: "打开阅读材料", hint: "打开学习页里的内置文章。", risk: "L1", status: "ready", group: "learn" },
  { id: "read_aloud", title: "朗读学习内容", hint: "", risk: "L1", status: "ready", group: "learn" },
  { id: "quiz", title: "出题 / 批改", hint: "考你、给你判分（要 AI 出题）", risk: "L2", status: "needs_ai", group: "learn" },
  { id: "wordbook", title: "移除生词", hint: "只移除自定义生词。", risk: "L2", status: "ready", group: "learn" },

  // ---------------- 外部工具 ----------------
  { id: "http_tools", title: "调用 HTTP 工具", hint: "", risk: "L2", status: "partial", group: "tools" },
  { id: "mcp_tools", title: "调用 MCP 工具", hint: "", risk: "L2", status: "partial", group: "tools" },
  /**
   * ⚠️ 2026-10：`todo` → `ready`。手机上真的能用了 —— `web.search` / `web.fetch`
   * 走 Capacitor 自带的**原生 HTTP**（绕开 WebView 跨域），所以这条不再是"占位"。
   * 两个联网动作**共用这一项**（理由写在 `action-meta.ts`）。
   */
  { id: "web_search", title: "搜索与读取网页", hint: "", risk: "L2", status: "ready", group: "tools" },
  { id: "own_api", title: "调用你自己的 API / 代理", hint: "你的自建服务", risk: "L2", status: "todo", group: "tools" },
  { id: "scheduled_job", title: "管理定时任务", hint: "可新建、编辑和删除自动执行的任务。", risk: "L2", status: "partial", group: "tools" },

  // ---------------- 破坏性与高危 ----------------
  { id: "delete_chat", title: "删除对话", hint: "删掉一个对话及其思考链", risk: "L3", status: "ready", group: "danger" },
  { id: "delete_doc", title: "删除文档", hint: "删掉一条笔记", risk: "L3", status: "ready", group: "danger" },
  { id: "delete_diary", title: "删除日记", hint: "", risk: "L3", status: "ready", group: "danger" },
  { id: "clear_music", title: "清空音乐库", hint: "移除全部本地音乐", risk: "L3", status: "ready", group: "danger" },
  { id: "reset_all", title: "重置设置 / 清空数据", hint: "把一切恢复原样", risk: "L3", status: "ready", group: "danger" },
  { id: "send_as_me", title: "以你的名义对外发消息", hint: "要先有对外通道（邮件 / 接口）", risk: "L3", status: "needs_ai", group: "danger" },
  { id: "edit_upstream", title: "修改上游与密钥", hint: "", risk: "L4", status: "forbidden", group: "danger" },
  { id: "export_data", title: "导出与外传数据", hint: "", risk: "L4", status: "forbidden", group: "danger" },
  { id: "upload_files", title: "上传本机文件", hint: "", risk: "L4", status: "forbidden", group: "danger" },

  // ---------------- 动手（零权限，交系统做） ----------------
  // 这一组全都靠系统 Intent 完成，不需要无障碍也不需要 Shizuku（见 lib/native-device.ts）。
  { id: "request_screenshot", title: "请求截图", hint: "允许他弹出截图请求，你确认后才截图并发到该对话。", risk: "L0", status: "system", group: "device" },
  { id: "read_phone_page", title: "读取当前页面", hint: "读取当前应用的文字与控件，内容会交给聊天模型。", risk: "L2", status: "system", group: "device" },
  { id: "operate_phone", title: "代操作", hint: "允许点击、滚动和填写当前应用的控件。", risk: "L2", status: "system", group: "device" },
  { id: "lock_phone", title: "锁屏", hint: "", risk: "L2", status: "system", group: "device" },
  { id: "app_control", title: "应用管控", hint: "允许他锁定及解除白名单外的应用，或把你带回 Yisle。", risk: "L2", status: "system", group: "device" },
  { id: "app_list", title: "读取已装应用", hint: "", risk: "L0", status: "ready", group: "sense" },
  { id: "app_open", title: "打开应用", hint: "", risk: "L1", status: "ready", group: "device" },
  { id: "share_out", title: "打开分享面板", hint: "由你选择接收方并确认发送。", risk: "L1", status: "ready", group: "device" },
  { id: "map_nav", title: "打开地图", hint: "", risk: "L1", status: "ready", group: "device" },
  { id: "clipboard", title: "读写剪贴板", hint: "", risk: "L2", status: "ready", group: "device" },
  { id: "calendar_write", title: "新建系统日程", hint: "打开系统日历，由你确认保存。", risk: "L2", status: "ready", group: "device" },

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
    out[p.id] = p.risk === "L0" ? "allow" : p.risk === "L4" || p.id === "app_control" ? "deny" : "ask";
  }
  return out;
}

/** 给模型的有效权限快照；破坏性操作仍需确认，L4 永久拒绝。 */
export function permissionSnapshot(modes: Record<string, PermissionMode> = {}): string {
  const defaults = defaultPermissions();
  const groups: Record<PermissionMode, string[]> = { allow: [], ask: [], deny: [] };
  for (const permission of VISIBLE_PERMISSIONS) {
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

const INACTIVE_PERMISSIONS = new Set([
  "appearance", "open_panel", "switch_model", "toggle_feature", "rename_chat", "chat",
  "archive_chat", "ambience", "delete_chat", "delete_doc", "clear_music", "reset_all",
]);

export const VISIBLE_PERMISSIONS = PERMISSIONS.filter(
  (permission) => !INACTIVE_PERMISSIONS.has(permission.id) &&
    permission.group !== "system" && permission.status !== "todo" && permission.status !== "needs_ai",
);

export function permissionsOf(group: GroupId): PermissionDef[] {
  return VISIBLE_PERMISSIONS.filter((permission) => permission.group === group);
}

/** 统计各档数量，给入口行显示摘要用。 */
export function permissionSummary(
  modes: Record<string, PermissionMode> | undefined,
): { allow: number; ask: number; deny: number; total: number } {
  let allow = 0;
  let ask = 0;
  let deny = 0;
  for (const p of VISIBLE_PERMISSIONS) {
    if (p.status === "forbidden") continue;
    const stored = modes?.[p.id] ?? (p.risk === "L0" ? "allow" : "ask");
    const m = p.risk === "L3" && stored === "allow" ? "ask" : stored;
    if (m === "allow") allow += 1;
    else if (m === "deny") deny += 1;
    else ask += 1;
  }
  return { allow, ask, deny, total: allow + ask + deny };
}

