import type { ChatModeSettings, Settings } from "./types";

export function copyChatModeSettings(settings: ChatModeSettings): ChatModeSettings {
  const { contextBudget, keepRecent, autoCompact, summaryEvery, summaryEarlyTokens, compactAt, recallEnabled,
    segmentReply, segmentMaxParts, segmentMaxSentences, segmentDelayMs, segmentSmartDelay, segmentPacing, segmentCharDelayMs } = settings;
  return { contextBudget, keepRecent, autoCompact, summaryEvery, summaryEarlyTokens, compactAt, recallEnabled,
    segmentReply, segmentMaxParts, segmentMaxSentences, segmentDelayMs, segmentSmartDelay, segmentPacing, segmentCharDelayMs };
}

export function chatModeSettings(settings: Settings, story = false): ChatModeSettings {
  return story ? settings.storyChat ?? settings : settings;
}

export function modeHistoryOptions(settings: Settings, story: boolean) {
  const { contextBudget, keepRecent, autoCompact, compactAt } = chatModeSettings(settings, story);
  return { budget: contextBudget, keepRecent, autoCompact, compactAt };
}
