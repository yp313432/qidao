import { randomUUID } from "node:crypto";

const permitted = new Set(["demo.ping", "git.currentBranch"]);
const final = new Set(["done", "stopped", "failed", "expired"]);

// Transport must supply a verified, stable pairing identity. This controller
// never accepts a filesystem path, command line, URL, or ambient permissions.
export function createTaskController({ projects, readBranch, persist, initial = [], now = Date.now }) {
  const tasks = new Map();
  const ids = new Map();
  const running = new Map();
  const enrolled = new Set(projects);
  const snapshot = (row) => structuredClone(row);
  const save = (row) => {
    persist(snapshot(row));
    tasks.set(row.id, row);
    return snapshot(row);
  };
  if (!Array.isArray(initial) || initial.length > 500) throw new Error("INVALID_HISTORY");
  for (const row of initial) {
    const key = JSON.stringify([row?.device, row?.requestId]);
    if (!row || typeof row.id !== "string" || typeof row.device !== "string" ||
        typeof row.requestId !== "string" || !permitted.has(row.action) ||
        typeof row.project !== "string" || !Number.isFinite(row.expiresAt) ||
        !(final.has(row.state) || row.state === "awaiting-approval" || row.state === "running") ||
        tasks.has(row.id) || ids.has(key)) throw new Error("INVALID_HISTORY");
    // Never silently resume an interrupted operation or an older approval.
    const restored = row.state === "running" || row.state === "awaiting-approval"
      ? save({ ...row, state: "stopped", interruption: "host-restarted" }) : snapshot(row);
    tasks.set(restored.id, restored);
    ids.set(key, restored.id);
  }
  const visible = (device, id) => {
    const row = tasks.get(id);
    if (!row || row.device !== device) throw new Error("TASK_NOT_FOUND");
    return row;
  };
  function submit(device, { requestId, project, action, ...extra }) {
    if (typeof device !== "string" || !device || typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId) ||
        !enrolled.has(project) || !permitted.has(action) || Object.keys(extra).length) throw new Error("INVALID_TASK");
    const requestKey = JSON.stringify([device, requestId]);
    const existing = ids.get(requestKey);
    if (existing) {
      const row = visible(device, existing);
      if (row.action !== action || row.project !== project) throw new Error("REQUEST_ID_CONFLICT");
      return snapshot(row);
    }
    if (tasks.size >= 500) throw new Error("TASK_LIMIT");
    const row = save({ id: randomUUID(), device, requestId, project, action, state: "awaiting-approval", expiresAt: now() + 5 * 60_000 });
    ids.set(requestKey, row.id);
    return row;
  }
  async function approveLocal(id) {
    const row = tasks.get(id);
    if (!row || row.state !== "awaiting-approval") throw new Error("NOT_AWAITING_APPROVAL");
    if (row.expiresAt <= now()) return save({ ...row, state: "expired" });
    const abort = new AbortController();
    save({ ...row, state: "running" });
    running.set(id, abort);
    try {
      const result = row.action === "demo.ping" ? "工作区已连接" : await readBranch(row.project, abort.signal);
      if (typeof result !== "string" || !result.trim() || result.length > 240 || /[\r\n\x00-\x1f\x7f]/.test(result)) throw new Error("BAD_RESULT");
      if (abort.signal.aborted) return snapshot(tasks.get(id));
      return save({ ...row, state: "done", result });
    } catch {
      if (abort.signal.aborted) return snapshot(tasks.get(id));
      return save({ ...row, state: "failed" });
    } finally { running.delete(id); }
  }
  function stop(device, id) {
    const row = visible(device, id);
    if (final.has(row.state)) return snapshot(row);
    const stopped = save({ ...row, state: "stopped" });
    running.get(id)?.abort();
    return stopped;
  }
  function list(device) { return [...tasks.values()].filter((row) => row.device === device).map(snapshot); }
  return Object.freeze({ submit, approveLocal, stop, list, get: (device, id) => snapshot(visible(device, id)) });
}
