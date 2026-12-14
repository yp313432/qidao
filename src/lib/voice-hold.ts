// Distance in CSS pixels: enough to avoid accidental drift, but reachable one-handed.
export const VOICE_CANCEL_DISTANCE = 44;
export const VOICE_MIN_HOLD_MS = 200;

export function voiceHoldCancels(originY: number, currentY: number, cancelBandBottom?: number) {
  const aboveButton = originY - currentY;
  return aboveButton >= VOICE_CANCEL_DISTANCE
    || (aboveButton >= 24 && cancelBandBottom !== undefined && currentY <= cancelBandBottom);
}

export function voiceHoldSends(startedAt: number, releasedAt: number, cancel: boolean, recordingReady: boolean) {
  return recordingReady && !cancel && releasedAt - startedAt >= VOICE_MIN_HOLD_MS;
}
