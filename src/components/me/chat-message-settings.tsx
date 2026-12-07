import { Link } from "@tanstack/react-router";
import { BookOpen, FileText, Layers } from "lucide-react";
import { MessageStylePicker } from "@/components/chat/message-style-picker";
import { useApp } from "@/lib/store";
import { Sub } from "./me-widgets";

export function ChatMessageSettings() {
  const settings = useApp((state) => state.settings);
  const patch = useApp((state) => state.patchSettings);
  const linkClass = "flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs";
  return <>
    <Sub title="日常消息样式">
      <MessageStylePicker className="py-2" label="AI 气泡样式" value={settings.aiMessageStyle}
        onChange={(aiMessageStyle) => patch({ aiMessageStyle })} />
      <MessageStylePicker className="border-t border-line py-2" label="我的气泡样式" value={settings.userMessageStyle}
        onChange={(userMessageStyle) => patch({ userMessageStyle })} />
    </Sub>
    <Sub title="日常资料">
      <div className="flex divide-x divide-line text-fg">
        <Link className={linkClass} to="/worldbook"><BookOpen size={19} strokeWidth={1.6} />世界书</Link>
        <Link className={linkClass} to="/memories"><Layers size={19} strokeWidth={1.6} />记忆库</Link>
        <Link className={linkClass} to="/play/plugins/$slug" params={{ slug: "summaries" }}><FileText size={19} strokeWidth={1.6} />摘要库</Link>
      </div>
    </Sub>
  </>;
}
