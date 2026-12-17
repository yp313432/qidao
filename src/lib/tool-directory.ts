import type { AppAction } from "./types.ts";

export const RETIRED_CHAT_TOOLS = new Set<string>([
  "media.playEmbed", "media.clear", "ambience.play", "appearance.theme", "appearance.font", "appearance.textColor",
  "ui.panel", "ui.model", "ui.style", "ui.toggle", "chat.rename", "chat.pin", "chat.delete", "chat.new",
  "docs.write", "docs.archive", "docs.delete", "diary.deleteLast", "data.reset", "settings.setUpstream",
]);
export const DAILY_TOOL_CATEGORIES = [
  "音乐", "语音和通话", "聊天", "日记、来信与动态", "待办与提醒", "纪念日", "花园与玩乐", "学习",
  "系统感知", "系统操作", "应用内", "记忆", "文档", "联网", "自我设置", "情绪上报", "外部工具",
] as const;
export const DAILY_TOOL_CLASSES = DAILY_TOOL_CATEGORIES.join("、");
export const DAILY_COMMON_KINDS = [
  "sticker.send", "sticker.groups", "media.speak", "voice.sendMessage", "call.start", "navigate",
  "media.play", "media.pause", "media.prev", "media.next", "media.playTrack", "media.volume",
  "todo.add", "todo.done", "reminder.add", "cron.add", "schedule.read", "memory.add",
  "diary.add", "letter.write", "moment.post", "date.read", "web.search", "web.fetch",
] as const;

export function chatToolCategory(kind: AppAction["kind"] | string) {
  const namespace = kind.split(".")[0];
  if (kind === "media.speak" || namespace === "voice" || namespace === "call") return "语音和通话";
  if (namespace === "media") return "音乐";
  if (namespace === "sticker" || namespace === "chat") return "聊天";
  if (["diary", "letter", "moment"].includes(namespace)) return "日记、来信与动态";
  if (["todo", "reminder", "cron", "schedule"].includes(namespace)) return "待办与提醒";
  if (namespace === "date") return "纪念日";
  if (namespace === "garden" || namespace === "play") return "花园与玩乐";
  if (namespace === "learn") return "学习";
  if (namespace === "sense" || kind === "device.listApps" || kind === "device.clipboardRead") return "系统感知";
  if (namespace === "device") return "系统操作";
  if (namespace === "ui" || kind === "navigate") return "应用内";
  if (namespace === "memory" || kind === "view.list") return "记忆";
  if (namespace === "docs") return "文档";
  if (namespace === "web") return "联网";
  if (namespace === "persona") return "自我设置";
  if (namespace === "emotion") return "情绪上报";
  return "外部工具";
}
