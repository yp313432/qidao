import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { isIPv4 } from "node:net";

export function isPrivateIpv4(address) {
  if (typeof address !== "string" || !isIPv4(address)) return false;
  const [a,b] = address.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
const digest = (token) => createHash("sha256").update(token).digest("hex");
const entropy = () => randomBytes(32).toString("base64url");
const valid = (token) => typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
const matches = (left, right) => timingSafeEqual(Buffer.from(left,"hex"), Buffer.from(right,"hex"));

// Only the desktop application's local owner interface may issue/revoke.
// On the network, redeem is only exposed over the pinned TLS pairing route.
export function createPairing({write, initial = [], now = Date.now}) {
  const devices = new Map();
  let invitation = null;
  if (!Array.isArray(initial) || initial.length > 16) throw new Error("INVALID_PAIRINGS");
  for (const row of initial) {
    if (typeof row?.id !== "string" || !/^[a-f0-9]{64}$/.test(row.hash ?? "") || devices.has(row.id)) throw new Error("INVALID_PAIRINGS");
    devices.set(row.id,row.hash);
  }
  const persist = (next) => write([...next.entries()].map(([id,hash])=>({id,hash})));
  function issueLocal() {
    const code = entropy();
    invitation = {hash:digest(code),expiresAt:now()+5*60_000};
    return {code,expiresAt:invitation.expiresAt};
  }
  function redeem(code) {
    if (!valid(code) || !invitation || now() >= invitation.expiresAt || !matches(invitation.hash,digest(code))) throw new Error("PAIRING_DENIED");
    if (devices.size >= 16) throw new Error("DEVICE_LIMIT");
    const token = entropy(), deviceId = randomUUID();
    const next = new Map(devices);
    next.set(deviceId,digest(token));
    persist(next);
    devices.set(deviceId,next.get(deviceId));
    invitation = null;
    return {token,deviceId};
  }
  function authenticate(token) {
    if (!valid(token)) return null;
    const hash=digest(token);
    for (const [id, candidate] of devices) if (matches(hash,candidate)) return id;
    return null;
  }
  function revokeLocal(deviceId) {
    if (!devices.has(deviceId)) return false;
    const next = new Map(devices);
    next.delete(deviceId);persist(next);devices.delete(deviceId);return true;
  }
  return Object.freeze({issueLocal, redeem, authenticate, revokeLocal});
}
