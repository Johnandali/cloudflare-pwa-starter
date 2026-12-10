# Cloudflare Access setup

Use this for a **private** app. Skip this file entirely for a **public** app — do not create an Access application, and leave `TEAM_DOMAIN` and `POLICY_AUD` commented out in `wrangler.jsonc`.

Your Cloudflare Zero Trust team domain looks like `https://<your-team>.cloudflareaccess.com` (set under Zero Trust → Settings → Custom pages / team name). This guide assumes email one-time PIN codes (a 6-digit code, not a clickable magic link).

## 1. Main Access application

1. In Zero Trust, go to **Access → Applications → Add an application → Self-hosted**.
2. Application name: the app name. Session duration: 1 week or 1 month (friendlier for installed PWAs).
3. Application domain: the `workers.dev` hostname, for example `app-name.<your-subdomain>.workers.dev`. Leave the path blank so it covers the whole host, including `/api/*`.
4. Login method: **One-time PIN**.
5. Allow policy: **Include → Emails**, with every invited address.
6. Copy the **Application Audience (AUD) Tag** from the application overview.

## 2. PWA-assets bypass application

The main application should stay over the hostname so `/` and `/api/*` require a sign-in. Create a second self-hosted Access application (or a bypass policy) so the installable app can load its shell and update the service worker.

Bypass (action: Bypass, or a separate app with a Bypass policy and no identity requirement) these paths only:

- `/manifest.json`
- `/manifest.webmanifest`
- `/sw.js`
- `/launch.html`
- `/launch`
- `/offline.html` (offline fallback page; no data)
- `/index.html` (the shell file; `/` itself stays protected by the main app if you want a first-visit Access prompt in the browser)
- `/styles.css`
- `/app.js`
- `/session.js`
- `/version.js`
- `/icon-192.png`
- `/icon-512.png`
- `/icon-192-maskable.png`
- `/icon-512-maskable.png`

Do not bypass `/api/*`. API routes must still present a verified `Cf-Access-Jwt-Assertion`.

## 3. Worker config

Put the team domain and AUD in `wrangler.jsonc` (and in `env.previews` if the preview hostname has its own Access app). They are identifiers, not secrets, and dashboard-only vars are overwritten on each `wrangler deploy`.

```jsonc
"vars": {
  "TEAM_DOMAIN": "https://<your-team>.cloudflareaccess.com",
  "POLICY_AUD": "<aud-tag-from-the-access-app>",
  "DEV_AUTH_BYPASS": "false"
}
```

Never set `DEV_AUTH_BYPASS` to `"true"` in `wrangler.jsonc`. For local work only, copy `.dev.vars.example` to `.dev.vars`.

The Worker verifies `Cf-Access-Jwt-Assertion` against the team's certs (`https://<your-team>.cloudflareaccess.com/cdn-cgi/access/certs`) and the AUD, and fails closed on a missing or invalid token. It does not trust the `Cf-Access-Authenticated-User-Email` header alone.

## 4. Preview URLs

`wrangler.jsonc` sets `preview_urls` to `false` at the top level and in `env.previews`. A main-hostname Access policy does not cover `https://<version>-<name>.<subdomain>.workers.dev`. Leave preview URLs disabled for private apps, or put Access on them if you ever turn them on.

## 5. Cutover order

1. Enable the main Access application and confirm an incognito visit shows the email code prompt.
2. Add the PWA-assets bypass and confirm `/manifest.webmanifest`, `/sw.js`, and `/launch.html` load without a login, while `/api/me` does not.
3. Set `TEAM_DOMAIN` and `POLICY_AUD`, then deploy.
4. If the app uses D1, apply migrations with the owner's approval (`npm run db:migrate:remote`).
