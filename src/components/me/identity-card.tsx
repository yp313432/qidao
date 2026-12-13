import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * 身份卡外壳：「我的」封面 与「AI 概览」主卡**共用同一个组件**。
 *
 * ── 为什么抽出来（隔天就要用）──────────────────────────────
 * 用户 m04868："这个头像是不是不对，怎么变这么小，2名字在头像下面不居中，看着会显歪，
 *              然后就是两个卡片用一样的就行，因为是一类，但是它两也算是个展示吧，
 *              可以弄个好看点的样式吗，给图我看看"
 * 我出了 `design/identity-card.html` 三版（A 藏书票 / B 票签 / C 压印章），他选 A。
 *
 * ── 两个已知病根，这次一起修掉了 ────────────────────────────
 * 1) 头像被我缩过头：结构 B 那轮把封面高度从 300 压到 210，顺手把头像 80 改成 72，
 *    比例就散了。现在统一 104（收起 28，跟塌陷动画对得上）。
 * 2) 名字显歪：原来名字和称呼符号（♀/♂/·）在**同一个 flex 行**里，居中的是两者之和，
 *    一宽一窄就把名字拽偏了。现在符号绝对定位挂到名字右边，不占布局宽度 → 名字永远在正中。
 *
 * ── 这里只有结构与材质，没有业务逻辑 ────────────────────────
 * 头像怎么换（FileButton + readImageFile）、名字怎么编辑（「我的」是常驻 input，
 * 「AI 概览」是点一下才变 input）、称呼怎么轮换 —— 都由页面传进来，
 * 因为两页的交互本来就不同（用户 m03042 / m14237 定过的）。
 * 塌陷动画也仍然由页面驱动：三个槽位拿到 ref 后自己写 style.transform，
 * 这一层只提供起点和内圈那道细线。
 */
export type IdentityCardRefs = {
  /** 纸卡本身（塌陷时整块淡出） */
  card: RefObject<HTMLDivElement | null>;
  /** 收进顶栏后浮上来的那一条（塌陷时淡入） */
  bar: RefObject<HTMLDivElement | null>;
  /** 头像槽位 */
  avatar: RefObject<HTMLSpanElement | null>;
  /** 名字槽位 */
  name: RefObject<HTMLSpanElement | null>;
  /** 说明块（副标题 / 数据行 / 记得几条） */
  copy: RefObject<HTMLDivElement | null>;
};

type Props = {
  refs: IdentityCardRefs;
  /** 头像展开尺寸：页面按它算水平落点，必须和页面里的 AV0 一致 */
  avatarSize: number;
  /** 名字槽位宽度：页面按它算水平落点，必须和页面里的 NAME_W 一致 */
  nameWidth: number;
  /** 右上角那行小字 */
  mark?: string;
  /** 头像（页面自己包 FileButton / Avatar） */
  avatar: ReactNode;
  /** 名字（页面自己决定是 input 还是可点文字） */
  name: ReactNode;
  /** 名字后面那颗称呼符号（可选） */
  gender?: ReactNode;
  /** 副标题 / 数据行 / 脚注 */
  children?: ReactNode;
};

export function IdentityCard({
  refs,
  avatarSize,
  nameWidth,
  mark = "EX LIBRIS · Yisle",
  avatar,
  name,
  gender,
  children,
}: Props) {
  return (
    <>
      <div ref={refs.card} className="k-idcard" />
      <div ref={refs.bar} className="k-idcard__bar" style={{ opacity: 0 }} />
      <p className="k-idcard__mark">{mark}</p>
      {/* 外层容器是 pointer-events: none（收起后不能挡住下面的入口），
          头像和名字要能点，各自顶回来 */}
      <span
        ref={refs.avatar}
        className="k-idcard__ava pointer-events-auto"
        style={{ width: avatarSize, height: avatarSize }}
      >
        {avatar}
      </span>
      <span
        ref={refs.name}
        className="k-idcard__name pointer-events-auto"
        style={{ width: nameWidth }}
      >
        <span className="k-idcard__namewrap">
          {name}
          {gender ? <span className="k-idcard__gender">{gender}</span> : null}
        </span>
      </span>
      <div ref={refs.copy} className="k-idcard__copy">
        {children}
      </div>
    </>
  );
}

export const IDENTITY_AVATAR_SIZE = 104;
const nameWidth = 240;
const compactHeight = 46;

function clampProgress(n: number) {
  return Math.max(0, Math.min(1, n));
}

function lerp(from: number, to: number, progress: number) {
  return from + (to - from) * progress;
}

export function CollapsingIdentityLayout({
  expandedHeight,
  compactAvatarSize,
  compactLeft,
  compactNameScale,
  headerClassName,
  contentClassName,
  scrollRef,
  identity,
  children,
}: {
  expandedHeight: number;
  compactAvatarSize: number;
  compactLeft: number;
  compactNameScale: number;
  headerClassName: string;
  contentClassName: string;
  scrollRef?: RefObject<HTMLDivElement | null>;
  identity: Omit<Props, "refs" | "avatarSize" | "nameWidth">;
  children: ReactNode;
}) {
  const headerRef = useRef<HTMLDivElement>(null);
  const innerScrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const avatar = useRef<HTMLSpanElement>(null);
  const name = useRef<HTMLSpanElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const listRef = scrollRef ?? innerScrollRef;
  const travel = expandedHeight - compactHeight;

  const update = useCallback((scrollTop: number) => {
    const header = headerRef.current;
    const content = contentRef.current;
    if (!header || !content) return;
    const progress = clampProgress(scrollTop / travel);
    const collapsed = travel * progress;
    const height = expandedHeight - collapsed;
    const width = header.clientWidth;

    header.style.height = `${height}px`;
    // Consume the first part of the scroll to shrink the header before moving the rows.
    content.style.paddingTop = `${collapsed}px`;
    if (card.current) card.current.style.opacity = String(1 - clampProgress(progress / .72));
    if (bar.current) bar.current.style.opacity = String(clampProgress((progress - .55) / .35));
    if (avatar.current) {
      const size = lerp(IDENTITY_AVATAR_SIZE, compactAvatarSize, progress);
      const x = lerp((width - IDENTITY_AVATAR_SIZE) / 2, compactLeft, progress);
      const y = Math.min(lerp(34, (compactHeight - compactAvatarSize) / 2, progress), Math.max(0, height - size - 4));
      avatar.current.style.transform = `translate(${x}px, ${y}px) scale(${size / IDENTITY_AVATAR_SIZE})`;
    }
    if (name.current) {
      const x = lerp((width - nameWidth) / 2, compactLeft + compactAvatarSize + 8, progress);
      const y = Math.min(lerp(154, compactHeight / 2 - 15, progress), Math.max(0, height - 26));
      name.current.style.transform = `translate(${x}px, ${y}px) scale(${lerp(1, compactNameScale, progress)})`;
      name.current.toggleAttribute("data-compact", progress > .5);
    }
    if (copy.current) copy.current.style.opacity = String(1 - clampProgress(progress / .34));
  }, [travel, expandedHeight, compactAvatarSize, compactLeft, compactNameScale]);

  useEffect(() => {
    const sync = () => update(listRef.current?.scrollTop ?? 0);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [listRef, update]);

  return (
    <>
      <div ref={headerRef} data-surface data-identity-header
        className={cn("pointer-events-none relative shrink-0 overflow-hidden", headerClassName)}
        style={{ height: expandedHeight }}>
        <IdentityCard {...identity} refs={{ card, bar, avatar, name, copy }}
          avatarSize={IDENTITY_AVATAR_SIZE} nameWidth={nameWidth} />
      </div>
      <div ref={listRef} data-identity-scroll className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        style={{ overflowAnchor: "none" }} onScroll={(event) => update(event.currentTarget.scrollTop)}>
        <div ref={contentRef} className={cn("flow-root", contentClassName)}
          style={{ minHeight: `calc(100% + ${travel}px)` }}>
          {children}
        </div>
      </div>
    </>
  );
}
