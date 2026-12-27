// Render PDF Laporan Kas Kasir V10 (Fase 3, Owner 10 Des 2026). Susunan & angka dari `buildShiftReportV10`;
// tata letak memakai writer resmi (`shift-accountability-pdf.ts`): header/footer tiap halaman, tabel lanjut halaman,
// watermark DRAFT sampai final Owner, logo gelap untuk kertas putih.

import {
  OfficialPdfWriter as Writer,
  pdfDateTime,
  pdfLongDate,
  pdfNum,
  pdfRp,
  pdfTime,
  PDF_AMBER,
  PDF_MUTED,
  PDF_RED,
} from "@/lib/shift-accountability-pdf";
import type { ShiftReportV10, V10Tone } from "@/lib/shift-report-v10";

const signed = (value: number | null) => (value === null ? "-" : `${value > 0 ? "+" : ""}${pdfRp(value)}`);
const toneColor = (tone: V10Tone | undefined) => (tone === "bad" ? PDF_RED : tone === "warn" ? PDF_AMBER : undefined);
const duration = (minutes: number) => `${Math.floor(minutes / 60)} jam ${String(minutes % 60).padStart(2, "0")} menit`;

export async function renderShiftReportV10Pdf(report: ShiftReportV10): Promise<Buffer> {
  const w = new Writer(`${report.reportId} / Format V13`, true);
  if (report.draft) w.watermark = "DRAFT";
  const h = report.header;
  w.page();
  w.section("Ringkasan closing kasir");
  w.paragraph(`${h.outletName} | ${h.cashierName ?? "-"} | Shift ${h.shiftNumber} | ${pdfLongDate(h.businessDate)} | ${pdfTime(h.openedAt)} - ${pdfTime(h.closedAt)} WIB`, { bold: true, size: 10 });
  w.doc.moveDown(.6);
  const y = w.doc.y;
  w.doc.roundedRect(w.left, y, w.width, 78, 6).fill("#19191C");
  w.doc.font("Helvetica-Bold").fontSize(10).fillColor("#FFFFFF").text("TOTAL PENJUALAN LUNAS", w.left + 14, y + 10);
  w.doc.fontSize(27).text(pdfRp(report.sales.netSales), w.left + 14, y + 26, { width: w.width - 28 });
  w.doc.font("Helvetica").fontSize(10).text(`${pdfNum(report.sales.paidCount)} order | rata-rata ${pdfRp(report.sales.averageTicket)}`, w.left + 14, y + 60);
  w.doc.y = y + 88;
  const cash = report.reconciliation.find((r) => r.label.startsWith("+ Penjualan tunai"))?.amount ?? null;
  w.cards([["Tunai (buku kas)", pdfRp(cash)], ["Non-tunai tercatat", pdfRp(report.nonCash.reduce((n, r) => n + r.recorded, 0))], ["Penerimaan pelanggan", pdfRp(report.sales.paymentsReceived)]], 3);
  const f = report.moneyFlow;
  w.cards([["Uang fisik", pdfRp(f.counted)], ["Setoran bank", pdfRp(f.deposit), f.depositConfirmed === false ? "warn" : undefined], ["Modal berikutnya", pdfRp(f.floatLeft)]], 3);
  const expenses = report.movements.filter((m) => m.type === "Keluar" && m.status === "recorded");
  const kasbon = expenses.filter((m) => /kasbon/i.test(`${m.category} ${m.description}`));
  const belanja = expenses.filter((m) => m.group === "Belanja operasional" && !kasbon.includes(m));
  w.paragraph(`Kas keluar laci tercatat ${pdfRp(expenses.reduce((n, m) => n + m.amount, 0))} | Belanja operasional ${pdfRp(belanja.reduce((n, m) => n + m.amount, 0))} | Kasbon teridentifikasi ${pdfRp(kasbon.reduce((n, m) => n + m.amount, 0))}`, {bold: true, size: 9.2});
  w.paragraph("Omzet mengikuti order lunas di shift ini. Penerimaan mengikuti pembayaran yang masuk sesi; keduanya dapat berbeda karena pembayaran lintas shift.", { size: 8.5, color: PDF_MUTED });
  w.section("Status pemeriksaan");
  w.table([{label: "Pemeriksaan", width: 2.1}, {label: "Status", width: 1.5}, {label: "Rincian", width: 3.6}], report.statuses.map((r) => [r.title, r.value, r.detail]), {fontSize: 9, rowTones: report.statuses.map((r) => r.tone)});
  w.section("Penjualan produk & kewajiban mitra");
  const b = report.productBreakdown;
  w.keyValues([
    ["Produk non-mitra (klasifikasi Partner Hub)", pdfRp(b.garageLineTotal)],
    ["Produk mitra (nilai baris order lunas)", pdfRp(b.partnerLineTotal)],
    ["Selisih penjualan bersih vs nilai baris produk", signed(b.netDifference)],
  ]);
  // Rekap item siap dapat berbeda dari nilai produk yang sudah dibayar.
  if (report.partners) {
    const t = report.partners.totals;
    w.cards([["Penjualan item siap", pdfRp(t.sales)], ["Hak mitra", pdfRp(t.payable)], ["Bagian Garage", pdfRp(t.garageProfit)]], 3);
    w.paragraph("Angka Partner Hub mencakup item siap, termasuk bill belum lunas. Lihat rincian mitra pada halaman berikut; tidak dijumlah ulang ke omzet.", {color: PDF_MUTED});
  } else w.paragraph(report.partnerSalesAvailable ? "Tidak ada baris Partner Hub pada order shift ini." : "Rincian Partner Hub belum tersedia. Verifikasi di Keuangan Mitra; jangan menganggap hak mitra nol.", {color: PDF_AMBER, bold: true});
  w.paragraph("Setoran bank adalah perpindahan kas. Bagian Garage dari mitra masih sebelum diskon dan biaya usaha. Laba bersih mengikuti laporan Keuangan.", {size: 9, bold: true});
  w.page();
  renderV13Partners(w, report);
  w.page();
  w.section("Identitas & pengesahan", "portrait");
  w.keyValues([
    ["Kode sesi", h.code], ["Kasir / shift", `${h.cashierName ?? "-"} / ${h.shiftNumber}`],
    ["Tanggal / durasi", `${pdfLongDate(h.businessDate)} / ${duration(h.durationMinutes)}`],
    ["Pemeriksa", h.reviewerName ? `${h.reviewerName} / ${h.reviewLabel}` : h.reviewLabel],
    ["Final Owner", h.finalDecidedByName ? `${h.finalDecidedByName} (${h.finalStatus})` : "Belum"],
    ["Hitung uang", h.countMode],
  ]);

  // 1. Rekonsiliasi
  w.section("1. Rekonsiliasi laci tunai", "portrait", h.ledgerMode ? "Dari buku kas laci; setiap baris bisa dijumlah dengan kalkulator." : "Shift format lama: kas seharusnya dari catatan sistem.");
  w.keyValues(
    report.reconciliation.map((row) => [
      row.kind === "sub" ? `     ${row.label}` : row.label,
      row.kind === "result" ? signed(row.amount) : row.amount === null ? "-" : pdfRp(row.amount),
      row.kind === "total" || row.kind === "result",
    ]),
  );
  const variance = report.reconciliation.at(-1);
  if (variance?.tone && variance.tone !== "ok") w.paragraph(`Selisih ${signed(variance.amount)} — lihat bagian 4 (Temuan).`, { color: toneColor(variance.tone), bold: true });

  // 2. Non-tunai
  w.section("2. Non-tunai", "portrait", "Uang tidak masuk laci, tetap wajib dicocokkan dengan mutasi/aplikasi bank.");
  w.table(
    [
      { label: "Metode", width: 3 },
      { label: "Trx", width: 1, align: "right" },
      { label: "Tercatat sistem", width: 2.2, align: "right" },
      { label: "Aplikasi/mutasi", width: 2.2, align: "right" },
      { label: "Beda", width: 1.6, align: "right" },
      { label: "Status", width: 2.4 },
    ],
    report.nonCash.map((row) => [row.method, pdfNum(row.count), pdfRp(row.recorded), row.counted === null ? "-" : pdfRp(row.counted), row.difference === null ? "-" : signed(row.difference), row.status]),
    { empty: "Tidak ada pembayaran non-tunai di shift ini." },
  );

  // 3. Ke mana uang pergi
  w.section("3. Ke mana uang laci pergi", "portrait", "Serah-terima uang: dihitung = ditransfer + modal besok; modal hari ini = sisa kemarin.");
  w.keyValues([
    ["Uang dihitung saat tutup", f.counted === null ? "-" : pdfRp(f.counted), true],
    [`→ Ditransfer ke rekening${f.depositAccount ? ` (${f.depositAccount === "bank_bni" ? "BNI" : f.depositAccount === "bank_jago" ? "Jago" : f.depositAccount})` : ""}`, f.deposit === null ? "-" : pdfRp(f.deposit)],
    ["   Status setoran", f.depositConfirmed === null ? (f.deposit ? "Bukti konfirmasi belum tersedia" : "Tidak ada setoran") : f.depositConfirmed ? "Dikonfirmasi masuk rekening" : "Belum dikonfirmasi"],
    ["   Referensi setoran", f.depositRef ?? "Belum tersedia"],
    ["→ Modal ditinggal untuk besok", f.floatLeft === null ? "-" : pdfRp(f.floatLeft)],
  ]);
  const ho = report.handover;
  w.keyValues([
    [`Modal ditinggal shift sebelumnya${ho.previousCode ? ` (${ho.previousCode})` : ""}`, ho.expectedFromPrevious === null ? "Data belum tersedia (format lama)" : pdfRp(ho.expectedFromPrevious)],
    ["Modal dihitung saat buka shift ini", pdfRp(ho.openingCash)],
    ["Beda serah-terima (buka − kemarin)", ho.difference === null ? "-" : signed(ho.difference), true],
    ...(ho.note ? ([["   Catatan kasir", ho.note]] as Array<[string, string]>) : []),
    ...(ho.next
      ? ([[`Shift berikutnya (${ho.next.code}) membuka dengan`, `${pdfRp(ho.next.openingCash)}${ho.next.difference ? ` (beda ${signed(ho.next.difference)})` : ""}`]] as Array<[string, string]>)
      : []),
  ]);

  // 4. Temuan
  w.section("4. Temuan & tindakan", "portrait", "Prioritas pemeriksaan, bukan tuduhan. PIC = penanggung jawab tindak lanjut.");
  w.table(
    [
      { label: "Prioritas", width: 1.3 },
      { label: "Temuan", width: 3.4 },
      { label: "Rincian", width: 3.6 },
      { label: "PIC", width: 1.8 },
      { label: "Tindakan", width: 2.6 },
    ],
    report.findings.map((row) => [row.severity.toUpperCase(), row.title, row.detail, row.pic, row.action]),
    { empty: "Tidak ada temuan — shift bersih." },
  );

  // 5. Pecahan
  w.section("5. Hitungan pecahan uang", "portrait");
  const openTotal = report.denominations.reduce((n, row) => n + row.openTotal, 0);
  const closeTotal = report.denominations.reduce((n, row) => n + row.closeTotal, 0);
  w.table(
    [
      { label: "Pecahan", width: 3 },
      { label: "Buka (lbr)", width: 1.5, align: "right" },
      { label: "Buka (Rp)", width: 2, align: "right" },
      { label: "Tutup (lbr)", width: 1.5, align: "right" },
      { label: "Tutup (Rp)", width: 2, align: "right" },
    ],
    report.denominations.map((row) => [row.label, pdfNum(row.open), pdfRp(row.openTotal), pdfNum(row.close), pdfRp(row.closeTotal)]),
    { totals: ["Jumlah", "", pdfRp(openTotal), "", pdfRp(closeTotal)], empty: "Pecahan tidak dicatat." },
  );

  // 6. Kas keluar/masuk
  w.section("6. Kas keluar / masuk laci", "portrait", "Setoran tutup shift tidak termasuk (lihat bagian 3).");
  w.table(
    [
      { label: "Jam", width: 1 },
      { label: "Arah", width: 1 },
      { label: "Kelompok", width: 2 },
      { label: "Keterangan", width: 4 },
      { label: "Nominal", width: 1.8, align: "right" },
      { label: "Status", width: 1.4 },
      { label: "Oleh", width: 1.8 },
    ],
    report.movements.map((m) => [pdfTime(m.at), m.type, m.group, [m.category, m.description, m.counterparty].filter(Boolean).join(" · "), pdfRp(m.amount), m.status, m.by ?? "-"]),
    { empty: "Tidak ada kas keluar/masuk laci." },
  );

  // 7. Bayar nanti
  w.section("7. Bayar nanti (belum lunas)", "portrait");
  w.table(
    [
      { label: "Order", width: 2 },
      { label: "Meja/pelanggan", width: 3 },
      { label: "Dibuat", width: 2 },
      { label: "Total", width: 1.8, align: "right" },
      { label: "Sisa tagihan", width: 1.8, align: "right" },
    ],
    report.unpaid.map((row) => [row.orderNo, [row.table, row.customer].filter(Boolean).join(" · ") || "-", pdfDateTime(row.createdAt), pdfRp(row.total), pdfRp(row.due)]),
    { empty: "Semua bill di shift ini sudah lunas." },
  );

  // 8. Penjualan
  w.section(
    "8. Penjualan",
    "portrait",
    `Penjualan bersih ${pdfRp(report.sales.netSales)} · ${pdfNum(report.sales.paidCount)} order lunas · rata-rata ${pdfRp(report.sales.averageTicket)}` +
      (report.sales.paidElsewhere.count
        ? ` · ${pdfNum(report.sales.paidElsewhere.count)} order dibuat di sini tetapi dilunasi di shift lain (${pdfRp(report.sales.paidElsewhere.total)}, tidak dihitung)`
        : ""),
  );
  w.paragraph(`Bruto ${pdfRp(report.sales.grossSales)} | Diskon ${pdfRp(report.sales.discountTotal)} | Biaya tambahan ${pdfRp(report.sales.extraCharges)}`, { size: 9, bold: true });
  w.paragraph(`Refund item sesuai audit ${pdfRp(report.sales.refundTotal)} | Void ${pdfNum(report.sales.voidCount)} order. Jangan potong ulang dari penjualan bersih.`, { size: 8.5, color: PDF_MUTED });
  w.table(
    [
      { label: "Saluran", width: 4 },
      { label: "Order", width: 1.4, align: "right" },
      { label: "Total", width: 2.2, align: "right" },
    ],
    report.byChannel.map((row) => [row.label, pdfNum(row.count), pdfRp(row.total)]),
    { totals: ["Jumlah", pdfNum(report.byChannel.reduce((n, r) => n + r.count, 0)), pdfRp(report.byChannel.reduce((n, r) => n + r.total, 0))], empty: "Belum ada order lunas." },
  );
  if (report.byHour.length) {
    w.section("Penjualan per jam (waktu order)");
    const peak = Math.max(1, ...report.byHour.map((r) => r.total));
    for (const row of report.byHour) {
      w.ensure(17);
      const yy = w.doc.y;
      w.doc.font("Helvetica").fontSize(9).fillColor("#19191C").text(row.label, w.left, yy + 2, {width: 50});
      w.doc.roundedRect(w.left + 54, yy + 3, w.width - 178, 10, 2).fill("#EDEDEF");
      if (row.total > 0) w.doc.roundedRect(w.left + 54, yy + 3, Math.max(2, (w.width - 178) * row.total / peak), 10, 2).fill(row.total === peak ? "#BF282D" : "#19191C");
      w.doc.font("Helvetica-Bold").fontSize(9).fillColor("#19191C").text(pdfRp(row.total), w.left + w.width - 116, yy + 2, {width: 116, align: "right"});
      w.doc.y = yy + 17;
    }
  }
  w.table(
    [
      { label: "Jam", width: 2 },
      { label: "Order", width: 1.4, align: "right" },
      { label: "Total", width: 2.2, align: "right" },
    ],
    report.byHour.map((row) => [row.label, pdfNum(row.count), pdfRp(row.total)]),
    { empty: "-" },
  );

  // 9. Riwayat selisih
  w.section("9. Riwayat selisih kasir ini (7 shift terakhir)", "portrait", "Lebih dan kurang dijumlah terpisah — tidak saling menutup.");
  w.table(
    [
      { label: "Shift", width: 3 },
      { label: "Tanggal", width: 2.4 },
      { label: "Selisih", width: 1.8, align: "right" },
      { label: "Pemeriksaan", width: 2 },
    ],
    report.history.map((row) => [row.code, pdfDateTime(row.openedAt), signed(row.discrepancy), row.reviewStatus]),
    { empty: "Belum ada riwayat shift sebelumnya." },
  );
  const ht = report.historyTotals;
  if (ht.shifts) w.paragraph(`${ht.exact} dari ${ht.shifts} shift pas · total lebih ${pdfRp(ht.over)} · total kurang ${pdfRp(ht.short)}`, { color: PDF_MUTED });

  // 10. Lampiran transaksi
  w.page("portrait");
  w.section("10. Lampiran transaksi", "portrait");
  w.table(
    [
      { label: "No", width: 0.6, align: "right" },
      { label: "Jam", width: 1 },
      { label: "Order", width: 2 },
      { label: "Saluran", width: 2.4 },
      { label: "Metode", width: 2 },
      { label: "Total", width: 1.6, align: "right" },
      { label: "Status", width: 1.4 },
    ],
    report.transactions.map((tx) => [String(tx.no), pdfTime(tx.at), tx.orderNo, tx.channel, tx.methods, pdfRp(tx.total), tx.status]),
    { empty: "Tidak ada transaksi." },
  );

  // 11. Produk, HPP & mitra
  w.page("portrait");
  w.section("11. Produk, HPP & mitra", "portrait", report.hpp ? "HPP & laba hanya tampil untuk Owner/Manajer." : "Produk order lunas terkait sesi, termasuk order yang lunas di shift lain. HPP produk Garage hanya untuk Owner/Manajer.");
  w.table(
    [
      { label: "Produk", width: 4 },
      { label: "Kategori", width: 2 },
      { label: "Terjual", width: 1.2, align: "right" },
      { label: "Batal", width: 1, align: "right" },
      { label: "Omzet", width: 2, align: "right" },
    ],
    report.products.map((p) => [`${p.name}${p.variant ? ` (${p.variant})` : ""}${p.partner ? " · mitra" : ""}`, p.category, `${pdfNum(p.net)} ${p.unit}`, pdfNum(p.cancelled), pdfRp(p.total)]),
    { empty: "Tidak ada produk terjual." },
  );
  if (report.hpp) {
    const t = report.hpp.totals;
    w.keyValues([
      ["Omzet produk", pdfRp(t.revenue)],
      ["HPP produk", pdfRp(t.hpp)],
      ["Laba kotor", pdfRp(t.grossProfit), true],
    ]);
  }
  if (report.partners) {
    w.paragraph(`Penjualan mitra: ${report.partners.partners.map((p) => p.partnerName).join(", ")}`, { color: PDF_MUTED });
  }

  // 12–13. Catatan, pernyataan, kontrol, jejak audit
  w.section("12. Catatan", "portrait");
  if (report.notes.length) w.keyValues(report.notes.map((n) => [n.label, n.text]), 0.32);
  else w.paragraph("Tidak ada catatan.", { color: PDF_MUTED });

  w.section("13. Pernyataan & pengesahan", "portrait");
  w.paragraph("Saya menyatakan hitungan uang, setoran, dan modal yang ditinggal di laporan ini sesuai keadaan sebenarnya.");
  w.table(
    [
      { label: "Peran", width: 2.4 },
      { label: "Nama", width: 3 },
      { label: "Waktu", width: 2.6 },
      { label: "Tanda tangan", width: 3 },
    ],
    report.signatures.map((s) => [s.role, s.name ?? "-", s.at ? pdfDateTime(s.at) : "-", ""]),
  );

  w.section("Kontrol otomatis & jejak audit", "portrait");
  w.table(
    [
      { label: "Kontrol", width: 4.6 },
      { label: "Hasil", width: 1.2 },
      { label: "Rincian", width: 4 },
    ],
    report.controls.map((c) => [c.label, c.ok === null ? "n/a" : c.ok ? "OK" : "GAGAL", c.detail]),
  );
  w.keyValues(
    [
      ["Hash ringkasan (SHA-256)", report.audit.hash],
      ["Hash snapshot final Owner", report.audit.finalSummaryHash ?? "-"],
      ["Dibuat", pdfDateTime(report.generatedAt)],
    ],
    0.32,
  );
  if (report.v101) { w.page("portrait"); renderV101(w, report.v101); }
  else w.paragraph("Lampiran tambahan belum tersedia.", {color: PDF_AMBER});
  return w.finish();
}

/** Uses the same partner snapshot/adjustment rules as the cashier Partner Hub, never recalculates prices. */
function renderV13Partners(w: Writer, report: ShiftReportV10) {
  w.section("Setoran mitra & bagian Garage", "portrait", "Sumber: Partner Hub. Semua nominal rupiah. Item siap wajib dibayar walau pelanggan belum lunas.");
  const data = report.partners;
  if (!data) {
    w.paragraph(report.partnerSalesAvailable ? "Tidak ada baris Partner Hub pada order shift ini. Hak mitra shift lain tetap diperiksa di Keuangan Mitra." : "Data hak mitra belum tersedia. Cocokkan dengan Partner Hub; jangan menganggap nilainya nol.", { color: PDF_AMBER, bold: true });
    return;
  }
  const t = data.totals;
  w.table([
    {label: "Mitra", width: 3}, {label: "Qty siap", width: 1, align: "right"},
    {label: "Penjualan", width: 2, align: "right"}, {label: "Hak mitra", width: 2, align: "right"},
    {label: "Bagian Garage", width: 2.2, align: "right"},
  ], data.partners.map((p) => [p.partnerName, pdfNum(p.qty), pdfRp(p.sales), pdfRp(p.payable), pdfRp(p.garageProfit)]),
  { totals: ["Total", pdfNum(t.qty), pdfRp(t.sales), pdfRp(t.payable), pdfRp(t.garageProfit)] });
  w.paragraph("Sudah dibayar, sisa setor dan bukti transfer: lihat settlement yang terverifikasi di Keuangan Mitra. Pembayaran harian dapat mencakup beberapa shift; nominal belum dapat dialokasikan pada shift ini.", {color: PDF_AMBER, bold: true});
  w.section("Harga modal per produk", "portrait");
  w.table([
      {label: "Mitra / produk", width: 3.8}, {label: "Qty", width: .8, align: "right"},
      {label: "Harga jual", width: 1.8, align: "right"}, {label: "Modal/unit", width: 1.8, align: "right"},
      {label: "Total modal", width: 1.9, align: "right"}, {label: "Bagian awal", width: 1.9, align: "right"},
    ], data.partners.flatMap((p) => p.products.map((r) => [`${p.partnerName} / ${r.itemName} (${r.variantLabel || "-"})`, pdfNum(r.qty), pdfRp(r.unitPrice), pdfRp(r.qty ? r.partnerCost / r.qty : null), pdfRp(r.partnerCost), pdfRp(r.garageProfit)])),
    {empty: "Belum ada item siap.", totals: ["Total modal", pdfNum(t.qty), "", "", pdfRp(t.partnerCost), pdfRp(t.sales - t.partnerCost)]});
  w.section("Refund, penyesuaian & item belum selesai", "portrait");
  w.table([
    {label: "Mitra", width: 3}, {label: "Refund", width: 1.8, align: "right"},
    {label: "Penyesuaian", width: 2, align: "right"}, {label: "Bill belum lunas", width: 2.2, align: "right"}, {label: "Belum siap / batal", width: 2.3},
  ], data.partners.map((p) => [p.partnerName, pdfRp(p.refunds), signed(p.payable - p.partnerCost), pdfRp(p.unpaidBill.sales), `${pdfNum(p.pending.qty)} / ${pdfNum(p.cancelled.qty)} item`]),
  { totals: ["Total", pdfRp(t.refunds), signed(t.payable - t.partnerCost), pdfRp(t.unpaidBillSales), `${pdfNum(t.pendingQty)} / ${pdfNum(t.cancelledQty)} item`] });
  w.paragraph("Hak mitra = modal item siap + penyesuaian kewajiban. Bagian Garage = penjualan - hak mitra - refund.", {bold: true, size: 9});
  w.paragraph(data.payoutNote, {color: PDF_MUTED, size: 9});
  w.paragraph("Harga snapshot sebelum diskon Garage. Bagian Garage adalah margin mitra sebelum biaya lainnya; bukan laba bersih. Laporan ini bukan perintah transfer.", {color: PDF_MUTED, size: 9});
}

const pctText = (value: number | null) => (value === null ? "-" : `${value > 0 ? "+" : ""}${value}%`);

/** Lampiran V10.1 (Fase 4): detail pemeriksaan — petunjuk, bukan tuduhan. */
function renderV101(w: Writer, d: NonNullable<ShiftReportV10["v101"]>) {
  w.section("Lampiran V10.1 — detail pemeriksaan", "portrait", "Bahan pemeriksaan Manajer/Owner. Kandidat = petunjuk untuk dicek, bukan tuduhan.");

  w.section("L1. Kandidat penyebab selisih", "portrait", "Baris bernominal sama dengan selisih, atau dua baris yang jumlahnya sama.");
  w.table(
    [
      { label: "Jenis", width: 1.4 },
      { label: "Baris", width: 4.4 },
      { label: "Jam", width: 1 },
      { label: "Nominal", width: 1.6, align: "right" },
      { label: "Yang dicek", width: 3.6 },
    ],
    d.candidates.map((c) => [c.kind, c.label, c.at ? pdfTime(c.at) : "-", pdfRp(c.amount), c.hint]),
    { empty: "Tidak ada selisih, atau tidak ada baris bernominal sama." },
  );

  const t = d.cashTender;
  w.section("L2. Analisa uang tunai diterima", "portrait", "Uang diterima - kembalian harus sama dengan nominal pembayaran tunai.");
  w.keyValues([
    ["Pembayaran tunai di shift", `${pdfNum(t.payments)} pembayaran · ${pdfRp(t.cashSales)}`],
    ["Uang diterima tercatat", `${pdfNum(t.recordedCount)} pembayaran · ${pdfRp(t.received)}`],
    ["Uang diterima tidak tercatat", t.notRecordedCount ? `${pdfNum(t.notRecordedCount)} pembayaran (tidak tercatat, bukan 0)` : "0"],
    ["Split tender (tidak dianalisa)", pdfNum(t.splitCount)],
    ["Kembalian diberikan", pdfRp(t.change)],
    [
      "Diterima - kembalian",
      t.balanced === null ? "Tidak bisa dicek (uang diterima tidak tercatat)" : `${pdfRp(t.net)} vs tercatat ${pdfRp(t.recordedAmount)} · ${t.balanced ? "COCOK" : "TIDAK COCOK"}`,
      t.balanced === false,
    ],
    ["Bayar uang pas", pdfNum(t.exactCount)],
    ["Bayar dengan uang >= Rp100.000", pdfNum(t.bigNoteCount)],
    ["Kembalian terbesar", t.largestChange ? `${pdfRp(t.largestChange.change)} (${t.largestChange.orderNo}, terima ${pdfRp(t.largestChange.received)})` : "-"],
  ]);

  w.section("L3. Kronologi saldo laci per jam", "portrait", "Dari buku kas laci; hanya tampil setelah shift ditutup.");
  if (d.timeline) {
    w.table(
      [
        { label: "Jam", width: 1.2 },
        { label: "Baris", width: 1, align: "right" },
        { label: "Masuk", width: 2, align: "right" },
        { label: "Keluar", width: 2, align: "right" },
        { label: "Saldo akhir jam", width: 2.4, align: "right" },
      ],
      d.timeline.map((row) => [`${String(row.hour).padStart(2, "0")}.00`, pdfNum(row.count), pdfRp(row.inflow), pdfRp(row.outflow), pdfRp(row.balance)]),
      { empty: "Tidak ada baris buku kas." },
    );
  } else w.paragraph("Tidak tersedia (shift masih buka atau format lama tanpa buku kas).", { color: PDF_MUTED });

  w.section("L4. Sudah dibuat tetapi tidak lunas", "portrait", "Tiket Bar/Dapur/Mitra yang sudah siap/diantar, order-nya void atau belum dibayar.");
  w.table(
    [
      { label: "Tiket", width: 1.6 },
      { label: "Order", width: 1.6 },
      { label: "Stasiun", width: 1.2 },
      { label: "Produk", width: 4 },
      { label: "Status bayar", width: 1.5 },
      { label: "Sisa", width: 1.5, align: "right" },
    ],
    d.producedUnpaid.map((row) => [row.ticketNo, row.orderNo, row.station, row.items, row.status, row.balanceDue ? pdfRp(row.balanceDue) : "-"]),
    { empty: "Semua produk yang dibuat sudah dibayar." },
  );

  w.section("L5. Dibatalkan & cetak ulang struk", "portrait");
  w.table(
    [
      { label: "Order", width: 1.6 },
      { label: "Jam", width: 1 },
      { label: "Lingkup", width: 2.2 },
      { label: "Alasan", width: 3.4 },
      { label: "Status", width: 1.4 },
      { label: "Oleh", width: 2 },
    ],
    d.cancellations.map((row) => [row.orderNo, pdfTime(row.at), row.scope, row.reason, row.status, row.by]),
    { empty: "Tidak ada pembatalan." },
  );
  w.table(
    [
      { label: "Cetak ulang struk", width: 2.4 },
      { label: "Ke-", width: 1, align: "right" },
      { label: "Jam", width: 1.4 },
      { label: "Oleh", width: 4 },
    ],
    d.reprints.map((row) => [row.orderNo, row.number === null ? "-" : pdfNum(row.number), pdfTime(row.at), row.by]),
    { empty: "Tidak ada cetak ulang struk." },
  );

  w.section("L6. Uang milik mitra", "portrait");
  w.paragraph("Lihat bagian Setoran mitra & bagian Garage di awal laporan untuk rincian. Status pembayaran final ada di Keuangan Mitra.");

  w.section("L7. Checklist QRIS per transaksi", "portrait", "Centang setiap baris setelah dicocokkan dengan notifikasi/mutasi BNI.");
  w.table(
    [
      { label: "Jam", width: 1 },
      { label: "Order", width: 2 },
      { label: "Referensi", width: 3.6 },
      { label: "Nominal", width: 1.8, align: "right" },
      { label: "Cek", width: 1 },
    ],
    d.qris.rows.map((row) => [pdfTime(row.at), row.orderNo, row.reference ?? "(tanpa referensi)", pdfRp(row.amount), ""]),
    { totals: ["Total", "", d.qris.withoutReference ? `${d.qris.withoutReference} tanpa referensi` : "", pdfRp(d.qris.total), ""], empty: "Tidak ada pembayaran QRIS.", checkColumn: 4 },
  );

  w.section("L8. Pembanding hari & shift yang sama", "portrait", "Rata-rata shift di hari yang sama (jam buka +-2 jam) maks. 4 minggu sebelumnya; dari pembayaran lunas.");
  if (d.comparison) {
    w.table(
      [
        { label: "Ukuran", width: 3.4 },
        { label: "Shift ini", width: 2, align: "right" },
        { label: "Rata-rata", width: 2, align: "right" },
        { label: "Beda", width: 1.4, align: "right" },
      ],
      d.comparison.metrics.map((m) => {
        const fmt = (n: number) => (m.unit === "rp" ? pdfRp(n) : m.unit === "pct" ? `${n}%` : pdfNum(n));
        return [m.label, fmt(m.now), fmt(m.base), m.unit === "pct" ? `${m.now - m.base > 0 ? "+" : ""}${m.now - m.base} poin` : pctText(m.diffPct)];
      }),
    );
    w.paragraph(`Pembanding: ${d.comparison.shifts.map((s) => `${s.code} (${pdfDateTime(s.openedAt)})`).join(", ")}`, { color: PDF_MUTED, size: 7.5 });
  } else w.paragraph("Belum ada shift pembanding di hari yang sama.", { color: PDF_MUTED });
}
