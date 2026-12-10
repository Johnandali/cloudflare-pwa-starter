// Session classification for API calls behind Cloudflare Access.
// Pure functions (no DOM) so they can be unit tested in Node.
//
// Rules (see AGENTS.md "PWA rules"):
// - A 200 JSON response always passes, whatever else looks odd.
// - "expired" only for: an opaqueredirect, a 401/403, a final URL on
//   cloudflareaccess.com, or a TypeError (fetch threw) while the device is online.
// - A throw while offline is "offline", never "expired".
// - Local preview (phone-only data) is allowed only on localhost when the Worker
//   says Access is not configured. Production never falls back to local or demo data.

export const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isJson(response) {
  const type = (response.headers && response.headers.get && response.headers.get("content-type")) || "";
  return /^application\/json\b/i.test(type.trim());
}

function onAccessHost(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "cloudflareaccess.com" || host.endsWith(".cloudflareaccess.com");
  } catch {
    return false;
  }
}

/**
 * @returns {"ok" | "expired" | "offline" | "error"}
 */
export function classifyApiResult({ response = null, error = null, online = true } = {}) {
  if (error || !response) return online ? "expired" : "offline";
  if (response.status === 200 && isJson(response)) return "ok";
  if (response.type === "opaqueredirect") return "expired";
  if (response.status === 401 || response.status === 403) return "expired";
  if (response.url && onAccessHost(response.url)) return "expired";
  if (response.ok) return "ok";
  return "error";
}

export function isLocalPreview({ hostname = "", status = 0, code = "" } = {}) {
  return LOCAL_HOSTS.has(String(hostname).toLowerCase()) && status === 401 && code === "access_not_configured";
}

// Sign in is always a full top-level navigation to the app root with a cache-buster.
// Access 302s it to <team>.cloudflareaccess.com/cdn-cgi/access/login/<host>.
// Never link to /cdn-cgi/access/login (404 without Access's own params) or
// /cdn-cgi/access/logout (ends every app's session on the team domain).
export function signInUrl(now = Date.now()) {
  return `/?signin=${now}`;
}
