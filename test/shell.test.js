import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/worker.js";

const SHELL_HTML = `<!doctype html><html><body>App Name</body></html>`;
const ETAG = '"shell-etag-1"';

function mockAssets({ onFetch, statusForShell = 200 } = {}) {
  return {
    async fetch(request) {
      if (typeof onFetch === "function") onFetch(request);
      const url = new URL(request.url);
      const isShell = url.pathname === "/" || url.pathname === "/index.html";
      if (!isShell) {
        return new Response("not found", { status: 404 });
      }
      const inm = request.headers.get("If-None-Match");
      if (inm === ETAG || statusForShell === 304) {
        return new Response(null, { status: 304, headers: { ETag: ETAG } });
      }
      if (statusForShell !== 200) {
        return new Response("missing", { status: statusForShell });
      }
      return new Response(SHELL_HTML, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", ETag: ETAG },
      });
    },
  };
}

test("/launch.html still returns the HTML shell when the browser sends If-None-Match", async () => {
  const forwarded = [];
  const worker = createWorker();
  const env = {
    ASSETS: mockAssets({
      onFetch(request) {
        forwarded.push({
          pathname: new URL(request.url).pathname,
          ifNoneMatch: request.headers.get("If-None-Match"),
          ifModifiedSince: request.headers.get("If-Modified-Since"),
        });
      },
    }),
  };
  const response = await worker.fetch(
    new Request("https://app-name.example/launch.html", {
      headers: { "If-None-Match": ETAG, "If-Modified-Since": "Wed, 21 Oct 2015 07:28:00 GMT" },
    }),
    env
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.equal(await response.text(), SHELL_HTML);
  assert.ok(forwarded.length >= 1);
  assert.equal(forwarded[0].pathname, "/");
  assert.equal(forwarded[0].ifNoneMatch, null);
  assert.equal(forwarded[0].ifModifiedSince, null);
});

test("/ still returns the HTML shell when the browser sends If-None-Match", async () => {
  const worker = createWorker();
  const env = { ASSETS: mockAssets() };
  const response = await worker.fetch(
    new Request("https://app-name.example/", { headers: { "If-None-Match": ETAG } }),
    env
  );
  assert.equal(response.status, 200);
  assert.equal(await response.text(), SHELL_HTML);
});

test("/launch.html returns 502 only when the shell asset is actually missing", async () => {
  const worker = createWorker();
  const env = { ASSETS: mockAssets({ statusForShell: 404 }) };
  const response = await worker.fetch(new Request("https://app-name.example/launch.html"), env);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "Unable to load the app shell." });
});

test("/offline.html is served by the Worker as HTML with security headers, following Wrangler's /offline redirect", async () => {
  const OFFLINE_HTML = "<!doctype html><html><body>Offline</body></html>";
  const worker = createWorker();
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/offline.html") {
          return new Response(null, { status: 307, headers: { Location: "/offline" } });
        }
        if (url.pathname === "/offline") {
          return new Response(OFFLINE_HTML, { status: 200, headers: { "Content-Type": "text/html" } });
        }
        return new Response("not found", { status: 404 });
      },
    },
  };
  const response = await worker.fetch(new Request("https://app-name.example/offline.html"), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("location"), null);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.ok(response.headers.get("content-security-policy"));
  assert.equal(await response.text(), OFFLINE_HTML);
});

test("service worker precaches /offline.html and uses it only as the offline fallback", async () => {
  const { readFile } = await import("node:fs/promises");
  const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(sw, /const CACHE = "app-name-shell-v\d+";/);
  assert.match(sw, /"\/offline\.html"/);
  const offlineShell = sw.slice(
    sw.indexOf("async function offlineShell"),
    sw.indexOf("async function handleNavigation")
  );
  assert.match(offlineShell, /caches\.match\("\/offline\.html"\)/);
  const html = await readFile(new URL("../public/offline.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<script|style=/i, "offline page must stay CSP-safe (no inline script or style)");
  assert.match(html, /href="\/"/);
});
