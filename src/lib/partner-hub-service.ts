// =============================================================================
// SMART PARTNER HUB — lapisan server (Owner 10 Nov 2026, docs/partner-hub/).
// Aturan murni: partner-hub-rules.ts · integrasi order: partner-hub-orders.ts.
// Semua angka keuangan dihitung ulang di server dari snapshot partner_order_lines,
// tiket (status pemenuhan), penyesuaian yang disetujui, dan pembayaran terverifikasi.
// =============================================================================

import { createHash, randomUUID } from "node:crypto";

import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";

import { getDb } from "@/db";
import {
  cashLedgerEntries,
  cashSessions,
  expenses,
  kitchenTickets,
  menuItems,
  menuVariants,
  orders,
  partnerAccounts,
  partnerAdjustments,
  partnerApplications,
  partnerBankAccounts,
  partnerEvents,
  partnerOrderLines,
  partnerPayouts,
  partnerPriceHistory,
  partnerPriceProposals,
  partnerProductLinks,
  partnerReports,
  partnerSettlementLines,
  partnerSettlements,
  payments,
  partners,
} from "@/db/schema";
import { postAccountCash, type CashAccount } from "@/lib/cash-ledger";
import type { GarageSession } from "@/lib/server-auth";
import { hashPassword } from "@/lib/member-auth";
import { isWeakPartnerPin, type PartnerSession } from "@/lib/partner-auth";
import {
  canChangePartnerStatus,
  effectiveOperationalStatus,
  isPayableLineStatus,
  lineStatusForTicket,
  maskAccountNumber,
  OPERATIONAL_STATUSES,
  partnerActivationBlockers,
  partnerBestSellers,
  partnerLineFinance,
  partnerCardLabel,
  partnerServiceNote,
  partnerServiceHoursActive,
  partnerServiceHoursText,
  partnerServiceClosedSince,
  isWithinPartnerServiceHours,
  clockLabel,
  jakartaDayMinute,
  parseClock,
  partnerMarketingBlockers,
  partnerStatusActions,
  partnerStatusNeedsOwner,
  type PartnerStatusActionKind,
  PARTNER_WEBSITE_TAG,
  partnerSettlementTotals,
  partnerTicketNextStatus,
  payoutBlockReason,
  dailyPeriodError,
  SETTLEMENT_STATUS_LABEL,
  settlementDueAt,
  SETTLEMENT_REMINDER,
  settlementMissingCutoff,
  settlementReminderStage,
  settlementStatusAfterPayment,
  wibDayKey,
  wibDayStart,
  type PartnerTicketAction,
} from "@/lib/partner-hub-rules";
import { partnerDebtAging, type PartnerDebtInput } from "@/lib/partner-debt-aging";
import {
  defaultApprovedSellPrice,
  partnerHealthAlerts,
  partnerPerformance,
  priceProposalBlockReason,
  priceProposalImpact,
  PRICE_PROPOSAL_STATUS_LABEL,
} from "@/lib/partner-hub-insights";
import { normalizePhone } from "@/lib/member-types";
import {
  canPartnerEditSubmission,
  MAX_OPEN_PARTNER_SUBMISSIONS,
  nextPartnerSubmissionCode,
  normalizedVariantLabel,
  partnerSubmissionProblems,
  submissionVariantIds,
  summarizeSubmissionQueue,
  type SubmissionInput,
} from "@/lib/partner-product-submission";
import { isPartnerPickupOrder, partnerShiftCoverage, partnerShiftPayoutNote, partnerShiftSales, type PartnerShiftLine } from "@/lib/partner-cashier-rules";
import { PAYMENT_STATUS_LABEL, paymentStatusOf } from "@/lib/payment-status";

export class PartnerHubError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Nomor WA/HP mitra: dinormalisasi ke 08…, wajib angka 9–15 digit (bukan nama pengguna). */
function partnerPhoneOrThrow(raw: string) {
  const phone = normalizePhone(raw);
  if (!/^0\d{8,14}$/.test(phone)) {
    throw new PartnerHubError("INVALID_PHONE", "Nomor HP/WhatsApp tidak valid. Isi dengan angka, mis. 0812xxxxxxx (bukan nama pengguna).");
  }
  return phone;
}

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbLike = Db | Tx;

type Actor = { type: "staff" | "partner" | "system"; id: string | null; name: string };

const staffActor = (garage: GarageSession): Actor => ({ type: "staff", id: garage.user.id, name: `${garage.user.name} / ${garage.profile.role}` });
const partnerActor = (session: PartnerSession): Actor => ({ type: "partner", id: session.account.id, name: `${session.account.displayName} (${session.partner.name})` });

function isOwner(garage: GarageSession) {
  return garage.profile.role === "Owner";
}

function assertOwner(garage: GarageSession, what: string) {
  if (!isOwner(garage)) throw new PartnerHubError("OWNER_ONLY", `${what} hanya boleh dilakukan Owner.`, 403);
}

function assertOwnerOrManager(garage: GarageSession, what: string) {
  if (garage.profile.role !== "Owner" && garage.profile.role !== "Manajer") {
    throw new PartnerHubError("FORBIDDEN", `${what} hanya untuk Owner/Manajer.`, 403);
  }
}

async function logEvent(
  db: DbLike,
  input: { partnerId: string; kind: string; subjectId?: string | null; fromStatus?: string | null; toStatus?: string | null; reason?: string | null; actor: Actor; metadata?: Record<string, unknown> },
) {
  await db.insert(partnerEvents).values({
    partnerId: input.partnerId,
    kind: input.kind,
    subjectId: input.subjectId ?? null,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    reason: input.reason ?? null,
    actorType: input.actor.type,
    actorId: input.actor.id,
    actorName: input.actor.name,
    metadata: input.metadata ?? {},
  });
}

async function loadPartner(db: DbLike, partnerId: string, outletId?: string) {
  const [row] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  if (!row || (outletId && row.outletId !== outletId)) throw new PartnerHubError("PARTNER_NOT_FOUND", "Mitra tidak ditemukan.", 404);
  return row;
}

// ─── Master mitra (Owner/Manajer) ────────────────────────────────────────────

export type PartnerProfileInput = {
  code?: string;
  name?: string;
  picName?: string | null;
  phone?: string | null;
  address?: string | null;
  productKind?: string | null;
  handoverPoint?: string | null;
  lastOrderByDay?: Record<string, string | null>;
  payoutSchedule?: string | null;
  terms?: string | null;
};

export async function listPartners(garage: GarageSession) {
  const db = getDb();
  const rows = await db.select().from(partners).where(eq(partners.outletId, garage.profile.outlet.id)).orderBy(asc(partners.name));
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const [links, banks, accounts, activeTickets] = await Promise.all([
    db
      .select({ link: partnerProductLinks, item: menuItems })
      .from(partnerProductLinks)
      .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
      .where(inArray(partnerProductLinks.partnerId, ids)),
    db.select().from(partnerBankAccounts).where(and(inArray(partnerBankAccounts.partnerId, ids), ne(partnerBankAccounts.status, "superseded"))),
    db.select().from(partnerAccounts).where(inArray(partnerAccounts.partnerId, ids)),
    db
      .select({ partnerId: kitchenTickets.partnerId, count: sql<number>`count(*)::int` })
      .from(kitchenTickets)
      .where(and(inArray(kitchenTickets.partnerId, ids), inArray(kitchenTickets.status, ["queue", "cooking", "ready"])))
      .groupBy(kitchenTickets.partnerId),
  ]);
  return rows.map((partner) => {
    const own = links.filter((row) => row.link.partnerId === partner.id);
    // Kesiapan aktivasi (aturan sama dengan server) → indikator "Siap aktif x/5" di daftar.
    const missing = partnerActivationBlockers({
      status: "disetujui",
      hasVerifiedBank: banks.some((b) => b.partnerId === partner.id && b.status === "verified"),
      hasActiveAccount: accounts.some((a) => a.partnerId === partner.id && a.status === "active" && /^0\d{8,14}$/.test(a.phone)),
      phone: partner.phone,
      activeProductCount: own.filter((row) => row.link.active).length,
      termsAccepted: Boolean(partner.terms?.trim()),
    });
    return {
      ...partner,
      readiness: { total: 5, done: 5 - missing.length, missing },
      activeOrders: Number(activeTickets.find((t) => t.partnerId === partner.id)?.count ?? 0),
      productActiveCount: own.filter((row) => row.link.active).length,
      // Buka/Jeda kemarin tidak terbawa ke hari ini (lihat effectiveOperationalStatus).
      operationalStatus: effectiveOperationalStatus({ operationalStatus: partner.operationalStatus, operationalStatusAt: partner.operationalStatusAt }),
      productCount: own.length,
      // Produk yang diajukan mitra dan menunggu keputusan Owner.
      pendingSubmissions: own.filter((row) => !row.link.active && row.link.submissionStatus === "pending").length,
      availableCount: own.filter((row) => row.link.active && row.item.stock !== "sold_out").length,
      soldOutCount: own.filter((row) => row.link.active && row.item.stock === "sold_out").length,
      bank: banks
        .filter((bank) => bank.partnerId === partner.id)
        .map((bank) => ({
          id: bank.id,
          bankName: bank.bankName,
          accountName: bank.accountName,
          accountMasked: maskAccountNumber(bank.accountNumber),
          status: bank.status,
          // Nomor lengkap hanya untuk Owner (verifikasi sebelum transfer).
          accountNumber: isOwner(garage) ? bank.accountNumber : undefined,
        })),
      accounts: accounts
        .filter((account) => account.partnerId === partner.id)
        .map((account) => ({ id: account.id, phone: account.phone, displayName: account.displayName, status: account.status, lastLoginAt: account.lastLoginAt })),
    };
  });
}

export async function createPartner(input: PartnerProfileInput & { code: string; name: string }, garage: GarageSession, outer?: DbLike) {
  assertOwnerOrManager(garage, "Mendaftarkan mitra");
  // `outer` = transaksi pemanggil (mis. konversi pendaftar): semua atau tidak sama sekali (transaksi di bawah jadi savepoint).
  const db = outer ?? getDb();
  const code = input.code.trim().toUpperCase();
  const [exists] = await db.select({ id: partners.id }).from(partners).where(eq(partners.code, code)).limit(1);
  if (exists) throw new PartnerHubError("PARTNER_CODE_TAKEN", `Kode mitra ${code} sudah dipakai.`, 409);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(partners)
      .values({
        outletId: garage.profile.outlet.id,
        code,
        name: input.name.trim(),
        picName: input.picName ?? null,
        phone: input.phone ? partnerPhoneOrThrow(input.phone) : null,
        address: input.address ?? null,
        productKind: input.productKind ?? null,
        handoverPoint: input.handoverPoint ?? null,
        lastOrderByDay: input.lastOrderByDay ?? {},
        payoutSchedule: input.payoutSchedule ?? null,
        terms: input.terms ?? null,
        createdBy: garage.user.id,
      })
      .returning();
    await logEvent(tx, { partnerId: row.id, kind: "partner_created", toStatus: "draft", actor: staffActor(garage) });
    return row;
  });
}

export async function updatePartnerProfile(partnerId: string, input: PartnerProfileInput, garage: GarageSession) {
  assertOwnerOrManager(garage, "Mengubah data mitra");
  const db = getDb();
  const before = await loadPartner(db, partnerId, garage.profile.outlet.id);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(partners)
      .set({
        name: input.name?.trim() || before.name,
        picName: input.picName === undefined ? before.picName : input.picName,
        phone: input.phone === undefined ? before.phone : input.phone ? partnerPhoneOrThrow(input.phone) : null,
        address: input.address === undefined ? before.address : input.address,
        productKind: input.productKind === undefined ? before.productKind : input.productKind,
        handoverPoint: input.handoverPoint === undefined ? before.handoverPoint : input.handoverPoint,
        lastOrderByDay: input.lastOrderByDay ?? before.lastOrderByDay,
        payoutSchedule: input.payoutSchedule === undefined ? before.payoutSchedule : input.payoutSchedule,
        terms: input.terms === undefined ? before.terms : input.terms,
        updatedAt: new Date(),
      })
      .where(eq(partners.id, partnerId))
      .returning();
    await logEvent(tx, { partnerId, kind: "partner_profile_updated", actor: staffActor(garage), metadata: { before: { ...before, lastOrderByDay: before.lastOrderByDay }, after: input } });
    return row;
  });
}

/** Ubah status siklus hidup mitra (PRD 04). Disetujui/Aktif = Owner; aktivasi wajib lolos syarat. */
/** Syarat aktivasi satu mitra (dipakai server sebelum aktif & ringkasan kesiapan di daftar). */
async function partnerActivationCheck(db: DbLike, partner: typeof partners.$inferSelect, statusForCheck = "disetujui") {
  const [bank] = await db
    .select({ id: partnerBankAccounts.id })
    .from(partnerBankAccounts)
    .where(and(eq(partnerBankAccounts.partnerId, partner.id), eq(partnerBankAccounts.status, "verified")))
    .limit(1);
  const accounts = await db
    .select({ phone: partnerAccounts.phone })
    .from(partnerAccounts)
    .where(and(eq(partnerAccounts.partnerId, partner.id), eq(partnerAccounts.status, "active")));
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(partnerProductLinks)
    .where(and(eq(partnerProductLinks.partnerId, partner.id), eq(partnerProductLinks.active, true)));
  return partnerActivationBlockers({
    status: statusForCheck,
    hasVerifiedBank: Boolean(bank),
    hasActiveAccount: accounts.some((a) => /^0\d{8,14}$/.test(a.phone)),
    phone: partner.phone,
    activeProductCount: Number(count),
    termsAccepted: Boolean(partner.terms?.trim()),
  });
}

export async function changePartnerStatus(partnerId: string, to: string, reason: string, garage: GarageSession) {
  const db = getDb();
  const partner = await loadPartner(db, partnerId, garage.profile.outlet.id);
  if (!canChangePartnerStatus(partner.status, to)) {
    throw new PartnerHubError("INVALID_STATUS", `Status mitra tidak bisa diubah dari ${partner.status} ke ${to}.`, 409);
  }
  // Aktif / disetujui / nonaktif = keputusan kerja sama → Owner. Bekukan/draft/verifikasi boleh Manajer (darurat).
  if (partnerStatusNeedsOwner(to)) assertOwner(garage, "Mengaktifkan / menyetujui / menonaktifkan mitra");
  else assertOwnerOrManager(garage, "Mengubah status mitra");
  if (to === "aktif") {
    const blockers = await partnerActivationCheck(db, partner, partner.status);
    if (blockers.length) throw new PartnerHubError("ACTIVATION_BLOCKED", blockers.join(" "), 409);
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(partners)
      .set({
        status: to,
        // Mitra dibekukan/nonaktif → tutup layanan (order baru terblokir; tiket lama tetap bisa dituntaskan).
        operationalStatus: to === "aktif" ? partner.operationalStatus : "tutup",
        approvedBy: to === "disetujui" ? garage.user.id : partner.approvedBy,
        approvedAt: to === "disetujui" ? new Date() : partner.approvedAt,
        updatedAt: new Date(),
      })
      .where(eq(partners.id, partnerId))
      .returning();
    await logEvent(tx, { partnerId, kind: "partner_status", fromStatus: partner.status, toStatus: to, reason, actor: staffActor(garage) });
    return row;
  });
}

const STATUS_PUSH: Partial<Record<string, string>> = {
  aktif: "Kerja sama Anda AKTIF. Tekan BUKA di Portal Mitra saat siap menerima pesanan.",
  dibekukan: "Penjualan produk Anda DIBEKUKAN sementara oleh Garage.",
  nonaktif: "Kerja sama dengan Garage Coffee DIAKHIRI.",
};

/**
 * Aksi status dari daftar mitra (Bekukan / Aktifkan / Nonaktifkan / Buka ulang). Jalur transisi dihitung server
 * dari status sekarang (partnerStatusActions); aktivasi dicek syaratnya DULU agar tidak berhenti di tengah jalan.
 */
export async function applyPartnerStatusAction(partnerId: string, kind: PartnerStatusActionKind, reason: string, garage: GarageSession) {
  if (reason.trim().length < 3) throw new PartnerHubError("REASON_REQUIRED", "Alasan wajib diisi.");
  const db = getDb();
  const partner = await loadPartner(db, partnerId, garage.profile.outlet.id);
  const action = partnerStatusActions(partner.status, garage.profile.role).find((a) => a.kind === kind);
  if (!action) {
    const exists = partnerStatusActions(partner.status, "Owner").some((a) => a.kind === kind);
    throw exists
      ? new PartnerHubError("FORBIDDEN", "Aksi ini hanya boleh dilakukan Owner.", 403)
      : new PartnerHubError("INVALID_STATUS", `Aksi ini tidak berlaku untuk mitra berstatus ${partner.status}.`, 409);
  }
  if (action.path.includes("aktif")) {
    const blockers = await partnerActivationCheck(db, partner);
    if (blockers.length) throw new PartnerHubError("ACTIVATION_BLOCKED", `Belum bisa diaktifkan: ${blockers.join(" ")}`, 409);
  }
  let row = partner;
  for (const to of action.path) row = await changePartnerStatus(partnerId, to, reason.trim(), garage);
  const text = STATUS_PUSH[row.status];
  if (text) {
    await pushToPartner(partnerId, { title: "Status kerja sama Garage", body: `${text} Alasan: ${reason.trim()}`.slice(0, 220), tag: `partner-status:${partnerId}:${row.status}` });
  }
  return { id: partnerId, status: row.status };
}

// ─── Rekening (perubahan = baris baru + verifikasi Owner) ────────────────────

export async function addPartnerBankAccount(partnerId: string, input: { bankName: string; accountName: string; accountNumber: string }, garage: GarageSession) {
  assertOwnerOrManager(garage, "Mencatat rekening mitra");
  const db = getDb();
  await loadPartner(db, partnerId, garage.profile.outlet.id);
  const digits = input.accountNumber.replace(/\D/g, "");
  if (digits.length < 6) throw new PartnerHubError("INVALID_ACCOUNT", "Nomor rekening tidak valid.");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(partnerBankAccounts)
      .values({ partnerId, bankName: input.bankName.trim(), accountName: input.accountName.trim(), accountNumber: digits, accountLast4: digits.slice(-4), createdBy: garage.user.id })
      .returning();
    await logEvent(tx, { partnerId, kind: "bank_added", subjectId: row.id, toStatus: "pending", actor: staffActor(garage), metadata: { bank: row.bankName, last4: row.accountLast4 } });
    return { id: row.id, status: row.status, accountMasked: maskAccountNumber(digits) };
  });
}

export async function verifyPartnerBankAccount(bankAccountId: string, garage: GarageSession) {
  assertOwner(garage, "Verifikasi rekening mitra");
  const db = getDb();
  const [bank] = await db.select().from(partnerBankAccounts).where(eq(partnerBankAccounts.id, bankAccountId)).limit(1);
  if (!bank) throw new PartnerHubError("BANK_NOT_FOUND", "Rekening tidak ditemukan.", 404);
  await loadPartner(db, bank.partnerId, garage.profile.outlet.id);
  if (bank.status !== "pending") throw new PartnerHubError("BANK_NOT_PENDING", "Rekening ini sudah diproses.", 409);
  return db.transaction(async (tx) => {
    await tx
      .update(partnerBankAccounts)
      .set({ status: "superseded" })
      .where(and(eq(partnerBankAccounts.partnerId, bank.partnerId), eq(partnerBankAccounts.status, "verified")));
    await tx.update(partnerBankAccounts).set({ status: "verified", verifiedBy: garage.user.id, verifiedAt: new Date() }).where(eq(partnerBankAccounts.id, bank.id));
    await logEvent(tx, { partnerId: bank.partnerId, kind: "bank_verified", subjectId: bank.id, fromStatus: "pending", toStatus: "verified", actor: staffActor(garage), metadata: { last4: bank.accountLast4 } });
    return { id: bank.id, status: "verified" };
  });
}

// ─── Akun login mitra ────────────────────────────────────────────────────────

export async function createPartnerAccount(partnerId: string, input: { phone: string; displayName: string; pin: string }, garage: GarageSession) {
  assertOwnerOrManager(garage, "Membuat akun mitra");
  if (!/^\d{6}$/.test(input.pin)) throw new PartnerHubError("INVALID_PIN", "PIN mitra harus 6 angka.");
  if (isWeakPartnerPin(input.pin)) throw new PartnerHubError("WEAK_PIN", "PIN terlalu mudah ditebak. Pilih kombinasi lain.");
  const db = getDb();
  await loadPartner(db, partnerId, garage.profile.outlet.id);
  const phone = partnerPhoneOrThrow(input.phone);
  const [exists] = await db.select({ id: partnerAccounts.id }).from(partnerAccounts).where(eq(partnerAccounts.phone, phone)).limit(1);
  if (exists) throw new PartnerHubError("PHONE_TAKEN", "Nomor ini sudah dipakai akun mitra lain.", 409);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(partnerAccounts)
      .values({ partnerId, phone, displayName: input.displayName.trim(), pinHash: await hashPassword(input.pin), mustChangePin: true, createdBy: garage.user.id })
      .returning({ id: partnerAccounts.id, phone: partnerAccounts.phone, displayName: partnerAccounts.displayName });
    await logEvent(tx, { partnerId, kind: "account_created", subjectId: row.id, actor: staffActor(garage) });
    return row;
  });
}

export async function updatePartnerAccount(accountId: string, input: { pin?: string; status?: "active" | "disabled" }, garage: GarageSession) {
  assertOwnerOrManager(garage, "Mengubah akun mitra");
  const db = getDb();
  const [account] = await db.select().from(partnerAccounts).where(eq(partnerAccounts.id, accountId)).limit(1);
  if (!account) throw new PartnerHubError("ACCOUNT_NOT_FOUND", "Akun mitra tidak ditemukan.", 404);
  await loadPartner(db, account.partnerId, garage.profile.outlet.id);
  if (input.pin !== undefined && !/^\d{6}$/.test(input.pin)) throw new PartnerHubError("INVALID_PIN", "PIN mitra harus 6 angka.");
  if (input.pin !== undefined && isWeakPartnerPin(input.pin)) throw new PartnerHubError("WEAK_PIN", "PIN terlalu mudah ditebak. Pilih kombinasi lain.");
  return db.transaction(async (tx) => {
    await tx
      .update(partnerAccounts)
      .set({
        pinHash: input.pin ? await hashPassword(input.pin) : account.pinHash,
        status: input.status ?? account.status,
        // PIN di-reset staf → mitra wajib menggantinya sendiri saat masuk.
        mustChangePin: input.pin ? true : account.mustChangePin,
        // Ganti PIN / nonaktif → semua sesi lama berhenti berlaku.
        sessionVersion: account.sessionVersion + 1,
        updatedAt: new Date(),
      })
      .where(eq(partnerAccounts.id, accountId));
    await logEvent(tx, { partnerId: account.partnerId, kind: input.pin ? "account_pin_reset" : "account_status", subjectId: accountId, toStatus: input.status ?? null, actor: staffActor(garage) });
    return { id: accountId, status: input.status ?? account.status };
  });
}

// ─── Produk mitra & harga (Owner) ────────────────────────────────────────────

export type PartnerProductInput = {
  code: string;
  name: string;
  category: string;
  imageUrl?: string | null;
  description?: string | null;
  variants: Array<{ variantId: string; label: string; unitCost: number; sellPrice: number }>;
};

function assertPrices(variants: PartnerProductInput["variants"]) {
  if (!variants.length) throw new PartnerHubError("NO_VARIANT", "Minimal satu harga/varian.");
  for (const v of variants) {
    if (!Number.isInteger(v.unitCost) || v.unitCost < 0 || !Number.isInteger(v.sellPrice) || v.sellPrice <= 0) {
      throw new PartnerHubError("INVALID_PRICE", `Harga ${v.label} harus rupiah bulat (HPP ≥ 0, harga jual > 0).`);
    }
    if (v.sellPrice < v.unitCost) throw new PartnerHubError("PRICE_BELOW_COST", `Harga jual ${v.label} di bawah HPP mitra.`);
  }
}

/**
 * Daftarkan produk mitra sebagai menu POS (product_type "partner", station "none" → tidak masuk tiket
 * Bar/Dapur). Link dibuat NONAKTIF sampai disetujui Owner (approvePartnerProduct).
 */
export async function createPartnerProduct(partnerId: string, input: PartnerProductInput, garage: GarageSession, outer?: DbLike) {
  assertOwnerOrManager(garage, "Mendaftarkan produk mitra");
  assertPrices(input.variants);
  const db = outer ?? getDb();
  const partner = await loadPartner(db, partnerId, garage.profile.outlet.id);
  const code = input.code.trim().toUpperCase();
  const menuId = `ptn-${code.toLowerCase()}`;
  const [takenCode] = await db.select({ id: partnerProductLinks.id }).from(partnerProductLinks).where(eq(partnerProductLinks.code, code)).limit(1);
  if (takenCode) throw new PartnerHubError("PRODUCT_CODE_TAKEN", `Kode produk ${code} sudah dipakai.`, 409);
  const [takenMenu] = await db.select({ id: menuItems.id }).from(menuItems).where(or(eq(menuItems.id, menuId), eq(menuItems.sku, code))).limit(1);
  if (takenMenu) throw new PartnerHubError("PRODUCT_CODE_TAKEN", `SKU ${code} sudah dipakai produk lain.`, 409);
  return db.transaction(async (tx) => {
    await tx.insert(menuItems).values({
      id: menuId,
      sku: code,
      name: input.name.trim(),
      category: input.category.trim(),
      section: input.category.trim(),
      productType: "partner",
      brand: partner.name,
      station: "none",
      prep: "0m",
      stock: "ready",
      imageUrl: input.imageUrl ?? null,
      description: input.description ?? null,
      batchEligible: false,
      tags: ["Mitra"],
    });
    await tx.insert(menuVariants).values(
      input.variants.map((v, index) => ({ itemId: menuId, variantId: v.variantId, label: v.label, price: v.sellPrice, baseCost: v.unitCost, sortOrder: index })),
    );
    const [link] = await tx.insert(partnerProductLinks).values({ partnerId, menuItemId: menuId, code, active: false }).returning();
    await tx.insert(partnerPriceHistory).values(
      input.variants.map((v) => ({ linkId: link.id, variantId: v.variantId, unitCost: v.unitCost, sellPrice: v.sellPrice, reason: "Harga awal kesepakatan", createdBy: garage.user.id })),
    );
    await logEvent(tx, { partnerId, kind: "product_created", subjectId: link.id, actor: staffActor(garage), metadata: { code, variants: input.variants } });
    return { linkId: link.id, menuItemId: menuId, code };
  });
}

export async function setPartnerProductActive(linkId: string, active: boolean, garage: GarageSession) {
  assertOwner(garage, "Menyetujui produk mitra");
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  await loadPartner(db, link.partnerId, garage.profile.outlet.id);
  const { result, approvingSubmission } = await db.transaction(async (tx) => {
    // Kunci baris lalu cek ulang status: setuju vs mitra menarik/memperbaiki pengajuan diproses bergantian
    // (tanpa ini, produk yang baru saja ditarik mitra bisa ikut aktif).
    const [current] = await tx.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).for("update");
    if (active && current.submissionStatus === "withdrawn") {
      throw new PartnerHubError("SUBMISSION_WITHDRAWN", "Pengajuan produk ini sudah ditarik mitra, tidak bisa disetujui.", 409);
    }
    // Pengajuan mitra yang disetujui ditandai "approved" (sekali jalan; produk staf tetap NULL).
    const approvingSubmission = active && canPartnerEditSubmission(current.submissionStatus);
    await tx
      .update(partnerProductLinks)
      .set({
        active,
        approvedBy: active ? garage.user.id : current.approvedBy,
        approvedAt: active ? new Date() : current.approvedAt,
        ...(approvingSubmission ? { submissionStatus: "approved", reviewedAt: new Date(), reviewNote: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(partnerProductLinks.id, linkId));
    await tx.update(menuItems).set({ status: active ? "active" : "archived", updatedAt: new Date() }).where(eq(menuItems.id, link.menuItemId));
    await logEvent(tx, { partnerId: link.partnerId, kind: active ? "product_approved" : "product_deactivated", subjectId: linkId, actor: staffActor(garage) });
    return { result: { linkId, active }, approvingSubmission };
  });
  if (approvingSubmission) {
    const [item] = await db.select({ name: menuItems.name }).from(menuItems).where(eq(menuItems.id, link.menuItemId)).limit(1);
    await pushToPartner(link.partnerId, { title: "Produk disetujui", body: `${item?.name ?? link.code} sudah bisa dijual di Garage.`, tag: `partner-product-${linkId}` });
  }
  return result;
}

// ─── Produk mandiri mitra (pengajuan dari Portal Mitra) ──────────────────────

function submissionProblemsOrThrow(input: SubmissionInput) {
  const problems = partnerSubmissionProblems(input);
  if (problems.length) throw new PartnerHubError("INVALID_SUBMISSION", problems[0]);
  const labels = input.variants.map((v) => normalizedVariantLabel(v.label, input.variants.length));
  const ids = submissionVariantIds(labels);
  return input.variants.map((v, index) => ({ variantId: ids[index], label: labels[index], unitCost: v.unitCost, sellPrice: v.sellPrice }));
}

async function notifySubmission(session: PartnerSession, title: string, body: string, dedupKey: string) {
  try {
    const { notifyStaff } = await import("@/lib/staff-notifications");
    await notifyStaff({ outletId: session.partner.outletId, audience: "management", kind: "partner_product_submission", severity: "info", title, body, url: "/partners?tab=manage", dedupKey });
  } catch {
    /* notifikasi tidak boleh menggagalkan pengajuan */
  }
}

async function loadOwnSubmission(db: DbLike, session: PartnerSession, linkId: string) {
  const [link] = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkId)
    ? await db.select().from(partnerProductLinks).where(and(eq(partnerProductLinks.id, linkId), eq(partnerProductLinks.partnerId, session.partner.id))).limit(1)
    : [];
  // 404 juga untuk produk mitra lain: tidak membocorkan keberadaannya.
  if (!link || link.submissionStatus === "withdrawn") throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  return link;
}

/**
 * Mitra mengajukan produk sendiri. Produk dibuat NONAKTIF (menu diarsipkan → tidak tampil & tidak bisa dipesan)
 * sampai Owner menyetujui lewat alur persetujuan produk yang sudah ada. Harga setor & usulan harga jual dicatat
 * di riwayat harga; Owner tetap bisa mengubah harga sebelum/sesudah menyetujui.
 */
export async function submitPartnerProductByPartner(session: PartnerSession, input: SubmissionInput) {
  if (session.partner.status === "nonaktif") throw new PartnerHubError("PARTNER_INACTIVE", "Mitra nonaktif tidak bisa mengajukan produk.", 403);
  const variants = submissionProblemsOrThrow(input);
  const db = getDb();
  const created = await db.transaction(async (tx) => {
    // Kunci baris mitra: pengajuan bersamaan dari dua HP tidak melewati batas / bentrok kode.
    await tx.select({ id: partners.id }).from(partners).where(eq(partners.id, session.partner.id)).for("update");
    const [open] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(partnerProductLinks)
      .where(and(eq(partnerProductLinks.partnerId, session.partner.id), inArray(partnerProductLinks.submissionStatus, ["pending", "revision"])));
    if ((open?.n ?? 0) >= MAX_OPEN_PARTNER_SUBMISSIONS) {
      throw new PartnerHubError("TOO_MANY_SUBMISSIONS", `Masih ada ${MAX_OPEN_PARTNER_SUBMISSIONS} pengajuan yang menunggu. Tunggu Garage memeriksanya dulu.`, 409);
    }
    const prefix = session.partner.code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) || "MTR";
    const taken = await tx
      .select({ code: partnerProductLinks.code })
      .from(partnerProductLinks)
      .where(sql`upper(${partnerProductLinks.code}) like ${`${prefix}-M%`}`);
    const takenMenu = await tx.select({ sku: menuItems.sku }).from(menuItems).where(sql`upper(${menuItems.sku}) like ${`${prefix}-M%`}`);
    const code = nextPartnerSubmissionCode(prefix, [...taken.map((r) => r.code), ...takenMenu.map((r) => r.sku ?? "")]);
    const menuId = `ptn-${code.toLowerCase()}`;
    const name = input.name.trim();
    const category = input.category.trim();
    await tx.insert(menuItems).values({
      id: menuId,
      sku: code,
      name,
      category,
      section: category,
      productType: "partner",
      brand: session.partner.name,
      station: "none",
      prep: "0m",
      stock: "ready",
      // Belum disetujui: diarsipkan agar tidak muncul di kasir/menu digital (aktif lagi saat Owner menyetujui).
      status: "archived",
      description: input.description?.trim() || null,
      batchEligible: false,
      tags: ["Mitra"],
    });
    await tx.insert(menuVariants).values(variants.map((v, index) => ({ itemId: menuId, variantId: v.variantId, label: v.label, price: v.sellPrice, baseCost: v.unitCost, sortOrder: index })));
    const now = new Date();
    const [link] = await tx
      .insert(partnerProductLinks)
      .values({ partnerId: session.partner.id, menuItemId: menuId, code, active: false, submissionStatus: "pending", submissionNote: input.note?.trim() || null, submittedAt: now })
      .returning();
    await tx.insert(partnerPriceHistory).values(
      variants.map((v) => ({ linkId: link.id, variantId: v.variantId, unitCost: v.unitCost, sellPrice: v.sellPrice, reason: "Usulan awal dari mitra", createdBy: null })),
    );
    await logEvent(tx, { partnerId: session.partner.id, kind: "product_submitted", subjectId: link.id, toStatus: "pending", actor: partnerActor(session), metadata: { code, name, variants } });
    return { linkId: link.id, menuItemId: menuId, code, name };
  });
  await notifySubmission(session, `${session.partner.name} mengajukan produk baru`, `${created.name} (${created.code}) menunggu persetujuan Owner.`, `partner_product_submission:${created.linkId}`);
  return created;
}

/** Mitra memperbaiki pengajuan yang belum disetujui (menunggu / perlu perbaikan) → kembali "menunggu persetujuan". */
export async function updatePartnerProductSubmission(session: PartnerSession, linkId: string, input: SubmissionInput) {
  const variants = submissionProblemsOrThrow(input);
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    await loadOwnSubmission(tx, session, linkId);
    const [link] = await tx.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).for("update");
    if (!canPartnerEditSubmission(link.submissionStatus) || link.active) {
      throw new PartnerHubError("SUBMISSION_LOCKED", "Produk sudah disetujui. Perubahan harga lewat Pengajuan harga; perubahan lain hubungi Garage.", 409);
    }
    const name = input.name.trim();
    const category = input.category.trim();
    await tx
      .update(menuItems)
      .set({ name, category, section: category, description: input.description?.trim() || null, updatedAt: new Date() })
      .where(eq(menuItems.id, link.menuItemId));
    // Belum pernah dijual → varian boleh diganti utuh (tidak ada baris pesanan yang merujuk).
    await tx.delete(menuVariants).where(eq(menuVariants.itemId, link.menuItemId));
    await tx.insert(menuVariants).values(variants.map((v, index) => ({ itemId: link.menuItemId, variantId: v.variantId, label: v.label, price: v.sellPrice, baseCost: v.unitCost, sortOrder: index })));
    await tx.insert(partnerPriceHistory).values(
      variants.map((v) => ({ linkId: link.id, variantId: v.variantId, unitCost: v.unitCost, sellPrice: v.sellPrice, reason: "Revisi pengajuan mitra", createdBy: null })),
    );
    await tx
      .update(partnerProductLinks)
      .set({ submissionStatus: "pending", submissionNote: input.note?.trim() || null, submittedAt: new Date(), updatedAt: new Date() })
      .where(eq(partnerProductLinks.id, link.id));
    await logEvent(tx, { partnerId: session.partner.id, kind: "product_resubmitted", subjectId: link.id, fromStatus: link.submissionStatus, toStatus: "pending", actor: partnerActor(session), metadata: { name, variants } });
    return { linkId: link.id, code: link.code, name, wasRevision: link.submissionStatus === "revision" };
  });
  if (result.wasRevision) {
    await notifySubmission(session, `${session.partner.name} memperbaiki pengajuan produk`, `${result.name} (${result.code}) siap diperiksa lagi.`, `partner_product_resubmit:${result.linkId}:${Date.now()}`);
  }
  return { linkId: result.linkId, code: result.code, status: "pending" as const };
}

/** Mitra menarik pengajuan yang belum disetujui. Data tidak dihapus (jejak audit), hanya disembunyikan. */
export async function withdrawPartnerProductSubmission(session: PartnerSession, linkId: string) {
  const db = getDb();
  return db.transaction(async (tx) => {
    await loadOwnSubmission(tx, session, linkId);
    // Kunci baris (sama dengan persetujuan Owner) lalu cek ulang status.
    const [link] = await tx.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).for("update");
    if (!canPartnerEditSubmission(link.submissionStatus) || link.active) {
      throw new PartnerHubError("SUBMISSION_LOCKED", "Produk yang sudah disetujui tidak bisa ditarik. Tandai Habis bila tidak dijual.", 409);
    }
    await tx.update(partnerProductLinks).set({ submissionStatus: "withdrawn", updatedAt: new Date() }).where(eq(partnerProductLinks.id, link.id));
    await tx.update(menuItems).set({ status: "archived", updatedAt: new Date() }).where(eq(menuItems.id, link.menuItemId));
    await tx
      .update(partnerPriceProposals)
      .set({ status: "cancelled", decisionNote: "Pengajuan produk ditarik mitra", updatedAt: new Date() })
      .where(and(eq(partnerPriceProposals.linkId, link.id), eq(partnerPriceProposals.status, "pending")));
    await logEvent(tx, { partnerId: session.partner.id, kind: "product_withdrawn", subjectId: link.id, fromStatus: link.submissionStatus, toStatus: "withdrawn", actor: partnerActor(session) });
    return { linkId: link.id, status: "withdrawn" as const };
  });
}

/**
 * Antrean pengajuan produk mitra di outlet (Owner/Manajer, baca saja): yang menunggu Owner (tertua dulu) dan yang
 * dikembalikan ke mitra. Dipakai widget Dashboard & kartu "Pengajuan produk mitra" di Kelola Mitra.
 */
export async function listPartnerProductSubmissions(garage: GarageSession, options: { limit?: number } = {}) {
  assertOwnerOrManager(garage, "Melihat pengajuan produk mitra");
  const db = getDb();
  const rows = await db
    .select({
      linkId: partnerProductLinks.id,
      code: partnerProductLinks.code,
      status: partnerProductLinks.submissionStatus,
      submittedAt: partnerProductLinks.submittedAt,
      submissionNote: partnerProductLinks.submissionNote,
      reviewNote: partnerProductLinks.reviewNote,
      partnerId: partners.id,
      partnerName: partners.name,
      menuItemId: menuItems.id,
      name: menuItems.name,
      category: menuItems.category,
      imageUrl: menuItems.imageUrl,
    })
    .from(partnerProductLinks)
    .innerJoin(partners, eq(partnerProductLinks.partnerId, partners.id))
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .where(and(eq(partners.outletId, garage.profile.outlet.id), eq(partnerProductLinks.active, false), inArray(partnerProductLinks.submissionStatus, ["pending", "revision"])))
    .orderBy(asc(partnerProductLinks.submittedAt));
  const variants = rows.length ? await db.select().from(menuVariants).where(inArray(menuVariants.itemId, rows.map((r) => r.menuItemId))).orderBy(asc(menuVariants.sortOrder)) : [];
  const items = rows.map(({ menuItemId, ...row }) => {
    const own = variants.filter((v) => v.itemId === menuItemId);
    return {
      ...row,
      submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
      variantCount: own.length,
      // Harga terendah sebagai gambaran cepat (detail lengkap di Kelola Mitra).
      sellPrice: own.length ? Math.min(...own.map((v) => v.price)) : 0,
      unitCost: own.length ? Math.min(...own.map((v) => v.baseCost)) : 0,
    };
  });
  const pending = items.filter((item) => item.status === "pending");
  return {
    ...summarizeSubmissionQueue(items.map((item) => ({ status: item.status, submittedAt: item.submittedAt }))),
    items: [...pending, ...items.filter((item) => item.status === "revision")].slice(0, options.limit ?? 50),
  };
}

/** Owner/Manajer mengembalikan pengajuan mitra untuk diperbaiki (alasan wajib, tampil di Portal Mitra). */
export async function requestPartnerProductRevision(linkId: string, note: string, garage: GarageSession) {
  assertOwnerOrManager(garage, "Meminta perbaikan produk mitra");
  const reason = note.trim();
  if (reason.length < 5) throw new PartnerHubError("REASON_REQUIRED", "Tulis apa yang perlu diperbaiki (minimal 5 huruf).");
  const db = getDb();
  const [row] = await db
    .select({ link: partnerProductLinks, name: menuItems.name })
    .from(partnerProductLinks)
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .where(eq(partnerProductLinks.id, linkId))
    .limit(1);
  if (!row) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  await loadPartner(db, row.link.partnerId, garage.profile.outlet.id);
  if (row.link.active || !canPartnerEditSubmission(row.link.submissionStatus)) {
    throw new PartnerHubError("NOT_A_SUBMISSION", "Hanya pengajuan mitra yang belum disetujui yang bisa dikembalikan.", 409);
  }
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).for("update");
    if (current.active || !canPartnerEditSubmission(current.submissionStatus)) {
      throw new PartnerHubError("NOT_A_SUBMISSION", "Hanya pengajuan mitra yang belum disetujui yang bisa dikembalikan.", 409);
    }
    await tx.update(partnerProductLinks).set({ submissionStatus: "revision", reviewNote: reason, reviewedAt: new Date(), updatedAt: new Date() }).where(eq(partnerProductLinks.id, linkId));
    await logEvent(tx, { partnerId: row.link.partnerId, kind: "product_revision_requested", subjectId: linkId, fromStatus: row.link.submissionStatus, toStatus: "revision", reason, actor: staffActor(garage) });
  });
  await pushToPartner(row.link.partnerId, { title: "Produk perlu diperbaiki", body: `${row.name}: ${reason}`, tag: `partner-product-${linkId}` });
  return { linkId, status: "revision" as const };
}

/**
 * Pindahkan produk ke mitra lain (Owner) — mis. produk katalog impor tersambung ke data mitra yang salah.
 * Hanya pesanan BERIKUTNYA yang ikut mitra baru: tiket, baris pesanan, kewajiban & setoran lama tetap milik mitra asal
 * (snapshot partner_id). Pengajuan harga yang masih menunggu dibatalkan karena diajukan oleh mitra asal.
 */
export async function movePartnerProduct(linkId: string, input: { toPartnerId: string; reason: string }, garage: GarageSession) {
  assertOwner(garage, "Memindahkan produk ke mitra lain");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new PartnerHubError("REASON_REQUIRED", "Alasan pemindahan wajib diisi.");
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  const from = await loadPartner(db, link.partnerId, garage.profile.outlet.id);
  const to = await loadPartner(db, input.toPartnerId, garage.profile.outlet.id);
  if (from.id === to.id) throw new PartnerHubError("SAME_PARTNER", "Produk sudah milik mitra ini.");
  if (to.status === "nonaktif") throw new PartnerHubError("PARTNER_INACTIVE", "Mitra tujuan nonaktif. Buka ulang mitra itu dulu.", 409);
  const [item] = await db.select({ name: menuItems.name }).from(menuItems).where(eq(menuItems.id, link.menuItemId)).limit(1);
  const actor = staffActor(garage);
  return db.transaction(async (tx) => {
    const cancelledProposals = await moveLinksInTx(tx, [{ id: linkId, name: item?.name ?? null }], from, to, reason, actor);
    return { linkId, fromPartnerId: from.id, toPartnerId: to.id, cancelledProposals };
  });
}

/**
 * Pindahkan SEMUA (atau sebagian terpilih) produk satu mitra ke mitra lain sekaligus (Owner) — mis. 20 SKU katalog impor
 * yang ternyata milik mitra hasil pendaftaran. Aturan sama dengan pindah satu produk; semua atau tidak sama sekali (satu tx).
 */
export async function movePartnerProducts(
  fromPartnerId: string,
  input: { toPartnerId: string; reason: string; linkIds?: string[] },
  garage: GarageSession,
) {
  assertOwner(garage, "Memindahkan produk ke mitra lain");
  const reason = input.reason.trim();
  if (reason.length < 3) throw new PartnerHubError("REASON_REQUIRED", "Alasan pemindahan wajib diisi.");
  const db = getDb();
  const from = await loadPartner(db, fromPartnerId, garage.profile.outlet.id);
  const to = await loadPartner(db, input.toPartnerId, garage.profile.outlet.id);
  if (from.id === to.id) throw new PartnerHubError("SAME_PARTNER", "Mitra tujuan sama dengan mitra asal.");
  if (to.status === "nonaktif") throw new PartnerHubError("PARTNER_INACTIVE", "Mitra tujuan nonaktif. Buka ulang mitra itu dulu.", 409);
  const wanted = input.linkIds ? [...new Set(input.linkIds)] : null;
  if (wanted && wanted.length === 0) throw new PartnerHubError("NO_PRODUCTS", "Pilih minimal satu produk untuk dipindah.");
  const actor = staffActor(garage);
  return db.transaction(async (tx) => {
    // Kunci produk mitra asal supaya pindah satu-per-satu yang berjalan bersamaan tidak ikut tercampur.
    const owned = await tx
      .select({ id: partnerProductLinks.id, menuItemId: partnerProductLinks.menuItemId })
      .from(partnerProductLinks)
      .where(eq(partnerProductLinks.partnerId, from.id))
      .for("update");
    if (!owned.length) throw new PartnerHubError("NO_PRODUCTS", `${from.name} tidak punya produk untuk dipindah.`, 409);
    if (wanted) {
      const ownedIds = new Set(owned.map((row) => row.id));
      const foreign = wanted.filter((id) => !ownedIds.has(id));
      if (foreign.length) {
        throw new PartnerHubError("PRODUCT_NOT_FOUND", `${foreign.length} produk yang dipilih bukan milik ${from.name} (mungkin sudah dipindah). Muat ulang lalu coba lagi.`, 409);
      }
    }
    const chosen = wanted ? owned.filter((row) => wanted.includes(row.id)) : owned;
    const names = await tx
      .select({ id: menuItems.id, name: menuItems.name })
      .from(menuItems)
      .where(inArray(menuItems.id, chosen.map((row) => row.menuItemId)));
    const nameOf = new Map(names.map((row) => [row.id, row.name]));
    const links = chosen
      .map((row) => ({ id: row.id, name: nameOf.get(row.menuItemId) ?? null }))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "id"));
    const cancelledProposals = await moveLinksInTx(tx, links, from, to, reason, actor);
    return { fromPartnerId: from.id, toPartnerId: to.id, moved: links.length, cancelledProposals, products: links.map((l) => ({ linkId: l.id, name: l.name })) };
  });
}

/**
 * Inti pemindahan produk (dalam transaksi): ganti pemilik link, batalkan pengajuan harga yang menunggu (diajukan mitra
 * asal), dan catat event keluar/masuk per produk di kedua mitra. Baris pesanan, tiket & setoran lama tidak disentuh.
 */
async function moveLinksInTx(
  tx: Tx,
  links: Array<{ id: string; name: string | null }>,
  from: { id: string; name: string },
  to: { id: string; name: string },
  reason: string,
  actor: Actor,
) {
  const ids = links.map((link) => link.id);
  await tx.update(partnerProductLinks).set({ partnerId: to.id, updatedAt: new Date() }).where(inArray(partnerProductLinks.id, ids));
  const cancelled = await tx
    .update(partnerPriceProposals)
    .set({ status: "cancelled", decisionNote: `Produk dipindah ke ${to.name}`, updatedAt: new Date() })
    .where(and(inArray(partnerPriceProposals.linkId, ids), eq(partnerPriceProposals.status, "pending")))
    .returning({ id: partnerPriceProposals.id, linkId: partnerPriceProposals.linkId });
  for (const link of links) {
    const metadata = {
      linkId: link.id,
      product: link.name,
      from: { id: from.id, name: from.name },
      to: { id: to.id, name: to.name },
      cancelledProposals: cancelled.filter((row) => row.linkId === link.id).length,
      ...(links.length > 1 ? { bulkCount: links.length } : {}),
    };
    await logEvent(tx, { partnerId: from.id, kind: "product_moved_out", subjectId: link.id, reason, actor, metadata });
    await logEvent(tx, { partnerId: to.id, kind: "product_moved_in", subjectId: link.id, reason, actor, metadata });
  }
  return cancelled.length;
}

/** Tambah varian (mis. Large) ke produk mitra — Owner, harga awal tercatat di riwayat harga. */
export async function addPartnerVariant(
  linkId: string,
  input: { label: string; unitCost: number; sellPrice: number; reason: string },
  garage: GarageSession,
) {
  assertOwner(garage, "Menambah varian produk mitra");
  const label = input.label.trim();
  if (label.length < 1) throw new PartnerHubError("LABEL_REQUIRED", "Nama varian wajib diisi.");
  assertPrices([{ variantId: "new", label, unitCost: input.unitCost, sellPrice: input.sellPrice }]);
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  await loadPartner(db, link.partnerId, garage.profile.outlet.id);
  const existing = await db.select().from(menuVariants).where(eq(menuVariants.itemId, link.menuItemId));
  if (existing.some((v) => v.label.toLowerCase() === label.toLowerCase())) throw new PartnerHubError("VARIANT_EXISTS", `Varian "${label}" sudah ada.`, 409);
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "varian";
  let variantId = base;
  for (let i = 2; existing.some((v) => v.variantId === variantId); i += 1) variantId = `${base}-${i}`;
  return db.transaction(async (tx) => {
    await tx.insert(menuVariants).values({ itemId: link.menuItemId, variantId, label, price: input.sellPrice, baseCost: input.unitCost, sortOrder: existing.length });
    await tx.insert(partnerPriceHistory).values({ linkId, variantId, unitCost: input.unitCost, sellPrice: input.sellPrice, reason: input.reason.trim() || "Varian baru", createdBy: garage.user.id });
    await logEvent(tx, { partnerId: link.partnerId, kind: "variant_added", subjectId: linkId, actor: staffActor(garage), metadata: { variantId, label, unitCost: input.unitCost, sellPrice: input.sellPrice } });
    return { linkId, variantId };
  });
}

/** Hapus varian dari produk mitra (minimal tersisa satu). Transaksi lama aman: memakai snapshot baris pesanan. */
export async function removePartnerVariant(linkId: string, variantId: string, reason: string, garage: GarageSession) {
  assertOwner(garage, "Menghapus varian produk mitra");
  if (!reason.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan wajib diisi.");
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  await loadPartner(db, link.partnerId, garage.profile.outlet.id);
  const existing = await db.select().from(menuVariants).where(eq(menuVariants.itemId, link.menuItemId));
  if (!existing.some((v) => v.variantId === variantId)) throw new PartnerHubError("VARIANT_NOT_FOUND", "Varian tidak ditemukan.", 404);
  if (existing.length <= 1) throw new PartnerHubError("LAST_VARIANT", "Produk harus punya minimal satu varian.", 409);
  return db.transaction(async (tx) => {
    await tx.delete(menuVariants).where(and(eq(menuVariants.itemId, link.menuItemId), eq(menuVariants.variantId, variantId)));
    await logEvent(tx, { partnerId: link.partnerId, kind: "variant_removed", subjectId: linkId, reason, actor: staffActor(garage), metadata: { variantId } });
    return { linkId, variantId };
  });
}

/** Riwayat harga per produk mitra (Owner/Manajer). */
export async function listPartnerPriceHistory(partnerId: string, garage: GarageSession) {
  assertOwnerOrManager(garage, "Melihat riwayat harga mitra");
  const db = getDb();
  await loadPartner(db, partnerId, garage.profile.outlet.id);
  return db
    .select({
      id: partnerPriceHistory.id,
      code: partnerProductLinks.code,
      productName: menuItems.name,
      variantId: partnerPriceHistory.variantId,
      unitCost: partnerPriceHistory.unitCost,
      sellPrice: partnerPriceHistory.sellPrice,
      reason: partnerPriceHistory.reason,
      createdAt: partnerPriceHistory.createdAt,
    })
    .from(partnerPriceHistory)
    .innerJoin(partnerProductLinks, eq(partnerPriceHistory.linkId, partnerProductLinks.id))
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .where(eq(partnerProductLinks.partnerId, partnerId))
    .orderBy(desc(partnerPriceHistory.createdAt))
    .limit(200);
}

/** Log kejadian mitra (append-only) untuk Owner/Manajer. */
export async function listPartnerEvents(partnerId: string, garage: GarageSession) {
  assertOwnerOrManager(garage, "Melihat log mitra");
  const db = getDb();
  await loadPartner(db, partnerId, garage.profile.outlet.id);
  return db
    .select({ id: partnerEvents.id, kind: partnerEvents.kind, subjectId: partnerEvents.subjectId, fromStatus: partnerEvents.fromStatus, toStatus: partnerEvents.toStatus, reason: partnerEvents.reason, actorType: partnerEvents.actorType, actorName: partnerEvents.actorName, createdAt: partnerEvents.createdAt })
    .from(partnerEvents)
    .where(eq(partnerEvents.partnerId, partnerId))
    .orderBy(desc(partnerEvents.createdAt))
    .limit(200);
}

/** Harga baru berlaku sejak sekarang; transaksi lama tetap memakai snapshot (PRD 05.3). */
export async function setPartnerProductPrice(
  linkId: string,
  input: { variantId: string; unitCost: number; sellPrice: number; reason: string },
  garage: GarageSession,
) {
  assertOwner(garage, "Mengubah HPP/harga mitra");
  assertPrices([{ ...input, label: input.variantId }]);
  if (!input.reason.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan perubahan harga wajib diisi.");
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  await loadPartner(db, link.partnerId, garage.profile.outlet.id);
  return db.transaction((tx) => applyPartnerPrice(tx, link, input, garage));
}

/** Satu-satunya jalur menulis harga mitra: varian menu + histori harga + event (dalam transaksi pemanggil). */
async function applyPartnerPrice(
  tx: Tx,
  link: { id: string; partnerId: string; menuItemId: string },
  input: { variantId: string; unitCost: number; sellPrice: number; reason: string; metadata?: Record<string, unknown> },
  garage: GarageSession,
) {
  const [variant] = await tx
    .update(menuVariants)
    .set({ price: input.sellPrice, baseCost: input.unitCost, updatedAt: new Date() })
    .where(and(eq(menuVariants.itemId, link.menuItemId), eq(menuVariants.variantId, input.variantId)))
    .returning({ id: menuVariants.id });
  if (!variant) throw new PartnerHubError("VARIANT_NOT_FOUND", "Varian tidak ditemukan.", 404);
  const [row] = await tx
    .insert(partnerPriceHistory)
    .values({ linkId: link.id, variantId: input.variantId, unitCost: input.unitCost, sellPrice: input.sellPrice, reason: input.reason.trim(), createdBy: garage.user.id })
    .returning();
  const { metadata, ...rest } = input;
  await logEvent(tx, { partnerId: link.partnerId, kind: "price_changed", subjectId: link.id, reason: input.reason, actor: staffActor(garage), metadata: { ...rest, ...(metadata ?? {}) } });
  return row;
}

export async function listPartnerProducts(partnerId: string, viewer: { outletId: string; showCost: boolean }) {
  const db = getDb();
  const partner = await loadPartner(db, partnerId, viewer.outletId);
  const rows = await db
    .select({ link: partnerProductLinks, item: menuItems })
    .from(partnerProductLinks)
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .where(and(eq(partnerProductLinks.partnerId, partner.id), or(isNull(partnerProductLinks.submissionStatus), ne(partnerProductLinks.submissionStatus, "withdrawn"))))
    .orderBy(asc(partnerProductLinks.code));
  const variants = rows.length
    ? await db.select().from(menuVariants).where(inArray(menuVariants.itemId, rows.map((row) => row.item.id))).orderBy(asc(menuVariants.sortOrder))
    : [];
  return rows.map(({ link, item }) => ({
    linkId: link.id,
    menuItemId: item.id,
    code: link.code,
    name: item.name,
    category: item.category,
    imageUrl: item.imageUrl,
    description: item.description,
    showInDigitalMenu: item.showInDigitalMenu,
    promotedOnWebsite: (item.tags ?? []).includes(PARTNER_WEBSITE_TAG),
    active: link.active,
    // Produk mandiri mitra: NULL = didaftarkan staf.
    submissionStatus: link.submissionStatus,
    submissionNote: link.submissionNote,
    reviewNote: link.reviewNote,
    submittedAt: link.submittedAt,
    available: item.stock !== "sold_out",
    availabilityUpdatedAt: link.availabilityUpdatedAt,
    availabilityUpdatedBy: link.availabilityUpdatedBy,
    variants: variants
      .filter((v) => v.itemId === item.id)
      .map((v) => ({ variantId: v.variantId, label: v.label, sellPrice: v.price, unitCost: viewer.showCost ? v.baseCost : undefined })),
  }));
}

// ─── Media marketing website (produk mitra pilihan) ───────────────────────────

async function marketingContext(db: DbLike, linkId: string) {
  const [row] = await db
    .select({ link: partnerProductLinks, item: menuItems, partner: partners })
    .from(partnerProductLinks)
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .innerJoin(partners, eq(partnerProductLinks.partnerId, partners.id))
    .where(eq(partnerProductLinks.id, linkId))
    .limit(1);
  if (!row) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  const [bank] = await db
    .select({ id: partnerBankAccounts.id })
    .from(partnerBankAccounts)
    .where(and(eq(partnerBankAccounts.partnerId, row.partner.id), eq(partnerBankAccounts.status, "verified")))
    .limit(1);
  const variants = await db.select().from(menuVariants).where(eq(menuVariants.itemId, row.item.id));
  const blockers = partnerMarketingBlockers({
    partnerStatus: row.partner.status,
    menuStatus: row.item.status,
    linkActive: row.link.active,
    imageUrl: row.item.imageUrl,
    description: row.item.description,
    showInDigitalMenu: row.item.showInDigitalMenu,
    hasVerifiedBank: Boolean(bank),
    priceOk: variants.length > 0 && variants.every((v) => v.price > v.baseCost),
  });
  return { ...row, blockers };
}

/** Syarat media marketing satu produk (untuk checklist di Pengaturan produk). */
export async function partnerMarketingStatus(linkId: string, garage: GarageSession) {
  assertOwnerOrManager(garage, "Melihat syarat media marketing");
  const db = getDb();
  const ctx = await marketingContext(db, linkId);
  await loadPartner(db, ctx.partner.id, garage.profile.outlet.id);
  return { linkId, promoted: (ctx.item.tags ?? []).includes(PARTNER_WEBSITE_TAG), blockers: ctx.blockers };
}

/** Owner memilih/menghapus produk mitra dari media marketing website. Hanya produk yang memenuhi syarat. */
export async function setPartnerWebsitePromotion(linkId: string, promoted: boolean, garage: GarageSession) {
  assertOwner(garage, "Mempromosikan produk mitra di website");
  const db = getDb();
  const ctx = await marketingContext(db, linkId);
  await loadPartner(db, ctx.partner.id, garage.profile.outlet.id);
  if (promoted && ctx.blockers.length) throw new PartnerHubError("MARKETING_NOT_ELIGIBLE", `Belum memenuhi syarat: ${ctx.blockers.join(" ")}`, 409);
  if (promoted) {
    const all = await db.select({ tags: menuItems.tags }).from(menuItems).where(eq(menuItems.productType, "partner"));
    const count = all.filter((r) => (r.tags ?? []).includes(PARTNER_WEBSITE_TAG)).length;
    if (count >= 8 && !(ctx.item.tags ?? []).includes(PARTNER_WEBSITE_TAG)) throw new PartnerHubError("MARKETING_FULL", "Maksimal 8 produk mitra di halaman utama. Lepas salah satu dulu.", 409);
  }
  const tags = (ctx.item.tags ?? []).filter((t) => t !== PARTNER_WEBSITE_TAG);
  if (promoted) tags.push(PARTNER_WEBSITE_TAG);
  return db.transaction(async (tx) => {
    await tx.update(menuItems).set({ tags, updatedAt: new Date() }).where(eq(menuItems.id, ctx.item.id));
    await logEvent(tx, { partnerId: ctx.partner.id, kind: promoted ? "website_promoted" : "website_unpromoted", subjectId: linkId, actor: staffActor(garage) });
    return { linkId, promoted };
  });
}

/**
 * Publik (halaman utama website): produk mitra pilihan Owner yang MASIH memenuhi syarat saat ini.
 * Tanpa HPP/profit/kontak mitra. Partner Hub mati di outlet mitra → tidak tampil.
 */
export async function publicPartnerMarketingProducts() {
  const db = getDb();
  const rows = await db
    .select({ link: partnerProductLinks, item: menuItems, partner: partners })
    .from(partnerProductLinks)
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .innerJoin(partners, eq(partnerProductLinks.partnerId, partners.id))
    .where(and(eq(partnerProductLinks.active, true), eq(partners.status, "aktif"), eq(menuItems.productType, "partner"), eq(menuItems.status, "active")));
  const promoted = rows.filter((r) => (r.item.tags ?? []).includes(PARTNER_WEBSITE_TAG));
  if (!promoted.length) return [];
  const { getAppSettings } = await import("@/lib/garage-service");
  const { loadPartnerLinks } = await import("@/lib/partner-hub-orders");
  const outletSettings = new Map<string, { hub: boolean; heartbeat: number; hours: { open: string; close: string } }>();
  const out = [];
  for (const row of promoted) {
    if (!outletSettings.has(row.partner.outletId)) {
      const st = await getAppSettings(row.partner.outletId);
      outletSettings.set(row.partner.outletId, { hub: st.partnerHubEnabled, heartbeat: st.partnerHeartbeatMinutes, hours: { open: st.partnerServiceOpen, close: st.partnerServiceClose } });
    }
    const cfg = outletSettings.get(row.partner.outletId)!;
    if (!cfg.hub) continue;
    const ctx = await marketingContext(db, row.link.id);
    if (ctx.blockers.length) continue;
    const variants = await db.select().from(menuVariants).where(eq(menuVariants.itemId, row.item.id));
    const prices = variants.map((v) => v.price).filter((p) => p > 0);
    // Ketersediaan = aturan yang sama dengan menu digital & POS (Buka/Jeda/Tutup efektif, portal offline, last order, Habis).
    const link = (await loadPartnerLinks(db, [row.item.id], { heartbeatMinutes: cfg.heartbeat })).get(row.item.id);
    const availability = link
      ? { hubEnabled: true, partnerStatus: link.partnerStatus, operationalStatus: link.operationalStatus, linkActive: link.linkActive, productStock: row.item.stock, lastOrderByDay: link.lastOrderByDay, serviceHours: cfg.hours }
      : null;
    // "Tersedia sekarang" di website = bisa dipesan DAN mitra sedang buka normal (Jeda/Tutup/offline tetap bisa dipesan
    // di outlet, tetapi tidak diiklankan sebagai tersedia sekarang).
    const availableNow = availability ? partnerCardLabel(availability) === null && partnerServiceNote(availability) === null : false;
    out.push({
      id: row.item.id,
      name: row.item.name,
      category: row.item.category,
      description: row.item.description,
      imageUrl: row.item.imageUrl,
      partnerName: row.partner.name,
      priceFrom: prices.length ? Math.min(...prices) : 0,
      multiPrice: new Set(prices).size > 1,
      availableNow,
      // Di luar jam layanan (Owner 16 Nov 2026): "Buka 17.00"; selain itu label lama.
      statusText: availableNow
        ? "Tersedia sekarang"
        : partnerServiceHoursActive(cfg.hours) && !isWithinPartnerServiceHours(cfg.hours)
          ? `Buka ${clockLabel(cfg.hours.open)}`
          : "Sedang tutup",
    });
  }
  return out.slice(0, 8);
}

// ─── Ketersediaan & status layanan (mitra pemilik / Owner) ───────────────────

/** Tersedia ↔ Habis (unlimited stock: tanpa kuantitas). Berlaku di POS, waiter & menu digital lewat menu_items.stock. */
export async function setPartnerProductAvailability(
  linkId: string,
  available: boolean,
  who: { partner?: PartnerSession; garage?: GarageSession },
) {
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  if (who.partner && who.partner.partner.id !== link.partnerId) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  if (who.garage) {
    assertOwnerOrManager(who.garage, "Mengubah ketersediaan produk mitra");
    await loadPartner(db, link.partnerId, who.garage.profile.outlet.id);
  }
  const actor = who.partner ? partnerActor(who.partner) : staffActor(who.garage!);
  return db.transaction(async (tx) => {
    const [item] = await tx.select({ stock: menuItems.stock }).from(menuItems).where(eq(menuItems.id, link.menuItemId)).limit(1);
    const to = available ? "ready" : "sold_out";
    await tx.update(menuItems).set({ stock: to, updatedAt: new Date() }).where(eq(menuItems.id, link.menuItemId));
    await tx.update(partnerProductLinks).set({ availabilityUpdatedAt: new Date(), availabilityUpdatedBy: actor.name, updatedAt: new Date() }).where(eq(partnerProductLinks.id, linkId));
    await logEvent(tx, { partnerId: link.partnerId, kind: "availability", subjectId: linkId, fromStatus: item?.stock ?? null, toStatus: to, actor });
    return { linkId, available };
  });
}

/**
 * Foto produk mitra — boleh diunggah mitra pemilik (Portal Mitra) maupun Owner/Manajer (Garage OS).
 * Hak akses dicek DULU, baru `store()` menulis file, lalu menu_items.image_url diganti + event `product_photo`.
 * Hanya tampilan: harga, status persetujuan, dan Promo Website tidak berubah.
 */
export async function setPartnerProductImage(
  linkId: string,
  /** Tulis file & kembalikan URL-nya; `null` = hapus foto (hanya Garage OS). */
  store: () => Promise<string | null>,
  who: { partner?: PartnerSession; garage?: GarageSession },
) {
  const db = getDb();
  // ID bukan UUID = tidak ditemukan (bukan error 500 dari database).
  const [link] = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkId)
    ? await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1)
    : [];
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  if (who.partner && who.partner.partner.id !== link.partnerId) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  if (who.garage) {
    assertOwnerOrManager(who.garage, "Mengubah foto produk mitra");
    await loadPartner(db, link.partnerId, who.garage.profile.outlet.id);
  }
  if (!who.partner && !who.garage) throw new PartnerHubError("FORBIDDEN", "Tidak berhak mengubah foto produk.", 403);
  const actor = who.partner ? partnerActor(who.partner) : staffActor(who.garage!);
  const imageUrl = await store();
  return db.transaction(async (tx) => {
    const [item] = await tx.select({ imageUrl: menuItems.imageUrl }).from(menuItems).where(eq(menuItems.id, link.menuItemId)).limit(1);
    await tx.update(menuItems).set({ imageUrl, updatedAt: new Date() }).where(eq(menuItems.id, link.menuItemId));
    await logEvent(tx, { partnerId: link.partnerId, kind: "product_photo", subjectId: linkId, actor, metadata: { before: item?.imageUrl ?? null, after: imageUrl } });
    return { linkId, imageUrl };
  });
}

export async function setPartnerOperationalStatus(
  partnerId: string,
  status: string,
  who: { partner?: PartnerSession; garage?: GarageSession },
) {
  if (!(OPERATIONAL_STATUSES as readonly string[]).includes(status)) throw new PartnerHubError("INVALID_STATUS", "Status layanan tidak dikenal.");
  const db = getDb();
  if (who.partner && who.partner.partner.id !== partnerId) throw new PartnerHubError("PARTNER_NOT_FOUND", "Mitra tidak ditemukan.", 404);
  const partner = await loadPartner(db, partnerId, who.garage?.profile.outlet.id);
  if (who.garage) assertOwnerOrManager(who.garage, "Mengubah status layanan mitra");
  if (status === "buka" && partner.status !== "aktif") throw new PartnerHubError("PARTNER_INACTIVE", "Mitra belum aktif; tidak bisa dibuka.", 409);
  const actor = who.partner ? partnerActor(who.partner) : staffActor(who.garage!);
  return db.transaction(async (tx) => {
    await tx.update(partners).set({ operationalStatus: status, operationalStatusAt: new Date(), operationalStatusBy: actor.name, lastSeenAt: new Date(), updatedAt: new Date() }).where(eq(partners.id, partnerId));
    await logEvent(tx, { partnerId, kind: "operational_status", fromStatus: partner.operationalStatus, toStatus: status, actor });
    return { partnerId, operationalStatus: status };
  });
}

// ─── Tiket mitra ─────────────────────────────────────────────────────────────

function ticketView(ticket: typeof kitchenTickets.$inferSelect, lines: Array<typeof partnerOrderLines.$inferSelect>) {
  const status = ticket.status === "queue" && ticket.acceptedAt ? "accepted" : ticket.status;
  return {
    ticketNo: ticket.ticketNo,
    orderNo: ticket.orderNo,
    tableLabel: ticket.tableLabel,
    customerName: ticket.customerName,
    status,
    createdAt: ticket.createdAt,
    acceptedAt: ticket.acceptedAt,
    readyAt: ticket.readyAt,
    deliveredAt: ticket.deliveredAt,
    claimedByName: ticket.claimedByName,
    claimedById: ticket.claimedBy,
    deliveredByName: ticket.deliveredByName,
    issueReason: ticket.issueReason,
    notes: ticket.itemNotes,
    items: lines.map((line) => ({ name: line.itemName, variant: line.variantLabel, qty: line.qty })),
  };
}

export async function listTicketsForPartner(partnerId: string, scope: "active" | "history", options: { from?: Date; to?: Date; limit?: number } = {}) {
  const db = getDb();
  const active = ["queue", "cooking", "ready"];
  const rows = await db
    .select()
    .from(kitchenTickets)
    .where(
      and(
        eq(kitchenTickets.partnerId, partnerId),
        scope === "active" ? inArray(kitchenTickets.status, active) : sql`${kitchenTickets.status} not in ('queue','cooking','ready')`,
        options.from ? gte(kitchenTickets.createdAt, options.from) : undefined,
        options.to ? lt(kitchenTickets.createdAt, options.to) : undefined,
      ),
    )
    .orderBy(scope === "active" ? asc(kitchenTickets.createdAt) : desc(kitchenTickets.createdAt))
    .limit(options.limit ?? 100);
  if (!rows.length) return [];
  const lines = await db.select().from(partnerOrderLines).where(inArray(partnerOrderLines.ticketId, rows.map((row) => row.id)));
  return rows.map((ticket) => ticketView(ticket, lines.filter((line) => line.ticketId === ticket.id)));
}

/** Tiket mitra yang dibatalkan Garage (void / batal item) dalam `minutes` terakhir. */
export async function listRecentlyCancelledTickets(partnerId: string, now = new Date(), minutes = 10) {
  const db = getDb();
  const rows = await db
    .select()
    .from(kitchenTickets)
    .where(and(eq(kitchenTickets.partnerId, partnerId), eq(kitchenTickets.status, "cancelled"), gte(kitchenTickets.issueAt, new Date(now.getTime() - minutes * 60_000))))
    .orderBy(desc(kitchenTickets.issueAt))
    .limit(20);
  if (!rows.length) return [];
  const lines = await db.select().from(partnerOrderLines).where(inArray(partnerOrderLines.ticketId, rows.map((row) => row.id)));
  return rows.map((ticket) => ({ ...ticketView(ticket, lines.filter((line) => line.ticketId === ticket.id)), cancelledAt: ticket.issueAt }));
}

type PartnerTicketActor = {
  partnerId: string;
  partnerName: string;
  outletId: string;
  /** Nama yang ditulis di tiket (acceptedByName/readyByName/handoverByName). */
  byName: string;
  actor: Actor;
  /** Staf Garage yang menekan tombol atas nama mitra (bukan mitra sendiri). */
  onBehalf: null | { userId: string; name: string; role: string; workstation: string | null };
  /** Sesi staf (untuk antrean cetak tiket SELESAI); null bila mitra sendiri yang menekan. */
  garage?: GarageSession | null;
};

/**
 * Inti aksi tiket mitra: terima → proses → siap antar, atau tolak (alasan wajib).
 * Dipakai oleh mitra (portal) dan staf Garage (atas nama mitra); aturan transisi sama persis.
 */
async function applyPartnerTicketAction(who: PartnerTicketActor, ticketNo: string, action: PartnerTicketAction, reason?: string) {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [ticket] = await tx
      .select()
      .from(kitchenTickets)
      .where(and(eq(kitchenTickets.ticketNo, ticketNo), eq(kitchenTickets.partnerId, who.partnerId)))
      .for("update")
      .limit(1);
    // 404 juga untuk tiket mitra lain: tidak membocorkan keberadaannya.
    if (!ticket) throw new PartnerHubError("TICKET_NOT_FOUND", "Tiket tidak ditemukan.", 404);
    const current = ticket.status === "queue" && ticket.acceptedAt ? "accepted" : ticket.status;
    const next = partnerTicketNextStatus(current, action);
    if (!next) throw new PartnerHubError("INVALID_TRANSITION", `Tiket berstatus ${current} tidak bisa di-${action}.`, 409);
    if (action === "reject" && !reason?.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan penolakan wajib diisi.");
    const now = new Date();
    const actorName = who.byName;
    const patch: Partial<typeof kitchenTickets.$inferInsert> = { updatedAt: now };
    if (action === "accept") Object.assign(patch, { acceptedAt: now, acceptedByName: actorName });
    if (action === "start") Object.assign(patch, { status: "cooking", acceptedAt: ticket.acceptedAt ?? now });
    // Siap Antar = mitra menyerahkan di titik serah-terima → waiter bisa klaim (alur klaim/antar waiter yang ada).
    if (action === "ready") Object.assign(patch, { status: "ready", readyAt: now, readyByName: actorName, handoverAt: now, handoverByName: actorName, acceptedAt: ticket.acceptedAt ?? now });
    if (action === "reject") Object.assign(patch, { status: "rejected", issueReason: reason!.trim(), issueAt: now });
    await tx.update(kitchenTickets).set(patch).where(eq(kitchenTickets.id, ticket.id));
    const lineStatus = lineStatusForTicket(action === "accept" ? "accepted" : (patch.status as string));
    await tx
      .update(partnerOrderLines)
      .set({
        status: lineStatus,
        fulfilledQty: action === "ready" ? sql`${partnerOrderLines.qty}` : partnerOrderLines.fulfilledQty,
        cancelledQty: action === "reject" ? sql`${partnerOrderLines.qty}` : partnerOrderLines.cancelledQty,
        readyAt: action === "ready" ? now : partnerOrderLines.readyAt,
        updatedAt: now,
      })
      .where(eq(partnerOrderLines.ticketId, ticket.id));
    await logEvent(tx, {
      partnerId: who.partnerId,
      kind: `ticket_${action}`,
      subjectId: ticket.ticketNo,
      fromStatus: current,
      toStatus: next,
      reason: reason ?? null,
      actor: who.actor,
      metadata: who.onBehalf
        ? { onBehalfOfPartner: true, staffUserId: who.onBehalf.userId, staffName: who.onBehalf.name, staffRole: who.onBehalf.role, staffWorkstation: who.onBehalf.workstation }
        : undefined,
    });
    const [order] = ticket.orderId ? await tx.select({ fulfillment: orders.fulfillment }).from(orders).where(eq(orders.id, ticket.orderId)).limit(1) : [];
    return { ticket, next, fulfillment: order?.fulfillment ?? null };
  });
  // Notifikasi in-app setelah mutasi sukses (WhatsApp hanya jalur tambahan).
  try {
    const { notifyStaff } = await import("@/lib/staff-notifications");
    const { publishProductionChange } = await import("@/lib/production-events");
    publishProductionChange();
    if (action === "ready") {
      // Take away / delivery diserahkan kasir (Owner 16 Nov 2026) → kasir juga diberi tahu; meja → waiter.
      const pickup = isPartnerPickupOrder({ tableLabel: result.ticket.tableLabel, fulfillment: result.fulfillment });
      for (const audience of pickup ? (["cashier", "waiter"] as const) : (["waiter"] as const)) {
        await notifyStaff({
          outletId: who.outletId,
          audience,
          kind: "partner_ready",
          severity: pickup && audience === "cashier" ? "urgent" : "info",
          title: pickup && audience === "cashier" ? `Pesanan ${who.partnerName} siap diserahkan` : `Siap diambil dari ${who.partnerName}`,
          body: `${result.ticket.orderNo} · ${result.ticket.tableLabel ?? "Take away"}`,
          url: pickup && audience === "cashier" ? "/partners?tab=orders" : "/partners?tab=pickup",
          orderId: result.ticket.orderId ?? null,
          dedupKey: audience === "waiter" ? `partner_ready:${ticketNo}` : `partner_ready:${audience}:${ticketNo}`,
        });
      }
      // Semua tiket order ini siap (mis. kopi Bar sudah siap duluan) → tiket SELESAI + kabar pelanggan sekali.
      if (result.ticket.orderId) {
        const { announceTicketsProgress } = await import("@/lib/garage-service");
        await announceTicketsProgress(result.ticket.orderId, "ready", who.garage ?? null);
      }
    }
    if (action === "reject") {
      await notifyStaff({
        outletId: who.outletId,
        audience: "cashier",
        kind: "partner_rejected",
        severity: "urgent",
        title: who.onBehalf
          ? `Pesanan ${result.ticket.orderNo} (${who.partnerName}) ditolak oleh ${who.onBehalf.name}`
          : `${who.partnerName} menolak pesanan ${result.ticket.orderNo}`,
        body: reason?.slice(0, 200) ?? null,
        url: "/partners",
        dedupKey: `partner_rejected:${ticketNo}`,
      });
    }
  } catch {
    /* notifikasi tidak boleh menggagalkan aksi tiket */
  }
  return { ticketNo, status: result.next };
}

/** Aksi mitra pada tiketnya sendiri lewat portal mitra. */
export async function actOnPartnerTicket(session: PartnerSession, ticketNo: string, action: PartnerTicketAction, reason?: string) {
  return applyPartnerTicketAction(
    {
      partnerId: session.partner.id,
      partnerName: session.partner.name,
      outletId: session.partner.outletId,
      byName: session.account.displayName,
      actor: partnerActor(session),
      onBehalf: null,
    },
    ticketNo,
    action,
    reason,
  );
}

/**
 * Staf Garage memproses tiket mitra atas nama mitra (mis. HP mitra mati / mitra sibuk).
 * Keputusan Owner 15 Nov 2026: semua staf boleh (Owner, Manajer, Kasir, Waiter).
 * Tiket hanya dari mitra di outlet staf; jejak audit mencatat staf yang menekan.
 */
export async function actOnPartnerTicketAsStaff(garage: GarageSession, ticketNo: string, action: PartnerTicketAction, reason?: string) {
  const db = getDb();
  const [row] = await db
    .select({ partnerId: partners.id, partnerName: partners.name, outletId: partners.outletId })
    .from(kitchenTickets)
    .innerJoin(partners, eq(kitchenTickets.partnerId, partners.id))
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!row || row.outletId !== garage.profile.outlet.id) throw new PartnerHubError("TICKET_NOT_FOUND", "Tiket mitra tidak ditemukan.", 404);
  const workstation = garage.profile.workstation?.trim() || null;
  const roleLabel = workstation ? `${garage.profile.role}/${workstation}` : garage.profile.role;
  return applyPartnerTicketAction(
    {
      partnerId: row.partnerId,
      partnerName: row.partnerName,
      outletId: row.outletId,
      byName: `${garage.user.name} (staf, a.n. ${row.partnerName})`,
      actor: { type: "staff", id: garage.user.id, name: `${garage.user.name} / ${roleLabel} — atas nama ${row.partnerName}` },
      onBehalf: { userId: garage.user.id, name: garage.user.name, role: garage.profile.role, workstation },
      garage,
    },
    ticketNo,
    action,
    reason,
  );
}

/**
 * Kasir menyerahkan pesanan mitra yang SUDAH SIAP ke pelanggan (take away / ambil di kasir / kurir) — Owner 16 Nov 2026.
 * Satu langkah (klaim + diserahkan) lewat jalur deliver yang sudah ada (`updateKitchenStatus` → delivered):
 * fee antar, kabar "sudah diambil" ke pelanggan, dan baris mitra "delivered" ikut jalur itu.
 * Tidak pernah melompati mitra: tiket yang belum Siap ditolak (beda dengan serve_direct Bar/Dapur).
 */
export async function handoverPartnerTicket(garage: GarageSession, ticketNo: string) {
  const db = getDb();
  const [row] = await db
    .select({ ticket: kitchenTickets, partnerName: partners.name, outletId: partners.outletId })
    .from(kitchenTickets)
    .innerJoin(partners, eq(kitchenTickets.partnerId, partners.id))
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!row || row.outletId !== garage.profile.outlet.id) throw new PartnerHubError("TICKET_NOT_FOUND", "Tiket mitra tidak ditemukan.", 404);
  const ticket = row.ticket;
  if (ticket.status === "delivered") return { ticketNo, status: "delivered", already: true };
  if (ticket.status !== "ready") {
    throw new PartnerHubError(
      "NOT_READY",
      `Pesanan belum siap dari ${row.partnerName}. Tunggu mitra menekan Siap, atau tandai Siap atas nama mitra bila barangnya sudah ada di kasir.`,
      409,
    );
  }
  const isManager = garage.profile.role === "Owner" || garage.profile.role === "Manajer";
  if (ticket.claimedBy && ticket.claimedBy !== garage.user.id && !isManager) {
    throw new PartnerHubError("TICKET_CLAIMED", `Pesanan ini sedang dibawa ${ticket.claimedByName ?? "staf lain"}.`, 409);
  }
  const now = new Date();
  // Klaim atomik: hanya berhasil bila tiket masih Siap DAN pengklaimnya belum berubah sejak dibaca. Waiter yang mengklaim
  // di antara baca & tulis membuat update ini gagal (bukan ditimpa). Owner/Manajer yang menyelesaikan tiket milik orang
  // lain mempertahankan pengklaim aslinya.
  const [claimed] = await db
    .update(kitchenTickets)
    .set(ticket.claimedBy ? { updatedAt: now } : { claimedBy: garage.user.id, claimedByName: garage.user.name, claimedAt: now, updatedAt: now })
    .where(
      and(
        eq(kitchenTickets.id, ticket.id),
        eq(kitchenTickets.status, "ready"),
        ticket.claimedBy ? eq(kitchenTickets.claimedBy, ticket.claimedBy) : isNull(kitchenTickets.claimedBy),
      ),
    )
    .returning({ id: kitchenTickets.id });
  if (!claimed) {
    const [latest] = await db
      .select({ status: kitchenTickets.status, claimedBy: kitchenTickets.claimedBy, claimedByName: kitchenTickets.claimedByName })
      .from(kitchenTickets)
      .where(eq(kitchenTickets.id, ticket.id))
      .limit(1);
    if (latest?.status === "delivered") return { ticketNo, status: "delivered", already: true };
    if (latest?.claimedBy && latest.claimedBy !== garage.user.id) {
      throw new PartnerHubError("TICKET_CLAIMED", `Pesanan ini baru saja diambil ${latest.claimedByName ?? "staf lain"}.`, 409);
    }
    throw new PartnerHubError("TICKET_CHANGED", "Status pesanan baru saja berubah. Muat ulang lalu coba lagi.", 409);
  }
  const { updateKitchenStatus } = await import("@/lib/garage-service");
  const updated = await updateKitchenStatus(ticketNo, "delivered", garage);
  await logEvent(db, {
    partnerId: ticket.partnerId!,
    kind: "ticket_handover",
    subjectId: ticketNo,
    fromStatus: "ready",
    toStatus: "delivered",
    actor: staffActor(garage),
    metadata: {
      orderNo: ticket.orderNo,
      tableLabel: ticket.tableLabel,
      // Owner/Manajer menyelesaikan tiket yang sedang dibawa staf lain: jejak siapa pemilik klaimnya.
      ...(ticket.claimedBy && ticket.claimedBy !== garage.user.id ? { completedForClaimer: ticket.claimedByName ?? ticket.claimedBy } : {}),
    },
  });
  return { ticketNo, status: updated?.status ?? "delivered", already: false };
}

// ─── Monitor POS & keuangan ──────────────────────────────────────────────────

export async function listPartnerOrdersForOutlet(
  outletId: string,
  options: { partnerId?: string; scope?: "active" | "today"; escalateMinutes?: number } = {},
) {
  const db = getDb();
  const since = new Date(Date.now() - 24 * 3_600_000);
  const rows = await db
    .select({ ticket: kitchenTickets, partner: partners, order: { id: orders.id, status: orders.status, total: orders.total, fulfillment: orders.fulfillment } })
    .from(kitchenTickets)
    .innerJoin(partners, eq(kitchenTickets.partnerId, partners.id))
    .innerJoin(orders, eq(kitchenTickets.orderId, orders.id))
    .where(
      and(
        eq(partners.outletId, outletId),
        options.partnerId ? eq(kitchenTickets.partnerId, options.partnerId) : undefined,
        options.scope === "today"
          ? gte(kitchenTickets.createdAt, since)
          : or(
              inArray(kitchenTickets.status, ["queue", "cooking", "ready"]),
              // Ditolak mitra: tetap tampil sampai kasir menyelesaikan uang pelanggan (refund / batal).
              // Tanpa batas waktu: tiket tidak boleh hilang dari antrean refund sebelum item keluar dari bill.
              // Bill dilihat dari baris mitra (bukan tiket): item yang dikeluarkan lewat pisah bill + void pindah ke
              // bill pisahan yang void, sehingga tiket otomatis keluar dari antrean ini.
              and(
                eq(kitchenTickets.status, "rejected"),
                sql`exists (select 1 from partner_order_lines pol join orders po on po.id = pol.order_id where pol.ticket_id = ${kitchenTickets.id} and pol.order_item_id is not null and po.status not in ('voided','rejected','cancelled','failed','void'))`,
              ),
            ),
      ),
    )
    .orderBy(asc(kitchenTickets.createdAt))
    .limit(200);
  if (!rows.length) return [];
  const lines = await db.select().from(partnerOrderLines).where(inArray(partnerOrderLines.ticketId, rows.map((row) => row.ticket.id)));
  const lineOrderIds = [...new Set(lines.map((line) => line.orderId))];
  const lineOrders = lineOrderIds.length ? await db.select({ id: orders.id, status: orders.status }).from(orders).where(inArray(orders.id, lineOrderIds)) : [];
  const lineOrderStatus = new Map(lineOrders.map((row) => [row.id, row.status]));
  const now = Date.now();
  const result = rows
    .map(({ ticket, partner, order: ticketOrder }) => {
      const own = lines.filter((line) => line.ticketId === ticket.id);
      // Item masih ada di bill yang hidup (belum direfund / dikeluarkan) → uang pelanggan belum diselesaikan.
      const live = own.filter((line) => line.orderItemId !== null && paymentStatusOf({ status: lineOrderStatus.get(line.orderId) ?? null }) !== "cancelled");
      const needsRefund = ticket.status === "rejected" && live.length > 0;
      // Status bayar mengikuti bill tempat item itu sekarang berada (bisa bill pisahan).
      const order = { ...ticketOrder, status: (live[0] && lineOrderStatus.get(live[0].orderId)) ?? ticketOrder.status };
      const view = ticketView(ticket, own);
      const waitedMin = Math.floor((now - ticket.createdAt.getTime()) / 60_000);
      return {
        ...view,
        partnerId: partner.id,
        partnerName: partner.name,
        partnerPhone: partner.phone,
        // Status layanan yang berlaku (keterangan untuk kasir/waiter; tidak menentukan boleh-tidaknya pesanan).
        partnerOperationalStatus: effectiveOperationalStatus({ operationalStatus: partner.operationalStatus, operationalStatusAt: partner.operationalStatusAt }),
        handoverPoint: partner.handoverPoint,
        fulfillment: ticketOrder.fulfillment,
        orderStatus: order.status,
        paymentLabel: PAYMENT_STATUS_LABEL[paymentStatusOf({ status: order.status })],
        needsRefund,
        escalated: view.status === "queue" && options.escalateMinutes !== undefined && waitedMin >= options.escalateMinutes,
      };
    })
    .filter((row) => options.scope === "today" || row.status !== "rejected" || row.needsRefund);
  // Eskalasi (setelan "Eskalasi ke kasir"): sekali per tiket, ke kasir & manajemen. Dipicu polling POS.
  const escalated = result.filter((row) => row.escalated);
  if (escalated.length) {
    try {
      const { notifyStaff } = await import("@/lib/staff-notifications");
      for (const row of escalated) {
        for (const audience of ["cashier", "management"] as const) {
          await notifyStaff({
            outletId,
            audience,
            kind: "partner_escalated",
            severity: "urgent",
            title: `${row.partnerName} belum menerima ${row.orderNo}`,
            body: `${row.tableLabel ?? "Take away"} · sudah ${options.escalateMinutes} menit. Hubungi mitra sekarang.`,
            url: "/partners",
            dedupKey: `partner_escalated:${audience}:${row.ticketNo}`,
          });
        }
      }
    } catch {
      /* notifikasi tidak boleh menggagalkan daftar pesanan */
    }
  }
  return result;
}

/**
 * Sapuan server tiap menit (instrumentation-node): eskalasi SLA mitra tanpa bergantung layar POS terbuka.
 * - Belum diterima ≥ partnerSlaEscalateMinutes → kasir & manajemen (sekali per tiket, via listPartnerOrdersForOutlet).
 * - Siap Antar belum diambil waiter ≥ partnerReadyWaitWarnMinutes → waiter & manajemen (sekali per tiket).
 */
export async function sweepPartnerSla(now = new Date()) {
  const db = getDb();
  const outletRows = await db
    .selectDistinct({ outletId: partners.outletId })
    .from(kitchenTickets)
    .innerJoin(partners, eq(kitchenTickets.partnerId, partners.id))
    .where(inArray(kitchenTickets.status, ["queue", "cooking", "ready"]));
  if (!outletRows.length) return { escalated: 0, readyWaiting: 0 };
  const { getAppSettings } = await import("@/lib/garage-service");
  const { notifyStaff } = await import("@/lib/staff-notifications");
  let escalated = 0;
  let readyWaiting = 0;
  for (const { outletId } of outletRows) {
    const settings = await getAppSettings(outletId);
    if (!settings.partnerHubEnabled) continue;
    const rows = await listPartnerOrdersForOutlet(outletId, { escalateMinutes: settings.partnerSlaEscalateMinutes });
    escalated += rows.filter((row) => row.escalated).length;
    const readyLimit = settings.partnerReadyWaitWarnMinutes;
    for (const row of rows) {
      if (row.status !== "ready" || !row.readyAt || row.claimedByName) continue;
      const waited = Math.floor((now.getTime() - new Date(row.readyAt).getTime()) / 60_000);
      if (waited < readyLimit) continue;
      readyWaiting += 1;
      for (const audience of ["waiter", "management"] as const) {
        await notifyStaff({
          outletId,
          audience,
          kind: "partner_ready_waiting",
          severity: "urgent",
          title: `Pesanan ${row.partnerName} menunggu diambil`,
          body: `${row.orderNo} · ${row.tableLabel ?? "Take away"} · siap ${waited} menit lalu. Ambil di ${row.handoverPoint ?? "titik serah-terima mitra"}.`,
          url: "/partners?tab=pickup",
          dedupKey: `partner_ready_waiting:${audience}:${row.ticketNo}`,
        }).catch(() => undefined);
      }
    }
  }
  return { escalated, readyWaiting };
}

/**
 * Jam layanan produk mitra (Owner 16 Nov 2026), dijalankan sweeper server tiap menit:
 * - Lewat jam tutup (default 00.00): mitra yang masih Buka/Jeda → Tutup otomatis (sekali; bila mitra menekan BUKA lagi
 *   setelah jam tutup, tidak ditutup ulang — pesanan tetap ditolak oleh jam layanan) + push ke mitra.
 * - 10 menit pertama setelah jam buka (default 17.00): pengingat ke mitra yang masih Tutup, sekali per hari.
 * Pesanan yang sudah masuk sebelum jam tutup tidak disentuh.
 */
export async function sweepPartnerServiceHours(now = new Date()) {
  const db = getDb();
  const outletRows = await db.selectDistinct({ outletId: partners.outletId }).from(partners).where(eq(partners.status, "aktif"));
  if (!outletRows.length) return { closed: 0, reminded: 0 };
  const { getAppSettings } = await import("@/lib/garage-service");
  const system: Actor = { type: "system", id: null, name: "Otomatis · jam layanan" };
  let closed = 0;
  let reminded = 0;
  for (const { outletId } of outletRows) {
    const settings = await getAppSettings(outletId);
    const hours = { open: settings.partnerServiceOpen, close: settings.partnerServiceClose };
    if (!settings.partnerHubEnabled || !partnerServiceHoursActive(hours)) continue;
    const text = partnerServiceHoursText(hours);
    const closedSince = partnerServiceClosedSince(hours, now);
    const rows = await db.select().from(partners).where(and(eq(partners.outletId, outletId), eq(partners.status, "aktif")));
    if (closedSince) {
      for (const partner of rows) {
        if (partner.operationalStatus !== "buka" && partner.operationalStatus !== "jeda") continue;
        if (partner.operationalStatusAt && partner.operationalStatusAt >= closedSince) continue;
        const updated = await db.transaction(async (tx) => {
          const [row] = await tx
            .update(partners)
            .set({ operationalStatus: "tutup", operationalStatusAt: now, operationalStatusBy: system.name, updatedAt: now })
            .where(and(eq(partners.id, partner.id), inArray(partners.operationalStatus, ["buka", "jeda"])))
            .returning({ id: partners.id });
          if (row) {
            await logEvent(tx, { partnerId: partner.id, kind: "operational_status", fromStatus: partner.operationalStatus, toStatus: "tutup", reason: `Jam layanan ${text}`, actor: system });
          }
          return Boolean(row);
        });
        if (!updated) continue;
        closed += 1;
        await pushToPartner(partner.id, {
          title: "Layanan ditutup otomatis",
          body: `Jam layanan produk mitra Garage ${text}. Pesanan baru tidak masuk sampai pukul ${clockLabel(hours.open)}. Selesaikan pesanan yang masih berjalan.`,
          tag: `service-close-${partner.id}`,
        });
      }
      continue;
    }
    // Di dalam jam layanan: pengingat BUKA sekali per hari, hanya di 10 menit pertama.
    const openMinute = parseClock(hours.open)!;
    const { minute } = jakartaDayMinute(now);
    const sinceOpen = (minute - openMinute + 1440) % 1440;
    if (sinceOpen >= 10) continue;
    const dayKey = wibDayKey(now);
    for (const partner of rows) {
      const effective = effectiveOperationalStatus({ operationalStatus: partner.operationalStatus, operationalStatusAt: partner.operationalStatusAt }, now);
      if (effective === "buka") continue;
      const [already] = await db
        .select({ id: partnerEvents.id })
        .from(partnerEvents)
        .where(and(eq(partnerEvents.partnerId, partner.id), eq(partnerEvents.kind, "service_open_reminder"), eq(partnerEvents.subjectId, dayKey)))
        .limit(1);
      if (already) continue;
      await logEvent(db, { partnerId: partner.id, kind: "service_open_reminder", subjectId: dayKey, actor: system });
      reminded += 1;
      await pushToPartner(partner.id, {
        title: "Jam layanan dimulai",
        body: `Produk Anda sudah bisa dipesan pelanggan Garage (${text}). Buka Portal Mitra dan tekan BUKA.`,
        tag: `service-open-${partner.id}`,
      });
    }
  }
  return { closed, reminded };
}

/** Ringkasan Partner Hub untuk Dashboard Owner/Manajer: penjualan & kewajiban hari ini/bulan ini, status mitra. */
export async function partnerDashboardSummary(garage: GarageSession) {
  assertOwnerOrManager(garage, "Melihat ringkasan Partner Hub");
  const outletId = garage.profile.outlet.id;
  const everyone = await listPartners(garage);
  // Angka keuangan dari SEMUA mitra (termasuk yang sudah nonaktif); hitungan operasional hanya mitra aktif/dibekukan.
  const all = everyone.filter((p) => p.status === "aktif" || p.status === "dibekukan" || p.status === "nonaktif");
  const draft = everyone.filter((p) => ["draft", "verifikasi", "disetujui"].includes(p.status)).length;
  const now = new Date();
  const todayKey = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const dayStart = new Date(`${todayKey}T00:00:00+07:00`);
  const monthStart = new Date(`${todayKey.slice(0, 8)}01T00:00:00+07:00`);
  const end = new Date(now.getTime() + 60_000);
  const rows = await Promise.all(
    all.map(async (p) => {
      const [today, month] = await Promise.all([partnerFinanceSummary(p.id, outletId, dayStart, end), partnerFinanceSummary(p.id, outletId, monthStart, end)]);
      return {
        partnerId: p.id,
        name: p.name,
        status: p.status,
        operationalStatus: p.operationalStatus,
        todaySales: today.netSales,
        todayQty: today.totalQty,
        monthSales: month.netSales,
        monthProfit: month.garageProfit,
        monthLiability: month.liabilityTotal,
      };
    }),
  );
  const [{ outstanding }] = await getDb()
    .select({ outstanding: sql<number>`coalesce(sum(${partnerSettlements.liabilityTotal} - ${partnerSettlements.paidAmount}), 0)::int` })
    .from(partnerSettlements)
    .where(and(eq(partnerSettlements.outletId, outletId), inArray(partnerSettlements.status, ["approved", "partially_paid"])));
  const active = await listPartnerOrdersForOutlet(outletId);
  const operational = rows.filter((r) => r.status !== "nonaktif");
  return {
    partners: operational,
    draftCount: draft,
    openCount: operational.filter((r) => r.operationalStatus === "buka").length,
    todaySales: rows.reduce((sum, r) => sum + r.todaySales, 0),
    monthSales: rows.reduce((sum, r) => sum + r.monthSales, 0),
    monthProfit: rows.reduce((sum, r) => sum + r.monthProfit, 0),
    unsettledLiability: rows.reduce((sum, r) => sum + r.monthLiability, 0),
    approvedUnpaid: Number(outstanding),
    activeOrders: active.filter((row) => row.status !== "rejected").length,
    needsRefund: active.filter((row) => row.needsRefund).length,
  };
}

/** Tiket mitra yang ditolak + baris yang masih ada di bill (untuk antrean refund kasir). */
export async function rejectedPartnerTicketForRefund(outletId: string, ticketNo: string) {
  const db = getDb();
  const [row] = await db
    .select({ ticket: kitchenTickets, partner: partners, order: { id: orders.id, orderNo: orders.orderNo, status: orders.status } })
    .from(kitchenTickets)
    .innerJoin(partners, eq(kitchenTickets.partnerId, partners.id))
    .innerJoin(orders, eq(kitchenTickets.orderId, orders.id))
    .where(and(eq(kitchenTickets.ticketNo, ticketNo), eq(partners.outletId, outletId)))
    .limit(1);
  if (!row) throw new PartnerHubError("TICKET_NOT_FOUND", "Tiket tidak ditemukan.", 404);
  if (row.ticket.status !== "rejected") throw new PartnerHubError("INVALID_STATUS", "Tiket ini tidak ditolak mitra.", 409);
  const lines = await db
    .select({ line: partnerOrderLines, order: { id: orders.id, orderNo: orders.orderNo, status: orders.status } })
    .from(partnerOrderLines)
    .innerJoin(orders, eq(partnerOrderLines.orderId, orders.id))
    .where(eq(partnerOrderLines.ticketId, row.ticket.id));
  // Hanya item yang masih ada di bill hidup. Bill bisa berbeda dari bill tiket (pisah bill) → ikuti bill baris pertama.
  const live = lines.filter(({ line, order }) => line.orderItemId !== null && paymentStatusOf({ status: order.status }) !== "cancelled");
  if (!live.length) throw new PartnerHubError("ALREADY_RESOLVED", "Item ini sudah direfund / dikeluarkan dari bill.", 409);
  const target = live[0].order;
  const items = live.filter(({ order }) => order.id === target.id).map(({ line }) => ({ orderItemId: line.orderItemId as string, qty: line.qty }));
  return { orderNo: target.orderNo, orderStatus: target.status, partnerName: row.partner.name, reason: row.ticket.issueReason ?? "", items };
}

type FinanceLine = {
  id: string;
  orderNo: string;
  createdAt: Date;
  tableLabel: string | null;
  customerName: string | null;
  itemName: string;
  variantLabel: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  status: string;
  cancelledQty: number;
  fulfilledQty: number;
  ticketStatus: string | null;
  settlementNo: string | null;
  salesVoided: boolean;
};

/**
 * Status efektif baris untuk keuangan. Bukti siap yang tersimpan di baris mitra (`readyAt` / `fulfilledQty`) menang atas
 * status tiket: void/batal SETELAH mitra menyiapkan tidak menghapus kewajiban (DEC-03), hanya penjualannya yang void.
 */
type EffectiveLineFields = Pick<typeof partnerOrderLines.$inferSelect,
  "status" | "cancelledQty" | "fulfilledQty" | "readyAt" | "qty">;

function effectiveLine<T extends EffectiveLineFields>(row: { line: T; ticketStatus: string | null; orderStatus: string | null }) {
  const ts = row.ticketStatus;
  let status = row.line.status;
  let cancelledQty = row.line.cancelledQty;
  let fulfilledQty = row.line.fulfilledQty;
  const orderVoided = paymentStatusOf({ status: row.orderStatus }) === "cancelled";
  const ticketReady = ts === "ready" || ts === "delivered";
  const everReady = ticketReady || row.line.readyAt !== null || row.line.fulfilledQty > 0;
  if (!everReady) {
    if (orderVoided) {
      // Dibatalkan sebelum mitra menyiapkan: tidak ada penjualan maupun kewajiban.
      return { ...row.line, status: "cancelled", cancelledQty: row.line.qty, fulfilledQty: 0, salesVoided: true };
    }
    if (ts === "cancelled" || ts === "rejected") {
      status = ts === "rejected" ? "rejected" : "cancelled";
      cancelledQty = row.line.qty;
    }
    return { ...row.line, status, cancelledQty, fulfilledQty, salesVoided: false };
  }
  if (ts === "delivered" || status === "delivered") status = "delivered";
  else status = "ready";
  fulfilledQty = Math.max(fulfilledQty, row.line.qty - cancelledQty);
  return { ...row.line, status, cancelledQty, fulfilledQty, salesVoided: orderVoided };
}

export async function partnerFinanceLines(partnerId: string, outletId: string, from: Date, to: Date): Promise<FinanceLine[]> {
  const db = getDb();
  const rows = await db
    .select({ line: partnerOrderLines, ticketStatus: kitchenTickets.status, orderStatus: orders.status })
    .from(partnerOrderLines)
    .leftJoin(kitchenTickets, eq(partnerOrderLines.ticketId, kitchenTickets.id))
    .leftJoin(orders, eq(partnerOrderLines.orderId, orders.id))
    .where(and(eq(partnerOrderLines.partnerId, partnerId), eq(partnerOrderLines.outletId, outletId), gte(partnerOrderLines.createdAt, from), lt(partnerOrderLines.createdAt, to)))
    .orderBy(asc(partnerOrderLines.createdAt));
  const settled = rows.length
    ? await db
        .select({ orderLineId: partnerSettlementLines.orderLineId, settlementNo: partnerSettlements.settlementNo })
        .from(partnerSettlementLines)
        .innerJoin(partnerSettlements, eq(partnerSettlementLines.settlementId, partnerSettlements.id))
        .where(and(inArray(partnerSettlementLines.orderLineId, rows.map((row) => row.line.id)), sql`${partnerSettlementLines.activeLineKey} is not null`))
    : [];
  const settledBy = new Map(settled.map((row) => [row.orderLineId, row.settlementNo]));
  return rows.map((row) => {
    const line = effectiveLine(row);
    return {
      id: line.id,
      orderNo: line.orderNo,
      createdAt: line.createdAt,
      tableLabel: line.tableLabel,
      customerName: line.customerName,
      itemName: line.itemName,
      variantLabel: line.variantLabel,
      qty: line.qty,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost,
      status: line.status,
      cancelledQty: line.cancelledQty,
      fulfilledQty: line.fulfilledQty,
      ticketStatus: row.ticketStatus,
      settlementNo: settledBy.get(line.id) ?? null,
      salesVoided: line.salesVoided,
    };
  });
}

/**
 * Penjualan mitra untuk satu shift kasir (Owner 16 Nov 2026): baris mitra yang berada di order milik shift (order id yang
 * sama dengan laporan shift), dengan status efektif DEC-03/04 + penyesuaian refund per baris. Hanya membaca.
 */
export async function partnerSalesForOrders(orderIds: string[], outletId: string) {
  const empty = { ...partnerShiftSales([]), itemKeys: [] as string[] };
  if (!orderIds.length) return empty;
  const db = getDb();
  const rows: Array<{ line: typeof partnerOrderLines.$inferSelect; ticketStatus: string | null; orderStatus: string | null; partnerName: string }> = [];
  // Potong per 500 id supaya parameter query tetap wajar untuk shift yang sangat ramai.
  for (let i = 0; i < orderIds.length; i += 500) {
    const chunk = orderIds.slice(i, i + 500);
    rows.push(
      ...(await db
        .select({ line: partnerOrderLines, ticketStatus: kitchenTickets.status, orderStatus: orders.status, partnerName: partners.name })
        .from(partnerOrderLines)
        .innerJoin(partners, eq(partnerOrderLines.partnerId, partners.id))
        .leftJoin(kitchenTickets, eq(partnerOrderLines.ticketId, kitchenTickets.id))
        .leftJoin(orders, eq(partnerOrderLines.orderId, orders.id))
        .where(and(eq(partnerOrderLines.outletId, outletId), inArray(partnerOrderLines.orderId, chunk)))
        .orderBy(asc(partnerOrderLines.createdAt))),
    );
  }
  if (!rows.length) return empty;
  const lineIds = rows.map((row) => row.line.id);
  const adjustments: Array<typeof partnerAdjustments.$inferSelect> = [];
  for (let i = 0; i < lineIds.length; i += 500) {
    adjustments.push(...(await db.select().from(partnerAdjustments).where(inArray(partnerAdjustments.orderLineId, lineIds.slice(i, i + 500)))));
  }
  const lines: PartnerShiftLine[] = rows.map((row) => {
    const line = effectiveLine(row);
    return {
      id: line.id,
      partnerId: line.partnerId,
      partnerName: row.partnerName,
      itemName: line.itemName,
      variantLabel: line.variantLabel,
      orderNo: line.orderNo,
      orderPayment: paymentStatusOf({ status: row.orderStatus }),
      createdAt: line.createdAt,
      qty: line.qty,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost,
      status: line.status,
      cancelledQty: line.cancelledQty,
      fulfilledQty: line.fulfilledQty,
      salesVoided: line.salesVoided,
    };
  });
  const result = partnerShiftSales(
    lines,
    adjustments.map((adj) => ({ orderLineId: adj.orderLineId, partnerId: adj.partnerId, kind: adj.kind, salesDelta: adj.salesDelta, liabilityDelta: adj.liabilityDelta, status: adj.status })),
  );
  return { ...result, itemKeys: [...new Set(lines.map((line) => `${line.itemName}\u0000${line.variantLabel}`))] };
}

/**
 * Penjualan mitra satu shift untuk layar (kartu POS "Penjualan shift saya" & detail shift). Kasir hanya shift miliknya;
 * shift TERBUKA boleh dilihat — angka mitra bukan uang laci, jadi tidak membuka blind count (tanpa kas seharusnya).
 */
export async function partnerSalesForCashSession(sessionId: string, garage: GarageSession, options: { allowAll: boolean }) {
  const db = getDb();
  const [session] = await db
    .select({ id: cashSessions.id, code: cashSessions.code, outletId: cashSessions.outletId, openedBy: cashSessions.openedBy, openedAt: cashSessions.openedAt, status: cashSessions.status })
    .from(cashSessions)
    .where(eq(cashSessions.id, sessionId))
    .limit(1);
  const notFound = new PartnerHubError("CASH_SESSION_NOT_FOUND", "Sesi tidak ditemukan atau bukan milik kasir ini.", 404);
  if (!session) throw notFound;
  if (!options.allowAll && session.openedBy !== garage.user.id) throw notFound;
  if (garage.profile.role !== "Owner" && session.outletId && session.outletId !== garage.profile.outlet.id) throw notFound;
  const { getCashSessionTransactions } = await import("@/lib/garage-service");
  const base = await getCashSessionTransactions(sessionId, garage.user.id, { allowAll: true });
  const orderIds = base?.orders.map((order) => order.id) ?? [];
  const result = session.outletId ? await partnerSalesForOrders(orderIds, session.outletId) : { ...partnerShiftSales([]), itemKeys: [] };
  return {
    sessionId: session.id,
    sessionCode: session.code,
    status: session.status,
    openedAt: session.openedAt,
    partners: result.partners,
    totals: result.totals,
    payoutNote: partnerShiftPayoutNote(session.openedAt),
  };
}

/**
 * Cek silang satu hari (Owner 16 Nov 2026): wajib bayar ke mitra pada rekap setoran harian (semua baris mitra tanggal
 * itu, sama dengan settlement) dibandingkan dengan yang tercatat di laporan shift kasir yang berjalan pada tanggal itu.
 * Baris yang tidak masuk shift mana pun ditampilkan beserta sebabnya. Hanya baca.
 */
export async function partnerShiftCoverageForDay(outletId: string, from: Date, to: Date) {
  const db = getDb();
  // Untuk keterangan saja: shift yang berjalan di periode ini.
  const sessions = await db
    .select({ id: cashSessions.id, code: cashSessions.code })
    .from(cashSessions)
    .where(and(eq(cashSessions.outletId, outletId), lt(cashSessions.openedAt, to), or(isNull(cashSessions.closedAt), gte(cashSessions.closedAt, from))));
  const rows = await db
    .select({ line: partnerOrderLines, ticketStatus: kitchenTickets.status, orderStatus: orders.status, partnerName: partners.name })
    .from(partnerOrderLines)
    .innerJoin(partners, eq(partnerOrderLines.partnerId, partners.id))
    .leftJoin(kitchenTickets, eq(partnerOrderLines.ticketId, kitchenTickets.id))
    .leftJoin(orders, eq(partnerOrderLines.orderId, orders.id))
    .where(and(eq(partnerOrderLines.outletId, outletId), gte(partnerOrderLines.createdAt, from), lt(partnerOrderLines.createdAt, to)))
    .orderBy(asc(partnerOrderLines.createdAt));
  const lines = rows.map((row) => {
    const line = effectiveLine(row);
    return {
      id: line.id,
      orderId: line.orderId,
      partnerId: line.partnerId,
      partnerName: row.partnerName,
      itemName: line.itemName,
      variantLabel: line.variantLabel,
      orderNo: line.orderNo,
      orderPayment: paymentStatusOf({ status: row.orderStatus }),
      createdAt: line.createdAt,
      qty: line.qty,
      unitPrice: line.unitPrice,
      unitCost: line.unitCost,
      status: line.status,
      cancelledQty: line.cancelledQty,
      fulfilledQty: line.fulfilledQty,
      salesVoided: line.salesVoided,
    };
  });
  // Penyesuaian kewajiban yang disetujui di periode ini (sama dengan rekap setoran) — ikut dicek silang.
  const adjustments = await db
    .select({ id: partnerAdjustments.id, orderLineId: partnerAdjustments.orderLineId, partnerId: partnerAdjustments.partnerId, liabilityDelta: partnerAdjustments.liabilityDelta, kind: partnerAdjustments.kind })
    .from(partnerAdjustments)
    .where(and(eq(partnerAdjustments.outletId, outletId), eq(partnerAdjustments.status, "approved"), gte(partnerAdjustments.createdAt, from), lt(partnerAdjustments.createdAt, to)));
  const adjLineIds = [...new Set(adjustments.map((a) => a.orderLineId).filter((id): id is string => Boolean(id)))].filter((id) => !lines.some((l) => l.id === id));
  const extraLines = adjLineIds.length
    ? await db.select({ id: partnerOrderLines.id, orderId: partnerOrderLines.orderId, orderNo: partnerOrderLines.orderNo }).from(partnerOrderLines).where(inArray(partnerOrderLines.id, adjLineIds))
    : [];
  const lineInfo = new Map<string, { orderId: string; orderNo: string }>([...lines, ...extraLines].map((l) => [l.id, { orderId: l.orderId, orderNo: l.orderNo }]));
  const partnerNames = new Map(rows.map((r) => [r.line.partnerId, r.partnerName]));
  // Keanggotaan shift dihitung PER ORDER dengan aturan yang sama dengan laporan shift (getCashSessionTransactions):
  // pembayaran masuk sesi kas mana pun, ATAU order dibuat kasir pembuka sesi selama sesi itu berjalan — tanpa
  // membatasi ke shift di tanggal ini (order 23.50 yang dibayar di shift besok tetap tercatat).
  const orderIds = [...new Set([...lines.map((l) => l.orderId), ...extraLines.map((l) => l.orderId)])];
  const covered = new Set<string>();
  for (let i = 0; i < orderIds.length; i += 500) {
    const chunk = orderIds.slice(i, i + 500);
    const paid = await db
      .selectDistinct({ orderId: payments.orderId })
      .from(payments)
      .where(and(inArray(payments.orderId, chunk), sql`${payments.cashSessionId} is not null`));
    for (const row of paid) if (row.orderId) covered.add(row.orderId);
    const created = await db
      .selectDistinct({ orderId: orders.id })
      .from(orders)
      .innerJoin(
        cashSessions,
        and(
          eq(cashSessions.openedBy, orders.createdBy),
          eq(cashSessions.outletId, orders.outletId),
          lte(cashSessions.openedAt, orders.createdAt),
          or(isNull(cashSessions.closedAt), gt(cashSessions.closedAt, orders.createdAt)),
        ),
      )
      .where(inArray(orders.id, chunk));
    for (const row of created) covered.add(row.orderId);
  }
  const adjustmentRows = adjustments
    .filter((a) => a.liabilityDelta !== 0)
    .map((a) => {
      const info = a.orderLineId ? lineInfo.get(a.orderLineId) : undefined;
      return { partnerName: partnerNames.get(a.partnerId) ?? "Mitra", orderId: info?.orderId ?? null, orderNo: info?.orderNo ?? null, liabilityDelta: a.liabilityDelta, kind: a.kind };
    });
  return { shiftCount: sessions.length, shifts: sessions.map((s) => s.code), ...partnerShiftCoverage(lines, covered, adjustmentRows) };
}

export async function partnerFinanceSummary(partnerId: string, outletId: string, from: Date, to: Date) {
  const db = getDb();
  const lines = await partnerFinanceLines(partnerId, outletId, from, to);
  const adjustments = await db
    .select()
    .from(partnerAdjustments)
    .where(and(eq(partnerAdjustments.partnerId, partnerId), gte(partnerAdjustments.createdAt, from), lt(partnerAdjustments.createdAt, to)));
  const settlements = await db
    .select()
    .from(partnerSettlements)
    .where(and(eq(partnerSettlements.partnerId, partnerId), ne(partnerSettlements.status, "cancelled"), gte(partnerSettlements.periodTo, from), lt(partnerSettlements.periodFrom, to)));
  const totals = partnerSettlementTotals(lines, adjustments);
  const approvedLiability = settlements.filter((s) => ["approved", "partially_paid", "paid"].includes(s.status)).reduce((sum, s) => sum + s.liabilityTotal, 0);
  const paid = settlements.reduce((sum, s) => sum + s.paidAmount, 0);
  return {
    ...totals,
    orderCount: new Set(lines.map((line) => line.orderNo)).size,
    unsettledLines: lines.filter((line) => !line.settlementNo && isPayableLineStatus(line.status)).length,
    approvedLiability,
    paidAmount: paid,
    outstanding: totals.liabilityTotal - paid,
    lines: lines.map((line) => ({ ...line, ...partnerLineFinance(line) })),
    settlements: settlements.map((s) => ({ id: s.id, settlementNo: s.settlementNo, status: s.status, liabilityTotal: s.liabilityTotal, paidAmount: s.paidAmount, periodFrom: s.periodFrom, periodTo: s.periodTo })),
  };
}

/**
 * Fase 5 (Owner 10 Des 2026): saldo utang mitra & umurnya per mitra di outlet. Baris wajib bayar (DEC-03) yang belum masuk
 * setoran mitra + setoran mitra yang belum lunas (draft/diajukan/disetujui/sebagian). Hanya membaca; aturan di
 * `partner-debt-aging.ts`. Lihat balik 120 hari (baris lebih tua dari itu sudah di luar kebiasaan setoran harian).
 */
export async function partnerDebtAgingForOutlet(outletId: string, now = new Date()) {
  const from = new Date(now.getTime() - 120 * 86_400_000);
  // Satu snapshot agar setoran yang dibuat saat pembacaan tidak terhitung dua kali.
  const inputs = await getDb().transaction(async (db) => {
    const partnersHere = await db.select({ id: partners.id, name: partners.name, code: partners.code })
      .from(partners).where(eq(partners.outletId, outletId));
    const groups = new Map<string, PartnerDebtInput>();
    for (const p of partnersHere) {
      groups.set(p.id, { partnerId: p.id, partnerName: p.name, partnerCode: p.code, unsettled: [], openSettlements: [] });
    }
    if (!groups.size) return [];

    const open = await db.select({
      partnerId: partnerSettlements.partnerId, settlementNo: partnerSettlements.settlementNo,
      status: partnerSettlements.status, periodFrom: partnerSettlements.periodFrom,
      liabilityTotal: partnerSettlements.liabilityTotal, paidAmount: partnerSettlements.paidAmount,
    }).from(partnerSettlements).where(and(eq(partnerSettlements.outletId, outletId),
      inArray(partnerSettlements.status, ["draft", "submitted", "approved", "partially_paid"])));
    for (const s of open) {
      groups.get(s.partnerId)?.openSettlements.push({
        settlementNo: s.settlementNo, status: s.status, periodFrom: s.periodFrom.toISOString(),
        outstanding: s.liabilityTotal - s.paidAmount,
      });
    }

    // Filter baris aktif di DB tanpa memuat nama pelanggan atau daftar ID per mitra.
    const line = partnerOrderLines;
    const rows = await db.select({
      line: { partnerId: line.partnerId, createdAt: line.createdAt, status: line.status, qty: line.qty,
        fulfilledQty: line.fulfilledQty, cancelledQty: line.cancelledQty, readyAt: line.readyAt,
        unitCost: line.unitCost, unitPrice: line.unitPrice },
      ticketStatus: kitchenTickets.status, orderStatus: orders.status,
    }).from(line)
      .leftJoin(kitchenTickets, eq(line.ticketId, kitchenTickets.id))
      .leftJoin(orders, eq(line.orderId, orders.id))
      .where(and(eq(line.outletId, outletId), gte(line.createdAt, from), lt(line.createdAt, now),
        sql`not exists (select 1 from ${partnerSettlementLines} sl where sl.order_line_id = ${line.id} and sl.active_line_key is not null)`));
    for (const row of rows) {
      const item = effectiveLine(row);
      if (isPayableLineStatus(item.status)) {
        groups.get(item.partnerId)?.unsettled.push({ createdAt: item.createdAt.toISOString(), liability: partnerLineFinance(item).liability });
      }
    }

    // Koreksi yang disetujui tetap berlaku walau tanpa order dalam jendela 120 hari.
    const adjustments = await db.select({
      partnerId: partnerAdjustments.partnerId, createdAt: partnerAdjustments.createdAt, delta: partnerAdjustments.liabilityDelta,
    }).from(partnerAdjustments).where(and(
      eq(partnerAdjustments.outletId, outletId), eq(partnerAdjustments.status, "approved"), lt(partnerAdjustments.createdAt, now),
      sql`not exists (select 1 from ${partnerSettlementLines} sl where sl.adjustment_id = ${partnerAdjustments.id} and sl.active_line_key is not null)`,
    ));
    for (const adj of adjustments) {
      if (adj.delta) groups.get(adj.partnerId)?.unsettled.push({ createdAt: adj.createdAt.toISOString(), liability: adj.delta });
    }
    return [...groups.values()];
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  return { asOf: now.toISOString(), ...partnerDebtAging(inputs, now) };
}

// ─── Settlement (PRD 13) ─────────────────────────────────────────────────────

function settlementNo(partnerCode: string, at: Date) {
  const d = new Date(at.getTime() + 7 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, "");
  return `PST-${partnerCode}-${d}-${at.getTime().toString(36).toUpperCase().slice(-5)}`;
}

function summaryHash(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

/**
 * Buat draft settlement dari baris yang memenuhi syarat & belum masuk settlement aktif.
 * Anti-dobel dijaga DB: partner_settlement_lines.active_line_key UNIQUE.
 */
export async function createPartnerSettlement(input: { partnerId: string; from: Date; to: Date; note?: string | null }, garage: GarageSession) {
  if (!["Owner", "Manajer", "Kasir"].includes(garage.profile.role)) throw new PartnerHubError("FORBIDDEN", "Tidak berwenang membuat settlement.", 403);
  // A7 (Owner 15 Nov 2026): settlement per hari kalender WIB — penjualan X dibayar X+1 ≤ 12.00.
  const periodError = dailyPeriodError(input.from, input.to);
  if (periodError) throw new PartnerHubError("INVALID_PERIOD", periodError);
  const db = getDb();
  const partner = await loadPartner(db, input.partnerId, garage.profile.outlet.id);
  // Tolak periode yang bertumpuk dengan settlement yang MASIH TERBUKA (draft/diajukan) milik mitra yang sama.
  // Settlement yang sudah disetujui/dibayar tidak memblokir: transaksi susulan hari itu (mis. pesanan baru siap
  // setelah rekap) tetap bisa direkap; baris yang sama tidak bisa masuk dua kali (active_line_key unik).
  const [overlap] = await db
    .select({ settlementNo: partnerSettlements.settlementNo, status: partnerSettlements.status })
    .from(partnerSettlements)
    .where(
      and(
        eq(partnerSettlements.partnerId, partner.id),
        inArray(partnerSettlements.status, ["draft", "submitted"]),
        lt(partnerSettlements.periodFrom, input.to),
        sql`${partnerSettlements.periodTo} > ${input.from}`,
      ),
    )
    .limit(1);
  if (overlap) {
    throw new PartnerHubError(
      "PERIOD_OVERLAP",
      `Tanggal ${wibDayKey(input.from)} masih punya settlement ${overlap.settlementNo} (${SETTLEMENT_STATUS_LABEL[overlap.status] ?? overlap.status}). Selesaikan itu dulu, atau batalkan bila ingin menyusun ulang.`,
      409,
    );
  }
  const lines = await partnerFinanceLines(partner.id, partner.outletId, input.from, input.to);
  const eligible = lines.filter((line) => !line.settlementNo && isPayableLineStatus(line.status));
  const adjustments = await db
    .select()
    .from(partnerAdjustments)
    .where(
      and(
        eq(partnerAdjustments.partnerId, partner.id),
        eq(partnerAdjustments.status, "approved"),
        lt(partnerAdjustments.createdAt, input.to),
        sql`not exists (select 1 from ${partnerSettlementLines} sl where sl.adjustment_id = ${partnerAdjustments.id} and sl.active_line_key is not null)`,
      ),
    );
  if (!eligible.length && !adjustments.length) throw new PartnerHubError("NOTHING_TO_SETTLE", "Tidak ada transaksi mitra yang siap direkap pada periode ini.", 409);
  const totals = partnerSettlementTotals(eligible, adjustments);
  const now = new Date();
  const no = settlementNo(partner.code, now);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(partnerSettlements)
        .values({
          settlementNo: no,
          partnerId: partner.id,
          outletId: partner.outletId,
          periodFrom: input.from,
          periodTo: input.to,
          status: "draft",
          totalQty: totals.totalQty,
          grossSales: totals.grossSales,
          salesAdjustments: totals.salesAdjustments,
          totalCost: totals.totalCost,
          liabilityAdjustments: totals.liabilityAdjustments,
          garageProfit: totals.garageProfit,
          liabilityTotal: totals.liabilityTotal,
          lineCount: eligible.length + adjustments.length,
          summaryHash: summaryHash({ lines: eligible.map((l) => [l.id, l.qty, l.unitPrice, l.unitCost, l.status]), adjustments: adjustments.map((a) => [a.id, a.salesDelta, a.liabilityDelta]), totals }),
          note: input.note ?? null,
          createdBy: garage.user.id,
        })
        .returning();
      const settlementLines = [
        ...eligible.map((line) => {
          const f = partnerLineFinance(line);
          return { settlementId: row.id, orderLineId: line.id, qty: f.payableQty, sales: f.gross, cost: f.cost, liability: f.liability, activeLineKey: `line:${line.id}` };
        }),
        ...adjustments.map((adj) => ({ settlementId: row.id, adjustmentId: adj.id, qty: adj.qty, sales: adj.salesDelta, cost: 0, liability: adj.liabilityDelta, activeLineKey: `adj:${adj.id}` })),
      ];
      await tx.insert(partnerSettlementLines).values(settlementLines);
      await logEvent(tx, { partnerId: partner.id, kind: "settlement_created", subjectId: row.settlementNo, toStatus: "draft", actor: staffActor(garage), metadata: { totals } });
      return row;
    });
  } catch (error) {
    if (String((error as { code?: string }).code ?? error).includes("23505") || /unique|duplicate/i.test(String(error))) {
      throw new PartnerHubError("ALREADY_SETTLED", "Sebagian transaksi sudah masuk settlement lain. Muat ulang lalu coba lagi.", 409);
    }
    throw error;
  }
}

async function loadSettlement(db: DbLike, id: string, outletId: string) {
  const [row] = await db.select().from(partnerSettlements).where(eq(partnerSettlements.id, id)).limit(1);
  if (!row || row.outletId !== outletId) throw new PartnerHubError("SETTLEMENT_NOT_FOUND", "Settlement tidak ditemukan.", 404);
  return row;
}

export async function getPartnerSettlement(id: string, viewer: { outletId: string; partnerId?: string }) {
  const db = getDb();
  const settlement = await loadSettlement(db, id, viewer.outletId);
  if (viewer.partnerId && settlement.partnerId !== viewer.partnerId) throw new PartnerHubError("SETTLEMENT_NOT_FOUND", "Settlement tidak ditemukan.", 404);
  const partner = await loadPartner(db, settlement.partnerId);
  const lines = await db
    .select({ sl: partnerSettlementLines, line: partnerOrderLines, adj: partnerAdjustments })
    .from(partnerSettlementLines)
    .leftJoin(partnerOrderLines, eq(partnerSettlementLines.orderLineId, partnerOrderLines.id))
    .leftJoin(partnerAdjustments, eq(partnerSettlementLines.adjustmentId, partnerAdjustments.id))
    .where(eq(partnerSettlementLines.settlementId, settlement.id))
    .orderBy(asc(partnerSettlementLines.createdAt));
  const payouts = await db.select().from(partnerPayouts).where(eq(partnerPayouts.settlementId, settlement.id)).orderBy(asc(partnerPayouts.createdAt));
  const reports = await db
    .select({ id: partnerReports.id, reportNo: partnerReports.reportNo, audience: partnerReports.audience, kind: partnerReports.kind, version: partnerReports.version, createdAt: partnerReports.createdAt, checksum: partnerReports.checksum })
    .from(partnerReports)
    .where(eq(partnerReports.settlementId, settlement.id))
    .orderBy(desc(partnerReports.createdAt));
  // A7: jejak "PDF sudah dikirim ke mitra" (siapa & kapan) — hanya untuk layar staf.
  const sentLog = viewer.partnerId
    ? []
    : await db
        .select({ actorName: partnerEvents.actorName, createdAt: partnerEvents.createdAt, metadata: partnerEvents.metadata })
        .from(partnerEvents)
        .where(and(eq(partnerEvents.partnerId, settlement.partnerId), eq(partnerEvents.kind, "settlement_pdf_sent"), eq(partnerEvents.subjectId, settlement.settlementNo)))
        .orderBy(desc(partnerEvents.createdAt))
        .limit(10);
  return {
    settlement,
    sentLog: sentLog.map((row) => ({ actorName: row.actorName, createdAt: row.createdAt, channel: typeof row.metadata?.channel === "string" ? row.metadata.channel : null })),
    partner: { id: partner.id, code: partner.code, name: partner.name, address: partner.address, phone: partner.phone, productKind: partner.productKind },
    lines: lines
      .map(({ sl, line, adj }) =>
        line
          ? {
              kind: "sale" as const,
              orderNo: line.orderNo,
              createdAt: line.createdAt,
              tableLabel: line.tableLabel,
              customerName: line.customerName,
              itemName: line.itemName,
              variantLabel: line.variantLabel,
              qty: sl.qty,
              unitPrice: line.unitPrice,
              unitCost: line.unitCost,
              sales: sl.sales,
              cost: sl.cost,
              profit: sl.sales - sl.cost,
              liability: sl.liability,
              status: line.status,
            }
          : {
              kind: "adjustment" as const,
              orderNo: adj?.sourceRef ?? "-",
              createdAt: adj?.createdAt ?? sl.createdAt,
              tableLabel: null,
              customerName: null,
              itemName: `Penyesuaian: ${adj?.reason ?? "-"}`,
              variantLabel: adj?.kind ?? "",
              qty: sl.qty,
              unitPrice: 0,
              unitCost: 0,
              sales: sl.sales,
              cost: 0,
              profit: sl.sales - sl.liability,
              liability: sl.liability,
              status: adj?.status ?? "approved",
            },
      ),
    payouts: payouts.map((p) => ({ id: p.id, amount: p.amount, fundSource: p.fundSource, reference: p.reference, status: p.status, paidAt: p.paidAt, selfVerified: p.selfVerified, createdBy: p.createdBy, verifiedBy: p.verifiedBy, hasProof: Boolean(p.proofUrl) })),
    reports,
  };
}

export async function listPartnerSettlements(outletId: string, partnerId?: string) {
  return getDb()
    .select({
      settlement: partnerSettlements,
      partnerName: partners.name,
      partnerCode: partners.code,
      // Transfer sudah dicatat tapi belum diverifikasi Owner (tidak dihitung terlambat).
      pendingAmount: sql<number>`coalesce((select sum(pp.amount) from partner_payouts pp where pp.settlement_id = "partner_settlements"."id" and pp.status = 'recorded'), 0)::int`,
    })
    .from(partnerSettlements)
    .innerJoin(partners, eq(partnerSettlements.partnerId, partners.id))
    .where(and(eq(partnerSettlements.outletId, outletId), partnerId ? eq(partnerSettlements.partnerId, partnerId) : undefined))
    .orderBy(desc(partnerSettlements.createdAt))
    .limit(200);
}

/** A7: catat bahwa PDF settlement dikirim/dibagikan ke mitra (siapa & kapan). Tidak mengubah angka settlement. */
export async function recordSettlementPdfSent(id: string, channel: "share" | "wa_desktop", garage: GarageSession) {
  const db = getDb();
  const settlement = await loadSettlement(db, id, garage.profile.outlet.id);
  if (settlement.status === "cancelled") throw new PartnerHubError("SETTLEMENT_CANCELLED", "Settlement sudah dibatalkan.", 409);
  await logEvent(db, {
    partnerId: settlement.partnerId,
    kind: "settlement_pdf_sent",
    subjectId: settlement.settlementNo,
    actor: staffActor(garage),
    metadata: { settlementId: settlement.id, channel, status: settlement.status },
  });
  return { ok: true };
}

const REMINDER_LOOKBACK_DAYS = 10; // < masa simpan notifikasi (14 hari) agar kunci dedup tidak hilang lebih dulu

/**
 * A7: pengingat setoran mitra harian (dipanggil sapuan menit; aman diulang — dedup per kunci).
 * 1) Tutup outlet (≥ 23.00) / hari berikutnya: transaksi mitra yang siap direkap belum masuk settlement → kasir & manajemen.
 * 2) 08.00 X+1: settlement X belum diajukan/disetujui → manajemen.
 * 3) 10.00 X+1: sudah disetujui tetapi belum ditransfer → manajemen.
 * 4) Lewat 12.00 X+1: TERLAMBAT → manajemen (mendesak).
 */
export async function sweepPartnerSettlementReminders(now = new Date()) {
  const db = getDb();
  const { getAppSettings } = await import("@/lib/garage-service");
  const { notifyStaff } = await import("@/lib/staff-notifications");
  const since = new Date(wibDayStart(now).getTime() - REMINDER_LOOKBACK_DAYS * 86_400_000);
  const activePartners = await db
    .select({ id: partners.id, name: partners.name, outletId: partners.outletId })
    .from(partners); // semua status: mitra yang dibekukan tetap harus dibayar
  const outletIds = [...new Set(activePartners.map((p) => p.outletId))];
  const enabled = new Set<string>();
  for (const outletId of outletIds) if ((await getAppSettings(outletId)).partnerHubEnabled) enabled.add(outletId);
  let sent = 0;
  const notify = async (input: Parameters<typeof notifyStaff>[0]) => {
    const row = await notifyStaff(input).catch(() => null);
    if (row) sent += 1;
  };

  // 1) Transaksi siap direkap yang belum masuk settlement — PER HARI WIB (satu hari lama yang belum beres
  //    tidak menutupi hari-hari berikutnya). Tiap hari hanya tahap paling lanjut yang dikirim:
  //    00.00 (tutup mitra) X → kasir (audiens "cashier" sudah mencakup Owner/Manajer) · 08.00 X+1 → manajemen · lewat 12.00 X+1 → TERLAMBAT.
  const cutoff = settlementMissingCutoff(now);
  for (const partner of activePartners) {
    if (!enabled.has(partner.outletId) || cutoff <= since) continue;
    const lines = await partnerFinanceLines(partner.id, partner.outletId, since, cutoff);
    const missing = lines.filter((line) => !line.settlementNo && isPayableLineStatus(line.status));
    const perDay = new Map<string, number>();
    for (const line of missing) {
      const day = wibDayKey(line.createdAt);
      perDay.set(day, (perDay.get(day) ?? 0) + 1);
    }
    for (const [day, count] of [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const dayStart = new Date(`${day}T00:00:00+07:00`).getTime();
      const late = now.getTime() > settlementDueAt(new Date(dayStart)).getTime();
      const morning = now.getTime() >= dayStart + 86_400_000 + SETTLEMENT_REMINDER.approveHour * 3_600_000;
      const hint = "Partner Hub › Keuangan › pilih tanggal itu → Buat settlement harian. Bila tanggal itu masih punya draft, ajukan/batalkan dulu.";
      if (late) {
        await notify({
          outletId: partner.outletId,
          audience: "management",
          kind: "partner_settlement_late",
          severity: "urgent",
          title: `TERLAMBAT: setoran ${partner.name} (${day}) belum direkap`,
          body: `${count} transaksi ${day} belum masuk settlement dan batas bayar 12.00 WIB sudah lewat. ${hint}`,
          url: "/partners?tab=finance",
          dedupKey: `partner_settlement_missing_late:${partner.id}:${day}`,
        });
      } else if (morning) {
        await notify({
          outletId: partner.outletId,
          audience: "management",
          kind: "partner_settlement_approve",
          severity: "warning",
          title: `Settlement ${partner.name} (${day}) belum dibuat`,
          body: `${count} transaksi ${day} belum direkap. Batas transfer hari ini 12.00 WIB. ${hint}`,
          url: "/partners?tab=finance",
          dedupKey: `partner_settlement_missing_morning:${partner.id}:${day}`,
        });
      } else {
        await notify({
          outletId: partner.outletId,
          audience: "cashier",
          kind: "partner_settlement_missing",
          severity: "warning",
          title: `Buat settlement ${partner.name}`,
          body: `${count} transaksi ${day} belum direkap. ${hint} Lalu kirim PDF ke mitra.`,
          url: "/partners?tab=finance",
          dedupKey: `partner_settlement_missing:${partner.id}:${day}`,
        });
      }
    }
  }

  // 2–4) Settlement yang belum tuntas.
  const open = await db
    .select({
      id: partnerSettlements.id,
      settlementNo: partnerSettlements.settlementNo,
      outletId: partnerSettlements.outletId,
      status: partnerSettlements.status,
      periodFrom: partnerSettlements.periodFrom,
      liabilityTotal: partnerSettlements.liabilityTotal,
      paidAmount: partnerSettlements.paidAmount,
      partnerName: partners.name,
      pendingAmount: sql<number>`coalesce((select sum(pp.amount) from partner_payouts pp where pp.settlement_id = "partner_settlements"."id" and pp.status = 'recorded'), 0)::int`,
    })
    .from(partnerSettlements)
    .innerJoin(partners, eq(partnerSettlements.partnerId, partners.id))
    .where(and(inArray(partnerSettlements.status, ["draft", "submitted", "approved", "partially_paid"]), gte(partnerSettlements.periodFrom, since)));
  for (const s of open) {
    if (!enabled.has(s.outletId)) continue;
    const stage = settlementReminderStage(s, now);
    if (!stage) continue;
    const day = wibDayKey(s.periodFrom);
    const remaining = Math.max(0, s.liabilityTotal - s.paidAmount - s.pendingAmount);
    const text =
      stage === "approve"
        ? { title: `Setujui settlement ${s.partnerName} (${day})`, body: `${s.settlementNo} masih ${s.status === "draft" ? "draft — ajukan" : "menunggu persetujuan Owner"}. Batas transfer hari ini 12.00 WIB.`, severity: "warning" as const }
        : stage === "transfer"
          ? { title: `Transfer setoran ${s.partnerName} sebelum 12.00`, body: `${s.settlementNo} · sisa Rp${remaining.toLocaleString("id-ID")} belum ditransfer. Catat nomor referensi setelah transfer.`, severity: "warning" as const }
          : { title: `TERLAMBAT: setoran ${s.partnerName} (${day})`, body: `${s.settlementNo} lewat batas 12.00 WIB · sisa Rp${remaining.toLocaleString("id-ID")}. Segera transfer & catat referensi.`, severity: "urgent" as const };
    await notify({
      outletId: s.outletId,
      audience: "management",
      kind: `partner_settlement_${stage}`,
      severity: text.severity,
      title: text.title,
      body: text.body,
      url: "/partners?tab=finance",
      dedupKey: `partner_settlement_${stage}:${s.id}`,
    });
  }
  return { sent };
}

export async function submitPartnerSettlement(id: string, garage: GarageSession) {
  const db = getDb();
  const row = await loadSettlement(db, id, garage.profile.outlet.id);
  if (row.status !== "draft") throw new PartnerHubError("INVALID_STATUS", "Hanya draft yang bisa diajukan.", 409);
  return db.transaction(async (tx) => {
    // Update bersyarat: ajuan tidak boleh menimpa approve/batal yang masuk bersamaan.
    const updated = await tx
      .update(partnerSettlements)
      .set({ status: "submitted", submittedBy: garage.user.id, submittedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(partnerSettlements.id, id), eq(partnerSettlements.status, "draft")))
      .returning({ id: partnerSettlements.id });
    if (!updated.length) throw new PartnerHubError("INVALID_STATUS", "Settlement ini sudah diproses.", 409);
    await logEvent(tx, { partnerId: row.partnerId, kind: "settlement_submitted", subjectId: row.settlementNo, fromStatus: "draft", toStatus: "submitted", actor: staffActor(garage) });
    return { id, status: "submitted" };
  });
}

/**
 * Owner menyetujui settlement (DEC-08). DEC-06: kewajiban HPP mitra diakui sebagai biaya "HPP Mitra"
 * (expenses status recorded, sourceDoc = nomor settlement, idempoten) — dibayar lewat payout terverifikasi.
 */
/** Push ke HP mitra setelah transaksi selesai (pelengkap; kegagalan tidak membatalkan aksi). */
async function pushToPartner(partnerId: string, payload: { title: string; body: string; tag: string }) {
  try {
    const { sendPartnerPush } = await import("@/lib/web-push-sender");
    await sendPartnerPush(partnerId, { ...payload, url: "/partner" });
  } catch {
    /* push hanya pelengkap: portal tetap menampilkan status setoran */
  }
}

const rupiahText = (n: number) => `Rp${n.toLocaleString("id-ID")}`;

export async function approvePartnerSettlement(id: string, garage: GarageSession) {
  assertOwner(garage, "Menyetujui settlement mitra");
  const db = getDb();
  const row = await loadSettlement(db, id, garage.profile.outlet.id);
  if (!["draft", "submitted"].includes(row.status)) throw new PartnerHubError("INVALID_STATUS", "Settlement ini sudah diproses.", 409);
  const partner = await loadPartner(db, row.partnerId);
  const result = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(partnerSettlements).where(eq(partnerSettlements.id, id)).for("update").limit(1);
    if (!locked || !["draft", "submitted"].includes(locked.status)) throw new PartnerHubError("INVALID_STATUS", "Settlement ini sudah diproses.", 409);
    await tx.update(partnerSettlements).set({ status: "approved", approvedBy: garage.user.id, approvedAt: new Date(), updatedAt: new Date() }).where(eq(partnerSettlements.id, id));
    if (locked.liabilityTotal > 0) {
      await tx
        .insert(expenses)
        .values({
          outletId: locked.outletId,
          category: "HPP Mitra",
          description: `Setoran mitra ${partner.name} · ${locked.settlementNo}`,
          amount: locked.liabilityTotal,
          paymentMethod: "Transfer",
          status: "recorded",
          // Tanggal penjualannya (12.00 WIB hari itu), bukan 00.00 hari berikutnya (audit Owner 23 Nov 2026):
          // laba harian memasangkan penjualan & HPP mitra di hari yang sama, dengan atau tanpa jam tutup buku.
          expenseDate: new Date(locked.periodFrom.getTime() + 12 * 3_600_000),
          notes: `Settlement ${locked.settlementNo}`,
          sourceDoc: `PSET:${locked.settlementNo}`,
          createdBy: garage.user.id,
        })
        .onConflictDoNothing({ target: expenses.sourceDoc });
    }
    await logEvent(tx, { partnerId: row.partnerId, kind: "settlement_approved", subjectId: row.settlementNo, fromStatus: locked.status, toStatus: "approved", actor: staffActor(garage) });
    return { id, status: "approved" };
  });
  await pushToPartner(row.partnerId, {
    title: "Setoran disetujui Garage",
    body: `${row.settlementNo} · ${rupiahText(row.liabilityTotal)} akan ditransfer. Laporan PDF tersedia di Portal Mitra.`,
    tag: `partner-settlement:${row.settlementNo}`,
  });
  return result;
}

/** Batalkan draft/ajuan: slot anti-dobel dilepas supaya baris bisa direkap ulang. */
export async function cancelPartnerSettlement(id: string, reason: string, garage: GarageSession) {
  assertOwnerOrManager(garage, "Membatalkan settlement");
  if (!reason.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan pembatalan wajib diisi.");
  const db = getDb();
  const row = await loadSettlement(db, id, garage.profile.outlet.id);
  if (!["draft", "submitted"].includes(row.status)) throw new PartnerHubError("INVALID_STATUS", "Settlement yang sudah disetujui tidak bisa dibatalkan; buat penyesuaian.", 409);
  return db.transaction(async (tx) => {
    // Kunci + cek ulang di dalam tx: slot anti-dobel hanya dilepas bila pembatalan benar-benar terjadi.
    const [locked] = await tx.select().from(partnerSettlements).where(eq(partnerSettlements.id, id)).for("update").limit(1);
    if (!locked || !["draft", "submitted"].includes(locked.status)) throw new PartnerHubError("INVALID_STATUS", "Settlement yang sudah disetujui tidak bisa dibatalkan; buat penyesuaian.", 409);
    await tx.update(partnerSettlements).set({ status: "cancelled", note: reason.trim(), updatedAt: new Date() }).where(eq(partnerSettlements.id, id));
    await tx.update(partnerSettlementLines).set({ activeLineKey: null }).where(eq(partnerSettlementLines.settlementId, id));
    await logEvent(tx, { partnerId: row.partnerId, kind: "settlement_cancelled", subjectId: row.settlementNo, fromStatus: locked.status, toStatus: "cancelled", reason, actor: staffActor(garage) });
    return { id, status: "cancelled" };
  });
}

async function refreshSettlementPaid(tx: Tx, settlementId: string) {
  const [row] = await tx.select().from(partnerSettlements).where(eq(partnerSettlements.id, settlementId)).limit(1);
  const [{ paid }] = await tx
    .select({ paid: sql<number>`coalesce(sum(${partnerPayouts.amount}), 0)::int` })
    .from(partnerPayouts)
    .where(and(eq(partnerPayouts.settlementId, settlementId), eq(partnerPayouts.status, "verified")));
  const status = settlementStatusAfterPayment(row.liabilityTotal, Number(paid));
  await tx.update(partnerSettlements).set({ paidAmount: Number(paid), status, updatedAt: new Date() }).where(eq(partnerSettlements.id, settlementId));
  if (status === "paid") {
    await tx.update(expenses).set({ status: "paid" }).where(eq(expenses.sourceDoc, `PSET:${row.settlementNo}`));
  }
  return { paidAmount: Number(paid), status };
}

/** Catat transfer ke mitra. Manajer mencatat → Owner memverifikasi; Owner mencatat = terverifikasi + "tanpa pemeriksa kedua". */
export async function recordPartnerPayout(
  settlementId: string,
  input: { amount: number; fundSource: "bank_jago" | "bank_bni" | "external"; reference: string; paidAt: Date; proofUrl?: string | null; idempotencyKey: string },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage, "Mencatat pembayaran mitra");
  const db = getDb();
  const settlement = await loadSettlement(db, settlementId, garage.profile.outlet.id);
  const reference = input.reference.trim();
  if (reference.length < 4) throw new PartnerHubError("REFERENCE_REQUIRED", "Nomor referensi bank wajib diisi.");
  const [replay] = await db.select().from(partnerPayouts).where(eq(partnerPayouts.idempotencyKey, input.idempotencyKey)).limit(1);
  if (replay) return { id: replay.id, status: replay.status, replay: true };
  const [dupRef] = await db.select({ id: partnerPayouts.id }).from(partnerPayouts).where(eq(partnerPayouts.reference, reference)).limit(1);
  if (dupRef) throw new PartnerHubError("DUPLICATE_REFERENCE", "Referensi transfer ini sudah pernah dicatat.", 409);
  const [bank] = await db
    .select()
    .from(partnerBankAccounts)
    .where(and(eq(partnerBankAccounts.partnerId, settlement.partnerId), eq(partnerBankAccounts.status, "verified")))
    .limit(1);
  if (!bank) throw new PartnerHubError("BANK_NOT_VERIFIED", "Rekening mitra belum diverifikasi Owner.", 409);
  const owner = isOwner(garage);
  try {
    const out = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(partnerSettlements).where(eq(partnerSettlements.id, settlementId)).for("update").limit(1);
      const [{ verified, pending }] = await tx
        .select({
          verified: sql<number>`coalesce(sum(case when ${partnerPayouts.status} = 'verified' then ${partnerPayouts.amount} end), 0)::int`,
          pending: sql<number>`coalesce(sum(case when ${partnerPayouts.status} = 'recorded' then ${partnerPayouts.amount} end), 0)::int`,
        })
        .from(partnerPayouts)
        .where(eq(partnerPayouts.settlementId, settlementId));
      const block = payoutBlockReason({ status: locked.status, liabilityTotal: locked.liabilityTotal, verifiedPaid: Number(verified), recordedPending: Number(pending), amount: input.amount });
      if (block) throw new PartnerHubError("PAYOUT_BLOCKED", block, 409);
      const [row] = await tx
        .insert(partnerPayouts)
        .values({
          settlementId,
          partnerId: settlement.partnerId,
          bankAccountId: bank.id,
          amount: input.amount,
          fundSource: input.fundSource,
          reference,
          proofUrl: input.proofUrl ?? null,
          status: owner ? "verified" : "recorded",
          paidAt: input.paidAt,
          idempotencyKey: input.idempotencyKey,
          createdBy: garage.user.id,
          verifiedBy: owner ? garage.user.id : null,
          verifiedAt: owner ? new Date() : null,
          selfVerified: owner,
        })
        .returning();
      if (owner) {
        await postPayoutToLedger(tx, row, { settlementNo: settlement.settlementNo, outletId: settlement.outletId }, garage.user.id);
        await refreshSettlementPaid(tx, settlementId);
      }
      await logEvent(tx, { partnerId: settlement.partnerId, kind: "payout_recorded", subjectId: row.id, toStatus: row.status, actor: staffActor(garage), metadata: { amount: row.amount, reference, selfVerified: owner } });
      return { id: row.id, status: row.status, replay: false };
    });
    if (out.status === "verified") await pushPayoutVerified(settlement.partnerId, settlement.settlementNo, input.amount);
    return out;
  } catch (error) {
    if (/unique|duplicate|23505/i.test(String((error as { code?: string }).code ?? "") + String(error))) {
      throw new PartnerHubError("DUPLICATE_REFERENCE", "Referensi transfer ini sudah pernah dicatat.", 409);
    }
    throw error;
  }
}

/**
 * Buku kas: pembayaran mitra yang SUDAH terverifikasi dari Rekening Jago/BNI = uang usaha keluar dari rekening itu.
 * Satu baris per payout (dicek lebih dulu → verifikasi ulang tidak menggandakan). `external` (uang pribadi Owner)
 * tidak lewat akun usaha → tidak diposting, sama dengan aturan biaya Finance.
 */
async function postPayoutToLedger(
  tx: Tx,
  payout: { id: string; amount: number; fundSource: string; reference: string; paidAt: Date; createdBy: string | null },
  settlement: { settlementNo: string; outletId: string },
  approverUserId: string,
) {
  if (payout.fundSource !== "bank_jago" && payout.fundSource !== "bank_bni") return null;
  const [existing] = await tx
    .select({ id: cashLedgerEntries.id })
    .from(cashLedgerEntries)
    .where(and(eq(cashLedgerEntries.sourceType, "partner_payout"), eq(cashLedgerEntries.sourceId, payout.id)))
    .limit(1);
  if (existing) return existing;
  return postAccountCash(tx, {
    from: payout.fundSource as CashAccount,
    to: "external",
    amount: payout.amount,
    outletId: settlement.outletId,
    sourceType: "partner_payout",
    sourceId: payout.id,
    sourceRef: `${settlement.settlementNo} · Ref ${payout.reference}`,
    actorUserId: payout.createdBy,
    approverUserId,
    occurredAt: payout.paidAt,
    idempotencyKey: `partner_payout:${payout.id}`,
  });
}

export async function verifyPartnerPayout(payoutId: string, garage: GarageSession) {
  assertOwner(garage, "Verifikasi pembayaran mitra");
  const db = getDb();
  const [payout] = await db.select().from(partnerPayouts).where(eq(partnerPayouts.id, payoutId)).limit(1);
  if (!payout) throw new PartnerHubError("PAYOUT_NOT_FOUND", "Pembayaran tidak ditemukan.", 404);
  const settlement = await loadSettlement(db, payout.settlementId, garage.profile.outlet.id);
  if (payout.status !== "recorded") throw new PartnerHubError("INVALID_STATUS", "Pembayaran ini sudah diproses.", 409);
  if (payout.createdBy === garage.user.id) throw new PartnerHubError("SAME_PERSON", "Pemeriksa harus berbeda dari pencatat.", 409);
  const result = await db.transaction(async (tx) => {
    const changed = await tx
      .update(partnerPayouts)
      .set({ status: "verified", verifiedBy: garage.user.id, verifiedAt: new Date() })
      .where(and(eq(partnerPayouts.id, payoutId), eq(partnerPayouts.status, "recorded")))
      .returning({ id: partnerPayouts.id });
    if (!changed.length) throw new PartnerHubError("INVALID_STATUS", "Pembayaran ini sudah diproses.", 409);
    await postPayoutToLedger(tx, payout, { settlementNo: settlement.settlementNo, outletId: settlement.outletId }, garage.user.id);
    const state = await refreshSettlementPaid(tx, payout.settlementId);
    await logEvent(tx, { partnerId: payout.partnerId, kind: "payout_verified", subjectId: payoutId, fromStatus: "recorded", toStatus: "verified", actor: staffActor(garage) });
    return state;
  });
  const [s] = await db.select({ no: partnerSettlements.settlementNo }).from(partnerSettlements).where(eq(partnerSettlements.id, payout.settlementId)).limit(1);
  await pushPayoutVerified(payout.partnerId, s?.no ?? "", payout.amount);
  return result;
}

async function pushPayoutVerified(partnerId: string, settlementNo: string, amount: number) {
  await pushToPartner(partnerId, {
    title: "Transfer dari Garage tercatat",
    body: `${rupiahText(amount)} untuk ${settlementNo}. Cek rincian & bukti di Portal Mitra → Setoran.`,
    tag: `partner-payout:${settlementNo}:${amount}`,
  });
}

export async function voidPartnerPayout(payoutId: string, reason: string, garage: GarageSession) {
  assertOwner(garage, "Membatalkan pembayaran mitra");
  if (!reason.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan wajib diisi.");
  const db = getDb();
  const [payout] = await db.select().from(partnerPayouts).where(eq(partnerPayouts.id, payoutId)).limit(1);
  if (!payout || payout.status === "void") throw new PartnerHubError("PAYOUT_NOT_FOUND", "Pembayaran tidak ditemukan.", 404);
  await loadSettlement(db, payout.settlementId, garage.profile.outlet.id);
  return db.transaction(async (tx) => {
    await tx.update(partnerPayouts).set({ status: "void", voidReason: reason.trim() }).where(eq(partnerPayouts.id, payoutId));
    // Buku kas: uang yang sudah tercatat keluar dari rekening dikembalikan dengan baris pembalik (riwayat tidak diubah).
    const [posted] = await tx
      .select()
      .from(cashLedgerEntries)
      .where(and(eq(cashLedgerEntries.sourceType, "partner_payout"), eq(cashLedgerEntries.sourceId, payoutId)))
      .limit(1);
    if (posted) {
      const [already] = await tx.select({ id: cashLedgerEntries.id }).from(cashLedgerEntries).where(eq(cashLedgerEntries.reversesId, posted.id)).limit(1);
      if (!already) {
        await postAccountCash(tx, {
          from: "external",
          to: posted.fromAccount as CashAccount,
          amount: posted.amount,
          outletId: posted.outletId,
          sourceType: "partner_payout_void",
          sourceId: payoutId,
          sourceRef: posted.sourceRef,
          reversesId: posted.id,
          actorUserId: garage.user.id,
          note: reason.trim(),
          idempotencyKey: `partner_payout_void:${payoutId}`,
        });
      }
    }
    const state = await refreshSettlementPaid(tx, payout.settlementId);
    if (state.status !== "paid") {
      const [s] = await tx.select({ no: partnerSettlements.settlementNo }).from(partnerSettlements).where(eq(partnerSettlements.id, payout.settlementId)).limit(1);
      await tx.update(expenses).set({ status: "recorded" }).where(eq(expenses.sourceDoc, `PSET:${s.no}`));
    }
    await logEvent(tx, { partnerId: payout.partnerId, kind: "payout_void", subjectId: payoutId, fromStatus: payout.status, toStatus: "void", reason, actor: staffActor(garage) });
    return state;
  });
}

/** Penyesuaian manual (diskon ditanggung mitra, koreksi, sengketa) — Owner/Manajer, selalu dengan alasan. */
export async function createPartnerAdjustment(
  input: { partnerId: string; kind: "discount_partner" | "correction" | "dispute"; salesDelta: number; liabilityDelta: number; qty?: number; reason: string; orderLineId?: string | null },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage, "Mencatat penyesuaian mitra");
  if (!input.reason.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan penyesuaian wajib diisi.");
  if (![input.salesDelta, input.liabilityDelta].every(Number.isInteger)) throw new PartnerHubError("INVALID_AMOUNT", "Nominal harus rupiah bulat.");
  const db = getDb();
  const partner = await loadPartner(db, input.partnerId, garage.profile.outlet.id);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(partnerAdjustments)
      .values({
        partnerId: partner.id,
        outletId: partner.outletId,
        orderLineId: input.orderLineId ?? null,
        kind: input.kind,
        qty: input.qty ?? 0,
        salesDelta: input.salesDelta,
        liabilityDelta: input.liabilityDelta,
        reason: input.reason.trim(),
        // Owner langsung disetujui; Manajer menunggu Owner (dispute selalu menunggu).
        status: isOwner(garage) && input.kind !== "dispute" ? "approved" : "pending",
        createdBy: garage.user.id,
        approvedBy: isOwner(garage) && input.kind !== "dispute" ? garage.user.id : null,
      })
      .returning();
    await logEvent(tx, { partnerId: partner.id, kind: "adjustment_created", subjectId: row.id, toStatus: row.status, reason: input.reason, actor: staffActor(garage), metadata: { salesDelta: row.salesDelta, liabilityDelta: row.liabilityDelta } });
    return row;
  });
}

/** Penyesuaian mitra (Owner/Manajer): yang menunggu keputusan dulu, lalu 30 terbaru. */
export async function listPartnerAdjustments(garage: GarageSession, partnerId?: string) {
  assertOwnerOrManager(garage, "Melihat penyesuaian mitra");
  const rows = await getDb()
    .select({ adj: partnerAdjustments, partnerName: partners.name })
    .from(partnerAdjustments)
    .innerJoin(partners, eq(partnerAdjustments.partnerId, partners.id))
    .where(and(eq(partnerAdjustments.outletId, garage.profile.outlet.id), partnerId ? eq(partnerAdjustments.partnerId, partnerId) : undefined))
    .orderBy(desc(partnerAdjustments.createdAt))
    .limit(60);
  return rows
    .map(({ adj, partnerName }) => ({ id: adj.id, partnerId: adj.partnerId, partnerName, kind: adj.kind, qty: adj.qty, salesDelta: adj.salesDelta, liabilityDelta: adj.liabilityDelta, reason: adj.reason, status: adj.status, createdBy: adj.createdBy, createdAt: adj.createdAt }))
    .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"));
}

/** Payout milik outlet ini (untuk bukti transfer). */
export async function partnerPayoutForOutlet(id: string, garage: GarageSession) {
  assertOwnerOrManager(garage, "Mengelola bukti transfer mitra");
  const [row] = await getDb()
    .select({ payout: partnerPayouts, outletId: partners.outletId })
    .from(partnerPayouts)
    .innerJoin(partners, eq(partnerPayouts.partnerId, partners.id))
    .where(eq(partnerPayouts.id, id))
    .limit(1);
  if (!row || row.outletId !== garage.profile.outlet.id) throw new PartnerHubError("PAYOUT_NOT_FOUND", "Pembayaran tidak ditemukan.", 404);
  return row.payout;
}

export async function setPartnerPayoutProof(id: string, relativePath: string, garage: GarageSession) {
  const payout = await partnerPayoutForOutlet(id, garage);
  if (payout.status === "void") throw new PartnerHubError("INVALID_STATUS", "Pembayaran yang dibatalkan tidak bisa diberi bukti.", 409);
  const db = getDb();
  return db.transaction(async (tx) => {
    await tx.update(partnerPayouts).set({ proofUrl: relativePath }).where(eq(partnerPayouts.id, id));
    await logEvent(tx, { partnerId: payout.partnerId, kind: "payout_proof", subjectId: payout.reference, actor: staffActor(garage) });
    return { id, hasProof: true };
  });
}

export async function decidePartnerAdjustment(id: string, approve: boolean, garage: GarageSession) {
  assertOwner(garage, "Memutuskan penyesuaian mitra");
  const db = getDb();
  const [row] = await db.select().from(partnerAdjustments).where(eq(partnerAdjustments.id, id)).limit(1);
  if (!row || row.outletId !== garage.profile.outlet.id) throw new PartnerHubError("ADJUSTMENT_NOT_FOUND", "Penyesuaian tidak ditemukan.", 404);
  if (row.status !== "pending") throw new PartnerHubError("INVALID_STATUS", "Penyesuaian sudah diputuskan.", 409);
  return db.transaction(async (tx) => {
    await tx.update(partnerAdjustments).set({ status: approve ? "approved" : "rejected", approvedBy: garage.user.id }).where(eq(partnerAdjustments.id, id));
    await logEvent(tx, { partnerId: row.partnerId, kind: "adjustment_decided", subjectId: id, fromStatus: "pending", toStatus: approve ? "approved" : "rejected", actor: staffActor(garage) });
    return { id, status: approve ? "approved" : "rejected" };
  });
}

// ─── Laporan untuk Portal Mitra ──────────────────────────────────────────────

export async function partnerPortalOverview(session: PartnerSession) {
  const db = getDb();
  const now = new Date();
  const dayStart = new Date(Math.floor((now.getTime() + 7 * 3_600_000) / 86_400_000) * 86_400_000 - 7 * 3_600_000);
  const [products, active, today, settlements] = await Promise.all([
    // Harga setor (HPP) varian milik mitra sendiri: sama dengan yang tampil di Keuangan mitra; dipakai formulir pengajuan harga.
    listPartnerProducts(session.partner.id, { outletId: session.partner.outletId, showCost: true }),
    listTicketsForPartner(session.partner.id, "active"),
    partnerFinanceSummary(session.partner.id, session.partner.outletId, dayStart, new Date(now.getTime() + 60_000)),
    db
      .select({ id: partnerSettlements.id, settlementNo: partnerSettlements.settlementNo, status: partnerSettlements.status, liabilityTotal: partnerSettlements.liabilityTotal, paidAmount: partnerSettlements.paidAmount, periodFrom: partnerSettlements.periodFrom, periodTo: partnerSettlements.periodTo, pendingAmount: sql<number>`coalesce((select sum(pp.amount) from partner_payouts pp where pp.settlement_id = "partner_settlements"."id" and pp.status = 'recorded'), 0)::int` })
      .from(partnerSettlements)
      .where(and(eq(partnerSettlements.partnerId, session.partner.id), ne(partnerSettlements.status, "cancelled")))
      .orderBy(desc(partnerSettlements.createdAt))
      .limit(20),
  ]);
  const unpaid = settlements.filter((s) => ["approved", "partially_paid"].includes(s.status)).reduce((sum, s) => sum + (s.liabilityTotal - s.paidAmount), 0);
  // Profil & transfer milik mitra sendiri: jam last order, titik serah-terima, rekening (disamarkan), riwayat transfer.
  const [profileRow] = await db.select().from(partners).where(eq(partners.id, session.partner.id)).limit(1);
  const [bank] = await db
    .select()
    .from(partnerBankAccounts)
    .where(and(eq(partnerBankAccounts.partnerId, session.partner.id), eq(partnerBankAccounts.status, "verified")))
    .limit(1);
  const payouts = await db
    .select({
      id: partnerPayouts.id,
      amount: partnerPayouts.amount,
      reference: partnerPayouts.reference,
      status: partnerPayouts.status,
      paidAt: partnerPayouts.paidAt,
      hasProof: sql<boolean>`${partnerPayouts.proofUrl} is not null`,
      settlementNo: partnerSettlements.settlementNo,
    })
    .from(partnerPayouts)
    .innerJoin(partnerSettlements, eq(partnerPayouts.settlementId, partnerSettlements.id))
    .where(and(eq(partnerPayouts.partnerId, session.partner.id), ne(partnerPayouts.status, "void")))
    .orderBy(desc(partnerPayouts.paidAt))
    .limit(20);
  return {
    profile: profileRow
      ? {
          lastOrderByDay: profileRow.lastOrderByDay ?? {},
          handoverPoint: profileRow.handoverPoint,
          payoutSchedule: profileRow.payoutSchedule,
          terms: profileRow.terms,
          bank: bank ? { bankName: bank.bankName, accountName: bank.accountName, accountMasked: maskAccountNumber(bank.accountNumber) } : null,
        }
      : null,
    payouts,
    partner: session.partner,
    products,
    mustChangePin: Boolean(session.account.mustChangePin),
    activeTickets: active,
    // Dibatalkan Garage dalam 10 menit terakhir: tetap ditampilkan agar mitra berhenti membuat (push bisa tidak sampai).
    cancelledTickets: await listRecentlyCancelledTickets(session.partner.id, now),
    today: { qty: today.totalQty, gross: today.grossSales, liability: today.liabilityTotal, orders: today.orderCount },
    unpaid,
    settlements,
  };
}


// ─── PDF settlement (PRD 14) ─────────────────────────────────────────────────

/**
 * Terbitkan PDF settlement. FINAL hanya bila settlement sudah disetujui Owner; selain itu DRAFT.
 * Mitra hanya boleh mengunduh PDF resmi (audience "partner") miliknya sendiri yang FINAL.
 * Arsip: partner_reports (versi, checksum, jumlah baris). Isi direkonstruksi deterministik dari snapshot
 * settlement — dokumen yang isinya sama menghasilkan checksum sama dan tidak menambah versi.
 */
export async function generatePartnerReport(
  settlementId: string,
  input: { audience: "partner" | "internal"; outletId: string; partnerId?: string; generatedBy: string | null },
) {
  const { renderPartnerReportPdf } = await import("@/lib/partner-report-pdf");
  const db = getDb();
  const detail = await getPartnerSettlement(settlementId, { outletId: input.outletId, partnerId: input.partnerId });
  const s = detail.settlement;
  const final = ["approved", "partially_paid", "paid"].includes(s.status);
  if (input.partnerId && (!final || input.audience !== "partner")) {
    throw new PartnerHubError("REPORT_NOT_READY", "Laporan resmi tersedia setelah settlement disetujui Owner.", 409);
  }
  // Rekonsiliasi wajib Rp0: Σ baris = total settlement (PRD 16.3 #7).
  const sumLiability = detail.lines.reduce((sum, line) => sum + line.liability, 0);
  const sumSales = detail.lines.reduce((sum, line) => sum + line.sales, 0);
  if (sumLiability !== s.liabilityTotal || sumSales !== s.grossSales + s.salesAdjustments) {
    throw new PartnerHubError("LEDGER_MISMATCH", "Total baris tidak sama dengan total settlement. Laporan ditahan untuk diperiksa.", 409);
  }
  const { outlets, user } = await import("@/db/schema");
  const [outlet] = await db.select({ name: outlets.name }).from(outlets).where(eq(outlets.id, s.outletId)).limit(1);
  const [approver] = s.approvedBy ? await db.select({ name: user.name }).from(user).where(eq(user.id, s.approvedBy)).limit(1) : [];
  const existing = await db
    .select()
    .from(partnerReports)
    .where(and(eq(partnerReports.settlementId, s.id), eq(partnerReports.audience, input.audience)))
    .orderBy(desc(partnerReports.version));
  const kind = final ? "final" : "draft";
  const build = (version: number) =>
    renderPartnerReportPdf({
      reportNo: `RPT-${s.settlementNo}-${input.audience === "partner" ? "P" : "I"}`,
      version,
      kind,
      audience: input.audience,
      generatedAt: s.approvedAt ?? s.createdAt,
      outletName: outlet?.name ?? "Garage Coffee",
      partner: { code: detail.partner.code, name: detail.partner.name, productKind: detail.partner.productKind, address: detail.partner.address },
      settlement: { ...s, approvedByName: approver?.name ?? null },
      lines: detail.lines,
      payouts: detail.payouts.filter((p) => p.status !== "void").map((p) => ({ ...p, paidAt: new Date(p.paidAt) })),
    });
  const latest = existing[0];
  let pdf = await build(latest ? latest.version : 1);
  if (latest && latest.checksum === pdf.sha256 && latest.kind === kind) {
    return { buffer: pdf.buffer, report: latest, fileName: `${latest.reportNo}-v${latest.version}.pdf` };
  }
  const version = latest ? latest.version + 1 : 1;
  if (latest) pdf = await build(version);
  const reportNo = `RPT-${s.settlementNo}-${input.audience === "partner" ? "P" : "I"}V${String(version).padStart(2, "0")}`;
  const [report] = await db
    .insert(partnerReports)
    .values({
      reportNo,
      settlementId: s.id,
      partnerId: s.partnerId,
      audience: input.audience,
      kind,
      version,
      checksum: pdf.sha256,
      totalLines: detail.lines.length,
      // Tidak menyimpan file: PDF direkonstruksi dari snapshot settlement; checksum membuktikan keasliannya.
      filePath: `regen:${s.id}:${input.audience}:v${version}`,
      generatedBy: input.generatedBy,
    })
    .returning();
  await logEvent(db, { partnerId: s.partnerId, kind: "report_generated", subjectId: reportNo, toStatus: kind, actor: { type: input.partnerId ? "partner" : "staff", id: input.generatedBy, name: input.generatedBy ?? "-" }, metadata: { checksum: pdf.sha256, lines: detail.lines.length } });
  return { buffer: pdf.buffer, report, fileName: `${reportNo}.pdf` };
}

// ─── Pengaturan produk mitra (Owner/Manajer) ─────────────────────────────────

/**
 * Data tampilan produk mitra: nama, kategori, foto, deskripsi, tampil di menu digital. Tidak menyentuh harga/HPP
 * (itu lewat `setPartnerProductPrice`, Owner + alasan + riwayat). Menu digital tetap hanya LIHAT (DEC-14).
 */
export async function updatePartnerProductSettings(
  linkId: string,
  input: { name?: string; category?: string; imageUrl?: string | null; description?: string | null; showInDigitalMenu?: boolean },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage, "Mengubah pengaturan produk mitra");
  const db = getDb();
  const [link] = await db.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, linkId)).limit(1);
  if (!link) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk mitra tidak ditemukan.", 404);
  await loadPartner(db, link.partnerId, garage.profile.outlet.id);
  const [before] = await db
    .select({ name: menuItems.name, category: menuItems.category, imageUrl: menuItems.imageUrl, description: menuItems.description, showInDigitalMenu: menuItems.showInDigitalMenu })
    .from(menuItems)
    .where(eq(menuItems.id, link.menuItemId))
    .limit(1);
  const patch: Partial<typeof menuItems.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    if (input.name.trim().length < 2) throw new PartnerHubError("INVALID_NAME", "Nama produk minimal 2 huruf.");
    patch.name = input.name.trim();
  }
  if (input.category !== undefined) {
    if (input.category.trim().length < 2) throw new PartnerHubError("INVALID_CATEGORY", "Kategori minimal 2 huruf.");
    patch.category = input.category.trim();
    patch.section = input.category.trim();
  }
  if (input.imageUrl !== undefined) {
    const url = input.imageUrl?.trim() || null;
    if (url && !/^(https:\/\/|\/)/.test(url)) throw new PartnerHubError("INVALID_IMAGE", "Foto harus alamat https:// atau path /garage-uploads/….");
    patch.imageUrl = url;
  }
  if (input.description !== undefined) patch.description = input.description?.trim() || null;
  if (input.showInDigitalMenu !== undefined) patch.showInDigitalMenu = input.showInDigitalMenu;
  return db.transaction(async (tx) => {
    await tx.update(menuItems).set(patch).where(eq(menuItems.id, link.menuItemId));
    await logEvent(tx, { partnerId: link.partnerId, kind: "product_settings", subjectId: linkId, actor: staffActor(garage), metadata: { before, after: input } });
    return { linkId, ...input };
  });
}

/**
 * Aturan harga per mitra (mis. Dimsum: harga jual = HPP + Rp3.000, PRD 05.2). Owner saja; dicatat sebagai
 * perubahan harga biasa (riwayat + alasan) dan hanya berlaku untuk transaksi berikutnya.
 */
export async function applyPartnerMarginRule(partnerId: string, input: { margin: number; reason: string }, garage: GarageSession) {
  assertOwner(garage, "Menerapkan aturan harga mitra");
  if (!Number.isInteger(input.margin) || input.margin < 0 || input.margin > 1_000_000) throw new PartnerHubError("INVALID_MARGIN", "Laba per unit harus rupiah bulat 0–1.000.000.");
  if (!input.reason.trim()) throw new PartnerHubError("REASON_REQUIRED", "Alasan wajib diisi.");
  const products = await listPartnerProducts(partnerId, { outletId: garage.profile.outlet.id, showCost: true });
  let changed = 0;
  for (const product of products) {
    for (const variant of product.variants) {
      const cost = variant.unitCost ?? 0;
      const sellPrice = cost + input.margin;
      if (sellPrice === variant.sellPrice) continue;
      await setPartnerProductPrice(product.linkId, { variantId: variant.variantId, unitCost: cost, sellPrice, reason: `Aturan harga: HPP + ${input.margin} · ${input.reason.trim()}` }, garage);
      changed += 1;
    }
  }
  return { partnerId, margin: input.margin, changed };
}

// ─── Impor katalog awal PRD 05 ───────────────────────────────────────────────

/**
 * Impor sekali (idempoten) mitra Es Krim Pokat Au & Dimsum dari PRD 05. Mitra baru berstatus DRAFT, produk NONAKTIF:
 * tidak ada yang bisa dijual sebelum Owner melengkapi syarat aktivasi & menyetujui tiap produk. Kode yang sudah ada dilewati.
 */
export async function importPrdPartnerCatalog(garage: GarageSession) {
  assertOwner(garage, "Mengimpor katalog mitra");
  const { PRD_PARTNER_CATALOG } = await import("@/lib/partner-hub-catalog");
  const db = getDb();
  const report: Array<{ partner: string; created: boolean; productsCreated: string[]; productsSkipped: string[] }> = [];
  for (const entry of PRD_PARTNER_CATALOG) {
    const [existing] = await db.select().from(partners).where(eq(partners.code, entry.code)).limit(1);
    if (existing && existing.outletId !== garage.profile.outlet.id) {
      throw new PartnerHubError("PARTNER_CODE_TAKEN", `Kode mitra ${entry.code} sudah dipakai outlet lain.`, 409);
    }
    const partner =
      existing ??
      (await createPartner(
        {
          code: entry.code,
          name: entry.name,
          phone: entry.phone,
          address: entry.address,
          productKind: entry.productKind,
          payoutSchedule: entry.payoutSchedule,
          lastOrderByDay: entry.lastOrderByDay,
          terms: entry.terms,
        },
        garage,
      ));
    const productsCreated: string[] = [];
    const productsSkipped: string[] = [];
    for (const product of entry.products) {
      const [taken] = await db.select({ id: partnerProductLinks.id }).from(partnerProductLinks).where(eq(partnerProductLinks.code, product.code)).limit(1);
      if (taken) {
        productsSkipped.push(product.code);
        continue;
      }
      await createPartnerProduct(
        partner.id,
        { code: product.code, name: product.name, category: entry.category, variants: [{ variantId: "reg", label: "Regular", unitCost: product.unitCost, sellPrice: product.sellPrice }] },
        garage,
      );
      productsCreated.push(product.code);
    }
    report.push({ partner: entry.name, created: !existing, productsCreated, productsSkipped });
  }
  return report;
}

// ─── Pendaftaran calon mitra (halaman publik /mitra) ─────────────────────────

export type PartnerApplicationInput = {
  businessName: string;
  ownerName: string;
  whatsapp: string;
  email?: string | null;
  city?: string | null;
  address?: string | null;
  productKind: string;
  instagram?: string | null;
  legality?: string[];
  products: Array<{ name: string; offerPrice: number; suggestedPrice?: number | null; note?: string | null }>;
  deliveryMode?: string | null;
  operatingHours?: string | null;
  message?: string | null;
};

/** Publik. Nomor WA yang sama hanya boleh punya satu pendaftaran aktif (baru/dihubungi) — anti spam & dobel. */
export async function submitPartnerApplication(input: PartnerApplicationInput) {
  const db = getDb();
  const whatsapp = normalizePhone(input.whatsapp);
  const [active] = await db
    .select({ applicationNo: partnerApplications.applicationNo })
    .from(partnerApplications)
    .where(and(eq(partnerApplications.whatsapp, whatsapp), inArray(partnerApplications.status, ["baru", "dihubungi"])))
    .limit(1);
  if (active) throw new PartnerHubError("APPLICATION_EXISTS", `Pendaftaran ${active.applicationNo} dengan nomor ini masih diproses. Tim Garage akan menghubungi Anda.`, 409);
  const now = new Date();
  const day = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(2, 10).replace(/-/g, "");
  const applicationNo = `MTR-${day}-${now.getTime().toString(36).toUpperCase().slice(-5)}`;
  const [row] = await db
    .insert(partnerApplications)
    .values({
      applicationNo,
      businessName: input.businessName.trim(),
      ownerName: input.ownerName.trim(),
      whatsapp,
      email: input.email?.trim() || null,
      city: input.city?.trim() || null,
      address: input.address?.trim() || null,
      productKind: input.productKind.trim(),
      instagram: input.instagram?.trim() || null,
      legality: input.legality ?? [],
      products: input.products.map((p) => ({ name: p.name.trim(), offerPrice: p.offerPrice, suggestedPrice: p.suggestedPrice ?? null, note: p.note?.trim() || null })),
      deliveryMode: input.deliveryMode?.trim() || null,
      operatingHours: input.operatingHours?.trim() || null,
      message: input.message?.trim() || null,
    })
    .returning({ id: partnerApplications.id, applicationNo: partnerApplications.applicationNo });
  try {
    const { notifyStaff } = await import("@/lib/staff-notifications");
    await notifyStaff({
      outletId: null,
      audience: "management",
      kind: "partner_application",
      severity: "info",
      title: `Pendaftar mitra baru: ${input.businessName.trim()}`,
      body: `${input.productKind.trim()} · ${input.products.length} produk ditawarkan`,
      url: "/partners?tab=applications",
      dedupKey: `partner_application:${row.id}`,
    });
  } catch {
    /* notifikasi tidak boleh menggagalkan pendaftaran */
  }
  return row;
}

export async function listPartnerApplications(garage: GarageSession) {
  assertOwnerOrManager(garage, "Melihat pendaftar mitra");
  return getDb().select().from(partnerApplications).orderBy(desc(partnerApplications.createdAt)).limit(200);
}

const APPLICATION_STATUSES = ["baru", "dihubungi", "diterima", "ditolak"] as const;

export async function updatePartnerApplication(id: string, input: { status?: string; reviewNote?: string | null }, garage: GarageSession) {
  assertOwnerOrManager(garage, "Meninjau pendaftar mitra");
  if (input.status && !(APPLICATION_STATUSES as readonly string[]).includes(input.status)) throw new PartnerHubError("INVALID_STATUS", "Status pendaftar tidak dikenal.");
  const db = getDb();
  const [row] = await db
    .update(partnerApplications)
    .set({
      ...(input.status ? { status: input.status } : {}),
      ...(input.reviewNote !== undefined ? { reviewNote: input.reviewNote?.trim() || null } : {}),
      reviewedBy: garage.user.id,
      reviewedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(partnerApplications.id, id))
    .returning();
  if (!row) throw new PartnerHubError("APPLICATION_NOT_FOUND", "Pendaftar tidak ditemukan.", 404);
  return row;
}

/**
 * Jadikan pendaftar sebagai mitra DRAFT di outlet ini + produk usulan sebagai produk NONAKTIF
 * (HPP = harga penawaran; harga jual = usulan, atau HPP + margin bila kosong). Aktivasi tetap lewat alur biasa.
 */
export async function convertPartnerApplication(id: string, input: { code: string; margin: number; category: string }, garage: GarageSession) {
  assertOwner(garage, "Menerima pendaftar sebagai mitra");
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(code)) throw new PartnerHubError("INVALID_CODE", "Kode mitra 2–8 huruf/angka (mis. DSM).");
  // Satu transaksi: mitra, semua produk, dan status pendaftar — gagal di tengah (mis. kode produk bentrok) = tidak ada
  // sisa mitra setengah jadi, jadi konversi bisa diulang dengan aman. Baris pendaftar dikunci (anti konversi ganda).
  return getDb().transaction(async (tx) => {
    const [app] = await tx.select().from(partnerApplications).where(eq(partnerApplications.id, id)).for("update").limit(1);
    if (!app) throw new PartnerHubError("APPLICATION_NOT_FOUND", "Pendaftar tidak ditemukan.", 404);
    if (app.partnerId) throw new PartnerHubError("ALREADY_CONVERTED", "Pendaftar ini sudah dijadikan mitra.", 409);
    const partner = await createPartner(
      {
        code,
        name: app.businessName,
        picName: app.ownerName,
        phone: app.whatsapp,
        address: [app.address, app.city].filter(Boolean).join(", ") || null,
        productKind: app.productKind,
        terms: `Dari pendaftaran ${app.applicationNo}. Harga awal = penawaran mitra; konfirmasi sebelum aktivasi.`,
      },
      garage,
      tx,
    );
    let index = 0;
    for (const product of app.products) {
      index += 1;
      const sellPrice = product.suggestedPrice && product.suggestedPrice >= product.offerPrice ? product.suggestedPrice : product.offerPrice + input.margin;
      await createPartnerProduct(
        partner.id,
        {
          code: `${code}-${String(index).padStart(3, "0")}`,
          name: product.name,
          category: input.category.trim() || app.productKind,
          description: product.note,
          variants: [{ variantId: "reg", label: "Regular", unitCost: product.offerPrice, sellPrice }],
        },
        garage,
        tx,
      );
    }
    await tx
      .update(partnerApplications)
      .set({ status: "diterima", partnerId: partner.id, reviewedBy: garage.user.id, reviewedAt: new Date(), updatedAt: new Date() })
      .where(eq(partnerApplications.id, id));
    return { partnerId: partner.id, code, products: app.products.length };
  });
}

// ─── Pengajuan harga dari mitra (P2) ─────────────────────────────────────────
// Mitra mengusulkan harga setor (HPP) baru per varian; harga master tidak berubah sampai Owner menyetujui.
// Persetujuan menulis lewat applyPartnerPrice (histori harga yang sama dengan ubah harga manual Owner).

function proposalNo(now = new Date()) {
  const ymd = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(2, 10).replace(/-/g, "");
  return `PRC-${ymd}-${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

export async function submitPartnerPriceProposal(
  session: PartnerSession,
  input: { linkId: string; variantId: string; proposedUnitCost: number; suggestedSellPrice?: number | null; reason: string },
) {
  const db = getDb();
  const [row] = await db
    .select({ link: partnerProductLinks, variant: menuVariants, itemName: menuItems.name })
    .from(partnerProductLinks)
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .innerJoin(menuVariants, and(eq(menuVariants.itemId, menuItems.id), eq(menuVariants.variantId, input.variantId)))
    .where(and(eq(partnerProductLinks.id, input.linkId), eq(partnerProductLinks.partnerId, session.partner.id)))
    .limit(1);
  // 404 juga untuk produk mitra lain: tidak membocorkan keberadaannya.
  if (!row) throw new PartnerHubError("PRODUCT_NOT_FOUND", "Produk tidak ditemukan.", 404);
  const blocked = priceProposalBlockReason({
    currentUnitCost: row.variant.baseCost,
    currentSellPrice: row.variant.price,
    proposedUnitCost: input.proposedUnitCost,
    suggestedSellPrice: input.suggestedSellPrice ?? null,
    reason: input.reason,
  });
  if (blocked) throw new PartnerHubError("INVALID_PROPOSAL", blocked);
  const created = await db.transaction(async (tx) => {
    const [pending] = await tx
      .select({ id: partnerPriceProposals.id })
      .from(partnerPriceProposals)
      .where(and(eq(partnerPriceProposals.linkId, input.linkId), eq(partnerPriceProposals.variantId, input.variantId), eq(partnerPriceProposals.status, "pending")))
      .limit(1);
    if (pending) throw new PartnerHubError("PROPOSAL_PENDING", "Masih ada pengajuan harga untuk varian ini yang menunggu Owner. Batalkan dulu bila ingin mengubah.", 409);
    const [proposal] = await tx
      .insert(partnerPriceProposals)
      .values({
        proposalNo: proposalNo(),
        partnerId: session.partner.id,
        linkId: input.linkId,
        variantId: input.variantId,
        currentUnitCost: row.variant.baseCost,
        currentSellPrice: row.variant.price,
        proposedUnitCost: input.proposedUnitCost,
        suggestedSellPrice: input.suggestedSellPrice ?? null,
        reason: input.reason.trim(),
        createdBy: session.account.id,
      })
      .returning();
    await logEvent(tx, {
      partnerId: session.partner.id,
      kind: "price_proposal_submitted",
      subjectId: proposal.proposalNo,
      toStatus: "pending",
      reason: proposal.reason,
      actor: partnerActor(session),
      metadata: { linkId: input.linkId, variantId: input.variantId, from: row.variant.baseCost, to: input.proposedUnitCost },
    });
    return proposal;
  });
  try {
    const { notifyStaff } = await import("@/lib/staff-notifications");
    await notifyStaff({
      outletId: session.partner.outletId,
      audience: "management",
      kind: "partner_price_proposal",
      severity: "info",
      title: `${session.partner.name} mengajukan harga baru`,
      body: `${row.itemName} (${row.variant.label}): ${rupiahText(row.variant.baseCost)} → ${rupiahText(input.proposedUnitCost)}`,
      url: "/partners?tab=manage",
      dedupKey: `partner_price_proposal:${created.id}`,
    });
  } catch {
    /* notifikasi tidak boleh menggagalkan pengajuan */
  }
  return created;
}

export async function cancelPartnerPriceProposal(session: PartnerSession, id: string) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(partnerPriceProposals)
      .where(and(eq(partnerPriceProposals.id, id), eq(partnerPriceProposals.partnerId, session.partner.id)))
      .for("update")
      .limit(1);
    if (!row) throw new PartnerHubError("PROPOSAL_NOT_FOUND", "Pengajuan tidak ditemukan.", 404);
    if (row.status !== "pending") throw new PartnerHubError("INVALID_STATUS", "Pengajuan sudah diputuskan.", 409);
    await tx.update(partnerPriceProposals).set({ status: "cancelled", updatedAt: new Date() }).where(eq(partnerPriceProposals.id, id));
    await logEvent(tx, { partnerId: row.partnerId, kind: "price_proposal_cancelled", subjectId: row.proposalNo, fromStatus: "pending", toStatus: "cancelled", actor: partnerActor(session) });
    return { id, status: "cancelled" as const };
  });
}

/**
 * Daftar pengajuan. Mitra (partnerId dari sesi) melihat miliknya sendiri; staf Owner/Manajer per outlet.
 * Dampak margin Garage hanya dihitung untuk staf (`withImpact`).
 */
export async function listPartnerPriceProposals(viewer: { outletId: string; partnerId?: string; status?: string; withImpact: boolean; limit?: number }) {
  const db = getDb();
  const conditions = [eq(partners.outletId, viewer.outletId)];
  if (viewer.partnerId) conditions.push(eq(partnerPriceProposals.partnerId, viewer.partnerId));
  if (viewer.status) conditions.push(eq(partnerPriceProposals.status, viewer.status));
  const rows = await db
    .select({ proposal: partnerPriceProposals, partnerName: partners.name, itemName: menuItems.name, variantLabel: menuVariants.label, variantPrice: menuVariants.price, variantCost: menuVariants.baseCost })
    .from(partnerPriceProposals)
    .innerJoin(partners, eq(partnerPriceProposals.partnerId, partners.id))
    .innerJoin(partnerProductLinks, eq(partnerPriceProposals.linkId, partnerProductLinks.id))
    .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
    .leftJoin(menuVariants, and(eq(menuVariants.itemId, menuItems.id), eq(menuVariants.variantId, partnerPriceProposals.variantId)))
    .where(and(...conditions))
    .orderBy(sql`case when ${partnerPriceProposals.status} = 'pending' then 0 else 1 end`, desc(partnerPriceProposals.createdAt))
    .limit(viewer.limit ?? 100);
  return rows.map(({ proposal: p, partnerName, itemName, variantLabel, variantPrice, variantCost }) => {
    const defaultSell = defaultApprovedSellPrice({
      currentUnitCost: variantCost ?? p.currentUnitCost,
      currentSellPrice: variantPrice ?? p.currentSellPrice,
      proposedUnitCost: p.proposedUnitCost,
      suggestedSellPrice: p.suggestedSellPrice,
    });
    return {
      id: p.id,
      proposalNo: p.proposalNo,
      partnerId: p.partnerId,
      partnerName,
      linkId: p.linkId,
      variantId: p.variantId,
      itemName,
      variantLabel: variantLabel ?? p.variantId,
      currentUnitCost: p.currentUnitCost,
      currentSellPrice: p.currentSellPrice,
      proposedUnitCost: p.proposedUnitCost,
      suggestedSellPrice: p.suggestedSellPrice,
      reason: p.reason,
      status: p.status,
      statusLabel: PRICE_PROPOSAL_STATUS_LABEL[p.status] ?? p.status,
      decidedUnitCost: p.decidedUnitCost,
      decidedSellPrice: p.decidedSellPrice,
      decisionNote: p.decisionNote,
      decidedAt: p.decidedAt,
      createdAt: p.createdAt,
      // Harga master berubah sejak diajukan (mis. Owner sudah mengubah manual) → Owner perlu cek ulang.
      masterChanged: variantCost != null && (variantCost !== p.currentUnitCost || variantPrice !== p.currentSellPrice),
      ...(viewer.withImpact && p.status === "pending"
        ? {
            defaultSellPrice: defaultSell,
            impact: priceProposalImpact({ currentUnitCost: variantCost ?? p.currentUnitCost, currentSellPrice: variantPrice ?? p.currentSellPrice, proposedUnitCost: p.proposedUnitCost, sellPrice: defaultSell }),
          }
        : {}),
    };
  });
}

/**
 * Owner memutuskan pengajuan harga. Setuju = harga master berubah (histori harga + event) dalam transaksi yang sama;
 * Owner boleh menyesuaikan HPP & harga jual final. Tolak wajib alasan. Order lama tidak berubah (snapshot).
 */
export async function decidePartnerPriceProposal(
  id: string,
  input: { approve: boolean; unitCost?: number | null; sellPrice?: number | null; note?: string | null },
  garage: GarageSession,
) {
  assertOwner(garage, "Memutuskan pengajuan harga mitra");
  const note = input.note?.trim() || null;
  if (!input.approve && !note) throw new PartnerHubError("REASON_REQUIRED", "Alasan penolakan wajib diisi agar mitra tahu.");
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(partnerPriceProposals).where(eq(partnerPriceProposals.id, id)).for("update").limit(1);
    if (!row) throw new PartnerHubError("PROPOSAL_NOT_FOUND", "Pengajuan tidak ditemukan.", 404);
    const partner = await loadPartner(tx, row.partnerId, garage.profile.outlet.id);
    if (row.status !== "pending") throw new PartnerHubError("INVALID_STATUS", "Pengajuan sudah diputuskan.", 409);
    const now = new Date();
    if (!input.approve) {
      await tx
        .update(partnerPriceProposals)
        .set({ status: "rejected", decisionNote: note, decidedBy: garage.user.id, decidedAt: now, updatedAt: now })
        .where(eq(partnerPriceProposals.id, id));
      await logEvent(tx, { partnerId: row.partnerId, kind: "price_proposal_rejected", subjectId: row.proposalNo, fromStatus: "pending", toStatus: "rejected", reason: note, actor: staffActor(garage) });
      return { row, partner, status: "rejected" as const, unitCost: null, sellPrice: null };
    }
    const [link] = await tx.select().from(partnerProductLinks).where(eq(partnerProductLinks.id, row.linkId)).limit(1);
    const [variant] = link
      ? await tx.select().from(menuVariants).where(and(eq(menuVariants.itemId, link.menuItemId), eq(menuVariants.variantId, row.variantId))).limit(1)
      : [];
    if (!link || !variant) throw new PartnerHubError("VARIANT_NOT_FOUND", "Varian produk sudah tidak ada.", 404);
    const unitCost = input.unitCost ?? row.proposedUnitCost;
    const sellPrice =
      input.sellPrice ??
      defaultApprovedSellPrice({ currentUnitCost: variant.baseCost, currentSellPrice: variant.price, proposedUnitCost: unitCost, suggestedSellPrice: row.suggestedSellPrice });
    assertPrices([{ variantId: row.variantId, label: variant.label, unitCost, sellPrice }]);
    const history = await applyPartnerPrice(
      tx,
      link,
      { variantId: row.variantId, unitCost, sellPrice, reason: `Pengajuan ${row.proposalNo}: ${note ?? row.reason}`, metadata: { proposalNo: row.proposalNo } },
      garage,
    );
    await tx
      .update(partnerPriceProposals)
      .set({ status: "approved", decidedUnitCost: unitCost, decidedSellPrice: sellPrice, decisionNote: note, decidedBy: garage.user.id, decidedAt: now, priceHistoryId: history.id, updatedAt: now })
      .where(eq(partnerPriceProposals.id, id));
    await logEvent(tx, {
      partnerId: row.partnerId,
      kind: "price_proposal_approved",
      subjectId: row.proposalNo,
      fromStatus: "pending",
      toStatus: "approved",
      reason: note,
      actor: staffActor(garage),
      metadata: { unitCost, sellPrice, proposedUnitCost: row.proposedUnitCost },
    });
    return { row, partner, status: "approved" as const, unitCost, sellPrice };
  });
  await pushToPartner(result.row.partnerId, {
    title: result.status === "approved" ? "Pengajuan harga disetujui" : "Pengajuan harga ditolak",
    body:
      result.status === "approved"
        ? `${result.row.proposalNo}: harga setor baru ${rupiahText(result.unitCost!)} berlaku mulai sekarang.`
        : `${result.row.proposalNo}: ${note ?? ""}`.slice(0, 180),
    tag: `price-proposal-${result.row.id}`,
  });
  return { id, status: result.status, unitCost: result.unitCost, sellPrice: result.sellPrice };
}

// ─── Rapor kinerja & kesehatan mitra (P1 monitoring / P2 analitik) ───────────

type PerformanceSettings = { acceptSlaMinutes: number; prepTargetMinutes: number; pickupSlaMinutes?: number };

async function partnerTicketsInPeriod(db: DbLike, partnerId: string, from: Date, to: Date) {
  return db
    .select({
      status: kitchenTickets.status,
      createdAt: kitchenTickets.createdAt,
      acceptedAt: kitchenTickets.acceptedAt,
      readyAt: kitchenTickets.readyAt,
      handoverAt: kitchenTickets.handoverAt,
      deliveredAt: kitchenTickets.deliveredAt,
      claimedAt: kitchenTickets.claimedAt,
      rejectReason: kitchenTickets.issueReason,
    })
    .from(kitchenTickets)
    .where(and(eq(kitchenTickets.partnerId, partnerId), gte(kitchenTickets.createdAt, from), lt(kitchenTickets.createdAt, to)))
    .limit(20_000);
}

/** Rapor kinerja satu mitra pada periode. `outletId` membatasi akses staf; mitra memanggil dengan outlet sesinya. */
export async function partnerPerformanceReport(partnerId: string, outletId: string, from: Date, to: Date, settings: PerformanceSettings) {
  const db = getDb();
  const partner = await loadPartner(db, partnerId, outletId);
  const [tickets, finance] = await Promise.all([partnerTicketsInPeriod(db, partner.id, from, to), partnerFinanceLines(partner.id, outletId, from, to)]);
  const performance = partnerPerformance(tickets, settings);
  const bestSellers = partnerBestSellers(finance).slice(0, 5).map(({ itemName, variantLabel, qty, gross }) => ({ itemName, variantLabel, qty, gross }));
  return {
    partner: { id: partner.id, name: partner.name, code: partner.code },
    period: { from, to },
    settings,
    ...performance,
    bestSellers,
  };
}

/** Peringatan kesehatan semua mitra outlet (Owner/Manajer) — hanya baca, setiap butir bisa ditindaklanjuti. */
export async function partnerHealthForOutlet(garage: GarageSession, options: { acceptSlaMinutes: number; heartbeatMinutes?: number }) {
  assertOwnerOrManager(garage, "Melihat kesehatan mitra");
  const db = getDb();
  const outletId = garage.profile.outlet.id;
  const list = await db
    .select()
    .from(partners)
    .where(and(eq(partners.outletId, outletId), inArray(partners.status, ["aktif", "dibekukan"])))
    .orderBy(asc(partners.name));
  if (!list.length) return [];
  const ids = list.map((p) => p.id);
  const [products, tickets, proposals, adjustments, settlements, banks, accounts] = await Promise.all([
    db
      .select({
        partnerId: partnerProductLinks.partnerId,
        name: menuItems.name,
        active: partnerProductLinks.active,
        stock: menuItems.stock,
        // Belum pernah diubah mitra → hitung sejak produk disetujui/dibuat (bukan dianggap basi).
        availabilityUpdatedAt: sql<Date>`coalesce(${partnerProductLinks.availabilityUpdatedAt}, ${partnerProductLinks.approvedAt}, ${partnerProductLinks.createdAt})`,
      })
      .from(partnerProductLinks)
      .innerJoin(menuItems, eq(partnerProductLinks.menuItemId, menuItems.id))
      .where(inArray(partnerProductLinks.partnerId, ids)),
    db
      .select({ partnerId: kitchenTickets.partnerId, ticketNo: kitchenTickets.ticketNo, status: kitchenTickets.status, createdAt: kitchenTickets.createdAt, acceptedAt: kitchenTickets.acceptedAt, readyAt: kitchenTickets.readyAt })
      .from(kitchenTickets)
      .where(and(inArray(kitchenTickets.partnerId, ids), inArray(kitchenTickets.status, ["queue", "cooking", "ready"]), gte(kitchenTickets.createdAt, new Date(Date.now() - 24 * 3_600_000)))),
    db
      .select({ partnerId: partnerPriceProposals.partnerId, n: sql<number>`count(*)::int` })
      .from(partnerPriceProposals)
      .where(and(inArray(partnerPriceProposals.partnerId, ids), eq(partnerPriceProposals.status, "pending")))
      .groupBy(partnerPriceProposals.partnerId),
    db
      .select({ partnerId: partnerAdjustments.partnerId, n: sql<number>`count(*)::int` })
      .from(partnerAdjustments)
      .where(and(inArray(partnerAdjustments.partnerId, ids), eq(partnerAdjustments.status, "pending")))
      .groupBy(partnerAdjustments.partnerId),
    db
      .select({ partnerId: partnerSettlements.partnerId, unpaid: sql<number>`coalesce(sum(${partnerSettlements.liabilityTotal} - ${partnerSettlements.paidAmount}), 0)::int` })
      .from(partnerSettlements)
      .where(and(inArray(partnerSettlements.partnerId, ids), inArray(partnerSettlements.status, ["approved", "partially_paid"])))
      .groupBy(partnerSettlements.partnerId),
    db
      .select({ partnerId: partnerBankAccounts.partnerId })
      .from(partnerBankAccounts)
      .where(and(inArray(partnerBankAccounts.partnerId, ids), eq(partnerBankAccounts.status, "verified"))),
    db
      .select({ partnerId: partnerAccounts.partnerId, n: sql<number>`count(*)::int` })
      .from(partnerAccounts)
      .where(and(inArray(partnerAccounts.partnerId, ids), eq(partnerAccounts.status, "active")))
      .groupBy(partnerAccounts.partnerId),
  ]);
  const count = (rows: Array<{ partnerId: string; n: number }>, id: string) => rows.find((r) => r.partnerId === id)?.n ?? 0;
  return list.map((partner) => {
    const operationalStatus = effectiveOperationalStatus({
      operationalStatus: partner.operationalStatus,
      operationalStatusAt: partner.operationalStatusAt,
      lastSeenAt: partner.lastSeenAt,
      heartbeatMinutes: options.heartbeatMinutes,
    });
    const alerts = partnerHealthAlerts(
      {
        partnerName: partner.name,
        partnerStatus: partner.status,
        operationalStatus,
        products: products.filter((p) => p.partnerId === partner.id).map((p) => ({ name: p.name, active: p.active, available: p.stock !== "sold_out", availabilityUpdatedAt: p.availabilityUpdatedAt })),
        activeTickets: tickets.filter((t) => t.partnerId === partner.id).map(({ partnerId: _p, ...t }) => t),
        pendingProposals: count(proposals, partner.id),
        pendingAdjustments: count(adjustments, partner.id),
        unpaidApproved: settlements.find((s) => s.partnerId === partner.id)?.unpaid ?? 0,
        hasVerifiedBank: banks.some((b) => b.partnerId === partner.id),
        portalAccounts: count(accounts, partner.id),
      },
      { acceptSlaMinutes: options.acceptSlaMinutes },
    );
    return { partnerId: partner.id, name: partner.name, code: partner.code, status: partner.status, operationalStatus, alerts };
  });
}
