import { KButton } from "@/components/ui-kit";
import { useEffect, useId, useRef, useState } from "react";
import { clipboardWrite } from "@/lib/native-device";
import { pushToast } from "@/lib/toast";

let highlight: Promise<typeof import("highlight.js/lib/common")> | undefined;
export function MarkdownCode({ source, language }: { source: string; language: string }) {
  const [markup, setMarkup] = useState<{ source: string; language: string; html: string }>();
  useEffect(() => {
    if (!language || source.length > 30_000) return;
    let active = true;
    highlight ??= import("highlight.js/lib/common");
    void highlight.then(({ default: engine }) => {
      if (active && engine.getLanguage(language)) {
        setMarkup({ source, language, html: engine.highlight(source, { language, ignoreIllegals: true }).value });
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [language, source]);
  const styled = markup?.source === source && markup.language === language ? markup.html : undefined;
  return <div className="k-md-code">
    <div className="k-md-code-bar">
      <span>{language || "代码"}</span>
      <KButton type="button" onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); void clipboardWrite(source).then((ok) => pushToast(ok ? "已复制代码" : "无法复制代码")); }}>
        复制
      </KButton>
    </div>
    <pre tabIndex={0}>{styled
      ? <code dangerouslySetInnerHTML={{ __html: styled }} />
      : <code>{source}</code>}</pre>
  </div>;
}

let math: Promise<typeof import("katex")> | undefined;
export function MarkdownMath({ source, block = false }: { source: string; block?: boolean }) {
  const [rendered, setRendered] = useState<{ source: string; block: boolean; html: string }>();
  useEffect(() => {
    if (source.length > 12_000) return;
    let active = true;
    math ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([engine]) => engine);
    void math.then(({ default: engine }) => {
      if (!active) return;
      const html = engine.renderToString(source, {
        displayMode: block, throwOnError: true, trust: false, maxSize: 20, maxExpand: 800,
      });
      setRendered({ source, block, html });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [block, source]);
  const markup = rendered?.source === source && rendered.block === block ? rendered.html : undefined;
  const Tag = block ? "div" : "span";
  return <Tag className={block ? "k-md-math" : undefined}>
    {markup ? <span dangerouslySetInnerHTML={{ __html: markup }} /> : <code>{source}</code>}
  </Tag>;
}

let diagram: Promise<typeof import("mermaid")["default"]> | undefined;
const diagramCache = new Map<string, string>();

export function MarkdownDiagram({ source }: { source: string }) {
  const box = useRef<HTMLElement>(null);
  const id = useId().replace(/[^\w-]/g, "");
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState<{ source: string; url: string }>();
  const [failed, setFailed] = useState("");
  useEffect(() => {
    if (!box.current || !("IntersectionObserver" in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      setVisible(true);
    }, { rootMargin: "240px" });
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || source.length > 10_000) return;
    let active = true;
    let url = "";
    const publish = (svg: string) => {
      if (!active) return;
      // SVG served as an image has no active scripts, links or external subresources.
      url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      setRendered({ source, url });
    };
    const saved = diagramCache.get(source);
    if (saved) publish(saved);
    else {
      diagram ??= import("mermaid").then(({ default: engine }) => {
        engine.initialize({
          startOnLoad: false, securityLevel: "strict", theme: "neutral",
          htmlLabels: false, suppressErrorRendering: true, maxTextSize: 10_000, maxEdges: 160,
        });
        return engine;
      });
      void diagram.then(async (engine) => {
        if (!active) return;
        // Keep app rendering limits and security settings in effect for model output.
        if (/^\s*---\s*\n|%%\{/m.test(source)) { setFailed(source); return; }
        const { svg } = await engine.render(`yisle-diagram-${id}`, source);
        if (diagramCache.size >= 16) diagramCache.delete(diagramCache.keys().next().value!);
        diagramCache.set(source, svg);
        publish(svg);
      }).catch(() => { if (active) setFailed(source); });
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, source, visible]);
  return <figure className="k-md-diagram" ref={box}>
    {rendered?.source === source ? <img src={rendered.url} alt="Mermaid 图表" draggable={false} />
      : failed === source || source.length > 10_000 ? <MarkdownCode source={source} language="mermaid" />
      : <figcaption>正在绘制图表…</figcaption>}
  </figure>;
}
