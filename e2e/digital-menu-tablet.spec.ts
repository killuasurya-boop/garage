import { expect, test } from "@playwright/test";

import { failOnPageErrors } from "./helpers";

// Menu digital V3 F5 (uji penerimaan #28): tablet 768×1024 — QR umum → pilih tipe → menu (tanpa kode meja sejak
// Owner 1 Des 2026; meja dipilih di checkout), tanpa overflow.
test("Menu digital di tablet 768: QR umum, Makan di Tempat, langsung ke menu tanpa overflow", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "viewport tablet diatur manual");
  const assertNoErrors = failOnPageErrors(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/order?source=qr");
  await page.getByTestId("welcome-start").click({ timeout: 90_000 });
  await expect(page.getByTestId("order-landing")).toBeVisible({ timeout: 30_000 });
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await noOverflow()).toBeLessThanOrEqual(1);
  await page.getByTestId("order-type-dine-in").click();
  await expect(page.getByRole("button", { name: /^Tambah / }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("table-access-entry")).toHaveCount(0);
  await expect(page.getByTestId("table-picker")).toHaveCount(0);
  expect(await noOverflow()).toBeLessThanOrEqual(1);
  if (process.env.V3_SHOTS) await page.screenshot({ path: `${process.env.V3_SHOTS}/tablet-menu.png` });
  assertNoErrors();
});
