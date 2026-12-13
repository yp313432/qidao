import { BookHeart, Mail, NotebookPen } from "lucide-react";
import { GlassDirectoryEntry } from "@/components/play/glass-directory-entry";
import { SceneBackdrop } from "@/components/shell/background-layer";
import { PlayHeader } from "@/components/views/play-header";
import { useApp } from "@/lib/store";
import { SolidSpaceHome } from "@/components/play/solid-space-home";
import { isSolid } from "@/lib/material";

/**
 * 动态空间 —— 现在是**目录**，不是三个页签。
 *
 * ── 为什么改（2026-10，用户定的）──────────────────────────────────
 * 用户："动态/日记/信 做成插件二级页，点「动态」进朋友圈。"
 * 所以原来那一排页签拆成了三张**整页铺满的二级页**：
 *
 *   动态  → /play/space/moments  朋友圈（发一条、点赞、评论）
 *   日记  → /play/space/diary    日记时间轴
 *   信    → /play/space/letters  拆信（里面跟原来一模一样）
 *
 * 层级关系写在 `lib/nav-tree.ts` 一处（三页的上一级都是这一页），
 * 所以页内返回钮和安卓系统返回键都自动回到这里 —— 不用手写返回目标。
 *
 * 样式照 §3.1「入口卡」那套（图标 + 标题 + 一行小字 + 箭头），
 * 跟插件目录 / 小日子是同一份写法，不新造第五套。
 */
export function SpaceView() {
  const settings = useApp((s) => s.settings);
  const moments = useApp((s) => s.moments);
  const diary = useApp((s) => s.diary);
  const letters = useApp((s) => s.letters);
  const solidPaper = isSolid(settings);

  if (solidPaper) return <SolidSpaceHome />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SceneBackdrop image={settings.diaryImage} />
      <PlayHeader title="动态空间" />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <p className="directory-caption text-center text-[10px] tracking-[0.28em] text-subtle uppercase">
          How are you feeling, right now
        </p>
        <p className="mt-2 px-2 text-center text-[12px] leading-5 text-muted">
          写下来的都留在这里。
        </p>

        <ul className="mt-4 space-y-2.5">
          <GlassDirectoryEntry
            to="/play/space/moments"
            title="动态"
            hint={moments.length > 0 ? `朋友圈 · ${moments.length} 条` : "朋友圈：发一条、点赞、评论"}
            icon={BookHeart}
          />
          <GlassDirectoryEntry
            to="/play/space/diary"
            title="日记"
            hint={diary.length > 0 ? `共 ${diary.length} 篇` : "一天至少给自己留一篇"}
            icon={NotebookPen}
          />
          <GlassDirectoryEntry
            to="/play/space/letters"
            title="信"
            hint={letters.length > 0 ? `共 ${letters.length} 封` : "他写给你的信"}
            icon={Mail}
          />
        </ul>

        <p className="directory-caption mt-10 text-center text-[10px] tracking-[0.28em] text-subtle uppercase">
          One thing at a time
        </p>
      </div>
    </div>
  );
}
