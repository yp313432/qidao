import { useMemo } from "react";
import { useApp } from "@/lib/store";
import { emotionVisibility } from "../../emotion-lifeform/lib/store";
import { constellations } from "./constellations";

export function useConstellations() {
  const memories = useApp(s => s.memories);
  const chats = useApp(s => s.conversations);
  const feelings = useApp(s => s.emotionEvents);
  return useMemo(() => {
    const privacy = emotionVisibility();
    const visible = (feelings ?? []).flatMap(e => {
      if (!e.turn || !privacy) return [];
      const { settings, corrections } = privacy;
      const correction = corrections["qidao:" + e.id];
      const primaryEmotion = correction?.primaryEmotion || e.primaryEmotion;
      if (correction?.hiddenPrimary || (!settings.intimacyEnabled && e.category === "intimacy") ||
          settings.hiddenLabels.includes(e.primaryEmotion) || settings.hiddenLabels.includes(primaryEmotion)) return [];
      return [{ ...e, primaryEmotion }];
    });
    return constellations(memories, chats, visible);
  }, [memories, chats, feelings]);
}
