import { useCallback, useEffect, useState } from "react";
import { App } from "@capacitor/app";
import { useNavigate } from "@tanstack/react-router";
import { subscribeChatNotice, type ChatNotice } from "@/lib/inapp-notice";
import { useApp } from "@/lib/store";
import { materialOf } from "@/lib/material";
import { capsuleOverlayAvailable, parseMessageCapsuleLink, type MessageCapsuleTarget } from "@/lib/message-capsule";

export function ChatNoticeBanner() {
  const [notice, setNotice] = useState<ChatNotice | null>(null);
  const [target, setTarget] = useState<MessageCapsuleTarget>();
  const navigate = useNavigate();
  const hydrated = useApp((s) => s.hydrated);
  const liquid = useApp((s) => materialOf(s.settings) === "liquid");

  useEffect(() => {
    const unsubscribe = subscribeChatNotice(setNotice);
    const onHide = () => { if (document.hidden) setNotice(null); };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!capsuleOverlayAvailable()) return;
    let disposed = false;
    const onUrl = (url?: string) => {
      const parsed = url && parseMessageCapsuleLink(url);
      if (!disposed && parsed) setTarget(parsed);
    };
    const listener = App.addListener("appUrlOpen", ({ url }) => onUrl(url));
    void App.getLaunchUrl().then((launch) => onUrl(launch?.url)).catch(() => {});
    return () => {
      disposed = true;
      void listener.then((handle) => handle.remove()).catch(() => {});
    };
  }, []);

  const goToMessage = useCallback(({ conversationId, messageId }: MessageCapsuleTarget) => {
    const state = useApp.getState();
    if (!state.conversations.some((c) => c.id === conversationId)) return;
    state.setActive(conversationId);
    void navigate({ to: "/", search: { notice: messageId } });
  }, [navigate]);

  useEffect(() => {
    if (!hydrated || !target) return;
    goToMessage(target);
    setTarget(undefined);
  }, [goToMessage, hydrated, target]);

  if (!notice) return null;

  return (
    <div className="k-message-capsule-frame" role="status">
      <button
        key={notice.id}
        type="button"
        className="k-message-capsule"
        data-liquid={liquid}
        onClick={() => {
          setNotice(null);
          goToMessage(notice);
        }}
      >
        <span className="k-message-capsule__avatar" aria-hidden="true">
          {notice.avatar ? <img src={notice.avatar} alt="" /> : notice.name.slice(0, 1)}
        </span>
        <span className="k-message-capsule__text">
          <strong>{notice.name}</strong>
          <span>{notice.body}</span>
        </span>
      </button>
    </div>
  );
}
