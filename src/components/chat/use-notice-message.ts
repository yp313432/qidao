import { useEffect, type Dispatch, type SetStateAction } from "react";
import { useNavigate } from "@tanstack/react-router";

export function useNoticeMessage(
  id: string | undefined,
  hydrated: boolean,
  reveal: (id: string) => void,
  setFlashId: Dispatch<SetStateAction<string | null>>,
): void {
  const navigate = useNavigate();
  useEffect(() => {
    if (!id || !hydrated) return;
    reveal(id);
    let frame = 0;
    let timer = 0;
    const firstFrame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const message = document.getElementById(`msg-${id}`);
        message?.scrollIntoView({ block: "center" });
        if (message) setFlashId(id);
        timer = window.setTimeout(() => {
          setFlashId((current) => current === id ? null : current);
          void navigate({ to: "/", search: {}, replace: true });
        }, message ? 1700 : 0);
      });
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [id, hydrated, navigate, reveal, setFlashId]);
}
