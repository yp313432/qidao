import { SummaryList } from "@/components/tools/summary-list";
import { lazy, Suspense } from "react";
import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { PluginFrame } from "@/components/play/plugin-frame";
import { HtmlPageViewer } from "@/components/shared/file-preview";
import { PageHeader } from "@/components/shared/page-header";
import { useEffect } from "react";
import { pluginBySlug } from "@/lib/plugins";
import { useApp } from "@/lib/store";
import { openPluginWeb } from "@/lib/plugin-open";
import { pushToast } from "@/lib/toast";
import { KButton } from "@/components/ui-kit";

const HealthView = lazy(() => import("@/components/play/plugins/health-view").then((module) => ({ default: module.HealthView })));

/**
 * **用户自己加的插件**（iframe 型）—— `/play/plugins/c_<id>`。
 *
 * 跟时感走同一个壳（`PluginFrame`）：整页铺满、自带返回钮、
 * 嵌不进去时明说原因并给一个"用浏览器打开"的按钮。
 *
 * slug 是 `c_<id>`（`c_` 前缀避免跟内置的 `shigan` / `memory` 撞名）。
 */
export const Route = createFileRoute("/_app/play/plugins/$slug")({
  component: CustomPluginView,
});

function CustomPluginView() {
  const { slug } = Route.useParams();
  const navigate = useNavigate();
  const hydrated = useApp((s) => s.hydrated);
  const customs = useApp((s) => s.settings.customPlugins);
  const plugin = pluginBySlug(customs, slug);

  /** 这个 slug 不在目录里（比如插件被删了、或者旧书签）→ 回插件列表 */
  useEffect(() => {
    if (hydrated && !plugin) void navigate({ to: "/play/plugins", replace: true });
  }, [hydrated, plugin, navigate]);

  if (!plugin) return null;
  if (slug === "summaries") return <SummaryList />;
  if (slug === "health") return <Suspense fallback={<p className="k-note">正在打开身体数据…</p>}><HealthView /></Suspense>;
  if (plugin.enabled === false) return <p className="k-note">这个插件已关闭，请回插件列表启用。</p>;
  if (plugin.kind === "html" && plugin.htmlSource) return <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
    <PageHeader title={plugin.name} to="/play/plugins" />
    <HtmlPageViewer key={plugin.id} source={plugin.htmlSource} title={plugin.name} allowSaveToApp={false} />
  </div>;
  if (!plugin.url) throw notFound();
  if (plugin.openMode === "browser") return <div className="k-page k-list">
    <h1>{plugin.name}</h1><p>这个网页将独立打开，看完可直接返回 Yisle。</p>
    <KButton onClick={() => void openPluginWeb(plugin.url!).catch((error: unknown) => pushToast((error as Error).message))}>打开网页</KButton>
    <KButton onClick={() => void navigate({ to: "/play/plugins" })}>返回插件列表</KButton>
  </div>;

  return <PluginFrame url={plugin.url} title={plugin.name} local={false} />;
}
