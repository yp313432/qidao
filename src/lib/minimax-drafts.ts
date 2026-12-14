import type { MiniMaxVoiceDraft } from "./minimax-voice";

type StoredDraft = Omit<MiniMaxVoiceDraft, "preview"> & { preview: string | Blob };
export type MiniMaxDraftHistory = { drafts: StoredDraft[]; used: string[]; pending: string[] };
const EMPTY: MiniMaxDraftHistory = { drafts: [], used: [], pending: [] };

async function withKey<T>(baseUrl: string, apiKey: string, write: boolean,
  operation: (s: IDBObjectStore, key: string) => IDBRequest<T>) {
  const raw = new TextEncoder().encode(baseUrl.replace(/\/+$/, "") + "\n" + apiKey);
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const key = Array.from(sum, (b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("yisle-minimax-voice", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("drafts");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("drafts", write ? "readwrite" : "readonly");
      const r = operation(tx.objectStore("drafts"), key);
      tx.oncomplete = () => resolve(r.result);
      tx.onabort = () => reject(tx.error ?? r.error);
    });
  } finally { db.close(); }
}

export async function loadMiniMaxDrafts(baseUrl: string, apiKey: string) {
  return await withKey<MiniMaxDraftHistory | undefined>(baseUrl, apiKey, false,
    (s, key) => s.get(key)) ?? EMPTY;
}

export async function saveMiniMaxDrafts(baseUrl: string, apiKey: string, drafts: MiniMaxVoiceDraft[],
  used: string[], addedId?: string) {
  const stored = await Promise.all(drafts.map(async (draft) => ({
    ...draft, preview: draft.preview.startsWith("blob:") ? await (await fetch(draft.preview)).blob() : draft.preview,
  })));
  const previous = await loadMiniMaxDrafts(baseUrl, apiKey);
  const pending = [...new Set([...previous.pending, ...(addedId ? [addedId] : [])])]
    .filter((id) => !used.includes(id));
  return withKey(baseUrl, apiKey, true, (s, key) => s.put({ drafts: stored, used, pending }, key));
}
