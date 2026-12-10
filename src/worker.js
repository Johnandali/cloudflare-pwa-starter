import { AuthError, getAccessIdentity } from "./auth.js";

const MAX_TITLE = 80;
const MAX_BODY = 2000;
const MAX_NOTES = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const PUBLIC_PWA_ASSETS = new Map([
  ["/manifest.json", "application/manifest+json; charset=utf-8"],
  ["/manifest.webmanifest", "application/manifest+json; charset=utf-8"],
  ["/sw.js", "text/javascript; charset=utf-8"],
  ["/app.js", "text/javascript; charset=utf-8"],
  ["/session.js", "text/javascript; charset=utf-8"],
  ["/version.js", "text/javascript; charset=utf-8"],
  ["/styles.css", "text/css; charset=utf-8"],
  ["/icon-192.png", "image/png"],
  ["/icon-512.png", "image/png"],
  ["/icon-192-maskable.png", "image/png"],
  ["/icon-512-maskable.png", "image/png"],
]);

export function createWorker(authOptions = {}) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      if (
        url.pathname === "/launch.html" ||
        url.pathname === "/launch" ||
        url.pathname === "/" ||
        url.pathname === "/index.html"
      ) {
        return withSecurityHeaders(await serveAppShell(request, env));
      }
      if (url.pathname === "/offline.html") {
        return withSecurityHeaders(await serveOfflinePage(request, env));
      }
      if (PUBLIC_PWA_ASSETS.has(url.pathname)) {
        return withSecurityHeaders(await servePublicPwaAsset(request, env));
      }
      if (url.pathname.startsWith("/api/")) {
        try {
          const response = await routeApi(request, env, url, authOptions);
          return withSecurityHeaders(response);
        } catch (error) {
          if (error instanceof AuthError) {
            const body = error.code ? { error: error.message, code: error.code } : { error: error.message };
            return withSecurityHeaders(json(body, error.status));
          }
          if (error instanceof HttpError) {
            return withSecurityHeaders(json({ error: error.message }, error.status));
          }
          console.error("API error", error);
          return withSecurityHeaders(json({ error: "Unexpected server error." }, 500));
        }
      }
      if (!env.ASSETS) {
        return withSecurityHeaders(json({ error: "Not found." }, 404));
      }
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    },
  };
}

export default createWorker();

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function accessConfigured(env) {
  const team = String(env?.TEAM_DOMAIN || "").trim();
  const aud = String(env?.POLICY_AUD || "").trim();
  if (!team || !aud) return false;
  if (team.includes("REPLACE_WITH") || aud.includes("REPLACE_WITH") || team.includes("<") || aud.includes("<")) {
    return false;
  }
  return true;
}

async function requireIdentity(request, env, authOptions) {
  if (!accessConfigured(env) && String(env?.DEV_AUTH_BYPASS || "").toLowerCase() !== "true") {
    const error = new AuthError("Cloudflare Access verification is not configured.", 401);
    error.code = "access_not_configured";
    throw error;
  }
  return getAccessIdentity(request, env, authOptions);
}

async function routeApi(request, env, url, authOptions) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (method === "GET" && url.pathname === "/api/health") {
    return json({ ok: true });
  }

  const identity = await requireIdentity(request, env, authOptions);
  const email = identity.email;

  if (method === "GET" && url.pathname === "/api/me") {
    await touchUser(env, email);
    return json({ email, authMethod: identity.authMethod });
  }

  if (url.pathname === "/api/notes" && method === "GET") {
    const notes = await listNotes(env, email);
    return json({ notes });
  }

  if (url.pathname === "/api/notes" && method === "POST") {
    const body = await readJson(request);
    const note = await createNote(env, email, body);
    return json({ note }, 201);
  }

  const noteMatch = url.pathname.match(/^\/api\/notes\/([^/]+)$/);
  if (noteMatch && method === "DELETE") {
    await deleteNote(env, email, decodeURIComponent(noteMatch[1]));
    return json({ ok: true });
  }

  return json({ error: "Not found." }, 404);
}

function requireDb(env) {
  if (!env?.DB) {
    throw new HttpError("This app has no database binding yet.", 503);
  }
  return env.DB;
}

async function touchUser(env, email) {
  if (!env?.DB) return;
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO users (email, created_at, last_seen_at) VALUES (?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET last_seen_at = excluded.last_seen_at`
  )
    .bind(email, now, now)
    .run();
}

async function listNotes(env, email) {
  const db = requireDb(env);
  const { results } = await db
    .prepare(`SELECT id, title, body, created_at, updated_at FROM notes WHERE email = ? ORDER BY updated_at DESC`)
    .bind(email)
    .all();
  return (results || []).map(publicNote);
}

async function createNote(env, email, input) {
  const db = requireDb(env);
  const title = String(input?.title || "").trim();
  const body = String(input?.body || "").trim();
  if (!title) throw new HttpError("Title is required.", 400);
  if (title.length > MAX_TITLE) throw new HttpError("Title is too long.", 400);
  if (body.length > MAX_BODY) throw new HttpError("Note is too long.", 400);
  if (!EMAIL_RE.test(email)) throw new HttpError("Invalid account.", 401);

  const countRow = await db.prepare(`SELECT COUNT(*) AS n FROM notes WHERE email = ?`).bind(email).first();
  if ((countRow?.n || 0) >= MAX_NOTES) {
    throw new HttpError("Note limit reached.", 400);
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await touchUser(env, email);
  await db
    .prepare(`INSERT INTO notes (id, email, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(id, email, title, body, now, now)
    .run();
  return { id, title, body, createdAt: now, updatedAt: now };
}

async function deleteNote(env, email, id) {
  const db = requireDb(env);
  const result = await db.prepare(`DELETE FROM notes WHERE id = ? AND email = ?`).bind(id, email).run();
  if (!result?.meta?.changes) throw new HttpError("Note not found.", 404);
}

function publicNote(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError("Invalid JSON body.", 400);
  }
}

// Fetch the app shell from the assets binding (internal, not through Access).
// Request "/" rather than "/index.html": Wrangler redirects /index.html to "/".
// Do not forward the browser's conditional headers. /launch.html is served by
// this Worker, and a 304 from ASSETS for "/" is not a successful body, which
// used to be turned into a 502 JSON error page on the phone.
async function fetchAppShellAsset(env, origin, path = "/") {
  const headers = new Headers({ Accept: "text/html" });
  let asset = await env.ASSETS.fetch(
    new Request(new URL(path, origin).toString(), { method: "GET", headers, redirect: "manual" })
  );
  if (asset.status >= 300 && asset.status < 400) {
    const location = asset.headers.get("Location");
    if (location) {
      const next = new URL(location, origin);
      if (next.origin === origin) {
        asset = await env.ASSETS.fetch(new Request(next.toString(), { method: "GET", headers }));
      }
    }
  }
  return asset;
}

async function serveAppShell(request, env) {
  if (request.method === "OPTIONS") {
    return withPwaCors(request, new Response(null, { status: 204 }));
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", { status: 405 });
  }
  if (!env.ASSETS) {
    return json({ error: "Not found." }, 404);
  }
  const origin = new URL(request.url).origin;
  const asset = await fetchAppShellAsset(env, origin);
  if (!asset.ok) {
    return json({ error: "Unable to load the app shell." }, 502);
  }
  const headers = new Headers(asset.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.delete("Location");
  const body = request.method === "HEAD" ? null : asset.body;
  return new Response(body, { status: 200, headers });
}

// Public offline fallback page (in the PWA-assets bypass). Served by the Worker so
// Wrangler's /offline.html -> /offline redirect never reaches the service worker,
// whose precache rejects redirected responses.
async function serveOfflinePage(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", { status: 405 });
  }
  if (!env.ASSETS) {
    return json({ error: "Not found." }, 404);
  }
  const asset = await fetchAppShellAsset(env, new URL(request.url).origin, "/offline.html");
  if (!asset.ok) {
    return json({ error: "Not found." }, 404);
  }
  const headers = new Headers(asset.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.delete("Location");
  return new Response(request.method === "HEAD" ? null : asset.body, { status: 200, headers });
}

async function servePublicPwaAsset(request, env) {
  if (request.method === "OPTIONS") {
    return withPwaCors(request, new Response(null, { status: 204 }));
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed.", { status: 405 });
  }
  if (!env.ASSETS) {
    return json({ error: "Not found." }, 404);
  }
  const asset = await env.ASSETS.fetch(request);
  const headers = new Headers(asset.headers);
  const contentType = PUBLIC_PWA_ASSETS.get(new URL(request.url).pathname);
  if (contentType) headers.set("Content-Type", contentType);
  headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  return withPwaCors(
    request,
    new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers })
  );
}

function withPwaCors(request, response) {
  const headers = new Headers(response.headers);
  const origin = request.headers.get("Origin");
  const site = new URL(request.url).origin;
  if (origin && origin === site) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.append("Vary", "Origin");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
