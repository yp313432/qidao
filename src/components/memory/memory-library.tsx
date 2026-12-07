import { useMemo, useState } from "react";
import { Archive, Clock, LayoutGrid, Network, Plus, Search, X } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { MemoryCard } from "@/components/memory/memory-card";
import { MemoryDetail } from "@/components/memory/memory-detail";
import { MemoryGraph } from "@/components/memory/memory-graph";
import { MemoryTimeline } from "@/components/memory/memory-timeline";
import { ALL_KINDS, KIND_HINT, KIND_LABEL, isLive, retention, searchMemories } from "@/lib/memory";
import type { SearchOptions } from "@/lib/memory";
import { useApp } from "@/lib/store";
import type { MemoryKind } from "@/lib/types";
import { useActivity } from "@/lib/use-activity";
import { useScrollMemory } from "@/lib/ux";
import { cn } from "@/lib/utils";
import { isSolid, materialOf } from "@/lib/material";
import { activeStory } from "@/lib/story";
import { StoryMemoryLibrary } from "@/components/story/story-memory";

type SortKey = NonNullable<SearchOptions["sort"]>;

function agoShort(ts: number): string {
  const d = Math.floor((Date.now() - ts) / 86_400_000);
  if (d <= 0) return "今天";
  if (d < 30) return `${d} 天前`;
  if (d < 365) return `${Math.floor(d / 30)} 个月前`;
  return `${Math.floor(d / 365)} 年前`;
}

const SORTS: { id: SortKey; label: string }[] = [
  { id: "recent", label: "最近改过" },
  { id: "strong", label: "记得最牢" },
  { id: "confidence", label: "最确定" },
  { id: "created", label: "最近记住" },
];

/**
 * 记忆库。
 *
 * 设计目标：**一眼看出他还记得什么、哪些快忘了、哪些连在一起**。
 * 所以每条都带类型色、清晰度、衰减走向和"连着几条"——
 * 而不是一串平铺的文字。
 */
export function MemoryLibrary() {
  const story = useApp(activeStory);
  return story ? <StoryMemoryLibrary key={story.id} story={story} /> : <DailyMemoryLibrary />;
}

function DailyMemoryLibrary() {
  useActivity("在看记忆库");
  const scrollRef = useScrollMemory("memories");
  const memories = useApp((s) => s.memories);
  const addMemoryItem = useApp((s) => s.addMemoryItem);
  const updateMemory = useApp((s) => s.updateMemory);
  const archiveMemory = useApp((s) => s.archiveMemory);
  const unarchiveMemory = useApp((s) => s.unarchiveMemory);
  const deleteMemory = useApp((s) => s.deleteMemory);
  const confirmMemory = useApp((s) => s.confirmMemory);
  const togglePinMemory = useApp((s) => s.togglePinMemory);
  /* 纸世界 Step3 补：纯色材质下弹层全面纸化（用户 m00405），液态走自己的分支 */
  const solidPaper = useApp((s) => isSolid(s.settings));
  /* 液态弹层使用共享材质。 */
  const liquid = useApp((s) => materialOf(s.settings) === "liquid");

  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<MemoryKind | "all">("all");
  const [sort, setSort] = useState<SortKey>("recent");
  /** 归档单独一栏（不再混在列表里靠开关切） */
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftKind, setDraftKind] = useState<MemoryKind>("profile");
  /** 视图：卡片墙 / 神经元图 / 时间线 */
  const [view, setView] = useState<"cards" | "graph" | "timeline">("cards");
  const [picked, setPicked] = useState<string | null>(null);
  /** 打开详情面板的那条 */
  const [sheetId, setSheetId] = useState<string | null>(null);

  const hits = useMemo(
    () =>
      searchMemories(
        memories,
        query,
        {
          kinds: kind === "all" ? undefined : [kind],
          sort,
          includeArchived: false,
          /*
           * 列表要把「已经不算数」的也显示出来（但召回不用它们）——
           * 数据层的 searchMemories 默认过滤失效事实，那是给 AI 召回用的口径；
           * 界面上必须看得见，否则「改口后旧的留着当证据」这句承诺就落空了。
           */
          includeExpired: true,
        },
        Date.now(),
      ),
    [memories, query, kind, sort],
  );

  /** 「还在用」= 活跃且事实仍成立（改过口的那条不算，但它仍留在列表里当证据） */
  const active = memories.filter((m) => m.status === "active" && isLive(m));
  const archived = memories.filter((m) => m.status === "archived");
  const avg =
    active.length > 0
      ? Math.round((active.reduce((n, m) => n + retention(m), 0) / active.length) * 100)
      : 0;

  /** 捞回来 = 取消归档 + 把清晰度抬回能用的水平（不然下次体检又被收走） */
  function restore(id: string) {
    const m = memories.find((x) => x.id === id);
    if (!m) return;
    updateMemory(id, {
      strength: Math.max(m.strength, 0.62),
      confidence: Math.max(m.confidence, 0.7),
      lastRecalledAt: Date.now(),
      updatedAt: Date.now(),
    });
    unarchiveMemory(id);
  }

  const nameOf = (id: string) => memories.find((m) => m.id === id)?.content ?? "";
  const pickedMemory = picked ? (memories.find((m) => m.id === picked) ?? null) : null;

  function add() {
    const text = draft.trim();
    if (!text) return;
    addMemoryItem(draftKind, text, { source: "手动" });
    setDraft("");
    setAdding(false);
  }

  return (
    <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-above-nav">
      <PageHeader
        title="记忆库"
        right={
          <div className="flex items-center">
            <button
              type="button"
              onClick={() =>
                setView((v) => (v === "cards" ? "graph" : v === "graph" ? "timeline" : "cards"))
              }
              aria-label={
                view === "cards" ? "看神经元图" : view === "graph" ? "看时间线" : "看卡片"
              }
              className="flex size-11 items-center justify-center rounded-full"
            >
              {view === "cards" ? (
                <Network className="size-5" strokeWidth={1.7} />
              ) : view === "graph" ? (
                <Clock className="size-5" strokeWidth={1.7} />
              ) : (
                <LayoutGrid className="size-5" strokeWidth={1.7} />
              )}
            </button>
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              aria-label="加一条"
              className="k-add-action"
            >
              <Plus
                className={cn("size-5 transition-transform", adding && "rotate-45")}
                strokeWidth={1.7}
              />
            </button>
          </div>
        }
      />

      {/* 概况：他到底记得多少、整体还清不清晰 */}
      <section className="px-4">
        <div className="k-card">
          <div className="flex items-baseline gap-2">
            <span className="font-serif text-2xl">{active.length}</span>
            <span className="text-[12px] text-muted">条还在用</span>
            {memories.length > active.length && (
              <span className="text-[12px] text-subtle">
                · 归档 {memories.length - active.length}
              </span>
            )}
            <span className="ml-auto text-[12px] text-muted">平均清晰度 {avg}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-chip">
            <div className="h-full rounded-full bg-accent/70" style={{ width: `${avg}%` }} />
          </div>
          <p className="mt-2 text-[11px] leading-4 text-subtle">
            聊天时，他会按当前话题从记忆和旧摘要里挑<span className="text-fg">几条相关的小事</span>；
            写日记、自己活动时才会整段翻看记忆。想彻底关掉，去权限页把「长期记忆」设成禁止。
          </p>
        </div>
      </section>

      {/* 加一条 */}
      {adding && (
        <section className="mt-3 px-4">
          <div className="k-card">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {ALL_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDraftKind(k)}
                  className="k-opt px-2.5 py-1 text-[11px]"
                  data-active={draftKind === k ? "true" : undefined}
                >
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
            <p className="mb-2 text-[11px] text-subtle">{KIND_HINT[draftKind]}</p>
            <div className="flex items-center gap-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && add()}
                placeholder="一句话就行，比如「喜欢在晚上写东西」"
                className="k-input min-w-0 flex-1"
              />
              <button
                type="button"
                onClick={add}
                disabled={!draft.trim()}
                className="k-btn k-btn--primary shrink-0"
              >
                记住
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 神经元图：一眼看出哪些连在一起、哪些快忘了 */}
      {view === "graph" && (
        <section className="mt-3 px-4">
          <MemoryGraph memories={memories} selectedId={picked} onSelect={setPicked} />
          <p className="mt-2 px-1 text-[11px] leading-4 text-subtle">
            点大小 = 记忆强度 · 亮度 = 清晰度（快忘的会变暗）· 颜色 = 类型 · 线 =
            关联（一起被想起过的会连起来）
          </p>
        </section>
      )}

      {/* 时间线：他这半年是怎么一点点认识你的 */}
      {view === "timeline" && (
        <section className="mt-3 px-4">
          <MemoryTimeline memories={memories} onOpen={(m) => setSheetId(m.id)} />
        </section>
      )}

      {/* 搜索 + 筛选 */}
      {view !== "timeline" && (
        <section className="mt-3 px-4">
          <div className="k-input flex items-center gap-2">
            <Search className="size-4 shrink-0 text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜内容、标签…"
              className="h-11 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="text-[11px] text-muted">
                清空
              </button>
            )}
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setKind("all")}
              className={cn(
                "rounded-full px-2.5 py-1 text-[11px]",
                kind === "all" ? "bg-fg text-bg" : "bg-chip text-muted",
              )}
            >
              全部
            </button>
            {ALL_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px]",
                  kind === k ? "bg-fg text-bg" : "bg-chip text-muted",
                )}
              >
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {SORTS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSort(s.id)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px]",
                  sort === s.id ? "bg-elevated text-fg" : "text-muted",
                )}
              >
                {s.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setArchiveOpen(true)}
              className="ml-auto flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-subtle"
            >
              <Archive className="size-3" strokeWidth={1.7} />
              归档 {archived.length}
              <span className="text-[10px] text-subtle">›</span>
            </button>
          </div>
        </section>
      )}

      {/* 卡片墙（图视图只显示选中的那条；时间线视图不需要它） */}
      {view !== "timeline" && (
        <section className="mt-4 space-y-2.5 px-4">
          {view === "graph" ? (
            pickedMemory ? (
              <MemoryCard
                memory={pickedMemory}
                linkNames={pickedMemory.links.map(nameOf).filter(Boolean)}
                onConfirm={() => confirmMemory(pickedMemory.id)}
                onTogglePin={() => togglePinMemory(pickedMemory.id)}
                onArchive={() =>
                  pickedMemory.status === "active"
                    ? archiveMemory(pickedMemory.id)
                    : unarchiveMemory(pickedMemory.id)
                }
                onDelete={() => {
                  deleteMemory(pickedMemory.id);
                  setPicked(null);
                }}
              />
            ) : (
              <p className="py-6 text-center text-[12px] text-muted">
                {active.length > 0 ? "点图上的节点，看这条记忆的详情" : ""}
              </p>
            )
          ) : hits.length === 0 ? (
            <p className="py-12 text-center text-[13px] leading-6 text-muted">
              {memories.length === 0
                ? "还没有记忆。\n跟他聊几句，或者点右上角 + 自己加一条。"
                : "没有符合筛选的记忆。"}
            </p>
          ) : (
            hits.map((h) => (
              <MemoryCard
                key={h.memory.id}
                memory={h.memory}
                linkNames={h.memory.links.map(nameOf).filter(Boolean)}
                onConfirm={() => confirmMemory(h.memory.id)}
                onTogglePin={() => togglePinMemory(h.memory.id)}
                onArchive={() =>
                  h.memory.status === "active"
                    ? archiveMemory(h.memory.id)
                    : unarchiveMemory(h.memory.id)
                }
                onDelete={() => deleteMemory(h.memory.id)}
                onOpen={() => setSheetId(h.memory.id)}
              />
            ))
          )}
        </section>
      )}

      {/* 归档：淡掉的不删，收在这一栏（word-clock 每 6 小时最多体检一次） */}
      {archiveOpen && (
        /* z-70：压过底部导航（z-60），否则「捞回来」那排被导航挡住 */
        <div
          className="fixed inset-0 z-70 flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            aria-label="关闭"
            className={cn(
              "absolute inset-0",
              liquid ? "lq-dialog-scrim backdrop-blur-sm" : "bg-fg/25",
            )}
            onClick={() => setArchiveOpen(false)}
          />
          <div
            className={cn(
              "relative z-10 max-h-[82%] overflow-y-auto rounded-t-3xl px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]",
              liquid ? "lq-dialog lq-dialog--sheet" : "glass-panel",
              solidPaper && "paper-sheet",
            )}
            data-contrast
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            <div className="mb-2 flex items-center justify-between">
              <p className="font-serif text-[15px]">归档</p>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setArchiveOpen(false)}
                className="flex size-9 items-center justify-center"
              >
                <X className="size-4.5" />
              </button>
            </div>
            <p className="mb-3 text-[11.5px] leading-5 text-subtle">
              淡到看不见、又 90 天没被想起来的记忆会收进这里。
              <span className="text-fg">没有删</span>， 只是不参与联想 —— 想留就点「捞回来」。
            </p>
            {archived.length === 0 ? (
              <p className="py-10 text-center text-[12px] leading-5 text-muted">
                还没有归档的记忆。淡下去、又被忘掉的，才会收到这里。
              </p>
            ) : (
              <div className="space-y-2">
                {archived.map((m) => (
                  <div key={m.id} className="k-card">
                    <p className="text-[10px] text-subtle">
                      {KIND_LABEL[m.kind]} · 想起过 {m.recallCount} 次
                    </p>
                    <p className="mt-1.5 text-[13px] leading-5 text-fg">{m.content}</p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[10.5px] leading-4 text-subtle">
                        清 {Math.round(retention(m) * 100)}% · 上次想起{" "}
                        {agoShort(m.lastRecalledAt ?? m.updatedAt)} · 自动收的
                      </span>
                      <button
                        type="button"
                        onClick={() => restore(m.id)}
                        className="shrink-0 rounded-full border border-accent/40 px-3 py-1 text-[11px] text-accent"
                      >
                        捞回来
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 详情面板：点卡片或时间线里的一条就升起来 */}
      <MemoryDetail
        memory={sheetId ? (memories.find((m) => m.id === sheetId) ?? null) : null}
        linkNames={
          sheetId
            ? (memories.find((m) => m.id === sheetId)?.links ?? []).map(nameOf).filter(Boolean)
            : []
        }
        onClose={() => setSheetId(null)}
        onTogglePin={() => sheetId && togglePinMemory(sheetId)}
        onSave={(patch) => sheetId && updateMemory(sheetId, patch)}
        onConfirm={() => sheetId && confirmMemory(sheetId)}
        onArchive={() => {
          if (!sheetId) return;
          const m = memories.find((x) => x.id === sheetId);
          if (!m) return;
          if (m.status === "active") archiveMemory(sheetId);
          else unarchiveMemory(sheetId);
        }}
        onDelete={() => sheetId && deleteMemory(sheetId)}
      />
    </div>
  );
}
