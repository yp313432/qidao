import { splashMotionEnabled } from "./splash-gate";

export type SpaceEntry = "moments" | "letters" | "diary";

export type PrintOrigin = { x: number; y: number; width: number };

declare module "@tanstack/react-router" {
  interface HistoryState {
    spaceArrival?: { entry: SpaceEntry; replay: boolean; origin?: PrintOrigin };
    spaceReplay?: SpaceEntry;
  }
}

export function spaceMotionEnabled(mode: string | undefined, replay: boolean) {
  return splashMotionEnabled(mode, !replay && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

export function printOrigin(element: HTMLElement): PrintOrigin {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x: x + width / 2, y: y + height / 2, width };
}
