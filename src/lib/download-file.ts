import { saveNativeFile } from "./native-device";
import { isNativeApp } from "./platform";

export async function downloadFile(name: string, file: Blob): Promise<boolean> {
  if (isNativeApp()) return saveNativeFile(name, file);
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}
