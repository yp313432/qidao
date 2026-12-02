import { Capacitor, registerPlugin } from "@capacitor/core";

export type BackgroundOutcome = "idle" | "done" | "failed";

export const backgroundAutonomy = registerPlugin<{
  status(): Promise<{ enabled: boolean }>;
  setEnabled(options: { enabled: boolean }): Promise<void>;
  check(options: { token: string }): Promise<{ current: boolean }>;
  complete(options: { token: string; outcome: BackgroundOutcome }): Promise<void>;
}>("BackgroundAutonomy");

export function backgroundAutonomyAvailable(): boolean {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("BackgroundAutonomy");
}
