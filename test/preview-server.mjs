// Local preview server that behaves like Cloudflare Access in front of the Worker.
//
// It mimics production exactly where our apps broke before:
// - Signed out, every protected path (/, /api/*, anything not in the PWA-assets
//   bypass) gets a 302 to the team login: <team>/cdn-cgi/access/login/<host>?...
//   The team "domain" is a second server on another port, so it is cross-origin
//   like your-team.cloudflareaccess.com (fetch to it throws, CSP blocks it).
// - A bare /cdn-cgi/access/login on the app host returns 404 (as in production).
// - /cdn-cgi/access/logout on the app host also 404s here; apps must never use it.
// - Public PWA assets (the docs/ACCESS_SETUP.md bypass list) return 200 signed out.
// - Signing in on the mock login page goes through /cdn-cgi/access/authorized on the
//   app host, which sets a CF_Authorization cookie and 302s back to redirect_url.
//   Clearing that cookie is how tests expire the session.
//
// Signed-in requests reach the Worker with DEV_AUTH_BYPASS on (localhost only) and
// an in-memory D1, so the app runs end to end.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { extname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createWorker } from "../src/worker.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const publicDir = join(root, "public");

export const PUBLIC_PATHS = new Set([
  "/manifest.json",
  "/manifest.webmanifest",
  "/sw.js",
  "/launch.html",
  "/launch",
  "/index.html",
  "/offline.html",
  "/styles.css",
  "/app.js",
  "/session.js",
  "/version.js",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-192-maskable.png",
  "/icon-512-maskable.png",
]);

const COOKIE = "CF_Authorization";
const MOCK_EMAIL = "tester@example.com";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/manifest+json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function safePublicPath(pathname) {
  const decoded = decodeURIComponent(pathname.split("?")[0]);
  const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const full = normalize(join(publicDir, rel));
  const relToPublic = relative(publicDir, full);
  if (relToPublic.startsWith("..") || relToPublic.startsWith(sep)) return null;
  return full;
}

const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    const file = safePublicPath(url.pathname);
    if (!file) return new Response("not found", { status: 404 });
    try {
      const body = await readFile(file);
      const type = TYPES[extname(file)] || "application/octet-stream";
      return new Response(body, { status: 200, headers: { "Content-Type": type, ETag: '"preview-etag"' } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  },
};

function memoryD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(join(root, "migrations", "0001_schema.sql"), "utf8"));
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let bound = [];
      const runner = {
        bind(...args) {
          bound = args;
          return runner;
        },
        async first() {
          const row = stmt.get(...bound);
          return row === undefined ? null : row;
        },
        async all() {
          return { results: stmt.all(...bound), success: true };
        },
        async run() {
          const info = stmt.run(...bound);
          return { success: true, meta: { changes: info.changes } };
        },
      };
      return runner;
    },
  };
}

function hasSession(req) {
  const cookie = req.headers.cookie || "";
  return cookie.split(/;\s*/).some((part) => part.startsWith(`${COOKIE}=`) && part.length > COOKIE.length + 1);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function send(res, status, headers, body = "") {
  res.writeHead(status, headers);
  res.end(body);
}

export async function startPreview({ host = "127.0.0.1", port = 8787, teamPort = port + 1 } = {}) {
  const appOrigin = `http://${host}:${port}`;
  const teamOrigin = `http://${host}:${teamPort}`;
  const worker = createWorker();
  const env = { ASSETS, DB: memoryD1(), DEV_AUTH_BYPASS: "true", DEV_AUTH_EMAIL: MOCK_EMAIL };

  const app = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", appOrigin);
      const path = url.pathname;

      // Access endpoints on the app host.
      if (path === "/cdn-cgi/access/authorized") {
        const back = url.searchParams.get("redirect_url") || "/";
        const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : "/";
        return send(res, 302, {
          Location: safeBack,
          "Set-Cookie": `${COOKIE}=mock-session; Path=/; HttpOnly; SameSite=Lax`,
        });
      }
      if (path.startsWith("/cdn-cgi/")) {
        // Includes a bare /cdn-cgi/access/login and /cdn-cgi/access/logout.
        return send(res, 404, { "Content-Type": "text/plain; charset=utf-8" }, "Not Found");
      }

      if (!PUBLIC_PATHS.has(path) && !hasSession(req)) {
        const login = new URL(`/cdn-cgi/access/login/${url.host}`, teamOrigin);
        login.searchParams.set("kid", "mock-aud");
        login.searchParams.set("redirect_url", `${path}${url.search}`);
        return send(res, 302, { Location: login.toString(), "Cache-Control": "private, max-age=0" });
      }

      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (name === "cookie") continue;
        if (typeof value === "string") headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(", "));
      }
      // Access strips any client-sent identity headers; so do we.
      headers.delete("cf-access-jwt-assertion");
      headers.delete("cf-access-authenticated-user-email");
      headers.delete("x-dev-user-email");
      if (hasSession(req)) headers.set("X-Dev-User-Email", MOCK_EMAIL);
      else headers.set("X-Dev-User-Email", "not-signed-in");

      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
      const response = await worker.fetch(new Request(url, { method: req.method, headers, body }), env);
      const outHeaders = {};
      for (const [name, value] of response.headers.entries()) outHeaders[name] = value;
      send(res, response.status, outHeaders, Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      send(res, 500, { "Content-Type": "text/plain; charset=utf-8" }, "Preview server error");
    }
  });

  // The "team domain": serves the login page Access would show.
  const team = createServer((req, res) => {
    const url = new URL(req.url || "/", teamOrigin);
    const match = url.pathname.match(/^\/cdn-cgi\/access\/login\/([^/]+)$/);
    if (!match) return send(res, 404, { "Content-Type": "text/plain" }, "Not Found");
    const back = url.searchParams.get("redirect_url") || "/";
    const authorized = new URL("/cdn-cgi/access/authorized", `http://${match[1]}`);
    authorized.searchParams.set("redirect_url", back);
    send(
      res,
      200,
      { "Content-Type": "text/html; charset=utf-8" },
      `<!doctype html><title>Mock Cloudflare Access</title><h1 id="mock-access-login">Get a login code</h1>
       <a id="mock-access-continue" href="${authorized.toString().replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">Sign in as ${MOCK_EMAIL}</a>`
    );
  });

  await new Promise((resolve) => app.listen(port, host, resolve));
  await new Promise((resolve) => team.listen(teamPort, host, resolve));
  return {
    appOrigin,
    teamOrigin,
    close: () => Promise.all([new Promise((r) => app.close(r)), new Promise((r) => team.close(r))]),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 8807);
  const host = process.env.HOST || "127.0.0.1";
  const { appOrigin, teamOrigin } = await startPreview({ host, port });
  console.log(`Preview server (Access mock) at ${appOrigin}, team login at ${teamOrigin}`);
}
