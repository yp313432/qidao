// FCM HTTP v1. Keep both credentials and request targets server-side.
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const encoder = new TextEncoder();

export function fcmCredentials(env) {
  try {
    const value = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON);
    if (value.type === "service_account" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value.project_id)
        && /^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/.test(value.client_email)
        && /^-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----\s*$/.test(value.private_key)) return value;
  } catch { /* No usable secret; don't expose parsing details. */ }
  return null;
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function authorize(account) {
  const der = atob(account.private_key.replace(/-----[^-]+-----|\s/g, ""));
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(der, ch => ch.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = [{ alg: "RS256", typ: "JWT" }, {
    iss: account.client_email, aud: TOKEN_URL, scope: "https://www.googleapis.com/auth/firebase.messaging",
    iat: now, exp: now + 600,
  }].map(obj => base64Url(encoder.encode(JSON.stringify(obj)))).join(".");
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(unsigned));
  const response = await fetch(TOKEN_URL, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: unsigned + "." + base64Url(new Uint8Array(signature)) }),
  });
  if (!response.ok) return null;
  const token = (await response.json()).access_token;
  return typeof token === "string" && token.length ? token : null;
}

// No retries or failover after attempting a send: a timeout can mean accepted.
export async function sendFcm(account, fid, data, stillCurrent) {
  let token;
  try { token = await authorize(account); } catch { return "auth_failed"; }
  if (!token) return "auth_failed";
  if (!await stillCurrent()) return "not_registered";
  try {
    const response = await fetch("https://fcm.googleapis.com/v1/projects/" + account.project_id + "/messages:send", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ message: {
        // Data only: native code checks opt-in again, then posts a fixed, local notification.
        fid, data,
        android: { priority: "HIGH", ttl: data.type === "test" ? "60s" : "3600s",
          restricted_package_name: "com.yanping.qidao" },
      } }),
    });
    if (response.status === 401 || response.status === 403) return "auth_failed";
    const result = await response.json();
    if (response.ok && typeof result?.name === "string" && result.name) return "pushed";
    if (response.status === 404 && result?.error?.details?.some(item => item?.errorCode === "UNREGISTERED")) {
      return "unregistered";
    }
  } catch { /* Never propagate a provider body, credential or installation ID. */ }
  return "push_failed";
}
