import { MessageStylePicker } from "@/components/chat/message-style-picker";
import { useApp } from "@/lib/store";
import { Sub } from "./me-widgets";

export function ChatMessageSettings() {
  const settings = useApp((state) => state.settings);
  const patch = useApp((state) => state.patchSettings);
  return (
    <Sub title="日常消息样式">
      <MessageStylePicker className="py-2" label="AI 气泡样式" value={settings.aiMessageStyle}
        onChange={(aiMessageStyle) => patch({ aiMessageStyle })} />
      <MessageStylePicker className="border-t border-line py-2" label="我的气泡样式" value={settings.userMessageStyle}
        onChange={(userMessageStyle) => patch({ userMessageStyle })} />
    </Sub>
  );
}
