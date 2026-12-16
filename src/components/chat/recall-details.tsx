import { useState } from "react";
import { useApp } from "@/lib/store";
import { isLive } from "@/lib/memory";
import { checkOrigin } from "@/lib/memory-turn";
import { blockToRecallable, summaryBlockRefs, verifiedSummaryQuote } from "@/lib/summary-blocks";
import { shortHash } from "@/lib/tokens";
import type { ChatMessage } from "@/lib/types";

type Trace = NonNullable<ChatMessage["recallTrace"]>;

// Resolve on expansion only. Do not persist a second copy of private text in chat.
function Sources({ trace }: { trace: Trace }) {
  const memories = useApp((s) => s.memories);
  const chats = useApp((s) => s.conversations);
  const daily = chats.filter((c) => !c.storyId && !c.incognito);
  const refs = trace.some((t) => t.id.startsWith("block:")) ? summaryBlockRefs(daily) : [];
  return (
    <ol className="space-y-2 py-2">
      {trace.map((t) => {
        const block = refs.find((r) => r.id === t.id);
        const memory = memories.find((m) => m.id === t.id && isLive(m));
        const text = block
          ? (!block.source ||
              verifiedSummaryQuote(
                block,
                daily.find((c) => c.id === block.conversationId),
              )) &&
            blockToRecallable(block).content
          : memory && checkOrigin(daily, memory.origin) && memory.content;
        const valid = text && shortHash(text.trim()) === t.hash;
        return (
          <li key={t.id}>
            <div className="opacity-70">
              {t.id.startsWith("block:") ? "摘要" : "记忆"} · {t.route} · 约 {t.tokens} token
            </div>
            <div className="break-words">
              {valid && text ? text.trim().slice(0, t.length) : "原记录已变化或不可用"}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function RecallDetails({ trace, hits }: { trace: Trace; hits?: number }) {
  const [open, setOpen] = useState(false);
  if (hits === 0 && !trace.length)
    return <p className="chat-meta mt-1 px-1 text-xs">记忆线索 · 未命中</p>;
  return (
    <details
      className="chat-meta mt-1 px-1 text-xs"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer">
        记忆线索 · {hits != null && `命中 ${hits} 条 · `}选中 {trace.length} 条
      </summary>
      {open && (
        <>
          <p className="mt-2">
            记忆 {trace.filter((t) => !t.id.startsWith("block:")).length} 条 · 摘要{" "}
            {trace.filter((t) => t.id.startsWith("block:")).length} 条 · 约{" "}
            {trace.reduce((sum, t) => sum + t.tokens, 0)} token
          </p>
          {hits != null && hits > trace.length && (
            <p>部分候选因去重、有效性检查或长度限制未选中。</p>
          )}
          <Sources trace={trace} />
          <p className="opacity-70">
            选中的片段可能因上下文限制被裁剪。条数不代表模型实际引用次数。
          </p>
        </>
      )}
    </details>
  );
}
