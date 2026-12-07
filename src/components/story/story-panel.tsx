import { useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BookOpen, Check, ChevronRight, FileText, Mail, MessageCircle, Pencil, Plus, X } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { KButton, KSwitch } from "@/components/ui-kit";
import { useDismissable } from "@/lib/dismiss-stack";
import { activeStory } from "@/lib/story";
import { useApp } from "@/lib/store";
import type { Story, StoryRole, StoryWriting } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { StoryWorldEditor } from "./story-world";

type EditorState = { story: Story; role: StoryRole; saveDefaults: boolean };
type Screen = "list" | "edit" | "writings";

const fieldClass = "min-h-10 w-full rounded-xl border border-line bg-chip px-3 py-2.5 text-sm outline-none focus:border-accent";
const lightButton = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-chip px-3 text-sm";
const shortAction = "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl px-2 text-xs text-muted hover:bg-chip";

function newRole(): StoryRole {
  return { id: uid("role"), name: "", background: "", personality: "", voice: "", goal: "", worldEntries: [] };
}

function newEditor(): EditorState {
  const role = newRole();
  return { role, saveDefaults: false, story: {
    id: uid("story"), title: "", roleId: role.id, opening: "",
    player: { name: "", background: "", relationship: "" }, perspective: "first",
    supportingCast: true, readGlobalMemory: false, worldEntries: [], memories: [],
  } };
}

function StoryField({ label, value, onChange, multiline, required, limit = 100 }: {
  label: string; value: string; onChange: (next: string) => void; multiline?: boolean; required?: boolean; limit?: number;
}) {
  return (
    <label className="block space-y-1.5 text-xs font-medium text-muted">
      <span>{label}</span>
      {multiline
        ? <textarea className={cn(fieldClass, "min-h-20 resize-y")} value={value} maxLength={limit} onChange={(event) => onChange(event.target.value)} />
        : <input className={fieldClass} value={value} required={required} maxLength={limit} onChange={(event) => onChange(event.target.value)} />}
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-2xl border border-line p-3.5">
    <h3 className="text-sm font-medium">{title}</h3>
    {children}
  </section>;
}

function StoryEditor({ draft, update, onSave }: {
  draft: EditorState; update: (next: EditorState) => void; onSave: () => void;
}) {
  const roles = useApp((state) => state.storyRoles);
  const { story, role } = draft;
  const isNew = !useApp((state) => state.stories.some((item) => item.id === story.id));
  const patchStory = (patch: Partial<Story>) => update({ ...draft, story: { ...story, ...patch } });
  const patchRole = (patch: Partial<StoryRole>) => update({ ...draft, role: { ...role, ...patch } });

  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
      <StoryField label="剧本名" required value={story.title} limit={60} onChange={(title) => patchStory({ title })} />
      <Section title="主角 · AI 扮演">
        {isNew && roles.length > 0 && <label className="block space-y-1.5 text-xs font-medium text-muted">
          <span>选择角色卡</span>
          <select aria-label="选择角色卡" className={fieldClass} value={roles.some((item) => item.id === role.id) ? role.id : ""} onChange={(event) => {
            const reused = roles.find((item) => item.id === event.target.value) ?? newRole();
            const inherited = reused.worldEntries.map((entry) => ({ ...entry }));
            update({ ...draft, role: reused, story: { ...story, roleId: reused.id, worldEntries: inherited } });
          }}>
            <option value="">新建角色卡</option>
            {roles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
        <StoryField label="主角姓名" required value={role.name} limit={50} onChange={(name) => patchRole({ name })} />
        <StoryField label="人生背景" multiline value={role.background} limit={4000} onChange={(background) => patchRole({ background })} />
        <details className="space-y-3">
          <summary className="cursor-pointer text-sm text-muted">性格、语气与目标</summary>
          <StoryField label="性格" value={role.personality} limit={600} onChange={(personality) => patchRole({ personality })} />
          <StoryField label="说话方式" value={role.voice} limit={600} onChange={(voice) => patchRole({ voice })} />
          <StoryField label="当前目标" value={role.goal} limit={600} onChange={(goal) => patchRole({ goal })} />
        </details>
      </Section>
      <Section title="我的角色">
        <StoryField label="我的角色姓名" value={story.player.name} limit={50} onChange={(name) => patchStory({ player: { ...story.player, name } })} />
        <StoryField label="身份和背景" multiline value={story.player.background} limit={2400} onChange={(background) => patchStory({ player: { ...story.player, background } })} />
        <StoryField label="与主角的关系" value={story.player.relationship} limit={800} onChange={(relationship) => patchStory({ player: { ...story.player, relationship } })} />
      </Section>
      <Section title="剧情与设定">
        <StoryField label="开场设定" multiline value={story.opening} limit={3000} onChange={(opening) => patchStory({ opening })} />
        <label className="flex items-center justify-between gap-2 text-sm">
          叙事视角
          <select className="rounded-xl border border-line bg-chip px-3 py-2 text-sm" value={story.perspective}
            onChange={(event) => patchStory({ perspective: event.target.value === "third" ? "third" : "first" })}>
            <option value="first">第一人称</option><option value="third">第三人称</option>
          </select>
        </label>
        <div className="flex items-center justify-between gap-2 text-sm">允许 AI 扮演配角
          <KSwitch label="允许 AI 扮演配角" checked={story.supportingCast} onChange={(supportingCast) => patchStory({ supportingCast })} />
        </div>
        <div className="flex items-center justify-between gap-2 text-sm">参考日常记忆
          <KSwitch label="参考日常记忆" checked={story.readGlobalMemory} onChange={(readGlobalMemory) => patchStory({ readGlobalMemory })} />
        </div>
      </Section>
      <Section title="世界书">
        <StoryWorldEditor entries={story.worldEntries} onChange={(worldEntries) => patchStory({ worldEntries })} />
        {story.worldEntries.length > 0 && <label className="flex items-center gap-2 text-xs text-muted">
          <input className="accent-accent" type="checkbox" checked={draft.saveDefaults} onChange={(event) => update({ ...draft, saveDefaults: event.target.checked })} />
          保存为这张主角卡的默认条目
        </label>}
      </Section>
      <KButton type="submit" variant="primary" className="w-full" disabled={!story.title.trim() || !role.name.trim()}>
        {isNew ? "保存并进入剧本" : "保存设定"}
      </KButton>
    </form>
  );
}

export function StoryPanel({ open, screen, onScreen, onClose, onJump }: {
  open: boolean; screen: Screen; onScreen: (screen: Screen) => void; onClose: () => void;
  onJump: (conversationId: string, messageId: string) => void;
}) {
  const current = useApp(activeStory);
  const stories = useApp((state) => state.stories);
  const roles = useApp((state) => state.storyRoles);
  const conversations = useApp((state) => state.conversations);
  const [draft, setDraft] = useState<EditorState>();
  const navigate = useNavigate();
  useDismissable(open, onClose);

  const edit = (story?: Story) => {
    const role = roles.find((item) => item.id === story?.roleId);
    setDraft(story && role ? { story, role, saveDefaults: false } : newEditor());
    onScreen("edit");
  };
  const close = () => { setDraft(undefined); onClose(); };
  const library = (target: "memory" | "summaries") => {
    close();
    if (target === "memory") void navigate({ to: "/memories" });
    else void navigate({ to: "/play/plugins/$slug", params: { slug: "summaries" } });
  };

  function save() {
    if (!draft?.role.name.trim() || !draft.story.title.trim()) return;
    const role = { ...draft.role, name: draft.role.name.trim(),
      worldEntries: draft.saveDefaults ? draft.story.worldEntries.map((entry) => ({ ...entry })) : draft.role.worldEntries };
    const story = { ...draft.story, roleId: role.id, title: draft.story.title.trim() };
    useApp.setState((state) => ({
      storyRoles: [...state.storyRoles.filter((item) => item.id !== role.id), role],
      stories: state.stories.some((item) => item.id === story.id)
        ? state.stories.map((item) => item.id === story.id ? { ...story, memories: item.memories } : item)
        : [...state.stories, story],
    }));
    if (current?.id !== story.id) useApp.getState().enterStory(story.id);
    close();
  }

  const manuscript = screen === "writings" && current
    ? conversations.filter((chat) => chat.storyId === current.id).flatMap((chat) => chat.messages.flatMap((message) =>
      (message.storyWritings ?? []).map((note, index) => ({ note, index, chat, message })))).sort((a, b) => b.message.createdAt - a.message.createdAt) : [];

  return (
    <Dialog.Root open={open} onOpenChange={(value) => { if (!value) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[190] bg-black/45" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-[191] mx-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col rounded-t-[28px] border border-line bg-elevated text-fg shadow-xl sm:bottom-[8vh] sm:rounded-[28px]">
          <div className="flex shrink-0 items-center gap-2 px-5 pb-2 pt-4">
            <Dialog.Title className="min-w-0 flex-1 truncate font-serif text-xl">
              {screen === "edit" ? "角色卡与剧本" : screen === "writings" ? "日记与信件" : "切换剧本"}
            </Dialog.Title>
            {screen === "edit" && <button type="button" className={shortAction} onClick={() => { setDraft(undefined); onScreen("list"); }}>返回列表</button>}
            <Dialog.Close aria-label="关闭剧本面板" className="grid size-10 shrink-0 place-items-center rounded-full bg-chip">
              <X size={19} strokeWidth={1.6} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="sr-only">管理剧本、角色卡和剧情资料</Dialog.Description>
          <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
            {screen === "edit" && draft && <StoryEditor draft={draft} update={setDraft} onSave={save} />}
            {screen === "list" && <>
              <button type="button" className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-chip px-4 text-left text-sm"
                onClick={() => { useApp.getState().enterDailyChat(); close(); }}>
                <MessageCircle size={18} strokeWidth={1.6} />日常聊天
                {!current && <Check size={17} className="ml-auto text-accent" />}
              </button>
              <div className="space-y-2">
                {stories.map((story) => {
                  const role = roles.find((item) => item.id === story.roleId);
                  const selected = current?.id === story.id;
                  return <article key={story.id} className={cn("flex items-center gap-1 rounded-2xl border border-line pr-1", selected && "bg-chip")}>
                    <button type="button" className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 text-left" onClick={() => {
                      useApp.getState().enterStory(story.id); close();
                    }}>
                      <BookOpen size={18} strokeWidth={1.6} className="shrink-0 text-accent" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{story.title}</span>
                        {role && <span className="block truncate text-xs text-muted">{role.name}</span>}
                      </span>
                      {selected && <Check size={16} className="ml-auto shrink-0 text-accent" />}
                    </button>
                    <button type="button" className={shortAction} aria-label={`编辑 ${story.title}`} onClick={() => edit(story)}><Pencil size={15} />编辑</button>
                  </article>;
                })}
              </div>
              <button type="button" className={cn(lightButton, "w-full")} onClick={() => edit()}><Plus size={17} />新建剧本</button>
              {current && <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                <button type="button" className={lightButton} onClick={() => { useApp.getState().newChat({ storyId: current.id }); close(); }}>续下一章</button>
                <button type="button" className={lightButton} onClick={() => library("memory")}>记忆库</button>
                <button type="button" className={lightButton} onClick={() => library("summaries")}>摘要库</button>
                <button type="button" className={lightButton} onClick={() => onScreen("writings")}>日记与信件</button>
              </div>}
            </>}
            {screen === "writings" && <>
              <p className="text-xs text-muted">{current?.title}</p>
              {!manuscript.length && <p className="py-8 text-center text-sm text-muted">这本剧里还没有日记或信。</p>}
              {manuscript.map(({ note, index, chat, message }) =>
                <StoryWritingCard key={`${message.id}-${index}`} note={note} chapter={chat.title}
                  jump={() => { close(); onJump(chat.id, message.id); }} />)}
              <button type="button" className={lightButton} onClick={() => onScreen("list")}>返回剧本列表</button>
            </>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function StoryWritingCard({ note, chapter, jump }: { note: StoryWriting; chapter?: string; jump?: () => void }) {
  const Icon = note.kind === "letter" ? Mail : FileText;
  return (
    <details className="my-1 w-full max-w-md rounded-2xl border border-line bg-chip px-3.5 py-2.5 text-sm">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2.5">
        <Icon size={17} className="shrink-0 text-accent" strokeWidth={1.6} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{note.title}</span>
          <span className="block truncate text-xs text-muted">{note.author}{chapter ? ` · ${chapter}` : ""}</span>
        </span>
        <ChevronRight size={15} className="shrink-0 text-muted" />
      </summary>
      <p className="mt-2 whitespace-pre-wrap break-words border-t border-line pt-2 leading-6">{note.body}</p>
      {jump && <button type="button" className="mt-2 min-h-9 rounded-lg bg-surface px-2 text-xs" onClick={jump}>跳回这一幕</button>}
    </details>
  );
}

export type { Screen as StoryPanelScreen };
