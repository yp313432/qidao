import { KSwitch } from "@/components/ui-kit";
import { chatModeSettings } from "@/lib/chat-mode-settings";
import { useApp } from "@/lib/store";
import { SUMMARY_EARLY_TOKENS } from "@/lib/summary";
import { cn } from "@/lib/utils";

const BUDGET_STEPS = [2000, 4000, 6000, 8000, 12000, 16000, 24000, 32000, 48000, 64000, 96000];
const KEEP_STEPS = [4, 8, 12, 16, 24, 32, 40];
/* 摘要把「攒多少条」当触发（用户 m09621：「25 轮摘一次」= 50 条） */
const SUMMARY_EVERY_STEPS = [20, 30, 40, 50, 60, 80, 100, 150, 200];

const TOKEN_STEPS = [2000, 4000, 6000, 8000, 12000, 16000, 24000];

export function ContextPolicySettings({ story = false }: { story?: boolean }) {
  const settings = useApp((s) => chatModeSettings(s.settings, story));
  const patchStory = useApp((s) => s.patchStoryChat);
  const patchDaily = useApp((s) => s.patchSettings);
  const patch = story ? patchStory : patchDaily;
  const earlyTokens = settings.summaryEarlyTokens ?? SUMMARY_EARLY_TOKENS;
  return <>
    <Stepper label="输入预算" hint="含设定和聊天历史" value={`${settings.contextBudget} tokens`}
      onPrev={() => patch({ contextBudget: step(BUDGET_STEPS, settings.contextBudget, -1) })}
      onNext={() => patch({ contextBudget: step(BUDGET_STEPS, settings.contextBudget, 1) })} />
    <Stepper label="优先保留原文" value={`${settings.keepRecent} 条`}
      onPrev={() => patch({ keepRecent: step(KEEP_STEPS, settings.keepRecent, -1) })}
      onNext={() => patch({ keepRecent: step(KEEP_STEPS, settings.keepRecent, 1) })} />
    <div className="flex items-center justify-between gap-3 py-3">
      <div className="k-row__body">
        <p className="k-row__title">自动摘要</p>
        <p className="k-row__meta">上下文快满时可提前整理</p>
      </div>
      <KSwitch checked={settings.autoCompact} onChange={(autoCompact) => patch({ autoCompact })} label="自动摘要" />
    </div>
    {settings.autoCompact && <>
      <Stepper label="摘要条数阈值" value={`${settings.summaryEvery ?? 50} 条`}
        onPrev={() => patch({ summaryEvery: step(SUMMARY_EVERY_STEPS, settings.summaryEvery ?? 50, -1) })}
        onNext={() => patch({ summaryEvery: step(SUMMARY_EVERY_STEPS, settings.summaryEvery ?? 50, 1) })} />
      <Stepper label="摘要 token 阈值" value={`${earlyTokens} tokens`}
        onPrev={() => patch({ summaryEarlyTokens: step(TOKEN_STEPS, earlyTokens, -1) })}
        onNext={() => patch({ summaryEarlyTokens: step(TOKEN_STEPS, earlyTokens, 1) })} />
    </>}
    {story && <div className="flex items-center justify-between gap-3 py-3">
      <div className="k-row__body">
        <p className="k-row__title">检索旧剧情</p>
        <p className="k-row__meta">从同一分支查找相关记忆和摘要</p>
      </div>
      <KSwitch checked={settings.recallEnabled !== false} onChange={(recallEnabled) => patch({ recallEnabled })} label="检索旧剧情" />
    </div>}
  </>;
}

function step(steps: number[], current: number, dir: number): number {
  const i = steps.indexOf(current);
  if (i < 0) {
    // 不在档位里：找最接近的
    const sorted = [...steps].sort((a, b) => a - b);
    const next = sorted.find((s) => (dir > 0 ? s > current : s < current));
    return next ?? current;
  }
  const j = Math.min(steps.length - 1, Math.max(0, i + dir));
  return steps[j]!;
}

function Stepper({
  label,
  hint,
  value,
  onPrev,
  onNext,
  disabled,
}: {
  label: string;
  /** 一句补充。留空不渲染 —— 能看懂的项不再挂解释。 */
  hint?: string;
  value: string;
  onPrev: () => void;
  onNext: () => void;
  disabled?: boolean;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-3 py-3", disabled && "opacity-50")}>
      <div className="k-row__body">
        <p className="k-row__title">{label}</p>
        {hint ? <p className="k-row__meta">{hint}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          aria-label={`${label} 减少`}
          disabled={disabled}
          onClick={onPrev}
          className="k-btn k-btn--icon"
        >
          −
        </button>
        <span className="min-w-14 whitespace-nowrap text-center text-xs sm:min-w-20">{value}</span>
        <button
          type="button"
          aria-label={`${label} 增加`}
          disabled={disabled}
          onClick={onNext}
          className="k-btn k-btn--icon"
        >
          ＋
        </button>
      </div>
    </div>
  );
}

