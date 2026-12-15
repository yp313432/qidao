import { useEffect, useSyncExternalStore } from "react";
import { Clock3, X } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { ReplyTyping } from "@/components/chat/reply-typing";
import { manualSendDrafts, type OutgoingMessage, type StagedMessage } from "@/lib/manual-send-drafts";
import type { Attachment } from "@/lib/types";
import { useApp } from "@/lib/store";
import { splitQuote } from "@/lib/quote";
import { cn, uid } from "@/lib/utils";

const emptyDraftKey = "__new_daily__";

export function useManualDraftRows(conversationId?: string) {
  const conversations = useApp((s) => s.conversations);
  const draftKey = conversationId ?? emptyDraftKey;
  const getDrafts = () => manualSendDrafts.list(draftKey);
  const staged = useSyncExternalStore(manualSendDrafts.subscribe, getDrafts, getDrafts);
  useEffect(() => {
    if (manualSendDrafts.getSnapshot().size) {
      manualSendDrafts.prune(new Set([emptyDraftKey, ...useApp.getState().conversations.map((chat) => chat.id)]));
    }
  }, [conversations]);
  return {
    staged,
    removeDraft: (id: string) => manualSendDrafts.remove(draftKey, id),
    stageDraft(text: string, attachments?: Attachment[]) {
      const target = conversationId ?? useApp.getState().newChat();
      manualSendDrafts.stage(target, { id: uid("draft"), text, attachments });
    },
    confirmDrafts: (send: (items: readonly OutgoingMessage[], target?: string) => boolean) =>
      manualSendDrafts.submit(draftKey, (items) => send(items, conversationId)),
  };
}

export function StagedChatMessages({ messages, plain, onRemove }: {
  messages: readonly StagedMessage[]; plain: boolean; onRemove: (id: string) => void;
}) {
  return messages.map(({ id, text, attachments }) => {
    const { quote, body } = splitQuote(text);
    return (
      <li key={id} className="flex min-w-0 items-center justify-end gap-1.5" data-testid="staged-chat-message">
        <Clock3 className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
        <div className={cn("k-bubble min-w-0 whitespace-pre-wrap break-words opacity-80", plain && "k-bubble--plain")} data-role="me">
          <span className="sr-only">待发送：</span>
          {quote && <p className="truncate text-xs text-subtle">{quote}</p>}
          {body && <p>{body}</p>}
          {attachments?.map((attachment) => <p className="truncate text-xs" key={attachment.id}>{attachment.name || "附件"}</p>)}
        </div>
        <button type="button" className="flex size-8 shrink-0 items-center justify-center rounded-full text-subtle"
          aria-label="移除这条待发送消息" onClick={() => onRemove(id)}>
          <X className="size-3.5" />
        </button>
      </li>
    );
  });
}

export function QueuedReplyRow({ name, profile, plain }: {
  name: string; profile?: { name: string; avatar?: string }; plain: boolean;
}) {
  return (
    <li className="flex w-full min-w-0 flex-col items-start gap-1">
      <div className="mb-1 flex items-center gap-2">
        <Avatar role="ai" size={26} profile={profile} />
        <span className="min-w-0 truncate text-[13px] font-medium text-fg">{name}</span>
      </div>
      <ReplyTyping plain={plain} />
    </li>
  );
}
