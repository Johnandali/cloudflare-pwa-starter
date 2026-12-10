import test from "node:test";
import assert from "node:assert/strict";
import { createWorker, SECURITY_HEADERS } from "../src/worker.js";

const SHELL_HTML = `<!doctype html><html><body>App Name</body></html>`;

const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(SHELL_HTML, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/styles.css") {
      return new Response("body{}", { status: 200, headers: { "Content-Type": "text/css" } });
    }
    return new Response("not found", { status: 404 });
  },
};

function assertSecurityHeaders(response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(response.headers.get(name), value, `${name} should be ${value}`);
  }
  const csp = response.headers.get("Content-Security-Policy");
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.match(response.headers.get("Strict-Transport-Security"), /max-age=31536000/);
  assert.match(response.headers.get("Strict-Transport-Security"), /includeSubDomains/);
}

test("HTML shell responses include the full security header set", async () => {
  const worker = createWorker();
  for (const path of ["/", "/launch.html", "/index.html"]) {
    const response = await worker.fetch(new Request(`https://app-name.example${path}`), { ASSETS });
    assert.equal(response.status, 200, path);
    assertSecurityHeaders(response);
  }
});

test("API responses include the full security header set", async () => {
  const worker = createWorker();
  const health = await worker.fetch(new Request("https://app-name.example/api/health"), { ASSETS });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  assertSecurityHeaders(health);

  const me = await worker.fetch(new Request("https://app-name.example/api/me"), { ASSETS });
  assert.equal(me.status, 401);
  assertSecurityHeaders(me);
});
