import { memo, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { markdownQuoteBlocks } from "@/lib/markdown-quotes";
import { messageLinks } from "@/lib/message-links";
import { openPluginWeb } from "@/lib/plugin-open";
import { pushToast } from "@/lib/toast";
import { WebSourcesContext, type WebSourcesContextValue } from "@/components/chat/web-sources-context";
import { sourceForUrl } from "@/lib/web-sources";
import { fileBlocks } from "@/lib/file-blocks";
import { GeneratedDocument, HtmlPreviewButton } from "./file-preview";

function linkedText(text: string, key: string, context: WebSourcesContextValue | null): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const link of messageLinks(text)) {
    if (link.start > last) nodes.push(text.slice(last, link.start));
    const source = sourceForUrl(context?.sources, link.url);
    if (source && /^(?:来源|出处|参考|source|\[?\d+\]?)$/i.test(link.label.trim())) {
      nodes.push(<button key={`${key}-source-${link.start}`} type="button" className="k-source-citation"
        aria-label={`查看来源 ${source.index}：${source.title}`} title={source.title}
        onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); context?.onSelect(source.url); }}>[{source.index}]</button>);
      last = link.end; continue;
    }
    nodes.push(<a key={`${key}-link-${link.start}`} href={link.url} target="_blank" rel="noopener noreferrer"
      className="k-message-link"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault(); e.stopPropagation();
        void openPluginWeb(link.url).catch(() => pushToast("打开链接失败，请长按链接复制网址后重试。"));
      }}>{link.label}</a>);
    last = link.end;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function inline(text: string, key: string, context: WebSourcesContextValue | null) {
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(...linkedText(text.slice(last, m.index), `${key}-t${i}`, context));
    const token = m[0];
    if (token.startsWith("**")) {
      parts.push(
        <strong key={`${key}-b${i}`} className="font-medium">
          {linkedText(token.slice(2, -2), `${key}-b${i}`, context)}
        </strong>,
      );
    } else {
      parts.push(
        <code key={`${key}-c${i}`} className="rounded-xl bg-chip-flat px-1 py-0.5 font-mono text-[0.85em]">
          {token.slice(1, -1)}
        </code>,
      );
    }
    last = m.index + token.length;
    i += 1;
  }
  if (last < text.length) parts.push(...linkedText(text.slice(last), `${key}-tail`, context));
  return parts;
}

/**
 * ⚠️ **必须 memo**（2026-10，用户真机"卡死闪退"的第二号元凶）。
 *
 * 聊天页的消息列表是**整个列表一起重渲染**的，而流式回复时会不停刷新
 * （改完节流后每秒 4 次）—— 列表里有几十条他的回复，每条都挂一个 `<Markdown>`。
 * 不 memo 的话，**每刷新一次就把所有回复重新解析一遍**（正则 + 切块 + 建元素），
 * 60 条消息 × 4 次/秒 = 每秒几百次解析 —— 主线程就是这么被占满的。
 *
 * `memo` 之后只有**内容真的变了的那一条**（正在流式输出的那条）才会重新解析。
 */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  const files = fileBlocks(text).filter((file) => file.closed && file.content.length);
  if (!files.length) return <PlainMarkdown text={text} className={className} />;
  let offset = 0;
  return (
    <div className={cn("min-w-0 space-y-2.5 [overflow-wrap:anywhere]", className)}>
      {files.map((file) => {
        const previous = text.slice(offset, file.index).trim();
        offset = file.index + file.raw.length;
        return (
          <div key={file.index} className="min-w-0 space-y-2.5">
            {previous && <PlainMarkdown text={previous} />}
            {file.format === "document"
              ? <GeneratedDocument title={file.title || "Yisle 文档"} body={file.content} />
              : <HtmlPreviewButton source={file.content} title={file.title || undefined} />}
          </div>
        );
      })}
      {text.slice(offset).trim() && <PlainMarkdown text={text.slice(offset).trim()} />}
    </div>
  );
});

function paragraphs(text: string, key: string, context: WebSourcesContextValue | null) {
  return text.trim().split(/\r?\n(?:[ \t]*\r?\n)+/).filter(Boolean).map((para, j) => {
    const id = `${key}-${j}`;
    const lines = para.split(/\r?\n/);
    if (lines.every((line) => /^\s*([-*]|\d+\.)\s+/.test(line))) {
      return <ul key={id} className="space-y-1 pl-5">
        {lines.map((line, k) => <li key={k} className="list-disc">
          {inline(line.replace(/^\s*([-*]|\d+\.)\s+/, ""), `${id}-${k}`, context)}
        </li>)}
      </ul>;
    }
    return <p key={id}>{lines.map((line, k) => (
      <span key={k}>{k > 0 && <br />}{inline(line, `${id}-${k}`, context)}</span>
    ))}</p>;
  });
}

const PlainMarkdown = memo(function PlainMarkdown({ text, className }: { text: string; className?: string }) {
  const sourcesContext = useContext(WebSourcesContext);
  const blocks = text.split(/```/);
  return (
    // 用 1em / 相对行高，跟着聊天页的字号设置走 ——
    // 早先这里写死 15px，所以只有用户那条气泡会变、AI 的回复不变（实测踩到）
    <div
      className={cn(
        // `[overflow-wrap:anywhere]`：长 URL / 超长英文单词 / base64 串也得在气泡里断行，
        // 否则会整段顶出屏幕（用户 m04097："动手这个字体超出屏幕外了，看看还有哪里会出现这种情况"）
        "space-y-3 text-[1em] leading-[1.75] [overflow-wrap:anywhere] text-fg",
        className,
      )}
    >
      {blocks.map((block, i) => {
        if (i % 2 === 1) {
          const nl = block.indexOf("\n");
          const code = nl >= 0 ? block.slice(nl + 1) : block;
          return (
            <pre
              key={i}
              className="overflow-x-auto rounded-2xl bg-chip px-3 py-2.5 font-mono text-[13px] leading-5 text-fg"
            >
              <code>{code.replace(/\n$/, "")}</code>
            </pre>
          );
        }
        return markdownQuoteBlocks(block).map(({ quoted, text }, j) => {
          const key = `${i}-${j}`;
          const body = paragraphs(text, key, sourcesContext);
          return quoted ? <blockquote className="k-md-quote" key={key}>{body}</blockquote> : body;
        });
      })}
    </div>
  );
});

