import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeft, BookOpen, Check, ChevronRight, FileText, Layers, Mail, FolderOpen, Plus, Trash2, X,
} from "lucide-react";
import { ContextPolicySettings } from "@/components/me/context-policy-settings";
import { SegmentSettings } from "@/components/me/chat-delivery-settings";
import { MessageStylePicker } from "@/components/chat/message-style-picker";
import { Avatar } from "@/components/shared/avatar";
import { FileButton } from "@/components/shared/file-button";
import { SummaryList } from "@/components/tools/summary-list";
import { KButton, KSwitch } from "@/components/ui-kit";
import { Handbook } from "@/components/views/worldbook-view";
import { pushDismiss } from "@/lib/dismiss-stack";
import { readImageFile } from "@/lib/image-file";
import { materialOf } from "@/lib/material";
import { inStoryWindow, latestStoryChapter, storyWindowName } from "@/lib/story";
import { useApp } from "@/lib/store";
import type { Story, StoryRole, StoryWriting } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { StoryFileLibrary } from "./story-file-library";
import { StoryStartForm } from "./story-start-form";
import { StoryMemoryLibrary } from "./story-memory";
import { SharedStoryWorldBooks, StoryWorldEditor, StoryWorldSelection } from "./story-world";

export type StoryPanelScreen = "list" | "detail" | "files" | "newWindow";
type Screen = StoryPanelScreen | "create" | "ai" | "user" | "plot" | "world" | "books" | "memory" | "summary" | "preferences";
type Draft = { story: Story; role: StoryRole };

const fieldClass = "min-h-11 w-full rounded-xl border border-line bg-chip px-3 py-2 text-sm text-fg outline-none focus:border-accent";
const smallAction = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-chip px-3 text-sm";
const formClass = "space-y-4";

function emptyRole(): StoryRole {
  return { id: uid("role"), name: "", background: "", personality: "", voice: "", goal: "" };
}

function newDraft(): Draft {
  const role = emptyRole();
  return { role, story: {
    id: uid("story"), title: "", roleId: role.id, opening: "",
    player: { name: "", background: "", relationship: "" }, perspective: "first",
    supportingCast: true, readGlobalMemory: false, worldEntries: [], worldSelection: [], memories: [], files: [],
  } };
}

function StoryField({ label, value, onChange, multiline, limit = 100 }: {
  label: string; value: string; onChange: (next: string) => void; multiline?: boolean; limit?: number;
}) {
  return <label className="block space-y-1.5 text-xs font-medium text-muted">
    <span>{label}</span>
    {multiline
      ? <textarea className={cn(fieldClass, "min-h-24 resize-y")} value={value} maxLength={limit} onChange={(event) => onChange(event.target.value)} />
      : <input className={fieldClass} value={value} maxLength={limit} onChange={(event) => onChange(event.target.value)} />}
  </label>;
}

function RoleFields({ role, change }: { role: StoryRole; change: (role: StoryRole) => void }) {
  return <>
    <StoryField label="主角姓名" value={role.name} limit={50} onChange={(name) => change({ ...role, name })} />
    <StoryField label="人生背景" multiline value={role.background} limit={4000} onChange={(background) => change({ ...role, background })} />
    <details className="space-y-3">
      <summary className="cursor-pointer py-2 text-sm text-muted">性格、语气与目标</summary>
      <StoryField label="性格" value={role.personality} limit={600} onChange={(personality) => change({ ...role, personality })} />
      <StoryField label="说话方式" value={role.voice} limit={600} onChange={(voice) => change({ ...role, voice })} />
      <StoryField label="当前目标" value={role.goal} limit={600} onChange={(goal) => change({ ...role, goal })} />
    </details>
  </>;
}

function PlayerFields({ player, change }: { player: Story["player"]; change: (player: Story["player"]) => void }) {
  return <>
    <StoryField label="我的角色姓名" value={player.name} limit={50} onChange={(name) => change({ ...player, name })} />
    <StoryField label="身份和背景" multiline value={player.background} limit={2400} onChange={(background) => change({ ...player, background })} />
  </>;
}

function PlotFields({ story, change }: { story: Story; change: (story: Story) => void }) {
  return <>
    <StoryField label="剧本名" value={story.title} limit={60} onChange={(title) => change({ ...story, title })} />
    <StoryField label="与主角的关系" value={story.player.relationship} limit={800} onChange={(relationship) => change({
      ...story, player: { ...story.player, relationship },
    })} />
    <StoryField label="开场设定" multiline value={story.opening} limit={3000} onChange={(opening) => change({ ...story, opening })} />
    <label className="flex items-center justify-between gap-2 text-sm">
      叙事视角
      <select className="rounded-xl border border-line bg-chip px-3 py-2 text-sm" value={story.perspective}
        onChange={(event) => change({ ...story, perspective: event.target.value === "third" ? "third" : "first" })}>
        <option value="first">第一人称</option><option value="third">第三人称</option>
      </select>
    </label>
    <div className="flex items-center justify-between gap-2 text-sm">允许 AI 扮演配角
      <KSwitch label="允许 AI 扮演配角" checked={story.supportingCast} onChange={(supportingCast) => change({ ...story, supportingCast })} />
    </div>
    <div className="flex items-center justify-between gap-2 text-sm">参考日常记忆
      <KSwitch label="参考日常记忆" checked={story.readGlobalMemory} onChange={(readGlobalMemory) => change({ ...story, readGlobalMemory })} />
    </div>
  </>;
}

function DetailRow({ children, icon, meta, onClick }: {
  children: ReactNode; icon?: ReactNode; meta?: string; onClick: () => void;
}) {
  return <button type="button" className="flex min-h-12 w-full items-center gap-3 text-left text-sm" onClick={onClick}>
    {icon && <span className="flex shrink-0 items-center text-accent">{icon}</span>}
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium">{children}</span>
      {meta && <span className="block truncate pt-0.5 text-xs text-muted">{meta}</span>}
    </span>
    <ChevronRight size={17} strokeWidth={1.6} className="shrink-0 text-muted" />
  </button>;
}

function RoleRow({ side, profile, onAvatar, onEdit }: {
  side: "ai" | "user";
  profile: { name: string; avatar?: string };
  onAvatar: (value: string) => void;
  onEdit: () => void;
}) {
  const label = side === "ai" ? "AI 角色" : "我的角色";
  return <div className="flex items-center gap-3">
    <FileButton accept="image/*" ariaLabel={`上传${label}头像`} className="shrink-0"
      onPick={([file]) => { if (file) readImageFile(file, onAvatar, 384); }}>
      <Avatar role={side} size={52} profile={profile} />
      <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full border-2 border-elevated bg-accent text-white">
        <Plus size={13} />
      </span>
    </FileButton>
    <DetailRow meta={label} onClick={onEdit}>{profile.name || "设置角色"}</DetailRow>
  </div>;
}

const titles: Record<Exclude<Screen, "detail">, string> = {
  list: "剧本", create: "新建剧本", ai: "AI 角色", user: "我的角色", plot: "关系与开场", world: "世界书",
  books: "公共世界书", memory: "记忆库", summary: "摘要库", files: "文件库", newWindow: "开启剧情", preferences: "剧本对话与摘要",
};

export function StoryPanel({ initial, onClose }: {
  initial: StoryPanelScreen;
  onClose: () => void;
}) {
  const stories = useApp((state) => state.stories);
  const roles = useApp((state) => state.storyRoles);
  const conversations = useApp((state) => state.conversations);
  const activeId = useApp((state) => state.activeId);
  const liquid = useApp((state) => materialOf(state.settings) === "liquid");
  const active = conversations.find((chat) => chat.id === activeId);
  const [storyId, setStoryId] = useState(active?.storyId);
  const [screen, setScreen] = useState<Screen>(initial);
  const [draft, setDraft] = useState<Draft>();
  const [deleting, setDeleting] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const story = stories.find((item) => item.id === storyId);
  const role = roles.find((item) => item.id === story?.roleId);
  const windowId = active?.storyId === storyId ? active?.storyWindow?.id : undefined;
  const chapters = storyId ? conversations.filter((chat) => inStoryWindow(chat, storyId, windowId)) : [];
  const windowTitle = storyWindowName(chapters);
  const latestChapter = latestStoryChapter(chapters);
  const currentChapter = active?.storyId === storyId ? active : undefined;
  const sourceLabel = (chat?: typeof active) => chat ? `${windowTitle} · 第 ${chat.chapter ?? 1} 章` : undefined;

  function back() {
    if (deleting) setDeleting(undefined);
    else if (screen === "books") setScreen("world");
    else if (screen === "detail" && initial === "detail") onClose();
    else if (screen === "detail" || screen === "create") setScreen("list");
    else if (screen === "list" || screen === "files" && initial === "files" || screen === "newWindow") onClose();
    else setScreen("detail");
  }
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => pushDismiss(() => backRef.current()), [screen]);
  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [screen]);

  function patchStory(id: string, patch: Partial<Story>) {
    useApp.setState((state) => ({ stories: state.stories.map((item) => item.id === id ? { ...item, ...patch } : item) }));
  }

  function patchRole(id: string, patch: Partial<StoryRole>) {
    useApp.setState((state) => ({ storyRoles: state.storyRoles.map((item) => item.id === id ? { ...item, ...patch } : item) }));
  }

  function saveDraft() {
    if (!draft) return;
    const title = draft.story.title.trim();
    const name = draft.role.name.trim();
    if (screen === "create" && title && name) {
      useApp.setState((state) => ({
        stories: [...state.stories, { ...draft.story, title, roleId: draft.role.id }],
        storyRoles: state.storyRoles.some((item) => item.id === draft.role.id)
          ? state.storyRoles.map((item) => item.id === draft.role.id ? { ...draft.role, name } : item)
          : [...state.storyRoles, { ...draft.role, name }],
      }));
      setStoryId(draft.story.id);
    } else if (screen === "ai" && name) patchRole(draft.role.id, { ...draft.role, name });
    else if (screen === "user") patchStory(draft.story.id, { player: draft.story.player });
    else if (screen === "plot" && title) {
      const { opening, perspective, supportingCast, readGlobalMemory, player } = draft.story;
      patchStory(draft.story.id, { title, opening, perspective, supportingCast, readGlobalMemory, player });
    } else return;
    setDraft(undefined);
    setScreen("detail");
  }

  const heading = screen === "detail" ? story?.title ?? "剧本设置" : titles[screen];
  const full = !["list", "newWindow"].includes(screen);
  const backVisible = full && !(screen === "files" && initial === "files");

  return <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={cn("fixed inset-0 z-[190]", liquid ? "lq-dialog-scrim [--lq-dialog-scrim-opacity:0.28]" : "bg-black/35")} />
      <Dialog.Content className={cn(
        "story-panel fixed inset-x-0 bottom-0 z-[191] mx-auto flex max-h-[calc(100dvh-var(--safe-top,0px)-1rem)] w-full max-w-lg flex-col rounded-t-[26px] border border-line text-fg shadow-xl sm:bottom-[6vh] sm:max-h-[88dvh] sm:rounded-[26px]",
        liquid ? "lq-dialog [--lq-dialog-radius:26px_26px_0_0] [--lq-dialog-blur:var(--aster-blur)] sm:[--lq-dialog-radius:26px]" : "bg-elevated",
        full && "h-[calc(100dvh-var(--safe-top,0px)-1rem)] sm:h-[88dvh]",
      )} onEscapeKeyDown={(event) => { event.preventDefault(); back(); }}>
        <div className="grid shrink-0 grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-1 border-b border-line px-4 py-2">
          {backVisible ? <button type="button" aria-label={screen === "detail" && initial === "detail" ? "返回剧情" : screen === "detail" || screen === "create" ? "返回剧本列表" : screen === "books" ? "返回世界书选择" : "返回剧本设置"}
            className="grid size-11 place-items-center rounded-full hover:bg-chip" onClick={back}><ArrowLeft size={21} strokeWidth={1.6} /></button> : <span />}
          <Dialog.Title className="truncate text-center font-serif text-xl font-semibold">{heading}</Dialog.Title>
          <Dialog.Close aria-label="关闭剧本面板" className="grid size-11 place-items-center rounded-full hover:bg-chip"><X size={19} strokeWidth={1.6} /></Dialog.Close>
        </div>
        <Dialog.Description className="sr-only">剧本与角色资料</Dialog.Description>
        {screen === "summary" && story ? <SummaryList scope={{ storyId: story.id, windowId, windowTitle }} />
          : <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {screen === "list" && <>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={smallAction} onClick={() => {
                if (active?.storyId) { useApp.getState().enterDailyChat(); onClose(); }
                else if (stories[0]) {
                  const recent = conversations.find((chat) => chat.storyId && stories.some((item) => item.id === chat.storyId));
                  if (recent) { useApp.getState().setActive(recent.id); onClose(); }
                  else { setStoryId(stories[0].id); setScreen("detail"); }
                }
                else { setDraft(newDraft()); setScreen("create"); }
              }}>{active?.storyId ? "切换到日常" : "切换模式"}</button>
              <button type="button" className={smallAction} onClick={() => { setDraft(newDraft()); setScreen("create"); }}><Plus size={16} />新建剧本</button>
            </div>
            <div className="divide-y divide-line">
              {stories.map((entry) => {
                const protagonist = roles.find((item) => item.id === entry.roleId);
                const main = latestStoryChapter(conversations.filter((chat) => inStoryWindow(chat, entry.id)));
                const selected = active?.storyId === entry.id;
                return <div key={entry.id}>
                  <div className="flex items-center gap-1">
                    <button type="button" className="flex min-h-[4.25rem] min-w-0 flex-1 items-center gap-3 py-2 text-left"
                      onClick={() => { setDeleting(undefined); setStoryId(entry.id); setScreen("detail"); }}>
                      <Avatar role="ai" size={42} profile={protagonist} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{entry.title}</span>
                        <span className="block truncate pt-0.5 text-xs text-muted">{[protagonist?.name, main?.title].filter(Boolean).join(" · ")}</span>
                      </span>
                      {selected && <Check size={17} className="shrink-0 text-accent" aria-label="当前剧本" />}
                    </button>
                    <button type="button" aria-label={`删除剧本 ${entry.title}`}
                      className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-chip"
                      onClick={() => setDeleting(entry.id)}><Trash2 size={17} /></button>
                  </div>
                  {deleting === entry.id && <div className="space-y-2 pb-3" role="group" aria-label="确认删除剧本">
                    <p className="text-xs text-muted">删除《{entry.title}》及其全部对话、记忆和文件，无法撤销。</p>
                    <div className="flex justify-end gap-2">
                      <KButton onClick={() => setDeleting(undefined)}>取消</KButton>
                      <KButton variant="primary" onClick={() => {
                        useApp.getState().deleteStory(entry.id);
                        setDeleting(undefined);
                      }}>确认删除剧本</KButton>
                    </div>
                  </div>}
                </div>;
              })}
              {!stories.length && <p className="py-7 text-center text-sm text-muted">还没有剧本。</p>}
            </div>
          </>}
          {screen === "detail" && story && role && <>
            <div className="divide-y divide-line">
              {(["ai", "user"] as const).map((side) => <section key={side} className="space-y-2 py-3 first:pt-0">
                <RoleRow side={side} profile={side === "ai" ? role : story.player}
                  onAvatar={(avatar) => side === "ai" ? patchRole(role.id, { avatar }) : useApp.setState((state) => ({
                    stories: state.stories.map((item) => item.id === story.id ? { ...item, player: { ...item.player, avatar } } : item),
                  }))}
                  onEdit={() => { setDraft({ story, role }); setScreen(side); }} />
                <MessageStylePicker label={side === "ai" ? "AI 气泡样式" : "我的气泡样式"} value={story.messageStyles?.[side]}
                  onChange={(value) => patchStory(story.id, { messageStyles: { ...story.messageStyles, [side]: value } })} />
              </section>)}
              <DetailRow onClick={() => { setDraft({ story, role }); setScreen("plot"); }}>关系与开场</DetailRow>
              <DetailRow onClick={() => setScreen("preferences")}>剧本对话与摘要</DetailRow>
            </div>
            <section>
              <h3 className="pb-1 font-serif text-[17px] font-semibold">本剧本资料</h3>
              <div className="divide-y divide-line border-b border-line">
                <DetailRow icon={<BookOpen size={18} strokeWidth={1.6} />} onClick={() => setScreen("world")}>世界书</DetailRow>
                <DetailRow icon={<Layers size={18} strokeWidth={1.6} />} onClick={() => setScreen("memory")}>记忆库</DetailRow>
                <DetailRow icon={<FileText size={18} strokeWidth={1.6} />} onClick={() => setScreen("summary")}>摘要库</DetailRow>
                <DetailRow icon={<FolderOpen size={18} strokeWidth={1.6} />} onClick={() => setScreen("files")}>文件库</DetailRow>
              </div>
            </section>
          </>}
          {draft && (screen === "create" || screen === "ai" || screen === "user" || screen === "plot") &&
            <form className={formClass} onSubmit={(event) => { event.preventDefault(); saveDraft(); }}>
              {screen === "create" && <>
                <StoryField label="剧本名" value={draft.story.title} limit={60} onChange={(title) => setDraft({ ...draft, story: { ...draft.story, title } })} />
                {roles.length > 0 && <label className="block space-y-1.5 text-xs font-medium text-muted">
                  <span>选择角色卡</span>
                  <select aria-label="选择角色卡" className={fieldClass} value={roles.some((item) => item.id === draft.role.id) ? draft.role.id : ""}
                    onChange={(event) => {
                      const picked = roles.find((item) => item.id === event.target.value) ?? emptyRole();
                      setDraft({ role: picked, story: { ...draft.story, roleId: picked.id } });
                    }}>
                    <option value="">新建角色卡</option>
                    {roles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>}
              </>}
              {(screen === "ai" || screen === "create") && <RoleFields role={draft.role} change={(next) => setDraft({ ...draft, role: next })} />}
              {(screen === "user" || screen === "create") && <PlayerFields player={draft.story.player}
                change={(player) => setDraft({ ...draft, story: { ...draft.story, player } })} />}
              {screen === "plot" && <PlotFields story={draft.story} change={(next) => setDraft({ ...draft, story: next })} />}
              <KButton type="submit" variant="primary" className="w-full"
                disabled={(screen === "ai" || screen === "create") && !draft.role.name.trim()
                  || (screen === "plot" || screen === "create") && !draft.story.title.trim()}>保存</KButton>
            </form>}
          {screen === "world" && story && <>
            <section className="space-y-2">
              <h3 className="font-serif text-base font-semibold">本剧本世界书</h3>
              <p className="text-xs text-muted">这些条目只在《{story.title}》中使用。</p>
              <StoryWorldEditor entries={story.worldEntries} onChange={(worldEntries) => patchStory(story.id, { worldEntries })} />
            </section>
            <section className="space-y-2 border-t border-line pt-3">
              <h3 className="font-serif text-base font-semibold">公共世界书</h3>
              <StoryWorldSelection value={story.worldSelection ?? []}
                onChange={(worldSelection) => patchStory(story.id, { worldSelection })} onManage={() => setScreen("books")} />
            </section>
          </>}
          {screen === "books" && <><SharedStoryWorldBooks /><Handbook story /></>}
          {screen === "memory" && story &&
            <p className="text-xs text-muted">{story.title} · {windowTitle}</p>}
          {screen === "memory" && story && <StoryMemoryLibrary story={story} windowId={windowId} />}
          {screen === "preferences" && <>
            <p className="text-xs text-muted">以下选项用于所有剧本对话。</p>
            <section className="k-card space-y-3">
              <h3 className="k-row__title">分段回复</h3>
              <SegmentSettings story />
            </section>
            <section className="k-card divide-y divide-line">
              <h3 className="k-row__title pb-2">上下文与自动摘要</h3>
              <ContextPolicySettings story />
            </section>
          </>}
          {screen === "newWindow" && story && <StoryStartForm
            currentSource={sourceLabel(currentChapter)} latestSource={sourceLabel(latestChapter)}
            onCreate={(start, title, opening) => {
              const app = useApp.getState();
              if (start === "continue") app.newChat({ storyId: story.id });
              else {
                const source = start === "branch" ? currentChapter : undefined;
                app.newChat({ storyId: story.id, branch: {
                  window: { id: uid("plot"), title, opening: source ? source.storyWindow?.opening : opening || undefined },
                  sourceId: source?.id,
                } });
              }
              onClose();
            }} />}
          {screen === "files" && story && <StoryFileLibrary key={story.id} story={story} />}
        </div>}
        {screen === "detail" && story && <div className="shrink-0 px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button type="button" className="min-h-12 w-full rounded-full bg-[color-mix(in_oklab,var(--k-accent)_80%,var(--k-fg))] text-sm font-semibold text-white"
            onClick={() => { useApp.getState().enterStory(story.id, windowId); onClose(); }}>继续剧情</button>
        </div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function StoryWritingCard({ note }: { note: StoryWriting }) {
  const Icon = note.kind === "letter" ? Mail : FileText;
  return (
    <details className="my-1 w-full max-w-md rounded-2xl border border-line bg-chip px-3.5 py-2.5 text-sm">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2.5">
        <Icon size={17} className="shrink-0 text-accent" strokeWidth={1.6} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{note.title}</span>
          <span className="block truncate text-xs text-muted">{note.author}</span>
        </span>
        <ChevronRight size={15} className="shrink-0 text-muted" />
      </summary>
      <p className="mt-2 whitespace-pre-wrap break-words border-t border-line pt-2 leading-6">{note.body}</p>
    </details>
  );
}
