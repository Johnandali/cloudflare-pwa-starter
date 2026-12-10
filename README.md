# PWA starter

A **template repository** for Cloudflare Workers PWAs. Use it to start a new app with a Worker + static-assets setup, dark theme, phone-safe layout, installable PWA, optional Cloudflare Access login, and optional D1.

This is a **Cloudflare Worker**, not Pages.

Nothing in this repository is tied to a specific Cloudflare account. Everything you need to fill in is a placeholder (see **Placeholders to fill in** below). No keys, tokens, account IDs or database IDs are committed.

## Use this template

1. On GitHub, open this repository and click **Use this template** → **Create a new repository** (or fork/clone it).
2. Create it as a **private** repository under your own account or organization. Give it the new app's name.
3. Clone the new repo. Do not push changes back to the starter unless you are updating the starter itself.
4. Rename the app:
   - `wrangler.jsonc`: `name` and `env.previews.name` (for example `my-app` and `my-app-previews`)
   - `public/manifest.json` and `public/manifest.webmanifest`: `name`, `short_name`, `description`
   - `public/index.html` title and Apple titles
   - `public/app.js`: `APP_TITLE`
   - `public/sw.js`: cache name (`my-app-shell-v1`)
   - `package.json`: `name`
   - `AGENTS.md`: fill in **Project context**
5. Replace the placeholder icons in `public/` if you want a custom mark.
6. In the Cloudflare dashboard, open **Workers Builds**, connect this repo, production branch `main`, deploy command `npx wrangler deploy` (or `npm run deploy` to stamp the footer version first).
7. For a **private** app, follow `docs/ACCESS_SETUP.md` (main Access application plus a PWA-assets bypass for the manifest, icons, `sw.js`, `launch.html`, and shell files). For a **public** app, do not enable Access and leave `TEAM_DOMAIN` / `POLICY_AUD` commented out.
8. If the app needs a database, create a D1 database, uncomment the `d1_databases` binding (and a separate preview database under `env.previews`), then apply `migrations/` with `npm run db:migrate:local` / `npm run db:migrate:remote`.
9. On every release, bump the service worker cache name in `public/sw.js` and deploy. Installed phones pick up the new version after a close/reopen, or by tapping **Update** in the bar fixed at the top of the screen (it only appears when a new version is waiting).

## Placeholders to fill in

Nothing below is committed with a real value. Replace each one in your own app repo:

| Placeholder | Where | What to put there |
| --- | --- | --- |
| `app-name`, `app-name-previews` | `wrangler.jsonc`, `package.json`, `public/sw.js`, manifests | Your Worker / app name (the Worker name becomes `<name>.<your-subdomain>.workers.dev`). |
| `<your-subdomain>` | `docs/ACCESS_SETUP.md` | Your account's workers.dev subdomain (Cloudflare dashboard → Workers & Pages). |
| `<your-team>` | `wrangler.jsonc`, `.dev.vars.example`, `docs/ACCESS_SETUP.md` | Your Zero Trust team name, giving `https://<your-team>.cloudflareaccess.com`. Only for private apps. |
| `POLICY_AUD` / `REPLACE_WITH_ACCESS_AUD` | `wrangler.jsonc` | The Application Audience (AUD) tag of your Access application. |
| `REPLACE_WITH_D1_ID`, `REPLACE_WITH_PREVIEW_D1_ID` | `wrangler.jsonc` (commented `d1_databases`) | IDs printed by `npx wrangler d1 create <name>`. Use a separate preview database. |
| KV namespaces, R2 buckets, routes, custom domains | `wrangler.jsonc` | None are configured. Add your own bindings only when the app needs them. |
| `dev@example.com` | `src/auth.js` | Fallback email for the localhost-only dev bypass. Override with `DEV_AUTH_EMAIL` in `.dev.vars`. |
| Web Push (VAPID) keys | not included | Not part of this template. If you add push, generate your own keys (for example `npx web-push generate-vapid-keys`), keep the public key in a Worker var, store the private key with `npx wrangler secret put VAPID_PRIVATE_KEY`, and never commit it. |

Your Cloudflare account id is not needed in config. Wrangler picks it up after `npx wrangler login`, or from `CLOUDFLARE_ACCOUNT_ID` in your own shell.

## Local development

```bash
npm install
npm run dev          # stamps the version, then wrangler dev (usually http://localhost:8787)
npm test             # unit tests + Playwright overflow suite
```

Optional local Access bypass (localhost only): copy `.dev.vars.example` to `.dev.vars` and set `DEV_AUTH_BYPASS=true`. Never put that flag in `wrangler.jsonc`.

## Layout and tests

Before calling a change done, run the **Security audit** in `AGENTS.md` and list the results in the pull request.

The overflow suite must stay green. It checks common phone widths, 130% / 150% text, landscape, and 768 / 1024. See **Phone layout** in `AGENTS.md`. Do not hide horizontal overflow with `overflow-x: hidden` on `body`.

## What is intentionally not in this template

- No Cloudflare API tokens, and no GitHub Actions secrets for Cloudflare. Deploys go through Workers Builds in the dashboard.
- No Cross-Origin-Opener-Policy header.
- No `observability` block in `wrangler.jsonc`.
- No `wrangler.toml`. Use `wrangler.jsonc` only.
- This repository is not deployed as a live Worker.
