// Render PDF Laporan Kas Kasir V10 (Fase 3, Owner 10 Des 2026). Susunan & angka dari `buildShiftReportV10`;
// tata letak memakai writer resmi (`shift-accountability-pdf.ts`): header/footer tiap halaman, tabel lanjut halaman,
// watermark DRAFT sampai final Owner, logo gelap untuk kertas putih.

import {
  OfficialPdfWriter as Writer,
  officialCover,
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
  const w = new Writer(`${report.reportId} · ${report.header.code}`);
  if (report.draft) w.watermark = "DRAFT";
  const h = report.header;

  officialCover(w, "LAPORAN PERTANGGUNGJAWABAN KAS KASIR", `${h.outletName} · Laporan penutupan shift ${report.version} — satu dokumen, satu sumber angka (buku kas)`, [
    ["No. laporan", `${report.reportId}${report.draft ? " (DRAFT — final menunggu Owner)" : ""}`],
    ["Tanggal operasional", pdfLongDate(h.businessDate)],
    ["Shift", `Shift ${h.shiftNumber} · ${pdfTime(h.openedAt)}–${h.closedAt ? pdfTime(h.closedAt) : "berlangsung"} WIB`],
    ["Durasi", duration(h.durationMinutes)],
    ["Kasir", h.cashierName ?? "-"],
    ["Kode sesi", h.code],
    ["Pemeriksa (Manajer)", h.reviewerName ? `${h.reviewerName} · ${h.reviewLabel}` : h.reviewLabel],
    ["Final Owner", h.finalDecidedByName ? `${h.finalDecidedByName} (${h.finalStatus})` : "Belum"],
    ["Hitung uang", h.countMode],
  ]);

  w.cards(report.statuses.map((s) => [s.title, s.value, s.tone === "bad" || s.tone === "warn" ? s.tone : undefined]), 5);
  w.doc.font("Helvetica").fontSize(7.5).fillColor(PDF_MUTED);
  w.paragraph(report.statuses.map((s) => `${s.title}: ${s.detail}`).join(" · "), { color: PDF_MUTED, size: 7.5 });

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
  const f = report.moneyFlow;
  w.keyValues([
    ["Uang dihitung saat tutup", f.counted === null ? "-" : pdfRp(f.counted), true],
    [`→ Ditransfer ke rekening${f.depositAccount ? ` (${f.depositAccount === "bank_bni" ? "BNI" : f.depositAccount === "bank_jago" ? "Jago" : f.depositAccount})` : ""}`, f.deposit === null ? "-" : pdfRp(f.deposit)],
    ["   Status setoran", f.depositConfirmed === null ? "Tidak ada setoran" : f.depositConfirmed ? "Dikonfirmasi masuk rekening" : "Belum dikonfirmasi"],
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
  w.table(
    [
      { label: "Saluran", width: 4 },
      { label: "Order", width: 1.4, align: "right" },
      { label: "Total", width: 2.2, align: "right" },
    ],
    report.byChannel.map((row) => [row.label, pdfNum(row.count), pdfRp(row.total)]),
    { totals: ["Jumlah", pdfNum(report.byChannel.reduce((n, r) => n + r.count, 0)), pdfRp(report.byChannel.reduce((n, r) => n + r.total, 0))], empty: "Belum ada order lunas." },
  );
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
  w.section("10. Lampiran transaksi", "landscape");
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
  w.section("11. Produk, HPP & mitra", "portrait", report.hpp ? "HPP & laba hanya tampil untuk Owner/Manajer." : "Qty per produk (HPP hanya untuk Owner/Manajer).");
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
  return w.finish();
}
