import type {
  UniverseOptions,
  UniverseHandle,
} from "../../src/plugins/memory-universe/engine/universe";
export function mountUniverse(
  canvas: HTMLCanvasElement,
  options: UniverseOptions & { drawEdge: Function; labelOf: Function; hash32: Function },
): UniverseHandle;
