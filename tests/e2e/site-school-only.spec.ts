import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Public site, variant B (the paid path is off): school path only, with the layout closed up.

test("variant B mentions nothing from the independent path", async ({ page }) => {
  await page.goto("/");
  const body = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  expect(body).not.toMatch(/Independent|Google Meet|\$/);
  expect(body).not.toContain("go independent");
  await expect(page.locator(".pcard")).toHaveCount(1);
  await expect(page.locator(".pgrid")).toHaveClass(/one/);
  await expect(page.locator(".tgrid")).toHaveClass(/two/);
  await expect(page.locator(".cols")).toHaveClass(/one/);
});

test("variant B hides Pricing", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Pricing" })).toHaveCount(0);
  const res = await page.goto("/pricing");
  expect(res?.status()).toBe(404);
});

for (const width of [375, 1280]) {
  test(`variant B has no axe violations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
}
