import { test, expect } from "@playwright/test";

// The preview server mimics Cloudflare Access; sign in with its session cookie.
test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "CF_Authorization", value: "mock-session", domain: "127.0.0.1", path: "/" }]);
});

const TABS = ["home", "notes", "items", "log", "prefs", "about"];
const WIDTHS = [320, 360, 375, 390, 412, 430];
const TEXT_SCALES = [1, 1.3, 1.5];

async function applyTextScale(page, scale) {
  await page.addInitScript((value) => {
    document.documentElement.style.fontSize = `${16 * value}px`;
  }, scale);
}

async function assertNoHorizontalOverflow(page) {
  await page.waitForSelector("nav.tabs button");
  const metrics = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    const buttons = [...document.querySelectorAll("nav.tabs button")].map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        label: button.getAttribute("aria-label") || button.textContent.trim(),
      };
    });
    const toggles = [...document.querySelectorAll("[data-units], input, select, textarea, button")].map((el) => {
      const rect = el.getBoundingClientRect();
      return { left: rect.left, right: rect.right, label: el.getAttribute("aria-label") || el.id || el.tagName };
    });
    return {
      rootScroll: root.scrollWidth,
      rootClient: root.clientWidth,
      bodyScroll: body.scrollWidth,
      bodyClient: body.clientWidth,
      viewport: window.innerWidth,
      overflowHidden: getComputedStyle(root).overflowX === "hidden" || getComputedStyle(body).overflowX === "hidden",
      buttons,
      toggles,
    };
  });

  expect(metrics.overflowHidden, "do not hide overflow-x on html/body to mask a wide layout").toBe(false);
  expect(
    metrics.rootScroll,
    `html scrollWidth ${metrics.rootScroll} > clientWidth ${metrics.rootClient}`
  ).toBeLessThanOrEqual(metrics.rootClient);
  expect(
    metrics.bodyScroll,
    `body scrollWidth ${metrics.bodyScroll} > clientWidth ${metrics.bodyClient}`
  ).toBeLessThanOrEqual(metrics.bodyClient);

  for (const button of metrics.buttons) {
    expect(button.left, `tab "${button.label}" left ${button.left}`).toBeGreaterThanOrEqual(-1);
    expect(button.right, `tab "${button.label}" right ${button.right} vs ${metrics.viewport}`).toBeLessThanOrEqual(
      metrics.viewport + 1
    );
  }
  for (const el of metrics.toggles) {
    expect(el.right, `${el.label} extends past the viewport`).toBeLessThanOrEqual(metrics.viewport + 1);
    expect(el.left, `${el.label} starts before the viewport`).toBeGreaterThanOrEqual(-1);
  }
}

async function visitEveryTab(page) {
  for (const id of TABS) {
    await page.locator(`nav.tabs [data-tab="${id}"]`).click();
    await expect(page.locator(`nav.tabs [data-tab="${id}"]`)).toHaveAttribute("aria-current", "page");
    await assertNoHorizontalOverflow(page);
  }
}

for (const width of WIDTHS) {
  for (const scale of TEXT_SCALES) {
    test(`no overflow at ${width}px and ${Math.round(scale * 100)}% text`, async ({ page }) => {
      await applyTextScale(page, scale);
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await visitEveryTab(page);
    });
  }
}

test("no overflow in landscape at 844x390 with 150% text", async ({ page }) => {
  await applyTextScale(page, 1.5);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/");
  await visitEveryTab(page);
});

for (const width of [768, 1024]) {
  test(`no overflow at ${width}px tablet/desktop`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1024 });
    await page.goto("/");
    await visitEveryTab(page);
  });
}
