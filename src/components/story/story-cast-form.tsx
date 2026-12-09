import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ThemedChoice } from "@/components/shared/themed-choice";
import { useApp } from "@/lib/store";
import { storyUsesRole } from "@/lib/story";
import type { StoryRole } from "@/lib/types";
import { uid } from "@/lib/utils";

export function emptyStoryRole(): StoryRole {
  return { id: uid("role"), name: "", background: "", personality: "", voice: "", goal: "" };
}

export type StoryCastDraft = { ai: StoryRole[]; player: StoryRole };

const newCard = "new";

function CardFields({ role, onChange, label }: {
  role: StoryRole; onChange: (role: StoryRole) => void; label: string;
}) {
  const field = "w-full rounded-xl border border-line bg-chip px-3 py-2 text-sm text-fg outline-none focus:border-accent";
  return <div className="space-y-2">
    <label className="block text-xs text-muted">{label}
      <input aria-label={label} className={`${field} mt-1 min-h-11`} value={role.name} maxLength={50}
        onChange={(event) => onChange({ ...role, name: event.target.value })} />
    </label>
    <label className="block text-xs text-muted">背景
      <textarea aria-label={`${label}背景`} className={`${field} mt-1 min-h-22 resize-y`} value={role.background} maxLength={4000}
        onChange={(event) => onChange({ ...role, background: event.target.value })} />
    </label>
    <details className="space-y-2 text-xs text-muted">
      <summary className="cursor-pointer py-2">性格、语气与目标</summary>
      {([["personality", "性格"], ["voice", "说话方式"], ["goal", "当前目标"]] as const).map(([key, name]) =>
        <label key={key} className="block">{name}
          <input className={`${field} mt-1 min-h-10`} value={role[key]} maxLength={600}
            onChange={(event) => onChange({ ...role, [key]: event.target.value })} />
        </label>)}
    </details>
  </div>;
}

function CardSlot({ role, catalog, label, taken, onChange, onRemove }: {
  role: StoryRole; catalog: StoryRole[]; label: string; taken: Set<string>;
  onChange: (next: StoryRole) => void; onRemove?: () => void;
}) {
  const existing = catalog.some((item) => item.id === role.id);
  return <section className="space-y-2 rounded-2xl border border-line p-3">
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm font-medium">{label}</span>
      {onRemove && <button type="button" aria-label={`移除${label}`} className="grid size-9 place-items-center rounded-full hover:bg-chip" onClick={onRemove}>
        <Trash2 size={15} />
      </button>}
    </div>
    <ThemedChoice className="w-full" label={label === "我的角色" ? "选择我的角色卡" : `选择${label}角色卡`} value={existing ? role.id : newCard}
      options={[{ value: newCard, label: "新建角色卡" }, ...catalog.filter((card) => card.id === role.id || !card.hiddenFromPicker && !taken.has(card.id))
        .map((card) => ({ value: card.id, label: card.name }))]}
      onChange={(id) => {
        if (id === newCard) onChange(emptyStoryRole());
        else {
          const picked = catalog.find((card) => card.id === id);
          if (picked) onChange(picked);
        }
      }} />
    {existing ? <details className="space-y-2 text-xs text-muted">
      <summary className="cursor-pointer py-2">编辑角色卡（共用此卡的剧本同步更新）</summary>
      <CardFields role={role} label={`${label}姓名`} onChange={onChange} />
    </details> : <CardFields role={role} label={`${label}姓名`} onChange={onChange} />}
  </section>;
}

export function castNameConflict({ ai, player }: StoryCastDraft) {
  const names = [...ai, player].map((role) => role.name.trim().toLowerCase()).filter(Boolean);
  return names.length !== new Set(names).size;
}

export function StoryCastForm({ value, scope, onChange }: {
  value: StoryCastDraft; scope: "create" | "ai" | "user"; onChange: (next: StoryCastDraft) => void;
}) {
  const catalog = useApp((state) => state.storyRoles);
  const stories = useApp((state) => state.stories);
  const [removing, setRemoving] = useState<string>();
  const chosen = new Set([...value.ai.map((role) => role.id), value.player.id]);
  const unused = catalog.filter((card) => !chosen.has(card.id) && !stories.some((story) => storyUsesRole(story, card.id)));
  return <div className="space-y-3">
    {scope !== "user" && <>
      {value.ai.map((role, index) => <CardSlot key={index} role={role} catalog={catalog} taken={chosen}
        label={`AI 主角 ${index + 1}`}
        onChange={(next) => onChange({ ...value, ai: value.ai.map((entry, i) => i === index ? next : entry) })}
        onRemove={value.ai.length > 1 ? () => onChange({ ...value, ai: value.ai.filter((_, i) => i !== index) }) : undefined} />)}
      <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-chip px-3 text-sm"
        onClick={() => onChange({ ...value, ai: [...value.ai, emptyStoryRole()] })}><Plus size={16} />添加主角</button>
    </>}
    {scope !== "ai" && <CardSlot role={value.player} catalog={catalog} taken={chosen} label="我的角色"
      onChange={(player) => onChange({ ...value, player })} />}
    {castNameConflict(value) && <p role="status" className="text-xs text-warn">同一剧本的角色请使用不同名字，方便区分台词。</p>}
    {unused.length > 0 && <details className="rounded-xl border border-line p-3 text-sm">
      <summary className="cursor-pointer">管理未使用的角色卡</summary>
      {unused.map((card) => <div className="flex min-h-10 items-center justify-between gap-2 border-b border-line last:border-0" key={card.id}>
        <span className="min-w-0 truncate">{card.name}</span>
        {card.hiddenFromPicker && <button type="button" className="shrink-0 px-2 text-xs text-accent"
          onClick={() => useApp.setState((state) => ({
            storyRoles: state.storyRoles.map((role) => role.id === card.id ? { ...role, hiddenFromPicker: false } : role),
          }))}>恢复到角色选择</button>}
        <button type="button" className="shrink-0 px-2 text-xs text-warn"
          aria-label={`删除角色卡 ${card.name}`} onClick={() => {
            if (removing !== card.id) { setRemoving(card.id); return; }
            useApp.setState((state) => state.stories.some((story) => storyUsesRole(story, card.id)) ? state
              : { storyRoles: state.storyRoles.filter((role) => role.id !== card.id) });
            setRemoving(undefined);
          }}>{removing === card.id ? "确认删除" : "删除"}</button>
      </div>)}
    </details>}
  </div>;
}
