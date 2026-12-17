import { isSolid } from "@/lib/material";
import { useEffect } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  Bell,
  Brain,
  Code2,
  Layers,
  Package,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Mic,
  Palette,
  ShieldCheck,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useApp } from "@/lib/store";
import { readImageFile } from "@/lib/image-file";
import { Avatar } from "@/components/shared/avatar";
import { FileButton } from "@/components/shared/file-button";
import { APP_NAME, BUILD_TAG } from "@/lib/branding";
import { requestDrawer } from "@/lib/drawer-request";
import { registerPageHeader } from "@/lib/header-registry";
import { materialOf } from "@/lib/material";
import { useScrollMemory } from "@/lib/ux";
import { CollapsingIdentityLayout, IDENTITY_AVATAR_SIZE } from "./identity-card";

type Entry = { to: string; label: string; hint: string; icon: LucideIcon };

/**
 * 称呼轮换表：首页名字后面那颗符号，点一下换一个（不说 → 用「她」→ 用「他」）。
 *
 * 用户 m03042："点头像咱们就换头像，然后点名字那咱们就换名字，然后名字后面
 * 跟着一个性别的那个符号就行" —— 所以称呼不再单独排一行按钮，也不再单独占一页的位置。
 */
const GENDER_CYCLE = [
  { value: "", symbol: "·", hint: "不说" },
  { value: "女", symbol: "♀", hint: "用「她」" },
  { value: "男", symbol: "♂", hint: "用「他」" },
] as const;

const GROUPS: { title: string; entries: Entry[] }[] = [
  {
    title: "日常",
    entries: [
      { to: "/core", label: "AI 概览", hint: "他是谁 · 能知道什么 · 记得你什么", icon: Sparkles },
      { to: "/profile", label: "账号与资料", hint: "认识的日子", icon: UserRound },
      { to: "/space", label: "外观", hint: "材质 · 气泡 · 字体 · 背景", icon: Palette },
      { to: "/chat-settings", label: "对话", hint: "引用 · 分句 · 表情包", icon: MessageCircle },
      { to: "/notify", label: "主动与通知", hint: "通知 · 前台主动回应 · 自主活动", icon: Bell },
      { to: "/voice-settings", label: "语音", hint: "声音 · 语速 · 朗读 · 转文字", icon: Mic },
    ],
  },
  {
    title: "模型与记忆",
    entries: [
      { to: "/model-supply", label: "模型供应", hint: "自定义上游 · 订阅", icon: Package },
      { to: "/connection-checks", label: "环境和检测", hint: "网络环境 · 中转站质量检测 · 工具调用检测", icon: Activity },
      { to: "/memory", label: "上下文管理", hint: "用量 · 上下文预估 · 摘要预算", icon: Layers },
      { to: "/memory-settings", label: "记忆与摘要", hint: "回忆检索 · 本地模型 · 摘要", icon: Brain },
    ],
  },
  {
    title: "数据与维护",
    entries: [
      { to: "/privacy", label: "隐私与数据", hint: "备份 · 存储方式 · 本机占用", icon: ShieldCheck },
      { to: "/env", label: "开发自检", hint: "环境自检", icon: Code2 },
    ],
  },
];

export function MeHub() {
  const patch = useApp((s) => s.patchSettings);
  const settings = useApp((s) => s.settings);
  const scrollRef = useScrollMemory("me");
  /** 液态：这一页自己画那颗行内返回箭头（见下面标题块）。 */
  const liquid = useApp((s) => materialOf(s.settings) === "liquid");
  // 有页头就不让 app-shell 再补兜底箭头（否则一页两颗）；两主题都一样（2026-11-18）
  useEffect(() => registerPageHeader(), []);
  /** 称呼在轮换表里的位置（空的/认不出来的都算第 0 个「不说」） */
  const genderIndex = Math.max(
    0,
    GENDER_CYCLE.findIndex((g) => g.value === (settings.userGender ?? "")),
  );

  const paper = isSolid(settings);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="me-title shrink-0 px-5 inset-top-100 pb-1">
        {!paper && <p className="text-xs tracking-wide text-muted">账号与系统</p>}
        <div className="mt-1 flex items-center gap-3">
          <Link
            to="/"
            aria-label="返回对话"
            className={
              liquid ? "lq-back lq-back--inline" : "flex size-9 shrink-0 items-center justify-center"
            }
            onClick={() => requestDrawer()}
          >
            <ChevronLeft className={liquid ? undefined : "size-6"} strokeWidth={liquid ? 1.5 : 1.6} />
          </Link>
          <h1 className="font-serif text-2xl font-medium">我的</h1>
        </div>
      </div>

      <CollapsingIdentityLayout
        expandedHeight={204}
        compactAvatarSize={28}
        compactLeft={16}
        compactNameScale={0.58}
        headerClassName={paper ? "mx-4 mt-3 settings-envelope" : "mx-4 mt-3"}
        contentClassName="pb-above-nav"
        scrollRef={scrollRef}
        identity={{
          mark: paper ? "Ex Libris · Yisle" : undefined,
          avatar: (
            <FileButton
              ariaLabel="更换我的头像"
              accept="image/*"
              className="flex size-full items-center justify-center rounded-full"
              onPick={(files) => {
                const file = files[0];
                if (file) readImageFile(file, (url) => patch({ userAvatar: url }));
              }}
            >
              <Avatar role="user" size={IDENTITY_AVATAR_SIZE} />
            </FileButton>
          ),
          name: (
            <input
              value={settings.displayName}
              onChange={(e) => patch({ displayName: e.target.value.slice(0, 24) })}
              placeholder="你的名字"
              aria-label="显示名"
              maxLength={24}
              /* size 跟着字数走：宽度收在文字上，称呼符号才贴得住名字 */
              size={Math.min(24, Math.max(2, (settings.displayName || "你的名字").length))}
              className="min-w-0 bg-transparent text-center font-serif text-2xl outline-none placeholder:text-subtle"
            />
          ),
          gender: (
            /*
             * 称呼就在名字后面那颗符号上（用户 m03042："名字后面跟着一个性别的那个符号就行"）。
             * 点一下轮换：不说 → 用「她」→ 用「他」→ 不说。
             * 位置由 `.k-idcard__gender` 绝对定位到名字右边 8px 外，**不参与居中**。
             */
            <button
              type="button"
              className="k-gender"
              data-on={settings.userGender ? "true" : undefined}
              aria-label={`他怎么称呼你：${GENDER_CYCLE[genderIndex].hint}（点一下换下一个）`}
              title={GENDER_CYCLE[genderIndex].hint}
              onClick={() =>
                patch({
                  userGender: GENDER_CYCLE[(genderIndex + 1) % GENDER_CYCLE.length].value,
                })
              }
            >
              {GENDER_CYCLE[genderIndex].symbol}
            </button>
          ),
        }}
      >
        {!paper && (
          <p className="mt-2 px-5 text-center text-subtle text-xs">
            {settings.userAvatar ? "点头像可以换一张" : "点头像上传一张"} · 点名字可以改 ·
            名字后面那颗是称呼
          </p>
        )}

        <div className="mt-5 flex flex-col gap-6 px-5">
          {GROUPS.map((group) => (
            <section key={group.title} className="flex flex-col gap-2">
              <div className="k-sect">
                <p className="k-sect__title">{group.title}</p>
                {!paper && <span className="k-sect__act">{String(group.entries.length).padStart(2, "0")}</span>}
              </div>
              <nav className={paper ? "paper-settings-list" : "flex flex-col gap-2"} aria-label={group.title}>
                {group.entries.map((entry) => {
                  const Icon = entry.icon;
                  return (
                    <Link key={entry.to} to={entry.to} className="k-row">
                      <span className="k-tile" aria-hidden="true">
                        <Icon strokeWidth={1.6} />
                      </span>
                      <span className="k-row__body">
                        <span className="k-row__title">{entry.label}</span>
                        <span className="k-row__meta">{entry.hint}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-subtle" aria-hidden="true" />
                    </Link>
                  );
                })}
              </nav>
            </section>
          ))}
        </div>

        <div className="px-5 py-8 text-center text-[12px] text-subtle">
          {APP_NAME} · 思考链保存在这台设备 · {BUILD_TAG}
        </div>
      </CollapsingIdentityLayout>
    </div>
  );
}
