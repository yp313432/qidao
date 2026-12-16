import type { CapacitorGlobal } from "@capacitor/core";
type Bridge = {
  status(): Promise<{ ready: boolean }>;
  install(): Promise<{ ready: boolean }>;
  cancel(): Promise<void>;
  encode(options: { input: string[]; query: boolean }): Promise<{ vectors: number[][] }>;
};
let bridge: Bridge | undefined;
function native() {
  const cap = (globalThis as typeof globalThis & { Capacitor?: CapacitorGlobal }).Capacitor;
  if (cap?.getPlatform?.() !== "android" || !cap.isPluginAvailable?.("LocalEmbedding"))
    throw Error("请在支持本地模型的安卓版本中使用");
  return (bridge ??= cap.registerPlugin<Bridge>("LocalEmbedding"));
}
export async function installed() {
  return (await native().status()).ready;
}
export async function install(signal: AbortSignal) {
  signal.throwIfAborted();
  const plugin = native();
  const cancel = () => void plugin.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return (await plugin.install()).ready;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export async function localEmbed(input: string[], query: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  const { vectors } = await native().encode({ input, query });
  signal.throwIfAborted();
  if (
    vectors.length !== input.length ||
    vectors.some((v) => v.length !== 512 || !v.every(Number.isFinite))
  )
    throw Error("本地模型输出异常");
  return vectors;
}
