import type { Settings } from "./types";

export function foregroundResponseOn(
  settings: Pick<Settings, "foregroundResponseEnabled" | "wakeEnabled" | "echoEnabled">,
): boolean {
  return settings.foregroundResponseEnabled ?? (settings.wakeEnabled !== false || settings.echoEnabled !== false);
}
