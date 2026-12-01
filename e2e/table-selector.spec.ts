import { expect, test } from "@playwright/test";

import { failOnPageErrors } from "./helpers";

// Menu digital V3 F2 (Owner 1 Des 2026): dine-in = layar "Masuk meja" (nomor meja + kode 6 angka dari kasir), bukan pilih
// meja sendiri. Tes ini memeriksa layar pelanggan di HP; alur penuh kasir → tamu ada di e2e/table-access.spec.ts.
test("Masuk meja: dine-in meminta nomor meja + kode; kode untuk meja yang belum dibuka ditolak jelas @mobile", async ({ page }) => {
  const assertNoErrors = failOnPageErrors(page);
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("garage:menu-welcome:v1", "1");
    } catch {
      /* abaikan */
    }
  });
  await page.goto("/order");
  await page.getByTestId("order-type-dine-in").click({ timeout: 90_000 });
  const entry = page.getByTestId("table-access-entry");
  await expect(entry).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("table-picker")).toHaveCount(0);

  await page.getByTestId("table-access-table").fill("49");
  await page.getByTestId("table-access-code").fill("123456");
  await page.getByTestId("table-access-submit").click();
  // Meja 49 tidak pernah dibuka kasir di data uji → pesan jelas (atau shift belum dibuka), layar tetap terbuka.
  await expect(entry.getByRole("alert")).toBeVisible({ timeout: 30_000 });
  await expect(entry).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  assertNoErrors();
});
