# AGENTS.md

Guidance for AI agents and assistants working in a repo created from this template.

## Project context

Fill this in for each new app (do not leave the placeholders):

- **App name:**
- **Purpose:**
- **Public vs private:** public (no Access) or private (Cloudflare Access email one-time PIN). The template's session handling assumes a private app; for a public app, drop the identity API calls and the Session expired card rather than leaving them to fire.
- **Users:** who can sign in, if private
- **Live URL:** (workers.dev, after first deploy)

## Stack

- Cloudflare Worker + static assets (`src/worker.js`, `public/`). This is Workers, not Pages.
- Vanilla HTML, CSS, and JavaScript. No framework, no external CDNs.
- Optional D1 (`migrations/`, `DB` binding) for per-user data.
- Optional Cloudflare Access JWT checks (`src/auth.js`, `TEAM_DOMAIN` + `POLICY_AUD`).
- Config is `wrangler.jsonc` only. Do not add a `wrangler.toml`.
- Tooling: Wrangler, Node test runner, Playwright overflow suite, Prettier (see Code standard). No Docker.

## Conventions

- File layout (see Code standard): `src/` for the Worker and auth, `public/` for the shell, `migrations/` for D1, `test/` for unit + Playwright, `docs/` for Access setup.
- `public/session.js` holds the session classifier and `signInUrl()`; it is a public PWA asset (add it to the Access bypass list).
- `public/launch.html` is not a checked-in file. The Worker serves the app shell at `/launch.html` and at `/`. The manifest `start_url` should be `/` (see PWA rules).
- Bump the service worker cache name in `public/sw.js` on every release (`app-name-shell-vN`).
- Stamp the footer version (short commit + America/New_York date) with `npm run stamp` before deploy. `npm run deploy` does this automatically.
- Keep tab labels to one short word so the 3×2 phone grid fits.
- User-owned D1 rows are always scoped by the verified Access email. Never trust a client-supplied email.

## Code standard

Every app made from this template should follow the same standard. The config files are copied from this repo; change them here first.

- **Formatting:** Prettier `3.10.1` (pinned) with `.prettierrc.json`: 2 spaces, double quotes, semicolons, `printWidth` 120, `trailingComma` `es5` (none in JSON/JSONC/manifests), LF. `.editorconfig` sets UTF-8, LF, final newline and trimmed whitespace for editors. Run `npm run format` before committing; `npm run format:check` runs in CI. Prettier covers JS, CSS, JSON/JSONC and checked-in HTML; Markdown (`AGENTS.md`, `nightly-check.md`, docs), generated files (`public/version.js`, built pages) and old-SW test fixtures are in `.prettierignore` and are not reformatted.
- **Naming:** files and folders `kebab-case` (Python build scripts keep `snake_case`); JS variables and functions `camelCase`, classes `PascalCase`, module constants `UPPER_SNAKE_CASE`; CSS classes `kebab-case`; D1 tables and columns `snake_case`; migrations `NNNN_snake_case.sql`; tests `test/<topic>.test.js` (Node runner) and `test/<topic>.spec.js` (Playwright).
- **Layout:** `src/worker.js` + `src/auth.js` (Worker), `public/` (static shell), `migrations/`, `test/` (old-SW copies in `test/fixtures/`), `docs/`, `scripts/`. Config is `wrangler.jsonc`.
- **PWA files:** `manifest.json` and `manifest.webmanifest` (identical) with `id`, `name`, `short_name`, `description`, `start_url`, `scope`, `display: standalone`, `background_color`, `theme_color`, `orientation`, `icons` in that order; icons `icon-192.png`, `icon-512.png`, `icon-192-maskable.png`, `icon-512-maskable.png` (`purpose` `any` / `maskable`, maskable art inside the 80% safe zone). `public/sw.js` keeps one cache named `<app>-shell-vN`, a header comment listing the PWA rules it follows, a `PUBLIC_SHELL` precache list of public assets only, and `public/offline.html` as the last-resort page when offline with no cached shell. Any new public file must also be added to the Worker's public asset list, the preview mock and the Access PWA-assets bypass (`docs/ACCESS_SETUP.md`).
- **Commits:** keep formatting-only commits separate from behavior changes so they can be reviewed quickly. A formatting change to a shell file still needs a SW cache bump.

## PWA rules (read before any change)

These rules come from bugs that actually shipped in private PWAs behind Cloudflare Access. Keep this section the same in every app repo made from this template. Reference code that follows these rules: `public/sw.js`, `public/session.js`, `test/preview-server.mjs` and `test/session.spec.js` in this repo.

### Naming: no personal info in public names

- The workers.dev subdomain, Worker names, custom domains, repo names, and the app title must be generic. No real names, surnames, family members, church, employer, street, or town.
- Why: every app URL shows `<app>.<subdomain>.workers.dev`, including the Cloudflare Access sign-in page, so anyone you send a link to (or anything that scrapes links) sees it. Renaming the subdomain later moves every Worker at once, kills the old URLs with no redirect, and forces every user to reinstall the PWA, sign in again, and re-enable push.
- Before the first deploy, check the account's current subdomain. If it contains personal info, or no app exists yet, stop and work with the user to pick a generic name (e.g. a made-up word or a neutral phrase), and confirm it's free before any deploy.

### No personal info in public files

- Everything in `public/` (HTML, JS, CSS, `manifest*`, `sw.js`, icons) is served **without login**: the "PWA assets" Access bypass app lists those paths, and public sites have no login at all. Anyone with the URL can fetch it, and the service worker precache list shows exactly which files exist.
- Never hardcode emails, names (yours, family, friends, church, employer), phone numbers, street addresses, Access allow-lists, account or zone IDs, tokens, or demo/mock data built from real people in a public file. Use `you@example.com`-style placeholders.
- Owner, admin and role checks run **server-side after JWT verification**. The API returns only a flag (for example `{ "canSeeAll": true }`), never the list of allowed addresses. A client-side `if (email === "...")` is a leak even when the real data is protected.
- Demo or sample data for local preview must use made-up people on `example.com`, and stay gated to `localhost`.
- Add and keep `test/public-pii.test.js`: it scans the public asset directory and fails on any email address (other than `@example.*` and `@users.noreply.github.com`) or phone number. Don't weaken it to land a change; fix the file.
- Why: an app once shipped its two owners' emails in a public `app.js` to decide who was an admin. The data was safe behind Access, but the addresses were readable by anyone with the URL. Keep Access allow-lists and server-side admin lists in Worker code or env vars, never in `public/`.
- Check before merging: `rg -n -i "@[a-z0-9-]+\.[a-z]{2,}" public` shows only placeholders, and `curl -s https://<app>.<your-subdomain>.workers.dev/<each public file>` after deploy shows the same.

### Auth and Cloudflare Access

- [ ] **Sign in = full top-level navigation to the app root with a cache-buster: `location.href = "/?signin=" + Date.now()`.** Access answers with a 302 to `<team>.cloudflareaccess.com/cdn-cgi/access/login/<host>?...`. *Why:* a bare `/cdn-cgi/access/login` on the app host 404s, and `/api/me` lands the user on raw JSON.
- [ ] **No Sign out button. Never link to `/cdn-cgi/access/logout`.** *Why:* every app shares one Access team domain, so that URL ends the session in **every** app at once. A global logout silently signs users out of every app on the team, which looks like a bug in whichever app they open next.
- [ ] Every private PWA shows a **"Session expired, tap to sign in"** card (fits a 360px screen) that uses the Sign in navigation above. Never show raw `Failed to fetch`, never a "Refresh to sign in" message (an installed app has no refresh button).
- [ ] Classify "session expired" only on: `response.type === "opaqueredirect"`, a 401/403, a final URL on `cloudflareaccess.com`, or a `TypeError` on an `/api` call while `navigator.onLine`. A 200 JSON response (any `application/json; charset=...`) **always passes**. *Why:* treating `redirect: "manual"` opaque responses, any 3xx or content-type quirks as expired locks users out on a normal cookie-refresh 302.
- [ ] Offline (`!navigator.onLine`) shows **Offline**, not Session expired.
- [ ] Identity comes from a verified `Cf-Access-Jwt-Assertion`, never the `Cf-Access-Authenticated-User-Email` header alone.
- [ ] Before blaming Access (allow-list edits, expiry, "Cloudflare logged you out"), **read the Access authentication and audit logs first**. Report only what the logs show.
- [ ] Never change Access policies, session duration or other security settings without the owner's explicit approval. Adding emails the owner names is OK; warn first that people may need to sign in again.

### Service worker and caching

- [ ] **Never serve a cached shell (or `launch.html`) in place of a redirect.** Navigations are network-first; pass 3xx/opaque redirects straight back to the browser (`fetch` with default `redirect: "follow"` for navigations, or return `Response.redirect`). Use the cached shell **only** when the fetch throws and the device is offline. *Why:* this one pattern causes stuck landing pages, endless "Failed to fetch", a Sign in that does nothing and reload loops.
- [ ] **Never intercept** `/sw.js`, `/cdn-cgi/*`, `/api/*`, or navigations with `?signin=`. Return early before `respondWith`. *Why:* a stuck client must always be able to fetch a fixed `/sw.js` and reach Access.
- [ ] Never cache `/api` or auth responses.
- [ ] Activation must not leave the app with no usable shell: precache only public assets that return 200 without a session; never precache Access-protected pages with `redirect: "manual"` and assume they succeeded; never fall back from `/` to `/launch.html`. Delete old caches only after the new cache is populated. *Why:* an update that deletes the old shell cache, fails to precache a protected page, and serves `/launch.html` at `/` leaves the app unusable.
- [ ] `launch.js` (or any landing page) auto-redirects only from `/launch.html`, never when served at `/` (prevents reload loops). Manifest `start_url` is `/`.
- [ ] Bump the cache name (`<app>-shell-vN`) on every shell change. `clients.claim()` on activate; `skipWaiting()` when the user taps Update (calling it on install is fine only for an urgent fix that must reach phones stuck on a broken worker).
- [ ] When fixing a SW bug, also handle phones still running the **old** worker (e.g. Sign in unregisters the SW first, or the fix works with the old SW in control). Keep the old SW as a test fixture.

### Updates

- [ ] Show an **Update** button only when a new SW is waiting (`registration.waiting`, or a newly installed worker behind a controller). No always-visible Refresh/Update button. Tap = post `SKIP_WAITING`, reload on `controllerchange`.
- [ ] The update banner ("New version ready" + **Update** button, `role="status"`) is a compact bar fixed at the **top** of the screen, so it stays visible while scrolling. It respects `env(safe-area-inset-top)`, pushes the page down while visible (body top padding, sticky headers offset by the banner height) and never covers header controls or Back buttons. It never appears on first install (a controller must already exist). Update reloads exactly once on `controllerchange` (loop guard plus a short fallback). Keep the wording identical in every app. *Why:* a bottom toast is easy to miss and sits under the home bar; John asked for it at the top, following the scroll.
- [ ] Call `registration.update()` on app open and on `visibilitychange` to visible.

### Navigation and history

- [ ] **Every non-home view has a visible Back button** at the top, and its nav tab toggles to Close.
- [ ] Opening a view does `history.pushState` (one entry); Android Back / `popstate` returns to the previous view; closing pops instead of pushing (no loops). Do not use `replaceState` for view changes. *Why:* a view opened with `replaceState` and no back button means the Android back gesture exits the app.
- [ ] A fresh launch always opens the home view.

### Layout and UI

- [ ] No overlapping controls. Assert header children's bounding boxes don't intersect at 360×740, 390×844, 412×915 and 844×390 (and any rotated mode). *Why:* a control sitting on top of the logo or version string is easy to miss in testing.
- [ ] Minimal header: no logo/title row, account chip, mode pill or redundant buttons on a phone. The version string lives in settings/controls, not the header.
- [ ] Icons are Material Symbols glyphs (inline SVG, `currentColor`, no CDN) with `aria-label`; pressed state = filled accent background, not a spinning icon.
- [ ] Prefer pure CSS for view toggles (e.g. rotate = `html.rotated` class). Do not use `screen.orientation.lock` or `requestFullscreen`; they need fullscreen, fail on stale WebAPKs, need two taps and leave the phone stuck. Don't persist such toggles across reloads.
- [ ] Canvas/size-dependent elements: size from the container's `clientWidth/clientHeight × devicePixelRatio`, skip zero sizes, and re-measure on `ResizeObserver`, window and `visualViewport` resize, `transitionend`, a double `requestAnimationFrame` after a toggle, and when a hidden view is shown again. *Why:* a canvas sized once at load shrinks into a corner after rotate.
- [ ] Hide empty status elements (no stray dashes/marks).
- [ ] Test portrait, landscape **and** the rotated mode at phone size (360–412px wide, 150% text). No horizontal overflow (`scrollWidth <= clientWidth`).

### Production hygiene

- [ ] **No demo / mock / sample-data mode in production.** Gate any demo path to `localhost` only and test that gate. *Why:* an app that silently falls back to demo data on an expired session misleads users and refuses writes.
- [ ] No debug pills ("Live data"), mode badges or test banners in production UI.
- [ ] No global logout (see Auth). No Cloudflare/"Live" dashboard buttons in the app.

### Testing

- [ ] **Mocks must behave exactly like Access:** protected paths (`/`, `/api/*`, protected HTML) 302 to `https://<team>.cloudflareaccess.com/cdn-cgi/access/login/<host>?...` when signed out; a bare `/cdn-cgi/access/login` on the app host returns **404**; public PWA assets (`/launch.html`, `/sw.js`, manifest, icons) return 200. *Why:* a mock that answers `/cdn-cgi/access/login` with a 302 lets tests pass while production 404s.
- [ ] Headless Chrome test of the **expired-session flow with the SW in control**: load signed in → SW controls page → expire session → reload/reopen → Session expired card → tap Sign in → lands on the Access login URL. Also run it with the previous SW version in control (upgrade path).
- [ ] Test the installed-PWA path (`start_url`, standalone display mode), not only a browser tab.
- [ ] Test every new view's Back button, `history.back()` and the tab toggle.
- [ ] Assert user-facing behavior, not implementation details. Don't weaken a test to land a change.

### Deploy

- [ ] Every app deploys through **Workers Builds on merge to `main`**. If a repo has no build trigger, say so and deploy with `npx wrangler deploy` only for the merged change; ask the owner before setting one up.
- [ ] After deploy, verify the live version: `curl -s https://<app>.<your-subdomain>.workers.dev/sw.js | grep <cache-name>` shows the new cache version (public, no session needed). Don't report "live" until that matches.
- [ ] Tell users to close and reopen the installed app once to pick up a new SW.

### Pre-merge checklist (put the results in the PR description)

- [ ] No personal info in public files: `npm test` includes `test/public-pii.test.js` (no emails or phone numbers under `public/`), and owner/role checks are server-side flags only.
- [ ] No personal info in the subdomain, Worker name, domain, app title, or any committed file.

- [ ] `npm test` passes, including the Access-exact mock and the expired-session SW test.
- [ ] Sign in goes to `/?signin=<ts>`; no `/cdn-cgi/access/login` or `/cdn-cgi/access/logout` links anywhere (`rg -n "cdn-cgi/access/(login|logout)" public src` is empty, apart from comments/tests).
- [ ] SW: no cached shell over a redirect; `/sw.js`, `/cdn-cgi/*`, `/api/*`, `?signin=` bypassed; cache name bumped.
- [ ] Old-SW upgrade path tested.
- [ ] Every view has a Back button; Android Back works (pushState).
- [ ] Screenshots at 360/412 portrait, landscape and rotated with 150% text; no overlap or overflow.
- [ ] No demo mode, debug pills or logout button reachable in production.
- [ ] Security audit section is complete; no Access or security-setting changes unless the owner approved them.
- [ ] After merge: Workers Builds ran (or manual deploy noted) and the public `/sw.js` shows the new version.

### Template code status

The template code follows these rules in the current service worker: `public/sw.js` (network-first navigations, redirects passed through, cache only offline, no interception of `/sw.js`, `/cdn-cgi/*`, `/api/*` or `?signin=`, public-only precache, old caches deleted only once the new one is filled), `public/session.js` (session classification and `signInUrl()`), `public/app.js` (Session expired card, no Sign out, local preview only on localhost without Access, Update only for a waiting worker), and `test/preview-server.mjs` (Access mock) with `test/session.spec.js` (expired-session flow with the SW in control). Keep them that way when you copy the template; don't regress to the old patterns.

## Phone layout (no horizontal overflow)

Android phones with large text settings have broken layouts in earlier apps: a units switch, the tab bar, and a form ran off the right edge.

- Before calling a layout done, test at 360–412px wide with 150% text.
- Every interactive element, toggle, and form field must sit inside the viewport. Assert `scrollWidth <= clientWidth`. Do not set `overflow-x: hidden` on `body` (or the shell) to hide a broken layout.
- Keep tab labels to one word so they fit the 3×2 grid under 1024px, with 44px minimum targets.
- Header rows stack on narrow screens. Long text such as emails ellipsizes.
- Form rows collapse to one column under 380px. Inputs use `min-width: 0`.
- As the final check, capture a 360px + 150% text screenshot of every tab and attach those images to the pull request.

Also: 12px gutters and 16px card padding on narrow screens; `box-sizing: border-box` and `min-width: 0` on flex/grid children; honor `prefers-reduced-motion`.

## Testing expectations

- `npm test` must pass before merge. That runs the Node unit tests (including security-header checks on HTML and API responses) and the Playwright overflow suite.
- The overflow suite checks `scrollWidth <= clientWidth` and that every tab button sits inside the viewport at 320/360/375/390/412/430 widths, 130% and 150% text, landscape, and 768/1024.
- Do not skip or weaken these tests to land a change.


## Notifications (optional; documentation only)

This template does **not** ship cron triggers, a `scheduled()` handler, Web Push APIs, VAPID code, service-worker push handlers, D1 push tables, or a notification prompt. Add those only when a specific app needs them. Put any cron or vars in `wrangler.jsonc`; do not add a `wrangler.toml`. This template's `users` table uses `email` as the primary key, so store push subscriptions by `user_email`.

### Flow

This is server-side Web Push, not the phone polling a database. The user taps Turn on; the Worker stores a subscription in D1. A Cloudflare cron wakes the Worker, which signs a payload with the VAPID private key and posts it to the browser push service (for example `fcm.googleapis.com`). That service wakes the app's service worker, which calls `showNotification`. An on-demand `POST /api/push/send` would use the same send path after it gets past Access.

Scheduled runs are invoked inside Cloudflare as `scheduled()` — there is no HTTP request and no Access check. On-demand sends are ordinary HTTPS requests from the public internet, so a whole-host Access app will 302 them to the email-code login page unless a path-scoped Service Auth app exists.

### Hourly cron and local-hour dispatch

Cron triggers belong to a single Worker. There is no account-wide or shared timer. One hourly trigger (`crons = ["0 * * * *"]`) is enough to handle daylight saving: compute the local hour in your time zone on each tick (with `Intl.DateTimeFormat`) and send only when it matches. Do not add separate UTC crons for standard and daylight time; that wastes free slots. Hours that do not match are a no-op and must not write the send log. Test hour dispatch across standard time, daylight time, spring-forward and fall-back.

The Cloudflare free plan has a small account-wide cap on cron triggers, shared across every Worker, and each `crons` entry counts as one slot. Check the current numbers in the Cloudflare docs: [cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [limits](https://developers.cloudflare.com/workers/platform/limits/).

### Scheduler Worker with service bindings (optional)

If several scheduled apps would exceed the free slots, do not add a cron to every app. Create one small scheduler Worker with a single hourly trigger that calls the other apps through [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/). Those are internal Worker-to-Worker calls: they never hit the public internet or the Access login wall. Each app still implements the send logic and the local-hour check; the scheduler only wakes them.

### D1, VAPID, service worker, and prompt

- **D1:** a `push_subscriptions` table (scoped by user email) and a `push_send_log` table. The send log stores the push-service host only, never the full endpoint or keys. Delete stale `404`/`410` subscriptions when a send fails with those codes.
- **VAPID:** generate your own key pair (for example `npx web-push generate-vapid-keys`). The public key and subject are vars (`VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`). The private key is a Worker secret: `npx wrangler secret put VAPID_PRIVATE_KEY`. Never commit any key material.
- **Subscribe APIs (behind Access):** `GET /api/push/status`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`, and `POST /api/push/test` in `src/worker.js`. Scoped to the verified Access email.
- **Service worker:** `push` and `notificationclick` handlers in `public/sw.js`. The `push` handler must call `showNotification`. The worker must still never cache `/api` or `/cdn-cgi/`. Bump the cache name when you ship this.
- **UI:** a Turn on / Not now / Never ask again prompt. Keep CSP (`style-src 'self'`); no inline styles.

### On-demand send and the Access 302

If you add `POST /api/push/send`, authenticate it with either a Bearer secret (`PUSH_SEND_TOKEN`, compared in constant time) or a Cloudflare Access service-token JWT whose audience is a dedicated `POLICY_AUD_PUSH_SEND`. A normal reader Access login must not be accepted. Enforce body limits, a relative-only `url`, and a rate limit.

Set the send secret with `npx wrangler secret put PUSH_SEND_TOKEN`. A Bearer token alone is not enough at the edge: Access will **302** the request to the login page before the Worker runs. To allow production sends, add a **separate** self-hosted Access application:

- Path: `<app>.<your-subdomain>.workers.dev/api/push/send` only
- Policy: **Service Auth** (`non_identity`), including only a dedicated service token
- Do not use Bypass, and do not change the main Allow policy or the PWA-assets Bypass application

Copy that application's AUD into `POLICY_AUD_PUSH_SEND`. Keep the service-token client id and secret, and the `PUSH_SEND_TOKEN`, in a secrets manager or a mode `600` file outside the repo. Never print or commit them.

### Security audit items for push

When an app adds notifications, include these in that change's security audit (in addition to the usual audit below):

- Do not log endpoints, subscription keys, or token values. The send log stores the push-service host only.
- `/api/push/send` rejects a missing or wrong Bearer token and rejects a reader Access JWT. Subscribe, unsubscribe, and test require a verified Access JWT and are scoped to that email.
- The service worker `push` handler calls `showNotification` and still does not cache `/api` or auth responses.
- Stale `404`/`410` subscriptions are removed automatically.
- CSP and security headers stay intact; no inline styles or scripts.
- Cron stays off (or a no-op) until reminder hours are deliberately configured. Do not consume a free-plan cron slot by default.
- Do not add an Access Bypass for `/api/push/send`.

## Security audit (required before done)

Every build or change must pass this audit before it counts as finished. List the results in the pull request description.

- Run and pass the header tests. `/`, HTML, API, and asset responses must include CSP, HSTS (`max-age=31536000; includeSubDomains`, no preload), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and Permissions-Policy.
- For a private app, an unauthenticated API call must return 401 or an Access redirect, and the Worker must verify the Access JWT. Never trust the `Cf-Access-Authenticated-User-Email` header alone.
- No secrets or tokens in code, logs, or GitHub secrets. `.dev.vars` stays gitignored.
- No external scripts, CDNs, or trackers. No inline scripts. Do not loosen CSP.
- D1 queries are parameterized and scoped to the verified user.
- User input is escaped. Do not assign untrusted text to `innerHTML`.
- `npm audit` reports no high or critical issues.
- The service worker never caches `/api` or auth responses.

## Deploy

- Host on Cloudflare Workers (not Pages) with Workers Builds on `main`.
- Deploy command: `npx wrangler deploy` (or `npm run deploy`, which stamps the version first).
- Connect the repo in the Cloudflare dashboard under Workers Builds. Do not put API tokens in GitHub secrets.
- D1 migrations are not applied by a deploy. Run `npm run db:migrate:remote` only with the owner's approval.
- For private apps, enable Access before the first production deploy that turns JWT checks on. See `docs/ACCESS_SETUP.md`.
- `env.previews` in `wrangler.jsonc` is there so Workers Builds branch checks have a previews env and do not fail when that env is missing. Do not point a preview D1 binding at the production database.

## Do not

- Never touch Access, auth, JWT verification, security headers, or CSP without explicit owner approval.
- Never trust the `Cf-Access-Authenticated-User-Email` header (or any other email header) alone. Identity comes from a verified `Cf-Access-Jwt-Assertion`.
- Never put a Cloudflare API token in GitHub secrets or in the repo. Never print tokens, secrets, or session values.
- No external CDNs, analytics, or trackers.
- Never forward the browser's conditional headers (`If-None-Match`, `If-Modified-Since`) to `ASSETS` when serving the app shell — that 304 used to become a 502 on the phone.
- Do not delete user data, reset D1, or drop tables.
- Do not touch other repos or existing sites. Work only in this app's repository.
- Never set `DEV_AUTH_BYPASS=true` in `wrangler.jsonc`. Local bypass belongs only in gitignored `.dev.vars` and only works on localhost.
