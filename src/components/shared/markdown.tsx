import { Children, cloneElement, isValidElement, memo, useContext, useId, type ComponentProps, type ReactNode } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "@/lib/utils";
import { messageLinks, messageWebUrl } from "@/lib/message-links";
import { hasMarkdownSyntax, normalizeMarkdownMath } from "@/lib/markdown-syntax";
import { openPluginWeb } from "@/lib/plugin-open";
import { pushToast } from "@/lib/toast";
import { WebSourcesContext } from "@/components/chat/web-sources-context";
import { sourceForUrl } from "@/lib/web-sources";
import { fileBlocks } from "@/lib/file-blocks";
import { GeneratedDocument, HtmlPreviewButton } from "./file-preview";
import { MarkdownCode, MarkdownDiagram, MarkdownMath } from "./markdown-media";

function MarkdownLink({ children, href, title, ...props }: ComponentProps<"a"> & ExtraProps) {
  const sourceContext = useContext(WebSourcesContext);
  if (href?.startsWith("#") && (props.node?.properties.dataFootnoteRef !== undefined || props.node?.properties.dataFootnoteBackref !== undefined)) {
    return <a href={href} title={title} id={props.id} aria-label={props["aria-label"]} aria-describedby={props["aria-describedby"]}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ block: "center" });
      }}>{children}</a>;
  }
  if (href && /^mailto:[^\s?&#]+@[^\s?&#]+$/i.test(href)) {
    return <a href={href} className="k-message-link"
      onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>{children}</a>;
  }
  // Keep CJK punctuation outside bare URLs while preserving explicit Markdown link labels.
  const label = typeof children === "string" ? children : "";
  const bare = /^https?:\/\//i.test(label) ? messageLinks(label)[0] : undefined;
  const isBare = bare && bare.start === 0 && messageWebUrl(label) === messageWebUrl(href || "");
  const url = isBare ? bare.url : messageWebUrl(href || "");
  if (!url) return <>{children}</>;
  const source = sourceForUrl(sourceContext?.sources, url);
  if (source && /^(?:来源|出处|参考|source|\[?\d+\]?)$/i.test(label.trim())) {
    return <button type="button" className="k-source-citation"
      aria-label={`查看来源 ${source.index}：${source.title}`} title={source.title}
      onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); sourceContext?.onSelect(source.url); }}>[{source.index}]</button>;
  }
  return <>
    <a href={url} target="_blank" rel="noopener noreferrer" className="k-message-link" title={title}
      onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault(); event.stopPropagation();
        void openPluginWeb(url).catch(() => pushToast("打开链接失败，请长按链接复制网址后重试。"));
      }}>{isBare ? bare.label : children}</a>{isBare && label.slice(bare.end)}
  </>;
}

const callouts: Record<string, string> = { NOTE: "说明", TIP: "提示", IMPORTANT: "重要", WARNING: "注意", CAUTION: "警告" };

function MarkdownQuote({ children }: { children?: ReactNode }) {
  const blocks = Children.toArray(children);
  const first = blocks.findIndex((part) => isValidElement(part) && part.type === "p");
  const intro = blocks[first];
  if (isValidElement<{ children?: ReactNode }>(intro)) {
    const items = Children.toArray(intro.props.children);
    const lineEnd = items.findIndex((item) => isValidElement(item) && item.type === "br");
    const marker = typeof items[0] === "string" && items[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i);
    if (marker) {
      const kind = marker[1].toUpperCase();
      const title = [marker[2], ...items.slice(1, lineEnd === -1 ? items.length : lineEnd)];
      const rest = lineEnd === -1 ? [] : items.slice(lineEnd + 1);
      return <aside className="k-md-quote k-md-callout" data-callout={kind.toLowerCase()}>
        <div className="k-md-callout-title">{title.some(Boolean) ? title : callouts[kind]}</div>
        {rest.length > 0 && cloneElement(intro, {}, rest)}
        {blocks.slice(first + 1)}
      </aside>;
    }
  }
  return <blockquote className="k-md-quote">{children}</blockquote>;
}

function markdownCodeProps(children: ReactNode) {
  if (!isValidElement<{ children?: ReactNode; className?: string }>(children)) return;
  const { children: raw, className } = children.props;
  if (typeof raw !== "string") return;
  return { source: raw.replace(/\n$/, ""), language: /\blanguage-([^\s]+)/.exec(className || "")?.[1].toLowerCase() || "" };
}

const components: Components = {
  a: MarkdownLink,
  blockquote: MarkdownQuote,
  code({ children, className }) {
    if (className?.includes("math-inline") && typeof children === "string") return <MarkdownMath source={children} />;
    return <code>{children}</code>;
  },
  pre({ children }) {
    const code = markdownCodeProps(children);
    if (!code) return <pre>{children}</pre>;
    if (code.language === "math" || code.language === "latex" || code.language === "tex") return <MarkdownMath source={code.source} block />;
    if (code.language === "mermaid") return <MarkdownDiagram source={code.source} />;
    return <MarkdownCode {...code} />;
  },
  table({ children }) {
    return <div className="k-md-table" tabIndex={0} role="region" aria-label="表格"><table>{children}</table></div>;
  },
  img({ src, alt, title }) {
    const url = typeof src === "string" && messageWebUrl(src);
    return url ? <img className="k-md-image" src={url} alt={alt || "图片"} title={title}
      loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : <>{alt}</>;
  },
};

const plugins = [remarkGfm, remarkMath, remarkBreaks];
const PlainMarkdown = memo(function PlainMarkdown({ text, className, scope }: { text: string; className?: string; scope: string }) {
  return <div className={cn("k-markdown min-w-0 text-[1em] leading-[1.75] [overflow-wrap:anywhere] text-fg", className)}>
    {hasMarkdownSyntax(text) ? <ReactMarkdown remarkPlugins={plugins} components={components}
      remarkRehypeOptions={{ clobberPrefix: `yisle-${scope}-`, footnoteLabel: "脚注", footnoteBackLabel: () => "返回正文" }}>
      {normalizeMarkdownMath(text)}
    </ReactMarkdown> : <p className="whitespace-pre-wrap">{text}</p>}
  </div>;
});

// Reparse only changed messages as the chat streams.
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  const id = useId();
  const files = fileBlocks(text).filter((file) => file.closed && file.content.length);
  if (!files.length) return <PlainMarkdown text={text} className={className} scope={id} />;
  let offset = 0;
  return (
    <div className={cn("min-w-0 space-y-2.5 [overflow-wrap:anywhere]", className)}>
      {files.map((file) => {
        const previous = text.slice(offset, file.index).trim();
        offset = file.index + file.raw.length;
        return (
          <div key={file.index} className="min-w-0 space-y-2.5">
            {previous && <PlainMarkdown text={previous} scope={id + file.index} />}
            {file.format === "document"
              ? <GeneratedDocument title={file.title || "Yisle 文档"} body={file.content} />
              : <HtmlPreviewButton source={file.content} title={file.title || undefined} />}
          </div>
        );
      })}
      {text.slice(offset).trim() && <PlainMarkdown text={text.slice(offset).trim()} scope={id + offset} />}
    </div>
  );
});
