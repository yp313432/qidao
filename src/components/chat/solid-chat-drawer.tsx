import { KButton } from "@/components/ui-kit";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, Ellipsis, Pin, Plus, RotateCcw, Settings, X } from "lucide-react";
import { CrabPixels } from "@/components/pet/crab-pixels";
import { Avatar } from "@/components/shared/avatar";
import { useDismissable } from "@/lib/dismiss-stack";
import { splashMotionEnabled } from "@/lib/splash-gate";
import { useApp } from "@/lib/store";
import { activeStory, inConversationScope, inStoryWindow } from "@/lib/story";
import { formatDay } from "@/lib/utils";
import { SolidChatRipple } from "./solid-chat-ripple";

const entries = [
  { id: "chat", label: "对话", script: "Chat" },
  { id: "moments", label: "动态", to: "/play/space" },
  { id: "music", label: "音乐", to: "/play/listen" },
  { id: "tools", label: "工具", script: "Tools", to: "/tools" },
  { id: "workspace", label: "工作区", to: "/workspace" },
  { id: "garden", label: "花园", to: "/play/garden" },
  { id: "year", label: "岁序", to: "/play/tools" },
  { id: "study", label: "学习", to: "/play/learn" },
  { id: "pet", label: "桌宠", to: "/pet" },
  { id: "plugins", label: "插件", script: "Plugins", to: "/play/plugins" },
] as const;

export type DrawerPage = "entries" | "conversations";

export function SolidChatDrawer({
  page,
  onPage,
  onClose,
  onNewChat,
  setRowMenu,
}: {
  page: DrawerPage;
  onPage: (page: DrawerPage) => void;
  onClose: () => void;
  onNewChat: () => void;
  setRowMenu: (id: string | null) => void;
}) {
  const settings = useApp((state) => state.settings);
  const story = useApp(activeStory);
  const navigate = useNavigate();
  const back = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const firstPage = useRef(true);
  const pending = useRef<number | undefined>(undefined);
  const [pressed, setPressed] = useState<string | null>(null);
  const list = page === "conversations";

  function goBack() {
    window.clearTimeout(pending.current);
    pending.current = undefined;
    setPressed(null);
    onPage("entries");
  }

  useDismissable(true, onClose);
  useDismissable(list, goBack);

  useEffect(() => {
    if (list) back.current?.focus({ preventScroll: true });
    else (firstPage.current ? close : entry).current?.focus({ preventScroll: true });
    firstPage.current = false;
  }, [list]);

  useEffect(() => () => window.clearTimeout(pending.current), []);

  function select(id: string, finish: () => void, ms = 320) {
    if (pending.current !== undefined) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!splashMotionEnabled(settings.motion, reduced)) {
      finish();
      return;
    }
    setPressed(id);
    pending.current = window.setTimeout(() => {
      pending.current = undefined;
      setPressed(null);
      finish();
    }, ms);
  }

  return (
    <div className="fixed inset-0 z-50">
      {!list && <button type="button" className="solid-drawer-shade" aria-label="关闭侧栏" tabIndex={-1} onClick={onClose} />}
      <aside
        className={list ? "solid-drawer solid-drawer--list" : "solid-drawer solid-drawer--water"}
        role="dialog"
        aria-modal="true"
        aria-label={list ? "对话列表" : "侧栏"}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          if (list) goBack();
          else onClose();
        }}
      >
        {list ? (
          <ConversationPage onBack={goBack} back={back} pressed={pressed} onClose={onClose} onNewChat={onNewChat} select={select} setRowMenu={setRowMenu} />
        ) : (
          <>
            <SolidChatRipple />
            <button ref={close} type="button" aria-label="关闭侧栏" className="solid-drawer-close" onClick={onClose}>
              <X size={21} strokeWidth={1.6} aria-hidden="true" />
            </button>
            <div className="solid-drawer-scroll">
              <nav className="solid-drawer-water" aria-label="侧栏入口">
                {entries.map((item) => {
                  const script = "script" in item ? item.script : undefined;
                  const art = script ? null : (
                    <span className="solid-drawer-object" aria-hidden="true">
                      {item.id === "pet" ? <CrabPixels size={48} reduced /> : <span className="solid-drawer-sprite" />}
                    </span>
                  );
                  const contents = (
                    <>
                      {art}
                      <span className="solid-drawer-label" lang={script ? "en" : undefined}>{script ?? item.label}</span>
                    </>
                  );
                  const entryProps = {
                    className: "solid-drawer-float",
                    "data-entry": item.id,
                    "data-script": script ? "" : undefined,
                    "data-landing": pressed === item.id ? "" : undefined,
                    "aria-label": script ? `${script} · ${item.label}` : undefined,
                    "aria-current": (pressed === item.id || (!pressed && item.id === "chat")) ? "page" as const : undefined,
                  };
                  if ("to" in item) {
                    return (
                      <Link
                        key={item.id}
                        to={item.to}
                        {...entryProps}
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                          event.preventDefault();
                          select(item.id, () => {
                            onClose();
                            void navigate({ to: item.to });
                          });
                        }}
                      >
                        {contents}
                      </Link>
                    );
                  }
                  return (
                    <button key={item.id} ref={entry} type="button" {...entryProps} onClick={() => select(item.id, () => onPage("conversations"))}>
                      {contents}
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="solid-drawer-footer">
              <Link to="/me" aria-label="设置" className="solid-drawer-profile" onClick={onClose}>
                <Avatar role="user" size={36} />
                <span>{settings.displayName}</span>
                <Settings size={15} strokeWidth={1.5} aria-hidden="true" />
              </Link>
              <button type="button" className="solid-drawer-add" aria-label={story ? "开启剧情" : "新建对话"} onClick={onNewChat}>
                <Plus size={22} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function ConversationPage({
  onBack, back, pressed, onClose, onNewChat, select, setRowMenu,
}: {
  onBack: () => void;
  back: RefObject<HTMLButtonElement | null>;
  pressed: string | null;
  onClose: () => void;
  onNewChat: () => void;
  select: (id: string, finish: () => void, ms?: number) => void;
  setRowMenu: (id: string | null) => void;
}) {
  const conversations = useApp((s) => s.conversations);
  const activeId = useApp((s) => s.activeId);
  const windowId = conversations.find((chat) => chat.id === activeId)?.storyWindow?.id;
  const story = useApp(activeStory);
  const rows = conversations.filter((c) => story ? inStoryWindow(c, story.id, windowId) : inConversationScope(c))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  const [replay, setReplay] = useState(0);
  const current = pressed ?? activeId;

  return (
    <>
      <header className="solid-chat-list-head">
        <button type="button" ref={back} aria-label="返回侧栏" onClick={onBack}>
          <ChevronLeft size={24} strokeWidth={1.6} aria-hidden="true" />
        </button>
        <h2 key={replay} className="solid-chat-list-title" data-motion-replay={replay ? "" : undefined}>{story ? "章节" : "Chat"}</h2>
        <KButton variant="primary" type="button" onClick={onNewChat}>
          <Plus size={17} aria-hidden="true" />{story ? "开启剧情" : "新对话"}
        </KButton>
      </header>
      <div className="solid-chat-list-actions">
        <KButton type="button" onClick={() => setReplay((n) => n + 1)}>
          <RotateCcw size={13} aria-hidden="true" />重播动效
        </KButton>
      </div>
      <div className="solid-chat-list-scroll">
        <ul key={replay} className="solid-chat-list" data-motion-replay={replay ? "" : undefined}>
          {!rows.length && <li className="solid-chat-list-empty">还没有保存的对话</li>}
          {rows.map((c, i) => (
            <li
              className="solid-chat-list-row"
              key={c.id}
              style={{ "--row-index": Math.min(i, 5) } as CSSProperties}
              data-current={current === c.id ? "" : undefined}
              data-landing={pressed === c.id ? "" : undefined}
            >
              <button
                type="button"
                className="solid-chat-list-choice"
                aria-current={current === c.id ? "true" : undefined}
                onClick={() => select(c.id, () => {
                  useApp.getState().setActive(c.id);
                  onClose();
                }, 480)}
              >
                <span className="solid-chat-list-avatar" aria-hidden="true">
                  {Array.from(c.title.trim())[0] || "信"}
                </span>
                <span className="solid-chat-list-copy">
                  <strong>{c.title}</strong>
                  <small>{c.messages.at(-1)?.content.trim() || (c.messages.length ? "有一条消息" : "还没有消息")}</small>
                </span>
                {c.pinned && <Pin size={12} aria-label="已置顶" />}
                <time dateTime={new Date(c.updatedAt).toISOString()}>{formatDay(c.updatedAt)}</time>
              </button>
              <button type="button" className="solid-chat-list-more" aria-label={`${c.title}的更多操作`} onClick={() => setRowMenu(c.id)}>
                <Ellipsis size={18} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
