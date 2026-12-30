import { expect, test } from "@playwright/test";
import { failOnPageErrors, login } from "./helpers";

test("Owner: judul, ekspor dan nominal panjang tetap terbaca di tiga ukuran", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/control/briefing");
  const heading = page.getByRole("heading", { name: "Ringkasan Harian", exact: true });
  await expect(heading).toBeVisible({ timeout: 60_000 });
  const toolbar = heading.locator("../..");
  await expect(page.getByRole("button", { name: "Segarkan ringkasan" })).toBeEnabled({ timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1366, 820, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await expect(toolbar.locator('a[href*="format=pdf"]')).toBeVisible();
    await expect(toolbar.locator('a[href*="format=xlsx"]')).toBeVisible();
    await expect.poll(() => toolbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    for (const action of await toolbar.locator("a, button").all()) {
      await expect.poll(() => action.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    if (width !== 820 && width !== 360) {
      const jpeg = await toolbar.screenshot({ type: "jpeg", animations: "disabled", quality: 65, scale: "css" });
      console.log("GARAGE_VIEW_OWNER_" + width + "=" + jpeg.toString("base64"));
    }
  }

  const partner = { partnerId: "a", partnerName: "Mitra Uji", partnerCode: "A",
    orderCount: 120, grossSales: 1234567890, netSales: 1234567890, totalCost: 1000000000,
    garageProfit: 234567890, liabilityTotal: 1000000000, paidAmount: 0,
    outstanding: 1000000000, unsettledLines: 0, lines: [] };
  await page.route("**/api/pos/partner-finance?*", route => route.fulfill({ json: { data: { partners: [partner] } } }));
  await page.route("**/api/finance/partner-settlements", route => route.fulfill({ json: { data: [] } }));
  await page.goto("/partners?tab=finance");
  const summary = page.getByRole("region", { name: "Ringkasan periode" });
  await expect(summary).toContainText("1.234.567.890", { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1366, 820, 390, 360]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    if (width !== 820 && width !== 360) {
      const jpeg = await summary.screenshot({ type: "jpeg", animations: "disabled", quality: 65, scale: "css" });
      console.log("GARAGE_VIEW_PARTNER_" + width + "=" + jpeg.toString("base64"));
    }
    await expect.poll(() => summary.evaluate(el => Math.max(...[el, ...el.querySelectorAll("p")].map(
      node => node.scrollWidth - node.clientWidth)))).toBeLessThanOrEqual(1);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
  check();
});
