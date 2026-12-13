import type { ChatModeSettings, Settings } from "./types";
import { DEFAULT_CHAT_BUDGET } from "./summary.ts";

export function copyChatModeSettings(settings: ChatModeSettings): ChatModeSettings {
  const { contextBudget, keepRecent, autoCompact, summaryEarlyTokens, compactAt, recallEnabled,
    segmentReply, segmentMaxParts, segmentMaxSentences, segmentDelayMs, segmentSmartDelay, segmentPacing, segmentCharDelayMs } = settings;
  return { contextBudget, keepRecent, autoCompact, summaryEarlyTokens, compactAt, recallEnabled,
    segmentReply, segmentMaxParts, segmentMaxSentences, segmentDelayMs, segmentSmartDelay, segmentPacing, segmentCharDelayMs };
}

export function chatModeSettings(settings: Settings, story = false): ChatModeSettings {
  return story ? settings.storyChat ?? settings : settings;
}

export function modeHistoryOptions(settings: Settings, story: boolean) {
  const { contextBudget, keepRecent, autoCompact } = chatModeSettings(settings, story);
  return { budget: contextBudget, keepRecent, autoCompact, compactAt: 100 };
}

export function migrateContextSettings<T extends Partial<ChatModeSettings>>(saved: T & { summaryEvery?: number }): T {
  const { summaryEvery, ...settings } = saved;
  if (summaryEvery === 50 && settings.contextBudget === 32000 && settings.summaryEarlyTokens === undefined) {
    settings.contextBudget = DEFAULT_CHAT_BUDGET;
  }
  return settings as T;
}
