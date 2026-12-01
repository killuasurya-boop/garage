import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { failOnPageErrors, login } from "./helpers";

// Menu digital V3 F2 (Owner 1 Des 2026): kasir membuka meja di POS (Lantai Atas → meja → kode 6 angka), tamu di HP lain
// membuka QR umum (/order), mengisi nomor meja + kode → masuk meja itu. Kode salah ditolak; satu meja tidak bisa dibuka 2×.
// Sejak Owner 1 Des 2026 kode meja bawaan MATI (opsional untuk acara ramai) → tes menyalakannya dulu lalu mematikan lagi.
test.describe.configure({ mode: "serial" });

async function setTableAccess(api: APIRequestContext, on: boolean) {
  const res = await api.fetch("/api/settings", { method: "PATCH", data: { tableAccessRequired: on }, headers: { "content-type": "application/json" } });
  expect(res.ok(), `PATCH /api/settings: ${res.status()}`).toBeTruthy();
}

async function openPos(page: Page) {
  await login(page, "kasir2@garage.id");
  await expect(page).toHaveURL(/\/pos/);
  const surface = page.locator("section.cashier-pos-surface[data-pos-v6]");
  const start = page.getByRole("button", { name: "Mulai Shift Kasir" });
  await expect(start.or(surface)).toBeVisible({ timeout: 90_000 });
  if (await start.isVisible().catch(() => false)) {
    await start.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Rp 100.000" }).click();
    await dialog.getByRole("button", { name: "Mulai Shift & Buka POS" }).click();
  }
  await expect(surface).toBeVisible({ timeout: 90_000 });
}

test("Sesi meja: kasir buka Meja (Lantai Atas) → tamu masuk dengan kode; kode salah ditolak", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop-1366", "satu proyek cukup (dua peran, dua browser)");
  test.setTimeout(240_000);
  const assertNoErrors = failOnPageErrors(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await login(ownerPage, "owner@garage.id");
  await setTableAccess(ownerContext.request, true);
  try {
    await openPos(page);

    await page.keyboard.press("F3");
    await page.getByTestId("pos-table-access-open").first().click();
    await page.getByTestId("pos-table-access-floor-2").click();
    const table = page.locator('[data-testid^="pos-table-access-table-"]').first();
    await expect(table).toBeVisible({ timeout: 30_000 });
    const tableNumber = ((await table.getAttribute("data-testid")) ?? "").replace("pos-table-access-table-", "");
    expect(Number(tableNumber)).toBeGreaterThanOrEqual(26);
    await table.click();
    const codeBox = page.getByTestId("pos-table-access-code");
    await expect(codeBox).toBeVisible({ timeout: 30_000 });
    const code = ((await codeBox.locator("p.font-mono").textContent()) ?? "").trim();
    expect(code).toMatch(/^\d{6}$/);
    await page.getByTestId("pos-table-access-done").click();

    // Meja yang sama tidak bisa dibuka lagi: tidak muncul di daftar meja kosong.
    await page.getByTestId("pos-table-access-open").first().click();
    await page.getByTestId("pos-table-access-floor-2").click();
    await expect(page.getByTestId(`pos-table-access-table-${tableNumber}`)).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Tamu: HP terpisah (konteks browser baru = cookie sendiri), QR umum.
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guest = await guestContext.newPage();
    try {
      await guest.addInitScript(() => {
        try {
          sessionStorage.setItem("garage:menu-welcome:v1", "1");
        } catch {
          /* abaikan */
        }
      });
      await guest.goto("/order");
      await guest.getByTestId("order-type-dine-in").click({ timeout: 90_000 });
      const entry = guest.getByTestId("table-access-entry");
      await expect(entry).toBeVisible({ timeout: 60_000 });

      const wrong = code === "000000" ? "111111" : "000000";
      await guest.getByTestId("table-access-table").fill(String(Number(tableNumber)));
      await guest.getByTestId("table-access-code").fill(wrong);
      await guest.getByTestId("table-access-submit").click();
      await expect(entry.getByRole("alert")).toContainText(/salah/i, { timeout: 30_000 });

      await guest.getByTestId("table-access-code").fill(code);
      await guest.getByTestId("table-access-submit").click();
      await expect(entry).toBeHidden({ timeout: 30_000 });
      await expect(guest.getByText(new RegExp(`Kamu di Meja ${tableNumber}`))).toBeVisible({ timeout: 30_000 });
      await expect(guest.getByText(/Lantai Atas/).first()).toBeVisible();

      // Muat ulang: sesi tetap (cookie), layar masuk tidak muncul lagi.
      await guest.reload();
      await expect(guest.getByText(new RegExp(`Kamu di Meja ${tableNumber}`))).toBeVisible({ timeout: 60_000 });
    } finally {
      await guestContext.close();
    }
    assertNoErrors();
  } finally {
    await setTableAccess(ownerContext.request, false).catch(() => undefined);
    await ownerContext.close();
  }
});
