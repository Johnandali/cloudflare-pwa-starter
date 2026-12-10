// Headless checks of the signed-out / expired-session flow against the Access mock,
// with the service worker in control. These are the flows that broke on real phones.
import { test, expect } from "@playwright/test";

const PORT = Number(process.env.PREVIEW_PORT || 8807);
const APP = `http://127.0.0.1:${PORT}`;
const TEAM = `http://127.0.0.1:${PORT + 1}`;
const LOGIN_PATH = new RegExp(`^/cdn-cgi/access/login/127\\.0\\.0\\.1:${PORT}$`);

async function signIn(page) {
  await page.goto("/");
  // Signed out: Access 302s / to the team login page.
  await expect(page).toHaveURL((u) => u.origin === TEAM && LOGIN_PATH.test(u.pathname));
  await page.click("#mock-access-continue");
  await expect(page).toHaveURL(`${APP}/`);
  await expect(page.locator("nav.tabs")).toBeVisible();
}

async function waitForControllingWorker(page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload();
  }
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
}

async function expireSession(context) {
  await context.clearCookies();
}

test.describe.configure({ mode: "serial" });

test("mock behaves like Access: bare login 404s, protected paths 302, public assets 200", async ({ request }) => {
  const bare = await request.get(`${APP}/cdn-cgi/access/login`, { maxRedirects: 0 });
  expect(bare.status()).toBe(404);
  const logout = await request.get(`${APP}/cdn-cgi/access/logout`, { maxRedirects: 0 });
  expect(logout.status()).toBe(404);
  for (const path of ["/", "/api/me", "/api/notes", "/?signin=123"]) {
    const res = await request.get(`${APP}${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(302);
    expect(res.headers().location, path).toContain(`${TEAM}/cdn-cgi/access/login/127.0.0.1:${PORT}`);
  }
  for (const path of ["/sw.js", "/launch.html", "/app.js", "/session.js", "/manifest.webmanifest", "/icon-192.png"]) {
    const res = await request.get(`${APP}${path}`, { maxRedirects: 0 });
    expect(res.status(), path).toBe(200);
  }
});

test("signed in with the SW in control, an expired session reload goes to the Access login (never the cached shell)", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForControllingWorker(page);
  await expireSession(context);
  await page.reload();
  await expect(page).toHaveURL((u) => u.origin === TEAM && LOGIN_PATH.test(u.pathname));
  await expect(page.locator("#mock-access-login")).toBeVisible();
});

test("session expiring while the app is open shows the Sign in card; Sign in reaches the login and back", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForControllingWorker(page);
  await expireSession(context);

  // A write after expiry: the API 302s cross-origin, fetch throws, the app is online → expired.
  await page.locator('nav.tabs [data-tab="notes"]').click();
  await page.fill("#note-title", "After expiry");
  await page.click('[data-note-form] button[type="submit"]');
  const card = page.locator(".session-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Session expired, tap to sign in");
  await expect(page.locator("body")).not.toContainText("Failed to fetch");
  await expect(page.locator("body")).not.toContainText(/demo/i);

  // No Sign out anywhere.
  await expect(page.locator("[data-logout]")).toHaveCount(0);
  await expect(page.getByText("Sign out", { exact: true })).toHaveCount(0);

  const navigations = [];
  page.on("request", (req) => {
    if (req.isNavigationRequest()) navigations.push(req.url());
  });
  await card.locator("[data-signin]").click();
  await expect(page).toHaveURL((u) => u.origin === TEAM && LOGIN_PATH.test(u.pathname));
  expect(navigations.some((u) => new RegExp(`^${APP}/\\?signin=\\d+$`).test(u))).toBe(true);
  expect(navigations.some((u) => u === `${APP}/cdn-cgi/access/login`)).toBe(false);

  await page.click("#mock-access-continue");
  await expect(page).toHaveURL(`${APP}/`);
  await expect(page.locator(".session-card")).toHaveCount(0);
  await expect(page.locator("nav.tabs")).toBeVisible();
});

test("a valid 200 JSON session never shows Session expired", async ({ page }) => {
  await signIn(page);
  await waitForControllingWorker(page);
  await page.reload();
  await expect(page.locator("nav.tabs")).toBeVisible();
  await expect(page.locator(".session-card")).toHaveCount(0);
  await page.locator('nav.tabs [data-tab="notes"]').click();
  await page.fill("#note-title", "Saved while signed in");
  await page.click('[data-note-form] button[type="submit"]');
  await expect(page.locator(".notice.ok")).toContainText("Note saved.");
  await expect(page.locator(".session-card")).toHaveCount(0);
});

test("offline with the SW in control shows the cached shell and Offline, not Session expired", async ({
  page,
  context,
}) => {
  await signIn(page);
  await waitForControllingWorker(page);
  // Let the SW finish caching public assets.
  await expect.poll(() => page.evaluate(async () => Boolean(await caches.match("/index.html")))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("nav.tabs")).toBeVisible();
  await expect(page.locator("body")).toContainText("Offline");
  await expect(page.locator(".session-card")).toHaveCount(0);
  await context.setOffline(false);
});
