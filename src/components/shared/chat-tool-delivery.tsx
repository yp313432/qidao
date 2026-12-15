import { useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { dismissInAppCall, inAppCallSnapshot, subscribeInAppCall } from "@/lib/chat-tool-delivery";
import { resolveAiName } from "@/lib/branding";
import { downloadFile } from "@/lib/download-file";
import { useApp } from "@/lib/store";
import { pushToast } from "@/lib/toast";
import type { Attachment } from "@/lib/types";
import { Avatar } from "./avatar";

export function GeneratedDocumentDownload({ file }: { file: Attachment }) {
  return <button type="button" className="k-bubble flex min-w-0 items-center gap-2" data-role="ai" onClick={async () => {
    if (!file.dataUrl?.startsWith("data:")) return;
    try {
      if (!(await downloadFile(file.name, await (await fetch(file.dataUrl)).blob()))) pushToast("没有保存文档");
    } catch { pushToast("无法保存这个文件"); }
  }}>
    <Download className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span>
  </button>;
}

export function IncomingToolCall() {
  const call = useSyncExternalStore(subscribeInAppCall, inAppCallSnapshot, () => undefined);
  const name = useApp((s) => resolveAiName(s.settings.aiName));
  const navigate = useNavigate();
  if (!call) return null;
  return <div className="fixed inset-0 z-80 grid place-items-center bg-fg/25 px-5">
    <section role="dialog" aria-modal="true" aria-label="应用内来电" className="glass-menu grid w-full max-w-xs justify-items-center gap-4 rounded-3xl px-5 py-6">
      <Avatar role="ai" size={48} />
      <p>{name} 给你打来语音电话</p>
      <div className="flex gap-3">
        <button type="button" className="k-chat-ctl rounded-full px-4 py-2" onClick={dismissInAppCall}>拒接</button>
        <button type="button" className="rounded-full bg-ink px-4 py-2 text-ink-fg" onClick={() => {
          dismissInAppCall();
          const state = useApp.getState();
          if (!state.conversations.some((chat) => chat.id === call.conversationId)) return;
          state.setActive(call.conversationId);
          void navigate({ to: "/voice" });
        }}>接听</button>
      </div>
    </section>
  </div>;
}
