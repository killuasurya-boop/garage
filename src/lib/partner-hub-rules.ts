// =============================================================================
// SMART PARTNER HUB — aturan MURNI (tanpa DB/jaringan). Owner 10 Nov 2026, PRD V1.0,
// keputusan GATE 0 (docs/partner-hub/00-GATE0-AUDIT-PLAN.md). Semua nominal = rupiah bulat.
// =============================================================================

export const PARTNER_STATUSES = ["draft", "verifikasi", "disetujui", "aktif", "dibekukan", "nonaktif"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

export const PARTNER_STATUS_LABEL: Record<PartnerStatus, string> = {
  draft: "Draft",
  verifikasi: "Verifikasi",
  disetujui: "Disetujui Owner",
  aktif: "Aktif",
  dibekukan: "Dihentikan sementara",
  nonaktif: "Nonaktif",
};

/** Alur status mitra (PRD 04). Aktivasi punya syarat tambahan (partnerActivationBlockers). */
const PARTNER_STATUS_FLOW: Record<PartnerStatus, PartnerStatus[]> = {
  draft: ["verifikasi", "nonaktif"],
  verifikasi: ["disetujui", "draft", "nonaktif"],
  disetujui: ["aktif", "verifikasi", "nonaktif"],
  aktif: ["dibekukan", "nonaktif"],
  dibekukan: ["aktif", "nonaktif"],
  nonaktif: ["draft"],
};

export function canChangePartnerStatus(from: string, to: string) {
  return (PARTNER_STATUS_FLOW[from as PartnerStatus] ?? []).includes(to as PartnerStatus);
}

export const OPERATIONAL_STATUSES = ["buka", "jeda", "tutup"] as const;
export type OperationalStatus = (typeof OPERATIONAL_STATUSES)[number];

export const OPERATIONAL_STATUS_LABEL: Record<OperationalStatus, string> = {
  buka: "Buka",
  jeda: "Jeda",
  tutup: "Tutup",
};

/** Syarat aktivasi (PRD 04). Kosong = boleh diaktifkan. */
export function partnerActivationBlockers(input: {
  status: string;
  hasVerifiedBank: boolean;
  hasActiveAccount: boolean;
  phone: string | null;
  activeProductCount: number;
  termsAccepted: boolean;
}): string[] {
  const blockers: string[] = [];
  if (input.status !== "disetujui" && input.status !== "dibekukan") blockers.push("Mitra harus berstatus Disetujui Owner dulu.");
  if (!input.termsAccepted) blockers.push("Kesepakatan harga, pembatalan & serah-terima belum dicatat.");
  if (!input.phone?.trim()) blockers.push("Kontak WhatsApp mitra belum diisi.");
  if (!input.hasVerifiedBank) blockers.push("Rekening penerima belum diverifikasi Owner/Finance.");
  if (!input.hasActiveAccount) blockers.push("Akun login mitra belum dibuat.");
  if (input.activeProductCount < 1) blockers.push("Minimal satu produk mitra disetujui.");
  return blockers;
}

/** "HH:MM" → menit sejak 00:00, atau null bila tidak valid. */
export function parseClock(value: string | null | undefined) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value?.trim() ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Hari & menit lokal WIB (Asia/Jakarta, UTC+7 tetap) dari sebuah instant. */
export function jakartaDayMinute(at: Date) {
  const local = new Date(at.getTime() + 7 * 3_600_000);
  return { day: local.getUTCDay(), minute: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

/** Sudah lewat last order hari ini? (null/tidak diisi = tanpa batas). */
export function isPastLastOrder(lastOrderByDay: Record<string, string | null> | null | undefined, at = new Date()) {
  const { day, minute } = jakartaDayMinute(at);
  const limit = parseClock(lastOrderByDay?.[String(day)] ?? null);
  return limit !== null && minute > limit;
}

/** Awal hari operasional WIB (05:00) yang memuat instant `at` — status Buka/Jeda tidak terbawa ke hari berikutnya. */
export function operationalDayStart(at: Date) {
  const shifted = at.getTime() + 7 * 3_600_000 - 5 * 3_600_000;
  return new Date(Math.floor(shifted / 86_400_000) * 86_400_000 - 2 * 3_600_000);
}

/**
 * Status layanan yang BERLAKU sekarang:
 * - Buka/Jeda yang ditekan sebelum hari operasional ini → "tutup" (mitra lupa menutup kemarin).
 * - Buka tetapi Portal Mitra tidak terhubung lebih dari `heartbeatMinutes` → "offline" (HP mati / tanpa sinyal).
 */
export function effectiveOperationalStatus(
  input: { operationalStatus: string; operationalStatusAt?: Date | string | null; lastSeenAt?: Date | string | null; heartbeatMinutes?: number },
  at = new Date(),
): string {
  const status = input.operationalStatus;
  if (status !== "buka" && status !== "jeda") return status;
  const since = input.operationalStatusAt ? new Date(input.operationalStatusAt).getTime() : null;
  if (since !== null && since < operationalDayStart(at).getTime()) return "tutup";
  const window = input.heartbeatMinutes ?? 0;
  if (status === "buka" && window > 0) {
    const seen = input.lastSeenAt ? new Date(input.lastSeenAt).getTime() : null;
    if (seen === null || at.getTime() - seen > window * 60_000) return "offline";
  }
  return status;
}

export type PartnerAvailabilityInput = {
  hubEnabled: boolean;
  partnerStatus: string;
  operationalStatus: string;
  linkActive: boolean;
  productStock: string | null | undefined;
  lastOrderByDay?: Record<string, string | null> | null;
  /** Jam layanan produk mitra per outlet (Owner 16 Nov 2026). Null/absen = tanpa batas jam. */
  serviceHours?: PartnerServiceHours | null;
  /** Waktu acuan jam layanan (default sekarang). Saat kasir menerima order = waktu order dibuat. */
  at?: Date;
};

// ─── Jam layanan produk mitra (Owner 16 Nov 2026) ───────────────────────────
// Satu setelan per outlet untuk semua mitra (default 17.00–22.30 WIB). Di luar jam ini pesanan produk mitra DITOLAK
// (pengecualian dari aturan "Buka/Jeda/Tutup tidak menolak"); status mitra Buka/Jeda ditutup otomatis saat jam tutup.

export type PartnerServiceHours = { open: string | null | undefined; close: string | null | undefined };

/** Jam layanan berlaku? Kosong / tidak valid / buka = tutup → tanpa batas jam. */
export function partnerServiceHoursActive(hours: PartnerServiceHours | null | undefined) {
  const open = parseClock(hours?.open);
  const close = parseClock(hours?.close);
  return open !== null && close !== null && open !== close;
}

/** Sekarang di dalam jam layanan? Jam tutup tidak termasuk (22.30 = sudah tutup). Mendukung jendela lewat tengah malam. */
export function isWithinPartnerServiceHours(hours: PartnerServiceHours | null | undefined, at = new Date()) {
  if (!partnerServiceHoursActive(hours)) return true;
  const open = parseClock(hours!.open)!;
  const close = parseClock(hours!.close)!;
  const { minute } = jakartaDayMinute(at);
  return open < close ? minute >= open && minute < close : minute >= open || minute < close;
}

/** "17.00" — format jam Indonesia. */
export function clockLabel(value: string | null | undefined) {
  const minutes = parseClock(value);
  if (minutes === null) return "";
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}.${String(minutes % 60).padStart(2, "0")}`;
}

/** "17.00–22.30" atau null bila tanpa batas jam. */
export function partnerServiceHoursText(hours: PartnerServiceHours | null | undefined) {
  return partnerServiceHoursActive(hours) ? `${clockLabel(hours!.open)}–${clockLabel(hours!.close)}` : null;
}

/**
 * Menit sejak tengah malam WIB untuk jam tutup yang SUDAH lewat hari ini dan kunci harinya — dipakai sweeper supaya
 * penutupan otomatis berjalan sekali per hari operasional. Null = belum waktunya / tanpa batas jam.
 */
export function partnerServiceClosedSince(hours: PartnerServiceHours | null | undefined, at = new Date()) {
  if (!partnerServiceHoursActive(hours) || isWithinPartnerServiceHours(hours, at)) return null;
  const close = parseClock(hours!.close)!;
  // Waktu tutup terakhir (hari ini atau kemarin bila sekarang setelah tengah malam sebelum jam tutup).
  const local = new Date(at.getTime() + 7 * 3_600_000);
  const todayClose = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + close * 60_000 - 7 * 3_600_000;
  const closedAt = todayClose <= at.getTime() ? todayClose : todayClose - 86_400_000;
  return new Date(closedAt);
}

/**
 * Bolehkah produk mitra dipesan sekarang? Null = boleh; teks = alasan (untuk kasir/waiter).
 * Arahan Owner (Nov 2026): siapa pun (pelanggan, waiter, kasir) bebas memesan selama produk berstatus Tersedia.
 * Satu-satunya penentu harian = Tersedia/Habis yang diatur mitra. Buka/Jeda/Tutup/offline/last order TIDAK menolak
 * pesanan: pesanan masuk antrean Portal Mitra dan mitra sendiri yang menerima atau menolak (lihat `partnerServiceNote`).
 * Server memanggil ini lagi saat order disahkan — status di layar tidak pernah dipercaya.
 */
export function partnerOrderBlockReason(input: PartnerAvailabilityInput): string | null {
  if (!input.hubEnabled) return "Partner Hub belum aktif di outlet ini.";
  if (input.partnerStatus !== "aktif") return "Mitra belum aktif / sedang dihentikan.";
  if (!input.linkActive) return "Produk mitra belum disetujui Owner.";
  if (input.productStock === "sold_out") return "Produk sedang habis (Sold Out).";
  if (!isWithinPartnerServiceHours(input.serviceHours, input.at)) {
    return `Di luar jam layanan mitra (${partnerServiceHoursText(input.serviceHours)}). Bisa dipesan lagi pukul ${clockLabel(input.serviceHours?.open)}.`;
  }
  return null;
}

/** Label pendek kartu produk saat TIDAK bisa dipesan (kasir langsung tahu kenapa). Null = bisa dipesan. */
export function partnerCardLabel(input: PartnerAvailabilityInput): string | null {
  if (!partnerOrderBlockReason(input)) return null;
  if (input.partnerStatus !== "aktif") return "Mitra nonaktif";
  if (input.productStock === "sold_out") return "Habis";
  if (!isWithinPartnerServiceHours(input.serviceHours, input.at)) return `Tutup · buka ${clockLabel(input.serviceHours?.open)}`;
  return "Tidak tersedia";
}

/**
 * Keterangan layanan mitra untuk produk yang TETAP bisa dipesan: memberi tahu pemesan bahwa pesanan akan menunggu
 * keputusan mitra. Hanya informasi — tidak pernah mengunci tombol pesan. Null = mitra buka normal.
 */
export function partnerServiceNote(input: PartnerAvailabilityInput, at = new Date()): string | null {
  if (partnerOrderBlockReason(input)) return null;
  if (input.operationalStatus === "tutup") return "Mitra tutup";
  if (input.operationalStatus === "jeda") return "Mitra jeda";
  if (input.operationalStatus === "offline") return "Mitra tidak terhubung";
  if (input.operationalStatus !== "buka") return "Mitra belum konfirmasi";
  if (isPastLastOrder(input.lastOrderByDay, at)) return "Lewat last order";
  return null;
}

/** Pesanan mitra yang perlu perhatian kasir: belum diterima lewat SLA, atau sudah siap tapi belum diambil. */
export function partnerOrdersNeedingAttention(
  orders: Array<{ status: string; createdAt: string | Date; readyAt: string | Date | null; claimedByName?: string | null; needsRefund?: boolean }>,
  now: number,
  slaWarnMinutes: number,
  readyWarnMinutes: number,
) {
  return orders.filter((order) => {
    // Ditolak mitra & uang pelanggan belum diselesaikan: selalu perlu perhatian.
    if (order.needsRefund) return true;
    if (order.status === "queue") return now - new Date(order.createdAt).getTime() >= slaWarnMinutes * 60_000;
    if (order.status === "ready" && !order.claimedByName) return Boolean(order.readyAt) && now - new Date(order.readyAt as string | Date).getTime() >= readyWarnMinutes * 60_000;
    return false;
  }).length;
}

// ─── Tiket mitra (PRD 07.5) ──────────────────────────────────────────────────
// Disimpan di kitchen_tickets (station "Mitra"): queue → accepted → cooking(=diproses) → ready → (waiter) served.

export const PARTNER_STATION = "Mitra";

export type PartnerTicketAction = "accept" | "start" | "ready" | "reject";

export const PARTNER_TICKET_STATUS_LABEL: Record<string, string> = {
  queue: "Menunggu Mitra",
  accepted: "Diterima",
  cooking: "Diproses",
  ready: "Siap Antar",
  served: "Diantar",
  delivered: "Diserahkan",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
};

/** Transisi tiket yang boleh dilakukan mitra. Null = tidak sah (status mundur / lompat). */
export function partnerTicketNextStatus(current: string, action: PartnerTicketAction): string | null {
  if (action === "accept") return current === "queue" ? "accepted" : null;
  if (action === "start") return current === "accepted" ? "cooking" : null;
  if (action === "ready") return current === "accepted" || current === "cooking" ? "ready" : null;
  if (action === "reject") return current === "queue" || current === "accepted" ? "rejected" : null;
  return null;
}

/** Status baris mitra mengikuti status tiket (untuk keuangan & laporan). */
export function lineStatusForTicket(ticketStatus: string): string {
  switch (ticketStatus) {
    case "accepted":
      return "accepted";
    case "cooking":
      return "processing";
    case "ready":
      return "ready";
    case "served":
    case "delivered":
      return "delivered";
    case "rejected":
      return "rejected";
    case "cancelled":
      return "cancelled";
    default:
      return "queue";
  }
}

/** DEC-03: item wajib dibayar ke mitra sejak mitra menandai Siap Antar (dan tidak dibatalkan). */
export function isPayableLineStatus(status: string) {
  return status === "ready" || status === "picked" || status === "delivered";
}

// ─── Keuangan (PRD 12.1) ─────────────────────────────────────────────────────

export type PartnerLineAmounts = {
  qty: number;
  unitPrice: number;
  unitCost: number;
  fulfilledQty: number;
  cancelledQty: number;
  status: string;
  /** Order dibatalkan/void setelah barang disiapkan: penjualan 0, kewajiban tetap (DEC-04). */
  salesVoided?: boolean;
};

/**
 * Angka per baris. Bruto = qty terjual × harga; HPP & kewajiban hanya untuk qty yang memenuhi syarat
 * (DEC-03). Diskon promo Garage tidak mengubah HPP mitra (DEC-05) → tidak dihitung di sini.
 */
export function partnerLineFinance(line: PartnerLineAmounts) {
  const soldQty = Math.max(0, line.qty - line.cancelledQty);
  const payableQty = isPayableLineStatus(line.status) ? Math.min(soldQty, Math.max(line.fulfilledQty, 0)) : 0;
  const gross = line.salesVoided ? 0 : soldQty * line.unitPrice;
  // Kewajiban = HPP qty yang sudah memenuhi syarat bayar (DEC-03).
  const liability = payableQty * line.unitCost;
  // HPP terkait untuk laba: seluruh qty terjual (item yang belum siap tetap akan dibayar bila dipenuhi);
  // order void setelah barang disiapkan = penjualan 0, HPP = kewajiban yang tetap dibayar (DEC-04).
  const cost = line.salesVoided ? liability : soldQty * line.unitCost;
  return { soldQty, payableQty, gross, cost, profit: gross - cost, liability };
}

export type PartnerAdjustmentAmounts = { salesDelta: number; liabilityDelta: number; status: string };

/** Ringkasan settlement: Σ baris + penyesuaian yang disetujui. Sisa = kewajiban − pembayaran terverifikasi. */
export function partnerSettlementTotals(
  lines: PartnerLineAmounts[],
  adjustments: PartnerAdjustmentAmounts[],
  verifiedPaid = 0,
) {
  let totalQty = 0;
  let grossSales = 0;
  let totalCost = 0;
  let lineLiability = 0;
  for (const line of lines) {
    const f = partnerLineFinance(line);
    totalQty += f.payableQty;
    grossSales += f.gross;
    totalCost += f.cost;
    lineLiability += f.liability;
  }
  const approved = adjustments.filter((a) => a.status === "approved");
  const salesAdjustments = approved.reduce((sum, a) => sum + a.salesDelta, 0);
  const liabilityAdjustments = approved.reduce((sum, a) => sum + a.liabilityDelta, 0);
  const netSales = grossSales + salesAdjustments;
  const liabilityTotal = lineLiability + liabilityAdjustments;
  return {
    totalQty,
    grossSales,
    salesAdjustments,
    netSales,
    totalCost,
    liabilityAdjustments,
    // Laba kotor = penjualan bersih − HPP terkait − penyesuaian kewajiban (untuk settlement = netSales − setoran).
    garageProfit: netSales - totalCost - liabilityAdjustments,
    liabilityTotal,
    paidAmount: verifiedPaid,
    outstanding: liabilityTotal - verifiedPaid,
  };
}

// ─── Settlement (PRD 13.1) ───────────────────────────────────────────────────

export const SETTLEMENT_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  submitted: "Diajukan",
  approved: "Disetujui",
  partially_paid: "Dibayar sebagian",
  paid: "Lunas",
  disputed: "Sengketa",
  cancelled: "Dibatalkan",
};

/** Status setelah pembayaran terverifikasi dicatat. */
export function settlementStatusAfterPayment(liabilityTotal: number, verifiedPaid: number) {
  if (verifiedPaid <= 0) return "approved";
  return verifiedPaid >= liabilityTotal ? "paid" : "partially_paid";
}

// ─── Jatuh tempo setoran harian (keputusan Owner 15 Nov 2026) ───────────────
// Penjualan tanggal X dibayar paling lambat X+1 pukul 12.00 WIB, selalu lewat transfer.
// Jatuh tempo dihitung dari HARI PERTAMA periode (periodFrom): settlement multi-hari
// (mis. 10–13 Nov) jatuh tempo 11 Nov 12.00 karena penjualan 10 Nov sudah wajib dibayar saat itu.
// Transfer yang sudah dicatat tetapi menunggu verifikasi Owner TIDAK dihitung terlambat.

const WIB_OFFSET_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;
/** Jam jatuh tempo pada hari berikutnya (12.00 WIB). */
export const SETTLEMENT_DUE_HOUR_WIB = 12;

/** Jatuh tempo = (awal hari WIB dari periodFrom) + 1 hari + 12 jam. */
export function settlementDueAt(periodFrom: Date | string) {
  const t = new Date(periodFrom).getTime();
  const dayStart = Math.floor((t + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS;
  return new Date(dayStart + DAY_MS + SETTLEMENT_DUE_HOUR_WIB * 3_600_000);
}

export type SettlementPayoutState = {
  key: "none" | "cancelled" | "paid" | "disputed" | "awaiting_verification" | "not_submitted" | "awaiting_approval" | "awaiting_transfer" | "partial" | "late";
  label: string;
  tone: "default" | "green" | "amber" | "red" | "blue";
  dueAt: Date;
};

const rupiahText = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;

/** Label status setoran untuk layar staf. `pendingAmount` = transfer dicatat, belum diverifikasi Owner. */
export function settlementPayoutState(
  input: { status: string; periodFrom: Date | string; liabilityTotal: number; paidAmount: number; pendingAmount?: number },
  now = new Date(),
): SettlementPayoutState {
  const dueAt = settlementDueAt(input.periodFrom);
  const clock = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(dueAt);
  const pending = Math.max(0, input.pendingAmount ?? 0);
  const late = now.getTime() > dueAt.getTime();
  const pendingNote = pending > 0 ? `, ${rupiahText(pending)} menunggu verifikasi Owner` : "";
  if (input.status === "cancelled") return { key: "cancelled", label: "Dibatalkan", tone: "default", dueAt };
  if (input.liabilityTotal <= 0) return { key: "none", label: "Tidak ada setoran", tone: "default", dueAt };
  if (input.status === "paid" || input.paidAmount >= input.liabilityTotal) return { key: "paid", label: "Lunas", tone: "green", dueAt };
  if (input.status === "disputed") return { key: "disputed", label: "Dipersoalkan", tone: "red", dueAt };
  if (input.paidAmount + pending >= input.liabilityTotal) return { key: "awaiting_verification", label: "Sudah transfer · menunggu verifikasi Owner", tone: "blue", dueAt };
  if (late) {
    const why =
      input.status === "draft"
        ? "belum diajukan"
        : input.status === "submitted"
          ? "belum disetujui Owner"
          : input.paidAmount + pending > 0
            ? `sisa ${rupiahText(input.liabilityTotal - input.paidAmount - pending)} belum ditransfer${pendingNote}`
            : "belum ditransfer";
    return { key: "late", label: `TERLAMBAT — ${why} (batas ${clock})`, tone: "red", dueAt };
  }
  if (input.status === "draft") return { key: "not_submitted", label: `Belum diajukan · batas bayar ${clock}`, tone: "amber", dueAt };
  if (input.status === "submitted") return { key: "awaiting_approval", label: `Menunggu persetujuan Owner · batas bayar ${clock}`, tone: "amber", dueAt };
  if (input.paidAmount + pending > 0) return { key: "partial", label: `Sebagian sudah ditransfer${pendingNote} · batas ${clock}`, tone: "amber", dueAt };
  return { key: "awaiting_transfer", label: `Menunggu transfer · batas ${clock}`, tone: "amber", dueAt };
}

/** Status setoran dengan bahasa untuk MITRA (tanpa istilah internal seperti "Owner"/"draft"). */
export function partnerFacingPayoutStatus(state: SettlementPayoutState) {
  const due = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(state.dueAt);
  if (state.key === "paid") return "Lunas — terima kasih.";
  if (state.key === "awaiting_verification") return "Sudah ditransfer, sedang kami cocokkan.";
  if (state.key === "cancelled") return "Laporan ini dibatalkan.";
  if (state.key === "disputed") return "Sedang kami periksa ulang bersama Anda.";
  if (state.key === "none") return "Tidak ada setoran untuk periode ini.";
  if (state.key === "late") return `Terlambat — batas transfer ${due} WIB sudah lewat. Garage sedang menindaklanjuti.`;
  return `Dijadwalkan ditransfer paling lambat ${due} WIB.`;
}

// ─── A7: settlement harian & pengingat (Owner 15 Nov 2026) ───────────────────

/** Kunci hari WIB "YYYY-MM-DD" dari sebuah waktu. */
export function wibDayKey(at: Date | string) {
  return new Date(new Date(at).getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/** Awal hari WIB (00.00) dari sebuah waktu. */
export function wibDayStart(at: Date | string) {
  const t = new Date(at).getTime();
  return new Date(Math.floor((t + WIB_OFFSET_MS) / DAY_MS) * DAY_MS - WIB_OFFSET_MS);
}

/** Settlement harian: periode harus tepat satu hari kalender WIB (00.00–24.00). Null = sah. */
export function dailyPeriodError(from: Date, to: Date) {
  if (!(from < to)) return "Periode tidak valid.";
  if (wibDayStart(from).getTime() !== from.getTime() || to.getTime() - from.getTime() !== DAY_MS) {
    return "Settlement dibuat per hari: pilih satu tanggal (Dari = Sampai).";
  }
  return null;
}

/** Dua periode [a, b) dan [c, d) bertumpuk. */
export function periodsOverlap(aFrom: Date | string, aTo: Date | string, bFrom: Date | string, bTo: Date | string) {
  return new Date(aFrom).getTime() < new Date(bTo).getTime() && new Date(bFrom).getTime() < new Date(aTo).getTime();
}

/**
 * Jam pengingat (WIB). Tutup mitra = 00.00 (akhir hari X, Owner 1 Des 2026; dulu 23.00); setujui 08.00 & transfer 10.00
 * pada hari X+1.
 */
export const SETTLEMENT_REMINDER = { closeHour: 24, approveHour: 8, transferHour: 10 } as const;

export type SettlementReminderStage = "approve" | "transfer" | "late";

/**
 * Pengingat yang sudah jatuh waktu untuk satu settlement (hanya tahap paling lanjut).
 * - approve: ≥ 08.00 X+1, masih draft/diajukan
 * - transfer: ≥ 10.00 X+1, sudah disetujui tetapi transfer belum menutup kewajiban
 * - late: lewat 12.00 X+1 dan belum tertutup (transfer menunggu verifikasi Owner TIDAK dihitung terlambat)
 */
export function settlementReminderStage(
  input: { status: string; periodFrom: Date | string; liabilityTotal: number; paidAmount: number; pendingAmount?: number },
  now = new Date(),
): SettlementReminderStage | null {
  const state = settlementPayoutState(input, now);
  if (state.key === "late") return "late";
  const nextDay = wibDayStart(input.periodFrom).getTime() + DAY_MS;
  const t = now.getTime();
  if ((state.key === "not_submitted" || state.key === "awaiting_approval") && t >= nextDay + SETTLEMENT_REMINDER.approveHour * 3_600_000) return "approve";
  if ((state.key === "awaiting_transfer" || state.key === "partial") && t >= nextDay + SETTLEMENT_REMINDER.transferHour * 3_600_000) return "transfer";
  return null;
}

/**
 * Transaksi sebelum batas ini seharusnya sudah masuk settlement: sejak 23.00 WIB = akhir hari ini;
 * sebelum 23.00 = awal hari ini (hari-hari sebelumnya wajib sudah direkap).
 */
export function settlementMissingCutoff(now = new Date()) {
  const start = wibDayStart(now);
  const closing = start.getTime() + SETTLEMENT_REMINDER.closeHour * 3_600_000;
  return now.getTime() >= closing ? new Date(start.getTime() + DAY_MS) : start;
}

/** Pembayaran tidak boleh melebihi sisa kewajiban (PRD 16.3 #5). Null = boleh. */
export function payoutBlockReason(input: { status: string; liabilityTotal: number; verifiedPaid: number; recordedPending: number; amount: number }) {
  if (!["approved", "partially_paid"].includes(input.status)) return "Settlement harus disetujui Owner sebelum dibayar.";
  if (!Number.isInteger(input.amount) || input.amount <= 0) return "Nominal pembayaran harus rupiah bulat > 0.";
  const remaining = input.liabilityTotal - input.verifiedPaid - input.recordedPending;
  if (input.amount > remaining) return `Nominal melebihi sisa setoran (Rp${Math.max(remaining, 0).toLocaleString("id-ID")}).`;
  return null;
}

export function maskAccountNumber(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length <= 4 ? `••${digits}` : `•••• ${digits.slice(-4)}`;
}

/** Teks WhatsApp ke mitra: nomor order, meja, produk & qty, catatan. Tanpa HPP & tanpa nomor pelanggan. */
export function partnerTicketWhatsappText(input: {
  partnerName: string;
  orderNo: string;
  tableLabel: string | null;
  items: Array<{ name: string; qty: number; note?: string | null }>;
  portalUrl?: string | null;
}) {
  const lines = [
    `Halo ${input.partnerName}, pesanan Garage Coffee:`,
    `Order ${input.orderNo} · ${input.tableLabel ?? "Take away"}`,
    ...input.items.map((item) => `• ${item.name} x${item.qty}${item.note?.trim() ? ` (${item.note.trim()})` : ""}`),
  ];
  if (input.portalUrl) lines.push(`Buka Portal Mitra: ${input.portalUrl}`);
  return lines.join("\n");
}

/** Nomor WA Indonesia → format wa.me (62…). Null bila tidak valid. */
export function waNumber(phone: string | null | undefined) {
  const digits = (phone ?? "").replace(/\D/g, "");
  const wa = digits.startsWith("0") ? `62${digits.slice(1)}` : digits.startsWith("8") ? `62${digits}` : digits;
  return /^62\d{8,13}$/.test(wa) ? wa : null;
}

/**
 * Pesan WhatsApp pendamping PDF settlement ke mitra (A4, Owner 15 Nov 2026).
 * Nomor = nomor mitra di data Partner Hub (tidak diubah). PDF dilampirkan terpisah.
 */
export function partnerSettlementWhatsapp(input: {
  partnerName: string;
  phone: string | null;
  settlementNo: string;
  periodFrom: Date | string;
  periodTo: Date | string;
  grossSales: number;
  garageProfit: number | null;
  liabilityTotal: number;
  paidAmount: number;
  statusLabel: string;
}) {
  const day = (d: Date) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" }).format(d);
  const from = new Date(input.periodFrom);
  const lastDay = new Date(new Date(input.periodTo).getTime() - 1);
  const period = day(from) === day(lastDay) ? day(from) : `${day(from)} – ${day(lastDay)}`;
  const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
  const lines = [
    `Halo ${input.partnerName}, berikut laporan penjualan & setoran dari Garage Coffee.`,
    `No. ${input.settlementNo} · ${period}`,
    `Total penjualan: ${rupiah(input.grossSales)}`,
    ...(input.garageProfit === null ? [] : [`Bagian Garage: ${rupiah(input.garageProfit)}`]),
    `Setoran untuk mitra: ${rupiah(input.liabilityTotal)}`,
    ...(input.paidAmount > 0 ? [`Sudah ditransfer: ${rupiah(input.paidAmount)}`] : []),
    `Status: ${input.statusLabel}`,
    "Rincian per transaksi ada di PDF terlampir. Terima kasih!",
  ];
  const text = lines.join("\n");
  const wa = waNumber(input.phone);
  return { text, wa, url: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(text)}` : null };
}

/** Produk terlaris mitra pada periode: qty terjual (setelah batal), penjualan, HPP, profit — urut qty lalu penjualan. */
export function partnerBestSellers(lines: Array<PartnerLineAmounts & { itemName: string; variantLabel: string }>) {
  const map = new Map<string, { itemName: string; variantLabel: string; qty: number; gross: number; cost: number; profit: number }>();
  for (const line of lines) {
    const f = partnerLineFinance(line);
    if (f.soldQty <= 0 && f.gross === 0) continue;
    const key = `${line.itemName}\u0000${line.variantLabel}`;
    const row = map.get(key) ?? { itemName: line.itemName, variantLabel: line.variantLabel, qty: 0, gross: 0, cost: 0, profit: 0 };
    row.qty += f.soldQty;
    row.gross += f.gross;
    row.cost += f.cost;
    row.profit += f.profit;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.gross - a.gross);
}

// ─── Media marketing (website Garage) ────────────────────────────────────────

/** Tag di menu_items.tags: produk mitra dipilih Owner untuk tampil di media marketing website. */
export const PARTNER_WEBSITE_TAG = "Promo Website";

export type PartnerMarketingInput = {
  partnerStatus: string;
  /** menu_items.status — produk yang diarsipkan tidak boleh tampil. */
  menuStatus?: string;
  linkActive: boolean;
  imageUrl: string | null;
  description: string | null;
  showInDigitalMenu: boolean;
  hasVerifiedBank: boolean;
  priceOk: boolean;
};

/**
 * Syarat & kualifikasi produk mitra tampil di media marketing Garage (halaman utama website).
 * Kosong = memenuhi syarat. Owner tetap harus memilih produknya ("Promosikan di website").
 */
export function partnerMarketingBlockers(input: PartnerMarketingInput): string[] {
  const blockers: string[] = [];
  if (input.partnerStatus !== "aktif") blockers.push("Mitra harus berstatus Aktif (bukan draft/dibekukan/nonaktif).");
  if (!input.hasVerifiedBank) blockers.push("Rekening mitra belum diverifikasi.");
  if (!input.linkActive) blockers.push("Produk belum disetujui Owner.");
  if (input.menuStatus && input.menuStatus !== "active") blockers.push("Produk diarsipkan / tidak aktif di menu.");
  if (!input.imageUrl) blockers.push("Foto produk asli wajib ada.");
  if (!input.description || input.description.trim().length < 15) blockers.push("Deskripsi produk minimal 15 huruf.");
  if (!input.showInDigitalMenu) blockers.push("Produk harus tampil di menu digital.");
  if (!input.priceOk) blockers.push("Harga jual harus di atas HPP.");
  return blockers;
}

export const PARTNER_MARKETING_RULES = [
  "Mitra resmi berstatus Aktif dengan rekening terverifikasi",
  "Produk sudah disetujui Owner & harga jual di atas HPP",
  "Foto produk asli (bukan gambar AI/contoh) dan deskripsi jelas",
  "Tampil di menu digital Garage",
  "Dipilih Owner untuk dipromosikan (maks. 8 produk di halaman utama)",
] as const;

// ─── Kontrol status mitra dari daftar (Owner) ────────────────────────────────

export type PartnerStatusActionKind = "activate" | "freeze" | "deactivate" | "reopen";
export type PartnerStatusAction = {
  kind: PartnerStatusActionKind;
  label: string;
  /** Urutan transisi sah sampai tujuan (PARTNER_STATUS_FLOW), dijalankan berurutan oleh server. */
  path: PartnerStatus[];
  ownerOnly: boolean;
  /** Akibat yang ditampilkan di dialog konfirmasi. */
  effect: string;
};

/** Hak ubah status (dicek ulang di server): aktif & nonaktif = Owner; bekukan/draft/verifikasi = Owner atau Manajer. */
export function partnerStatusNeedsOwner(to: string) {
  return to === "disetujui" || to === "aktif" || to === "nonaktif";
}

const ACTIVATE_PATH: Partial<Record<PartnerStatus, PartnerStatus[]>> = {
  draft: ["verifikasi", "disetujui", "aktif"],
  verifikasi: ["disetujui", "aktif"],
  disetujui: ["aktif"],
  dibekukan: ["aktif"],
};

/** Pilihan di menu status baris mitra, sesuai status sekarang dan peran. */
export function partnerStatusActions(status: string, role: string): PartnerStatusAction[] {
  const owner = role === "Owner";
  const actions: PartnerStatusAction[] = [];
  const activate = ACTIVATE_PATH[status as PartnerStatus];
  if (activate) {
    actions.push({
      kind: "activate",
      label: status === "dibekukan" ? "Aktifkan lagi" : "Aktifkan mitra",
      path: activate,
      ownerOnly: true,
      effect:
        status === "dibekukan"
          ? "Produk yang disetujui bisa dijual lagi di POS, waiter, menu digital & website. Mitra mengatur Buka/Jeda/Tutup dari HP."
          : "Produk yang disetujui mulai dijual di POS, waiter, menu digital & website. Mitra login di Portal Mitra lalu menekan BUKA.",
    });
  }
  if (status === "aktif") {
    actions.push({
      kind: "freeze",
      label: "Bekukan sementara",
      path: ["dibekukan"],
      ownerOnly: false,
      effect: "Produk langsung berhenti dijual & hilang dari website. Mitra tetap bisa login untuk menyelesaikan pesanan berjalan dan melihat setoran.",
    });
  }
  if (status === "aktif" || status === "dibekukan" || status === "draft" || status === "verifikasi" || status === "disetujui") {
    actions.push({
      kind: "deactivate",
      label: "Nonaktifkan (akhiri kerja sama)",
      path: ["nonaktif"],
      ownerOnly: true,
      effect: "Berhenti dijual dan login Portal Mitra ditolak. Riwayat transaksi, setoran & laporan tetap tersimpan. Untuk kembali harus lewat Draft lagi.",
    });
  }
  if (status === "nonaktif") {
    actions.push({
      kind: "reopen",
      label: "Buka ulang (Draft)",
      path: ["draft"],
      ownerOnly: false,
      effect: "Mitra kembali ke Draft. Lengkapi syarat lalu aktifkan lagi.",
    });
  }
  return actions.filter((a) => owner || !a.ownerOnly).filter((a) => a.path.every((to, i) => canChangePartnerStatus(i === 0 ? status : a.path[i - 1], to)));
}

export const PARTNER_STATUS_REASONS: Record<PartnerStatusActionKind, string[]> = {
  activate: ["Kontrak & harga sudah disepakati", "Masalah sudah selesai", "Mitra kembali beroperasi"],
  freeze: ["Masalah kualitas produk", "Keluhan pelanggan", "Setoran / administrasi bermasalah", "Mitra libur sementara"],
  deactivate: ["Kerja sama selesai", "Mitra mengundurkan diri", "Pelanggaran kesepakatan"],
  reopen: ["Kerja sama dibuka kembali"],
};
