import { DocumentExportButtons } from "@/components/shared/file-preview";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { HttpTools } from "@/components/tools/http-tools";
import { McpServers } from "@/components/tools/mcp-servers";
import { SkillManager } from "@/components/tools/skill-manager";
import { ToolCard } from "@/components/tools/tool-card";
import { ToolLights } from "@/components/tools/tool-lights";
import { TOOL_TABS, type ToolTab } from "@/lib/tool-sections";
import { PageHeader } from "@/components/shared/page-header";
import { KButton, KChip, KEmpty } from "@/components/ui-kit";
import { isSolid } from "@/lib/material";
import { useDismissable } from "@/lib/dismiss-stack";
import { useApp } from "@/lib/store";
import { recallUiState, rememberUiState, useScrollMemory } from "@/lib/ux";
import { cn, formatDay } from "@/lib/utils";

/** 进编辑器（独立页面）之前，把"我现在在哪个标签"记一下，回来接着显示。 */
const TAB_MEMORY = "tools-tab";

export function ToolsView({ section }: { section?: ToolTab }) {
  const navigate = useNavigate();
  // 先渲染和服务端一致的默认标签，再恢复液态模式的上次选择。
  const [tab, setTab] = useState<ToolTab>("http");

  useEffect(() => {
    const saved = recallUiState(TAB_MEMORY);
    const found = TOOL_TABS.find((t) => t.id === saved)?.id;
    if (found) setTab(found);
  }, []);

  const solid = useApp((s) => isSolid(s.settings));

  function pick(next: ToolTab) {
    setTab(next);
    rememberUiState(TAB_MEMORY, next);
  }

  const current = solid ? section : tab;
  useDismissable(solid && Boolean(section), () => {
    void navigate({ to: "/tools", search: {}, replace: true });
  });

  if (solid && !section) {
    return <ToolLights onOpen={(next) => {
      void navigate({ to: "/tools", search: { section: next } });
    }} />;
  }

  const title = solid ? TOOL_TABS.find((tool) => tool.id === current)?.label ?? "工具" : "工具";
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", solid && "solid-tool-detail solid-paper-controls")}>
      <PageHeader title={title} to={solid ? "/tools" : undefined} />
      <div className="k-page min-h-0 flex flex-1 flex-col">
        {!solid && (
          <div className="k-tabs" role="group" aria-label="工具分类">
            {TOOL_TABS.map((tool) => (
              <button
                key={tool.id}
                type="button"
                onClick={() => pick(tool.id)}
                aria-pressed={tab === tool.id}
                className="k-tab k-tab--raised"
              >
                {tool.label}
              </button>
            ))}
          </div>
        )}
        {current && <ToolContent key={solid ? current : "tools"} tab={current} />}
      </div>
    </div>
  );
}

function ToolContent({ tab }: { tab: ToolTab }) {
  const scrollRef = useScrollMemory("tools");
  const docs = useApp((s) => s.docs);
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  return (
    <div ref={scrollRef} className="k-scroll k-nav-space mt-3 min-h-0 flex-1">
      {tab === "http" && <HttpTools />}

      {tab === "mcp" && <McpServers />}
      {tab === "skills" && <SkillManager />}

      {tab === "docs" && (
        <div className="k-list">
          <div className="k-sect">
            <p className="k-sect__title">文档 · {docs.length} 篇</p>
            <Link to="/tools/docs" className="k-btn k-btn--icon shrink-0" aria-label="新建文档">
              <Plus aria-hidden="true" />
            </Link>
          </div>
          {docs.length === 0 && (
            <KEmpty title="还没有文档" hint="对话里摘下来的内容也能存成文档。" />
          )}
          <div className="k-list paper-tool-list">
            {docs.map((d, i) => {
              const open = openDoc === d.id;
              return (
                <ToolCard
                  key={d.id}
                  title={d.title}
                  open={open}
                  onToggle={() => setOpenDoc(open ? null : d.id)}
                  meta={
                    <>
                      <KChip>{d.source === "chat" ? "来自对话" : "手写"}</KChip>
                      <span className="k-stat">{formatDay(d.createdAt)}</span>
                      <span className="k-stat">No.{String(i + 1).padStart(2, "0")}</span>
                    </>
                  }
                >
                  <p className="k-long">{d.content}</p>
                  <DocumentExportButtons title={d.title} body={d.content} />
                  <div className="k-acts">
                    <KButton
                      aria-label="删除文档"
                      onClick={() => useApp.getState().deleteDoc(d.id)}
                    >
                      <Trash2 aria-hidden="true" />
                      删除
                    </KButton>
                  </div>
                </ToolCard>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
