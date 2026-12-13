import type { Memory, MemoryRelationship } from "../types";
import { drawEdge } from "./relationship-lines";
import { labelOf } from "./memory-node";
import { hash32 } from "./easing";
import { mountUniverse as mount } from "../../../../assets/nebula/field.mjs";
export interface UniverseOptions {
  memories: Memory[];
  relationships: MemoryRelationship[];
  onSelect: (memory: Memory | null) => void;
  paused?: boolean;
  reducedMotion: boolean;
}

export interface UniverseHandle {
  setData: (memories: Memory[], relationships: MemoryRelationship[]) => void;
  setSearch: (q: string) => void;
  select: (id: string | null) => void;
  resetView: () => void;
  locateStars: () => Array<{ id: string; title: string; x: number; y: number }>;
  /** 调试用（截图脚本核对"默认 0 条线 / 选中 ≤4 条 / 一屏 8 个标签"） */
  debug: () => {
    nodes: number;
    labels: string[];
    links: Array<{ a: string; b: string; strength: number }>;
  };
  resume: () => void;
  destroy: () => void;
}

export function mountUniverse(canvas: HTMLCanvasElement, options: UniverseOptions): UniverseHandle {
  return mount(canvas, { ...options, drawEdge, labelOf, hash32 });
}
