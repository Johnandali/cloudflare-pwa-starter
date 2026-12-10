import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classifyApiResult, isLocalPreview, signInUrl } from "../public/session.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const json = (status, extra = {}) =>
  new Response(JSON.stringify({ ok: true }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    ...extra,
  });

test("a 200 JSON response always passes (with or without charset)", () => {
  assert.equal(classifyApiResult({ response: json(200) }), "ok");
  const plain = new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  assert.equal(classifyApiResult({ response: plain }), "ok");
});

test("expired only for opaqueredirect, 401/403, an Access URL, or a throw while online", () => {
  assert.equal(
    classifyApiResult({ response: { type: "opaqueredirect", status: 0, headers: new Headers() } }),
    "expired"
  );
  assert.equal(classifyApiResult({ response: json(401) }), "expired");
  assert.equal(classifyApiResult({ response: json(403) }), "expired");
  const login = {
    type: "cors",
    status: 200,
    ok: true,
    url: "https://your-team.cloudflareaccess.com/cdn-cgi/access/login/x",
    headers: new Headers({ "Content-Type": "text/html" }),
  };
  assert.equal(classifyApiResult({ response: login }), "expired");
  assert.equal(classifyApiResult({ error: new TypeError("Failed to fetch"), online: true }), "expired");
});

test("a throw while offline is Offline, not expired; a 500 is an error, not expired", () => {
  assert.equal(classifyApiResult({ error: new TypeError("Failed to fetch"), online: false }), "offline");
  assert.equal(classifyApiResult({ response: json(500) }), "error");
  assert.equal(classifyApiResult({ response: json(404) }), "error");
});

test("local preview only on localhost and only when Access is not configured", () => {
  assert.equal(isLocalPreview({ hostname: "localhost", status: 401, code: "access_not_configured" }), true);
  assert.equal(isLocalPreview({ hostname: "127.0.0.1", status: 401, code: "access_not_configured" }), true);
  assert.equal(
    isLocalPreview({
      hostname: "app-name.your-subdomain.workers.dev",
      status: 401,
      code: "access_not_configured",
    }),
    false
  );
  assert.equal(isLocalPreview({ hostname: "localhost", status: 401, code: "" }), false);
  assert.equal(isLocalPreview({ hostname: "localhost", status: 0, code: "" }), false);
});

test("Sign in goes to /?signin=<ts>; no Access login/logout links; no Sign out", () => {
  assert.equal(signInUrl(123), "/?signin=123");
  const app = read("public/app.js");
  assert.doesNotMatch(app, /location\.href\s*=\s*["'`]\/cdn-cgi/);
  assert.doesNotMatch(app, /data-logout/);
  assert.doesNotMatch(app, />Sign out</);
  assert.doesNotMatch(app, /"\/api\/me";\s*$/m);
  assert.match(app, /window\.location\.href = signInUrl\(\)/);
});

test("service worker: bypasses /sw.js, /cdn-cgi, /api and ?signin=, never serves a cache over a redirect", () => {
  const sw = read("public/sw.js");
  assert.match(sw, /url\.pathname === "\/sw\.js"/);
  assert.match(sw, /url\.pathname\.startsWith\("\/cdn-cgi\/"\)/);
  assert.match(sw, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(sw, /searchParams\.has\("signin"\)/);
  assert.doesNotMatch(sw, /isAccessishResponse/);
  assert.doesNotMatch(sw, /redirect:\s*"manual"/);
  // Old caches are only removed once the new one has the required files.
  assert.match(sw, /if \(await newCacheIsFilled\(\)\)/);
  // Only public assets are precached ("/" is behind Access).
  const shell = sw.match(/const PUBLIC_SHELL = \[([\s\S]*?)\];/)[1];
  assert.doesNotMatch(shell, /"\/",/);
});

test("manifests start at /, and the Update button only appears for a waiting worker", () => {
  for (const file of ["public/manifest.json", "public/manifest.webmanifest"]) {
    assert.equal(JSON.parse(read(file)).start_url, "/", file);
  }
  const app = read("public/app.js");
  assert.match(app, /reg\.waiting && navigator\.serviceWorker\.controller\) showUpdateBanner\(\)/);
  assert.doesNotMatch(read("public/index.html"), /data-apply-update/);
});

test("update banner is fixed at the top, safe-area aware, never on first install, reloads once", () => {
  const app = read("public/app.js");
  const css = read("public/styles.css");
  assert.match(app, /id = "update-banner"/);
  assert.match(
    app,
    /New version ready<\/span><button type="button" class="primary-btn" data-apply-update>Update<\/button>/
  );
  assert.match(app, /sw\.state === "installed" && navigator\.serviceWorker\.controller/);
  assert.match(app, /let updateReloading = false;/);
  assert.doesNotMatch(app, /update-toast/);
  const banner = css.match(/\.update-banner \{[\s\S]*?\n\}/)[0];
  assert.match(banner, /position: fixed;\s*top: 0;/);
  assert.match(css, /--update-h: calc\(\d+px \+ env\(safe-area-inset-top/);
  assert.match(css, /html\.has-update-banner body \{\s*padding-top: var\(--update-h\);/);
  assert.match(css, /html\.has-update-banner \.topbar \{\s*top: var\(--update-h\);/);
  assert.doesNotMatch(css, /\.update-toast/);
});
