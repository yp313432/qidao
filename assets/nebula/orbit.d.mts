export function nightSky(): {
  background: string;
  fly(
    container: HTMLElement,
    data: { title: string; month: number; day: number }[],
    signal: AbortSignal,
  ): Promise<HTMLCanvasElement>;
};
export function tear(button: HTMLButtonElement, signal: AbortSignal): Promise<void>;
