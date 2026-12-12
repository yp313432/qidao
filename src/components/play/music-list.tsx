import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Disc3, Headphones, Link2, Plus, Trash2 } from "lucide-react";
import { MusicRecordBackdrop } from "@/components/play/music-record-backdrop";
import { PlayHeader } from "@/components/views/play-header";
import { externalMusicLabel, readExternalMusic } from "@/lib/external-music";
import { kindLabel } from "@/lib/music-embed";
import { isSolid } from "@/lib/material";
import { isNativeApp } from "@/lib/platform";
import { usePlayer } from "@/lib/player";
import { openSenseSettings, type MediaPlaybackReading } from "@/lib/sense-bridge";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

const MUSIC_CHECK_STATUS = {
  initial: "在网易云或 QQ 音乐听歌时，可以识别当前曲目。",
  ready: "暂时没读到歌曲。先在网易云或 QQ 音乐播放一首，再点识别。",
  permission: "开启系统的通知使用权后，再点识别。",
  disabled: "手机音乐识别已关闭。",
  unavailable: "暂时读不到系统播放状态，请稍后再试。",
};

function ExternalMusicCheck({ liquid }: { liquid: boolean }) {
  const [reading, setReading] = useState<MediaPlaybackReading>();
  const [busy, setBusy] = useState(false);

  async function checkPlayback() {
    setBusy(true);
    setReading(await readExternalMusic());
    setBusy(false);
  }

  const status = reading?.status === "ready" && reading.track
    ? externalMusicLabel(reading.track)
    : MUSIC_CHECK_STATUS[reading?.status ?? "initial"];

  return (
    <section className={cn("music-list-row mb-4 rounded-3xl border border-line p-3", liquid ? "lq-glass" : "bg-surface")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">手机正在播放</h2>
        <button type="button" className="k-btn" disabled={busy} onClick={() => void checkPlayback()}>
          {busy ? "识别中…" : "识别"}
        </button>
      </div>
      <p className="mt-1 break-words text-xs text-muted" role="status">{status}</p>
      {reading?.status === "permission" && (
        <button type="button" className="k-btn mt-2" onClick={() => void openSenseSettings("notifications")}>
          打开通知设置
        </button>
      )}
      {reading?.status === "disabled" && (
        <Link to="/permissions" className="k-btn mt-2">去 AI 权限设置</Link>
      )}
    </section>
  );
}

/**
 * 第 2 层：音乐列表。
 *
 * 本地的和外链的**排在一起**，点谁就放谁，然后进播放页。
 * 加歌收进右上角的「＋」后面的单独一页，列表本身只负责「选」。
 */
export function MusicListView() {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const motion = useApp((s) => s.settings.motion);
  const tracks = usePlayer((s) => s.tracks);
  const currentId = usePlayer((s) => s.currentId);
  const playing = usePlayer((s) => s.playing);
  const embeds = useApp((s) => s.musicEmbeds);
  const currentEmbedId = useApp((s) => s.currentEmbedId);
  // 液态：音乐列表是**二级列表**（一级「音乐」点进来），条目换成玻璃片
  const solid = useApp((s) => isSolid(s.settings));
  const liquid = !solid;
  const navigate = useNavigate();

  function openLocal(id: string) {
    useApp.getState().setCurrentEmbed(null);
    usePlayer.getState().play(id);
    void navigate({ to: "/play/player" });
  }

  function openEmbed(id: string) {
    usePlayer.getState().pause();
    useApp.getState().setCurrentEmbed(id);
    void navigate({ to: "/play/player" });
  }

  const empty = tracks.length === 0 && embeds.length === 0;

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", solid && "paper-directory music-paper")}>
      {solid && <MusicRecordBackdrop animated={motion !== "off"} />}
      <PlayHeader
        title="音乐"
        extra={
          <Link to="/play/add" aria-label="添加音乐" className="k-add-action">
            <Plus className="size-6" strokeWidth={2} />
          </Link>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-above-nav">
        {isNativeApp() && <ExternalMusicCheck liquid={liquid} />}
        {empty && (
          <div className="music-list-empty mt-6 rounded-3xl border border-line bg-surface px-6 py-12 text-center">
            <Headphones className="mx-auto size-8 text-muted" strokeWidth={1.5} />
            <p className="mt-4 text-[15px] font-medium">还没有添加音乐</p>
            <p className="mt-2 text-[13px] leading-6 text-muted">
              点右上角的 <span className="text-accent">＋</span>
              <br />
              导入本地文件，或者粘贴网易云 / QQ音乐 / Spotify 的链接
            </p>
          </div>
        )}

        {tracks.length > 0 && (
          <>
            <p className="mb-2 px-1 text-[12px] tracking-wide text-muted">
              本地 · {tracks.length} 首
            </p>
            <ul className="space-y-2">
              {tracks.map((t) => {
                const active = t.id === currentId && !currentEmbedId;
                return (
                  <li key={t.id}>
                    <div
                      className={cn(
                        "music-list-row flex items-center gap-1 overflow-hidden rounded-3xl border border-line pr-1 transition-colors",
                        liquid ? "lq-glass" : active ? "glass-active" : "bg-surface",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => openLocal(t.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                      >
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-chip text-accent">
                          <Disc3 className={cn("size-4", active && playing && "aster-spin")} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium">{t.name}</span>
                          <span className="mt-0.5 block text-[11px] text-muted">
                            {t.lyrics ? (/\[|\d{2}:/.test(t.lyrics) ? "同步歌词" : "有歌词") : "无歌词"}
                            {active && playing ? " · 正在播放" : ""}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${t.name}`}
                        onClick={() => setConfirmId(confirmId === t.id ? null : t.id)}
                        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    {confirmId === t.id && (
                      <div className="mt-1.5 flex items-center gap-2 rounded-2xl bg-warn/10 px-3 py-2">
                        <span className="min-w-0 flex-1 text-[11px] leading-4 text-warn">
                          删掉这首？文件会从这台设备移走，恢复不了。
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void usePlayer.getState().remove(t.id);
                            setConfirmId(null);
                          }}
                          className="shrink-0 rounded-full bg-warn px-3 py-1.5 text-[11px] font-medium text-white"
                        >
                          删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmId(null)}
                          className="shrink-0 rounded-full bg-chip px-3 py-1.5 text-[11px]"
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {embeds.length > 0 && (
          <>
            <p className="mt-5 mb-2 px-1 text-[12px] tracking-wide text-muted">
              外链 · {embeds.length} 条
            </p>
            <ul className="space-y-2">
              {embeds.map((e) => {
                const active = e.id === currentEmbedId;
                return (
                  <li key={e.id}>
                    <div
                      className={cn(
                        "music-list-row flex items-center gap-1 overflow-hidden rounded-3xl border border-line pr-1 transition-colors",
                        liquid ? "lq-glass" : active ? "glass-active" : "bg-surface",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => openEmbed(e.id)}
                        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                      >
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-chip text-accent">
                          <Link2 className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium">
                            {e.serviceLabel} · {kindLabel(e.kind)}
                          </span>
                          <span className="mt-0.5 block truncate font-mono text-[11px] text-muted">
                            {e.sourceId}
                          </span>
                        </span>
                        {active && <span className="shrink-0 text-[11px] text-accent">播放中</span>}
                      </button>
                      <button
                        type="button"
                        aria-label={`移除 ${e.serviceLabel} 外链`}
                        onClick={() => useApp.getState().removeMusicEmbed(e.id)}
                        className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 px-1 text-[11px] leading-4 text-subtle">
              外链放的是对方官方播放器 —— 样式、能不能放（会员歌只能试听）都由对方决定。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
