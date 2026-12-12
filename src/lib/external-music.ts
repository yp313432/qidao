import { nativeSense, type MediaPlayback, type MediaPlaybackReading } from "@/lib/sense-bridge";

export async function readExternalMusic(): Promise<MediaPlaybackReading> {
  const native = await nativeSense();
  if (!native) return { status: "unavailable" };

  // 原生读取限时，音乐状态暂时拿不到时也能继续聊天。
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      native.api.mediaPlayback(),
      new Promise<MediaPlaybackReading>((resolve) => {
        timer = setTimeout(() => resolve({ status: "unavailable" }), 500);
      }),
    ]);
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function externalMusicLabel(track: MediaPlayback): string {
  const title = track.title.replace(/\s+/g, " ").trim().slice(0, 120);
  const artist = track.artist?.replace(/\s+/g, " ").trim().slice(0, 80);
  const state = { playing: "播放中", paused: "已暂停", buffering: "缓冲中" }[track.state];
  const position = track.positionMs === undefined ? undefined : clock(track.positionMs);
  const duration = track.durationMs === undefined ? undefined : clock(track.durationMs);
  const progress = position && (duration ? `${position} / ${duration}` : position);
  return `${track.app} · 《${title}》${artist ? ` · ${artist}` : ""} · ${state}${progress ? ` · ${progress}` : ""}`;
}
