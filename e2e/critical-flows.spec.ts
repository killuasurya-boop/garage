import { expect, test } from "@playwright/test";

import { failOnPageErrors, login, todayJakarta } from "./helpers";

// =============================================================================
// 5 alur kritis Garage OS (audit 29 Okt 2026 #8). Berurutan pada satu DB baru:
//   1. login Owner   2. POS: buka shift → jual tunai (uang pas) + QRIS
//   3. tutup shift: hitung #1/#2, modal ditinggal, setor BNI → antrean Pengawasan Kas
//   4. Owner: PDF closing & Excel buku kas   5. Kelola Staff: dialog bisa digulir sampai Simpan
// =============================================================================

test.describe.configure({ mode: "serial" });

test("1. login Owner @mobile", async ({ page }) => {
  const assertNoErrors = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await expect(page.getByText(/Garage/i).first()).toBeVisible();
  assertNoErrors();
});

test("2. POS: buka shift, jual tunai uang pas lalu QRIS", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "alur kasir diuji di tablet/desktop");
  const assertNoErrors = failOnPageErrors(page);
  await login(page, "kasir@garage.id");
  await expect(page).toHaveURL(/\/pos/);

  await page.getByRole("button", { name: "Mulai Shift Kasir" }).click();
  const openDialog = page.getByRole("dialog");
  await openDialog.getByRole("button", { name: "Rp 100.000" }).click();
  await openDialog.getByRole("button", { name: "Mulai Shift & Buka POS" }).click();
  await expect(page.getByRole("button", { name: "Penjualan Langsung" })).toBeVisible({ timeout: 60_000 });

  // Pencarian tetap utuh saat dialog penjualan langsung dibuka dan ditutup.
  const search = page.getByTestId("pos-menu-search");
  await search.fill("mineral");
  await page.getByRole("button", { name: "Penjualan Langsung" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(search).toHaveValue("mineral");
  await search.fill("");

  // Tunai — uang pas.
  await page.getByRole("button", { name: "Penjualan Langsung" }).click();
  const sale = page.getByRole("dialog");
  await sale.getByRole("button", { name: "Tambah Mineral" }).first().click();
  await sale.getByRole("button", { name: "Uang pas" }).click();
  // Commit the real synthetic sale, then lose only the response on its way to the POS.
  const replies: Array<{ key: string; order: string }> = [];
  await page.route("**/api/orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch({ timeout: 90000 });
    const result = await response.json();
    replies.push({ key: route.request().headers()["x-idempotency-key"], order: result.data?.orderNo });
    if (replies.length === 1) return route.abort("connectionreset");
    await route.fulfill({ response });
  });
  await sale.getByRole("button", { name: /Terima uang pas/ }).click();
  await expect(sale.getByText(/Status pembayaran belum pasti/)).toBeVisible({ timeout: 90000 });
  await expect(sale.getByRole("button", { name: "Tambah Mineral" }).first()).toBeDisabled();
  await expect(sale.getByLabel("Uang diterima", { exact: true })).toBeDisabled();
  await sale.getByTestId("quick-retail-clear").click();
  await expect(sale.getByText(/Periksa Riwayat Penjualan dulu/)).toBeVisible();
  await sale.getByRole("button", { name: "Batal", exact: true }).click();
  await sale.getByRole("button", { name: "Coba lagi dengan transaksi yang sama" }).click();
  // Panggilan API pertama di `next dev` meng-compile route dulu — beri waktu longgar (bukan lambat di produksi).
  await expect(sale.getByText("Kembalian untuk pelanggan", { exact: false })).toBeVisible({ timeout: 90_000 });
  await expect(sale.getByText(/POS-\d+/).first()).toBeVisible();

  await page.unroute("**/api/orders");
  expect(replies).toHaveLength(2);
  expect(Boolean(replies[0].key && replies[0].order)).toBe(true);
  expect(replies[0].key === replies[1].key && replies[0].order === replies[1].order).toBe(true);

  // Transaksi baru — QRIS.
  await sale.getByRole("button", { name: "Transaksi Baru" }).click();
  await expect(sale.getByLabel("Scan barcode atau cari produk")).toBeFocused();
  await sale.getByRole("button", { name: "Tambah Mineral" }).first().click();
  const qris = sale.getByRole("radio", { name: "QRIS" });
  await qris.click();
  await expect(qris).toHaveAttribute("aria-checked", "true");
  await sale.getByLabel("Referensi QRIS").fill(`E2E${Date.now().toString().slice(-8)}`);
  await sale.getByRole("button", { name: /QRIS berhasil/ }).click();
  await expect(sale.getByText(/POS-\d+/).first()).toBeVisible({ timeout: 90_000 });
  assertNoErrors();
});

test("3. tutup shift: hitung sekali, transfer uang bulat, setoran BNI masuk antrean", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "alur kasir diuji di tablet/desktop");
  const assertNoErrors = failOnPageErrors(page);
  await login(page, "kasir@garage.id");
  expect((await page.request.get("/api/owner/daily-brief/export?format=xlsx")).status()).toBe(403);
  await page.getByRole("button", { name: "Shift Aktif" }).first().click();
  const dialog = page.getByRole("dialog", { name: /Tutup \/ Ganti Shift Kasir/ });
  await expect(dialog).toBeVisible();

  // Fase 1.4 (10 Des 2026): cek QRIS buta — angka sistem baru tampil setelah total BNI diketik & "Cocokkan".
  const qris = dialog.getByTestId("close-qris-input");
  for (const value of ["-5000", "5.000", "5e3", "1000000001"]) {
    await qris.fill(value);
    await expect(qris).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByTestId("close-qris-check")).toBeDisabled();
  }
  await qris.fill("5000");
  await expect(dialog.getByTestId("close-qris-status")).toHaveCount(0);
  await expect(dialog.getByText(/QRIS tercatat Rp/)).toHaveCount(0);
  await dialog.getByTestId("close-qris-check").click();
  await expect(dialog.getByTestId("close-qris-status")).toHaveAttribute("data-status", "match", { timeout: 60_000 });
  await expect(dialog.getByTestId("close-qris-input")).not.toBeEditable();

  // Laci = modal 100.000 + tunai 5.000 (QRIS tidak masuk laci).
  await dialog.getByTestId("close-denom-100000").fill("1");
  await dialog.getByTestId("close-denom-5000").fill("1");
  // Fase 2 (Owner 10 Des 2026): kasir isi nominal yang BENAR-BENAR ditransfer; sisa = modal besok.
  await expect(dialog.getByRole("radio", { name: "Rekening BNI" })).toHaveCount(0);
  const transfer = dialog.getByTestId("close-transfer-amount");
  for (const value of ["-5000", "5.00", "5,000", "100000001"]) {
    await transfer.fill(value);
    await expect(transfer).toHaveValue(value);
    await expect(transfer).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByTestId("close-float-left")).toHaveCount(0);
  }
  await dialog.getByRole("button", { name: /Periksa & tutup shift/ }).click();
  await expect(dialog.getByText(/Periksa nominal transfer/)).toBeVisible();
  await transfer.fill("5.000");
  await expect(dialog.getByTestId("close-float-left")).toHaveText(/Rp\s?100\.000/);
  await dialog.getByRole("radio", { name: "Rekening BNI" }).click();
  // Checklist wajib: tanpa centang, form menolak lanjut.
  await dialog.getByRole("button", { name: /Periksa & tutup shift/ }).click();
  await expect(dialog.getByText("Centang semua checklist tutup shift.")).toBeVisible();
  const boxes = dialog.getByRole("checkbox");
  for (let i = 0; i < (await boxes.count()); i += 1) await boxes.nth(i).check();
  await dialog.getByRole("button", { name: /Periksa & tutup shift/ }).click();

  // Hitung sekali saja (Owner, Nov 2026): tidak ada form hitungan #2.
  await expect(dialog.getByText(/Hitung ulang #2/)).toHaveCount(0);
  await dialog.getByRole("button", { name: /Ya, tutup shift|Sign-off & Tutup Shift/ }).click();
  await expect(dialog).toBeHidden({ timeout: 90_000 });
  assertNoErrors();

  // Owner melihat setoran di antrean Pengawasan Kas.
  await page.context().clearCookies();
  await login(page, "owner@garage.id");
  await page.goto("/control/cash-closing");
  // Peta penguasaan uang (Owner 360): modal ditinggal 100.000, setoran 5.000 menunggu konfirmasi bank.
  await expect(page.getByRole("row", { name: /Modal ditinggal untuk shift berikutnya\s+Rp\s?100\.000/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("row", { name: /Setoran dalam perjalanan.*Rp\s?5\.000/ })).toBeVisible();
  // Antrean tindakan Pengawasan Kas: setoran ke BNI belum dikonfirmasi.
  const queue = page.getByRole("button", { name: /Setoran belum dikonfirmasi masuk rekening.*\b1$/ });
  await expect(queue).toBeVisible();
  await queue.click();
  await expect(page.getByText(/Ke Rekening BNI/).first()).toBeVisible();
});

test("4. Owner: unduh PDF closing & Excel buku kas", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "unduhan sama untuk semua ukuran layar");
  await login(page, "owner@garage.id");
  const day = todayJakarta();

  const pdf = await page.request.get(`/api/reports/owner-official?type=closing&date=${day}&format=pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  const xlsx = await page.request.get(`/api/reports/owner-official?type=ledger&month=${day.slice(0, 7)}&format=xlsx`);
  expect(xlsx.status()).toBe(200);
  expect((await xlsx.body()).subarray(0, 2).toString()).toBe("PK");

  // Gunakan tanggal bisnis bawaan kedua API, termasuk sesudah tengah malam.
  const overview = await page.request.get("/api/finance/overview");
  expect(overview.status()).toBe(200);
  const { today, reconciliation } = (await overview.json()).data;
  expect(reconciliation).toMatchObject({
    cash: { recorded: 105000, received: 105000 },
    qris: { recorded: 5000, received: 5000 },
    bank: { inTransit: 5000 },
  });
  expect(today.orderCount).toBeGreaterThanOrEqual(2);

  const report = "/api/owner/daily-brief/export";
  const dailyPdf = await page.request.get(report + "?format=pdf");
  expect(dailyPdf.status()).toBe(200);
  expect(dailyPdf.headers()["cache-control"]).toContain("no-store");
  expect((await dailyPdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  const dailyExcel = await page.request.get(report + "?format=xlsx");
  expect(dailyExcel.status()).toBe(200);
  expect(dailyExcel.headers()["cache-control"]).toContain("no-store");
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(await dailyExcel.body()).buffer);
  const amounts = new Map<string, unknown>();
  workbook.getWorksheet("Ringkasan")!.eachRow(row => {
    amounts.set(row.getCell(1).text, row.getCell(2).value);
  });
  expect(amounts.get("Tanggal")).toBe(reconciliation.date);
  for (const [label, amount] of Object.entries({
    "Jumlah order": today.orderCount,
    "Omzet bersih": today.netSales,
    "Total HPP": today.cogs,
    "Total biaya termasuk HPP": today.expense,
    "Laba bersih": today.netProfit,
  })) {
    expect(Number.isFinite(amount), label).toBe(true);
    expect(amounts.get(label), label).toBe(amount);
  }

  // Tanpa sesi: ditolak.
  const anon = await page.context().browser()!.newContext({ baseURL: info.project.use.baseURL });
  expect((await anon.request.get(`/api/reports/owner-official?type=closing&date=${day}`)).status()).toBe(401);
  expect((await anon.request.get(report + "?format=pdf")).status()).toBe(401);
  await anon.close();
});

test("5. Kelola Staff: dialog Tambah Staff bisa digulir sampai Simpan @mobile", async ({ page }) => {
  const assertNoErrors = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.goto("/control/users");
  // Layar pendek (= HP dengan keyboard terbuka): form lebih tinggi dari layar, jadi harus bisa digulir.
  await page.setViewportSize({ width: 390, height: 560 });
  await page.getByRole("button", { name: /Tambah Staff/ }).first().click();
  const dialog = page.getByRole("dialog", { name: /Tambah Staff Baru/ });
  await expect(dialog).toBeVisible();
  // Isian paling bawah harus bisa dicapai dengan menggulir (tombol Simpan sendiri menempel di bawah).
  // Gulir seperti pengguna (roda/usap), bukan scrollIntoView — kode bisa menggulir kotak overflow-hidden, jari tidak.
  const lastField = dialog.locator("input, textarea, [role='combobox']").last();
  await expect(lastField).not.toBeInViewport({ ratio: 1 });
  const box = (await dialog.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height, 560) / 2);
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 400);
  await expect(lastField).toBeInViewport({ ratio: 1 });
  const save = dialog.getByRole("button", { name: /^Simpan$/ });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  // Benar-benar bisa ditekan: form kosong → server menolak (tidak ada akun dibuat).
  const response = page.waitForResponse((r) => r.url().endsWith("/api/admin/users") && r.request().method() === "POST");
  await save.click();
  expect((await response).status()).toBe(400);
  assertNoErrors();
});

test("Riwayat: filter dan fokus setelah Back di HP dan tablet", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "memakai transaksi sintetis dari tes kasir");
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  const mounted = page.waitForRequest("**/api/orders/history?*", { timeout: 60000 });
  await page.goto("/sales-history");
  await mounted;
  const search = page.getByLabel("Cari penjualan");
  const filter = page.getByTestId("history-filter-method");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(filter).toHaveCount(1);
  await filter.click();
  await page.getByRole("option", { name: "Tunai (Cash)" }).click();
  await search.fill("POS-");
  await search.press("Enter");
  const detail = page.getByRole("button", { name: "Detail", exact: true }).first();
  await expect(detail).toBeVisible({ timeout: 60000 });
  await page.route("**/api/orders/*/receipt", route => route.fulfill({ status: 503, json: {} }));
  for (const width of [390, 820]) {
    await page.setViewportSize({ width, height: 844 });
    await detail.click();
    if (width === 390) {
      const retry = page.getByRole("button", { name: "Coba lagi", exact: true });
      await expect(retry).toBeVisible();
      await page.unroute("**/api/orders/*/receipt");
      await retry.click();
    }
    await expect(page.getByRole("button", { name: "Download PDF" })).toBeEnabled({ timeout: 60000 });
    await expect(page).toHaveURL(/\/sales-history$/);
    if (width === 390) await page.goBack();
    else await page.locator("[data-pos-back]").click();
    await expect(search).toHaveValue("POS-");
    await expect(filter).toContainText("Tunai");
    await expect(detail).toBeFocused();
  }
  check();
});

test("Owner: pelunasan tunai dan pergantian metode", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "memakai transaksi sintetis dari tes kasir");
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.route("**/api/orders/*/receipt", async route => {
    const response = await route.fetch();
    const body = await response.json();
    Object.assign(body.data.order, { paymentStatus: "pending", total: 5000 });
    await route.fulfill({ response, json: body });
  });
  const requests: unknown[] = [];
  await page.route("**/api/orders/*/payment/confirm", async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 409, json: { error: { code: "IN_PROGRESS", message: "Masih diproses." } } });
  });
  await page.goto("/sales-history");
  await page.getByRole("button", { name: "Detail", exact: true }).first().click({ timeout: 60000 });
  await page.getByTestId("order-admin-actions").getByTestId("order-admin-confirm").click();
  const form = page.getByTestId("order-admin-dialog");
  await form.getByTestId("order-admin-reason").fill("Uji pelunasan");
  await form.getByRole("radio", { name: "Tunai (Cash)" }).click();
  const cash = form.getByLabel("Uang diterima (Rp)");
  const submit = form.getByTestId("order-admin-submit");
  for (const value of ["", "0", "-5000", "4999", "5.000", "100000001"]) {
    await cash.fill(value);
    await expect(submit).toBeDisabled();
  }
  await form.getByRole("button", { name: /Uang pas/ }).click();
  await expect(cash).toHaveValue("5000");
  await expect(submit).toBeEnabled();
  await form.getByRole("radio", { name: "QRIS" }).click();
  await form.getByTestId("order-admin-reference").fill("TEST-123456");
  await form.getByTestId("order-admin-bni-checked").check();
  await form.getByRole("radio", { name: "Transfer Bank" }).click();
  await expect(form.getByTestId("order-admin-reference")).toHaveValue("");
  await expect(form.getByTestId("order-admin-bni-checked")).not.toBeChecked();
  await form.getByRole("radio", { name: "Tunai (Cash)" }).click();
  await expect(cash).toHaveValue("");
  await cash.fill("10000");
  await expect(form.getByRole("status")).toContainText(/Kembalian.*5\.000/);
  await submit.click();
  await expect(form.getByRole("alert")).toBeVisible();
  expect(requests).toEqual([{ paymentMethod: "Cash", cashReceived: 10000, reason: "Uji pelunasan" }]);
  check();
});

test("Owner: gangguan keuangan, rekonsiliasi dan rincian laba di HP", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1366", "uji ukuran HP dalam alur Owner");
  const check = failOnPageErrors(page);
  await login(page, "owner@garage.id");
  await page.setViewportSize({ width: 390, height: 844 });
  let mode = "down";
  let refreshCalls = 0;
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/finance/overview", async route => {
    if (mode === "mismatch") {
      refreshCalls++;
      await waiting;
    }
    if (mode === "down") return route.fulfill({ status: 503, json: {} });
    if (mode === "real") return route.continue();
    await route.fulfill({ json: { data: {
      today: { revenue: 100000, netSales: 100000, expense: 45000, orderCount: 2, averageOrderValue: 50000,
        cashCollected: 50000, nonCashCollected: 50000, cogs: 40000, cogsPartner: 10000, otherIncome: 5000,
        purchases: { bar: 30000, dapur: 0, umum: 0 }, costLines: [{ label: "Listrik", amount: 5000 }],
        netProfit: mode === "match" ? 60000 : 61000 },
      profitLoss: { grossRevenue: 100000, netProfit: 60000 }, recentOrders: [],
      financeGuard: { healthScore: 80, level: "watch" },
      paymentSettlement: [{ method: "Cash", status: "Pending" }, { method: "QRIS", status: "Pending" }],
    } } });
  });
  await page.goto("/dashboard");
  const panel = page.getByTestId("owner-live");
  const refresh = panel.getByTestId("snapshot-refresh");
  await expect(panel.getByTestId("snapshot-missing")).toContainText("keuangan", { timeout: 60000 });
  await expect(panel.getByText("Laba Bersih Hari Ini", { exact: true }).locator("..").locator("..")).toContainText("—");
  await expect(panel.getByText(/Tidak ada peringatan/)).toHaveCount(0);
  mode = "mismatch";
  await refresh.click();
  await expect.poll(() => refreshCalls).toBe(1);
  await expect(refresh).toBeDisabled();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  release();
  await expect(panel.getByText(/Selisih laba dengan rincian/)).toContainText("1.000");
  await expect(panel.getByText("1 settlement non-cash belum final")).toBeVisible();
  await expect(refresh).toBeEnabled();
  expect(refreshCalls).toBe(1);
  mode = "match";
  await refresh.click();
  await expect(panel.getByText(/Selisih laba dengan rincian/)).toHaveCount(0);
  await expect(panel.getByText("Biaya mitra tercatat")).toBeVisible();
  await expect(panel.getByText("Pendapatan sponsor")).toBeVisible();
  await expect(panel.getByText("Laba Bersih Hari Ini", { exact: true }).locator("..").locator("..")).toContainText("60.000");
  mode = "real";
  await refresh.click();
  await expect(panel.getByText("Pendapatan sponsor")).toHaveCount(0, { timeout: 60000 });
  await expect(panel.getByLabel("Rincian profit bersih hari ini")).toBeVisible();
  check();
});
