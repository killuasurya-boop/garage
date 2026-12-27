// Laporan Pertanggungjawaban Kas Kasir V10 (Owner 10 Des 2026, rencana "kas kasir rapi", Fase 3).
// Builder MURNI: input = hasil `buildShiftAccountability` (satu sumber angka: buku kas laci) + konteks kecil
// (riwayat selisih, hak lihat HPP). Output = struktur bagian siap cetak + kontrol cross-foot yang bisa dicek kalkulator.
// Tidak ada akses DB di sini; loader di `shift-report-v10-data.ts`, render di `shift-report-v10-pdf.ts`.

import { createHash } from "node:crypto";

import { cashDrawerGroupOf, CASH_DRAWER_GROUP_LABELS } from "@/lib/cash-drawer";
import { denominationLabel, denominationValue } from "@/lib/cash-denominations";
import type { SalesHppSummary } from "@/lib/sales-hpp-summary";
import { paymentMethodLabel } from "@/lib/management-slips";
import { isShiftCloseDepositMovement } from "@/lib/shift-movement-totals";
import { buildV101Details, V101_VERSION, type V101Input } from "@/lib/shift-report-v101";
import type { ShiftAccountability } from "@/lib/shift-accountability-report";

export const V10_VERSION = "V10";

export type V10Tone = "ok" | "warn" | "bad" | "neutral";
export type V10Row = {
  label: string;
  amount: number | null;
  hint?: string;
  /** sub = baris rincian (tidak ikut dijumlah), total = hasil rumus, result = baris selisih. */
  kind?: "line" | "sub" | "total" | "result";
  tone?: V10Tone;
};
export type V10Status = { key: string; title: string; value: string; detail: string; tone: V10Tone };
export type V10Finding = { severity: "tinggi" | "sedang" | "rendah"; title: string; detail: string; pic: string; action: string };
export type V10Control = { label: string; ok: boolean | null; detail: string };

export type V10HistoryRow = { code: string; openedAt: string; discrepancy: number; reviewStatus: string };

export type V10Context = {
  /** Shift tertutup sebelumnya milik kasir yang sama (terbaru dulu, maks 7). */
  history: V10HistoryRow[];
  /** Ringkasan HPP produk; hanya diisi untuk Owner/Manajer (`canSeeProductHpp`). */
  hpp: SalesHppSummary | null;
  generatedAt: string;
  /** Fase 4 (V10.1): data tambahan detail pro; tanpa ini laporan tetap V10. */
  v101?: V101Input | null;
  /** Hak & laba mitra di lampiran V10.1 hanya untuk Owner/Manajer (sama dengan HPP). Default: tidak tampil. */
  showPartnerFinance?: boolean;
};

const rp = (n: number) => `Rp${Math.abs(n).toLocaleString("id-ID")}`;
const signedRp = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${rp(n)}`;
const sum = (list: number[]) => list.reduce((acc, value) => acc + value, 0);

const jakartaHour = (iso: string) =>
  Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).format(new Date(iso))) % 24;

const FINAL_DONE = new Set(["approved", "approved_with_exception"]);
const LIVE_PAYMENT = new Set(["captured", "paid", "settled", "success"]);

/** Nomor laporan resmi: snapshot final terakhir; sebelum final = versi berikutnya (DRAFT). */
export function v10ReportId(session: Pick<ShiftAccountability["session"], "code" | "finalReportId" | "finalVersion">) {
  if (session.finalReportId) return session.finalReportId;
  return `FIN-${session.code}-V${String(Math.max(1, (session.finalVersion ?? 0) + 1)).padStart(2, "0")}`;
}

export function buildShiftReportV10(acc: ShiftAccountability, ctx: V10Context) {
  const { session, cash } = acc;
  // Review #302: order lunas milik shift tempat pembayaran lunas TERAKHIR tercatat (sama dengan
  // `salesHppForCashSession`). Bayar nanti yang dibuat di sini tetapi dilunasi di shift lain tidak dihitung dua kali.
  const lastLiveSessionOf = (tx: ShiftAccountability["transactions"][number]) =>
    tx.payments
      .filter((p) => LIVE_PAYMENT.has(p.status))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .at(-1)?.cashSessionId ?? null;
  const paidAll = acc.transactions.filter((tx) => tx.payStatus === "paid");
  const paid = paidAll.filter((tx) => lastLiveSessionOf(tx) === session.id);
  const paidElsewhereIds = new Set(paidAll.filter((tx) => lastLiveSessionOf(tx) !== session.id).map((tx) => tx.id));
  const attributedNet = sum(paid.map((tx) => tx.total));
  // Nilai baris produk order lunas pada shift yang sama. Pisahkan diskon/biaya dari penjualan produk.
  // Jika rekap mitra gagal dimuat, klasifikasi tidak boleh dianggap seluruhnya Garage.
  const partnerKeys = new Set(acc.products.filter((p) => p.partner).map((p) => `${p.name}\u0000${p.variant}`));
  const paidItems = paid.flatMap((tx) => tx.items);
  const itemTotal = sum(paidItems.map((item) => item.lineTotal));
  const partnerLineTotal = acc.partnerSalesAvailable ? sum(paidItems.filter((item) => partnerKeys.has(`${item.itemName}\u0000${item.variantLabel}`)).map((item) => item.lineTotal)) : null;
  const productBreakdown = { itemTotal, partnerLineTotal, garageLineTotal: partnerLineTotal === null ? null : itemTotal - partnerLineTotal, netDifference: attributedNet - itemTotal };

  const sales = {
    ...acc.sales,
    netSales: attributedNet,
    paidCount: paid.length,
    averageTicket: paid.length ? Math.round(attributedNet / paid.length) : 0,
    paidElsewhere: { count: paidElsewhereIds.size, total: sum(paidAll.filter((tx) => paidElsewhereIds.has(tx.id)).map((tx) => tx.total)) },
  };
  const closed = session.status !== "open";
  const draft = !FINAL_DONE.has(session.finalStatus ?? "");

  // ── 1. Rekonsiliasi laci ─────────────────────────────────────────────────
  const closingDepositIds = new Set(cash.closingLines.filter((line) => line.sourceType === "close_deposit").map((line) => line.id));
  const drawerMovements = acc.movements.filter(
    (m) => m.status === "recorded" && !isShiftCloseDepositMovement({ ledgerEntryId: m.ledgerEntryId ?? null }, closingDepositIds),
  );
  const outByGroup = new Map<string, number>();
  for (const m of drawerMovements.filter((row) => row.type === "cash_out")) {
    const label = CASH_DRAWER_GROUP_LABELS[cashDrawerGroupOf(m)];
    outByGroup.set(label, (outByGroup.get(label) ?? 0) + m.amount);
  }
  const reconciliation: V10Row[] = [
    { label: "Modal awal (dihitung saat buka)", amount: cash.ledgerMode ? cash.openingCash + cash.legacyOpening : cash.openingCash },
    { label: `+ Penjualan tunai (${acc.methods.filter((m) => m.group === "Tunai").reduce((n, m) => n + m.count, 0)} pembayaran)`, amount: cash.cashSales },
    { label: "+ Kas masuk laci", amount: cash.cashIn },
    { label: "− Kas keluar laci", amount: -cash.cashOut },
    ...Array.from(outByGroup, ([label, amount]) => ({ label, amount: -amount, kind: "sub" as const })),
    { label: "− Refund / void / batal pelunasan tunai", amount: -cash.cashRefundsVoids },
    { label: "− Biaya Finance dibayar dari laci", amount: -cash.financeCashOut },
    { label: "± Koreksi metode bayar (Tunai / non-tunai)", amount: cash.methodCorrections },
  ];
  if (cash.otherAdjustments !== 0) {
    reconciliation.push({ label: "± Penyesuaian di luar buku kas (format lama)", amount: cash.otherAdjustments, tone: "warn" });
  }
  const formulaTotal = sum(reconciliation.filter((row) => row.kind !== "sub").map((row) => row.amount ?? 0));
  reconciliation.push({ label: "= Uang yang seharusnya ada di laci", amount: cash.expected, kind: "total" });
  reconciliation.push({ label: "Uang dihitung kasir saat tutup", amount: cash.actual });
  reconciliation.push({
    label: "SELISIH (dihitung − seharusnya)",
    amount: cash.variance,
    kind: "result",
    tone: cash.variance === null ? "neutral" : cash.variance === 0 ? "ok" : Math.abs(cash.variance) <= 10_000 ? "warn" : "bad",
  });

  // ── 2. Non-tunai ─────────────────────────────────────────────────────────
  // Satu angka BNI per shift, termasuk saat belum ada QRIS di POS.
  const qrMethods = acc.methods.filter(m => m.group === "QRIS");
  const nonCashMethods = acc.methods.filter(m => m.group !== "Tunai" && m.group !== "QRIS");
  if (qrMethods.length || (session.qrisCounted ?? 0) > 0) {
    nonCashMethods.unshift({ method: "QRIS", group: "QRIS", count: sum(qrMethods.map(m => m.count)),
      total: sum(qrMethods.map(m => m.total)) });
  }
  const nonCash = nonCashMethods
    .map((m) => {
      const isQris = m.group === "QRIS";
      const counted = isQris ? session.qrisCounted : null;
      return {
        method: m.method,
        group: m.group,
        count: m.count,
        recorded: m.total,
        counted,
        difference: counted === null ? null : counted - m.total,
        status: isQris ? (counted === null ? "Belum dicocokkan" : counted === m.total ? "Cocok" : "Beda") : "Cocokkan dengan mutasi",
      };
    });

  // ── 3. Ke mana uang laci pergi ───────────────────────────────────────────
  const depositMovement = acc.movements.find((m) => isShiftCloseDepositMovement({ ledgerEntryId: m.ledgerEntryId ?? null }, closingDepositIds));
  const moneyFlow = {
    counted: cash.actual,
    deposit: cash.deposit,
    floatLeft: cash.floatLeft,
    depositAccount: depositMovement?.depositAccount ?? null,
    depositRef: depositMovement?.referenceNo ?? null,
    depositConfirmed: depositMovement ? Boolean(depositMovement.depositConfirmedAt) : null,
  };
  const expectedFloat = session.openingExpectedFloat ?? null;
  const handover = {
    /** null = shift sebelum Fase 2 (data serah-terima belum dicatat). */
    expectedFromPrevious: expectedFloat,
    previousCode: acc.handover.previous?.code ?? null,
    openingCash: session.openingCash,
    difference: expectedFloat === null ? null : session.openingCash - expectedFloat,
    note: session.openingHandoverNote ?? null,
    next: acc.handover.next
      ? {
          code: acc.handover.next.code,
          openingCash: acc.handover.next.openingCash,
          difference: cash.floatLeft === null ? null : acc.handover.next.openingCash - cash.floatLeft,
        }
      : null,
  };

  // ── 5. Pecahan ───────────────────────────────────────────────────────────
  const denomKeys = Array.from(new Set([...Object.keys(session.openingDenominations ?? {}), ...Object.keys(session.denominations ?? {})])).sort(
    (a, b) => denominationValue(b) - denominationValue(a),
  );
  const denominations = denomKeys.map((key) => {
    const open = Number(session.openingDenominations?.[key] ?? 0);
    const close = Number(session.denominations?.[key] ?? 0);
    return { key, label: denominationLabel(key), value: denominationValue(key), open, close, openTotal: open * denominationValue(key), closeTotal: close * denominationValue(key) };
  });

  // ── 6. Kas keluar / masuk laci (tanpa setoran tutup shift) ────────────────
  const movements = acc.movements
    .filter((m) => !isShiftCloseDepositMovement({ ledgerEntryId: m.ledgerEntryId ?? null }, closingDepositIds))
    .map((m) => ({
      at: m.movementAt,
      type: m.type === "cash_in" ? "Masuk" : "Keluar",
      group: CASH_DRAWER_GROUP_LABELS[cashDrawerGroupOf(m)],
      category: m.category,
      description: m.description,
      counterparty: m.counterparty,
      amount: m.amount,
      status: m.status,
      by: m.createdByName,
      approvedBy: m.approvedByName,
    }));

  // ── 7. Bayar nanti (belum lunas saat laporan dibuat) ─────────────────────
  const unpaid = acc.transactions
    .filter((tx) => tx.balanceDue > 0)
    .map((tx) => ({ orderNo: tx.orderNo, table: tx.tableLabel, customer: tx.customerName, createdAt: tx.createdAt, total: tx.total, due: tx.balanceDue }));

  // ── 8. Penjualan per saluran & per jam (order lunas) ─────────────────────
  const channelMap = new Map<string, { count: number; total: number }>();
  for (const tx of paid) {
    const row = channelMap.get(tx.channelLabel) ?? { count: 0, total: 0 };
    row.count += 1;
    row.total += tx.total;
    channelMap.set(tx.channelLabel, row);
  }
  const byChannel = Array.from(channelMap, ([label, value]) => ({ label, ...value })).sort((a, b) => b.total - a.total);
  const hourMap = new Map<number, { count: number; total: number }>();
  for (const tx of paid) {
    const hour = jakartaHour(tx.createdAt);
    const row = hourMap.get(hour) ?? { count: 0, total: 0 };
    row.count += 1;
    row.total += tx.total;
    hourMap.set(hour, row);
  }
  const byHour = Array.from(hourMap, ([hour, value]) => ({ hour, label: `${String(hour).padStart(2, "0")}.00`, ...value })).sort((a, b) => a.hour - b.hour);

  // ── 9. Riwayat selisih (lebih & kurang TIDAK saling menutup) ─────────────
  const history = ctx.history.slice(0, 7);
  const historyTotals = {
    shifts: history.length,
    exact: history.filter((row) => row.discrepancy === 0).length,
    over: sum(history.filter((row) => row.discrepancy > 0).map((row) => row.discrepancy)),
    short: sum(history.filter((row) => row.discrepancy < 0).map((row) => row.discrepancy)),
  };

  // ── 4. Temuan & tindakan ─────────────────────────────────────────────────
  const findings: V10Finding[] = [];
  if (session.countSkippedReason) {
    findings.push({ severity: "tinggi", title: "Tutup darurat tanpa hitungan pecahan", detail: session.countSkippedReason, pic: "Owner", action: "Hitung ulang laci & verifikasi" });
  }
  if (cash.variance !== null && cash.variance !== 0) {
    findings.push({
      severity: Math.abs(cash.variance) > 10_000 ? "tinggi" : "sedang",
      title: `Selisih laci ${signedRp(cash.variance)}`,
      detail: cash.variance > 0 ? "Uang lebih dari seharusnya — cek kembalian kurang / transaksi tunai tidak tercatat." : "Uang kurang dari seharusnya — cek salah tekan Tunai (padahal QRIS), kembalian lebih, kas keluar tanpa catatan.",
      pic: "Kasir + Manajer",
      action: session.discrepancyAcknowledged ? "Sudah diakui pemeriksa" : "Pemeriksa wajib mengakui selisih + catatan",
    });
  }
  const qris = nonCash.find((row) => row.group === "QRIS");
  if (qris && qris.counted === null) {
    findings.push({ severity: "sedang", title: `QRIS ${rp(qris.recorded)} belum dicocokkan dengan aplikasi BNI`, detail: "Kasir tidak mengisi total BNI saat tutup.", pic: "Owner / Manajer", action: "Cocokkan dengan mutasi BNI" });
  } else if (qris && qris.difference) {
    findings.push({ severity: "sedang", title: `QRIS beda ${signedRp(qris.difference)}`, detail: `Tercatat ${rp(qris.recorded)} · BNI ${rp(qris.counted ?? 0)}`, pic: "Kasir + Owner", action: closed ? "Periksa bukti lalu cocokkan ulang QRIS dengan mutasi BNI" : "Periksa metode bayar dan bukti transaksi" });
  }
  if (moneyFlow.depositConfirmed === false) {
    findings.push({ severity: "sedang", title: `Setoran ${rp(moneyFlow.deposit ?? 0)} belum dikonfirmasi masuk rekening`, detail: moneyFlow.depositRef ?? "—", pic: "Owner / Manajer lain", action: "Konfirmasi dengan nominal mutasi bank" });
  }
  if (handover.difference) {
    findings.push({
      severity: "sedang",
      title: `Modal buka beda ${signedRp(handover.difference)} dari sisa kemarin`,
      detail: handover.note ? `Catatan kasir: ${handover.note}` : "Tanpa catatan.",
      pic: "Owner",
      action: "Cek penjelasan kasir",
    });
  }
  if (unpaid.length) {
    findings.push({ severity: "sedang", title: `${unpaid.length} bill belum lunas (${rp(sum(unpaid.map((row) => row.due)))})`, detail: unpaid.map((row) => row.orderNo).slice(0, 6).join(", "), pic: "Kasir shift berikutnya", action: "Tagih / Final Bayar" });
  }
  const openIncidents = acc.incidents.filter((incident) => incident.status !== "resolved");
  if (openIncidents.length) {
    findings.push({ severity: "sedang", title: `${openIncidents.length} kejadian shift masih terbuka`, detail: openIncidents.map((incident) => incident.category).join(", "), pic: "Manajer / Owner", action: "Selesaikan kejadian" });
  }
  if (closed && session.reviewStatus === "pending") {
    findings.push({ severity: "rendah", title: "Shift belum diperiksa Manajer", detail: "—", pic: "Manajer", action: "Periksa & verifikasi" });
  }
  for (const gap of acc.dataGaps) findings.push({ severity: "rendah", title: "Data belum lengkap", detail: gap, pic: "—", action: "Catat di shift berikutnya" });

  // ── Kotak status ─────────────────────────────────────────────────────────
  const actionable = findings.filter((f) => f.severity !== "rendah").length;
  const statuses: V10Status[] = [
    {
      key: "drawer",
      title: "Laci tunai",
      value: cash.variance === null ? "Belum tutup" : cash.variance === 0 ? "Pas" : signedRp(cash.variance),
      detail: cash.variance === null ? "—" : `${cash.variance === 0 ? "Pas" : cash.variance > 0 ? "Lebih" : "Kurang"} · seharusnya ${rp(cash.expected)}`,
      tone: cash.variance === null ? "neutral" : cash.variance === 0 ? "ok" : Math.abs(cash.variance) > 10_000 ? "bad" : "warn",
    },
    {
      key: "qris",
      title: "QRIS vs BNI",
      value: !qris ? "Tidak ada" : qris.counted === null ? "Belum dicek" : qris.difference ? signedRp(qris.difference) : "Cocok",
      detail: qris ? `${rp(qris.recorded)} tercatat` : "—",
      tone: !qris ? "neutral" : qris.counted === null ? "warn" : qris.difference ? "bad" : "ok",
    },
    {
      key: "deposit",
      title: "Setoran bank",
      value: !moneyFlow.deposit ? "Tidak ada" : moneyFlow.depositConfirmed ? "Masuk" : "Menunggu",
      detail: moneyFlow.deposit ? `${rp(moneyFlow.deposit)} ${moneyFlow.depositConfirmed ? "dikonfirmasi" : "belum dikonfirmasi"}` : "—",
      tone: !moneyFlow.deposit ? "neutral" : moneyFlow.depositConfirmed ? "ok" : "warn",
    },
    {
      key: "handover",
      title: "Serah-terima modal",
      value: handover.difference === null ? "Format lama" : handover.difference === 0 ? "Cocok" : signedRp(handover.difference),
      detail: handover.expectedFromPrevious === null ? "Belum dicatat" : `Kemarin ${rp(handover.expectedFromPrevious)} → buka ${rp(handover.openingCash)}`,
      tone: handover.difference === null ? "neutral" : handover.difference === 0 ? "ok" : "warn",
    },
    { key: "actions", title: "Perlu tindakan", value: actionable ? `${actionable} temuan` : "Tidak ada", detail: "Lihat bagian 4", tone: actionable ? "warn" : "ok" },
  ];

  // ── Kontrol (cross-foot) ─────────────────────────────────────────────────
  const paidTotal = sum(paid.map((tx) => tx.total));
  const controls: V10Control[] = [
    {
      label: "Rumus rekonsiliasi = uang seharusnya",
      ok: formulaTotal === cash.expected,
      detail: `${rp(formulaTotal)} vs ${rp(cash.expected)}`,
    },
    {
      label: "Dihitung = ditransfer + modal besok",
      ok: cash.actual === null || cash.floatLeft === null ? null : cash.actual === (cash.deposit ?? 0) + cash.floatLeft,
      detail: cash.floatLeft === null ? "Tidak ada data serah-terima" : `${rp(cash.actual ?? 0)} = ${rp(cash.deposit ?? 0)} + ${rp(cash.floatLeft)}`,
    },
    { label: "Lampiran transaksi lunas = penjualan bersih", ok: paidTotal === sales.netSales, detail: `${rp(paidTotal)} vs ${rp(sales.netSales)}` },
    { label: "Penjualan per saluran = penjualan bersih", ok: sum(byChannel.map((row) => row.total)) === sales.netSales, detail: `${byChannel.length} saluran` },
    { label: "Setoran tutup shift tidak dihitung kas keluar", ok: cash.ledgerMode ? true : null, detail: cash.ledgerMode ? "Buku kas laci" : "Format lama" },
  ];

  const figures = {
    code: session.code,
    expected: cash.expected,
    actual: cash.actual,
    variance: cash.variance,
    deposit: cash.deposit,
    floatLeft: cash.floatLeft,
    netSales: sales.netSales,
    qrisRecorded: qris?.recorded ?? 0,
    qrisCounted: session.qrisCounted,
    finalStatus: session.finalStatus ?? null,
  };
  const auditHash = createHash("sha256").update(JSON.stringify(figures)).digest("hex");

  const v101 = ctx.v101
    ? buildV101Details(acc, ctx.v101, {
        variance: cash.variance,
        closed,
        showPartnerFinance: ctx.showPartnerFinance === true,
        movements: movements.filter((m) => m.status === "recorded").map((m) => ({ at: m.at, type: m.type, category: m.category, description: m.description, amount: m.amount })),
      })
    : null;

  return {
    version: v101 ? V101_VERSION : V10_VERSION,
    reportId: v10ReportId(session),
    draft,
    generatedAt: ctx.generatedAt,
    header: {
      outletName: session.outletName ?? session.outletCode ?? "Outlet",
      businessDate: session.businessDate,
      shiftNumber: session.shiftNumber,
      code: session.code,
      openedAt: session.openedAt,
      closedAt: session.closedAt,
      durationMinutes: session.durationMinutes,
      cashierName: session.cashierName,
      reviewerName: session.reviewedByName,
      reviewLabel: session.reviewLabel,
      finalStatus: session.finalStatus ?? null,
      finalDecidedByName: session.finalDecidedByName ?? null,
      countMode: (session.counts ?? []).some((c) => c.kind === "count_3") ? "3× (beda #1 & #2)" : (session.counts ?? []).some((c) => c.kind === "count_2") ? "2× (hitung ganda)" : "1×",
      ledgerMode: cash.ledgerMode,
    },
    statuses,
    reconciliation,
    nonCash,
    moneyFlow,
    handover,
    findings,
    denominations,
    movements,
    unpaid,
    byChannel,
    byHour,
    history,
    historyTotals,
    transactions: acc.transactions.map((tx) => ({
      no: tx.no,
      at: tx.createdAt,
      orderNo: tx.orderNo,
      channel: tx.channelLabel,
      methods: tx.methods === "-" ? "-" : tx.methods.split(" + ").map(paymentMethodLabel).join(" + "),
      total: tx.total,
      status: paidElsewhereIds.has(tx.id) ? "Lunas di shift lain" : tx.paymentStatus,
    })),
    products: acc.products,
    hpp: ctx.hpp,
    partners: acc.partners,
    partnerSalesAvailable: acc.partnerSalesAvailable,
    notes: [
      session.openingHandoverNote ? { label: "Catatan serah-terima modal (buka)", text: session.openingHandoverNote } : null,
      session.closingNote ? { label: "Catatan kasir (tutup)", text: session.closingNote } : null,
      session.reviewNote ? { label: "Catatan pemeriksa", text: session.reviewNote } : null,
      session.finalNote ? { label: "Catatan Owner (final)", text: session.finalNote } : null,
    ].filter((note): note is { label: string; text: string } => note !== null),
    signatures: [
      { role: "Kasir", name: session.closedByName ?? session.cashierName, at: session.closedAt },
      { role: "Pemeriksa (Manajer)", name: session.reviewedByName, at: session.reviewedAt },
      { role: "Final (Owner)", name: session.finalDecidedByName ?? null, at: session.finalDecidedAt ?? null },
    ],
    controls,
    audit: { hash: auditHash, finalSummaryHash: session.finalSummaryHash ?? null, figures },
    sales,
    productBreakdown,
    v101,
  };
}

export type ShiftReportV10 = ReturnType<typeof buildShiftReportV10>;
