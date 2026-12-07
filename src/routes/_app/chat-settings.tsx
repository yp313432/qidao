import { createFileRoute } from "@tanstack/react-router";
import { MePage } from "@/components/views/me-sections";

export const Route = createFileRoute("/_app/chat-settings")({
  component: () => (
    <MePage
      tab="chat"
      title="对话设置"
      subtitle="消息样式、日常资料与发送设置"
    />
  ),
});

