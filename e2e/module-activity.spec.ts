import { expect, test } from "@playwright/test";
import { failOnPageErrors, login } from "./helpers";

test("Owner: kontrol utama dapat dijangkau di HP, tablet dan desktop", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  const cases = [
    ["briefing", "/control/briefing", page.getByRole("button", { name: "Segarkan ringkasan" })],
    ["produk", "/os?module=produk", page.getByRole("button", { name: "Tambah Produk", exact: true })],
    ["gudang", "/warehouse/master", page.getByRole("searchbox", { name: "Cari bahan" })],
    ["mitra", "/partners?tab=manage", page.getByRole("tab", { name: "Kelola Mitra" })],
    ["dapur", "/os?module=kitchen", page.getByRole("searchbox", { name: "Cari order, meja, atau nomor antrean" })],
  ] as const;
  for (const [name, path, control] of cases) {
    for (const width of [1366, 820, 390, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      const start = Date.now();
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(control).toBeVisible({ timeout: 60_000 });
      await expect(control).toBeEnabled({ timeout: 60_000 });
      console.log("GARAGE_SAMPLE", name, width, Date.now() - start);
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 0.9 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        { message: name + " " + width }).toBeLessThanOrEqual(1);
    }
  }
  check();
});

test("Owner: empat sinyal tab aktif tidak menumpuk permintaan stok dan analisis dapur", async ({ page }) => {
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  const loaded = page.waitForResponse("**/api/kitchen/performance?range=month", { timeout: 60_000 });
  await page.goto("/os?module=kitchen");
  expect((await loaded).status()).toBe(200);
  await expect.poll(() => page.evaluate(() => {
    const paths = ["/api/inventory", "/api/kitchen/performance"];
    const counts = [0, 0];
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const index = paths.indexOf(url.pathname);
      if (index >= 0 && (init?.method ?? "GET") === "GET") counts[index]++;
      return original.call(window, input, init);
    };
    try {
      for (let i = 0; i < 4; i++) document.dispatchEvent(new Event("visibilitychange"));
      return counts.join(",");
    } finally {
      window.fetch = original;
    }
  }), { timeout: 10_000, intervals: [500, 1000, 2000] }).toBe("1,1");
  check();
});
