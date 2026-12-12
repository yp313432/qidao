import { cn } from "@/lib/utils";

export function ReplyTyping({ plain }: { plain?: boolean }) {
  return (
    <div className={cn("k-bubble k-bubble--ghost k-reply-typing", plain && "k-bubble--plain")} role="status">
      <span className="sr-only">正在回复</span>
      <span className="k-typing" aria-hidden="true"><i /><i /><i /></span>
    </div>
  );
}
