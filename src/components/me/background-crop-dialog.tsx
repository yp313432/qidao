import { KOpt } from "@/components/ui-kit";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { KButton } from "@/components/ui-kit";
import { LockedRange, RangeLockGroup } from "@/components/ui-kit/locked-range";
import {
  backgroundFramingStyle,
  CENTERED_BACKGROUND,
  MAX_BACKGROUND_ZOOM,
  moveBackgroundCrop,
  normalizeBackgroundFraming,
  type BackgroundFraming,
  type ImageSize,
} from "@/lib/background-framing";
import { useDismissable } from "@/lib/dismiss-stack";

type Point = { x: number; y: number };

function viewportSize(): ImageSize {
  return { width: window.innerWidth, height: window.innerHeight };
}

function pointerGeometry(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!a) return null;
  if (!b) return { center: a, distance: 0 };
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

const arrows: Record<string, Point> = {
  ArrowUp: { x: 0, y: -16 },
  ArrowDown: { x: 0, y: 16 },
  ArrowLeft: { x: -16, y: 0 },
  ArrowRight: { x: 16, y: 0 },
};

export function BackgroundCropDialog({ image, label, initial, onCancel, onSave }: {
  image: string;
  label: string;
  initial?: BackgroundFraming;
  onCancel: () => void;
  onSave: (framing: BackgroundFraming) => void;
}) {
  const [framing, setFraming] = useState(() => normalizeBackgroundFraming(initial));
  const [viewport, setViewport] = useState(viewportSize);
  const [natural, setNatural] = useState<ImageSize | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const previousCrop = useRef(CENTERED_BACKGROUND);
  const preview = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const aspect = viewport.width / Math.max(1, viewport.height);
  const previewWidth = Math.min(420, viewport.height * .52) * aspect;

  useDismissable(true, onCancel);
  useEffect(() => {
    const resize = () => setViewport(viewportSize());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  function changeZoom(zoom: number) {
    const rect = preview.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height || !natural) return;
    const center = { x: rect.width / 2, y: rect.height / 2 };
    setFraming((current) => current.fit === "cover"
      ? moveBackgroundCrop(current, rect, natural, center, center, zoom)
      : current);
  }

  function startGesture(event: PointerEvent<HTMLDivElement>) {
    if (!natural || framing.fit !== "cover" || event.button !== 0 || pointers.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function moveGesture(event: PointerEvent<HTMLDivElement>) {
    if (!natural || !pointers.current.has(event.pointerId)) return;
    const before = pointerGeometry(pointers.current);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = pointerGeometry(pointers.current);
    const rect = event.currentTarget.getBoundingClientRect();
    if (!before || !after || !rect.width || !rect.height) return;
    const from = { x: before.center.x - rect.left, y: before.center.y - rect.top };
    const to = { x: after.center.x - rect.left, y: after.center.y - rect.top };
    const scale = before.distance > 0 ? after.distance / before.distance : 1;
    setFraming((current) => current.fit === "cover"
      ? moveBackgroundCrop(current, rect, natural, from, to, current.zoom * scale)
      : current);
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="lq-dialog-scrim fixed inset-0 z-[240]" />
        <Dialog.Content className="lq-dialog fixed left-1/2 top-1/2 z-[241] max-h-[88dvh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-line p-4">
          <Dialog.Title className="text-base font-semibold">裁剪{label}</Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-muted">
            拖动照片选位置，双指或滑杆调整大小。预览框和屏幕同一比例。
          </Dialog.Description>
          <div className="k-tabs my-3" role="group" aria-label="背景显示方式">
            <KOpt active={framing.fit === "cover"} className="flex-1" type="button" aria-pressed={framing.fit === "cover"}
              onClick={() => { if (framing.fit !== "cover") setFraming(previousCrop.current); }}>自由裁剪</KOpt>
            <KOpt active={framing.fit === "contain"} className="flex-1" type="button" aria-pressed={framing.fit === "contain"}
              onClick={() => {
                if (framing.fit === "cover") previousCrop.current = framing;
                setFraming({ fit: "contain" });
              }}>完整显示</KOpt>
          </div>
          <div
            ref={preview}
            role="group"
            aria-label="背景预览，方向键移动照片"
            tabIndex={0}
            className="liquid-canvas relative mx-auto touch-none select-none overflow-hidden rounded-2xl outline outline-1 outline-line"
            style={{ aspectRatio: aspect, width: `min(100%, ${previewWidth}px)` }}
            onPointerDown={startGesture}
            onPointerMove={moveGesture}
            onLostPointerCapture={(event) => { pointers.current.delete(event.pointerId); }}
            onKeyDown={(event) => {
              const delta = arrows[event.key];
              if (!delta || !natural || framing.fit !== "cover") return;
              const rect = event.currentTarget.getBoundingClientRect();
              if (!rect.width || !rect.height) return;
              event.preventDefault();
              const center = { x: rect.width / 2, y: rect.height / 2 };
              setFraming(moveBackgroundCrop(framing, rect, natural, center, { x: center.x + delta.x, y: center.y + delta.y }));
            }}
          >
            <img
              src={image}
              alt=""
              draggable={false}
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth && naturalHeight) setNatural({ width: naturalWidth, height: naturalHeight });
              }}
              onError={() => setUnreadable(true)}
              className="pointer-events-none absolute inset-0 size-full"
              style={backgroundFramingStyle(framing)}
            />
            {unreadable && <p role="status" className="absolute inset-x-3 top-3 text-sm">无法读取这张图片。</p>}
          </div>
          {framing.fit === "cover" && (
            <RangeLockGroup label="背景缩放调整" disabled={!natural} className="my-3">
              <div className="flex items-center gap-3 text-sm">
                <span>缩放</span>
                <LockedRange label="背景缩放" className="k-range" min={1} max={MAX_BACKGROUND_ZOOM} step={.01}
                  value={framing.zoom} disabled={!natural} onChange={(event) => changeZoom(event.currentTarget.valueAsNumber)} />
              </div>
            </RangeLockGroup>
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {framing.fit === "cover" && <KButton className="mr-auto" onClick={() => setFraming(CENTERED_BACKGROUND)}>重置</KButton>}
            <KButton onClick={onCancel}>取消</KButton>
            <KButton variant="primary" disabled={!natural || unreadable} onClick={() => onSave(framing)}>应用</KButton>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
