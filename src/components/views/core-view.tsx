import { isLive } from "@/lib/memory";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  Brain,
  ChevronRight,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { FileButton } from "@/components/shared/file-button";
import { readImageFile } from "@/lib/image-file";
import { PageHeader } from "@/components/shared/page-header";
import { useApp } from "@/lib/store";
import { GROUPS, VISIBLE_PERMISSIONS, permissionSummary } from "@/lib/permissions";
import { resolveAiName } from "@/lib/branding";
import { CollapsingIdentityLayout } from "@/components/me/identity-card";

/**
 * 「AI 概览」—— 他现在的样子（大幅主卡 + 三个入口）。
 *
 * AI核心说明第 3 节："AI概览：顶部大玻璃主卡。显示 AI 名称、头像、一句描述，
 * 以及'能感知多少项 / 正在使用多少项 / 待确认多少项'等概览。"
 *
 * 这一页基本**只读**：不提供任何开关，改权限去「感知权限」那一页。
 * 唯一的两个例外（用户 m14237："ai 的名字和头像挪到 ai 概览那里改"）：点头像换图、点名字改名。
 *
 * ── 2026-11-07 换成标准件（用户 m03042）───────────────────────
 * 原话："它的 AI 概览点进去，那个是不还是原图标，没有同步纸片。"
 * 病根是这一页还带着迁移前那一套：`rounded-3xl` + `border-line` + `bg-chip` 的圆卡、
 * 24px 的 lucide 图标直接裸摆。现在：
 *   · 主卡用 `.k-cover`（跟 `.k-card` 同一套变量：1px 发丝线、8px 纸角、两层软纸影）
 *   · 三个入口换成 `.k-row`（工具页那种纸卡行）+ 32×32 的 `.k-tile` 装图标
 *   · 灰色说明统一 `.k-hint`
 * 塌陷动画（同一个头像、同一个名字连续缩进顶栏）一行没改，只换了外壳的材质。
 */
const ENTRIES: { to: string; label: string; hint: string; icon: LucideIcon }[] = [
  {
    to: "/permissions",
    label: "感知权限",
    hint: `${VISIBLE_PERMISSIONS.filter((permission) => permission.status !== "forbidden").length} 项能力，按 ${GROUPS.length} 组收着`,
    icon: ShieldCheck,
  },
  {
    to: "/worldbook",
    label: "怎么和你相处",
    hint: "给他的规矩 · 说话风格 · 思考引导",
    icon: BookOpen,
  },
  { to: "/memories", label: "他记得你什么", hint: "记忆库：列表 + 关系图", icon: Brain },
];

export function CoreView() {
  const settings = useApp((s) => s.settings);
  const patch = useApp((s) => s.patchSettings);
  /** 点名字才进编辑态：平时就是一行字，不占地方也不用一直显示输入框 */
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState("");
  const permissions = useApp((s) => s.settings.permissions);
  const memories = useApp((s) => s.memories);
  const aiName = resolveAiName(settings.aiName);

  // 跟权限页用**同一个**统计函数，免得两处数字对不上
  const { allow, ask, deny } = permissionSummary(permissions);
  const activeMemories = memories.filter((m) => isLive(m)).length;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PageHeader title="AI 概览" />

      <CollapsingIdentityLayout
        expandedHeight={320}
        compactAvatarSize={24}
        compactLeft={8}
        compactNameScale={0.62}
        headerClassName="mx-4"
        contentClassName="px-4 pb-24"
        identity={{
          avatar: (
            <FileButton
              ariaLabel="更换 AI 头像"
              accept="image/*"
              className="flex size-full items-center justify-center rounded-full"
              onPick={(files) => {
                const file = files[0];
                if (file) readImageFile(file, (url) => patch({ aiAvatar: url }));
              }}
            >
              {settings.aiAvatar ? (
                <img src={settings.aiAvatar} alt={aiName} className="size-full object-cover" />
              ) : (
                <Sparkles className="size-8" />
              )}
            </FileButton>
          ),
          name: (
            editingName ? (
              <input
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value.slice(0, 12))}
                onBlur={() => {
                  patch({ aiName: draftName.trim() });
                  setEditingName(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    patch({ aiName: draftName.trim() });
                    setEditingName(false);
                  }
                  if (e.key === "Escape") setEditingName(false);
                }}
                maxLength={12}
                size={Math.max(2, Math.min(12, (draftName || aiName).length))}
                aria-label="AI 名字"
                placeholder={aiName}
                className="min-w-0 bg-transparent text-center font-serif text-2xl outline-none placeholder:text-subtle"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDraftName(settings.aiName ?? "");
                  setEditingName(true);
                }}
                aria-label="改 AI 的名字"
                className="whitespace-nowrap text-center font-serif text-2xl"
              >
                {aiName}
              </button>
            )
          ),
          children: (
            <>
              <p className="k-hint">
                在 {settings.displayName || "你"} 的这个小世界里，陪你说话的那个
              </p>
              <div className="mt-[var(--k-s-4)] flex items-center justify-center gap-5">
                {[
                  { n: allow, label: "允许", tone: "" },
                  { n: ask, label: "需询问", tone: "warn" },
                  { n: deny, label: "已拒绝", tone: "muted" },
                ].map((it) => (
                  <div key={it.label} className="text-center">
                    <p className="k-num-lg" data-tone={it.tone || undefined}>
                      {it.n}
                    </p>
                    <p className="k-sect__title mt-1">{it.label}</p>
                  </div>
                ))}
              </div>
              <p className="k-hint mt-[var(--k-s-3)]">他现在记得 {activeMemories} 条关于你的事</p>
            </>
          ),
        }}
      >
        {/* 三个入口：跟工具页那排卡同一副骨架（.k-row + .k-tile） */}
        <section className="mt-5">
          <div className="k-sect">
            <p className="k-sect__title">往下看</p>
            <span className="k-sect__act">{String(ENTRIES.length).padStart(2, "0")}</span>
          </div>
          <div className="flex flex-col gap-2">
            {ENTRIES.map((it) => {
              const Icon = it.icon;
              return (
                <Link key={it.to} to={it.to} className="k-row">
                  <span className="k-tile" aria-hidden="true">
                    <Icon strokeWidth={1.6} />
                  </span>
                  <span className="k-row__body">
                    <span className="k-row__title">{it.label}</span>
                    <span className="k-row__meta">{it.hint}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-subtle" aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        </section>

        <p className="k-hint mt-6 px-1">点名字能改、点头像能换；其他设置点上面那三项进去改。</p>
      </CollapsingIdentityLayout>
    </div>
  );
}
