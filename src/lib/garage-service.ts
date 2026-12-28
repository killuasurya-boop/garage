import { deliveryOutletScope, transitionDeliveryInTx } from "@/lib/delivery-workflow";
import { createHash, randomBytes, randomInt, randomUUID } from "crypto";
import { parseDigitalMenuMode } from "@/lib/digital-menu-mode";
import {
  DEFAULT_TABLE_ACCESS_MAX_HOURS,
  accessCodeMatches,
  accessSessionExpired,
  accessSessionExpiresAt,
  newAccessCode,
  normalizeAccessCode,
  signTableAccess,
  verifyTableAccess,
} from "@/lib/table-access";
import { DIGITAL_MENU_CASH_MESSAGE, digitalMenuActionBlock, digitalMenuVerificationError, isDigitalMenuOrderPayment, isDigitalMenuPaymentMethod, isExpiryRejection } from "@/lib/digital-menu-v3";

import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, not, notIlike, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { assertAgentMayWriteSettings, assertRoleMayWriteSettings } from "@/lib/agent-protected-settings";
import { releaseEventQuotaForOrder, resolveEventCheckoutCart } from "@/lib/event-menu-service";
import type { EventCartItem } from "@/lib/event-menu-types";

import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type StaffFeeRates,
} from "@/lib/garage-app-settings-types";
import {
  assertBusinessDaySettingsChange,
  businessDateKey,
  businessDayRange,
  businessDayStart,
  touchesBusinessDaySettings,
  type BusinessDayPolicy,
} from "@/lib/business-date";
import { loadBusinessDayPolicy } from "@/lib/business-date-policy";
import { denominationMismatches, isValidDenominationKey, sumDenominations } from "@/lib/cash-denominations";
import { canTransitionKitchenStatus } from "@/lib/garage-kitchen-status";
import { notifyStaff, resolveStaffNotifications } from "@/lib/staff-notifications";
import { paymentNoticeLabel } from "@/lib/payment-notice";
import { sendOrderPush } from "@/lib/web-push-sender";
import {
  buildTrackerSteps,
  DELIVERY_STATUSES,
  deliveryQuote,
  distanceKm,
  normalizeFulfillment,
  stationVerb,
  validLatLng,
  type DeliveryStatus,
} from "@/lib/garage-delivery-rules";
import {
  ALL_TABLE_NUMBERS,
  MAX_TABLE_FLOOR,
  MAX_TABLE_NUMBER,
  TABLE_NUMBER_RANGE_MESSAGE,
  defaultTableFloor,
  parseTableNumber,
  tableLabelFor,
  tableNumberFromLabel,
} from "@/lib/garage-tables";
import { floorForTable, floorLabel } from "@/lib/table-floor";
import { GARAGE_LOCATION } from "@/lib/garage-location";
import {
  type KitchenTargetGroup,
  kitchenTargetMinutes,
  applyRoundingMode,
  calculateBillingTotals,
  calculateOrderBilling,
  capVoucherDiscountBySettings,
  computeManualDiscountAmount,
  computeRefundSplit,
  manualDiscountNeedsApproval,
  orderTypeToChannel,
  qrPromoDiscount,
} from "@/lib/garage-billing";
import { VOUCHERS_RETIRED, VOUCHER_RETIRED_MESSAGE, assertVouchersAllowed } from "@/lib/voucher-policy";
import {
  canHandoverStation,
  canOperateStation,
  productionStationFor,
  isDirectHandoverMenu,
  normalizeProductionStation,
  productionStationLabel,
  type ProductionStation,
  splitOrderIdentity,
} from "@/lib/garage-production-rules";
import {
  cancelProductionForOrder,
  cancelProductionQuantities,
  insertProductionTicketItems,
  pendingBatchNosForTicket,
  ProductionBatchPendingError,
  syncProductionItemsForTicket,
  type ProductionMenuInfo,
} from "@/lib/garage-production-tickets";
import {
  assertPartnerItemsOrderable,
  createPartnerTicketsForOrder,
  loadPartnerLinks,
  movePartnerLineOnSplit,
  recordPartnerRefundAdjustment,
} from "@/lib/partner-hub-orders";
import { effectiveOperationalStatus, PARTNER_WEBSITE_TAG, partnerCardLabel, partnerServiceNote } from "@/lib/partner-hub-rules";
import {
  GarageOsThemeSaveError,
  isSavableGarageOsThemePreset,
} from "@/lib/garage-theme";
import { getDb } from "@/db";
import {
  getExpenseApprovalThreshold,
  getExpenseOwnerApprovalThreshold,
  getFinanceEngineSummary,
} from "@/lib/finance-control";
import { assertFinanceDayOpen } from "@/lib/finance-closing";
import {
  CASH_DRAWER_FIELD_LABELS,
  cashDrawerDelta,
  cashDrawerGroupOf,
  cashDrawerNeedsApproval,
  DEPOSIT_ACCOUNT_LABEL,
  DEPOSIT_ACCOUNTS,
  misfiledKasbonMessage,
  resolveCashDrawerCategory,
  type CashDrawerCategory,
  type DepositAccount,
} from "@/lib/cash-drawer";
import { isShiftCloseDepositMovement, summarizeShiftMovements } from "@/lib/shift-movement-totals";
import { waiterDepositOutcome } from "@/lib/waiter-cash";

export { DEFAULT_APP_SETTINGS, type AppSettings };

// Ambil tarif fee staf dari AppSettings (untuk diteruskan ke perhitungan earning).
function staffFeeRatesFromSettings(settings: AppSettings): StaffFeeRates {
  return {
    feeWaiterDeliveredPerItem: settings.feeWaiterDeliveredPerItem,
    feeKitchenReadyPerItem: settings.feeKitchenReadyPerItem,
    feeBaristaReadyPerItem: settings.feeBaristaReadyPerItem,
    feePackagingReadyPerItem: settings.feePackagingReadyPerItem,
    feeCashierPaidPerItem: settings.feeCashierPaidPerItem,
  };
}

import {
  appSettings,
  approvals,
  auditCases,
  auditLogs,
  cashLedgerEntries,
  cashMovements,
  cashSessionCounts,
  cashSessions,
  crmCampaignLogs,
  customSegmentCustomers,
  customSegments,
  customerTags,
  customers,
  events,
  expenses,
  inventoryLocationStocks,
  inventoryItems,
  inventoryTransferItems,
  inventoryTransferRequests,
  kitchenTickets,
  productionBatchAllocations,
  productionTicketItems,
  memberAccounts,
  memberTransactions,
  pointRedemptions,
  menuRecipes,
  menuResearch,
  menuItems,
  menuVariants,
  orderItems,
  operationLocations,
  orders,
  outlets,
  partnerOrderLines,
  partnerProductLinks,
  partners,
  diningTables,
  payments,
  paymentSettlements,
  printJobs,
  supplierInvoices,
  supplierReceivingItems,
  supplierReceivings,
  serviceRequests,
  customerChatThreads,
  customerChatMessages,
  suppliers,
  staffCashAdvances,
  staffProfiles,
  staffEarnings,
  staffEarningPayouts,
  stockOpnameItems,
  stockOpnameSessions,
  stockMovements,
  shiftHandoverReports,
  tableSessions,
  user,
  voucherRedemptions,
  vouchers,
  type SegmentRule,
} from "@/db/schema";
import { buildPointLedger } from "@/lib/member-point-ledger";
import { buildInvoiceWhatsappMessage } from "@/lib/whatsapp-link";
import {
  closingChecklist as fallbackClosingChecklist,
  cartSeed,
  operationalSignals,
  serviceRules,
  type MenuCategory,
  type MenuGroupName,
  type Role,
  type GarageMenuItem,
} from "@/lib/garage-data";
import {
  enqueueFailedEarning,
  recordOrderPaidEarnings,
  recordTicketDeliveredEarnings,
  recordTicketReadyEarnings,
  reverseEarningsForOrder,
} from "@/lib/garage-earnings";
import {
  calculateEarnedPoints,
  calculateRedeemDiscount,
  DISCOUNT_PER_REDEEM_UNIT,
  GOLD_ANNUAL_SPEND,
  MAX_PERCENT_VOUCHER,
  MIN_PERCENT_VOUCHER,
  isRedeemEnabled,
  memberLevelForPoints,
  memberLevelRank,
  normalizeMemberLevel,
  normalizePhone,
  PLATINUM_ANNUAL_SPEND,
  POINTS_PER_REDEEM_UNIT,
  REFERRAL_BONUS_POINTS,
  type MemberLevel,
} from "@/lib/member-types";
import { hashPassword } from "@/lib/member-auth";
import { daysInMonth } from "@/lib/finance-control-core";
import { verifyMemberRedeemToken } from "@/lib/member-redeem-token";
import { orderHasPointRedemption, pointsDiscountFor, redeemPointsForOrder, returnPointsForOrder } from "@/lib/member-points";
import { redactOpenShiftCash } from "@/lib/cash-blind";
import { purchaseAreaForCategory, purchaseAreaOf, recordCashPurchases, type PurchaseArea } from "@/lib/finance-purchases";
import { seedRetailStockCosts, syncRecipeBaseCosts } from "@/lib/menu-recipe-cost";
import { drawerBalance, getDrawerLedger, postAccountCash, postDrawerCash, postShiftClosing, type CashAccount, type CashSourceType, type ExpenseCashSource } from "@/lib/cash-ledger";
import {
  categoryPosInfo,
  ensureCategoryLinks,
  resolveCategoryForProduct,
  sectionForCategoryRecord,
} from "@/lib/product-management";
import type { ProductType } from "@/lib/product-catalog-types";
import {
  APPROVAL_CATEGORY_LABEL,
  approvalCategoryOf,
  composeCancelReason,
  validateCancelReason,
  type ApprovalPayload,
  type RefundPayloadItem,
} from "@/lib/approval-rules";
import {
  approvalRiskTier,
  autoApprovalDecision,
  bulkDecisionBlockReason,
  approvalExpiresAt,
  canDecideForOutlet,
  decisionPolicyBlock,
  ownerOnlyApproval,
  type DecisionChannel,
  parseRupiahLabel,
  type ApprovalExecutionStatus,
  type ApprovalReviewState,
} from "@/lib/smart-approval";
import { hashPin, pinHashEquals } from "@/lib/attendance";
import { OPENING_CASH_DEFAULT_MAX, openingCashError } from "@/lib/opening-cash";
import {
  depositVariance,
  openingHandover,
  openingHandoverNoteError,
  resolveCloseSplit,
  type OpeningHandover,
} from "@/lib/shift-handover";
import {
  APPROVAL_PIN_OUTLET_POLICY,
  APPROVAL_PIN_POLICY,
  guardLockedFor,
  guardRecordFail,
  guardReset,
  lockedMessage,
} from "@/lib/pin-guard";
import { notifyingProduction, publishProductionChange } from "@/lib/production-events";
import { menuTargetMinutes } from "@/lib/production-sla";
import {
  channelGroupOf,
  isStaffOrderPayment,
  ORDER_STATUSES_FOR_PAYMENT_STATUS,
  paymentBalance,
  paymentStatusOf,
  type ChannelGroup,
  type PaymentStatus,
} from "@/lib/payment-status";
import { customerTableStatusFor } from "@/lib/garage-table-status";
import { assertPaymentReferencesUnused } from "@/lib/payment-reference-guard";
import { TenderGuardError, normalizePaymentReference, paymentReferenceKey, planTender, referenceNeedsUniqueness } from "@/lib/tender-guard";
import { isQuickRetailProduct, QUICK_RETAIL_CHANNEL } from "@/lib/quick-retail";
import { canUseApi, canUseApiAs } from "@/lib/role-access";
import type { GarageSession } from "@/lib/server-auth";

type GarageDb = ReturnType<typeof getDb>;
type GarageTx = Parameters<Parameters<GarageDb["transaction"]>[0]>[0];

type OrderInput = {
  orderType: "dine-in" | "takeaway" | "delivery";
  /**
   * Quick Retail Sale (PRD §09.3, POS-05): produk kemasan tanpa meja & tanpa
   * label take away. Hanya produk retail / serah langsung; bayar saat itu juga.
   */
  saleChannel?: "quick_retail";
  tableNumber?: string;
  tableLabel?: string;
  paymentMethod?: string;
  paymentProvider?: string;
  paymentReference?: string;
  cashReceived?: number;
  customerId?: string;
  memberPhone?: string;
  guestName?: string;
  guestPhone?: string;
  /** Poin member yang dipakai sebagai potongan di tagihan ini. */
  pointsToRedeem?: number;
  /** Token dari scan QR member (/api/pos/member/verify) — wajib untuk pakai poin. */
  memberRedeemToken?: string;
  voucherCode?: string;
  manualDiscount?: {
    approvalId?: string;
    type: "amount" | "percent";
    rawValue: number;
    amount: number;
    reason: string;
  };
  /**
   * Split payment (opsional). Kalau diisi, total harus = order.total dan ≥ 2 split.
   * Backward compatible: tanpa splits → jalur lama (single payment).
   * Contoh: [{ method: "Cash", amount: 20000 }, { method: "QRIS", amount: 10000, reference: "tx-abc" }]
   */
  splits?: Array<{
    method: string;
    amount: number;
    provider?: string;
    reference?: string;
  }>;
  items: Array<{
    itemId: string;
    variantId: string;
    qty: number;
    note?: string;
  }>;
  /**
   * Penjualan yang terjadi saat POS offline (Fase 4, owner 25 Nov 2026). Nomor sementara di struk, waktu jual di
   * perangkat, dan shift tempat uang tunai masuk laci. Shift harus sama dengan shift terbuka saat sinkron.
   */
  offline?: OfflineSaleInfo;
};

export type OfflineSaleInfo = {
  offlineNo: string;
  soldAt: string;
  cashSessionId?: string | null;
};

/** Shift saat penjualan offline sudah ditutup / berbeda → perlu ditinjau Owner, tidak pernah pindah laci. */
export class OfflineShiftClosedError extends Error {
  readonly code = "OFFLINE_SHIFT_CLOSED";
  constructor(offlineNo: string) {
    super(
      `Penjualan offline ${offlineNo}: shift saat penjualan sudah ditutup atau berbeda. Uang tidak dipindah ke shift lain — perlu ditinjau Owner/Manajer.`,
    );
    this.name = "OfflineShiftClosedError";
  }
}

/**
 * Tiket produksi penjualan offline: chit Bar/Dapur sudah dicetak di kasir & pesanan sudah dibuat saat offline,
 * jadi tiket langsung ditutup (tidak muncul lagi sebagai antrean baru di Production Hub).
 */
async function closeOfflineProductionTickets(tx: GarageTx, ticketIds: string[], actorName: string) {
  if (!ticketIds.length) return;
  const now = new Date();
  await tx
    .update(kitchenTickets)
    .set({
      status: "delivered",
      readyAt: now,
      deliveredAt: now,
      readyByName: actorName,
      deliveredByName: actorName,
      chitPrintedAt: now,
      internalNotes: "Penjualan offline — chit sudah dicetak di kasir",
    })
    .where(inArray(kitchenTickets.id, ticketIds));
  await tx
    .update(productionTicketItems)
    .set({ status: "ready", readyAt: now })
    .where(inArray(productionTicketItems.ticketId, ticketIds));
}

/** Tutup tiket produksi order offline yang baru diterima (jalur Bayar nanti / QRIS offline). */
export async function closeOfflineProductionTicketsForOrder(orderId: string, actorName: string) {
  await getDb().transaction(async (tx) => {
    const rows = await tx
      .select({ id: kitchenTickets.id })
      .from(kitchenTickets)
      .where(and(eq(kitchenTickets.orderId, orderId), inArray(kitchenTickets.status, ["queue", "cooking", "ready"])));
    await closeOfflineProductionTickets(tx, rows.map((row) => row.id), actorName);
  });
  publishProductionChange();
}

type CustomerOrderSource = "qr_table" | "qr_takeaway" | "instagram" | "campaign";

type CustomerOrderInput = {
  eventId?: string;
  eventItems?: EventCartItem[];
  /** Event checkout persists this key in the same transaction as quota/order. */
  clientRequestKey?: string;
  /** Bill dibuat kasir sendiri (open bill POS): jangan kirim notifikasi "order QR baru" ke kasir. */
  skipCashierNotify?: boolean;
  orderType: OrderInput["orderType"];
  tableLabel?: string;
  outletId?: string;
  customerMode: "guest" | "member";
  guestName?: string;
  guestPhone?: string;
  memberCustomerId?: string;
  customerNote?: string;
  source?: CustomerOrderSource;
  campaign?: string;
  /** Member login: poin dipakai sebagai potongan (dipotong saat order dibuat). */
  pointsToRedeem?: number;
  voucherCode?: string;
  /** Dibuat staf (waiter "Pesankan"): tanpa promo QR self-order. */
  staffOrder?: boolean;
  /**
   * Order pelanggan dari menu digital V3 (Owner 30 Nov 2026): hanya QRIS/Transfer, tidak pernah ke Bar/Dapur sebelum
   * kasir memverifikasi pembayaran (`paid`). Ditandai di metadata pembayaran `digitalMenu: true`; order lama tanpa
   * penanda tetap mengikuti alur lama. `clientRequestKey` (sudah di-scope route) = anti-dobel durable + sidik isi.
   */
  digitalMenu?: boolean;
  /** Tagihan "Bayar nanti" dari POS: produk tersembunyi di menu digital (mis. rokok) tetap boleh. */
  allowHiddenItems?: boolean;
  /**
   * Penjualan QRIS statis saat POS offline (Fase 4): tagihan menunggu cek mutasi Owner/Manajer
   * (payment pending metode QRIS, `qrisVerification: needs_mutation_check`), tidak pernah dianggap lunas otomatis.
   */
  offline?: OfflineSaleInfo;
  paymentMethod?: string;
  paymentProvider?: string;
  paymentReference?: string;
  // Token chat customer (opsional). Bila ada, order ditautkan ke thread chat
  // sehingga update status order otomatis muncul sebagai system message.
  chatToken?: string;
  // Delivery: alamat lengkap + patokan (wajib untuk orderType "delivery").
  deliveryAddress?: string;
  // Lokasi pelanggan (opsional, tombol "Pakai lokasi saya") untuk jarak kurir.
  customerLat?: number;
  customerLng?: number;
  /**
   * Menu digital pilih meja (owner, Okt 2026): pelanggan wajib memegang kunci
   * meja (holdToken) atau kode gabung untuk meja terisi. Order staf (waiter)
   * tidak memakai aturan ini.
   */
  enforceTableClaim?: boolean;
  tableHoldToken?: string;
  tableJoinCode?: string;
  /**
   * Token sesi meja (cookie `garage_table_access`, menu digital V3 F2). Saat setting `tableAccessRequired` aktif, order
   * dine-in `digitalMenu` wajib token sah untuk meja itu & sesi akses yang masih aktif (menggantikan pilih meja/kode gabung).
   */
  tableAccessToken?: string | null;
  items: OrderInput["items"];
};

type CustomerOrderActionInput = {
  action:
    | "accept"
    | "reject"
    | "paid"
    | "request_bill"
    | "whatsapp_sent"
    | "waiter_cash_received"
    | "waiter_cash_deposited"
    | "delivery_status";
  reason?: string;
  // Aksi "delivery_status": status pengantaran order delivery yang sudah lunas.
  deliveryStatus?: DeliveryStatus;
  paymentMethod?: string;
  paymentProvider?: string;
  paymentReference?: string;
  cashReceived?: number;
  cashDeposited?: number;
  paymentNote?: string;
  /** Menu digital V3 F3: kasir sudah mencocokkan transaksi di BNI Merchant (wajib untuk order menu digital). */
  bniChecked?: boolean;
  /** Catatan verifikasi pembayaran (opsional). */
  verificationNote?: string;
};

type MovementInput = {
  itemSku?: string;
  type: string;
  note: string;
  qty?: number;
  applyToStock?: boolean;
};

type LocationStockAdjustInput = {
  id: string;
  mode: "add" | "subtract" | "clear";
  qty?: number;
  note: string;
};

type InventoryItemInput = {
  sku: string;
  name: string;
  alternativeName?: string;
  category: string;
  usageArea?: "bar" | "dapur" | "general";
  unit: string;
  packageSize: string;
  unitCost?: number;
  onHand: number;
  min: number;
  movement?: string;
};

type SupplierReceivingInput = {
  supplierId?: string | null;
  invoiceNo?: string;
  note?: string;
  items: Array<{
    sku: string;
    qty: number;
    unitCost: number;
    note?: string;
  }>;
};

type InventoryTransferInput = {
  outletId?: string;
  station?: "bar" | "dapur";
  note?: string;
  items: Array<{
    sku: string;
    qty: number;
    note?: string;
  }>;
};

type CashSessionInput = {
  openingCash: number;
  shiftNumber?: number;
  /** PIN Manajer/Owner yang hadir: izinkan shift tambahan setelah Shift 1 & 2 terpakai. */
  managerPin?: string;
  /** Hitungan lembar/keping modal awal; bila diisi, totalnya wajib = openingCash. */
  openingDenominations?: Record<string, number>;
  /** Fase 2 (Owner 10 Des 2026): catatan wajib bila modal ≠ sisa laci shift tertutup terakhir. */
  openingHandoverNote?: string;
};

/** Modal awal di luar aturan (bukan kelipatan Rp100 / melewati batas Pengaturan). */
export class OpeningCashInvalidError extends Error {
  code = "OPENING_CASH_INVALID";
}

/** Fase 2: modal dihitung ≠ sisa laci shift sebelumnya dan belum ada catatan penyebab. */
export class OpeningHandoverMismatchError extends Error {
  code = "OPENING_HANDOVER_MISMATCH";
  constructor(
    message: string,
    public readonly expected: number,
    public readonly difference: number,
  ) {
    super(message);
    this.name = "OpeningHandoverMismatchError";
  }
}

export class OpeningDenominationMismatchError extends Error {
  code = "OPENING_DENOMINATION_MISMATCH";
  constructor(counted: number, openingCash: number) {
    super(
      `Hitungan pecahan ${idrFormatter.format(counted)} tidak sama dengan modal awal ${idrFormatter.format(openingCash)}. Hitung ulang uang di laci.`,
    );
  }
}

type CloseCashSessionInput = {
  actualCash: number;
  denominations?: Record<string, number>;
  checklist?: Array<{ label: string; done: boolean }>;
  closingNote?: string;
  managerSignOff?: boolean;
  managerPin?: string;
  resetTableMode?: "none" | "completed" | "all";
  resetTables?: boolean;
  /** Total QRIS di aplikasi/notifikasi BNI untuk shift ini (opsional, pencocokan). */
  qrisCounted?: number;
  /** Uang yang ditinggal di laci untuk modal shift berikutnya (sisanya disetor). Format lama, Manajer/Owner. */
  floatLeft?: number;
  /**
   * Fase 2 (Owner 10 Des 2026): nominal yang BENAR-BENAR ditransfer ke rekening (uang bulat).
   * Modal besok = uang dihitung − ini. Wajib untuk Kasir (isi 0 bila tidak ada transfer).
   */
  depositAmount?: number;
  /**
   * Rekening tujuan setoran (owner 29 Okt 2026: kasir catat setoran saat tutup shift).
   * Wajib bila uang dihitung − modal ditinggal > 0; setoran tercatat "dalam perjalanan"
   * sampai Owner/Manajer lain mengonfirmasi bukti bank.
   */
  depositAccount?: DepositAccount;
  /**
   * Tutup darurat tanpa hitungan pecahan (P3): wajib alasan + sign-off Manajer/Owner.
   * Tutup standar selalu dengan pecahan.
   */
  countSkippedReason?: string;
  /** B4: hitung ulang #2 (blind, tidak disalin dari #1). Wajib bila shiftRequireDoubleCount. */
  recountDenominations?: Record<string, number>;
  /** B4: hitungan #3 — wajib bila #1 ≠ #2 per pecahan; menjadi hitungan sah kasir. */
  thirdCountDenominations?: Record<string, number>;
};

type ExpenseInput = {
  category: string;
  description: string;
  amount: number;
  paymentMethod?: string;
  /**
   * Sumber dana biaya TUNAI (buku kas): laci shift sendiri, Rekening Jago/BNI, atau
   * uang pribadi Owner. Kosong + punya shift sendiri = laci sendiri; kosong tanpa
   * shift = ditolak (tidak pernah lagi memotong laci kasir lain diam-diam).
   */
  cashSource?: ExpenseCashSource | null;
  supplierId?: string | null;
  supplierInvoiceId?: string | null;
  expenseDate?: string;
  notes?: string;
  /**
   * Belanja bahan habis pakai tanpa stok gudang (es batu, gas, sayur harian):
   * dihitung sebagai "Belanja bahan" di laba rugi (kategori Belanja Bar/Dapur/Umum).
   */
  countAsPurchase?: boolean;
};

export type MenuProductInput = {
  id?: string;
  sku?: string;
  name: string;
  category: MenuCategory;
  // Relasi resmi ke product_categories (prioritas di atas nama kategori).
  categoryId?: string | null;
  productType?: ProductType;
  brand?: string | null;
  barcode?: string | null;
  section?: string;
  stock?: "ready" | "limited" | "sold_out";
  status?: "active" | "archived";
  prep?: string;
  tags?: string[];
  sortOrder?: number;
  promoActive?: boolean;
  promoPrice?: number | null;
  // Production Hub: "bar" | "dapur" | "none" (langsung kasir) | null (ikut kategori).
  station?: "bar" | "dapur" | "none" | null;
  batchEligible?: boolean;
  showInDigitalMenu?: boolean;
  featured?: boolean;
  description?: string | null;
  variants: Array<{
    id?: string;
    label: string;
    price: number;
    baseCost?: number;
    sortOrder?: number;
    sku?: string | null;
    barcode?: string | null;
    sellUnit?: string | null;
    unitContents?: number | null;
  }>;
  recipes?: Array<{
    variantId?: string;
    inventorySku: string;
    qty: number;
    unit?: string;
    wastePct?: number;
  }>;
};

export type MenuProductUpdateInput = Partial<Omit<MenuProductInput, "id" | "variants">> & {
  variants?: MenuProductInput["variants"];
  imageUrl?: string | null;
};

type StockOpnameInput = {
  locationType?: "warehouse" | "outlet";
  outletId?: string | null;
  note?: string;
  items: Array<{
    sku: string;
    systemQty: number;
    physicalQty: number;
    note?: string;
  }>;
};

type SupplierInput = {
  code: string;
  name: string;
  category?: string;
  contactName?: string;
  phone?: string;
  address?: string;
};

type SupplierInvoiceInput = {
  supplierId?: string | null;
  invoiceNo: string;
  category?: string;
  description?: string;
  amount: number;
  dueDate: string;
  issuedAt?: string;
  notes?: string;
};

type PaymentSettlementInput = {
  settlementNo: string;
  method: string;
  provider: string;
  expectedAmount: number;
  settledAmount?: number;
  feeAmount?: number;
  status?: string;
  settlementDate: string;
  settledAt?: string | null;
  reference?: string;
  notes?: string;
};

type RecipeInput = {
  menuItemId: string;
  variantId?: string;
  inventorySku: string;
  qty: number;
  unit: string;
  wastePct?: number;
};

export const roleDisplayName: Record<Role, string> = {
  Owner: "Owner",
  Manajer: "Manajer",
  Kasir: "Kasir",
  Waiter: "Waiter",
  Panitia: "Panitia",
};

const receiptBrand = {
  deliveryWhatsapp: "085121552341",
  social: {
    instagram: "GARAGE Coffee",
    facebook: "GARAGE Coffee",
    tiktok: "GARAGE Coffee",
    youtube: "GARAGE Coffee",
  },
};

/** Struk khusus Delivery: data antar + ongkir terpisah (null untuk order non-delivery). */
function deliveryReceiptBlock(order: typeof orders.$inferSelect) {
  if (order.fulfillment !== "delivery") return null;
  return {
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    address: order.deliveryAddress,
    courierName: order.courierName,
    fee: order.deliveryFee ?? 0,
  };
}

/**
 * Poin didapat dari harga menu bersih (subtotal − semua diskon termasuk poin),
 * TANPA pajak/service/ongkir (owner, Okt 2026).
 */
function calculateEarnedPointsWithSettings(
  netMenuAmount: number,
  level: string,
  settings: AppSettings,
) {
  return calculateEarnedPoints(Math.max(0, netMenuAmount) * settings.pointsPerThousand, level);
}

function receiptSettingsPayload(settings: AppSettings) {
  return {
    serviceChargePct: settings.serviceChargePct,
    taxPct: settings.taxPct,
    defaultPrinterName: settings.defaultPrinterName,
    receiptCopies: settings.receiptCopies,
    brandName: settings.brandName,
    brandTagline: settings.brandTagline,
    outletAddress: settings.outletAddress,
    outletPhone: settings.outletPhone,
    npwp: settings.npwp,
    receiptFooter: settings.receiptFooter,
    // Wire dari /control/settings → kategori Receipt & Invoice
    receiptHeaderText: settings.receiptHeaderText,
    receiptShowLogo: settings.receiptShowLogo,
    receiptShowTaxBreakdown: settings.receiptShowTaxBreakdown,
    receiptShowMemberPoints: settings.receiptShowMemberPoints,
    receiptShowSignature: settings.receiptShowSignature,
    managementSlipCopies: settings.managementSlipCopies,
    roundingMode: settings.roundingMode,
    currency: settings.currency,
    timezone: settings.timezone,
    locale: settings.locale,
    // Wire dari /control/settings → kategori POS (untuk thermal route)
    cashDrawerOnPayment: settings.cashDrawerOnPayment,
  };
}

const qrControlPendingSlaMinutes = 3;
const customerHistoryWindowDays = 90;

function formatIdrShort(value: number) {
  if (value >= 1_000_000) {
    return `Rp ${(value / 1_000_000).toFixed(2).replace(".", ",")} jt`;
  }

  if (value >= 1_000) {
    return `Rp ${Math.round(value / 1_000)} rb`;
  }

  return `Rp ${value}`;
}

function kitchenItemLabel(line: {
  itemName: string;
  variantLabel: string;
  qty: number;
}) {
  const itemLabel =
    line.variantLabel === "Regular" ? line.itemName : `${line.itemName} ${line.variantLabel}`;

  return `${line.qty}x ${itemLabel}`;
}

// Satu tiket per workstation (BAR / DAPUR) per order. Station dari master
// produk (menu_items.station) dengan fallback kategori — lihat
// productionStationFor. `items`/`itemNotes` tetap diisi untuk chit & layar lama.
/** Target SLA (menit) per kelompok dari Pengaturan; fallback default lama. */
type ProductionTargets = Record<KitchenTargetGroup, number> & {
  /** SLA v2 S1: target tiket dari waktu prep menu terlama (pengaturan productionTargetFromMenu). */
  fromMenu?: boolean;
};

function productionTargetsFrom(settings?: {
  productionTargetBarMinutes?: number;
  productionTargetFoodMinutes?: number;
  productionTargetFromMenu?: boolean;
} | null): ProductionTargets {
  const pick = (value: number | undefined, fallback: number) =>
    Number.isFinite(value) && (value as number) >= 1 ? Math.round(value as number) : fallback;
  return {
    drink: pick(settings?.productionTargetBarMinutes, kitchenTargetMinutes.drink),
    food: pick(settings?.productionTargetFoodMinutes, kitchenTargetMinutes.food),
    fromMenu: settings?.productionTargetFromMenu === true,
  };
}

function productionTicketDrafts(
  lines: Array<{
    itemName: string;
    variantLabel: string;
    qty: number;
    note?: string | null;
    category: string | null;
    station?: string | null;
    /** Nama paket event — tampil di tiket supaya runner tahu komponen satu paket. */
    packageName?: string | null;
    /** menu_items.prep ("5m") — target SLA per menu bila targets.fromMenu. */
    prep?: string | null;
  }>,
  targets: ProductionTargets = kitchenTargetMinutes,
) {
  const linesByStation = new Map<ProductionStation, typeof lines>();
  for (const line of lines) {
    // Mineral, rokok, dll. diserahkan langsung kasir — tanpa tiket Bar/Dapur.
    if (isDirectHandoverMenu({ station: line.station, category: line.category })) continue;
    const station = productionStationFor({ station: line.station, category: line.category });
    linesByStation.set(station, [...(linesByStation.get(station) ?? []), line]);
  }
  return Array.from(linesByStation.entries()).map(([station, groupLines]) => {
    const targetGroup: KitchenTargetGroup = station === "Bar" ? "drink" : "food";
    const itemNotes: Record<string, string> = {};
    for (const line of groupLines) {
      const parts = [line.packageName ? `Paket: ${line.packageName}` : "", line.note?.trim() ?? ""].filter(Boolean);
      if (parts.length) {
        const label = kitchenItemLabel(line);
        itemNotes[label] = [itemNotes[label], ...parts].filter(Boolean).join(" · ");
      }
    }
    return {
      ticketNo: makeTicketNo(),
      targetGroup,
      targetMinutes: (targets.fromMenu ? menuTargetMinutes(groupLines) : null) ?? targets[targetGroup],
      station,
      items: groupLines.map(kitchenItemLabel),
      itemNotes,
    };
  });
}

function customerOrderSourceLabel(source?: string) {
  if (source === "instagram") return "Instagram";
  if (source === "campaign") return "Campaign";
  if (source === "qr_takeaway") return "QR Takeaway";
  return "QR Table";
}

function normalizeWhatsappPhone(phone: string) {
  const normalized = normalizePhone(phone);
  const digits = normalized.replace(/\D/g, "");
  if (digits.startsWith("0")) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

function makeWhatsappInvoiceUrl(input: {
  phone: string;
  orderNo: string;
  tableLabel: string;
  total: number;
  items: Array<{ itemName: string; variantLabel: string; qty: number; lineTotal: number }>;
  invoiceUrl?: string | null;
  invoicePdfUrl?: string | null;
}) {
  const message = makeWhatsappInvoiceMessage(input);

  return `https://wa.me/${normalizeWhatsappPhone(input.phone)}?text=${encodeURIComponent(message)}`;
}

type WhatsappInvoiceInput = Parameters<typeof makeWhatsappInvoiceUrl>[0];

type WhatsappInvoiceDelivery = {
  status: "not_sent" | "sent" | "failed";
  url: string;
  provider: "wa_me" | "cloud";
  error?: string;
};

function makeWhatsappInvoiceMessage(input: WhatsappInvoiceInput) {
  return buildInvoiceWhatsappMessage(input);
}

function makeWhatsappMessageUrl(phone: string, message: string) {
  return `https://wa.me/${normalizeWhatsappPhone(phone)}?text=${encodeURIComponent(message)}`;
}

function garagePublicBaseUrl() {
  return (
    process.env.GARAGE_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") ||
    process.env.NEXT_PUBLIC_GARAGE_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") ||
    "http://192.168.110.142:3001"
  );
}

function makeInvoiceTrackingToken() {
  return randomBytes(18).toString("base64url");
}

function invoiceWebPath(token: string | null | undefined) {
  return token ? `/invoice/${token}` : null;
}

function invoiceWebUrl(token: string | null | undefined) {
  const path = invoiceWebPath(token);
  return path ? `${garagePublicBaseUrl()}${path}` : null;
}

function garageGoogleReviewUrl() {
  return (
    process.env.GARAGE_GOOGLE_REVIEW_URL?.trim() ||
    "https://www.google.com/maps/search/?api=1&query=Garage%20Coffee%20%26%20Motor"
  );
}

function makeFollowUpLinks(input: {
  name: string;
  phone: string;
  favoriteItem: string;
  latestInvoiceUrl: string | null;
}) {
  const firstName = input.name.trim().split(/\s+/)[0] || "Kak";
  const orderAgainUrl = `${garagePublicBaseUrl()}/order?source=qr_takeaway&campaign=repeat_whatsapp`;
  const favoriteLine =
    input.favoriteItem && input.favoriteItem !== "-"
      ? ` Menu favorit Kakak: ${input.favoriteItem}.`
      : "";

  return {
    receiptUrl: input.latestInvoiceUrl,
    promoUrl: makeWhatsappMessageUrl(
      input.phone,
      [
        `Halo ${firstName}, terima kasih sudah order di GARAGE Coffee.`,
        `${favoriteLine} Untuk kunjungan berikutnya, tunjukkan pesan ini ke kasir untuk cek promo next visit.`,
        `Order ulang: ${orderAgainUrl}`,
      ].join("\n"),
    ),
    reviewUrl: makeWhatsappMessageUrl(
      input.phone,
      [
        `Halo ${firstName}, terima kasih sudah mampir ke GARAGE Coffee.`,
        "Kalau pengalaman hari ini oke, boleh bantu review kami di Google.",
        garageGoogleReviewUrl(),
      ].join("\n"),
    ),
    memberUrl: makeWhatsappMessageUrl(
      input.phone,
      [
        `Halo ${firstName}, nomor WhatsApp ini sudah tercatat di GARAGE.`,
        "Daftar member agar order berikutnya dapat points, voucher, dan reward ulang tahun.",
        `${garagePublicBaseUrl()}/member-login`,
      ].join("\n"),
    ),
  };
}

function whatsappCloudConfig() {
  const token = process.env.WHATSAPP_CLOUD_API_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID?.trim();

  if (!token || !phoneNumberId) {
    return null;
  }

  return {
    token,
    phoneNumberId,
    version: process.env.WHATSAPP_CLOUD_API_VERSION?.trim() || "v21.0",
    templateName: process.env.WHATSAPP_CLOUD_TEMPLATE_NAME?.trim(),
    templateLanguage: process.env.WHATSAPP_CLOUD_TEMPLATE_LANGUAGE?.trim() || "id",
  };
}

async function sendWhatsappCloudInvoice(input: WhatsappInvoiceInput): Promise<WhatsappInvoiceDelivery> {
  const fallbackUrl = makeWhatsappInvoiceUrl(input);
  const invoiceLink = input.invoiceUrl ?? input.invoicePdfUrl ?? fallbackUrl;
  const config = whatsappCloudConfig();

  if (!config) {
    return {
      status: "not_sent",
      url: fallbackUrl,
      provider: "wa_me",
    };
  }

  const to = normalizeWhatsappPhone(input.phone);
  const payload = config.templateName
    ? {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: config.templateName,
          language: { code: config.templateLanguage },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: input.orderNo },
                { type: "text", text: input.tableLabel },
                { type: "text", text: formatIdrShort(input.total) },
                { type: "text", text: invoiceLink },
              ],
            },
          ],
        },
      }
    : {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: {
          preview_url: true,
          body: makeWhatsappInvoiceMessage(input),
        },
      };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(`https://graph.facebook.com/${config.version}/${config.phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      return {
        status: "failed",
        url: fallbackUrl,
        provider: "cloud",
        error: errorBody || `WhatsApp Cloud API returned ${response.status}`,
      };
    }

    return {
      status: "sent",
      url: fallbackUrl,
      provider: "cloud",
    };
  } catch (error) {
    return {
      status: "failed",
      url: fallbackUrl,
      provider: "cloud",
      error: error instanceof Error ? error.message : "WhatsApp Cloud API request failed",
    };
  } finally {
    clearTimeout(timeout);
  }
}

function customerOrderResponse(
  row: typeof orders.$inferSelect,
  items: Array<typeof orderItems.$inferSelect>,
  payment?: typeof payments.$inferSelect | null,
) {
  const metadata = payment?.metadata ?? {};
  const paymentProvider =
    typeof metadata.provider === "string" && metadata.provider.trim()
      ? metadata.provider
      : null;
  const paymentReference =
    typeof metadata.reference === "string" && metadata.reference.trim()
      ? metadata.reference
      : null;
  const invoiceNo =
    typeof metadata.invoiceNo === "string" && metadata.invoiceNo.trim()
      ? metadata.invoiceNo
      : null;
  const invoiceStatus =
    typeof metadata.invoiceStatus === "string" && metadata.invoiceStatus.trim()
      ? metadata.invoiceStatus
      : null;
  const invoiceIssuedAt =
    typeof metadata.invoiceIssuedAt === "string" && metadata.invoiceIssuedAt.trim()
      ? metadata.invoiceIssuedAt
      : null;
  const cashFlowStatus =
    typeof metadata.cashFlowStatus === "string" && metadata.cashFlowStatus.trim()
      ? metadata.cashFlowStatus
      : null;
  const cashReceived =
    typeof metadata.cashReceived === "number" && Number.isFinite(metadata.cashReceived)
      ? metadata.cashReceived
      : null;
  const cashDeposited =
    typeof metadata.cashDeposited === "number" && Number.isFinite(metadata.cashDeposited)
      ? metadata.cashDeposited
      : null;
  const cashHeldBy =
    typeof metadata.waiterReceivedByName === "string" && metadata.waiterReceivedByName.trim()
      ? metadata.waiterReceivedByName
      : typeof metadata.waiterReceivedBy === "string" && metadata.waiterReceivedBy.trim()
        ? metadata.waiterReceivedBy
        : null;
  const cashReceivedAt =
    typeof metadata.waiterReceivedAt === "string" && metadata.waiterReceivedAt.trim()
      ? metadata.waiterReceivedAt
      : null;
  const cashDepositedAt =
    typeof metadata.waiterDepositedAt === "string" && metadata.waiterDepositedAt.trim()
      ? metadata.waiterDepositedAt
      : null;
  const cashierConfirmedAt =
    typeof metadata.cashierConfirmedAt === "string" && metadata.cashierConfirmedAt.trim()
      ? metadata.cashierConfirmedAt
      : null;

  return {
    id: row.id,
    orderNo: row.orderNo,
    queueNo: row.queueNo ?? null,
    tableLabel: row.tableLabel,
    channel: row.channel,
    status: row.status,
    orderSource: row.orderSource,
    eventId: row.eventId ?? null,
    eventTitle: items.find((item) => item.eventSnapshot)?.eventSnapshot?.eventTitle ?? null,
    customerMode: row.customerMode,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    customerNote: row.customerNote,
    campaign: row.campaign,
    fulfillment: row.fulfillment ?? null,
    deliveryAddress: row.deliveryAddress ?? null,
    deliveryFee: row.deliveryFee ?? 0,
    deliveryStatus: row.deliveryStatus ?? null,
    courierUserId: row.courierUserId ?? null,
    courierName: row.courierName ?? null,
    courierLocationAt: row.courierLocationAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    // Foto bukti terkirim (hanya bisa dibuka staf yang login).
    deliveryProofUrl: row.deliveryProofUrl ?? null,
    // Bukti transfer dari pelanggan (menu digital) — privat, API staf.
    paymentProofUrl: row.paymentProofUrl ?? null,
    paymentProofAt: row.paymentProofAt?.toISOString() ?? null,
    whatsappInvoiceStatus: row.whatsappInvoiceStatus,
    whatsappInvoiceUrl: row.whatsappInvoiceUrl,
    invoicePdfUrl: null,
    invoiceWebUrl: invoiceWebPath(row.invoiceTrackingToken),
    invoicePdfGeneratedAt: null,
    subtotal: row.subtotal,
    service: row.service,
    tax: row.tax,
    discount: row.discount,
    total: row.total,
    createdAt: row.createdAt.toISOString(),
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    rejectedAt: row.rejectedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    paymentMethod: payment?.method ?? null,
    paymentProvider,
    paymentReference,
    paymentStatus: payment?.status ?? null,
    invoiceNo,
    invoiceStatus,
    invoiceIssuedAt,
    cashFlowStatus,
    cashReceived,
    cashDeposited,
    cashHeldBy,
    cashReceivedAt,
    cashDepositedAt,
    cashierConfirmedAt,
    // Fase 1.6: setoran waiter lebih dari tagihan (kembalian belum diberikan).
    waiterCashOver: typeof metadata.cashOver === "number" && metadata.cashOver > 0 ? metadata.cashOver : null,
    // Tagihan dibuat staf (Bayar nanti/waiter): metode bayar belum dipilih pelanggan.
    staffOrder: metadata.staffOrder === true,
    // Menu digital V3: Final Bayar wajib referensi BNI + centang cek BNI (F3).
    digitalMenu: metadata.digitalMenu === true,
    // Penjualan offline (Fase 4): nomor sementara di struk & QRIS yang wajib dicek mutasinya.
    offlineNo: typeof metadata.offlineNo === "string" ? metadata.offlineNo : null,
    qrisNeedsMutationCheck: metadata.qrisVerification === "needs_mutation_check",
    items: items.map((item) => ({
      id: item.id,
      menuItemId: item.menuItemId,
      itemName: item.itemName,
      variantLabel: item.variantLabel,
      qty: item.qty,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
      package: orderItemPackage(item.eventSnapshot),
    })),
  };
}

/** Cuplikan paket untuk DTO/struk; unitCost (HPP) tidak pernah ikut. */
export function orderItemPackage(snapshot: (typeof orderItems.$inferSelect)["eventSnapshot"]) {
  if (!snapshot || snapshot.kind !== "bundle") return null;
  return { groupId: snapshot.groupId, entryName: snapshot.entryName, packagePrice: snapshot.packagePrice, entryQuantity: snapshot.entryQuantity };
}

function minutesBetween(start: Date | null | undefined, end: Date | null | undefined) {
  if (!start || !end) {
    return null;
  }

  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

function invoiceNoForOrder(orderNo: string) {
  return `INV-${orderNo}`;
}

function isWaiterRole(role: Role) {
  return role === "Waiter";
}

function canConfirmCustomerPayment(role: Role) {
  return role === "Owner" || role === "Manajer" || role === "Kasir";
}

function numberFromMetadata(metadata: Record<string, unknown>, key: string) {
  const value = metadata[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringFromMetadata(metadata: Record<string, unknown>, key: string) {
  const value = metadata[key];
  return typeof value === "string" && value.trim() ? value : null;
}

async function ensureCustomerOrderInvoiceLink(input: {
  order: typeof orders.$inferSelect;
  items: Array<typeof orderItems.$inferSelect>;
}) {
  if (!input.order.customerPhone) {
    return input.order;
  }

  // Skip DB write kalau invoice link sudah pernah dibuat — dipanggil tiap
  // polling list customer orders, jadi tanpa guard ini = N writes/12s.
  if (input.order.invoiceTrackingToken && input.order.whatsappInvoiceUrl) {
    return input.order;
  }

  const db = getDb();
  const trackingToken = input.order.invoiceTrackingToken ?? makeInvoiceTrackingToken();
  const invoiceWhatsappUrl = makeWhatsappInvoiceUrl({
    phone: input.order.customerPhone,
    orderNo: input.order.orderNo,
    tableLabel: input.order.tableLabel,
    total: input.order.total,
    items: input.items,
    invoiceUrl: invoiceWebUrl(trackingToken),
  });
  const [updated] = await db
    .update(orders)
    .set({
      invoiceTrackingToken: trackingToken,
      whatsappInvoiceUrl: invoiceWhatsappUrl,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, input.order.id))
    .returning();

  return updated;
}

const jakartaOffset = "+07:00";
const dayMs = 24 * 60 * 60 * 1000;

function getJakartaDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";

  return `${year}-${month}-${day}`;
}

/**
 * Rentang "hari ini". Dengan `policy` (angka uang: dashboard/keuangan, B1b) =
 * hari operasional dengan cut-off; tanpa `policy` = hari kalender WIB.
 */
function getJakartaTodayRange(date = new Date(), policy?: BusinessDayPolicy) {
  if (policy) {
    const key = businessDateKey(date, policy);
    return businessDayRange(key, key, policy);
  }
  const start = new Date(`${getJakartaDateKey(date)}T00:00:00${jakartaOffset}`);

  return {
    start,
    end: new Date(start.getTime() + dayMs),
  };
}

function getJakartaMonthRange(date = new Date(), policy?: BusinessDayPolicy) {
  const [yearText, monthText] = (policy ? businessDateKey(date, policy) : getJakartaDateKey(date)).split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const monthLabel = String(month).padStart(2, "0");
  const nextMonthLabel = String(nextMonth).padStart(2, "0");

  if (policy) {
    return {
      start: businessDayStart(`${year}-${monthLabel}-01`, policy),
      end: businessDayStart(`${nextYear}-${nextMonthLabel}-01`, policy),
    };
  }
  return {
    start: new Date(`${year}-${monthLabel}-01T00:00:00${jakartaOffset}`),
    end: new Date(`${nextYear}-${nextMonthLabel}-01T00:00:00${jakartaOffset}`),
  };
}

function kitchenItemQuantity(item: string) {
  const match = item.match(/^\s*(\d+)\s*x\b/i);
  if (!match) {
    return 1;
  }

  const quantity = Number(match[1]);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

function kitchenWarningLevel(totalTickets: number, lateRate: number) {
  if (totalTickets < 10) {
    return "Data Belum Cukup";
  }

  if (lateRate >= 50) {
    return "SP3";
  }

  if (lateRate >= 35) {
    return "SP2";
  }

  if (lateRate >= 20) {
    return "SP1";
  }

  return "Aman";
}

function nowTimeLabel() {
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  }).format(new Date());
}

// Stempel waktu monoton per proses: dua pemanggilan di milidetik yang sama tetap
// beda (dulu order makanan+minuman bisa dapat nomor tiket kembar → insert gagal
// karena ticket_no UNIQUE).
let lastUniqueStamp = 0;
function uniqueStamp() {
  const now = Date.now();
  lastUniqueStamp = now > lastUniqueStamp ? now : lastUniqueStamp + 1;
  return lastUniqueStamp;
}

function makeOrderNo() {
  // 10 digit terakhir → baru berulang ±115 hari (8 digit berulang tiap ±27,8 jam).
  return `POS-${uniqueStamp().toString().slice(-10)}`;
}

function makeTicketNo() {
  // Stempel penuh base36 (8 karakter) → tidak pernah berulang, tetap pendek di KDS.
  return `K-${uniqueStamp().toString(36).toUpperCase()}`;
}

// Nomor antrian harian (reset tiap hari WIB, per outlet): jumlah order hari ini + 1.
// Nomor pendek yang mudah dicek — tampil di struk & papan Siap.
async function nextDailyQueueNo(
  tx: GarageDb | GarageTx,
  outletId: string | null,
  now: Date = new Date(),
): Promise<number> {
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const dayStart = new Date(`${dayKey}T00:00:00+07:00`);
  const conds = [gte(orders.createdAt, dayStart)];
  if (outletId) conds.push(eq(orders.outletId, outletId));
  const [row] = await tx
    .select({ n: count(orders.id) })
    .from(orders)
    .where(and(...conds));
  return Number(row?.n ?? 0) + 1;
}

function cashDiscrepancyStatus(discrepancy: number, criticalThreshold?: number) {
  const abs = Math.abs(discrepancy);
  // P3 (owner, Okt 2026): hanya Rp0 = "ok" (balance). Selisih s.d. Rp10.000 tetap
  // berlabel "minor" — ambang hanya menentukan eskalasi (antrean Persetujuan & PIN),
  // bukan menyembunyikan selisih. Di atas shiftDiscrepancyThreshold = critical.
  const threshold = criticalThreshold && criticalThreshold > 10_000 ? criticalThreshold : 50_000;
  if (abs === 0) return "ok";
  if (abs <= 10_000) return "minor";
  if (abs <= threshold) return "review";
  return "critical";
}

function countedCashFromDenominations(denominations?: Record<string, number>) {
  // Ada pecahan yang dihitung → total pecahan menjadi kas aktual (boleh 0 =
  // laci kosong). Tanpa pecahan → pakai actualCash yang diketik.
  if (!denominations || !Object.keys(denominations).some(isValidDenominationKey)) return null;
  return sumDenominations(denominations);
}

export async function createAuditLog(input: {
  actor: string;
  action: string;
  object: string;
  device: string;
  status?: string;
  metadata?: Record<string, unknown>;
}) {
  const db = getDb();

  await db.insert(auditLogs).values({
    time: nowTimeLabel(),
    actor: input.actor,
    action: input.action,
    object: input.object,
    device: input.device,
    status: input.status ?? "recorded",
    metadata: input.metadata,
  });
}

export function sessionPayload(garage: GarageSession) {
  return {
    user: {
      id: garage.user.id,
      name: garage.user.name,
      email: garage.user.email,
    },
    role: garage.profile.role,
    outlet: garage.profile.outlet,
    shift: garage.profile.shiftLabel,
    device: garage.profile.deviceLabel,
    workstation: garage.profile.workstation ?? null,
    position: garage.profile.position ?? null,
  };
}

export async function getDashboardData() {
  const db = getDb();
  const businessDay = await loadBusinessDayPolicy(db);
  const { start: todayStart, end: todayEnd } = getJakartaTodayRange(new Date(), businessDay);

  const [todayPaymentAgg] = await db
    .select({
      amount: sql<number>`coalesce(sum(${payments.amount}), 0)::int`,
      orderCount: sql<number>`count(distinct ${payments.orderId})::int`,
    })
    .from(payments)
    .innerJoin(orders, eq(payments.orderId, orders.id))
    .where(
      and(
        eq(payments.status, "captured"),
        eq(orders.status, "paid"),
        gte(orders.createdAt, todayStart),
        lt(orders.createdAt, todayEnd),
      ),
    );

  const [latestCashSession] = await db
    .select({
      discrepancy: cashSessions.discrepancy,
      discrepancyStatus: cashSessions.discrepancyStatus,
      status: cashSessions.status,
      expectedCash: cashSessions.expectedCash,
    })
    .from(cashSessions)
    .where(
      and(gte(cashSessions.openedAt, todayStart), lt(cashSessions.openedAt, todayEnd)),
    )
    .orderBy(desc(cashSessions.openedAt))
    .limit(1);

  const [activeOrders] = await db
    .select({ total: count() })
    .from(kitchenTickets)
    .where(or(eq(kitchenTickets.status, "queue"), eq(kitchenTickets.status, "cooking")));
  const [lowStock] = await db
    .select({ total: count() })
    .from(inventoryItems)
    .where(eq(inventoryItems.status, "low"));
  const [pendingApprovals] = await db
    .select({ total: count() })
    .from(approvals)
    .where(eq(approvals.status, "pending"));

  // Sales trend REAL per jam (08–19) dari payment captured hari ini — bukan mock.
  // Chart dashboard pakai tinggi relatif, jadi rupiah mentah aman dipakai.
  const salesTrendRows = await db
    .select({
      hour: sql<number>`extract(hour from ${orders.createdAt} AT TIME ZONE 'Asia/Jakarta')::int`,
      sales: sql<number>`coalesce(sum(${payments.amount}), 0)::bigint`,
    })
    .from(payments)
    .innerJoin(orders, eq(payments.orderId, orders.id))
    .where(
      and(
        eq(payments.status, "captured"),
        eq(orders.status, "paid"),
        gte(orders.createdAt, todayStart),
        lt(orders.createdAt, todayEnd),
      ),
    )
    .groupBy(sql`1`);
  const salesByHour = new Map<number, number>();
  for (const row of salesTrendRows) {
    salesByHour.set(Number(row.hour), Number(row.sales));
  }
  // Jendela chart: baseline jam operasional 08–19, tapi MELEBAR otomatis
  // mengikuti jam yang benar-benar ada penjualan (mis. sampai 22:00) supaya
  // omzet malam/pagi tidak pernah tersembunyi dari chart. (F-02)
  const saleHours = [...salesByHour.keys()];
  const startHour = Math.min(8, ...saleHours);
  const endHour = Math.max(19, ...saleHours);
  const computedSalesTrend = Array.from({ length: endHour - startHour + 1 }, (_, index) => {
    const hour = startHour + index;
    return { hour: String(hour).padStart(2, "0"), sales: salesByHour.get(hour) ?? 0 };
  });

  const todayRevenue = Number(todayPaymentAgg?.amount ?? 0);
  const todayOrderCount = Number(todayPaymentAgg?.orderCount ?? 0);
  const cashDiscrepancy = Number(latestCashSession?.discrepancy ?? 0);
  const expectedCash = Number(latestCashSession?.expectedCash ?? 0);
  const discrepancyPct =
    expectedCash > 0
      ? `${((Math.abs(cashDiscrepancy) / expectedCash) * 100).toFixed(2)}%`
      : latestCashSession?.status === "open"
        ? "shift masih open"
        : "belum closing";

  const cashTone =
    latestCashSession?.discrepancyStatus === "critical"
      ? "risk"
      : latestCashSession?.status === "open"
        ? "watch"
        : cashDiscrepancy !== 0
          ? "watch"
          : "good";

  return {
    headlineMetrics: [
      {
        id: "revenue",
        label: "Revenue hari ini",
        value: formatIdrShort(todayRevenue),
        delta: `${todayOrderCount} order paid`,
        tone: todayRevenue > 0 ? "good" : "watch",
      },
      {
        id: "cash",
        label: "Selisih kas",
        value: formatIdrShort(Math.abs(cashDiscrepancy)),
        delta: discrepancyPct,
        tone: cashTone,
      },
      {
        id: "orders",
        label: "Order aktif",
        value: String(activeOrders?.total ?? 0),
        delta: `${lowStock?.total ?? 0} stok low`,
        tone: "warn",
      },
      {
        id: "approvals",
        label: "Approval pending",
        value: String(pendingApprovals?.total ?? 0),
        delta: "risk gate",
        tone: (pendingApprovals?.total ?? 0) > 0 ? "risk" : "good",
      },
    ],
    salesTrend: computedSalesTrend,
    operationalSignals,
  };
}

// Best-seller: item paling laku berdasarkan total qty terjual 30 hari terakhir
// (mengecualikan order rejected/canceled). Dipakai untuk badge "Paling laku"
// di menu digital. Build-safe: kalau DB kosong, kembalikan array kosong.
export async function getBestSellerMenuItemIds(limit = 6): Promise<string[]> {
  try {
    const db = getDb();
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rows = await db
      .select({
        menuItemId: orderItems.menuItemId,
        sold: sql<number>`sum(${orderItems.qty})`.mapWith(Number),
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .where(
        and(
          isNotNull(orderItems.menuItemId),
          gte(orders.createdAt, since),
          sql`${orders.status} not in ('rejected','canceled','cancelled')`,
        ),
      )
      .groupBy(orderItems.menuItemId)
      .orderBy(desc(sql`sum(${orderItems.qty})`))
      .limit(limit);
    return rows
      .map((row) => row.menuItemId)
      .filter((id): id is string => Boolean(id));
  } catch {
    return [];
  }
}

export async function getMenuData(params?: {
  category?: string;
  q?: string;
  includeArchived?: boolean;
  includeCosting?: boolean;
  // "digital" = menu pelanggan (QR /order): hanya item yang ditandai tampil.
  channel?: "digital";
}) {
  const db = getDb();
  const filters = [];
  if (!params?.includeArchived) {
    filters.push(eq(menuItems.status, "active"));
  }
  if (params?.channel === "digital") {
    filters.push(eq(menuItems.showInDigitalMenu, true));
  }
  if (params?.category && params.category !== "All") {
    filters.push(eq(menuItems.category, params.category));
  }

  if (params?.q) {
    const search = `%${params.q}%`;
    filters.push(
      or(
        ilike(menuItems.id, search),
        ilike(menuItems.sku, search),
        ilike(menuItems.name, search),
        ilike(menuItems.category, search),
        ilike(menuItems.section, search),
      ),
    );
  }

  const itemRows = await db
    .select()
    .from(menuItems)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(menuItems.sortOrder, menuItems.name);

  if (!itemRows.length) {
    return [];
  }

  const variantRows = await db
    .select()
    .from(menuVariants)
    .where(
      inArray(
        menuVariants.itemId,
        itemRows.map((item) => item.id),
      ),
    )
    .orderBy(menuVariants.sortOrder);

  const variantsByItem = new Map<string, typeof variantRows>();
  for (const variant of variantRows) {
    variantsByItem.set(variant.itemId, [
      ...(variantsByItem.get(variant.itemId) ?? []),
      variant,
    ]);
  }

  const posInfo = await categoryPosInfo(db);
  const baseRows = itemRows.map((item) => ({
    id: item.id,
    sku: item.sku ?? undefined,
    name: item.name,
    category: item.category as MenuCategory,
    categoryId: item.categoryId ?? undefined,
    // Kelompok tombol POS dari master kategori (kategori baru tampil otomatis).
    menuGroup: (posInfo.get(item.category.toLowerCase())?.posGroup ?? undefined) as MenuGroupName | undefined,
    categorySortOrder: posInfo.get(item.category.toLowerCase())?.sortOrder ?? undefined,
    productType: (item.productType ?? "menu") as ProductType,
    brand: item.brand ?? undefined,
    barcode: item.barcode ?? undefined,
    section: item.section,
    variants: (variantsByItem.get(item.id) ?? []).map((variant) => ({
      id: variant.variantId,
      label: variant.label,
      price: variant.price,
      ...(params?.includeCosting ? { baseCost: variant.baseCost } : {}),
      ...(variant.sku ? { sku: variant.sku } : {}),
      ...(variant.barcode ? { barcode: variant.barcode } : {}),
      ...(variant.sellUnit ? { sellUnit: variant.sellUnit } : {}),
      ...(variant.unitContents != null ? { unitContents: Number(variant.unitContents) } : {}),
    })),
    stock: item.stock as "ready" | "limited" | "sold_out",
    status: item.status as "active" | "archived",
    prep: item.prep,
    tags: item.tags,
    imageUrl: item.imageUrl ?? undefined,
    description: item.description?.trim() || undefined,
    promoActive: item.promoActive ?? false,
    promoPrice: item.promoPrice ?? undefined,
    station: (item.station === "bar" || item.station === "dapur" || item.station === "none" ? item.station : null) as
      | "bar"
      | "dapur"
      | "none"
      | null,
    batchEligible: item.batchEligible ?? true,
    showInDigitalMenu: item.showInDigitalMenu ?? true,
    featured: item.featured ?? false,
    partner: undefined as GarageMenuItem["partner"],
  }));

  // Auto-habis (opsional, setting autoSoldOutFromStock): menu yang tidak bisa
  // dibuat 1 porsi dari stok bahan utama resepnya ditandai sold_out (badge HABIS
  // di POS & overlay Habis di menu digital). Override manual sold_out tetap.
  const [autoSoldOutRow] = await db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(eq(appSettings.key, "autoSoldOutFromStock"))
    .orderBy(sql`${appSettings.outletId} IS NULL`)
    .limit(1);
  if (autoSoldOutRow?.valueJson === true) {
    const { deriveSoldOutFromRecipes } = await import("@/lib/garage-coffee-availability");
    const stockRows = await db
      .select({
        itemId: menuRecipes.menuItemId,
        variantId: menuRecipes.variantId,
        qty: menuRecipes.qty,
        wastePct: menuRecipes.wastePct,
        onHand: inventoryItems.onHand,
        category: inventoryItems.category,
      })
      .from(menuRecipes)
      .innerJoin(inventoryItems, eq(inventoryItems.sku, menuRecipes.inventorySku))
      .where(
        and(
          eq(menuRecipes.status, "active"),
          inArray(
            menuRecipes.menuItemId,
            baseRows.map((row) => row.id),
          ),
        ),
      );
    for (const row of baseRows) {
      if (row.stock === "sold_out") continue;
      const lines = stockRows
        .filter((line) => line.itemId === row.id)
        .map((line) => ({
          variantId: line.variantId,
          qty: Number(line.qty),
          wastePct: Number(line.wastePct ?? 0),
          onHand: Number(line.onHand),
          category: line.category,
        }));
      if (deriveSoldOutFromRecipes(row.variants.map((variant) => variant.id), lines)) {
        row.stock = "sold_out";
      }
    }
  }

  // Smart Partner Hub: produk mitra mengikuti status mitra (aktif, BUKA/JEDA/TUTUP, last order). Hub mati di
  // outlet mitra → produk disembunyikan (perilaku lama). Selain itu tampil HABIS bila tidak bisa dipesan.
  const partnerRows = baseRows.filter((row) => (row.productType as string) === "partner");
  const hiddenPartnerIds = new Set<string>();
  if (partnerRows.length) {
    const links = await loadPartnerLinks(db, partnerRows.map((row) => row.id));
    const hubByOutlet = new Map<string, boolean>();
    const heartbeatByOutlet = new Map<string, number>();
    const hoursByOutlet = new Map<string, { open: string; close: string }>();
    for (const row of partnerRows) {
      const link = links.get(row.id);
      if (!link) {
        hiddenPartnerIds.add(row.id);
        continue;
      }
      if (!hubByOutlet.has(link.outletId)) {
        const outletSettings = await getAppSettings(link.outletId);
        hubByOutlet.set(link.outletId, outletSettings.partnerHubEnabled);
        heartbeatByOutlet.set(link.outletId, outletSettings.partnerHeartbeatMinutes);
        hoursByOutlet.set(link.outletId, { open: outletSettings.partnerServiceOpen, close: outletSettings.partnerServiceClose });
      }
      if (!hubByOutlet.get(link.outletId) || !link.linkActive || !["aktif", "dibekukan"].includes(link.partnerStatus)) {
        hiddenPartnerIds.add(row.id);
        continue;
      }
      const availability = {
        hubEnabled: true,
        partnerStatus: link.partnerStatus,
        operationalStatus: effectiveOperationalStatus({
          operationalStatus: link.rawOperationalStatus,
          operationalStatusAt: link.operationalStatusAt,
          lastSeenAt: link.lastSeenAt,
          heartbeatMinutes: heartbeatByOutlet.get(link.outletId),
        }),
        linkActive: link.linkActive,
        productStock: row.stock,
        lastOrderByDay: link.lastOrderByDay,
        serviceHours: hoursByOutlet.get(link.outletId) ?? null,
      };
      const label = partnerCardLabel(availability);
      // `label` = alasan tidak bisa dipesan; `note` = keterangan layanan (Jeda/Tutup/offline) — pesanan tetap boleh masuk.
      row.partner = { name: link.partnerName, label, note: partnerServiceNote(availability) };
      if (label) row.stock = "sold_out";
    }
  }
  const visibleRows = hiddenPartnerIds.size && !params?.includeArchived ? baseRows.filter((row) => !hiddenPartnerIds.has(row.id)) : baseRows;

  if (params?.channel === "digital") {
    // Item tanpa varian tidak bisa dipesan (harga kosong) — jangan tampil ke pelanggan.
    return visibleRows.filter((row) => row.variants.length > 0);
  }

  if (!params?.includeCosting) {
    return visibleRows;
  }

  const recipeRows = await db
    .select({
      menuItemId: menuRecipes.menuItemId,
      variantId: menuRecipes.variantId,
      inventorySku: menuRecipes.inventorySku,
      qty: menuRecipes.qty,
      unit: menuRecipes.unit,
      wastePct: menuRecipes.wastePct,
      status: menuRecipes.status,
      inventoryName: inventoryItems.name,
      unitCost: inventoryItems.unitCost,
    })
    .from(menuRecipes)
    .leftJoin(inventoryItems, eq(menuRecipes.inventorySku, inventoryItems.sku))
    .where(
      and(
        inArray(
          menuRecipes.menuItemId,
          itemRows.map((item) => item.id),
        ),
        inArray(menuRecipes.status, ["active", "draft"]),
      ),
    )
    .orderBy(menuRecipes.menuItemId, menuRecipes.variantId, menuRecipes.inventorySku);

  const recipesByItem = new Map<string, typeof recipeRows>();
  for (const recipe of recipeRows) {
    if (!recipe.menuItemId) continue;
    recipesByItem.set(recipe.menuItemId, [
      ...(recipesByItem.get(recipe.menuItemId) ?? []),
      recipe,
    ]);
  }

  return baseRows.map((item) => {
    const toLine = (recipe: (typeof recipeRows)[number]) => {
      const wasteMultiplier = 1 + Number(recipe.wastePct ?? 0) / 100;
      const lineCost = Math.round(
        Number(recipe.qty ?? 0) * Number(recipe.unitCost ?? 0) * wasteMultiplier,
      );
      return {
        variantId: recipe.variantId,
        inventorySku: recipe.inventorySku ?? "",
        inventoryName: recipe.inventoryName ?? undefined,
        qty: Number(recipe.qty ?? 0),
        unit: recipe.unit,
        wastePct: Number(recipe.wastePct ?? 0),
        unitCost: Number(recipe.unitCost ?? 0),
        lineCost,
      };
    };
    const lines = recipesByItem.get(item.id) ?? [];
    const recipes = lines.filter((recipe) => recipe.status === "active").map(toLine);
    return {
      ...item,
      recipes,
      // Resep usulan menunggu persetujuan (belum memotong stok / masuk HPP).
      draftRecipes: lines.filter((recipe) => recipe.status === "draft").map(toLine),
      recipeCost: recipes.reduce((sum, recipe) => sum + recipe.lineCost, 0),
    };
  });
}

export function slugifyMenuId(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function sectionForMenuCategory(category: MenuCategory) {
  return category === "Coffee" || category === "Non-Coffee" ? "Bar" : "Dapur";
}

export function normalizeVariantId(value: string | undefined, index: number) {
  const fallback = index === 0 ? "regular" : `variant-${index + 1}`;
  return slugifyMenuId(value || fallback) || fallback;
}

const MENU_SKU_PREFIX: Record<string, string> = {
  Coffee: "COF",
  "Non-Coffee": "NCOF",
  Makanan: "FOOD",
  Cemilan: "SNCK",
};

function menuSkuPrefix(category: string) {
  return MENU_SKU_PREFIX[category] ?? "GEN";
}

// Auto-generate SKU unik format <PREFIX>-<urut 3 digit> berdasar kategori.
// Cari nomor tertinggi yang sudah dipakai prefix tsb lalu +1 (toleran gap).
// Prefix dari master kategori (skuPrefix) bila diisi, lalu tabel bawaan.
export async function nextMenuSku(tx: GarageDb | GarageTx, category: string, categoryPrefix?: string | null) {
  const prefix = categoryPrefix?.trim() || menuSkuPrefix(category);
  const rows = await tx
    .select({ sku: menuItems.sku })
    .from(menuItems)
    .where(ilike(menuItems.sku, `${prefix}-%`));
  let max = 0;
  for (const row of rows) {
    const m = /^[A-Z]+-(\d+)$/.exec(row.sku ?? "");
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

// Normalisasi SKU manual: uppercase, hanya huruf/angka/dash. Kosong → null.
export function normalizeMenuSku(raw: string | undefined | null) {
  const trimmed = (raw ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  return trimmed || null;
}

// Harga efektif transaksi: pakai harga promo bila aktif, valid, dan lebih murah
// dari harga varian (promo hanya boleh mendiskon, tidak menaikkan harga).
function effectiveMenuPrice(
  variantPrice: number,
  promoActive: boolean | null | undefined,
  promoPrice: number | null | undefined,
) {
  if (promoActive && promoPrice != null && promoPrice > 0 && promoPrice < variantPrice) {
    return promoPrice;
  }
  return variantPrice;
}

// Normalisasi promo: aktif hanya bila toggle on DAN harga promo valid (> 0).
// promoPrice null saat tidak aktif supaya data bersih.
function normalizeMenuPromo(
  promoActive: boolean | undefined,
  promoPrice: number | null | undefined,
) {
  const price =
    promoPrice == null ? null : Math.max(0, Math.round(Number(promoPrice)));
  const active = Boolean(promoActive) && price != null && price > 0;
  return { promoActive: active, promoPrice: active ? price : null };
}

function normalizeMenuProductVariants(input: MenuProductInput["variants"], itemId: string) {
  if (!input.length) {
    throw new Error("Produk wajib punya minimal 1 varian harga.");
  }

  const variants = input.map((variant, index) => {
    const price = Math.round(Number(variant.price));
    if (!Number.isFinite(price) || price <= 0) {
      throw new Error("Harga varian wajib lebih dari 0.");
    }
    const baseCost = Math.max(0, Math.round(Number(variant.baseCost ?? 0)));
    if (!Number.isFinite(baseCost)) {
      throw new Error("Harga dasar/HPP wajib angka valid.");
    }
    const unitContents =
      variant.unitContents === undefined || variant.unitContents === null ? null : Number(variant.unitContents);
    if (unitContents !== null && (!Number.isFinite(unitContents) || unitContents <= 0)) {
      throw new Error(`Isi per satuan jual varian "${variant.label}" harus lebih dari 0.`);
    }
    return {
      itemId,
      variantId: normalizeVariantId(variant.id || variant.label, index),
      label: variant.label.trim() || "Regular",
      price,
      baseCost,
      sku: normalizeMenuSku(variant.sku),
      barcode: normalizeBarcode(variant.barcode),
      sellUnit: variant.sellUnit?.trim().toLowerCase() || null,
      unitContents,
      sortOrder: variant.sortOrder ?? index,
    };
  });

  for (const key of ["sku", "barcode"] as const) {
    const values = variants.map((variant) => variant[key]).filter((value): value is string => Boolean(value));
    const dup = values.find((value, index) => values.indexOf(value) !== index);
    if (dup) throw new Error(`${key === "sku" ? "SKU" : "Barcode"} varian duplikat: ${dup}.`);
  }

  const duplicateVariant = variants.find(
    (variant, index) =>
      variants.findIndex((entry) => entry.variantId === variant.variantId) !== index,
  );
  if (duplicateVariant) {
    throw new Error(`ID varian duplikat: ${duplicateVariant.variantId}.`);
  }

  return variants;
}

// Barcode: hanya angka/huruf (EAN/UPC/kode internal). Kosong → null.
export function normalizeBarcode(raw: string | undefined | null) {
  const trimmed = (raw ?? "").trim().replace(/\s+/g, "").toUpperCase().replace(/[^A-Z0-9-]/g, "");
  return trimmed || null;
}

/**
 * SKU & barcode unik lintas produk DAN varian (satu kode = satu barang). Kode
 * milik produk itu sendiri (itemId) diabaikan supaya edit tidak bentrok.
 */
async function assertUniqueProductCodes(
  tx: GarageDb | GarageTx,
  itemId: string,
  codes: { sku?: string | null; barcode?: string | null; variants?: Array<{ sku: string | null; barcode: string | null }> },
) {
  const skus = [codes.sku ?? null, ...(codes.variants ?? []).map((variant) => variant.sku)].filter(
    (value): value is string => Boolean(value),
  );
  const barcodes = [codes.barcode ?? null, ...(codes.variants ?? []).map((variant) => variant.barcode)].filter(
    (value): value is string => Boolean(value),
  );
  if (skus.length) {
    const [itemHit] = await tx
      .select({ id: menuItems.id, name: menuItems.name, sku: menuItems.sku })
      .from(menuItems)
      .where(and(inArray(menuItems.sku, skus), ne(menuItems.id, itemId)))
      .limit(1);
    const [variantHit] = await tx
      .select({ id: menuVariants.itemId, sku: menuVariants.sku })
      .from(menuVariants)
      .where(and(inArray(menuVariants.sku, skus), ne(menuVariants.itemId, itemId)))
      .limit(1);
    const hit = itemHit?.sku ?? variantHit?.sku;
    if (hit) throw new Error(`SKU "${hit}" sudah dipakai produk lain.`);
  }
  if (barcodes.length) {
    const [itemHit] = await tx
      .select({ barcode: menuItems.barcode })
      .from(menuItems)
      .where(and(inArray(menuItems.barcode, barcodes), ne(menuItems.id, itemId)))
      .limit(1);
    const [variantHit] = await tx
      .select({ barcode: menuVariants.barcode })
      .from(menuVariants)
      .where(and(inArray(menuVariants.barcode, barcodes), ne(menuVariants.itemId, itemId)))
      .limit(1);
    const hit = itemHit?.barcode ?? variantHit?.barcode;
    if (hit) throw new Error(`Barcode "${hit}" sudah dipakai produk lain.`);
    const dup = barcodes.find((value, index) => barcodes.indexOf(value) !== index);
    if (dup) throw new Error(`Barcode "${dup}" dipakai lebih dari sekali di produk ini.`);
  }
}

function normalizeMenuProductRecipes(
  input: MenuProductInput["recipes"] | undefined,
  itemId: string,
  validVariantIds: Set<string>,
) {
  if (!input?.length) return [];

  const recipes = input
    .map((recipe) => ({
      menuItemId: itemId,
      variantId:
        recipe.variantId && recipe.variantId !== "all"
          ? normalizeVariantId(recipe.variantId, 0)
          : "all",
      inventorySku: recipe.inventorySku.trim(),
      qty: Number(recipe.qty),
      unit: recipe.unit?.trim() || "unit",
      wastePct: Number(recipe.wastePct ?? 0),
      status: "active",
    }))
    .filter((recipe) => recipe.inventorySku);

  for (const recipe of recipes) {
    if (recipe.variantId !== "all" && !validVariantIds.has(recipe.variantId)) {
      throw new Error(`Varian resep tidak valid: ${recipe.variantId}.`);
    }
    if (!Number.isFinite(recipe.qty) || recipe.qty <= 0) {
      throw new Error("Qty resep bahan wajib lebih dari 0.");
    }
    if (!Number.isFinite(recipe.wastePct) || recipe.wastePct < 0 || recipe.wastePct > 100) {
      throw new Error("Waste resep harus 0-100%.");
    }
  }

  const duplicateRecipe = recipes.find(
    (recipe, index) =>
      recipes.findIndex(
        (entry) =>
          entry.variantId === recipe.variantId &&
          entry.inventorySku === recipe.inventorySku,
      ) !== index,
  );
  if (duplicateRecipe) {
    throw new Error(
      `Bahan resep duplikat: ${duplicateRecipe.variantId}/${duplicateRecipe.inventorySku}.`,
    );
  }

  return recipes;
}

export async function createMenuProduct(input: MenuProductInput, garage: GarageSession) {
  const db = getDb();
  const name = input.name.trim();
  const id = slugifyMenuId(input.id || name);
  if (!id || !name) {
    throw new Error("Nama produk wajib diisi.");
  }
  const variants = normalizeMenuProductVariants(input.variants, id);
  const recipes = normalizeMenuProductRecipes(
    input.recipes,
    id,
    new Set(variants.map((variant) => variant.variantId)),
  );

  const now = new Date();
  const [created] = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(eq(menuItems.id, id))
      .limit(1);
    if (existing) {
      throw new Error("ID produk sudah ada. Gunakan nama/ID lain.");
    }

    // Kategori wajib terdaftar & aktif di master kategori (bukan daftar di kode).
    await ensureCategoryLinks(tx);
    const category = await resolveCategoryForProduct(tx, { categoryId: input.categoryId, category: input.category });
    const productType = input.productType ?? (category.defaultProductType as ProductType);

    // SKU: pakai input manual bila ada (cek unik), kalau tidak auto-generate.
    let sku = normalizeMenuSku(input.sku);
    if (!sku) {
      sku = await nextMenuSku(tx, category.name, category.skuPrefix);
    }
    const barcode = normalizeBarcode(input.barcode);
    await assertUniqueProductCodes(tx, id, { sku, barcode, variants });

    const promo = normalizeMenuPromo(input.promoActive, input.promoPrice);
    const inserted = await tx
      .insert(menuItems)
      .values({
        id,
        sku,
        name,
        category: category.name,
        categoryId: category.id,
        productType,
        brand: input.brand?.trim() || null,
        barcode,
        section: input.section?.trim() || sectionForCategoryRecord(category),
        stock: input.stock ?? "ready",
        status: input.status ?? "active",
        prep: input.prep?.trim() || "10m",
        tags: (input.tags ?? []).filter((tag) => tag !== PARTNER_WEBSITE_TAG),
        promoActive: promo.promoActive,
        promoPrice: promo.promoPrice,
        // Routing produksi: override produk, kalau tidak ikut kategori.
        station: input.station ?? category.station,
        batchEligible: input.batchEligible ?? true,
        showInDigitalMenu: input.showInDigitalMenu ?? true,
        featured: input.featured ?? false,
        description: input.description?.trim() || null,
        sortOrder: input.sortOrder ?? 999,
        updatedAt: now,
      })
      .returning();

    await tx.insert(menuVariants).values(variants);
    if (recipes.length) {
      await tx.insert(menuRecipes).values(recipes);
    }
    await seedRetailStockCosts(tx, [id]);
    await syncRecipeBaseCosts(tx, { itemIds: [id] });

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Menu product created",
      object: name,
      device: garage.profile.deviceLabel,
      status: "recorded",
      metadata: {
        productId: id,
        category: category.name,
        categoryId: category.id,
        productType,
        sku,
        barcode,
        variants: variants.map((variant) => ({
          id: variant.variantId,
          label: variant.label,
          price: variant.price,
          baseCost: variant.baseCost,
          sku: variant.sku,
          barcode: variant.barcode,
          sellUnit: variant.sellUnit,
          unitContents: variant.unitContents,
        })),
        recipeLines: recipes.length,
      },
    });

    return inserted;
  });

  const [product] = await getMenuData({
    q: created.id,
    includeArchived: true,
    includeCosting: true,
  });
  return product ?? null;
}

// Simpan urutan tampil menu (POS & menu digital). `ids` = SEMUA produk aktif dalam urutan
// baru (kategori demi kategori), jadi urutan kategori ikut terjaga. sortOrder ditulis
// ulang berjarak 10 (0, 10, 20, …) supaya nilai ganda (mis. banyak 999) ikut rapi.
export async function reorderMenuProducts(ids: string[], garage: GarageSession) {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  if (unique.length !== ids.length) {
    throw new Error("Daftar urutan berisi produk duplikat.");
  }
  const db = getDb();
  const existing = await db
    .select({ id: menuItems.id })
    .from(menuItems)
    .where(inArray(menuItems.id, unique));
  if (existing.length !== unique.length) {
    throw new Error("Ada produk yang tidak ditemukan. Muat ulang daftar lalu coba lagi.");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    for (const [index, id] of unique.entries()) {
      await tx
        .update(menuItems)
        .set({ sortOrder: index * 10, updatedAt: now })
        .where(eq(menuItems.id, id));
    }
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Menu order updated",
      object: `${unique.length} produk`,
      device: garage.profile.deviceLabel,
      status: "updated",
      metadata: { order: unique },
    });
  });
  return { count: unique.length };
}

/**
 * Smart Partner Hub: ketersediaan produk mitra hanya diatur mitra (Portal Mitra) atau Owner/Manajer di Partner Hub
 * (setPartnerProductAvailability, tercatat di partner_events). Tanda HABIS kasir/produksi/menu tidak boleh
 * menimpanya — mis. "hapus semua tanda HABIS" tidak boleh membuka produk yang ditandai Habis oleh mitra.
 */
export class PartnerProductStockError extends Error {
  code = "PARTNER_PRODUCT_STOCK";
  constructor(name: string) {
    super(`${name} adalah produk mitra — status Tersedia/Habis diatur dari Portal Mitra atau Partner Hub.`);
  }
}

/** Edit produk mitra lewat form produk umum ditolak dengan arahan yang jelas (bukan "payload tidak valid"). */
export class PartnerProductEditError extends Error {
  code = "PARTNER_PRODUCT_EDIT";
  constructor(name: string, partnerName: string | null) {
    super(
      `${name} adalah produk mitra${partnerName ? ` ${partnerName}` : ""}. Harga, foto, deskripsi dan Tersedia/Habis diatur di Partner Hub → Kelola Mitra${partnerName ? ` → ${partnerName}` : ""}.`,
    );
  }
}

/** Pesan arahan bila id adalah produk mitra (null = bukan produk mitra). Dipakai route sebelum validasi payload. */
export async function partnerProductEditBlock(menuItemId: string): Promise<string | null> {
  const db = getDb();
  const [item] = await db.select({ name: menuItems.name, productType: menuItems.productType }).from(menuItems).where(eq(menuItems.id, menuItemId.trim())).limit(1);
  if (!item || (item.productType as string) !== "partner") return null;
  return new PartnerProductEditError(item.name, await partnerNameForMenuItem(db, menuItemId.trim())).message;
}

async function partnerNameForMenuItem(db: ReturnType<typeof getDb>, menuItemId: string) {
  const [row] = await db
    .select({ name: partners.name })
    .from(partnerProductLinks)
    .innerJoin(partners, eq(partnerProductLinks.partnerId, partners.id))
    .where(eq(partnerProductLinks.menuItemId, menuItemId))
    .limit(1);
  return row?.name ?? null;
}

export async function updateMenuProductStock(
  id: string,
  stock: "ready" | "limited" | "sold_out",
  garage: GarageSession,
) {
  const db = getDb();
  const now = new Date();
  const [current] = await db.select({ name: menuItems.name, productType: menuItems.productType }).from(menuItems).where(eq(menuItems.id, id)).limit(1);
  if (current && (current.productType as string) === "partner") throw new PartnerProductStockError(current.name);
  const [updated] = await db
    .update(menuItems)
    .set({ stock, updatedAt: now })
    .where(eq(menuItems.id, id))
    .returning();

  if (!updated) {
    return null;
  }

  await db.insert(auditLogs).values({
    time: nowTimeLabel(),
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Menu stock updated",
    object: updated.name,
    device: garage.profile.deviceLabel,
    status: stock,
    metadata: {
      productId: updated.id,
      stock,
      source: "cashier_digital_menu_control",
    },
  });

  return {
    id: updated.id,
    name: updated.name,
    category: updated.category as MenuCategory,
    section: updated.section,
    stock: updated.stock as "ready" | "limited" | "sold_out",
    status: updated.status as "active" | "archived",
    prep: updated.prep,
    tags: updated.tags,
  };
}

export async function getMenuProductAuditHistory(productId: string, params?: { limit?: number }) {
  const safeId = productId.trim();
  const limit = Math.max(1, Math.min(100, params?.limit ?? 30));
  const db = getDb();

  const rows = await db
    .select()
    .from(auditLogs)
    .where(
      and(
        ilike(auditLogs.action, "Menu%"),
        sql`${auditLogs.metadata}->>'productId' = ${safeId}`,
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    time: row.time,
    actor: row.actor,
    action: row.action,
    object: row.object,
    device: row.device,
    status: row.status,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function updateMenuProduct(
  id: string,
  input: MenuProductUpdateInput,
  garage: GarageSession,
) {
  const db = getDb();
  const safeId = id.trim();
  const [existing] = await db
    .select()
    .from(menuItems)
    .where(eq(menuItems.id, safeId))
    .limit(1);

  if (!existing) return null;

  // Produk mitra: harga (riwayat harga mitra), foto/deskripsi, tipe/station dan Tersedia/Habis diatur lewat
  // Partner Hub. Edit menu umum hanya boleh menyentuh urutan, unggulan dan tag (tag promosi website tetap dijaga).
  if ((existing.productType as string) === "partner") {
    const allowed = new Set(["tags", "sortOrder", "featured"]);
    const blocked = Object.entries(input).filter(([key, value]) => value !== undefined && !allowed.has(key));
    if (blocked.length) throw new PartnerProductEditError(existing.name, await partnerNameForMenuItem(db, existing.id));
  }

  const nextName = input.name?.trim();
  if (input.name !== undefined && !nextName) {
    throw new Error("Nama produk wajib diisi.");
  }

  const update: Partial<typeof menuItems.$inferInsert> = { updatedAt: new Date() };
  if (nextName !== undefined) update.name = nextName;
  const categoryChanged =
    (input.categoryId !== undefined && input.categoryId !== existing.categoryId) ||
    (input.category !== undefined && input.category.trim().toLowerCase() !== existing.category.toLowerCase());
  let nextCategory: Awaited<ReturnType<typeof resolveCategoryForProduct>> | null = null;
  if (categoryChanged) {
    nextCategory = await resolveCategoryForProduct(db, { categoryId: input.categoryId, category: input.category });
    update.category = nextCategory.name;
    update.categoryId = nextCategory.id;
    // Pindah kategori → routing & section ikut kategori baru kecuali station dikirim eksplisit.
    if (input.station === undefined) update.station = nextCategory.station;
    if (input.section === undefined) update.section = sectionForCategoryRecord(nextCategory);
  }
  if (input.section !== undefined) {
    update.section =
      input.section.trim() ||
      (nextCategory ? sectionForCategoryRecord(nextCategory) : sectionForMenuCategory(existing.category as MenuCategory));
  }
  if (input.productType !== undefined) update.productType = input.productType;
  if (input.brand !== undefined) update.brand = input.brand?.trim() || null;
  if (input.barcode !== undefined) update.barcode = normalizeBarcode(input.barcode);
  if (input.stock !== undefined && input.stock !== existing.stock) {
    if ((existing.productType as string) === "partner") throw new PartnerProductStockError(existing.name);
    update.stock = input.stock;
  }
  if (input.status !== undefined) update.status = input.status;
  if (input.prep !== undefined) update.prep = input.prep.trim() || "10m";
  // Tag "Promo Website" (media marketing mitra) hanya lewat setPartnerWebsitePromotion (Owner + syarat + log):
  // edit menu biasa tidak bisa menambah atau menghapusnya.
  if (input.tags !== undefined) {
    const keep = (existing.tags ?? []).includes(PARTNER_WEBSITE_TAG);
    update.tags = [...input.tags.filter((tag) => tag !== PARTNER_WEBSITE_TAG), ...(keep ? [PARTNER_WEBSITE_TAG] : [])];
  }
  if (input.sortOrder !== undefined) update.sortOrder = input.sortOrder;
  if (input.imageUrl !== undefined) update.imageUrl = input.imageUrl?.trim() || null;
  if (input.station !== undefined) update.station = input.station ?? null;
  if (input.batchEligible !== undefined) update.batchEligible = input.batchEligible;
  if (input.showInDigitalMenu !== undefined) update.showInDigitalMenu = input.showInDigitalMenu;
  if (input.featured !== undefined) update.featured = input.featured;
  if (input.description !== undefined) update.description = input.description?.trim() || null;
  if (input.sku !== undefined) {
    update.sku = normalizeMenuSku(input.sku);
  }
  if (input.promoActive !== undefined || input.promoPrice !== undefined) {
    // Pakai nilai existing bila salah satu field tidak dikirim, supaya partial
    // update tidak mematikan promo secara tak sengaja.
    const promo = normalizeMenuPromo(
      input.promoActive ?? existing.promoActive,
      input.promoPrice !== undefined ? input.promoPrice : existing.promoPrice,
    );
    update.promoActive = promo.promoActive;
    update.promoPrice = promo.promoPrice;
  }

  const variants =
    input.variants !== undefined
      ? normalizeMenuProductVariants(input.variants, safeId)
      : null;
  const recipes =
    input.recipes !== undefined
      ? normalizeMenuProductRecipes(
          input.recipes,
          safeId,
          new Set(
            (variants ?? (await db
              .select({ variantId: menuVariants.variantId })
              .from(menuVariants)
              .where(eq(menuVariants.itemId, safeId))))
              .map((variant) => variant.variantId),
          ),
        )
      : null;

  const beforeVariants = await db
    .select()
    .from(menuVariants)
    .where(eq(menuVariants.itemId, safeId))
    .orderBy(menuVariants.sortOrder);
  const snapshotVariant = (variant: {
    variantId: string;
    label: string;
    price: number;
    baseCost: number;
    sku: string | null;
    barcode: string | null;
    sellUnit: string | null;
    unitContents: number | null;
  }) => ({
    id: variant.variantId,
    label: variant.label,
    price: variant.price,
    baseCost: variant.baseCost,
    sku: variant.sku,
    barcode: variant.barcode,
    sellUnit: variant.sellUnit,
    unitContents: variant.unitContents,
  });

  await db.transaction(async (tx) => {
    await assertUniqueProductCodes(tx, safeId, {
      sku: update.sku !== undefined ? update.sku : null,
      barcode: update.barcode !== undefined ? update.barcode : null,
      variants: variants ?? [],
    });
    await tx.update(menuItems).set(update).where(eq(menuItems.id, safeId));
    if (variants) {
      await tx.delete(menuVariants).where(eq(menuVariants.itemId, safeId));
      await tx.insert(menuVariants).values(variants);
    }
    if (recipes) {
      // Form produk hanya mengelola resep AKTIF. Draft (resep usulan menunggu persetujuan)
      // & arsip (riwayat ditolak) tidak ikut terhapus saat produk disimpan tanpa resep.
      // Resep baru dari form menggantikan draft (sudah diperiksa Owner/Manajer di form);
      // baris arsip hanya dibuang bila kuncinya bentrok dengan baris baru (unique index).
      if (recipes.length) {
        await tx
          .delete(menuRecipes)
          .where(and(eq(menuRecipes.menuItemId, safeId), inArray(menuRecipes.status, ["active", "draft"])));
        for (const line of recipes) {
          await tx
            .delete(menuRecipes)
            .where(
              and(
                eq(menuRecipes.menuItemId, safeId),
                eq(menuRecipes.variantId, line.variantId ?? "all"),
                eq(menuRecipes.inventorySku, line.inventorySku ?? ""),
              ),
            );
        }
        await tx.insert(menuRecipes).values(recipes);
      } else {
        await tx.delete(menuRecipes).where(and(eq(menuRecipes.menuItemId, safeId), eq(menuRecipes.status, "active")));
      }
    }
    await seedRetailStockCosts(tx, [safeId]);
    await syncRecipeBaseCosts(tx, { itemIds: [safeId] });
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Menu product updated",
      object: nextName ?? existing.name,
      device: garage.profile.deviceLabel,
      status: input.status ?? "updated",
      metadata: {
        productId: safeId,
        fields: Object.keys(input),
        variants: variants?.map(snapshotVariant),
        recipeLines: recipes?.length,
        // Nilai sebelum & sesudah (riwayat harga, SKU/barcode, kategori, status).
        before: {
          name: existing.name,
          category: existing.category,
          productType: existing.productType,
          sku: existing.sku,
          barcode: existing.barcode,
          brand: existing.brand,
          status: existing.status,
          variants: beforeVariants.map(snapshotVariant),
        },
        after: {
          ...Object.fromEntries(
            Object.entries(update).filter(([key]) => key !== "updatedAt"),
          ),
          ...(variants ? { variants: variants.map(snapshotVariant) } : {}),
        },
      },
    });
  });

  const [product] = await getMenuData({
    q: safeId,
    includeArchived: true,
    includeCosting: true,
  });
  return product ?? null;
}

// Jumlah order_items yang pernah memakai produk ini (untuk guard hapus permanen).
export async function getMenuProductOrderCount(id: string) {
  const [row] = await getDb()
    .select({ n: count(orderItems.id) })
    .from(orderItems)
    .where(eq(orderItems.menuItemId, id.trim()));
  return Number(row?.n ?? 0);
}

export async function deleteMenuProduct(id: string, garage: GarageSession) {
  const db = getDb();
  const safeId = id.trim();
  const [existing] = await db
    .select({
      id: menuItems.id,
      name: menuItems.name,
      category: menuItems.category,
    })
    .from(menuItems)
    .where(eq(menuItems.id, safeId))
    .limit(1);

  if (!existing) return null;

  const [usage] = await db
    .select({ count: count(orderItems.id) })
    .from(orderItems)
    .where(eq(orderItems.menuItemId, safeId));
  const usedInOrders = Number(usage?.count ?? 0);
  await db.transaction(async (tx) => {
    await tx.delete(menuItems).where(eq(menuItems.id, safeId));
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Menu product permanently deleted",
      object: existing.name,
      device: garage.profile.deviceLabel,
      status: "deleted",
      metadata: {
        productId: safeId,
        category: existing.category,
        usedInOrders,
        historyPolicy: "order_items keep itemName, variantLabel, unitPrice, qty, and lineTotal snapshots",
      },
    });
  });

  return {
    id: existing.id,
    name: existing.name,
    usedInOrders,
    status: "deleted" as const,
  };
}

export async function getKitchenData(params?: {
  status?: string;
  station?: string;
}) {
  const filters = [];
  if (params?.status && params.status !== "all") {
    filters.push(eq(kitchenTickets.status, params.status));
  }

  if (params?.station && params.station !== "all") {
    filters.push(eq(kitchenTickets.station, params.station));
  }

  const rows = await getDb()
    .select()
    .from(kitchenTickets)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(kitchenTickets.createdAt))
    // Bounded: endpoint ini di-poll KDS/waiter terus-menerus. Tiket aktif selalu
    // yang terbaru, jadi 500 terbaru pasti mencakup seluruh queue aktif tanpa
    // menarik histori tiket lama yang membengkak seiring waktu.
    .limit(500);

  // Compute addonSequence per ticket — kitchen perlu tahu ini order ke-berapa
  // di session meja yang sama. Order pertama → seq=1 (no badge). Order kedua
  // dst → seq=2,3,... → render "ADD-ON #N" badge supaya barista/koki tahu
  // ini order tambahan ke meja yang sudah ada session.
  //
  // Grouping: by tableLabel, count UNIQUE orderId sorted by min createdAt.
  // Multi-station tickets dari 1 order yang sama (Food + Bar split) tidak
  // bikin seq +1 karena pakai orderId yang sama.
  const tableOrderMap = new Map<string, Map<string, Date>>();
  for (const row of rows) {
    if (!row.orderId || row.tableLabel === "Take Away" || row.tableLabel === "Delivery") {
      continue;
    }
    let orderMinDate = tableOrderMap.get(row.tableLabel);
    if (!orderMinDate) {
      orderMinDate = new Map();
      tableOrderMap.set(row.tableLabel, orderMinDate);
    }
    const existing = orderMinDate.get(row.orderId);
    if (!existing || row.createdAt < existing) {
      orderMinDate.set(row.orderId, row.createdAt);
    }
  }
  const sequenceByOrderId = new Map<string, number>();
  for (const [, orderMap] of tableOrderMap) {
    const sortedOrderIds = Array.from(orderMap.entries())
      .sort((a, b) => a[1].getTime() - b[1].getTime())
      .map(([orderId]) => orderId);
    sortedOrderIds.forEach((orderId, idx) => {
      sequenceByOrderId.set(orderId, idx + 1);
    });
  }

  // Nomor antrian harian (dari orders) untuk papan Siap — nomor pendek yang mudah
  // dicek & cocok dengan struk.
  const orderIds = Array.from(
    new Set(rows.map((r) => r.orderId).filter((id): id is string => Boolean(id))),
  );
  const queueNoByOrderId = new Map<string, number>();
  if (orderIds.length) {
    const qRows = await getDb()
      .select({ id: orders.id, queueNo: orders.queueNo })
      .from(orders)
      .where(inArray(orders.id, orderIds));
    for (const q of qRows) {
      if (q.queueNo != null) queueNoByOrderId.set(q.id, q.queueNo);
    }
  }

  return rows.map((row) => ({
    id: row.ticketNo,
    table: row.tableLabel,
    channel: row.channel,
    station: row.station,
    status: row.status,
    elapsed: row.elapsed,
    items: row.items,
    itemNotes: row.itemNotes,
    internalNotes: row.internalNotes ?? null,
    priority: row.priority,
    targetMinutes: row.targetMinutes,
    targetGroup: row.targetGroup,
    queueNo: row.orderId ? queueNoByOrderId.get(row.orderId) ?? null : null,
    acceptedAt: row.acceptedAt?.toISOString() ?? null,
    acceptedByName: row.acceptedByName,
    readyAt: row.readyAt?.toISOString() ?? null,
    readyByName: row.readyByName,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    deliveredByName: row.deliveredByName,
    claimedBy: row.claimedBy ?? null,
    claimedByName: row.claimedByName ?? null,
    claimedAt: row.claimedAt?.toISOString() ?? null,
    handoverAt: row.handoverAt?.toISOString() ?? null,
    handoverByName: row.handoverByName ?? null,
    customerName: row.customerName ?? null,
    orderNo: row.orderNo ?? null,
    orderId: row.orderId ?? null,
    issueReason: row.issueReason ?? null,
    createdAt: row.createdAt.toISOString(),
    // Sequence dalam session meja: 1 = order pertama, 2+ = addon
    addonSequence: row.orderId ? sequenceByOrderId.get(row.orderId) ?? 1 : 1,
  }));
}

export async function getKitchenPerformanceData(params?: {
  range?: string;
}) {
  const range = params?.range === "today" ? "today" : "month";
  const { start, end } =
    range === "today" ? getJakartaTodayRange() : getJakartaMonthRange();
  const db = getDb();
  const completedFilters = [gte(kitchenTickets.readyAt, start), lt(kitchenTickets.readyAt, end)];
  const activeFilters = or(
    eq(kitchenTickets.status, "queue"),
    eq(kitchenTickets.status, "cooking"),
    eq(kitchenTickets.status, "ready"),
  );

  const [completedRows, activeRows] = await Promise.all([
    db
      .select()
      .from(kitchenTickets)
      .where(and(...completedFilters))
      .orderBy(desc(kitchenTickets.readyAt)),
    db
      .select({ total: count() })
      .from(kitchenTickets)
      .where(activeFilters),
  ]);

  const buckets = new Map<
    string,
    {
      staffName: string;
      stations: Set<string>;
      totalTickets: number;
      totalProducts: number;
      onTimeProducts: number;
      onTimeTickets: number;
      lateTickets: number;
      productionMinutes: number[];
    }
  >();

  for (const ticket of completedRows) {
    if (!ticket.readyAt) {
      continue;
    }

    const staffName =
      ticket.readyByName ?? ticket.acceptedByName ?? "Belum tercatat";
    // Target waktu dihitung sejak pesanan masuk (sama dengan layar Bar/Dapur),
    // bukan sejak tombol Mulai — menunda Mulai tidak memperbaiki skor.
    const productionMinutes =
      minutesBetween(ticket.createdAt, ticket.readyAt) ??
      ticket.elapsed;
    const isLate = productionMinutes > ticket.targetMinutes;
    const bucket = buckets.get(staffName) ?? {
      staffName,
      stations: new Set<string>(),
      totalTickets: 0,
      totalProducts: 0,
      onTimeProducts: 0,
      onTimeTickets: 0,
      lateTickets: 0,
      productionMinutes: [],
    };
    const productCount = ticket.items.reduce(
      (sum, item) => sum + kitchenItemQuantity(item),
      0,
    );

    bucket.stations.add(ticket.station);
    bucket.totalTickets += 1;
    bucket.totalProducts += productCount;
    bucket.productionMinutes.push(productionMinutes);

    if (isLate) {
      bucket.lateTickets += 1;
    } else {
      bucket.onTimeTickets += 1;
      bucket.onTimeProducts += productCount;
    }

    buckets.set(staffName, bucket);
  }

  const rows = Array.from(buckets.values())
    .map((bucket) => {
      const avg =
        bucket.productionMinutes.length > 0
          ? bucket.productionMinutes.reduce((sum, value) => sum + value, 0) /
            bucket.productionMinutes.length
          : null;
      const lateRate =
        bucket.totalTickets > 0
          ? Number(((bucket.lateTickets / bucket.totalTickets) * 100).toFixed(1))
          : 0;

      return {
        staffName: bucket.staffName,
        stations: Array.from(bucket.stations).sort(),
        totalTickets: bucket.totalTickets,
        totalProducts: bucket.totalProducts,
        onTimeProducts: bucket.onTimeProducts,
        onTimeTickets: bucket.onTimeTickets,
        lateTickets: bucket.lateTickets,
        lateRate,
        score: Math.max(0, Math.round(100 - lateRate)),
        bonusPoints: bucket.onTimeProducts,
        warningLevel: kitchenWarningLevel(bucket.totalTickets, lateRate),
        avgProductionMinutes: avg == null ? null : Number(avg.toFixed(1)),
      };
    })
    .sort((left, right) => {
      const warningRank: Record<string, number> = {
        SP3: 4,
        SP2: 3,
        SP1: 2,
        "Data Belum Cukup": 1,
        Aman: 0,
      };
      const warningDelta =
        (warningRank[right.warningLevel] ?? 0) - (warningRank[left.warningLevel] ?? 0);
      if (warningDelta !== 0) {
        return warningDelta;
      }

      if (left.score !== right.score) {
        return left.score - right.score;
      }

      return right.totalTickets - left.totalTickets;
    });

  const durations = rows
    .map((row) => row.avgProductionMinutes)
    .filter((value): value is number => value != null);
  const totalTickets = rows.reduce((sum, row) => sum + row.totalTickets, 0);
  const totalProducts = rows.reduce((sum, row) => sum + row.totalProducts, 0);
  const totalScore = rows.reduce((sum, row) => sum + row.score, 0);
  const weightedMinutes = rows.reduce(
    (sum, row) => sum + (row.avgProductionMinutes ?? 0) * row.totalTickets,
    0,
  );

  return {
    range,
    generatedAt: new Date().toISOString(),
    summary: {
      onTimeTickets: rows.reduce((sum, row) => sum + row.onTimeTickets, 0),
      lateTickets: rows.reduce((sum, row) => sum + row.lateTickets, 0),
      totalTickets,
      totalProducts,
      bonusPoints: rows.reduce((sum, row) => sum + row.bonusPoints, 0),
      avgScore: rows.length ? Math.round(totalScore / rows.length) : null,
      avgProductionMinutes:
        durations.length && totalTickets
          ? Number((weightedMinutes / totalTickets).toFixed(1))
          : null,
      activeTickets: activeRows[0]?.total ?? 0,
    },
    rows,
  };
}

export async function getKitchenShiftReport(params: {
  date?: string;
  garage: GarageSession;
}) {
  const db = getDb();
  const date = params.date ?? jakartaDateKey(new Date());
  const { start, end } = jakartaDayRange(date);
  const outletId = params.garage.profile.outlet.id;

  const sessionRows = await db
    .select({
      id: cashSessions.id,
      status: cashSessions.status,
      openedAt: cashSessions.openedAt,
      closedAt: cashSessions.closedAt,
      cashierName: user.name,
    })
    .from(cashSessions)
    .innerJoin(staffProfiles, eq(staffProfiles.userId, cashSessions.openedBy))
    .leftJoin(user, eq(user.id, cashSessions.openedBy))
    .where(
      and(
        eq(cashSessions.outletId, outletId),
        eq(staffProfiles.role, "Kasir"),
        gte(cashSessions.openedAt, start),
        lt(cashSessions.openedAt, end),
      ),
    )
    .orderBy(asc(cashSessions.openedAt));

  const shifts = await Promise.all(
    sessionRows.map(async (session, index) => {
      const now = new Date();
      const rawEnd = session.closedAt ?? now;
      const windowEnd = rawEnd.getTime() > end.getTime() ? end : rawEnd;

      const [foodTickets, readyTickets, earningRows] = await Promise.all([
        db
          .select({
            id: kitchenTickets.id,
            status: kitchenTickets.status,
            items: kitchenTickets.items,
          })
          .from(kitchenTickets)
          .where(
            and(
              eq(kitchenTickets.station, "Food"),
              gte(kitchenTickets.createdAt, session.openedAt),
              lt(kitchenTickets.createdAt, windowEnd),
            ),
          ),
        db
          .select({
            id: kitchenTickets.id,
            items: kitchenTickets.items,
          })
          .from(kitchenTickets)
          .where(
            and(
              eq(kitchenTickets.station, "Food"),
              gte(kitchenTickets.readyAt, session.openedAt),
              lt(kitchenTickets.readyAt, windowEnd),
            ),
          ),
        db
          .select({
            role: staffEarnings.role,
            amount: sql<number>`coalesce(sum(${staffEarnings.amount}), 0)`.mapWith(Number),
          })
          .from(staffEarnings)
          .where(
            and(
              eq(staffEarnings.outletId, outletId),
              eq(staffEarnings.event, "ticket_ready"),
              eq(staffEarnings.itemKind, "food"),
              eq(staffEarnings.status, "accrued"),
              gte(staffEarnings.earnedAt, session.openedAt),
              lt(staffEarnings.earnedAt, windowEnd),
            ),
          )
          .groupBy(staffEarnings.role),
      ]);

      const kitchenFee = earningRows.reduce((sum, row) => sum + row.amount, 0);
      const totalItems = readyTickets.reduce(
        (sum, ticket) =>
          sum + ticket.items.reduce((itemSum, item) => itemSum + kitchenItemQuantity(item), 0),
        0,
      );

      return {
        sessionId: session.id,
        shiftNumber: index + 1,
        shiftLabel: shiftLabelForNumber(index + 1),
        cashierName: session.cashierName ?? "Kasir",
        status: session.status,
        openedAt: session.openedAt.toISOString(),
        closedAt: session.closedAt?.toISOString() ?? null,
        foodTickets: foodTickets.length,
        readyTickets: readyTickets.length,
        activeTickets: foodTickets.filter((ticket) =>
          ["queue", "cooking", "ready"].includes(ticket.status),
        ).length,
        totalItems,
        totalFee: kitchenFee,
        kitchenFee,
      };
    }),
  );

  return {
    date,
    generatedAt: new Date().toISOString(),
    shifts,
    totals: {
      shifts: shifts.length,
      foodTickets: shifts.reduce((sum, row) => sum + row.foodTickets, 0),
      readyTickets: shifts.reduce((sum, row) => sum + row.readyTickets, 0),
      activeTickets: shifts.reduce((sum, row) => sum + row.activeTickets, 0),
      totalItems: shifts.reduce((sum, row) => sum + row.totalItems, 0),
      totalFee: shifts.reduce((sum, row) => sum + row.totalFee, 0),
      kitchenFee: shifts.reduce((sum, row) => sum + row.kitchenFee, 0),
    },
  };
}

export async function getInventoryData(params?: {
  q?: string;
  category?: string;
  usageArea?: string;
  status?: string;
}) {
  const filters = [];
  if (params?.category && params.category !== "All") {
    filters.push(eq(inventoryItems.category, params.category));
  }

  if (params?.usageArea && params.usageArea !== "all") {
    filters.push(eq(inventoryItems.usageArea, params.usageArea));
  }

  if (params?.status && params.status !== "all") {
    filters.push(eq(inventoryItems.status, params.status));
  }

  if (params?.q) {
    const search = `%${params.q}%`;
    filters.push(
      or(
        ilike(inventoryItems.sku, search),
        ilike(inventoryItems.name, search),
        ilike(inventoryItems.alternativeName, search),
        ilike(inventoryItems.category, search),
        ilike(inventoryItems.usageArea, search),
        ilike(inventoryItems.packageSize, search),
      ),
    );
  }

  return getDb()
    .select()
    .from(inventoryItems)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(inventoryItems.category, inventoryItems.sku);
}

export async function getStockMovementData() {
  const rows = await getDb()
    .select()
    .from(stockMovements)
    .orderBy(desc(stockMovements.createdAt))
    .limit(24);

  return rows.map((row) => row.note);
}

// Movements detail per SKU untuk modal Inventory detail
export async function getStockMovementsForSku(sku: string, limit = 30) {
  const rows = await getDb()
    .select()
    .from(stockMovements)
    .where(eq(stockMovements.itemSku, sku))
    .orderBy(desc(stockMovements.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    note: row.note,
    qty: row.qty,
    actor: row.actor,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function getInventorySkuTimeline(sku: string) {
  const db = getDb();
  const [locations, receivings, transfers] = await Promise.all([
    db
      .select({
        id: inventoryLocationStocks.id,
        locationType: inventoryLocationStocks.locationType,
        locationKey: inventoryLocationStocks.locationKey,
        outletName: outlets.name,
        onHand: inventoryLocationStocks.onHand,
        min: inventoryLocationStocks.min,
        status: inventoryLocationStocks.status,
        movement: inventoryLocationStocks.movement,
        updatedAt: inventoryLocationStocks.updatedAt,
      })
      .from(inventoryLocationStocks)
      .leftJoin(outlets, eq(outlets.id, inventoryLocationStocks.outletId))
      .where(eq(inventoryLocationStocks.itemSku, sku))
      .orderBy(inventoryLocationStocks.locationType, inventoryLocationStocks.locationKey),
    db
      .select({
        id: supplierReceivings.id,
        code: supplierReceivings.code,
        invoiceNo: supplierReceivings.invoiceNo,
        totalAmount: supplierReceivings.totalAmount,
        receivedAt: supplierReceivings.receivedAt,
        qty: supplierReceivingItems.qty,
        unit: supplierReceivingItems.unit,
        unitCost: supplierReceivingItems.unitCost,
        lineTotal: supplierReceivingItems.lineTotal,
      })
      .from(supplierReceivingItems)
      .innerJoin(supplierReceivings, eq(supplierReceivings.id, supplierReceivingItems.receivingId))
      .where(eq(supplierReceivingItems.itemSku, sku))
      .orderBy(desc(supplierReceivings.receivedAt))
      .limit(20),
    db
      .select({
        id: inventoryTransferRequests.id,
        requestNo: inventoryTransferRequests.requestNo,
        outletName: outlets.name,
        station: inventoryTransferRequests.station,
        status: inventoryTransferRequests.status,
        createdAt: inventoryTransferRequests.createdAt,
        issuedAt: inventoryTransferRequests.issuedAt,
        requestedQty: inventoryTransferItems.requestedQty,
        issuedQty: inventoryTransferItems.issuedQty,
        unit: inventoryTransferItems.unit,
      })
      .from(inventoryTransferItems)
      .innerJoin(
        inventoryTransferRequests,
        eq(inventoryTransferRequests.id, inventoryTransferItems.requestId),
      )
      .leftJoin(outlets, eq(outlets.id, inventoryTransferRequests.outletId))
      .where(eq(inventoryTransferItems.itemSku, sku))
      .orderBy(desc(inventoryTransferRequests.createdAt))
      .limit(20),
  ]);

  return {
    locations: locations.map((row) => ({
      ...row,
      updatedAt: row.updatedAt.toISOString(),
    })),
    receivings: receivings.map((row) => ({
      ...row,
      receivedAt: row.receivedAt.toISOString(),
    })),
    transfers: transfers.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
      issuedAt: row.issuedAt?.toISOString() ?? null,
    })),
  };
}

export async function getInventoryLocationStockData(params?: {
  locationType?: "warehouse" | "outlet";
  outletId?: string;
}) {
  const filters = [];
  if (params?.locationType) filters.push(eq(inventoryLocationStocks.locationType, params.locationType));
  if (params?.outletId) filters.push(eq(inventoryLocationStocks.outletId, params.outletId));

  const rows = await getDb()
    .select({
      id: inventoryLocationStocks.id,
      itemSku: inventoryLocationStocks.itemSku,
      locationType: inventoryLocationStocks.locationType,
      locationKey: inventoryLocationStocks.locationKey,
      outletId: inventoryLocationStocks.outletId,
      outletName: outlets.name,
      outletCode: outlets.code,
      onHand: inventoryLocationStocks.onHand,
      min: inventoryLocationStocks.min,
      status: inventoryLocationStocks.status,
      movement: inventoryLocationStocks.movement,
      updatedAt: inventoryLocationStocks.updatedAt,
      name: inventoryItems.name,
      category: inventoryItems.category,
      usageArea: inventoryItems.usageArea,
      unit: inventoryItems.unit,
      unitCost: inventoryItems.unitCost,
    })
    .from(inventoryLocationStocks)
    .innerJoin(inventoryItems, eq(inventoryLocationStocks.itemSku, inventoryItems.sku))
    .leftJoin(outlets, eq(inventoryLocationStocks.outletId, outlets.id))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(inventoryLocationStocks.locationType, inventoryItems.category, inventoryItems.name);

  return rows.map((row) => ({
    ...row,
    updatedAt: row.updatedAt.toISOString(),
    stockValue: Math.round(row.onHand * row.unitCost),
  }));
}

export async function adjustInventoryLocationStock(
  input: LocationStockAdjustInput,
  garage: GarageSession,
) {
  const db = getDb();
  const qty = Number(input.qty);
  const note = input.note.trim();
  if (input.mode !== "clear" && (!Number.isFinite(qty) || qty <= 0)) {
    throw new Error("Qty adjustment wajib angka lebih dari 0.");
  }
  if (note.length < 3) {
    throw new Error("Catatan adjustment wajib diisi minimal 3 karakter.");
  }

  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();

  // Wire: lowStockThreshold dari /control/settings → recalc inventory status
  const policy = await getAppSettings(garage.profile.outlet.id);
  const lowStockThreshold = Number(policy.lowStockThreshold) || 0;

  const result = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: inventoryLocationStocks.id,
        itemSku: inventoryLocationStocks.itemSku,
        locationType: inventoryLocationStocks.locationType,
        locationKey: inventoryLocationStocks.locationKey,
        outletId: inventoryLocationStocks.outletId,
        onHand: inventoryLocationStocks.onHand,
        min: inventoryLocationStocks.min,
        itemName: inventoryItems.name,
        unit: inventoryItems.unit,
      })
      .from(inventoryLocationStocks)
      .innerJoin(inventoryItems, eq(inventoryItems.sku, inventoryLocationStocks.itemSku))
      .where(eq(inventoryLocationStocks.id, input.id))
      .limit(1);
    if (!current) throw new Error("Stok lokasi tidak ditemukan.");
    // SKU gudang (WMS) hanya boleh berubah lewat ledger WMS; jalur lokasi lama
    // menulis onHand mirror langsung → stok WMS dan laporan jadi tidak cocok.
    if (await isWmsManaged(tx, current.itemSku)) throw new InventoryWmsManagedError(current.itemSku);

    const signedQty =
      input.mode === "clear" ? -current.onHand : input.mode === "subtract" ? -qty : qty;
    // Anti stok minus: subtract yang melebihi onHand dilarang (clear aman karena = -onHand).
    if (input.mode === "subtract" && Number(current.onHand) + signedQty < 0) {
      throw new Error(
        `Stok tidak cukup untuk dikurangi: tersedia ${current.onHand} ${current.unit}, diminta ${qty} ${current.unit}.`,
      );
    }
    const nextOnHand = Math.max(0, Number((current.onHand + signedQty).toFixed(4)));
    const movementNote = `${current.locationType}_${input.mode}: ${note}`;

    const [updated] = await tx
      .update(inventoryLocationStocks)
      .set({
        onHand: nextOnHand,
        status: inventoryStatusFor(nextOnHand, current.min, lowStockThreshold),
        movement: movementNote,
        updatedAt: now,
      })
      .where(eq(inventoryLocationStocks.id, current.id))
      .returning();

    if (current.locationType === "warehouse") {
      await tx
        .update(inventoryItems)
        .set({
          onHand: nextOnHand,
          status: inventoryStatusFor(nextOnHand, current.min, lowStockThreshold),
          movement: movementNote,
          updatedAt: now,
        })
        .where(eq(inventoryItems.sku, current.itemSku));
    }

    await tx.insert(stockMovements).values({
      itemSku: current.itemSku,
      type: current.locationType === "warehouse" ? `warehouse_${input.mode}` : `outlet_${input.mode}`,
      note: `${current.itemName}: ${signedQty > 0 ? "+" : ""}${signedQty} ${current.unit} / ${note}`,
      qty: signedQty,
      actor,
    });

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Location stock adjusted",
      object: current.itemSku,
      device: garage.profile.deviceLabel,
      status: "recorded",
      metadata: {
        locationStockId: current.id,
        locationType: current.locationType,
        locationKey: current.locationKey,
        outletId: current.outletId,
        mode: input.mode,
        qty,
        previousOnHand: current.onHand,
        nextOnHand,
        note,
      },
    });

    return updated;
  });

  return serializeDateFields(result);
}

// threshold = lowStockThreshold dari settings (default 0 = pakai fallback 25%).
// Kalau threshold > 0, watch tier = onHand ≤ min + threshold (additive buffer).
function inventoryStatusFor(onHand: number, min: number, threshold = 0) {
  if (min > 0 && onHand <= min) return "low";
  const watchCutoff = threshold > 0 ? min + threshold : min * 1.25;
  if (min > 0 && onHand <= watchCutoff) return "watch";
  return "safe";
}

function inventoryUsageAreaFor(category: string, name = ""): "bar" | "dapur" | "general" {
  const text = `${category} ${name}`.toLowerCase();
  if (
    text.includes("operasional") ||
    text.includes("cleaning") ||
    text.includes("packaging") ||
    text.includes("consumable")
  ) {
    return "general";
  }
  if (
    text.includes("minuman") ||
    text.includes("coffee") ||
    text.includes("kopi") ||
    text.includes("espresso") ||
    text.includes("tea") ||
    text.includes("syrup") ||
    text.includes("flavor") ||
    text.includes("susu") ||
    text.includes("dairy") ||
    text.includes("matcha") ||
    text.includes("lemonade") ||
    text.includes("avocado") ||
    text.includes("mango") ||
    text.includes("taro") ||
    text.includes("red velvet") ||
    text.includes("cappucino")
  ) {
    return "bar";
  }
  return "dapur";
}

function normalizeInventoryUsageArea(
  usageArea: string | null | undefined,
  category: string,
  name = "",
): "bar" | "dapur" | "general" {
  if (usageArea === "bar" || usageArea === "dapur" || usageArea === "general") return usageArea;
  return inventoryUsageAreaFor(category, name);
}

// HPP per satuan stok boleh pecahan (Rp/ml, Rp/gr) — simpan 4 desimal sesuai
// kolom numeric(14,4); total rupiah (lineTotal/nilai stok) tetap dibulatkan.
function roundUnitCost(value: number) {
  return Math.max(0, Math.round(value * 10_000) / 10_000);
}

const WAREHOUSE_LOCATION_KEY = "warehouse";

function canManageWarehouseFlow(role: Role) {
  return role === "Owner" || role === "Manajer" || role === "Kasir";
}

function outletLocationKey(outletId: string) {
  return `outlet:${outletId}`;
}

function documentDateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  const second = String(date.getSeconds()).padStart(2, "0");
  const millis = String(date.getMilliseconds()).padStart(3, "0");
  return `${year}${month}${day}-${hour}${minute}${second}${millis}`;
}

function transferRequestNo(outletCode: string) {
  return `TRF-${outletCode}-${documentDateStamp()}`;
}

function supplierReceivingCode() {
  return `RCV-${documentDateStamp()}`;
}

function serializeDateFields<T extends Record<string, unknown>>(row: T) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      value instanceof Date ? value.toISOString() : value,
    ]),
  );
}

async function ensureLocationStock(
  tx: Pick<ReturnType<typeof getDb>, "select" | "insert">,
  input: {
    sku: string;
    locationType: "warehouse" | "outlet";
    locationKey: string;
    outletId?: string | null;
    min: number;
    movement?: string;
  },
) {
  const [existing] = await tx
    .select()
    .from(inventoryLocationStocks)
    .where(
      and(
        eq(inventoryLocationStocks.itemSku, input.sku),
        eq(inventoryLocationStocks.locationKey, input.locationKey),
      ),
    )
    .limit(1);
  if (existing) return existing;

  const [created] = await tx
    .insert(inventoryLocationStocks)
    .values({
      itemSku: input.sku,
      locationType: input.locationType,
      locationKey: input.locationKey,
      outletId: input.outletId ?? null,
      onHand: 0,
      min: input.min,
      status: inventoryStatusFor(0, input.min),
      movement: input.movement ?? "Location stock initialized",
    })
    .returning();

  return created;
}

export async function createInventoryItem(input: InventoryItemInput, garage: GarageSession) {
  const db = getDb();
  const sku = input.sku.trim().toUpperCase();
  const name = input.name.trim();
  const category = input.category.trim();
  const usageArea = normalizeInventoryUsageArea(input.usageArea, category, name);
  const unit = input.unit.trim();
  const packageSize = input.packageSize.trim();
  const onHand = Number(input.onHand);
  const min = Number(input.min);
  const unitCost = roundUnitCost(Number(input.unitCost ?? 0));

  if (!sku || !name || !category || !unit || !packageSize) {
    throw new Error("SKU, nama, kategori, unit, dan package size wajib diisi.");
  }
  if (!Number.isFinite(onHand) || onHand < 0 || !Number.isFinite(min) || min < 0) {
    throw new Error("Stok on hand dan minimum stok harus angka >= 0.");
  }
  if (!Number.isFinite(unitCost)) {
    throw new Error("Unit cost harus angka valid.");
  }

  const now = new Date();
  const [created] = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ sku: inventoryItems.sku })
      .from(inventoryItems)
      .where(eq(inventoryItems.sku, sku))
      .limit(1);
    if (existing) {
      throw new Error("SKU gudang sudah ada. Gunakan SKU lain.");
    }

    const inserted = await tx
      .insert(inventoryItems)
      .values({
        sku,
        name,
        alternativeName: input.alternativeName?.trim() || "-",
        category,
        usageArea,
        unit,
        packageSize,
        unitCost,
        onHand,
        min,
        status: inventoryStatusFor(onHand, min),
        movement: input.movement?.trim() || "SKU gudang dibuat",
        updatedAt: now,
      })
      .returning();

    await tx.insert(inventoryLocationStocks).values({
      itemSku: sku,
      locationType: "warehouse",
      locationKey: WAREHOUSE_LOCATION_KEY,
      outletId: null,
      onHand,
      min,
      status: inventoryStatusFor(onHand, min),
      movement: input.movement?.trim() || "SKU gudang dibuat",
      updatedAt: now,
    });

    if (onHand > 0) {
      await tx.insert(stockMovements).values({
        itemSku: sku,
        type: "opening_stock",
        note: `Opening stock: ${onHand} ${unit}`,
        qty: onHand,
        actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      });
    }

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Warehouse SKU created",
      object: sku,
      device: garage.profile.deviceLabel,
      status: "recorded",
      metadata: {
        sku,
        name,
        category,
        usageArea,
        onHand,
        min,
        unitCost,
      },
    });

    return inserted;
  });

  return created;
}

export async function getFinanceSummary(params?: { outletId?: string; openedBy?: string }) {
  const db = getDb();
  const paymentRows = await db
    .select({
      method: payments.method,
      amount: sql<number>`coalesce(sum(${payments.amount}), 0)::int`,
    })
    .from(payments)
    .where(eq(payments.status, "captured"))
    .groupBy(payments.method);
  const total = paymentRows.reduce((sum, row) => sum + Number(row.amount), 0);
  const [cashSession] = await db
    .select()
    .from(cashSessions)
    .where(
      params?.outletId || params?.openedBy
        ? and(
            params.outletId ? eq(cashSessions.outletId, params.outletId) : undefined,
            params.openedBy ? eq(cashSessions.openedBy, params.openedBy) : undefined,
          )
        : undefined,
    )
    .orderBy(desc(cashSessions.openedAt))
    .limit(1);

  return {
    cashSession: cashSession
      ? {
          id: cashSession.id,
          code: cashSession.code,
          openingCash: cashSession.openingCash,
          expectedCash: cashSession.expectedCash,
          actualCash: cashSession.actualCash,
          discrepancy: cashSession.discrepancy,
      status: cashSession.status,
      checklist: cashSession.checklist,
      denominations: cashSession.denominations,
      closingNote: cashSession.closingNote,
      discrepancyStatus: cashSession.discrepancyStatus,
      managerSignOffAt: cashSession.managerSignOffAt?.toISOString() ?? null,
      openedAt: cashSession.openedAt.toISOString(),
    }
      : {
          id: null,
          code: "CS-PENDING",
          openingCash: 0,
          expectedCash: 0,
          actualCash: null,
          discrepancy: 0,
          status: "missing",
          checklist: fallbackClosingChecklist,
          denominations: {},
          closingNote: null,
          discrepancyStatus: "missing",
          managerSignOffAt: null,
        },
    paymentBreakdown: paymentRows.map((row) => ({
      method: row.method,
      amount: Number(row.amount),
      share: total ? Math.round((Number(row.amount) / total) * 100) : 0,
    })),
  };
}

export async function getFinanceOverview() {
  const db = getDb();
  const businessDay = await loadBusinessDayPolicy(db);
  const { start: todayStart, end: todayEnd } = getJakartaTodayRange(new Date(), businessDay);
  const { start: monthStart, end: monthEnd } = getJakartaMonthRange(new Date(), businessDay);

  // Today metrics from paid orders.
  const [todayAgg] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${orders.total}), 0)::int`,
      orderCount: sql<number>`count(*)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.status, "paid"),
        gte(orders.createdAt, todayStart),
        lt(orders.createdAt, todayEnd),
      ),
    );

  const todayMethodRows = await db
    .select({
      method: payments.method,
      amount: sql<number>`coalesce(sum(${payments.amount}), 0)::int`,
    })
    .from(payments)
    .innerJoin(orders, eq(payments.orderId, orders.id))
    .where(
      and(
        eq(payments.status, "captured"),
        eq(orders.status, "paid"),
        gte(orders.createdAt, todayStart),
        lt(orders.createdAt, todayEnd),
      ),
    )
    .groupBy(payments.method);
  const todayPaymentTotal = todayMethodRows.reduce(
    (sum, row) => sum + Number(row.amount ?? 0),
    0,
  );

  const cashCollected = todayMethodRows
    .filter((row) => isCashMethod(row.method))
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const nonCashCollected = todayMethodRows
    .filter((row) => !isCashMethod(row.method))
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);

  // Staff fee liability.
  const [accruedRow] = await db
    .select({
      total: sql<number>`coalesce(sum(${staffEarnings.amount}), 0)::int`,
      cnt: sql<number>`count(*)::int`,
    })
    .from(staffEarnings)
    .where(eq(staffEarnings.status, "accrued"));

  const [approvedRow] = await db
    .select({
      total: sql<number>`coalesce(sum(${staffEarningPayouts.totalAmount}), 0)::int`,
      cnt: sql<number>`count(*)::int`,
    })
    .from(staffEarningPayouts)
    .where(eq(staffEarningPayouts.status, "approved"));

  // Recent paid orders (today, latest 10).
  const recentOrders = await db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      channel: orders.channel,
      total: orders.total,
      tableLabel: orders.tableLabel,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(eq(orders.status, "paid"))
    .orderBy(desc(orders.createdAt))
    .limit(15);

  const recentOrderIds = recentOrders.map((row) => row.id);
  const paymentMethods = recentOrderIds.length
    ? await db
        .select({
          orderId: payments.orderId,
          method: payments.method,
          amount: payments.amount,
        })
        .from(payments)
        .where(
          and(
            inArray(payments.orderId, recentOrderIds),
            eq(payments.status, "captured"),
          ),
        )
    : [];
  const methodByOrder = new Map<string, { method: string; amount: number }>();
  for (const row of paymentMethods) {
    if (!row.orderId) continue;
    if (!methodByOrder.has(row.orderId)) {
      methodByOrder.set(row.orderId, { method: row.method, amount: Number(row.amount) });
    }
  }

  const [monthAgg] = await db
    .select({
      revenue: sql<number>`coalesce(sum(${orders.total}), 0)::int`,
      discounts: sql<number>`coalesce(sum(${orders.discount}), 0)::int`,
      orderCount: sql<number>`count(*)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.status, "paid"),
        gte(orders.createdAt, monthStart),
        lt(orders.createdAt, monthEnd),
      ),
    );

  const weekRows = await db
    .select({
      week: sql<number>`least(4, greatest(1, floor((extract(day from ${orders.createdAt}) - 1) / 7) + 1))::int`,
      revenue: sql<number>`coalesce(sum(${orders.total}), 0)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.status, "paid"),
        gte(orders.createdAt, monthStart),
        lt(orders.createdAt, monthEnd),
      ),
    )
    .groupBy(sql`least(4, greatest(1, floor((extract(day from ${orders.createdAt}) - 1) / 7) + 1))::int`);

  const lowStockRows = await db
    .select({
      sku: inventoryItems.sku,
      name: inventoryItems.name,
      onHand: inventoryItems.onHand,
      min: inventoryItems.min,
      unit: inventoryItems.unit,
    })
    .from(inventoryItems)
    .where(eq(inventoryItems.status, "low"))
    .orderBy(inventoryItems.onHand)
    .limit(3);

  const todayRecipeCostRows = await db
    .select({
      orderId: orderItems.orderId,
      orderQty: orderItems.qty,
      recipeQty: menuRecipes.qty,
      wastePct: menuRecipes.wastePct,
      unitCost: inventoryItems.unitCost,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .innerJoin(
      menuRecipes,
      and(
        eq(orderItems.menuItemId, menuRecipes.menuItemId),
        eq(menuRecipes.status, "active"),
        or(eq(menuRecipes.variantId, orderItems.variantId), eq(menuRecipes.variantId, "all")),
      ),
    )
    .leftJoin(inventoryItems, eq(menuRecipes.inventorySku, inventoryItems.sku))
    .where(
      and(
        eq(orders.status, "paid"),
        gte(orders.createdAt, todayStart),
        lt(orders.createdAt, todayEnd),
      ),
    );

  const todayExpenseRows = await db
    .select({
      category: expenses.category,
      amount: sql<number>`coalesce(sum(${expenses.amount}), 0)::int`,
    })
    .from(expenses)
    .where(
      and(
        inArray(expenses.status, ["recorded", "approved", "paid"]),
        gte(expenses.expenseDate, todayStart),
        lt(expenses.expenseDate, todayEnd),
      ),
    )
    .groupBy(expenses.category);

  const [todayPendingExpenseRow] = await db
    .select({
      amount: sql<number>`coalesce(sum(${expenses.amount}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.status, "pending_approval"),
        gte(expenses.expenseDate, todayStart),
        lt(expenses.expenseDate, todayEnd),
      ),
    );

  const [todayCashExpenseRow] = await db
    .select({
      amount: sql<number>`coalesce(sum(${expenses.amount}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(expenses)
    .where(
      and(
        inArray(expenses.status, ["recorded", "approved", "paid"]),
        eq(expenses.paymentMethod, "Cash"),
        gte(expenses.expenseDate, todayStart),
        lt(expenses.expenseDate, todayEnd),
      ),
    );

  const monthExpenseRows = await db
    .select({
      category: expenses.category,
      amount: sql<number>`coalesce(sum(${expenses.amount}), 0)::int`,
    })
    .from(expenses)
    .where(
      and(
        inArray(expenses.status, ["recorded", "approved", "paid"]),
        gte(expenses.expenseDate, monthStart),
        lt(expenses.expenseDate, monthEnd),
      ),
    )
    .groupBy(expenses.category);

  const settlementRows = await db
    .select()
    .from(paymentSettlements)
    .where(
      and(
        gte(paymentSettlements.settlementDate, todayStart),
        lt(paymentSettlements.settlementDate, todayEnd),
      ),
    )
    .orderBy(desc(paymentSettlements.createdAt))
    .limit(12);

  const supplierInvoiceRows = await db
    .select({
      id: supplierInvoices.id,
      invoiceNo: supplierInvoices.invoiceNo,
      dueDate: supplierInvoices.dueDate,
      amount: supplierInvoices.amount,
      paidAmount: supplierInvoices.paidAmount,
      status: supplierInvoices.status,
      supplierName: suppliers.name,
    })
    .from(supplierInvoices)
    .leftJoin(suppliers, eq(supplierInvoices.supplierId, suppliers.id))
    .where(inArray(supplierInvoices.status, ["unpaid", "due", "overdue", "partial"]))
    .orderBy(supplierInvoices.dueDate)
    .limit(12);

  const [latestCashSession] = await db
    .select()
    .from(cashSessions)
    .orderBy(desc(cashSessions.openedAt))
    .limit(1);

  const dailyRevenue = Number(todayAgg?.revenue ?? 0);
  const dailyOrderCount = Number(todayAgg?.orderCount ?? 0);
  const monthRevenue = Number(monthAgg?.revenue ?? 0);
  const monthDiscounts = Number(monthAgg?.discounts ?? 0);
  // P&L dari Financial Engine (finance-control) — tanpa persentase karangan.
  const engine = await getFinanceEngineSummary();
  const marketingOf = (lines: Record<string, number>) => (lines["Iklan"] ?? 0) + (lines["Marketing"] ?? 0);
  const recipeCogs = Math.round(
    todayRecipeCostRows.reduce((sum, row) => {
      const unitCost = Number(row.unitCost ?? 0);
      const qty = Number(row.recipeQty ?? 0) * Number(row.orderQty ?? 0);
      const wasteMultiplier = 1 + Math.max(0, Number(row.wastePct ?? 0)) / 100;
      return sum + unitCost * qty * wasteMultiplier;
    }, 0),
  );
  const dailyCogs = engine.today.cogs;
  const dailyMarketing = marketingOf(engine.today.costLines);
  const dailyOpsExpense = engine.today.operatingExpense - dailyMarketing;
  const dailyPayrollAccrual = engine.today.payroll;
  const dailyOther = engine.today.nonOperatingExpense;
  const dailyExpense = dailyCogs + dailyOpsExpense + dailyPayrollAccrual + dailyMarketing + dailyOther;
  const dailyGrossProfit = engine.today.grossProfit;
  const dailyNetProfit = engine.today.netProfit;
  // Mode belanja gudang: rasio bahan dihitung bulan berjalan (belanja ÷ omzet)
  // supaya hari belanja stok besar tidak memicu alarm palsu.
  const ratioBase = (engine.config.cogsBasis ?? "purchase") === "purchase" ? engine.month : engine.today;
  const foodCostRatio = ratioBase.netSales
    ? Number(((ratioBase.cogs / ratioBase.netSales) * 100).toFixed(1))
    : 0;
  const averageOrderValue = dailyOrderCount ? Math.round(dailyRevenue / dailyOrderCount) : 0;
  const bomCoverage = await getMenuBomCoverage();
  const marginRows = await getMenuMarginReport();
  const lowMarginItems = marginRows.filter(
    (row) => row.ingredients > 0 && row.marginPct < 25,
  );
  const noBomSelling = marginRows.filter((row) => row.ingredients === 0 && row.price > 0);

  const monthCogs = engine.month.cogs;
  const monthPayroll = engine.month.payroll;
  const monthMarketing = marketingOf(engine.month.costLines);
  const monthOperational = engine.month.operatingExpense - monthMarketing;
  const monthOther = engine.month.nonOperatingExpense;
  const monthNetRevenue = engine.month.netSales;
  const monthGrossProfit = engine.month.grossProfit;
  const monthNetProfit = engine.month.netProfit;
  const monthTargetToDate = (() => {
    const target = engine.config.netProfitTargetMonthly;
    if (!target) return null;
    const monthStart = `${engine.todayKey.slice(0, 8)}01`;
    const from = engine.config.businessStartDate > monthStart ? engine.config.businessStartDate : monthStart;
    if (from > engine.todayKey) return null;
    const activeDays = Math.round((Date.parse(engine.todayKey) - Date.parse(from)) / 86_400_000) + 1;
    return Math.round((target / daysInMonth(engine.todayKey)) * activeDays);
  })();

  const supplierPayables = supplierInvoiceRows.length
    ? supplierInvoiceRows.map((row) => ({
        id: row.id,
        supplier: row.supplierName ?? "Supplier",
        invoiceNo: row.invoiceNo,
        dueDate: new Intl.DateTimeFormat("id-ID", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          timeZone: "Asia/Jakarta",
        }).format(row.dueDate),
        amount: Math.max(0, row.amount - row.paidAmount),
        status:
          row.status === "overdue"
            ? "OVERDUE"
            : row.status === "due"
              ? "Jatuh Tempo"
              : row.status === "partial"
                ? "Partial"
                : "Belum Bayar",
      }))
    : [];
  const supplierDue = supplierPayables
    .filter((row) => row.status === "Jatuh Tempo" || row.status === "OVERDUE")
    .reduce((sum, row) => sum + row.amount, 0);
  const supplierOverdue = supplierPayables
    .filter((row) => row.status === "OVERDUE")
    .reduce((sum, row) => sum + row.amount, 0);

  const cashflowWeeks = Array.from({ length: 4 }, (_, index) => {
    const week = index + 1;
    const cashIn = Number(weekRows.find((row) => Number(row.week) === week)?.revenue ?? 0);
    // Cash out aktual (semua expense) dari engine, dikelompokkan per minggu.
    const cashOut = engine.monthFigures
      .filter((day) => Math.min(4, Math.floor((Number(day.date.slice(8, 10)) - 1) / 7) + 1) === week)
      .reduce((sum, day) => sum + day.cashOut, 0);
    return {
      period: `Week ${week}`,
      cashIn,
      cashOut,
      netFlow: cashIn - cashOut,
    };
  });
  const cashflowCashIn = cashflowWeeks.reduce((sum, row) => sum + row.cashIn, 0);
  const cashflowCashOut = cashflowWeeks.reduce((sum, row) => sum + row.cashOut, 0);
  const supplierAlert = supplierPayables.find((row) => row.status === "OVERDUE");
  const paymentAlert = todayMethodRows.find((row) => row.method === "E-Wallet");
  const alerts = [
    ...lowStockRows.map((row) => ({
      type: "LOW STOCK",
      level: "WARNING",
      message: `${row.name} tersisa ${row.onHand}${row.unit} (minimum stok: ${row.min}${row.unit})`,
      time: "Auto",
    })),
    supplierAlert
      ? {
          type: "OVERDUE",
          level: "CRITICAL",
          message: `Invoice ${supplierAlert.supplier} jatuh tempo ${formatIdrShort(supplierAlert.amount)}`,
          time: "Hari ini",
        }
      : null,
    paymentAlert
      ? {
          type: "SETTLEMENT",
          level: "WARNING",
          message: `Settlement ${paymentAlert.method} ${formatIdrShort(Number(paymentAlert.amount))} perlu dicek`,
          time: "Auto",
        }
      : null,
    {
      type: "CASHFLOW",
      level: cashflowCashIn - cashflowCashOut >= 0 ? "INFO" : "WARNING",
      message: `Net cashflow bulan ini ${formatIdrShort(cashflowCashIn - cashflowCashOut)}`,
      time: "Auto",
    },
  ].filter((row): row is { type: string; level: string; message: string; time: string } => Boolean(row));

  const guardRisks = [
    latestCashSession && latestCashSession.status === "closed" && Math.abs(latestCashSession.discrepancy) > 10000
      ? {
          area: "Cash closing",
          level: "critical",
          message: `Selisih kas ${formatIdrShort(Math.abs(latestCashSession.discrepancy))}; wajib review bukti shift.`,
        }
      : latestCashSession && latestCashSession.status === "open"
        ? {
            area: "Cash closing",
            level: "watch",
            message: "Cash session masih open; closing final belum dikunci.",
          }
        : null,
    settlementRows.some((row) => row.status === "mismatch")
      ? {
          area: "Settlement",
          level: "critical",
          message: "Ada settlement mismatch antara POS dan bank/provider.",
        }
      : settlementRows.some((row) => row.status !== "settled")
        ? {
            area: "Settlement",
            level: "watch",
            message: "Masih ada settlement pending/processing yang perlu dicocokkan.",
          }
        : null,
    supplierOverdue > 0
      ? {
          area: "Supplier payable",
          level: "critical",
          message: `Hutang supplier overdue ${formatIdrShort(supplierOverdue)}.`,
        }
      : supplierDue > 0
        ? {
            area: "Supplier payable",
            level: "watch",
            message: `Hutang jatuh tempo ${formatIdrShort(supplierDue)}.`,
          }
        : null,
    foodCostRatio > 42
      ? {
          area: "Food cost",
          level: "critical",
          message: `Food cost ${foodCostRatio}% di atas batas aman coffee shop.`,
        }
      : foodCostRatio > 36
        ? {
            area: "Food cost",
            level: "watch",
            message: `Food cost ${foodCostRatio}% perlu dipantau lewat BOM dan waste.`,
          }
        : null,
    monthNetProfit < 0
      ? {
          area: "P&L",
          level: "critical",
          message: `Net profit bulan berjalan negatif ${formatIdrShort(Math.abs(monthNetProfit))}.`,
        }
      : dailyNetProfit < 0
        ? {
            area: "P&L",
            level: "watch",
            message: "Net profit hari ini negatif; cek expense harian dan diskon.",
          }
        : null,
    // Patokan balik modal: profit bulan berjalan vs target prorata s/d hari ini.
    monthTargetToDate !== null && monthNetProfit >= 0 && monthNetProfit < monthTargetToDate
      ? {
          area: "Target profit",
          level: "watch",
          message: `Profit bersih bulan ini ${formatIdrShort(monthNetProfit)} di bawah target s/d hari ini ${formatIdrShort(monthTargetToDate)}.`,
        }
      : null,
    lowStockRows.length
      ? {
          area: "Inventory cost",
          level: "watch",
          message: `${lowStockRows.length} bahan low/critical bisa mengganggu penjualan dan HPP.`,
        }
      : null,
    bomCoverage.coveragePct < 60
      ? {
          area: "BOM coverage",
          level: "critical",
          message: `Hanya ${bomCoverage.coveragePct}% variant menu punya BOM aktif (${bomCoverage.withBom}/${bomCoverage.totalVariants}).`,
        }
      : bomCoverage.coveragePct < 85
        ? {
            area: "BOM coverage",
            level: "watch",
            message: `BOM coverage ${bomCoverage.coveragePct}% — lengkapi resep menu yang belum punya HPP.`,
          }
        : null,
    lowMarginItems.length
      ? {
          area: "Margin menu",
          level: lowMarginItems.some((row) => row.marginPct < 15) ? "critical" : "watch",
          message: `${lowMarginItems.length} variant margin di bawah 25%; cek harga jual dan BOM.`,
        }
      : null,
    noBomSelling.length
      ? {
          area: "Margin menu",
          level: "watch",
          message: `${noBomSelling.length} variant dijual tanpa BOM — HPP tidak terukur.`,
        }
      : null,
  ].filter(
    (row): row is { area: string; level: "critical" | "watch"; message: string } =>
      Boolean(row),
  );
  const criticalRiskCount = guardRisks.filter((row) => row.level === "critical").length;
  const watchRiskCount = guardRisks.filter((row) => row.level === "watch").length;
  const healthScore = Math.max(0, Math.min(100, 100 - criticalRiskCount * 24 - watchRiskCount * 9));
  const financeGuardLevel =
    healthScore < 60 ? "critical" : healthScore < 85 ? "watch" : "healthy";
  const nextActions = [
    latestCashSession?.status === "open"
      ? "Tutup cash session dengan denominasi dan manager sign-off."
      : null,
    settlementRows.some((row) => row.status !== "settled")
      ? "Cocokkan settlement QRIS/e-wallet/card dengan mutasi bank."
      : null,
    supplierOverdue > 0
      ? "Prioritaskan pembayaran invoice supplier yang overdue."
      : supplierDue > 0
        ? "Siapkan jadwal bayar supplier jatuh tempo."
        : null,
    foodCostRatio > 36 ? "Audit BOM, waste, dan harga bahan untuk menu fast moving." : null,
    bomCoverage.coveragePct < 85
      ? "Lengkapi BOM menu yang belum punya resep agar food cost akurat."
      : null,
    lowMarginItems.length
      ? "Review margin menu terendah sebelum promo atau diskon baru."
      : null,
    monthNetProfit < 0 || dailyNetProfit < 0
      ? "Review diskon, payroll accrual, dan expense operasional."
      : null,
    guardRisks.length === 0 ? "Pertahankan closing harian, export finance, dan review P&L owner." : null,
  ].filter((row): row is string => Boolean(row));

  return {
    today: {
      revenue: dailyRevenue,
      expense: dailyExpense,
      grossProfit: dailyGrossProfit,
      netProfit: dailyNetProfit,
      // Rincian laba hari ini: penjualan bersih − HPP − tiap baris biaya = net profit.
      grossSales: engine.today.grossSales,
      discount: engine.today.discount,
      refund: engine.today.refund,
      salesCount: engine.today.orderCount,
      netSales: engine.today.netSales,
      cogs: dailyCogs,
      cogsPartner: engine.today.cogsPartner,
      otherIncome: engine.today.otherIncome,
      cogsBasis: engine.config.cogsBasis ?? "purchase",
      purchases: {
        bar: engine.today.purchaseBar,
        dapur: engine.today.purchaseDapur,
        umum: engine.today.purchaseUmum,
      },
      // Sama dengan kartu Balik modal: target bulan ÷ jumlah hari bulan berjalan.
      netProfitTargetDaily: engine.config.netProfitTargetMonthly
        ? Math.round(engine.config.netProfitTargetMonthly / daysInMonth(engine.todayKey))
        : null,
      costLines: Object.entries(engine.today.costLines)
        .filter(([, amount]) => amount)
        .map(([label, amount]) => ({ label, amount }))
        .sort((a, b) => b.amount - a.amount),
      foodCostRatio,
      recipeFoodCost: recipeCogs,
      recipeLines: todayRecipeCostRows.length,
      averageOrderValue,
      orderCount: dailyOrderCount,
      cashCollected,
      nonCashCollected,
    },
    feeLiability: {
      totalAccrued: Number(accruedRow?.total ?? 0),
      accruedCount: Number(accruedRow?.cnt ?? 0),
      totalApproved: Number(approvedRow?.total ?? 0),
      approvedPayoutCount: Number(approvedRow?.cnt ?? 0),
    },
    recentOrders: recentOrders.map((row) => ({
      id: row.id,
      orderNo: row.orderNo,
      channel: row.channel,
      total: row.total,
      tableLabel: row.tableLabel,
      createdAt: row.createdAt.toISOString(),
      paymentMethod: methodByOrder.get(row.id)?.method ?? "-",
    })),
    paymentSettlement: settlementRows.length
      ? settlementRows.map((row) => ({
          id: row.id,
          method: row.method,
          provider: row.provider,
          amount: row.settledAmount || row.expectedAmount,
          expectedAmount: row.expectedAmount,
          settledAmount: row.settledAmount,
          feeAmount: row.feeAmount,
          share: todayPaymentTotal
            ? Math.round(((row.settledAmount || row.expectedAmount) / todayPaymentTotal) * 100)
            : 0,
          status:
            row.status === "settled"
              ? "Settled"
              : row.status === "processing"
                ? "Processing"
                : row.status === "mismatch"
                  ? "Mismatch"
                  : "Pending",
        }))
      : todayMethodRows.map((row) => {
          const amount = Number(row.amount);
          const method = row.method;
          const provider =
            method === "QRIS"
              ? "BNI"
              : method === "E-Wallet"
                ? "DANA"
                : method === "Bank Transfer"
                  ? "Bank"
                  : method === "Card"
                    ? "EDC"
                    : "Cash Drawer";
          // Belum ada catatan settlement → status jujur "Pending", bukan diasumsikan settled.
          const status = "Pending";
          return {
            id: null,
            method,
            provider,
            amount,
            expectedAmount: amount,
            settledAmount: 0,
            feeAmount: 0,
            share: todayPaymentTotal ? Math.round((amount / todayPaymentTotal) * 100) : 0,
            status,
          };
        }),
    expenseAnalysis: {
      totalExpense: dailyExpense,
      cogs: dailyCogs,
      operational: dailyOpsExpense,
      payroll: dailyPayrollAccrual,
      pendingApproval: Number(todayPendingExpenseRow?.amount ?? 0),
      pendingApprovalCount: Number(todayPendingExpenseRow?.count ?? 0),
      cashExpense: Number(todayCashExpenseRow?.amount ?? 0),
      cashExpenseCount: Number(todayCashExpenseRow?.count ?? 0),
      categories: todayExpenseRows.length
        ? todayExpenseRows.map((row) => ({
            category: row.category,
            amount: Number(row.amount),
            note:
              row.category === "COGS"
                ? "Food & beverage cost"
                : row.category === "Payroll"
                  ? "Gaji dan fee karyawan"
                  : row.category === "Marketing"
                    ? "Promo dan sosmed"
                    : "Biaya tercatat finance",
          }))
        : [
            { category: "COGS", amount: dailyCogs, note: "Food & beverage cost" },
            { category: "Payroll", amount: dailyPayrollAccrual, note: "Fee dan gaji harian terakru" },
            { category: "Operasional", amount: dailyOpsExpense, note: "Umum, utilitas, packaging, dan admin" },
            { category: "Marketing", amount: dailyMarketing, note: "Promo dan sosmed" },
          ],
    },
    cashflow: {
      cashIn: cashflowCashIn,
      cashOut: cashflowCashOut,
      netFlow: cashflowCashIn - cashflowCashOut,
      burnRateDaily: Math.round(cashflowCashOut / 30),
      weeks: cashflowWeeks,
    },
    profitLoss: {
      grossRevenue: monthRevenue,
      discounts: monthDiscounts,
      netRevenue: monthNetRevenue,
      cogs: monthCogs,
      grossProfit: monthGrossProfit,
      payroll: monthPayroll,
      operational: monthOperational,
      marketing: monthMarketing,
      other: monthOther,
      netProfit: monthNetProfit,
    },
    supplierPayables: {
      total: supplierPayables.reduce((sum, row) => sum + row.amount, 0),
      due: supplierDue,
      overdue: supplierOverdue,
      paidThisMonth: engine.month.cashOutByGroup["cogs_purchase"] ?? 0,
      rows: supplierPayables,
    },
    bomCoverage: {
      ...bomCoverage,
      lowMarginCount: lowMarginItems.length,
      noBomCount: noBomSelling.length,
      lowMarginSample: lowMarginItems.slice(0, 8).map((row) => ({
        menuName: row.menuName,
        variantLabel: row.variantLabel,
        marginPct: row.marginPct,
        price: row.price,
        recipeCost: row.recipeCost,
      })),
    },
    financeGuard: {
      healthScore,
      level: financeGuardLevel,
      brief:
        financeGuardLevel === "healthy"
          ? "Keuangan operasional stabil untuk review owner."
          : financeGuardLevel === "watch"
            ? "Ada beberapa area yang perlu dicek sebelum closing final."
            : "Ada risiko finance kritis yang harus ditindaklanjuti hari ini.",
      risks: guardRisks,
      nextActions: nextActions.slice(0, 5),
      reportReadiness: {
        pnl: monthRevenue > 0 || monthExpenseRows.length > 0 ? "ready" : "needs_sales_or_expense",
        settlement: settlementRows.length ? "ready" : "needs_settlement",
        cashClosing: latestCashSession?.status === "closed" ? "ready" : "needs_closing",
      },
    },
    alerts: alerts.slice(0, 6),
    roleAccess: [
      { role: "Owner", sales: "Full", expense: "Full", cashflow: "Full", settlement: "Full", pnl: "Full", supplier: "Full", ceoPanel: "Full" },
      { role: "Manajer", sales: "Full", expense: "Full", cashflow: "Full", settlement: "Full", pnl: "Full", supplier: "Full", ceoPanel: "Full" },
      { role: "Kasir", sales: "View", expense: "No", cashflow: "No", settlement: "No", pnl: "No", supplier: "No", ceoPanel: "No" },
      { role: "Waiter", sales: "No", expense: "No", cashflow: "No", settlement: "No", pnl: "No", supplier: "No", ceoPanel: "No" },
    ],
  };
}

export async function getFinanceGuardSummary() {
  const [overview, summary] = await Promise.all([getFinanceOverview(), getFinanceSummary()]);

  return {
    generatedAt: new Date().toISOString(),
    guard: overview.financeGuard,
    today: overview.today,
    profitLoss: overview.profitLoss,
    cashSession: summary.cashSession,
    paymentSettlement: overview.paymentSettlement,
    supplierPayables: overview.supplierPayables,
    cashflow: overview.cashflow,
    bomCoverage: overview.bomCoverage,
    alerts: overview.alerts,
  };
}

export async function getMenuBomCoverage() {
  const db = getDb();
  const variantRows = await db
    .select({
      itemId: menuVariants.itemId,
      variantId: menuVariants.variantId,
    })
    .from(menuVariants)
    .innerJoin(menuItems, eq(menuVariants.itemId, menuItems.id))
    .where(eq(menuItems.status, "active"));

  const recipeKeys = await db
    .select({
      menuItemId: menuRecipes.menuItemId,
      variantId: menuRecipes.variantId,
    })
    .from(menuRecipes)
    .where(eq(menuRecipes.status, "active"));

  const coveredKeys = new Set(
    recipeKeys.map((row) => `${row.menuItemId}::${row.variantId === "all" ? "all" : row.variantId}`),
  );

  let withBom = 0;
  const missing: Array<{ menuItemId: string; variantId: string }> = [];
  for (const variant of variantRows) {
    const specific = coveredKeys.has(`${variant.itemId}::${variant.variantId}`);
    const general = coveredKeys.has(`${variant.itemId}::all`);
    if (specific || general) {
      withBom += 1;
    } else {
      missing.push({ menuItemId: variant.itemId, variantId: variant.variantId });
    }
  }

  const totalVariants = variantRows.length;
  const coveragePct = totalVariants
    ? Math.round((withBom / totalVariants) * 100)
    : 0;

  return {
    totalVariants,
    withBom,
    missingCount: totalVariants - withBom,
    coveragePct,
    missingSample: missing.slice(0, 12),
  };
}

export async function getFinanceClosingReadiness(outletId?: string) {
  const db = getDb();
  const businessDay = await loadBusinessDayPolicy(db);
  const { start: todayStart, end: todayEnd } = getJakartaTodayRange(new Date(), businessDay);

  const sessionFilters = [
    gte(cashSessions.openedAt, todayStart),
    lt(cashSessions.openedAt, todayEnd),
    outletId ? eq(cashSessions.outletId, outletId) : undefined,
  ].filter(Boolean);

  const todaySessions = await db
    .select({
      id: cashSessions.id,
      status: cashSessions.status,
      discrepancyStatus: cashSessions.discrepancyStatus,
      code: cashSessions.code,
    })
    .from(cashSessions)
    .where(and(...sessionFilters))
    .orderBy(desc(cashSessions.openedAt));

  const openSessions = todaySessions.filter((row) => row.status === "open");
  const shiftStarted = todaySessions.length > 0;
  const shiftClosed = shiftStarted && openSessions.length === 0;
  const latestSession = todaySessions[0] ?? null;
  const shiftNeedsClosing = openSessions.length > 0;

  const settlementRows = await db
    .select({
      status: paymentSettlements.status,
    })
    .from(paymentSettlements)
    .where(
      and(
        gte(paymentSettlements.settlementDate, todayStart),
        lt(paymentSettlements.settlementDate, todayEnd),
      ),
    );

  const pendingSettlements = settlementRows.filter(
    (row) => row.status !== "settled" && row.status !== "matched",
  ).length;
  const settlementsClear = settlementRows.length === 0 || pendingSettlements === 0;

  const [pendingExpenseRow] = await db
    .select({ total: count() })
    .from(expenses)
    .where(
      and(
        eq(expenses.status, "pending"),
        gte(expenses.expenseDate, todayStart),
        lt(expenses.expenseDate, todayEnd),
      ),
    );
  const pendingExpenses = Number(pendingExpenseRow?.total ?? 0);
  const expensesClear = pendingExpenses === 0;

  const exportReady = shiftClosed && settlementsClear && expensesClear;

  const steps = [
    {
      id: "shift" as const,
      label: "Tutup shift kasir",
      done: shiftClosed,
      detail: !shiftStarted
        ? "Belum ada cash session hari ini."
        : openSessions.length
          ? `${openSessions.length} shift masih open (${openSessions.map((row) => row.code).join(", ")})`
          : latestSession
            ? `Shift ${latestSession.code} sudah closed.`
            : "Shift hari ini sudah ditutup.",
    },
    {
      id: "settlement" as const,
      label: "Settlement non-cash",
      done: settlementsClear,
      detail:
        settlementRows.length === 0
          ? "Tidak ada settlement tercatat hari ini."
          : pendingSettlements
            ? `${pendingSettlements} settlement belum settled.`
            : "Semua settlement hari ini sudah settled.",
    },
    {
      id: "expense" as const,
      label: "Approval pengeluaran",
      done: expensesClear,
      detail: pendingExpenses
        ? `${pendingExpenses} expense menunggu approval.`
        : "Tidak ada expense pending hari ini.",
    },
    {
      id: "export" as const,
      label: "Export laporan harian",
      done: exportReady,
      detail: exportReady
        ? "Siap export — angka closing sudah konsisten."
        : "Selesaikan shift, settlement, dan expense sebelum export final.",
    },
  ];

  const completed = steps.filter((step) => step.done).length;

  return {
    generatedAt: new Date().toISOString(),
    steps,
    completed,
    total: steps.length,
    progressPct: Math.round((completed / steps.length) * 100),
    ready: exportReady,
    shiftNeedsClosing,
    openSessionCount: openSessions.length,
  };
}

export async function getFinanceBrief() {
  const summary = await getFinanceGuardSummary();
  const closing = await getFinanceClosingReadiness();

  return {
    generatedAt: summary.generatedAt,
    headline: {
      revenue: summary.today.revenue,
      netProfit: summary.today.netProfit,
      grossProfit: summary.today.grossProfit,
      cashCollected: summary.today.cashCollected,
      nonCashCollected: summary.today.nonCashCollected,
      orderCount: summary.today.orderCount,
      foodCostRatio: summary.today.foodCostRatio,
    },
    guard: summary.guard,
    closingProgress: closing.progressPct,
    closingReady: closing.ready,
    risks: summary.guard.risks.slice(0, 3),
    nextActions: summary.guard.nextActions.slice(0, 3),
    bomCoverage: summary.bomCoverage,
  };
}

export async function getCustomerData(params?: {
  q?: string;
  tier?: string;
  limit?: number;
  offset?: number;
}) {
  // Bounded query: cegah payload tak terbatas saat tabel customer membesar
  // (dipakai bootstrap + AI context). Default 200, maksimum 500 per request.
  const limit = Math.max(1, Math.min(500, params?.limit ?? 200));
  const offset = Math.max(0, params?.offset ?? 0);

  const filters = [];
  if (params?.tier && params.tier !== "all") {
    filters.push(eq(customers.tier, params.tier));
  }

  if (params?.q) {
    const search = `%${params.q}%`;
    filters.push(
      or(
        ilike(customers.name, search),
        ilike(customers.phone, search),
        ilike(customers.tier, search),
        ilike(customers.lastOrder, search),
      ),
    );
  }

  const rows = await getDb()
    .select({ customer: customers, memberAccountId: memberAccounts.id })
    .from(customers)
    .leftJoin(memberAccounts, eq(memberAccounts.customerId, customers.id))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(customers.visits), customers.name)
    .limit(limit)
    .offset(offset);

  return rows.map((row) => ({
    ...row.customer,
    isMember: Boolean(row.memberAccountId),
  }));
}

// ────────────────────────────────────────────────────────────
// CRM — Customer Intelligence
// List, detail, segments, dan actions berbasis modal.
// Reuse data customers + orders + vouchers yang sudah ada.
// ────────────────────────────────────────────────────────────

export type CrmCustomerListFilter = {
  search?: string;
  tier?: string;
  sort?: "recent" | "spend" | "visits" | "points" | "name";
  // "unverified" = nomor WA belum ditandai aktif oleh staf.
  wa?: "verified" | "unverified";
  limit?: number;
  offset?: number;
};

export async function listCustomersForCrm(filter: CrmCustomerListFilter = {}) {
  const limit = Math.max(1, Math.min(200, filter.limit ?? 50));
  const offset = Math.max(0, filter.offset ?? 0);
  const db = getDb();

  const conditions = [];
  if (filter.tier && filter.tier !== "all") {
    conditions.push(eq(customers.cardTier, filter.tier));
  }
  if (filter.wa === "verified") conditions.push(isNotNull(customers.waVerifiedAt));
  if (filter.wa === "unverified") conditions.push(isNull(customers.waVerifiedAt));
  if (filter.search?.trim()) {
    const like = `%${filter.search.trim()}%`;
    const search = or(
      ilike(customers.name, like),
      ilike(customers.phone, like),
    );
    if (search) conditions.push(search);
  }
  const whereClause = conditions.length ? and(...conditions) : undefined;

  // Sort mapping
  const sortKey = filter.sort ?? "recent";
  const orderClause =
    sortKey === "spend"
      ? [
          sql`(
            select coalesce(sum(${orders.total}), 0)
            from ${orders}
            where ${orders.customerId} = ${customers.id}
              and ${orders.status} = 'paid'
          ) desc`,
          customers.name,
        ]
      : sortKey === "visits"
        ? [desc(customers.visits), customers.name]
        : sortKey === "points"
          ? [desc(customers.points), customers.name]
          : sortKey === "name"
            ? [customers.name]
            : [desc(customers.updatedAt), customers.name];

  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(customers)
      .where(whereClause)
      .orderBy(...orderClause)
      .limit(limit)
      .offset(offset),
    db
      .select({ count: count(customers.id) })
      .from(customers)
      .where(whereClause),
  ]);

  // Untuk display "last visit" yang akurat, ambil tanggal order terakhir per customer
  const customerIds = rows.map((r) => r.id);
  const lastOrderMap = new Map<string, Date>();
  const spendMap = new Map<string, { total: number; count: number }>();
  if (customerIds.length) {
    const orderRows = await db
      .select({
        customerId: orders.customerId,
        total: orders.total,
        status: orders.status,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(inArray(orders.customerId, customerIds));
    for (const o of orderRows) {
      if (!o.customerId) continue;
      const prev = lastOrderMap.get(o.customerId);
      if (!prev || o.createdAt > prev) lastOrderMap.set(o.customerId, o.createdAt);
      if (o.status === "paid") {
        const cur = spendMap.get(o.customerId) ?? { total: 0, count: 0 };
        cur.total += o.total;
        cur.count += 1;
        spendMap.set(o.customerId, cur);
      }
    }
  }

  return {
    rows: rows.map((row) => {
      const lastOrderAt = lastOrderMap.get(row.id);
      const spend = spendMap.get(row.id);
      const daysSinceVisit = lastOrderAt
        ? Math.floor((Date.now() - lastOrderAt.getTime()) / (1000 * 60 * 60 * 24))
        : null;
      return {
        id: row.id,
        name: row.name,
        phone: row.phone,
        tier: row.cardTier ?? row.tier,
        memberCode: row.memberCode,
        cardTier: row.cardTier ?? row.tier,
        membershipSince: row.membershipSince?.toISOString?.() ?? null,
        ultraCandidate: row.ultraCandidate,
        ultraApprovedAt: row.ultraApprovedAt?.toISOString?.() ?? null,
        ultraApprovedBy: row.ultraApprovedBy,
        points: row.points,
        visits: row.visits,
        flag: row.flag,
        staffNote: row.staffNote,
        birthday: row.birthday,
        referralCode: row.referralCode,
        referredByCode: row.referredByCode,
        address: row.address,
        photoUrl: row.photoUrl,
        expiresAt: row.expiresAt?.toISOString?.() ?? null,
        waVerifiedAt: row.waVerifiedAt?.toISOString() ?? null,
        lastOrderAt: lastOrderAt?.toISOString() ?? null,
        daysSinceVisit,
        totalSpend: spend?.total ?? 0,
        paidOrderCount: spend?.count ?? 0,
        averageTicket: spend && spend.count > 0 ? Math.round(spend.total / spend.count) : 0,
      };
    }),
    total: Number(totalRows[0]?.count ?? 0),
    hasMore: offset + rows.length < Number(totalRows[0]?.count ?? 0),
  };
}

export async function getCustomerDetailForCrm(customerId: string) {
  const db = getDb();
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!customer) return null;

  // Order history (max 20 terakhir)
  const orderRows = await db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      invoiceTrackingToken: orders.invoiceTrackingToken,
      status: orders.status,
      total: orders.total,
      tableLabel: orders.tableLabel,
      channel: orders.channel,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(eq(orders.customerId, customerId))
    .orderBy(desc(orders.createdAt))
    .limit(20);

  // Stats agregat (semua order, bukan cuma 20 terakhir)
  const [stats] = await db
    .select({
      paidCount: count(orders.id),
      totalSpend: sql<number>`coalesce(sum(${orders.total}), 0)`.mapWith(Number),
    })
    .from(orders)
    .where(and(eq(orders.customerId, customerId), eq(orders.status, "paid")));

  // Favorite items (top 5 by qty across all paid orders)
  const favoriteItems = await db
    .select({
      itemName: orderItems.itemName,
      variantLabel: orderItems.variantLabel,
      totalQty: sql<number>`sum(${orderItems.qty})`.mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orders.customerId, customerId), eq(orders.status, "paid")))
    .groupBy(orderItems.itemName, orderItems.variantLabel)
    .orderBy(sql`sum(${orderItems.qty}) desc`)
    .limit(5);

  // Riwayat poin (dapat / pakai / kembali / kedaluwarsa) untuk profil member.
  const [pointTx, pointRd] = await Promise.all([
    db
      .select({
        id: memberTransactions.id,
        source: memberTransactions.source,
        pointsEarned: memberTransactions.pointsEarned,
        orderId: memberTransactions.orderId,
        createdAt: memberTransactions.createdAt,
      })
      .from(memberTransactions)
      .where(eq(memberTransactions.customerId, customerId))
      .orderBy(desc(memberTransactions.createdAt))
      .limit(40),
    db
      .select({
        id: pointRedemptions.id,
        pointsUsed: pointRedemptions.pointsUsed,
        source: pointRedemptions.source,
        status: pointRedemptions.status,
        returnedPoints: pointRedemptions.returnedPoints,
        returnedAt: pointRedemptions.returnedAt,
        orderId: pointRedemptions.orderId,
        createdAt: pointRedemptions.createdAt,
      })
      .from(pointRedemptions)
      .where(eq(pointRedemptions.customerId, customerId))
      .orderBy(desc(pointRedemptions.createdAt))
      .limit(40),
  ]);

  const totalSpend = Number(stats?.totalSpend ?? 0);
  const paidCount = Number(stats?.paidCount ?? 0);
  const annualSpend = await annualPaidSpendForCustomer(customer.id, db);
  const lastOrderAt = orderRows[0]?.createdAt ?? null;
  const daysSinceVisit = lastOrderAt
    ? Math.floor((Date.now() - lastOrderAt.getTime()) / (1000 * 60 * 60 * 24))
    : null;

  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    tier: customer.cardTier ?? customer.tier,
    memberCode: customer.memberCode,
    cardTier: customer.cardTier ?? customer.tier,
    membershipSince: customer.membershipSince.toISOString(),
    ultraCandidate: customer.ultraCandidate,
    ultraApprovedAt: customer.ultraApprovedAt?.toISOString() ?? null,
    ultraApprovedBy: customer.ultraApprovedBy,
    points: customer.points,
    visits: customer.visits,
    flag: customer.flag,
    staffNote: customer.staffNote,
    birthday: customer.birthday,
    referralCode: customer.referralCode,
    referredByCode: customer.referredByCode,
    address: customer.address,
    photoUrl: customer.photoUrl,
    expiresAt: customer.expiresAt?.toISOString?.() ?? null,
    waVerifiedAt: customer.waVerifiedAt?.toISOString() ?? null,
    createdAt: customer.createdAt.toISOString(),
    stats: {
      totalSpend,
      annualSpend,
      paidOrderCount: paidCount,
      averageTicket: paidCount > 0 ? Math.round(totalSpend / paidCount) : 0,
      lastOrderAt: lastOrderAt?.toISOString() ?? null,
      daysSinceVisit,
    },
    orders: orderRows.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      invoiceWebUrl: invoiceWebPath(o.invoiceTrackingToken),
      status: o.status,
      total: o.total,
      tableLabel: o.tableLabel,
      channel: o.channel,
      createdAt: o.createdAt.toISOString(),
    })),
    favoriteItems: favoriteItems.map((f) => ({
      name: f.itemName,
      variant: f.variantLabel,
      qty: Number(f.totalQty),
    })),
    pointLedger: buildPointLedger(pointTx, pointRd, customer.points),
  };
}

export async function updateCustomerStaffNote(customerId: string, note: string) {
  const db = getDb();
  const trimmed = note.trim().slice(0, 500);
  const [updated] = await db
    .update(customers)
    .set({ staffNote: trimmed || null, updatedAt: new Date() })
    .where(eq(customers.id, customerId))
    .returning();
  return updated ?? null;
}

export async function getCustomerCardTier(customerId: string) {
  const db = getDb();
  const [row] = await db
    .select({ cardTier: customers.cardTier })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  return row?.cardTier ?? null;
}

export async function updateCustomerCrmProfile(
  customerId: string,
  input: {
    name?: string;
    phone?: string;
    address?: string | null;
    photoUrl?: string | null;
    memberPassword?: string;
    staffNote?: string;
    birthday?: string | null;
    referralCode?: string | null;
    memberCode?: string | null;
    cardTier?: string | null;
    ultraApprovedBy?: string | null;
  },
) {
  const db = getDb();
  const values: Partial<typeof customers.$inferInsert> = { updatedAt: new Date() };
  const accountValues: Partial<typeof memberAccounts.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2) {
      throw new Error("Nama member minimal 2 karakter.");
    }
    values.name = name;
    accountValues.name = name;
  }

  if (input.phone !== undefined) {
    const phone = normalizePhone(input.phone);
    if (phone.length < 8) {
      throw new Error("Nomor HP member wajib valid.");
    }

    const duplicateCustomer = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.phone, phone), sql`${customers.id} <> ${customerId}`))
      .limit(1);
    if (duplicateCustomer.length > 0) {
      throw new Error("Nomor HP sudah dipakai customer/member lain.");
    }

    const duplicateAccount = await db
      .select({ id: memberAccounts.id })
      .from(memberAccounts)
      .where(and(eq(memberAccounts.phone, phone), sql`${memberAccounts.customerId} <> ${customerId}`))
      .limit(1);
    if (duplicateAccount.length > 0) {
      throw new Error("Nomor HP sudah dipakai akun member lain.");
    }

    values.phone = phone;
    accountValues.phone = phone;
    // Ganti nomor → status "WA aktif" harus dicek ulang oleh staf.
    values.waVerifiedAt = null;
    values.waVerifiedBy = null;
  }

  if (input.address !== undefined) {
    const address = input.address?.trim().slice(0, 500) || null;
    values.address = address;
  }

  if (input.photoUrl !== undefined) {
    const photoUrl = input.photoUrl?.trim().slice(0, 500) || null;
    values.photoUrl = photoUrl;
  }

  if (input.memberPassword !== undefined) {
    const password = input.memberPassword.trim();
    if (password) {
      if (password.length < 8) {
        throw new Error("Password member minimal 8 karakter.");
      }
      accountValues.passwordHash = await hashPassword(password);
    }
  }

  if (input.staffNote !== undefined) {
    const trimmed = input.staffNote.trim().slice(0, 500);
    values.staffNote = trimmed || null;
  }
  if (input.birthday !== undefined) {
    const birthday = input.birthday?.trim() || null;
    values.birthday = birthday && /^\d{4}-\d{2}-\d{2}$/.test(birthday) ? birthday : null;
  }
  if (input.referralCode !== undefined) {
    values.referralCode = input.referralCode?.trim().replace(/\s+/g, "").toUpperCase() || null;
  }
  if (input.memberCode !== undefined) {
    values.memberCode = input.memberCode?.trim().replace(/\s+/g, "").toUpperCase() || null;
  }
  if (input.cardTier !== undefined) {
    const cardTier = normalizeMemberLevel(input.cardTier);
    values.cardTier = cardTier;
    values.tier = cardTier;
    if (cardTier === "Ultra") {
      values.ultraCandidate = true;
      values.ultraApprovedAt = new Date();
      values.ultraApprovedBy = input.ultraApprovedBy ?? null;
    } else {
      values.ultraApprovedAt = null;
      values.ultraApprovedBy = null;
    }
  }

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(customers)
      .set(values)
      .where(eq(customers.id, customerId))
      .returning();

    if (!updated) return null;

    if (
      accountValues.name !== undefined ||
      accountValues.phone !== undefined ||
      accountValues.passwordHash !== undefined
    ) {
      await tx
        .update(memberAccounts)
        .set(accountValues)
        .where(eq(memberAccounts.customerId, customerId));
    }

    return updated;
  });
}

export async function deleteCustomerCrmProfile(customerId: string) {
  const db = getDb();
  const [deleted] = await db
    .delete(customers)
    .where(eq(customers.id, customerId))
    .returning({ id: customers.id });
  return deleted ?? null;
}

export async function markCustomerUltraCandidate(customerId: string) {
  const [updated] = await getDb()
    .update(customers)
    .set({
      ultraCandidate: true,
      staffNote: sql`coalesce(${customers.staffNote}, '') || ${"\nUltra requested from Membership Master Pro."}`,
      updatedAt: new Date(),
    })
    .where(eq(customers.id, customerId))
    .returning();
  return updated ?? null;
}

// Penyesuaian poin manual oleh admin (kompensasi/koreksi/reward). Tercatat
// sebagai transaksi member + audit. Poin tidak boleh jadi negatif.
export async function adjustCrmMemberPoints(input: {
  customerId: string;
  delta: number;
  reason: string;
  actor: GarageSession;
}) {
  const db = getDb();
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, input.customerId))
    .limit(1);
  if (!customer) return { data: null, error: "Member tidak ditemukan." };

  const newPoints = Math.max(0, customer.points + input.delta);
  const realDelta = newPoints - customer.points;
  const [updated] = await db
    .update(customers)
    .set({ points: newPoints, updatedAt: new Date() })
    .where(eq(customers.id, customer.id))
    .returning();

  await db.insert(memberTransactions).values({
    customerId: customer.id,
    source: "ADJUSTMENT",
    amount: 0,
    pointsEarned: realDelta,
    levelBefore: customer.tier,
    levelAfter: updated.tier,
    upgradeNotification: `Poin ${realDelta >= 0 ? "+" : ""}${realDelta} oleh ${input.actor.user.name}: ${input.reason}`,
  });

  await createAuditLog({
    actor: `${input.actor.user.name} / ${roleDisplayName[input.actor.profile.role]}`,
    action: `Atur poin member ${realDelta >= 0 ? "+" : ""}${realDelta}`,
    object: customer.name,
    device: input.actor.profile.deviceLabel,
    status: "adjusted",
    metadata: {
      customerId: customer.id,
      delta: realDelta,
      reason: input.reason,
      before: customer.points,
      after: newPoints,
    },
  });

  return { data: { points: newPoints, delta: realDelta }, error: null };
}

// Password/PIN member yang ditebak siapa pun: default lama yang dulu terisi
// otomatis di form kasir, angka kembar/berurutan, atau nomor HP sendiri.
export function memberPasswordWeakness(password: string, phone: string): string | null {
  const value = password.trim();
  const digitsPhone = phone.replace(/\D/g, "");
  if (value.length < 6) return "Password/PIN member minimal 6 karakter.";
  if (value.toLowerCase() === "member12345") {
    return "Password default tidak boleh dipakai. Minta pelanggan membuat PIN sendiri.";
  }
  if (/^(\d)\1+$/.test(value) || "01234567890".includes(value) || "98765432109".includes(value)) {
    return "PIN terlalu mudah ditebak (angka kembar/berurutan).";
  }
  if (digitsPhone && (value === digitsPhone || (value.length >= 6 && digitsPhone.endsWith(value)))) {
    return "PIN tidak boleh sama dengan nomor HP.";
  }
  return null;
}

export async function createCrmMember(input: {
  name: string;
  phone: string;
  email?: string | null;
  password: string;
  birthday?: string | null;
  memberCode?: string | null;
  cardTier: string;
  staffNote?: string | null;
  createdByUserId?: string | null;
}) {
  const db = getDb();
  const phone = normalizePhone(input.phone);
  const email = input.email?.trim().toLowerCase() || null;
  const cardTier = normalizeMemberLevel(input.cardTier);
  const memberCode = input.memberCode?.trim().replace(/\s+/g, "").toUpperCase() || null;
  const birthday = input.birthday?.trim() || null;

  const weakPassword = memberPasswordWeakness(input.password, phone);
  if (weakPassword) return { data: null, error: weakPassword };

  const [existingAccount] = await db
    .select()
    .from(memberAccounts)
    .where(email ? or(eq(memberAccounts.phone, phone), eq(memberAccounts.email, email)) : eq(memberAccounts.phone, phone))
    .limit(1);
  if (existingAccount) return { data: null, error: "Phone atau email sudah terdaftar sebagai member." };

  // Block silent upsert: warn if phone exists in customers table but name differs
  const [existingCustomer] = await db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .where(eq(customers.phone, phone))
    .limit(1);
  if (existingCustomer && existingCustomer.name.toLowerCase() !== input.name.trim().toLowerCase()) {
    return {
      data: null,
      error: `Nomor HP ${phone} sudah terdaftar atas nama "${existingCustomer.name}". Gunakan menu Edit untuk mengupdate data customer yang sama.`,
    };
  }

  const [customer] = await db
    .insert(customers)
    .values({
      name: input.name.trim(),
      phone,
      tier: cardTier,
      cardTier,
      memberCode,
      points: 0,
      visits: 0,
      lastOrder: "-",
      flag: `CRM Member - ${cardTier}`,
      staffNote: input.staffNote?.trim() || null,
      birthday: birthday && /^\d{4}-\d{2}-\d{2}$/.test(birthday) ? birthday : null,
      referralCode: memberCode,
      ultraCandidate: cardTier === "Ultra",
      ultraApprovedAt: cardTier === "Ultra" ? new Date() : null,
      ultraApprovedBy: cardTier === "Ultra" ? input.createdByUserId ?? null : null,
    })
    .onConflictDoUpdate({
      target: customers.phone,
      set: {
        name: input.name.trim(),
        tier: cardTier,
        cardTier,
        memberCode,
        flag: `CRM Member - ${cardTier}`,
        staffNote: input.staffNote?.trim() || null,
        birthday: birthday && /^\d{4}-\d{2}-\d{2}$/.test(birthday) ? birthday : null,
        referralCode: memberCode,
        ultraCandidate: cardTier === "Ultra",
        ultraApprovedAt: cardTier === "Ultra" ? new Date() : null,
        ultraApprovedBy: cardTier === "Ultra" ? input.createdByUserId ?? null : null,
        updatedAt: new Date(),
      },
    })
    .returning();

  const [account] = await db
    .insert(memberAccounts)
    .values({
      customerId: customer.id,
      name: customer.name,
      phone,
      email,
      passwordHash: await hashPassword(input.password),
      status: "active",
    })
    .onConflictDoUpdate({
      target: memberAccounts.phone,
      set: {
        customerId: customer.id,
        name: customer.name,
        email,
        passwordHash: await hashPassword(input.password),
        status: "active",
        updatedAt: new Date(),
      },
    })
    .returning();

  return { data: { customer, account }, error: null };
}

// Smart segments — compute on-the-fly, no schema baru
export async function listCrmSegments() {
  const db = getDb();
  const now = new Date();
  const ms30Days = 30 * 24 * 60 * 60 * 1000;
  const ms7Days = 7 * 24 * 60 * 60 * 1000;

  // Ambil semua customer + last order date (1 query)
  const allCustomers = await db.select().from(customers);
  const customerIds = allCustomers.map((c) => c.id);

  const orderAgg = customerIds.length
    ? await db
        .select({
          customerId: orders.customerId,
          last30Spend: sql<number>`coalesce(sum(case when ${orders.createdAt} > now() - interval '30 days' and ${orders.status} = 'paid' then ${orders.total} else 0 end), 0)`.mapWith(Number),
          lastOrderAt: sql<Date>`max(${orders.createdAt})`,
          firstOrderAt: sql<Date>`min(${orders.createdAt})`,
          orderCount: count(orders.id),
        })
        .from(orders)
        .where(inArray(orders.customerId, customerIds))
        .groupBy(orders.customerId)
    : [];

  const aggByCustomer = new Map<
    string,
    { last30Spend: number; lastOrderAt: Date | null; firstOrderAt: Date | null; orderCount: number }
  >();
  for (const a of orderAgg) {
    if (!a.customerId) continue;
    aggByCustomer.set(a.customerId, {
      last30Spend: a.last30Spend,
      lastOrderAt: a.lastOrderAt ? new Date(a.lastOrderAt) : null,
      firstOrderAt: a.firstOrderAt ? new Date(a.firstOrderAt) : null,
      orderCount: Number(a.orderCount),
    });
  }

  const vip: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const atRisk: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const newCust: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const voucherReady: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const birthdayWeek: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const stampMission: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const referralReady: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];
  const vipExclusive: Array<{ id: string; name: string; phone: string; tier: string; reason: string }> = [];

  for (const c of allCustomers) {
    const agg = aggByCustomer.get(c.id);
    const last30Spend = agg?.last30Spend ?? 0;
    const isVip =
      last30Spend >= 500_000 ||
      c.tier === "Gold" ||
      c.tier === "Platinum" ||
      c.tier === "VIP";
    if (isVip) {
      vip.push({
        id: c.id,
        name: c.name,
        phone: c.phone,
        tier: c.tier,
        reason:
          last30Spend >= 500_000
            ? `Spend 30 hari ${Math.round(last30Spend / 1000)}K`
            : `Tier ${c.tier}`,
      });
      vipExclusive.push({
        id: c.id,
        name: c.name,
        phone: c.phone,
        tier: c.tier,
        reason: c.tier === "Platinum" ? "Akses monthly drink + event" : "Akses seasonal secret menu",
      });
    }

    if (agg && agg.orderCount >= 3 && agg.lastOrderAt) {
      const sinceLast = now.getTime() - agg.lastOrderAt.getTime();
      if (sinceLast > ms30Days) {
        const days = Math.floor(sinceLast / (24 * 60 * 60 * 1000));
        atRisk.push({
          id: c.id,
          name: c.name,
          phone: c.phone,
          tier: c.tier,
          reason: `Hilang ${days} hari (riwayat ${agg.orderCount}x)`,
        });
      }
    }

    if (agg && agg.orderCount === 1 && agg.firstOrderAt) {
      const sinceFirst = now.getTime() - agg.firstOrderAt.getTime();
      if (sinceFirst <= ms7Days) {
        const days = Math.floor(sinceFirst / (24 * 60 * 60 * 1000));
        newCust.push({
          id: c.id,
          name: c.name,
          phone: c.phone,
          tier: c.tier,
          reason: days === 0 ? "Baru kunjungan hari ini" : `Pertama ${days} hari lalu`,
        });
      }
    }

    if (c.points >= POINTS_PER_REDEEM_UNIT) {
      voucherReady.push({
        id: c.id,
        name: c.name,
        phone: c.phone,
        tier: c.tier,
        reason: `${c.points} poin (redeem ${formatIdrShort(calculateRedeemDiscount(c.points))})`,
      });
    }

    const birthday = c.birthday;
    if (birthday && /^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
      const [, month, day] = birthday.split("-").map(Number);
      const birthdayThisYear = new Date(now);
      birthdayThisYear.setMonth(month - 1, day);
      birthdayThisYear.setHours(0, 0, 0, 0);
      if (birthdayThisYear.getTime() < now.getTime() - 24 * 60 * 60 * 1000) {
        birthdayThisYear.setFullYear(birthdayThisYear.getFullYear() + 1);
      }
      const daysUntil = Math.ceil((birthdayThisYear.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
      if (daysUntil <= 7) {
        birthdayWeek.push({
          id: c.id,
          name: c.name,
          phone: c.phone,
          tier: c.tier,
          reason: daysUntil <= 0 ? "Ulang tahun hari ini" : `Ulang tahun ${daysUntil} hari lagi`,
        });
      }
    }

    const nextVisitRewardAt = Math.ceil(Math.max(1, c.visits + 1) / 10) * 10;
    if (nextVisitRewardAt - c.visits <= 2) {
      stampMission.push({
        id: c.id,
        name: c.name,
        phone: c.phone,
        tier: c.tier,
        reason: `${Math.max(0, nextVisitRewardAt - c.visits)} kunjungan lagi ke bonus dessert`,
      });
    }

    if (c.referralCode) {
      referralReady.push({
        id: c.id,
        name: c.name,
        phone: c.phone,
        tier: c.tier,
        reason: `Kode referral ${c.referralCode}`,
      });
    }
  }

  return {
    vip: { label: "VIP", description: "Spend >500K/bulan atau tier Gold+", customers: vip },
    atRisk: { label: "At-Risk", description: "Repeat customer hilang >30 hari", customers: atRisk },
    new: { label: "New Customer", description: "Pertama kunjungan ≤7 hari", customers: newCust },
    voucherReady: {
      label: "Voucher Ready",
      description: `${POINTS_PER_REDEEM_UNIT} poin = voucher ${formatIdrShort(DISCOUNT_PER_REDEEM_UNIT)}`,
      customers: voucherReady,
    },
    birthdayWeek: {
      label: "Birthday Week",
      description: "Customer ulang tahun dalam 7 hari",
      customers: birthdayWeek,
    },
    stampMission: {
      label: "Stamp Mission",
      description: "Dekat ke reward kunjungan 10x",
      customers: stampMission,
    },
    vipExclusive: {
      label: "VIP Exclusive",
      description: "Gold/Platinum untuk secret menu dan event",
      customers: vipExclusive,
    },
    referralReady: {
      label: "Referral Ready",
      description: `Bagikan kode referral, dua pihak dapat ${REFERRAL_BONUS_POINTS} poin setelah transaksi pertama`,
      customers: referralReady,
    },
  };
}

// Generate voucher khusus untuk 1 customer (reuse vouchers table)
export async function issuePersonalVoucherForCrm(input: {
  customerId: string;
  type: "fixed" | "percent";
  value: number;
  validDays?: number;
  reason?: string;
}) {
  assertVouchersAllowed();
  const db = getDb();
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, input.customerId))
    .limit(1);
  if (!customer) return null;
  if (input.type === "percent" && (input.value < MIN_PERCENT_VOUCHER || input.value > MAX_PERCENT_VOUCHER)) {
    throw new Error(`Voucher persen harus ${MIN_PERCENT_VOUCHER}-${MAX_PERCENT_VOUCHER}%.`);
  }

  const shortid = randomBytes(4).toString("base64url").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const namePart = customer.name.split(/\s+/)[0]?.toUpperCase().slice(0, 6) || "CUST";
  const code = `GIFT-${namePart}-${shortid}`;
  const validDays = input.validDays ?? 30;
  const endsAt = new Date(Date.now() + validDays * 24 * 60 * 60 * 1000);

  const [created] = await db
    .insert(vouchers)
    .values({
      code,
      title:
        input.type === "fixed"
          ? `Voucher Rp${input.value.toLocaleString("id-ID")} untuk ${customer.name}`
          : `Voucher ${input.value}% untuk ${customer.name}`,
      type: input.type,
      value: input.value,
      customerId: customer.id,
      minSpend: 0,
      maxDiscount: null,
      audience: "all",
      status: "active",
      startsAt: new Date(),
      endsAt,
      usageLimit: 1,
    })
    .returning();

  return {
    voucher: created,
    customer: { id: customer.id, name: customer.name, phone: customer.phone },
    code,
    validUntil: endsAt.toISOString(),
  };
}

export async function logCrmCampaign(input: {
  customerId?: string | null;
  customerPhone?: string | null;
  segmentKey: string;
  templateKey: string;
  messagePreview?: string;
  status?: string;
  sentBy?: string | null;
}) {
  const [row] = await getDb()
    .insert(crmCampaignLogs)
    .values({
      customerId: input.customerId ?? null,
      customerPhone: input.customerPhone ?? null,
      segmentKey: input.segmentKey,
      templateKey: input.templateKey,
      messagePreview: input.messagePreview?.slice(0, 500) ?? "",
      status: input.status ?? "opened",
      sentBy: input.sentBy ?? null,
    })
    .returning();

  return row;
}

export async function getCrmDashboardMetrics() {
  const db = getDb();
  const now = new Date();
  const since30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const since60 = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
  const since90 = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

  const [
    customerCount,
    activeMembers,
    repeatCustomers,
    redeemedVouchers,
    campaignCount,
    rewardRows,
    memberRevenue30d,
    memberRevenuePerCustomer,
    recoveredRows,
    referralRows,
  ] = await Promise.all([
    db.select({ count: count(customers.id) }).from(customers),
    db.select({ count: count(memberAccounts.id) }).from(memberAccounts).where(eq(memberAccounts.status, "active")),
    db.select({ count: count(customers.id) }).from(customers).where(gte(customers.visits, 2)),
    db.select({ count: count(voucherRedemptions.id), discount: sql<number>`coalesce(sum(${voucherRedemptions.discount}), 0)`.mapWith(Number) }).from(voucherRedemptions).where(gte(voucherRedemptions.createdAt, since30)),
    db.select({ count: count(crmCampaignLogs.id) }).from(crmCampaignLogs).where(gte(crmCampaignLogs.createdAt, since30)),
    db.select({ points: sql<number>`coalesce(sum(${customers.points}), 0)`.mapWith(Number) }).from(customers),
    db
      .select({ revenue: sql<number>`coalesce(sum(${orders.total}), 0)`.mapWith(Number) })
      .from(orders)
      .where(and(eq(orders.status, "paid"), gte(orders.createdAt, since30), isNotNull(orders.customerId))),
    db
      .select({ customerId: orders.customerId, total: sql<number>`coalesce(sum(${orders.total}), 0)`.mapWith(Number) })
      .from(orders)
      .where(and(eq(orders.status, "paid"), isNotNull(orders.customerId)))
      .groupBy(orders.customerId),
    db
      .select({ count: count(orders.customerId) })
      .from(orders)
      .where(and(eq(orders.status, "paid"), gte(orders.createdAt, since30), isNotNull(orders.customerId))),
    db
      .select({ count: count(memberTransactions.id) })
      .from(memberTransactions)
      .where(and(eq(memberTransactions.source, "REFERRAL"), gte(memberTransactions.createdAt, since30))),
  ]);

  const totalCustomers = Number(customerCount[0]?.count ?? 0);
  const repeat = Number(repeatCustomers[0]?.count ?? 0);
  const rewardLiability = calculateRedeemDiscount(Number(rewardRows[0]?.points ?? 0));
  const redeemedDiscount = Number(redeemedVouchers[0]?.discount ?? 0);
  const memberRevenue = Number(memberRevenue30d[0]?.revenue ?? 0);
  const rewardCostPct = memberRevenue > 0 ? Math.round((redeemedDiscount / memberRevenue) * 1000) / 10 : 0;

  const atRiskRecovered = Number(recoveredRows[0]?.count ?? 0);

  // LTV: compute avg and median from all-time per-customer revenue
  const ltvValues = (memberRevenuePerCustomer as Array<{ customerId: string | null; total: number }>)
    .map((r) => r.total)
    .filter(Boolean);
  const sortedLtv = [...ltvValues].sort((a, b) => a - b);
  const medianLtv = sortedLtv.length ? sortedLtv[Math.floor(sortedLtv.length / 2)] : 0;
  const avgLtv = totalCustomers > 0 && ltvValues.length
    ? Math.round(ltvValues.reduce((s, v) => s + v, 0) / Math.min(ltvValues.length, totalCustomers))
    : 0;

  // Churn: customers with no paid order in last 60 days
  const recentCustomerIds = new Set(
    (memberRevenuePerCustomer as Array<{ customerId: string | null }>)
      .map((r) => r.customerId)
      .filter(Boolean),
  );
  const atRiskCustomerCount = Math.max(0, totalCustomers - recentCustomerIds.size);
  const churnRiskRate = totalCustomers > 0 ? Math.round((atRiskCustomerCount / totalCustomers) * 100) : 0;

  return {
    totalCustomers,
    activeMembers: Number(activeMembers[0]?.count ?? 0),
    repeatRate: totalCustomers ? Math.round((repeat / totalCustomers) * 100) : 0,
    redeemedVoucherCount: Number(redeemedVouchers[0]?.count ?? 0),
    redeemedDiscount,
    rewardLiability,
    rewardCostPct,
    campaignOpened30d: Number(campaignCount[0]?.count ?? 0),
    atRiskRecovered30d: atRiskRecovered,
    referralConversion30d: Number(referralRows[0]?.count ?? 0),
    avgLtv,
    medianLtv,
    churnRiskRate,
    atRiskCustomerCount,
    windows: { campaignSince: since30.toISOString(), churnSince: since60.toISOString(), atRiskLookbackSince: since90.toISOString() },
  };
}

function formatApprovalAge(createdAt: Date) {
  const mins = Math.floor((Date.now() - createdAt.getTime()) / 60_000);
  if (mins < 1) return "baru saja";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}j`;
  return `${Math.floor(hours / 24)}h`;
}

function mapApprovalRow(row: typeof approvals.$inferSelect) {
  const category = approvalCategoryOf(row);
  return {
    id: row.id,
    type: row.type,
    category,
    categoryLabel: APPROVAL_CATEGORY_LABEL[category],
    requester: row.requester,
    requesterPhone: row.requesterPhone,
    amount: row.amount,
    reason: row.reason,
    risk: row.risk,
    age: formatApprovalAge(row.createdAt),
    status: row.status,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decidedByName: row.decidedByName,
    decidedVia: row.decidedVia,
    reasonDecided: row.reasonDecided,
    payload: (row.payload ?? {}) as ApprovalPayload,
    createdAt: row.createdAt.toISOString(),
    // Smart Approval V3
    outletId: row.outletId ?? null,
    amountValue: row.amountValue ?? null,
    riskTier: approvalRiskTier(row),
    executionStatus: row.executionStatus as ApprovalExecutionStatus,
    executionError: row.executionError ?? null,
    executionAttempts: row.executionAttempts,
    executedAt: row.executedAt?.toISOString() ?? null,
    reviewState: (row.reviewState ?? null) as ApprovalReviewState | null,
    reviewNote: row.reviewNote ?? null,
    reviewAt: row.reviewAt?.toISOString() ?? null,
  };
}

export async function getApprovalById(id: string) {
  const [row] = await getDb().select().from(approvals).where(eq(approvals.id, id)).limit(1);
  if (!row) return null;
  return mapApprovalRow(row);
}

/** Sidik objek sumber pengajuan saat ini (untuk preview; dibandingkan lagi saat diputus). */
export async function getApprovalSnapshotHash(id: string) {
  const [row] = await getDb().select().from(approvals).where(eq(approvals.id, id)).limit(1);
  if (!row) return null;
  const { approvalSubjectSnapshot } = await import("@/lib/smart-approval-snapshot");
  return (await approvalSubjectSnapshot(row)).hash;
}

/**
 * Tunda / Minta bukti-revisi (Smart Approval V3): keputusan tetap "pending", tidak ada efek ke uang/stok.
 * Hanya pemutus yang berwenang untuk outlet itu; catatan wajib; tercatat di audit.
 */
export async function reviewApproval(
  id: string,
  input: { action: "defer" | "request_revision" | "clear"; note?: string },
  garage: GarageSession,
) {
  const note = input.note?.trim().slice(0, 500) || null;
  if (input.action !== "clear" && (!note || note.length < 5)) {
    throw new Error("Catatan wajib diisi minimal 5 karakter.");
  }
  const db = getDb();
  const [current] = await db.select().from(approvals).where(eq(approvals.id, id)).limit(1);
  if (!current) return null;
  if (current.status !== "pending") throw new Error("Pengajuan ini sudah diputuskan.");
  if (!canDecideForOutlet(garage.profile.role, garage.profile.outlet?.id, current.outletId)) {
    throw new Error("Pengajuan ini milik outlet lain.");
  }
  if (garage.profile.agentKey) {
    throw new ApprovalPolicyError("AGENT_CANNOT_DECIDE", "API key agent tidak boleh menunda atau meminta revisi pengajuan.");
  }
  if (ownerOnlyApproval(current.id) && garage.profile.role !== "Owner") {
    throw new Error("Pengajuan dokumen hanya diputus Owner.");
  }
  const reviewState = input.action === "defer" ? "deferred" : input.action === "request_revision" ? "revision_requested" : null;
  const [row] = await db
    .update(approvals)
    .set({
      reviewState,
      reviewNote: reviewState ? note : null,
      reviewBy: reviewState ? garage.user.id : null,
      reviewAt: reviewState ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
    .returning();
  if (!row) throw new Error("Pengajuan ini sudah diputuskan.");
  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action:
      input.action === "defer" ? "Pengajuan ditunda" : input.action === "request_revision" ? "Minta bukti/revisi pengajuan" : "Status tunda/revisi dihapus",
    object: id,
    device: garage.profile.deviceLabel,
    status: reviewState ?? "pending",
    metadata: { note, before: current.reviewState ?? null, after: reviewState },
  });
  return mapApprovalRow(row);
}

export async function requestManualDiscountApproval(
  input: {
    type: "amount" | "percent";
    rawValue: number;
    baseAfterVoucher: number;
    reason: string;
  },
  garage: GarageSession,
) {
  const settings = await getAppSettings(garage.profile.outlet.id);
  const baseAfterVoucher = Math.max(0, Math.round(input.baseAfterVoucher));
  const amount = computeManualDiscountAmount(
    {
      type: input.type,
      rawValue: input.rawValue,
      amount:
        input.type === "percent"
          ? Math.min(baseAfterVoucher, Math.round((baseAfterVoucher * input.rawValue) / 100))
          : Math.min(baseAfterVoucher, Math.round(input.rawValue)),
      reason: input.reason,
    },
    baseAfterVoucher,
  );

  if (amount <= 0) {
    throw new Error("Diskon tidak menghasilkan potongan.");
  }

  const maxManualDiscount = Math.round(
    baseAfterVoucher * (settings.manualDiscountMaxPct / 100),
  );
  if (amount > maxManualDiscount) {
    throw new Error(
      `Diskon melebihi batas kasir ${settings.manualDiscountMaxPct}% (${new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(maxManualDiscount)}).`,
    );
  }

  if (!manualDiscountNeedsApproval(amount, baseAfterVoucher, settings)) {
    throw new Error(
      `Diskon dalam batas ${settings.manualDiscountApprovalPct}% — tidak perlu approval, terapkan langsung.`,
    );
  }

  const approvalId = `APP-DISC-${randomUUID()}`;
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const amountLabel =
    input.type === "percent"
      ? `${input.rawValue}% (${new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(amount)})`
      : new Intl.NumberFormat("id-ID", {
          style: "currency",
          currency: "IDR",
          maximumFractionDigits: 0,
        }).format(amount);
  const pctOfBase = baseAfterVoucher > 0 ? (amount / baseAfterVoucher) * 100 : 100;
  const risk = amount >= 100_000 || pctOfBase >= 25 ? "high" : "medium";

  await getDb()
    .insert(approvals)
    .values({
      id: approvalId,
      type: "Diskon manual",
      requester: actor,
      requesterPhone: null,
      amount: amountLabel,
      reason: `${input.reason.trim()} · basis ${new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(baseAfterVoucher)}`,
      risk,
      age: "baru saja",
      status: "pending",
      // Approval terkunci ke nominal ini & kasir peminta (dipakai saat order).
      payload: { discountAmount: amount, requestedBy: garage.user.id } satisfies ApprovalPayload,
      outletId: garage.profile.outlet?.id ?? null,
      amountValue: Math.round(amount),
      expiresAt: approvalExpiresAt(approvalId, new Date()),
    });

  await createAuditLog({
    actor,
    action: "Manual discount approval requested",
    object: approvalId,
    device: garage.profile.deviceLabel,
    status: "approval_required",
    metadata: {
      approvalId,
      type: input.type,
      rawValue: input.rawValue,
      amount,
      baseAfterVoucher,
    },
  });

  return { approvalId, status: "pending" as const, amount };
}

export async function getApprovalData(params?: {
  status?: string;
  viewer?: GarageSession;
  /** Audit SA-15: riwayat dibatasi (Decision Center tidak memuat seluruh sejarah tiap 60 detik). */
  excludeStatus?: string;
  createdSince?: Date;
  limit?: number;
}) {
  // Manajer melihat pengajuan outletnya + pengajuan lama tanpa outlet; Owner semua.
  const viewer = params?.viewer;
  const outletScope =
    viewer && viewer.profile.role !== "Owner" && viewer.profile.outlet?.id
      ? or(eq(approvals.outletId, viewer.profile.outlet.id), isNull(approvals.outletId))
      : undefined;
  // Batch 7: pengajuan dokumen (APP-DOC) hanya untuk Owner.
  const ownerOnlyScope = viewer && viewer.profile.role !== "Owner" ? notIlike(approvals.id, "APP-DOC-%") : undefined;
  const rows = await getDb()
    .select()
    .from(approvals)
    .where(
      and(
        params?.status ? eq(approvals.status, params.status) : undefined,
        params?.excludeStatus ? ne(approvals.status, params.excludeStatus) : undefined,
        params?.createdSince ? gte(approvals.createdAt, params.createdSince) : undefined,
        outletScope,
        ownerOnlyScope,
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(params?.limit ?? 100_000);

  return rows.map(mapApprovalRow);
}

// Aggregate stats untuk header bar di Approvals Board.
// Hitung on-the-fly, no caching needed (volume harian biasanya <100 baris).
export async function getApprovalStats(viewer?: GarageSession) {
  const db = getDb();
  // Smart Approval V3: Manajer hanya menghitung pengajuan outletnya (+ lama tanpa outlet).
  const outletScope =
    viewer && viewer.profile.role !== "Owner" && viewer.profile.outlet?.id
      ? or(eq(approvals.outletId, viewer.profile.outlet.id), isNull(approvals.outletId))
      : undefined;
  const ownerOnlyScope = viewer && viewer.profile.role !== "Owner" ? notIlike(approvals.id, "APP-DOC-%") : undefined;
  const allRows = await db.select().from(approvals).where(and(outletScope, ownerOnlyScope));

  const now = Date.now();
  const todayMs = getJakartaTodayRange().start.getTime();

  let pending = 0;
  let pendingHighRisk = 0;
  let decidedToday = 0;
  let approvedToday = 0;
  let rejectedToday = 0;
  let decideDurationSum = 0;
  let decideDurationCount = 0;
  const byType = new Map<string, number>();

  for (const row of allRows) {
    if (row.status === "pending") {
      pending += 1;
      const typeLabel = APPROVAL_CATEGORY_LABEL[approvalCategoryOf(row)];
      byType.set(typeLabel, (byType.get(typeLabel) ?? 0) + 1);
      if (row.risk === "high" || row.risk === "High") {
        pendingHighRisk += 1;
      }
    }
    if (row.decidedAt && row.decidedAt.getTime() >= todayMs) {
      decidedToday += 1;
      if (row.status === "approved") approvedToday += 1;
      if (row.status === "rejected") rejectedToday += 1;
      const durationMs = row.decidedAt.getTime() - row.createdAt.getTime();
      if (durationMs > 0) {
        decideDurationSum += durationMs;
        decideDurationCount += 1;
      }
    }
  }

  const avgDecideMinutes = decideDurationCount
    ? Math.round(decideDurationSum / decideDurationCount / 60_000)
    : 0;

  return {
    pending,
    pendingHighRisk,
    decidedToday,
    approvedToday,
    rejectedToday,
    avgDecideMinutes,
    pendingByType: Array.from(byType.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count),
    generatedAt: new Date(now).toISOString(),
  };
}

export async function getAuditData(params?: {
  module?: string;
  actor?: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}) {
  const limit = Math.max(1, Math.min(500, params?.limit ?? 100));
  const offset = Math.max(0, params?.offset ?? 0);
  const filters = [];

  if (params?.actor) {
    filters.push(ilike(auditLogs.actor, `%${params.actor}%`));
  }
  if (params?.module) {
    filters.push(ilike(auditLogs.action, `%${params.module}%`));
  }
  if (params?.status && params.status !== "all") {
    filters.push(eq(auditLogs.status, params.status));
  }
  if (params?.dateFrom) {
    const from = new Date(`${params.dateFrom}T00:00:00.000${jakartaOffset}`);
    if (!Number.isNaN(from.getTime())) {
      filters.push(gte(auditLogs.createdAt, from));
    }
  }
  if (params?.dateTo) {
    const to = new Date(`${params.dateTo}T23:59:59.999${jakartaOffset}`);
    if (!Number.isNaN(to.getTime())) {
      filters.push(lt(auditLogs.createdAt, new Date(to.getTime() + 1)));
    }
  }
  if (params?.search) {
    const like = `%${params.search.trim()}%`;
    const search = or(
      ilike(auditLogs.actor, like),
      ilike(auditLogs.action, like),
      ilike(auditLogs.object, like),
      ilike(auditLogs.device, like),
    );
    if (search) filters.push(search);
  }

  const whereClause = filters.length ? and(...filters) : undefined;
  const db = getDb();

  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: count(auditLogs.id) })
      .from(auditLogs)
      .where(whereClause),
  ]);

  const total = Number(totalRows[0]?.count ?? 0);
  return {
    rows: rows.map((row) => ({
      id: row.id,
      time: row.time,
      actor: row.actor,
      action: row.action,
      object: row.object,
      device: row.device,
      status: row.status,
      metadata: row.metadata,
      createdAt: row.createdAt.toISOString(),
    })),
    total,
    hasMore: offset + rows.length < total,
  };
}

// Stats untuk header bar di Audit Log viewer
export async function getAuditStats() {
  const db = getDb();
  const todayStart = getJakartaTodayRange().start;

  const allRowsToday = await db
    .select({
      actor: auditLogs.actor,
      status: auditLogs.status,
      action: auditLogs.action,
    })
    .from(auditLogs)
    .where(gte(auditLogs.createdAt, todayStart));

  const [totalAll] = await db.select({ count: count(auditLogs.id) }).from(auditLogs);

  let critical = 0;
  let warnings = 0;
  const actorMap = new Map<string, number>();
  const moduleMap = new Map<string, number>();

  for (const row of allRowsToday) {
    if (row.status === "critical" || row.status === "blocked") critical += 1;
    if (row.status === "warning" || row.status === "flagged") warnings += 1;
    actorMap.set(row.actor, (actorMap.get(row.actor) ?? 0) + 1);

    // Module dideteksi dari prefix action: "Approval approved" → "Approval"
    const modulePrefix = row.action.split(/\s+/)[0] || "Other";
    moduleMap.set(modulePrefix, (moduleMap.get(modulePrefix) ?? 0) + 1);
  }

  const topActors = Array.from(actorMap.entries())
    .map(([actor, count]) => ({ actor, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const topModules = Array.from(moduleMap.entries())
    .map(([module, count]) => ({ module, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    eventsToday: allRowsToday.length,
    criticalToday: critical,
    warningsToday: warnings,
    totalEvents: Number(totalAll?.count ?? 0),
    topActors,
    topModules,
  };
}

export async function getBootstrapData(garage: GarageSession) {
  const canReadDashboard = canUseApiAs(garage.profile, "dashboard:read");
  const canUsePos = canUseApiAs(garage.profile, "pos:use");
  const canReadKitchen = canUseApiAs(garage.profile, "kitchen:read");
  const canReadInventory = canUseApiAs(garage.profile, "inventory:read");
  const canReadFinance = canUseApiAs(garage.profile, "finance:read");
  const canWriteFinance = canUseApiAs(garage.profile, "finance:write");
  const canUseCashShift = canUseApiAs(garage.profile, "shift:cash");
  const canReadCrm = canUseApiAs(garage.profile, "crm:read");
  const canReadApprovals = canUseApiAs(garage.profile, "approvals:read");
  const canReadAudit = canUseApiAs(garage.profile, "audit:read");

  const emptyDashboard = {
    headlineMetrics: [],
    salesTrend: [],
    operationalSignals: [],
  };
  const emptyFinance = {
    cashSession: {
      id: null,
      code: "CS-RESTRICTED",
      openingCash: 0,
      expectedCash: 0,
      actualCash: null,
      discrepancy: 0,
      status: "restricted",
      checklist: fallbackClosingChecklist,
    },
    paymentBreakdown: [],
  };

  const [
    dashboard,
    menu,
    kitchen,
    inventory,
    movements,
    finance,
    customerRows,
    approvalRows,
    auditRows,
    settings,
  ] = await Promise.all([
    canReadDashboard ? getDashboardData() : Promise.resolve(emptyDashboard),
    canUsePos || canReadKitchen ? getMenuData() : Promise.resolve([]),
    canReadKitchen ? getKitchenData() : Promise.resolve([]),
    canReadInventory ? getInventoryData() : Promise.resolve([]),
    canReadInventory ? getStockMovementData() : Promise.resolve([]),
    canReadFinance || canWriteFinance || canUseCashShift
      ? getFinanceSummary(
          canReadFinance
            ? undefined
            : { outletId: garage.profile.outlet.id, openedBy: garage.user.id },
        )
      : Promise.resolve(emptyFinance),
    canReadCrm ? getCustomerData() : Promise.resolve([]),
    canReadApprovals ? getApprovalData({ status: "pending" }) : Promise.resolve([]),
    canReadAudit ? getAuditData() : Promise.resolve([]),
    getAppSettings(garage.profile.outlet.id),
  ]);

  // POS selalu memakai shift milik user sendiri di outlet ini. Pembaca finance
  // (Owner/Manajer) mendapat shift terbaru outlet mana pun di `cashSession`,
  // yang bisa milik kasir lain → POS minta "Mulai Shift" padahal shift sendiri
  // masih terbuka ("Kasir masih punya sesi terbuka").
  const posFinance =
    canUseCashShift && canReadFinance
      ? await getFinanceSummary({ outletId: garage.profile.outlet.id, openedBy: garage.user.id })
      : finance;

  return {
    me: sessionPayload(garage),
    dashboard,
    cartSeed,
    menuItems: menu,
    kitchenOrders: kitchen,
    inventoryItems: inventory,
    stockMovements: movements,
    paymentBreakdown: canReadFinance ? finance.paymentBreakdown : [],
    cashSession: redactOpenShiftCash(finance.cashSession, garage.profile.role),
    posCashSession: redactOpenShiftCash(posFinance.cashSession, garage.profile.role),
    closingChecklist: finance.cashSession.checklist,
    customers: customerRows,
    approvals: approvalRows,
    auditLogs: auditRows,
    serviceRules: serviceRules.map(({ label, value }) => ({ label, value })),
    settings,
  };
}

export async function getOrderData(params?: { status?: string; channel?: string }) {
  const filters = [];
  if (params?.status && params.status !== "all") {
    filters.push(eq(orders.status, params.status));
  }

  if (params?.channel && params.channel !== "all") {
    filters.push(eq(orders.channel, params.channel));
  }

  const rows = await getDb()
    .select()
    .from(orders)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(orders.createdAt))
    .limit(100);

  return rows.map((row) => ({
    id: row.id,
    orderNo: row.orderNo,
    tableLabel: row.tableLabel,
    channel: row.channel,
    status: row.status,
    subtotal: row.subtotal,
    service: row.service,
    tax: row.tax,
    discount: row.discount,
    total: row.total,
    createdAt: row.createdAt,
  }));
}

// ────────────────────────────────────────────────────────────
// FINANCE INVOICE LIST — modal-based browser untuk semua invoice
// Dipakai di tab Finance → Invoice. Sengaja lightweight (no item rows
// di list) supaya 1 query, paginated. Detail diambil lewat
// getInvoiceDetailForFinance() saat user buka modal.
// ────────────────────────────────────────────────────────────

export type FinanceInvoiceListFilter = {
  search?: string;
  status?: string;
  paymentMethod?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
  /** Batasi ke outlet staf (riwayat penjualan tidak boleh lintas outlet). */
  outletId?: string;
  /** pending | paid | cancelled | refund (status pembayaran, lihat payment-status.ts). */
  paymentStatus?: string;
  /** pos_dine_in | digital_menu | takeaway | delivery. */
  channelGroup?: string;
  /** "only" = hanya arsip, "include" = semua, bawaan = sembunyikan arsip. */
  archived?: "only" | "include" | "exclude";
};

export async function listInvoicesForFinance(filter: FinanceInvoiceListFilter = {}) {
  const limit = Math.max(1, Math.min(200, filter.limit ?? 50));
  const offset = Math.max(0, filter.offset ?? 0);

  const conditions = [];

  if (filter.outletId) {
    conditions.push(eq(orders.outletId, filter.outletId));
  }
  if (filter.status && filter.status !== "all") {
    conditions.push(eq(orders.status, filter.status));
  }
  const paymentStatusFilter = filter.paymentStatus as PaymentStatus | undefined;
  if (paymentStatusFilter && ORDER_STATUSES_FOR_PAYMENT_STATUS[paymentStatusFilter]) {
    conditions.push(inArray(orders.status, ORDER_STATUSES_FOR_PAYMENT_STATUS[paymentStatusFilter]));
  }
  if (filter.archived === "only") conditions.push(isNotNull(orders.archivedAt));
  else if (filter.archived !== "include") conditions.push(isNull(orders.archivedAt));
  // Jenis pesanan — sama dengan channelGroupOf (payment-status.ts).
  switch (filter.channelGroup) {
    case "delivery":
      conditions.push(or(eq(orders.fulfillment, "delivery"), ilike(orders.channel, "%delivery%"))!);
      break;
    case "takeaway":
      conditions.push(
        and(
          or(isNull(orders.fulfillment), ne(orders.fulfillment, "delivery")),
          not(ilike(orders.channel, "%delivery%")),
          or(eq(orders.fulfillment, "takeaway"), ilike(orders.channel, "%take%away%"), ilike(orders.channel, "%takeaway%")),
        )!,
      );
      break;
    case "digital_menu":
      conditions.push(
        and(
          or(isNull(orders.fulfillment), eq(orders.fulfillment, "dine-in")),
          not(ilike(orders.channel, "%take%away%")),
          not(ilike(orders.channel, "%delivery%")),
          or(eq(orders.orderSource, "qr_table"), eq(orders.fulfillment, "dine-in"), ilike(orders.channel, "%qr%")),
        )!,
      );
      break;
    case "pos_dine_in":
      conditions.push(
        and(
          isNull(orders.fulfillment),
          ne(orders.orderSource, "qr_table"),
          not(ilike(orders.channel, "%take%away%")),
          not(ilike(orders.channel, "%takeaway%")),
          not(ilike(orders.channel, "%delivery%")),
          not(ilike(orders.channel, "%qr%")),
          not(ilike(orders.channel, QUICK_RETAIL_CHANNEL)),
        )!,
      );
      break;
    case "quick_retail":
      conditions.push(ilike(orders.channel, QUICK_RETAIL_CHANNEL));
      break;
    default:
      break;
  }
  // Metode bayar: order punya pembayaran dengan metode itu (QRIS/Cash/Transfer/...).
  const methodFilter = filter.paymentMethod?.trim();
  if (methodFilter && methodFilter !== "all") {
    const methodLike = methodFilter.toLowerCase() === "transfer" ? "%transfer%" : `%${methodFilter}%`;
    conditions.push(
      sql`exists (select 1 from ${payments} p where p.order_id = ${orders.id} and p.method ilike ${methodLike})`,
    );
  }

  if (filter.dateFrom) {
    const from = new Date(`${filter.dateFrom}T00:00:00.000${jakartaOffset}`);
    if (!Number.isNaN(from.getTime())) {
      conditions.push(gte(orders.createdAt, from));
    }
  }

  if (filter.dateTo) {
    const to = new Date(`${filter.dateTo}T23:59:59.999${jakartaOffset}`);
    if (!Number.isNaN(to.getTime())) {
      conditions.push(lt(orders.createdAt, new Date(to.getTime() + 1)));
    }
  }

  // "INV-POS-123" (nomor invoice) dicari sebagai nomor order "POS-123".
  const searchTerm = filter.search?.trim().replace(/^inv-/i, "");
  if (searchTerm) {
    const like = `%${searchTerm}%`;
    const searchClause = or(
      ilike(orders.orderNo, like),
      ilike(orders.customerName, like),
      ilike(orders.customerPhone, like),
      ilike(orders.tableLabel, like),
    );
    if (searchClause) conditions.push(searchClause);
  }

  const whereClause = conditions.length ? and(...conditions) : undefined;
  const db = getDb();

  const [rows, totalRows] = await Promise.all([
    db
      .select({
        id: orders.id,
        orderNo: orders.orderNo,
        tableLabel: orders.tableLabel,
        channel: orders.channel,
        status: orders.status,
        total: orders.total,
        createdAt: orders.createdAt,
        customerId: orders.customerId,
        customerName: orders.customerName,
        customerPhone: orders.customerPhone,
        invoiceTrackingToken: orders.invoiceTrackingToken,
        whatsappInvoiceUrl: orders.whatsappInvoiceUrl,
        whatsappInvoiceStatus: orders.whatsappInvoiceStatus,
        memberLevel: customers.tier,
        orderSource: orders.orderSource,
        fulfillment: orders.fulfillment,
        archivedAt: orders.archivedAt,
      })
      .from(orders)
      .leftJoin(customers, eq(customers.id, orders.customerId))
      .where(whereClause)
      .orderBy(desc(orders.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ count: count(orders.id) })
      .from(orders)
      .where(whereClause),
  ]);

  if (!rows.length) {
    const total = Number(totalRows[0]?.count ?? 0);
    return { rows: [], total, hasMore: false };
  }

  // Ambil payment terbaru per order (1 query batch)
  const paymentRows = await db
    .select({
      orderId: payments.orderId,
      method: payments.method,
      status: payments.status,
      amount: payments.amount,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .where(
      inArray(
        payments.orderId,
        rows.map((row) => row.id).filter((v): v is string => Boolean(v)),
      ),
    )
    .orderBy(desc(payments.createdAt));

  const latestPaymentByOrder = new Map<
    string,
    { method: string; status: string; amount: number }
  >();
  for (const p of paymentRows) {
    if (!p.orderId) continue;
    if (latestPaymentByOrder.has(p.orderId)) continue;
    latestPaymentByOrder.set(p.orderId, {
      method: p.method,
      status: p.status,
      amount: p.amount,
    });
  }

  const total = Number(totalRows[0]?.count ?? 0);
  return {
    rows: rows.map((row) => {
      const payment = latestPaymentByOrder.get(row.id);
      return {
        id: row.id,
        orderNo: row.orderNo,
        invoiceNo: invoiceNoForOrder(row.orderNo),
        invoiceTrackingToken: row.invoiceTrackingToken,
        invoiceWebUrl: invoiceWebPath(row.invoiceTrackingToken),
        whatsappInvoiceUrl: row.whatsappInvoiceUrl,
        whatsappInvoiceStatus: row.whatsappInvoiceStatus,
        createdAt: row.createdAt.toISOString(),
        customer: {
          name: row.customerName ?? "Guest Customer",
          phone: row.customerPhone,
          isMember: Boolean(row.customerId),
          memberLevel: row.memberLevel ?? null,
        },
        channel: row.channel,
        channelGroup: channelGroupOf(row),
        tableLabel: row.tableLabel,
        status: row.status,
        paymentStatus: paymentStatusOf(row, payment?.status ?? null),
        archived: Boolean(row.archivedAt),
        payment: {
          method: payment?.method ?? null,
          status: payment?.status ?? null,
          amount: payment?.amount ?? null,
        },
        total: row.total,
      };
    }),
    total,
    hasMore: offset + rows.length < total,
  };
}

const customerOrderSources = ["qr_table", "qr_takeaway", "instagram", "campaign"];

export async function getCustomerOrderData(params?: { status?: string; scope?: "unpaid"; outletId?: string | null }) {
  const filters = [inArray(orders.orderSource, customerOrderSources)];
  const unpaid = params?.scope === "unpaid";
  if (params?.outletId) {
    const outletFilter = or(eq(orders.outletId, params.outletId), isNull(orders.outletId));
    if (outletFilter) filters.push(outletFilter);
  }
  if (unpaid) {
    // Tagihan Belum Bayar (owner, Nov 2026): semua tanggal, semua metode, sampai lunas/dibatalkan.
    filters.push(inArray(orders.status, ["pending_cashier", "awaiting_payment", "accepted"]));
  } else if (params?.status && params.status !== "all") {
    filters.push(eq(orders.status, params.status));
  } else {
    const activeCustomerOrderStatusFilter = or(
      eq(orders.status, "pending_cashier"),
      eq(orders.status, "awaiting_payment"),
      eq(orders.status, "accepted"),
      // Delivery lunas yang belum selesai diantar tetap tampil untuk status antar.
      and(
        eq(orders.status, "paid"),
        eq(orders.fulfillment, "delivery"),
        or(isNull(orders.deliveryStatus), ne(orders.deliveryStatus, "delivered")),
      ),
    );
    if (activeCustomerOrderStatusFilter) {
      filters.push(activeCustomerOrderStatusFilter);
    }
  }

  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(and(...filters))
    .orderBy(desc(orders.createdAt))
    .limit(unpaid ? 300 : 80);

  if (!rows.length) {
    return [];
  }

  const itemRows = await db
    .select()
    .from(orderItems)
    .where(
      inArray(
        orderItems.orderId,
        rows.map((row) => row.id),
      ),
    );
  const itemsByOrder = new Map<string, typeof itemRows>();
  for (const item of itemRows) {
    itemsByOrder.set(item.orderId, [...(itemsByOrder.get(item.orderId) ?? []), item]);
  }

  const paymentRows = await db
    .select()
    .from(payments)
    .where(
      inArray(
        payments.orderId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(desc(payments.createdAt));
  const paymentByOrder = new Map<string, typeof paymentRows[number]>();
  for (const payment of paymentRows) {
    if (payment.orderId && !paymentByOrder.has(payment.orderId)) {
      paymentByOrder.set(payment.orderId, payment);
    }
  }

  return Promise.all(
    rows.map(async (row) => {
      const items = itemsByOrder.get(row.id) ?? [];
      const payment = paymentByOrder.get(row.id);
      const invoiceReadyOrder = await ensureCustomerOrderInvoiceLink({
        order: row,
        items,
      });
      return customerOrderResponse(invoiceReadyOrder, items, payment);
    }),
  );
}

export async function getQrControlInsights(params?: {
  status?: string;
  source?: string;
  table?: string;
}) {
  const db = getDb();
  const { start, end } = getJakartaTodayRange();
  const filters = [
    inArray(orders.orderSource, customerOrderSources),
    gte(orders.createdAt, start),
    lt(orders.createdAt, end),
  ];

  if (params?.status && params.status !== "all") {
    filters.push(eq(orders.status, params.status));
  }

  if (params?.source && params.source !== "all") {
    filters.push(eq(orders.orderSource, params.source));
  }

  if (params?.table && params.table !== "all") {
    filters.push(ilike(orders.tableLabel, `%${params.table}%`));
  }

  const rows = await db
    .select()
    .from(orders)
    .where(and(...filters))
    .orderBy(desc(orders.createdAt))
    .limit(500);

  let itemRows: Array<typeof orderItems.$inferSelect> = [];
  if (rows.length) {
    itemRows = await db
      .select()
      .from(orderItems)
      .where(
        inArray(
          orderItems.orderId,
          rows.map((row) => row.id),
        ),
      );
  }

  const itemsByOrder = new Map<string, Array<typeof orderItems.$inferSelect>>();
  for (const item of itemRows) {
    itemsByOrder.set(item.orderId, [...(itemsByOrder.get(item.orderId) ?? []), item]);
  }

  const now = new Date();
  const pendingStatuses = new Set(["pending_cashier", "awaiting_payment"]);
  const responseRows = rows.map((row) => customerOrderResponse(row, itemsByOrder.get(row.id) ?? []));
  const pendingRows = rows.filter((row) => pendingStatuses.has(row.status));
  const processedMinutes = rows
    .map((row) => {
      const finishedAt = row.rejectedAt ?? row.acceptedAt;
      return minutesBetween(row.createdAt, finishedAt);
    })
    .filter((value): value is number => value != null);
  const pendingAlerts = pendingRows
    .map((row) => ({
      orderId: row.id,
      orderNo: row.orderNo,
      tableLabel: row.tableLabel,
      customerName: row.customerName,
      customerPhone: row.customerPhone,
      minutesWaiting: minutesBetween(row.createdAt, now) ?? 0,
      total: row.total,
    }))
    .filter((row) => row.minutesWaiting >= qrControlPendingSlaMinutes)
    .sort((left, right) => right.minutesWaiting - left.minutesWaiting)
    .slice(0, 8);
  const uniqueCustomers = new Set(
    rows
      .map((row) => (row.customerPhone ? normalizePhone(row.customerPhone) : ""))
      .filter(Boolean),
  );
  const tableMap = new Map<
    string,
    { tableLabel: string; total: number; paid: number; rejected: number; revenue: number }
  >();
  for (const row of rows) {
    const current =
      tableMap.get(row.tableLabel) ?? {
        tableLabel: row.tableLabel,
        total: 0,
        paid: 0,
        rejected: 0,
        revenue: 0,
      };
    current.total += 1;
    current.paid += row.status === "paid" ? 1 : 0;
    current.rejected += row.status === "rejected" ? 1 : 0;
    current.revenue += row.status === "paid" ? row.total : 0;
    tableMap.set(row.tableLabel, current);
  }

  const rejectedReasonMap = new Map<string, number>();
  for (const row of rows.filter((order) => order.status === "rejected")) {
    const reason = row.rejectionReason?.trim() || "Tanpa alasan";
    rejectedReasonMap.set(reason, (rejectedReasonMap.get(reason) ?? 0) + 1);
  }

  const historyStart = new Date(now.getTime() - customerHistoryWindowDays * dayMs);
  const historyRows = await db
    .select()
    .from(orders)
    .where(
      and(
        inArray(orders.orderSource, customerOrderSources),
        gte(orders.createdAt, historyStart),
        isNotNull(orders.customerPhone),
      ),
    )
    .orderBy(desc(orders.createdAt))
    .limit(1000);
  const historyPaidOrderIds = historyRows
    .filter((row) => row.status === "paid")
    .map((row) => row.id);
  let historyItemRows: Array<typeof orderItems.$inferSelect> = [];
  if (historyPaidOrderIds.length) {
    historyItemRows = await db
      .select()
      .from(orderItems)
      .where(inArray(orderItems.orderId, historyPaidOrderIds));
  }

  const historyItemsByOrder = new Map<string, Array<typeof orderItems.$inferSelect>>();
  for (const item of historyItemRows) {
    historyItemsByOrder.set(item.orderId, [
      ...(historyItemsByOrder.get(item.orderId) ?? []),
      item,
    ]);
  }

  const memberCustomerIds = [
    ...new Set(
      historyRows
        .map((row) => row.customerId)
        .filter((customerId): customerId is string => Boolean(customerId)),
    ),
  ];
  const memberRows = memberCustomerIds.length
    ? await db
        .select({ customerId: memberAccounts.customerId })
        .from(memberAccounts)
        .where(inArray(memberAccounts.customerId, memberCustomerIds))
    : [];
  const memberCustomerSet = new Set(memberRows.map((row) => row.customerId));
  const customerGroups = new Map<
    string,
    {
      name: string;
      phone: string;
      latestInvoiceUrl: string | null;
      latestAt: Date;
      isMember: boolean;
      totalOrders: number;
      totalSpend: number;
      favoriteItems: Map<string, number>;
    }
  >();

  for (const row of historyRows) {
    const phone = normalizePhone(row.customerPhone ?? "");
    if (!phone) continue;

    const group =
      customerGroups.get(phone) ??
      {
        name: row.customerName ?? "Customer",
        phone,
        latestInvoiceUrl: row.whatsappInvoiceUrl,
        latestAt: row.createdAt,
        isMember: false,
        totalOrders: 0,
        totalSpend: 0,
        favoriteItems: new Map<string, number>(),
      };
    if (!group.isMember) {
      group.name = row.customerName ?? group.name;
    }
    group.isMember = group.isMember || Boolean(row.customerId && memberCustomerSet.has(row.customerId));
    group.totalOrders += row.status !== "rejected" ? 1 : 0;
    group.totalSpend += row.status === "paid" ? row.total : 0;
    if (row.createdAt >= group.latestAt) {
      group.latestAt = row.createdAt;
      group.latestInvoiceUrl = row.whatsappInvoiceUrl ?? group.latestInvoiceUrl;
    }

    if (row.status === "paid") {
      for (const item of historyItemsByOrder.get(row.id) ?? []) {
        group.favoriteItems.set(
          item.itemName,
          (group.favoriteItems.get(item.itemName) ?? 0) + item.qty,
        );
      }
    }
    customerGroups.set(phone, group);
  }

  const repeatCustomers = Array.from(customerGroups.values())
    .filter((group) => group.totalOrders > 1 || group.totalSpend > 0)
    .map((group) => {
      const favoriteItem =
        Array.from(group.favoriteItems.entries()).sort((left, right) => right[1] - left[1])[0]?.[0] ??
        "-";
      const whatsapp = makeFollowUpLinks({
        name: group.name,
        phone: group.phone,
        favoriteItem,
        latestInvoiceUrl: group.latestInvoiceUrl,
      });
      return {
        name: group.name,
        phone: group.phone,
        label: group.isMember ? "member" : group.totalOrders > 1 ? "repeat guest" : "qr lead",
        isMember: group.isMember,
        totalOrders: group.totalOrders,
        totalSpend: group.totalSpend,
        lastVisit: group.latestAt.toISOString(),
        favoriteItem,
        suggestedAction: group.isMember
          ? "Kirim receipt atau promo next visit."
          : group.totalOrders > 1
            ? "Dorong daftar member saat kunjungan berikutnya."
            : "Kirim ucapan terima kasih dan review link.",
        whatsapp,
      };
    })
    .sort((left, right) => right.totalOrders - left.totalOrders || right.totalSpend - left.totalSpend)
    .slice(0, 8);

  const pendingOverSla = pendingAlerts.length;
  const totalPaid = rows.filter((row) => row.status === "paid").length;
  const totalRejected = rows.filter((row) => row.status === "rejected").length;
  const totalAccepted = rows.filter((row) => row.status === "accepted").length;
  const totalAwaitingPayment = rows.filter((row) => row.status === "awaiting_payment").length;
  const totalPending = rows.filter((row) => row.status === "pending_cashier").length;
  const gate = pendingOverSla > 0 ? "WATCH" : "GO";

  return {
    generatedAt: now.toISOString(),
    rangeLabel: "Hari ini",
    pendingSlaMinutes: qrControlPendingSlaMinutes,
    filters: {
      status: params?.status ?? "all",
      source: params?.source ?? "all",
      table: params?.table ?? "all",
    },
    summary: {
      total: rows.length,
      pending: totalPending,
      awaitingPayment: totalAwaitingPayment,
      accepted: totalAccepted,
      paid: totalPaid,
      rejected: totalRejected,
      totalSales: rows.reduce((sum, row) => sum + (row.status === "paid" ? row.total : 0), 0),
      averageProcessingMinutes: processedMinutes.length
        ? Number((processedMinutes.reduce((sum, value) => sum + value, 0) / processedMinutes.length).toFixed(1))
        : null,
      pendingOverSla,
      uniqueCustomers: uniqueCustomers.size,
      repeatGuests: repeatCustomers.filter((customer) => !customer.isMember && customer.totalOrders > 1).length,
    },
    topTables: Array.from(tableMap.values())
      .sort((left, right) => right.total - left.total || right.revenue - left.revenue)
      .slice(0, 6),
    pendingAlerts,
    repeatCustomers,
    rejectedReasons: Array.from(rejectedReasonMap.entries())
      .map(([reason, countValue]) => ({ reason, count: countValue }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 6),
    recentOrders: responseRows.slice(0, 20),
    shiftReport: {
      gate,
      lines: [
        `${rows.length} QR order hari ini; ${totalPaid} paid, ${totalAccepted} accepted, ${totalRejected} rejected.`,
        pendingRows.length
          ? `${pendingRows.length} order masih pending; ${pendingOverSla} melewati SLA ${qrControlPendingSlaMinutes} menit.`
          : "Tidak ada QR order pending.",
        repeatCustomers.length
          ? `${repeatCustomers.length} customer repeat/lead siap follow-up WhatsApp.`
          : "Belum ada customer repeat dari histori 90 hari.",
      ],
    },
  };
}

// Nomor meja dari input/route. Ketat: "123" atau teks bebas → error (tidak pernah
// dipotong jadi meja lain). Lihat src/lib/garage-tables.ts.
function normalizeTableNumber(value: string) {
  const parsed = parseTableNumber(value);
  if (!parsed) {
    throw new Error(TABLE_NUMBER_RANGE_MESSAGE);
  }
  return parsed;
}

function normalizeDiningTableNumber(value: string) {
  if (!value.trim()) {
    throw new Error("Nomor meja wajib dipilih untuk dine-in.");
  }
  return normalizeTableNumber(value);
}

function tableNumberFromOrderLabel(value: string | null | undefined) {
  return tableNumberFromLabel(value);
}

function tableLabelForNumber(tableNumber: string) {
  return tableLabelFor(tableNumber);
}

type TableSessionReader = Pick<ReturnType<typeof getDb>, "select">;

/**
 * Tamu baru duduk di meja yang masih ditandai kotor/sedang dibersihkan → bill
 * window dimulai dari order baru (bill rombongan sebelumnya tidak ikut lagi).
 * Meja yang masih dipakai rombongan yang sama → window tidak diubah (undefined).
 */
async function newPartyWindowStart(
  db: TableSessionReader,
  outletId: string,
  tableNumber: string,
  orderCreatedAt: Date,
) {
  const [existing] = await db
    .select({ status: tableSessions.status, needsCleaning: tableSessions.needsCleaning })
    .from(tableSessions)
    .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.tableNumber, tableNumber)))
    .limit(1);
  if (!existing) return undefined;
  const dirty = existing.needsCleaning || ["needs_cleaning", "cleaning"].includes(existing.status);
  return dirty ? new Date(orderCreatedAt.getTime() - 1) : undefined;
}

function kitchenStatusForTickets(rows: Array<typeof kitchenTickets.$inferSelect>) {
  if (!rows.length) {
    return null;
  }

  if (rows.every((ticket) => ticket.status === "delivered")) return "delivered";
  if (rows.some((ticket) => ticket.status === "ready")) return "ready";
  if (rows.some((ticket) => ticket.status === "cooking")) return "cooking";
  return "queue";
}

// Order yang tidak lagi menempati meja: di-void, ditolak kasir, atau batal.
function isDeadTableOrderStatus(status: string | undefined) {
  return status === "voided" || status === "rejected" || status === "cancelled";
}

function tableStatusFromOrder(
  order: typeof orders.$inferSelect | undefined,
  kitchenStatus: string | null,
  needsCleaning: boolean,
) {
  if (needsCleaning) return "needs_cleaning";
  if (!order) return "empty";
  if (order.status === "rejected") return "rejected";
  if (order.status === "awaiting_payment") return "awaiting_payment";
  if (order.status === "pending_cashier") return "pending";
  if (kitchenStatus === "ready") return "ready";
  if (order.status === "paid") return "paid";
  if (order.status === "accepted") return "accepted";
  return order.status;
}

function publicStatusMessage(status: string, kitchenStatus: string | null) {
  if (status === "rejected") return "Order ditolak kasir. Silakan hubungi kasir jika perlu bantuan.";
  if (status === "pending_cashier" || status === "awaiting_payment") {
    return "Order sudah terkirim. Menunggu validasi kasir.";
  }
  if (kitchenStatus === "ready") return "Order siap diantar.";
  if (kitchenStatus === "cooking") return "Order sedang diproses kitchen.";
  if (kitchenStatus === "delivered") return "Order selesai. Terima kasih.";
  if (status === "paid") return "Pembayaran tercatat. Order diproses kitchen.";
  return "Order diterima kasir dan masuk antrean kitchen.";
}

function voucherCode(value?: string) {
  return value?.trim().replace(/\s+/g, "").toUpperCase() ?? "";
}

function voucherDiscount(
  voucher: typeof vouchers.$inferSelect,
  subtotal: number,
) {
  const raw =
    voucher.type === "percent" ? Math.round((subtotal * voucher.value) / 100) : voucher.value;
  return Math.max(0, Math.min(raw, voucher.maxDiscount ?? raw, subtotal));
}

function voucherResponse(
  row: typeof vouchers.$inferSelect,
) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    type: row.type,
    value: row.value,
    minSpend: row.minSpend,
    maxDiscount: row.maxDiscount,
    audience: row.audience,
    status: row.status,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    usageLimit: row.usageLimit,
    usedCount: row.usedCount,
    createdAt: row.createdAt.toISOString(),
  };
}

function memberLevelForAnnualSpend(annualSpend: number) {
  if (annualSpend >= PLATINUM_ANNUAL_SPEND) return "Platinum";
  if (annualSpend >= GOLD_ANNUAL_SPEND) return "Gold";
  return "Silver";
}

async function annualPaidSpendForCustomer(
  customerId: string,
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
  extraPaidAmount = 0,
) {
  const since = new Date();
  since.setFullYear(since.getFullYear() - 1);
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${orders.total}), 0)`.mapWith(Number),
    })
    .from(orders)
    .where(and(eq(orders.customerId, customerId), eq(orders.status, "paid"), gte(orders.createdAt, since)));

  return Number(row?.total ?? 0) + extraPaidAmount;
}

// ---------------------------------------------------------------------------
// Master meja per outlet (menu Atur Meja) + resolusi outlet untuk data meja.
// ---------------------------------------------------------------------------

export type OutletTableConfig = {
  tableNumber: string;
  tableLabel: string;
  area: string;
  capacity: number;
  floor: number;
  active: boolean;
};

/** Outlet untuk data meja: outlet sesi staf, atau outlet aktif pertama (publik/QR). */
async function resolveTableOutletId(outletId?: string | null) {
  if (outletId) return outletId;
  const db = getDb();
  const [outlet] = await db
    .select({ id: outlets.id })
    .from(outlets)
    .where(eq(outlets.status, "active"))
    .orderBy(outlets.code)
    .limit(1);
  return outlet?.id ?? null;
}

/**
 * Daftar meja outlet (urut nomor). Outlet yang belum pernah diatur → semua
 * meja 01–50 aktif (perilaku lama), supaya tidak ada outlet yang kehilangan meja.
 */
export async function getOutletTables(outletId?: string | null): Promise<{
  outletId: string | null;
  configured: boolean;
  maxTableNumber: number;
  tables: OutletTableConfig[];
}> {
  const resolved = await resolveTableOutletId(outletId);
  const rows = resolved
    ? await getDb().select().from(diningTables).where(eq(diningTables.outletId, resolved))
    : [];
  const byNumber = new Map(rows.map((row) => [row.tableNumber, row]));
  const tables = ALL_TABLE_NUMBERS.map((tableNumber) => {
    const row = byNumber.get(tableNumber);
    return {
      tableNumber,
      tableLabel: tableLabelForNumber(tableNumber),
      area: row?.area ?? "",
      capacity: row?.capacity ?? 4,
      floor: row?.floor ?? defaultTableFloor(tableNumber),
      // Belum dikonfigurasi sama sekali → semua aktif; kalau sudah, nomor tanpa
      // baris berarti tidak dipakai.
      active: rows.length ? Boolean(row?.active) : true,
    };
  });
  return { outletId: resolved, configured: rows.length > 0, maxTableNumber: MAX_TABLE_NUMBER, tables };
}

/** Peta lantai per nomor meja ("07" → 1) untuk titik antar; konfigurasi outlet menang, sisanya bawaan. */
export async function outletFloorMap(outletId?: string | null): Promise<Map<string, number>> {
  const { tables } = await getOutletTables(outletId);
  return new Map(tables.map((table) => [table.tableNumber, table.floor]));
}

export async function getActiveTableNumbers(outletId?: string | null) {
  const { tables } = await getOutletTables(outletId);
  return tables.filter((table) => table.active).map((table) => table.tableNumber);
}

/** Tolak order dine-in ke meja yang tidak dipakai outlet (dinonaktifkan di Atur Meja). */
async function assertTableActive(tableNumber: string, outletId?: string | null) {
  const active = await getActiveTableNumbers(outletId);
  if (!active.includes(tableNumber)) {
    throw new Error(`${tableLabelForNumber(tableNumber)} tidak aktif di outlet ini. Pilih meja lain.`);
  }
}

export async function saveOutletTables(
  input: {
    tables: Array<{ tableNumber: string; area?: string; capacity?: number; floor?: number; active: boolean }>;
  },
  garage: GarageSession,
) {
  const db = getDb();
  const outletId = garage.profile.outlet.id;
  const now = new Date();
  const normalized = new Map<string, { area: string; capacity: number; floor: number; active: boolean }>();
  for (const row of input.tables) {
    const tableNumber = parseTableNumber(row.tableNumber);
    if (!tableNumber) throw new Error(TABLE_NUMBER_RANGE_MESSAGE);
    normalized.set(tableNumber, {
      area: (row.area ?? "").trim().slice(0, 40),
      capacity: Math.min(30, Math.max(1, Math.round(row.capacity ?? 4))),
      floor: Math.min(MAX_TABLE_FLOOR, Math.max(1, Math.round(row.floor ?? defaultTableFloor(tableNumber)))),
      active: Boolean(row.active),
    });
  }
  if (![...normalized.values()].some((row) => row.active)) {
    throw new Error("Minimal satu meja harus aktif.");
  }

  // Meja yang masih dipakai tamu tidak boleh dinonaktifkan.
  const live = await getTableLiveData({ outletId });
  const busy = live
    .filter((row) => normalized.get(row.tableNumber)?.active === false)
    .filter((row) => row.openBillCount > 0 || (row.status !== "empty" && row.status !== "reserved"))
    .map((row) => row.tableNumber);
  if (busy.length) {
    throw new Error(
      `Meja ${busy.join(", ")} masih dipakai. Selesaikan atau bersihkan dulu sebelum dinonaktifkan.`,
    );
  }

  await db.transaction(async (tx) => {
    for (const tableNumber of ALL_TABLE_NUMBERS) {
      const row = normalized.get(tableNumber) ?? { area: "", capacity: 4, floor: defaultTableFloor(tableNumber), active: false };
      await tx
        .insert(diningTables)
        .values({ outletId, tableNumber, ...row, updatedAt: now })
        .onConflictDoUpdate({
          target: [diningTables.outletId, diningTables.tableNumber],
          set: { ...row, updatedAt: now },
        });
    }
  });

  const activeCount = [...normalized.values()].filter((row) => row.active).length;
  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Update master meja",
    object: garage.profile.outlet.name,
    device: garage.profile.deviceLabel,
    status: `${activeCount} meja aktif`,
    metadata: { activeCount },
  });

  return getOutletTables(outletId);
}

const OPEN_TABLE_BILL_STATUSES = new Set([
  "pending",
  "pending_cashier",
  "accepted",
  "awaiting_payment",
  "ready",
]);

// Label order untuk satu meja. Order lama bisa berlabel "Meja 7" (sebelum label
// kanonik "Meja 07"), jadi keduanya dicocokkan (tanpa peduli huruf besar/kecil).
function orderTableLabelMatch(tableNumber: string) {
  const padded = normalizeTableNumber(tableNumber);
  const plain = String(Number(padded));
  return padded === plain
    ? ilike(orders.tableLabel, `meja ${padded}`)
    : or(ilike(orders.tableLabel, `meja ${padded}`), ilike(orders.tableLabel, `meja ${plain}`));
}

function orderOutletFilter(outletId: string | null) {
  // Order lama tanpa outletId tetap ikut (data sebelum multi-outlet).
  return outletId ? or(eq(orders.outletId, outletId), isNull(orders.outletId)) : undefined;
}

export async function getTableLiveData(options: { outletId?: string | null; tableNumber?: string } = {}) {
  const db = getDb();
  const { start, end } = getJakartaTodayRange();
  const outletId = await resolveTableOutletId(options.outletId);
  const onlyTable = options.tableNumber ? normalizeTableNumber(options.tableNumber) : null;
  const config = await getOutletTables(outletId);
  const configByNumber = new Map(config.tables.map((table) => [table.tableNumber, table]));

  const sessionRows = await db
    .select()
    .from(tableSessions)
    .where(
      and(
        outletId ? eq(tableSessions.outletId, outletId) : undefined,
        onlyTable ? eq(tableSessions.tableNumber, onlyTable) : undefined,
      ),
    )
    .orderBy(desc(tableSessions.updatedAt));

  const sessionOrderIds = [
    ...new Set(
      sessionRows
        .map((row) => row.currentOrderId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const liveTableOrderSources = [...customerOrderSources, "pos"];
  // Hanya order dine-in ("Meja xx") hari ini — tanpa limit, supaya hari ramai
  // (ratusan takeaway) tidak memotong bill meja yang masih terbuka.
  const todayTableOrders = await db
    .select()
    .from(orders)
    .where(
      and(
        inArray(orders.orderSource, liveTableOrderSources),
        gte(orders.createdAt, start),
        lt(orders.createdAt, end),
        onlyTable ? orderTableLabelMatch(onlyTable) : ilike(orders.tableLabel, "meja %"),
        orderOutletFilter(outletId),
      ),
    )
    .orderBy(desc(orders.createdAt));
  const knownIds = new Set(todayTableOrders.map((order) => order.id));
  const missingSessionIds = sessionOrderIds.filter((id) => !knownIds.has(id));
  const sessionOnlyOrders = missingSessionIds.length
    ? await db.select().from(orders).where(inArray(orders.id, missingSessionIds))
    : [];
  const latestOrders = [...todayTableOrders, ...sessionOnlyOrders];

  const orderIds = latestOrders.map((order) => order.id);
  const ticketRows = orderIds.length
    ? await db.select().from(kitchenTickets).where(inArray(kitchenTickets.orderId, orderIds))
    : [];
  const ticketsByOrder = new Map<string, Array<typeof kitchenTickets.$inferSelect>>();
  for (const ticket of ticketRows) {
    if (!ticket.orderId) continue;
    ticketsByOrder.set(ticket.orderId, [...(ticketsByOrder.get(ticket.orderId) ?? []), ticket]);
  }

  const sessionByTable = new Map(sessionRows.map((row) => [row.tableNumber, row]));
  const orderById = new Map(latestOrders.map((order) => [order.id, order]));
  const now = new Date();
  const liveSettings = await getAppSettings(outletId);
  const idleWarnHours = liveSettings.tableIdleWarnHours;
  const accessMaxHours = liveSettings.tableAccessMaxHours || DEFAULT_TABLE_ACCESS_MAX_HOURS;

  // Semua order meja hari ini per meja (untuk multi-bill dalam satu sesi).
  const ordersByTable = new Map<string, typeof todayTableOrders>();
  for (const order of todayTableOrders) {
    const tableNumber = tableNumberFromOrderLabel(order.tableLabel);
    if (!tableNumber) continue;
    const list = ordersByTable.get(tableNumber) ?? [];
    list.push(order);
    ordersByTable.set(tableNumber, list);
  }

  // Meja yang ditampilkan: meja aktif outlet + meja nonaktif yang masih punya
  // sesi/order (agar bill tidak "hilang" setelah meja dinonaktifkan).
  const tableNumbers = onlyTable
    ? [onlyTable]
    : config.tables
        .filter(
          (table) =>
            table.active ||
            ordersByTable.has(table.tableNumber) ||
            (sessionByTable.get(table.tableNumber)?.status ?? "empty") !== "empty",
        )
        .map((table) => table.tableNumber);

  return tableNumbers.map((tableNumber) => {
    const session = sessionByTable.get(tableNumber);
    const sessionOrderRaw = session?.currentOrderId
      ? orderById.get(session.currentOrderId)
      : undefined;
    // voidOrder / tolak order QR tidak me-reset table_sessions; jangan jadikan
    // order voided/ditolak/batal sebagai order aktif meja (meja tak nyangkut).
    const currentDead = isDeadTableOrderStatus(sessionOrderRaw?.status);
    // Order sesi dari hari sebelumnya: lunas → meja dianggap selesai; belum
    // lunas → tetap tampil dengan tanda "Cek kasir" (tidak dibatalkan otomatis).
    const fromPreviousDay = Boolean(sessionOrderRaw && sessionOrderRaw.createdAt < start);
    const previousDayPaid = fromPreviousDay && sessionOrderRaw?.status === "paid";
    const sessionOrder = currentDead || previousDayPaid ? undefined : sessionOrderRaw;
    const staleOrder = fromPreviousDay && sessionOrder ? sessionOrder : undefined;

    // Bill window sesi: hanya order yang dibuat setelah cleanedAt terakhir
    // (atau seluruh hari ini kalau belum pernah di-clean). Order QR baru yang
    // masuk setelah meja dibersihkan tetap tampil (belum punya sesi sendiri).
    const windowStart = session?.cleanedAt && session.cleanedAt > start ? session.cleanedAt : start;
    const allOrdersToday = ordersByTable.get(tableNumber) ?? [];
    const sessionBills = [
      ...(staleOrder ? [staleOrder] : []),
      ...allOrdersToday.filter((o) => o.createdAt >= windowStart && !isDeadTableOrderStatus(o.status)),
    ];
    const paidBillCount = sessionBills.filter((o) => o.status === "paid").length;
    const openBillCount = sessionBills.filter((o) => OPEN_TABLE_BILL_STATUSES.has(o.status)).length;
    const isMixed = paidBillCount > 0 && openBillCount > 0;

    // Order aktif: yang belum lunas (paling baru) → order sesi → bill terbaru.
    const newestOpen = sessionBills.find((o) => OPEN_TABLE_BILL_STATUSES.has(o.status));
    const idle =
      (currentDead || previousDayPaid) && sessionBills.length === 0 && !session?.needsCleaning;
    const order = idle ? undefined : newestOpen ?? sessionOrder ?? sessionBills[0];
    const ticketStatus = kitchenStatusForTickets(order ? ticketsByOrder.get(order.id) ?? [] : []);
    const needsCleaning =
      Boolean(session?.needsCleaning) || session?.status === "needs_cleaning";

    let status: string;
    if (idle) {
      status = needsCleaning ? "needs_cleaning" : "empty";
    } else if (session?.status === "cleaning" && openBillCount === 0) {
      // Siklus meja: DIRTY → CLEANING → AVAILABLE (lihat /lifecycle). Bill baru
      // yang belum lunas di meja ini tidak boleh tertutup status "dibersihkan".
      status = "cleaning";
    } else if (isMixed) {
      status = "mixed";
    } else if (!order && session?.status && session.status !== "empty") {
      // Sesi tanpa order hidup (mis. reserved / needs_cleaning). Status order lama
      // (paid/accepted kemarin) tidak dipertahankan tanpa order.
      status = ["reserved", "needs_cleaning", "cleaning"].includes(session.status)
        ? session.status
        : needsCleaning
          ? "needs_cleaning"
          : "empty";
    } else {
      status = tableStatusFromOrder(order, ticketStatus, needsCleaning && openBillCount === 0);
    }

    // Sesi akses meja V3 F2: dibuka kasir & belum kedaluwarsa. Meja kosong yang sudah dibuka = "seated" (pelanggan: Terisi).
    const accessOpen = Boolean(
      session?.accessSessionId && !accessSessionExpired(session.accessOpenedAt, now, accessMaxHours),
    );
    if (status === "empty" && accessOpen) status = "seated";

    // Kunci menu digital: meja kosong yang sedang dipilih pelanggan (belum checkout).
    const heldUntil =
      status === "empty" && session?.heldUntil && session.heldUntil > now ? session.heldUntil : null;
    if (heldUntil) status = "held";

    const lastStatusAt = session?.lastStatusAt ?? order?.updatedAt ?? order?.createdAt ?? null;
    const tableConfig = configByNumber.get(tableNumber);
    // Aktivitas terakhir meja (order/pembayaran/status) → peringatan "meja lupa ditutup".
    const lastActivityMs = Math.max(
      lastStatusAt?.getTime() ?? 0,
      ...sessionBills.map((bill) => bill.updatedAt.getTime()),
    );
    const idleMinutes =
      status === "empty" || status === "held" || !lastActivityMs
        ? 0
        : Math.max(0, Math.floor((now.getTime() - lastActivityMs) / 60_000));

    const bills = sessionBills.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      status: o.status,
      total: o.total,
      createdAt: o.createdAt.toISOString(),
    }));

    return {
      tableNumber,
      tableLabel: tableLabelForNumber(tableNumber),
      area: tableConfig?.area ?? "",
      capacity: tableConfig?.capacity ?? 4,
      floor: tableConfig?.floor ?? defaultTableFloor(tableNumber),
      active: tableConfig?.active ?? true,
      status,
      currentOrderId: order?.id ?? null,
      orderNo: order?.orderNo ?? null,
      customerName: order?.customerName ?? null,
      customerPhone: order?.customerPhone ?? null,
      total: order?.total ?? 0,
      timerMinutes:
        status === "empty" ? 0 : minutesBetween(order?.createdAt ?? lastStatusAt, now) ?? 0,
      kitchenStatus: ticketStatus,
      needsCleaning,
      // Order belum lunas dari hari sebelumnya → kasir perlu cek (bayar/void).
      staleFromPreviousDay: Boolean(staleOrder),
      lastStatusAt: lastStatusAt?.toISOString() ?? null,
      bills,
      paidBillCount,
      openBillCount,
      // Total semua bill sesi (lunas + belum) untuk kartu kasir.
      billTotal: sessionBills.reduce((sum, bill) => sum + bill.total, 0),
      heldUntil: heldUntil?.toISOString() ?? null,
      // Kode gabung teman semeja — hanya untuk staf (peta publik tidak menyalin kolom ini).
      joinCode: status === "empty" || status === "held" ? null : session?.joinCode ?? null,
      // Sesi akses meja (staf saja; peta publik tidak menyalin kolom ini).
      access: accessOpen && session
        ? {
            code: session.accessCode,
            floor: session.accessFloor,
            openedAt: session.accessOpenedAt?.toISOString() ?? null,
            openedBy: session.accessOpenedBy,
            expiresAt: session.accessOpenedAt
              ? accessSessionExpiresAt(session.accessOpenedAt, accessMaxHours).toISOString()
              : null,
          }
        : null,
      idleMinutes,
      idleWarning: idleWarnHours > 0 && idleMinutes >= idleWarnHours * 60,
    };
  });
}

export type TableLiveRowData = Awaited<ReturnType<typeof getTableLiveData>>[number];

/** Satu meja (untuk validasi aksi) — query hanya untuk meja itu, bukan seluruh peta. */
export async function getTableLiveRow(tableNumber: string, outletId?: string | null) {
  const [row] = await getTableLiveData({ outletId, tableNumber });
  return row ?? null;
}

// Semua order di meja ini hari ini (lintas sesi/clean). Dipakai untuk
// drawer "Riwayat Hari Ini" & handover shift.
export async function getTableHistoryToday(tableNumber: string, outletId?: string | null) {
  const db = getDb();
  const { start, end } = getJakartaTodayRange();
  const label = tableLabelForNumber(tableNumber);
  const resolvedOutletId = await resolveTableOutletId(outletId);
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        orderTableLabelMatch(tableNumber),
        gte(orders.createdAt, start),
        lt(orders.createdAt, end),
        orderOutletFilter(resolvedOutletId),
      ),
    )
    .orderBy(desc(orders.createdAt));

  return {
    tableNumber,
    tableLabel: label,
    bills: rows.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      status: o.status,
      total: o.total,
      customerName: o.customerName,
      createdAt: o.createdAt.toISOString(),
    })),
  };
}

// Rincian item pesanan untuk satu meja pada sesi berjalan (bill yang sama
// dengan peta meja). Dipakai kasir/waiter untuk cek "apa yang dipesan" per meja
// — termasuk catatan per item. Lazy-load saat detail meja dibuka.
export async function getTableOrderItems(tableNumber: string, outletId?: string | null) {
  const db = getDb();
  const normalizedTable = normalizeTableNumber(tableNumber);
  const label = tableLabelForNumber(normalizedTable);
  const row = await getTableLiveRow(normalizedTable, outletId);
  const billIds = row?.bills.map((bill) => bill.id) ?? [];
  const sessionOrders = billIds.length
    ? (await db.select().from(orders).where(inArray(orders.id, billIds))).sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      )
    : [];

  const orderIds = sessionOrders.map((o) => o.id);
  const itemRows = orderIds.length
    ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
    : [];

  const itemsByOrder = new Map<string, typeof itemRows>();
  for (const item of itemRows) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }

  // Station per item: routing master produk yang sama dengan pembuatan tiket
  // produksi (productionStationFor).
  const menuItemIds = [
    ...new Set(itemRows.map((it) => it.menuItemId).filter((id): id is string => Boolean(id))),
  ];
  const categoryRows = menuItemIds.length
    ? await db
        .select({ id: menuItems.id, category: menuItems.category, station: menuItems.station })
        .from(menuItems)
        .where(inArray(menuItems.id, menuItemIds))
    : [];
  const menuById = new Map(categoryRows.map((row) => [row.id, row]));
  const stationForItem = (menuItemId: string | null): "Dapur" | "Bar" => {
    const menu = menuItemId ? menuById.get(menuItemId) : undefined;
    return productionStationFor({ station: menu?.station, category: menu?.category ?? "Makanan" }) ===
      "Bar"
      ? "Bar"
      : "Dapur";
  };

  // Tiket dapur per order per station. Status per item TIDAK ada di data —
  // granularitas terhalus = per-station-per-order (tiket Food/Bar).
  const ticketRows = orderIds.length
    ? await db.select().from(kitchenTickets).where(inArray(kitchenTickets.orderId, orderIds))
    : [];
  const ticketsByOrder = new Map<string, typeof ticketRows>();
  for (const ticket of ticketRows) {
    if (!ticket.orderId) continue;
    ticketsByOrder.set(ticket.orderId, [...(ticketsByOrder.get(ticket.orderId) ?? []), ticket]);
  }
  // Tiket menyimpan "Food", POS memakai "Dapur".
  const normalizeStation = (station: string): "Dapur" | "Bar" =>
    station === "Bar" ? "Bar" : "Dapur";

  return {
    tableNumber,
    tableLabel: label,
    bills: sessionOrders.map((o) => {
      // Bill pisahan tanpa tiket sendiri menampilkan status dapur order induknya.
      const ownTickets = ticketsByOrder.get(o.id) ?? [];
      const orderTickets =
        ownTickets.length || !o.parentOrderId ? ownTickets : ticketsByOrder.get(o.parentOrderId) ?? [];
      const billItems = itemsByOrder.get(o.id) ?? [];
      const isCustomerBill = customerOrderSources.includes(o.orderSource);
      const stations = (["Dapur", "Bar"] as const)
        .map((station) => {
          const subset = orderTickets.filter((t) => normalizeStation(t.station) === station);
          if (!subset.length) return null;
          return {
            station,
            status: kitchenStatusForTickets(subset),
            ticketNo: subset[0].ticketNo,
            ticketNos: subset.map((t) => t.ticketNo),
            targetMinutes: Math.max(...subset.map((t) => t.targetMinutes)),
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);
      return {
        id: o.id,
        orderNo: o.orderNo,
        status: o.status,
        total: o.total,
        createdAt: o.createdAt.toISOString(),
        customerName: o.customerName,
        customerPhone: o.customerPhone ?? null,
        customerNote: o.customerNote,
        invoiceUrl: invoiceWebUrl(o.invoiceTrackingToken),
        parentOrderId: o.parentOrderId,
        // Pisah bill: bill meja yang belum lunas & masih punya ≥2 porsi.
        canSplit:
          isCustomerBill &&
          SPLITTABLE_BILL_STATUSES.includes(o.status) &&
          billItems.reduce((sum, it) => sum + it.qty, 0) >= 2,
        // Final Bayar dari detail meja (kasir/manajer/owner).
        canPay: isCustomerBill && ["pending_cashier", "accepted", "awaiting_payment"].includes(o.status),
        stations,
        items: billItems.map((it) => ({
          id: it.id,
          itemName: it.itemName,
          variantLabel: it.variantLabel,
          qty: it.qty,
          unitPrice: it.unitPrice,
          lineTotal: it.lineTotal,
          note: it.note ?? null,
          station: stationForItem(it.menuItemId),
        })),
      };
    }),
  };
}

/**
 * Pesanan produksi di sesi meja ini yang belum diantar (antre/diproses/READY).
 * Meja tidak boleh ditandai "tamu pergi"/bersih selama masih ada — mencegah
 * produk tertinggal & tiket basi menumpuk di papan Production.
 */
export async function getUndeliveredProductionForTable(tableNumber: string, outletId?: string | null) {
  const { bills } = await getTableOrderItems(tableNumber, outletId);
  return bills.flatMap((bill) =>
    bill.stations
      .filter((row) => row.status === "queue" || row.status === "cooking" || row.status === "ready")
      .map((row) => ({
        orderNo: bill.orderNo,
        customerName: bill.customerName,
        station: row.station,
        status: row.status,
      })),
  );
}

export function undeliveredProductionMessage(
  rows: Awaited<ReturnType<typeof getUndeliveredProductionForTable>>,
) {
  const label = (status: string | null) =>
    status === "ready" ? "READY belum diantar" : status === "cooking" ? "sedang dibuat" : "antre";
  const list = rows
    .map((row) => `${row.customerName ?? row.orderNo} (${row.station} ${label(row.status)})`)
    .join(", ");
  return `Masih ada pesanan belum diantar: ${list}. Antar atau batalkan dulu.`;
}

export async function getPublicTableLiveData(outletId?: string | null, holdToken?: string | null) {
  const rows = await getTableLiveData({ outletId });
  const db = getDb();
  // "Meja kamu" (outline + centang) — dicocokkan lewat hash token tanpa membocorkan token lain.
  const mineHash = holdToken ? hashTableHoldToken(holdToken) : null;
  const resolvedOutlet = await resolveTableOutletId(outletId);
  const mineRows = mineHash
    ? await db
        .select({ tableNumber: tableSessions.tableNumber })
        .from(tableSessions)
        .where(
          and(
            eq(tableSessions.heldTokenHash, mineHash),
            resolvedOutlet ? eq(tableSessions.outletId, resolvedOutlet) : undefined,
          ),
        )
    : [];
  const mine = new Set(mineRows.map((row) => row.tableNumber));
  // Meja terisi: perlu kode gabung? (setting outlet; picker pelanggan memilih sheet konfirmasi vs input kode)
  const joinCodeRequired = (await getAppSettings(resolvedOutlet ?? null)).tableJoinCodeRequired;

  return rows.flatMap((row) => {
    const customerStatus = customerTableStatusFor(row);
    if (!customerStatus) return [];
    const needsCleaning = customerStatus === "cleaning";
    const available = customerStatus === "available";
    // Status lama (dipakai halaman Cek Meja di website) tetap ada.
    const status = needsCleaning ? "needs_cleaning" : available ? "empty" : customerStatus === "occupied" ? "occupied" : "unavailable";

    return [
      {
        tableNumber: row.tableNumber,
        tableLabel: row.tableLabel,
        area: row.area,
        capacity: row.capacity,
        floor: row.floor,
        customerStatus,
        mine: mine.has(row.tableNumber) && customerStatus === "held",
        heldUntil: row.heldUntil,
        status,
        available,
        needsCleaning,
        lastStatusAt: row.lastStatusAt,
        joinCodeRequired: customerStatus === "occupied" ? joinCodeRequired : undefined,
      },
    ];
  });
}

export async function updateTableStatus(
  table: string,
  input: {
    status: string;
    currentOrderId?: string | null;
    needsCleaning?: boolean;
    // Kalau true: jangan reset cleanedAt walau status=="empty". Dipakai oleh
    // skenario "Tamu Baru" (teman gabung setelah lunas) supaya bill window
    // sesi tetap mencakup bill yang sudah lunas — sehingga aggregate bisa
    // mendeteksi MIXED saat order baru masuk.
    preserveCleanedAt?: boolean;
  },
  garage: GarageSession,
) {
  const db = getDb();
  const tableNumber = normalizeTableNumber(table);
  const now = new Date();
  const status = input.status.trim();
  const resetsWindow = status === "empty" && !input.preserveCleanedAt;
  const insertValues = {
    outletId: garage.profile.outlet.id,
    tableNumber,
    tableLabel: tableLabelForNumber(tableNumber),
    status,
    currentOrderId: status === "empty" ? null : input.currentOrderId ?? null,
    needsCleaning: status === "needs_cleaning" ? true : Boolean(input.needsCleaning),
    cleanedAt: resetsWindow ? now : null,
    lastStatusAt: now,
    updatedAt: now,
  };
  // cleanedAt hanya ditulis saat meja benar-benar dikosongkan. Status lain
  // (reserved, cleaning, needs_cleaning, …) mempertahankan nilai lama supaya
  // bill tamu sebelumnya tidak muncul lagi di meja yang sudah dibersihkan.
  const updateSet: Record<string, unknown> = { ...insertValues };
  if (!resetsWindow) {
    delete updateSet.cleanedAt;
  } else {
    // Sesi tamu selesai: kode gabung lama tidak berlaku, kunci pilih meja dilepas.
    updateSet.joinCode = null;
    updateSet.heldUntil = null;
    updateSet.heldTokenHash = null;
    // Menu digital V3 F2: sesi akses meja ditutup → token HP tamu tidak berlaku lagi.
    updateSet.accessSessionId = null;
    updateSet.accessCode = null;
    updateSet.accessOpenedAt = null;
    updateSet.accessOpenedBy = null;
    updateSet.accessFloor = null;
  }

  const [row] = await db
    .insert(tableSessions)
    .values(insertValues)
    .onConflictDoUpdate({
      target: [tableSessions.outletId, tableSessions.tableNumber],
      set: updateSet,
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: `Update table ${tableNumber} status`,
    object: row.tableLabel,
    device: garage.profile.deviceLabel,
    status,
    metadata: {
      currentOrderId: row.currentOrderId,
      needsCleaning: row.needsCleaning,
    },
  });

  publishProductionChange();
  return {
    tableNumber: row.tableNumber,
    tableLabel: row.tableLabel,
    status: row.status,
    currentOrderId: row.currentOrderId,
    needsCleaning: row.needsCleaning,
    lastStatusAt: row.lastStatusAt.toISOString(),
  };
}

// =============================================================================
// Kunci meja menu digital (owner, Okt 2026). Pelanggan memilih meja → meja
// "Sedang dipilih" (kuning) selama tableHoldMinutes; dua orang tidak bisa
// memilih meja yang sama. Meja terisi hanya bisa digabung dengan kode 4 digit
// dari pesanan pertama. Semua cek di dalam transaksi + FOR UPDATE (pakai `tx`).
// =============================================================================

export class TableClaimError extends Error {
  constructor(
    public code:
      | "TABLE_HELD"
      | "TABLE_OCCUPIED"
      | "TABLE_RESERVED"
      | "TABLE_CLEANING"
      | "TABLE_JOIN_CODE_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "TableClaimError";
  }
}

export function hashTableHoldToken(token: string) {
  return createHash("sha256").update(`table-hold:${token}`).digest("hex");
}

function newJoinCode() {
  return String(randomInt(1000, 10000));
}

type DbTx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Kunci baris sesi meja + hitung apakah meja sedang ditempati (ada bill hidup di sesi). */
async function lockTableSession(tx: DbTx, outletId: string, tableNumber: string) {
  const now = new Date();
  await tx
    .insert(tableSessions)
    .values({
      outletId,
      tableNumber,
      tableLabel: tableLabelForNumber(tableNumber),
      status: "empty",
      lastStatusAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: [tableSessions.outletId, tableSessions.tableNumber] });
  const [session] = await tx
    .select()
    .from(tableSessions)
    .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.tableNumber, tableNumber)))
    .for("update");
  const { start } = getJakartaTodayRange();
  const windowStart = session?.cleanedAt && session.cleanedAt > start ? session.cleanedAt : start;
  const liveBills = await tx
    .selectDistinct({ customerPhone: orders.customerPhone })
    .from(orders)
    .where(
      and(
        orderTableLabelMatch(tableNumber),
        gte(orders.createdAt, windowStart),
        inArray(orders.status, [...OPEN_TABLE_BILL_STATUSES, "paid"]),
        orderOutletFilter(outletId),
      ),
    );
  // Nomor WhatsApp bill hidup di meja ini: pemesan yang sama boleh pesan lagi tanpa kode gabung.
  const liveBillPhones = liveBills
    .map((row) => (row.customerPhone ? normalizePhone(row.customerPhone) : ""))
    .filter((phone) => phone.length >= 8);
  return { session, occupied: liveBills.length > 0, liveBillPhones, now };
}

/** Aturan pilih meja pelanggan. Lempar TableClaimError bila tidak boleh. */
function assertTableClaimable(
  state: Awaited<ReturnType<typeof lockTableSession>>,
  tableNumber: string,
  claim: { holdToken?: string | null; joinCode?: string | null; customerPhone?: string | null },
  options: { joinCodeRequired?: boolean } = {},
): "new" | "join" {
  const { session, occupied, liveBillPhones, now } = state;
  const label = tableLabelForNumber(tableNumber);
  if (session?.needsCleaning || ["needs_cleaning", "cleaning"].includes(session?.status ?? "")) {
    throw new TableClaimError("TABLE_CLEANING", `${label} sedang dibersihkan. Pilih meja lain.`);
  }
  if (occupied) {
    const code = claim.joinCode?.trim();
    // Setting tableJoinCodeRequired mati (owner, Nov 2026): siapa saja yang scan QR meja boleh menambah pesanan
    // ke tagihan meja ini tanpa kode; kasir tetap menerima tiap pesanan. Kode yang dikirim tetap harus benar.
    if (!code && options.joinCodeRequired === false) return "join";
    // Pesan lagi (owner, Nov 2026): nomor WhatsApp yang sama dengan bill hidup di meja ini tidak perlu kode.
    const phone = claim.customerPhone ? normalizePhone(claim.customerPhone) : "";
    if (!code && phone.length >= 8 && liveBillPhones.includes(phone)) return "join";
    if (!code) {
      throw new TableClaimError(
        "TABLE_OCCUPIED",
        `${label} sedang terisi. Masukkan kode gabung dari teman semeja, pakai nomor WhatsApp pesanan sebelumnya, atau pilih meja lain.`,
      );
    }
    if (!session?.joinCode || session.joinCode !== code) {
      throw new TableClaimError("TABLE_JOIN_CODE_INVALID", `Kode gabung ${label} salah. Cek struk teman semeja.`);
    }
    return "join";
  }
  if (session?.status === "reserved") {
    throw new TableClaimError("TABLE_RESERVED", `${label} sudah dipesan (reserved). Pilih meja lain.`);
  }
  const heldByOther =
    session?.heldUntil &&
    session.heldUntil > now &&
    (!claim.holdToken || session.heldTokenHash !== hashTableHoldToken(claim.holdToken));
  if (heldByOther) {
    throw new TableClaimError("TABLE_HELD", `${label} sedang dipilih pelanggan lain. Pilih meja lain.`);
  }
  return "new";
}

/** Pelanggan memilih meja (atau memperpanjang kunci / gabung dengan kode). */
export async function holdCustomerTable(input: {
  tableNumber: string;
  outletId?: string;
  holdToken?: string | null;
  joinCode?: string | null;
  customerPhone?: string | null;
}) {
  const tableNumber = parseTableNumber(input.tableNumber);
  if (!tableNumber) throw new Error(TABLE_NUMBER_RANGE_MESSAGE);
  const { outlet, open } = await resolveQrOutletShift(input.outletId);
  if (!outlet) throw new Error("Outlet tidak ditemukan.");
  if (!open) throw new Error("Outlet belum open shift. Silakan hubungi kasir.");
  await assertTableActive(tableNumber, outlet.id);
  const settings = await getAppSettings(outlet.id);
  const holdMinutes = Math.min(15, Math.max(2, settings.tableHoldMinutes || 5));
  const token = input.holdToken && /^[a-f0-9]{32,64}$/.test(input.holdToken) ? input.holdToken : randomBytes(24).toString("hex");

  const result = await getDb().transaction(async (tx) => {
    const state = await lockTableSession(tx, outlet.id, tableNumber);
    const mode = assertTableClaimable(state, tableNumber, { holdToken: token, joinCode: input.joinCode, customerPhone: input.customerPhone }, { joinCodeRequired: settings.tableJoinCodeRequired });
    if (mode === "join") return { mode, expiresAt: null as Date | null };
    const tokenHash = hashTableHoldToken(token);
    // Satu pelanggan = satu meja terkunci: lepas kunci lama dari token yang sama.
    await tx
      .update(tableSessions)
      .set({ heldUntil: null, heldTokenHash: null, updatedAt: state.now })
      .where(
        and(
          eq(tableSessions.outletId, outlet.id),
          eq(tableSessions.heldTokenHash, tokenHash),
          ne(tableSessions.tableNumber, tableNumber),
        ),
      );
    const expiresAt = new Date(state.now.getTime() + holdMinutes * 60_000);
    await tx
      .update(tableSessions)
      .set({ heldUntil: expiresAt, heldTokenHash: tokenHash, updatedAt: state.now })
      .where(and(eq(tableSessions.outletId, outlet.id), eq(tableSessions.tableNumber, tableNumber)));
    return { mode, expiresAt };
  });
  publishProductionChange();
  return {
    tableNumber,
    tableLabel: tableLabelForNumber(tableNumber),
    mode: result.mode,
    holdToken: result.mode === "new" ? token : null,
    expiresAt: result.expiresAt?.toISOString() ?? null,
    holdMinutes,
  };
}

/** Pelanggan ganti meja / batal: lepas kunci miliknya sendiri. */
export async function releaseCustomerTable(input: { holdToken: string; outletId?: string }) {
  const { outlet } = await resolveQrOutletShift(input.outletId);
  if (!outlet) return { released: 0 };
  const rows = await getDb()
    .update(tableSessions)
    .set({ heldUntil: null, heldTokenHash: null, updatedAt: new Date() })
    .where(
      and(eq(tableSessions.outletId, outlet.id), eq(tableSessions.heldTokenHash, hashTableHoldToken(input.holdToken))),
    )
    .returning({ id: tableSessions.id });
  if (rows.length) publishProductionChange();
  return { released: rows.length };
}

/** Staf melepas kunci "Sedang dipilih" (mis. pelanggan pergi tanpa pesan). */
export async function releaseTableHoldByStaff(table: string, garage: GarageSession) {
  const tableNumber = normalizeTableNumber(table);
  const [row] = await getDb()
    .update(tableSessions)
    .set({ heldUntil: null, heldTokenHash: null, updatedAt: new Date() })
    .where(
      and(eq(tableSessions.outletId, garage.profile.outlet.id), eq(tableSessions.tableNumber, tableNumber)),
    )
    .returning({ tableLabel: tableSessions.tableLabel });
  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: `Lepas kunci ${tableLabelForNumber(tableNumber)}`,
    object: row?.tableLabel ?? tableLabelForNumber(tableNumber),
    device: garage.profile.deviceLabel,
    status: "released",
  });
  publishProductionChange();
  return { tableNumber };
}

// ─── Sesi akses meja — menu digital V3 F2 (Owner 1 Des 2026) ─────────────────────────────────────────────────────────
// Kasir membuka meja (pilih lantai → meja) → kode 6 digit. Tamu: nomor meja + kode → token (cookie) terikat ke
// `accessSessionId`. Satu baris `table_sessions` per meja (dikunci FOR UPDATE) = satu sesi aktif per meja.

export class TableAccessError extends Error {
  constructor(
    public code:
      | "TABLE_IN_USE"
      | "TABLE_NOT_OPENED"
      | "TABLE_ACCESS_INVALID"
      | "TABLE_ACCESS_REQUIRED"
      | "TABLE_FLOOR_MISMATCH"
      | "TABLE_NOT_READY",
    message: string,
    public status = 409,
  ) {
    super(message);
    this.name = "TableAccessError";
  }
}

function staffActor(garage: GarageSession) {
  return `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
}

/** Kasir membuka sesi meja. Meja yang masih punya sesi aktif ditolak ("MEJA SEDANG DIGUNAKAN"). */
export async function openTableAccessSession(table: string, input: { floor: number }, garage: GarageSession) {
  const tableNumber = parseTableNumber(table);
  if (!tableNumber) throw new Error(TABLE_NUMBER_RANGE_MESSAGE);
  const outletId = garage.profile.outlet.id;
  await assertTableActive(tableNumber, outletId);
  const { tables } = await getOutletTables(outletId);
  const tableFloor = tables.find((row) => row.tableNumber === tableNumber)?.floor ?? defaultTableFloor(tableNumber);
  if (tableFloor !== input.floor) {
    throw new TableAccessError(
      "TABLE_FLOOR_MISMATCH",
      `${tableLabelForNumber(tableNumber)} ada di ${tableFloor === 1 ? "Lantai Bawah" : tableFloor === 2 ? "Lantai Atas" : `Lantai ${tableFloor}`}.`,
      400,
    );
  }
  const settings = await getAppSettings(outletId);
  const maxHours = settings.tableAccessMaxHours || DEFAULT_TABLE_ACCESS_MAX_HOURS;
  const actor = staffActor(garage);
  const result = await getDb().transaction(async (tx) => {
    const state = await lockTableSession(tx, outletId, tableNumber);
    const session = state.session;
    if (session?.needsCleaning || session?.status === "cleaning" || session?.status === "needs_cleaning") {
      throw new TableAccessError("TABLE_NOT_READY", "Meja masih perlu dibersihkan. Selesaikan dulu sebelum dibuka.");
    }
    if (session?.status === "reserved") {
      throw new TableAccessError("TABLE_NOT_READY", "Meja sedang direservasi. Batalkan reservasi dulu.");
    }
    // Meja yang masih punya tagihan hidup (pesanan kasir/waiter/alur lama) tidak boleh dibuka: kode baru akan
    // memberi akses ke tagihan tamu lain (Codex #288). Dicek di bawah kunci baris, bukan dari daftar meja di layar.
    if (state.occupied) {
      throw new TableAccessError(
        "TABLE_IN_USE",
        "MEJA SEDANG DIGUNAKAN. Masih ada tagihan berjalan di meja ini — selesaikan atau kosongkan meja dulu.",
      );
    }
    if (session?.accessSessionId && !accessSessionExpired(session.accessOpenedAt, state.now, maxHours)) {
      throw new TableAccessError(
        "TABLE_IN_USE",
        "MEJA SEDANG DIGUNAKAN. Pakai kode yang sudah ada, Reset kode, atau kosongkan meja dulu.",
      );
    }
    const accessSessionId = randomUUID();
    const accessCode = newAccessCode();
    await tx
      .update(tableSessions)
      .set({
        accessSessionId,
        accessCode,
        accessOpenedAt: state.now,
        accessOpenedBy: actor,
        accessFloor: input.floor,
        // Kasir yang membuka meja mengalahkan kunci "sedang dipilih" lama dari alur pilih meja.
        heldUntil: null,
        heldTokenHash: null,
        lastStatusAt: state.now,
        updatedAt: state.now,
      })
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.tableNumber, tableNumber)));
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: `Buka sesi ${tableLabelForNumber(tableNumber)}`,
      object: tableLabelForNumber(tableNumber),
      device: garage.profile.deviceLabel,
      status: "opened",
      // Kode akses tidak dicatat di audit (rahasia tamu).
      metadata: { tableNumber, floor: input.floor, accessSessionId },
    });
    return { accessCode, openedAt: state.now };
  });
  publishProductionChange();
  return {
    tableNumber,
    tableLabel: tableLabelForNumber(tableNumber),
    floor: input.floor,
    code: result.accessCode,
    openedAt: result.openedAt.toISOString(),
    expiresAt: accessSessionExpiresAt(result.openedAt, maxHours).toISOString(),
  };
}

/** Kasir mengganti kode (mis. kode bocor). Sesi baru → semua HP lama harus masuk ulang. Alasan wajib (audit). */
export async function resetTableAccessCode(table: string, input: { reason: string }, garage: GarageSession) {
  const tableNumber = parseTableNumber(table);
  if (!tableNumber) throw new Error(TABLE_NUMBER_RANGE_MESSAGE);
  const reason = input.reason.trim();
  if (reason.length < 3) throw new TableAccessError("TABLE_ACCESS_INVALID", "Tulis alasan reset kode.", 400);
  const outletId = garage.profile.outlet.id;
  const settings = await getAppSettings(outletId);
  const maxHours = settings.tableAccessMaxHours || DEFAULT_TABLE_ACCESS_MAX_HOURS;
  const actor = staffActor(garage);
  const result = await getDb().transaction(async (tx) => {
    const state = await lockTableSession(tx, outletId, tableNumber);
    if (!state.session?.accessSessionId) {
      throw new TableAccessError("TABLE_NOT_OPENED", "Meja ini belum dibuka. Pakai Buka sesi meja.", 404);
    }
    const accessSessionId = randomUUID();
    const accessCode = newAccessCode();
    // Reset juga memperpanjang umur sesi dari sekarang (kode baru = sesi baru).
    await tx
      .update(tableSessions)
      .set({ accessSessionId, accessCode, accessOpenedAt: state.now, accessOpenedBy: actor, updatedAt: state.now })
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.tableNumber, tableNumber)));
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: `Reset kode ${tableLabelForNumber(tableNumber)}`,
      object: tableLabelForNumber(tableNumber),
      device: garage.profile.deviceLabel,
      status: "reset",
      metadata: { tableNumber, reason, previousAccessSessionId: state.session.accessSessionId, accessSessionId },
    });
    return { accessCode, openedAt: state.now, floor: state.session.accessFloor };
  });
  publishProductionChange();
  return {
    tableNumber,
    tableLabel: tableLabelForNumber(tableNumber),
    floor: result.floor,
    code: result.accessCode,
    openedAt: result.openedAt.toISOString(),
    expiresAt: accessSessionExpiresAt(result.openedAt, maxHours).toISOString(),
  };
}

/** Tamu memasukkan nomor meja + kode dari kasir → token sesi (untuk cookie httpOnly). */
export async function joinTableAccess(input: { tableNumber: string; code: string; outletId?: string }) {
  const tableNumber = parseTableNumber(input.tableNumber);
  if (!tableNumber) throw new TableAccessError("TABLE_ACCESS_INVALID", TABLE_NUMBER_RANGE_MESSAGE, 400);
  const code = normalizeAccessCode(input.code);
  if (!code) throw new TableAccessError("TABLE_ACCESS_INVALID", "Kode meja 6 angka dari kasir.", 400);
  const { outlet, open } = await resolveQrOutletShift(input.outletId);
  if (!outlet) throw new Error("Outlet tidak ditemukan.");
  if (!open) throw new Error("Outlet belum open shift. Silakan hubungi kasir.");
  const settings = await getAppSettings(outlet.id);
  const maxHours = settings.tableAccessMaxHours || DEFAULT_TABLE_ACCESS_MAX_HOURS;
  const [session] = await getDb()
    .select()
    .from(tableSessions)
    .where(and(eq(tableSessions.outletId, outlet.id), eq(tableSessions.tableNumber, tableNumber)))
    .limit(1);
  const now = new Date();
  if (!session?.accessSessionId || !session.accessOpenedAt || accessSessionExpired(session.accessOpenedAt, now, maxHours)) {
    throw new TableAccessError(
      "TABLE_NOT_OPENED",
      `${tableLabelForNumber(tableNumber)} belum dibuka kasir. Minta kode meja ke kasir.`,
      404,
    );
  }
  if (!accessCodeMatches(session.accessCode, code)) {
    throw new TableAccessError("TABLE_ACCESS_INVALID", "Nomor meja atau kode salah. Cek lagi kode dari kasir.", 401);
  }
  const expiresAt = accessSessionExpiresAt(session.accessOpenedAt, maxHours);
  const token = signTableAccess({
    outletId: outlet.id,
    tableNumber,
    accessSessionId: session.accessSessionId,
    exp: Math.floor(expiresAt.getTime() / 1000),
  });
  return {
    token,
    tableNumber,
    tableLabel: tableLabelForNumber(tableNumber),
    floor: session.accessFloor ?? defaultTableFloor(tableNumber),
    expiresAt: expiresAt.toISOString(),
  };
}

/** Status token HP (untuk banner "Meja 07 · Lantai Bawah"); tanpa kode. null = tidak sah / sesi sudah ditutup. */
export async function readTableAccess(token: string | null | undefined) {
  const claims = verifyTableAccess(token);
  if (!claims) return null;
  const [session] = await getDb()
    .select({
      accessSessionId: tableSessions.accessSessionId,
      accessFloor: tableSessions.accessFloor,
    })
    .from(tableSessions)
    .where(and(eq(tableSessions.outletId, claims.outletId), eq(tableSessions.tableNumber, claims.tableNumber)))
    .limit(1);
  if (!session || session.accessSessionId !== claims.accessSessionId) return null;
  return {
    outletId: claims.outletId,
    tableNumber: claims.tableNumber,
    tableLabel: tableLabelForNumber(claims.tableNumber),
    floor: session.accessFloor ?? defaultTableFloor(claims.tableNumber),
    expiresAt: new Date(claims.exp * 1000).toISOString(),
  };
}

/** Kode gabung meja untuk halaman status pesanan pelanggan (hanya meja sesi order itu). */
export async function getJoinCodeForOrder(orderId: string) {
  const db = getDb();
  const [order] = await db
    .select({ tableLabel: orders.tableLabel, outletId: orders.outletId, status: orders.status, fulfillment: orders.fulfillment })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!order || order.fulfillment !== "dine-in" || isDeadTableOrderStatus(order.status)) return null;
  const tableNumber = tableNumberFromOrderLabel(order.tableLabel);
  if (!tableNumber || !order.outletId) return null;
  const [session] = await db
    .select({ joinCode: tableSessions.joinCode })
    .from(tableSessions)
    .where(and(eq(tableSessions.outletId, order.outletId), eq(tableSessions.tableNumber, tableNumber)))
    .limit(1);
  return session?.joinCode ? { tableNumber, tableLabel: tableLabelForNumber(tableNumber), joinCode: session.joinCode } : null;
}

// Pindahkan SEMUA bill sesi aktif (termasuk bill hasil pisah) dari meja sumber
// ke meja tujuan dalam satu transaksi: label order, tiket produksi & panggilan
// pelanggan ikut pindah (dapur/waiter melihat meja baru), sesi sumber ditutup,
// sesi tujuan diisi. Baris sesi kedua meja dikunci (FOR UPDATE) supaya dua
// waiter yang memindahkan ke meja yang sama tidak sama-sama lolos.
async function moveTableImpl(
  from: string,
  to: string,
  garage: GarageSession,
) {
  const db = getDb();
  const outletId = garage.profile.outlet.id;
  const fromNumber = normalizeTableNumber(from);
  const toNumber = normalizeTableNumber(to);
  if (fromNumber === toNumber) {
    throw new Error("Meja sumber dan tujuan sama.");
  }
  await assertTableActive(toNumber, outletId);
  const toLabel = tableLabelForNumber(toNumber);
  const fromLabel = tableLabelForNumber(fromNumber);

  // Validasi ramah-pengguna di luar transaksi…
  const [fromRow, toRow] = await Promise.all([
    getTableLiveRow(fromNumber, outletId),
    getTableLiveRow(toNumber, outletId),
  ]);
  const moveBills = (fromRow?.bills ?? []).filter((bill) => !isDeadTableOrderStatus(bill.status));
  if (!fromRow || !moveBills.length) {
    throw new Error("Meja sumber tidak punya bill aktif.");
  }
  if (toRow && toRow.openBillCount > 0) {
    throw new Error("Meja tujuan masih punya bill aktif. Selesaikan dulu.");
  }
  if (toRow?.needsCleaning || toRow?.status === "needs_cleaning" || toRow?.status === "cleaning") {
    throw new Error("Meja tujuan perlu dibersihkan dulu.");
  }
  if (toRow && (toRow.status !== "empty" || toRow.paidBillCount > 0)) {
    throw new Error("Meja tujuan belum kosong. Bersihkan atau tutup sesi meja tujuan dulu.");
  }
  const { start } = getJakartaTodayRange();

  // …lalu kunci & validasi ulang di dalam transaksi (cegah dua pemindahan
  // bersamaan ke meja yang sama). Semua query di sini lewat `tx`.
  return db.transaction(async (tx) => {
    const now = new Date();
    for (const tableNumber of [fromNumber, toNumber].sort()) {
      await tx
        .insert(tableSessions)
        .values({
          outletId,
          tableNumber,
          tableLabel: tableLabelForNumber(tableNumber),
          status: "empty",
          lastStatusAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: [tableSessions.outletId, tableSessions.tableNumber] });
    }
    const locked = await tx
      .select()
      .from(tableSessions)
      .where(
        and(
          eq(tableSessions.outletId, outletId),
          inArray(tableSessions.tableNumber, [fromNumber, toNumber]),
        ),
      )
      .for("update");
    const targetSession = locked.find((row) => row.tableNumber === toNumber);
    if (targetSession?.needsCleaning || ["needs_cleaning", "cleaning"].includes(targetSession?.status ?? "")) {
      throw new Error("Meja tujuan perlu dibersihkan dulu.");
    }
    const targetWindow =
      targetSession?.cleanedAt && targetSession.cleanedAt > start ? targetSession.cleanedAt : start;
    const targetBusy = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          orderTableLabelMatch(toNumber),
          gte(orders.createdAt, targetWindow),
          inArray(orders.status, [...OPEN_TABLE_BILL_STATUSES]),
          orderOutletFilter(outletId),
        ),
      )
      .limit(1);
    if (targetBusy.length) {
      throw new Error("Meja tujuan baru saja terisi. Pilih meja lain.");
    }

    const orderIds = moveBills.map((bill) => bill.id);
    await tx
      .update(orders)
      .set({ tableLabel: toLabel, updatedAt: now })
      .where(inArray(orders.id, orderIds));
    await tx
      .update(kitchenTickets)
      .set({ tableLabel: toLabel })
      .where(inArray(kitchenTickets.orderId, orderIds));
    // Smart Partner Hub: snapshot meja di baris mitra (riwayat/laporan portal) ikut pindah.
    await tx.update(partnerOrderLines).set({ tableLabel: toLabel }).where(inArray(partnerOrderLines.orderId, orderIds));
    // Porsi & alokasi batch menyimpan snapshot meja — ikut pindah supaya kartu
    // Smart Batch / alokasi tidak mengantar ke meja lama.
    await tx
      .update(productionTicketItems)
      .set({ tableLabel: toLabel })
      .where(inArray(productionTicketItems.orderId, orderIds));
    await tx
      .update(productionBatchAllocations)
      .set({ tableLabel: toLabel })
      .where(inArray(productionBatchAllocations.orderId, orderIds));
    // Panggilan pelanggan yang masih terbuka ikut pindah ke meja baru.
    await tx
      .update(serviceRequests)
      .set({ tableLabel: toLabel })
      .where(
        and(
          or(
            ilike(serviceRequests.tableLabel, `meja ${fromNumber}`),
            ilike(serviceRequests.tableLabel, `meja ${Number(fromNumber)}`),
          ),
          eq(serviceRequests.status, "open"),
          or(eq(serviceRequests.outletId, outletId), isNull(serviceRequests.outletId)),
        ),
      );

    // Kode gabung ikut pindah ke meja baru (teman semeja tetap bisa gabung).
    const sourceSession = locked.find((row) => row.tableNumber === fromNumber);
    const carriedJoinCode = sourceSession?.joinCode ?? null;
    // Sesi akses meja V3 F2 ikut pindah: kode sama, sesi baru (token terikat nomor meja → tamu masuk ulang dengan
    // nomor meja baru + kode yang sama). Lantai = lantai meja tujuan.
    const carriedAccess = sourceSession?.accessSessionId
      ? {
          accessSessionId: randomUUID(),
          accessCode: sourceSession.accessCode,
          accessOpenedAt: sourceSession.accessOpenedAt,
          accessOpenedBy: sourceSession.accessOpenedBy,
          accessFloor:
            (
              await tx
                .select({ floor: diningTables.floor })
                .from(diningTables)
                .where(and(eq(diningTables.outletId, outletId), eq(diningTables.tableNumber, toNumber)))
                .limit(1)
            )[0]?.floor ?? defaultTableFloor(toNumber),
        }
      : null;
    // Tutup sesi sumber: kosong + cleanedAt=now (bill window sumber selesai).
    await tx
      .update(tableSessions)
      .set({
        status: "empty",
        currentOrderId: null,
        needsCleaning: false,
        joinCode: null,
        heldUntil: null,
        heldTokenHash: null,
        accessSessionId: null,
        accessCode: null,
        accessOpenedAt: null,
        accessOpenedBy: null,
        accessFloor: null,
        cleanedAt: now,
        lastStatusAt: now,
        updatedAt: now,
      })
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.tableNumber, fromNumber)));

    // Sesi tujuan: window dimulai dari bill tertua yang dipindah supaya semua
    // bill (termasuk yang sudah lunas di sesi ini) ikut terhitung.
    const oldestBill = moveBills.reduce((oldest, bill) =>
      bill.createdAt < oldest.createdAt ? bill : oldest,
    );
    const currentOrderId = fromRow.currentOrderId ?? moveBills[0].id;
    const targetStatus = fromRow.status === "mixed" ? "accepted" : fromRow.status;
    await tx
      .update(tableSessions)
      .set({
        tableLabel: toLabel,
        status: targetStatus,
        currentOrderId,
        needsCleaning: false,
        joinCode: carriedJoinCode,
        ...(carriedAccess ?? {}),
        heldUntil: null,
        heldTokenHash: null,
        cleanedAt: new Date(new Date(oldestBill.createdAt).getTime() - 1),
        lastStatusAt: now,
        updatedAt: now,
      })
      .where(and(eq(tableSessions.outletId, outletId), eq(tableSessions.tableNumber, toNumber)));

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: `Move ${fromLabel} → ${toLabel}`,
      object: fromRow.orderNo ?? currentOrderId,
      device: garage.profile.deviceLabel,
      status: targetStatus,
      metadata: { orderIds, from: fromNumber, to: toNumber },
    });

    return {
      from: fromNumber,
      to: toNumber,
      orderId: currentOrderId,
      orderIds,
      orderNo: fromRow.orderNo,
    };
  });
}

function publicCourierInfo(order: typeof orders.$inferSelect, withLocation: boolean) {
  const name = (order.courierName ?? "Kurir").split(/\s+/)[0];
  const sharing = withLocation && order.courierLat != null && order.courierLng != null;
  const courierPoint = sharing ? { lat: order.courierLat as number, lng: order.courierLng as number } : null;
  const customerPoint =
    order.customerLat != null && order.customerLng != null ? { lat: order.customerLat, lng: order.customerLng } : null;
  return {
    name,
    lat: courierPoint?.lat ?? null,
    lng: courierPoint?.lng ?? null,
    locationAt: sharing ? (order.courierLocationAt?.toISOString() ?? null) : null,
    distanceKm: courierPoint && customerPoint ? Math.round(distanceKm(courierPoint, customerPoint) * 10) / 10 : null,
  };
}

export async function getPublicCustomerOrderStatus(id: string) {
  const db = getDb();
  const safeId = id.trim();
  const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(safeId);
  const [order] = await db
    .select()
    .from(orders)
    .where(looksLikeUuid ? or(eq(orders.id, safeId), eq(orders.orderNo, safeId)) : eq(orders.orderNo, safeId))
    .limit(1);
  if (!order || !customerOrderSources.includes(order.orderSource)) {
    return null;
  }
  const lookedUpById = looksLikeUuid && order.id === safeId;

  const ticketRows = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.orderId, order.id));
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const invoiceReadyOrder = await ensureCustomerOrderInvoiceLink({
    order,
    items: itemRows,
  });
  const kitchenStatus = kitchenStatusForTickets(ticketRows);
  const publicKitchenStatus =
    invoiceReadyOrder.status === "rejected"
      ? "rejected"
      : invoiceReadyOrder.status === "pending_cashier" || invoiceReadyOrder.status === "awaiting_payment"
        ? "waiting_cashier"
        : kitchenStatus ?? "queue";
  const estimatedMinutes =
    publicKitchenStatus === "waiting_cashier"
      ? qrControlPendingSlaMinutes
      : ticketRows.length
        ? Math.max(...ticketRows.map((ticket) => ticket.targetMinutes))
        : null;

  // Rincian per station (Bar/Dapur) + ETA live untuk tracker pelanggan.
  // ETA = sisa menit perkiraan: ready/delivered = 0; cooking = target - elapsed
  // sejak diterima; queue = target penuh.
  const nowMs = Date.now();
  const stations = ticketRows
    .filter((ticket) => !["rejected", "canceled", "cancelled"].includes(ticket.status))
    .map((ticket) => {
      const targetSeconds = Math.max(0, ticket.targetMinutes) * 60;
      const cookingStartedAt =
        ticket.status === "cooking" && ticket.acceptedAt
          ? new Date(ticket.acceptedAt).toISOString()
          : null;
      let etaSeconds: number | null;
      if (ticket.status === "ready" || ticket.status === "delivered") {
        etaSeconds = 0;
      } else if (ticket.status === "cooking" && ticket.acceptedAt) {
        const elapsedSec = (nowMs - new Date(ticket.acceptedAt).getTime()) / 1000;
        etaSeconds = Math.max(0, Math.round(targetSeconds - elapsedSec));
      } else {
        etaSeconds = targetSeconds; // queue: target penuh, belum mulai dimasak
      }
      return {
        station: ticket.station === "Food" ? "Dapur" : ticket.station,
        verb: stationVerb(ticket.station),
        status: ticket.status,
        etaSeconds,
        targetSeconds,
        cookingStartedAt,
      };
    })
    .sort((a, b) => a.station.localeCompare(b.station));

  return {
    // Lewat NOMOR order (mudah ditebak) hanya status ringkas: id order & token
    // invoice tidak diberikan — keduanya kunci akses chat, invoice & GPS kurir.
    id: lookedUpById ? invoiceReadyOrder.id : null,
    orderNo: invoiceReadyOrder.orderNo,
    tableLabel: invoiceReadyOrder.tableLabel,
    orderStatus: invoiceReadyOrder.status,
    kitchenStatus: publicKitchenStatus,
    estimatedMinutes,
    stations,
    fulfillment: normalizeFulfillment(invoiceReadyOrder.fulfillment),
    deliveryStatus: invoiceReadyOrder.deliveryStatus ?? null,
    deliveryFee: invoiceReadyOrder.deliveryFee ?? 0,
    rejectionReason: invoiceReadyOrder.status === "rejected" ? (invoiceReadyOrder.rejectionReason ?? null) : null,
    steps: buildTrackerSteps({
      fulfillment: invoiceReadyOrder.fulfillment,
      orderStatus: invoiceReadyOrder.status,
      stations: ticketRows.map((ticket) => ({ station: ticket.station, status: ticket.status })),
      deliveryStatus: invoiceReadyOrder.deliveryStatus,
    }),
    // Kurir: nama depan + posisi GPS terakhir (hanya selama diantar). Posisi &
    // jarak HANYA untuk pencarian lewat id order (UUID, tidak bisa ditebak) —
    // nomor order mudah ditebak, jadi lewat nomor order hanya nama kurir.
    courier:
      invoiceReadyOrder.fulfillment === "delivery" && invoiceReadyOrder.courierUserId
        ? publicCourierInfo(invoiceReadyOrder, lookedUpById)
        : null,
    // Jalur publik untuk lihat invoice = invoiceWebUrl (token tracking).
    // whatsappInvoiceUrl (link wa.me) SENGAJA tidak diekspos di endpoint publik
    // ini — membocorkan nomor WA bisnis ke siapa pun yang tahu order id.
    // Customer yang membuat order tetap punya link WA dari respons create order.
    invoiceWebUrl: lookedUpById ? invoiceWebPath(invoiceReadyOrder.invoiceTrackingToken) : null,
    // Kode gabung meja untuk teman semeja — hanya lewat id order (UUID).
    tableJoin: lookedUpById ? await getJoinCodeForOrder(invoiceReadyOrder.id) : null,
    message: publicStatusMessage(invoiceReadyOrder.status, kitchenStatus),
    // Menu digital V3 F4: tahapan bayar di HP pelanggan (bukti terkirim ≠ lunas; ditolak vs kedaluwarsa).
    digitalMenu: (
      await db
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.orderId, invoiceReadyOrder.id), sql`${payments.metadata}->>'digitalMenu' = 'true'`))
        .limit(1)
    ).length > 0,
    proofUploaded: Boolean(invoiceReadyOrder.paymentProofAt),
    closedReason:
      invoiceReadyOrder.status === "rejected"
        ? isExpiryRejection(invoiceReadyOrder.rejectionReason)
          ? ("expired" as const)
          : ("rejected" as const)
        : null,
    updatedAt: invoiceReadyOrder.updatedAt.toISOString(),
  };
}

export type ServiceRequestType = "call" | "bill" | "water" | "move" | "other";

const serviceRequestTypes: ServiceRequestType[] = ["call", "bill", "water", "move", "other"];

// Panggilan pelayan dari meja. Dedup 60 detik per (meja+type) supaya tap
// berulang tidak membanjiri staf.
export async function createServiceRequest(input: {
  tableLabel: string;
  outletId?: string;
  type?: ServiceRequestType;
  note?: string;
}) {
  const db = getDb();
  // Label kanonik "Meja 06" supaya panggilan ikut pindah saat meja dipindah.
  const requestedTable = parseTableNumber(input.tableLabel);
  const tableLabel = requestedTable ? tableLabelForNumber(requestedTable) : input.tableLabel.trim();
  const type: ServiceRequestType = serviceRequestTypes.includes(input.type as ServiceRequestType)
    ? (input.type as ServiceRequestType)
    : "call";
  const since = new Date(Date.now() - 60_000);
  const [existing] = await db
    .select({ id: serviceRequests.id })
    .from(serviceRequests)
    .where(
      and(
        eq(serviceRequests.tableLabel, tableLabel),
        eq(serviceRequests.type, type),
        eq(serviceRequests.status, "open"),
        gte(serviceRequests.createdAt, since),
      ),
    )
    .limit(1);
  if (existing) {
    return { id: existing.id, deduped: true };
  }
  const [row] = await db
    .insert(serviceRequests)
    .values({
      tableLabel,
      outletId: input.outletId ?? null,
      type,
      note: input.note?.trim() || null,
    })
    .returning();
  // Waiter di layar mana pun (dan HP terkunci lewat push) diberi tahu.
  const typeLabel: Record<ServiceRequestType, string> = {
    call: "memanggil pelayan",
    bill: "minta bill",
    water: "minta air minum",
    move: "minta pindah meja",
    other: "butuh bantuan",
  };
  await notifyStaff({
    outletId: input.outletId ?? null,
    audience: "waiter",
    kind: `service_${type}`,
    severity: type === "bill" ? "warning" : "urgent",
    title: `${tableLabel} ${typeLabel[type]}`,
    body: input.note?.trim() || null,
    url: "/os?module=waiter",
    dedupKey: `service:${row.id}`,
  }).catch(() => null);
  return { id: row.id, deduped: false };
}

export async function listOpenServiceRequests(outletId?: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(serviceRequests)
    .where(
      and(
        eq(serviceRequests.status, "open"),
        // Panggilan meja outlet lain tidak tampil (data lama tanpa outlet tetap tampil).
        outletId ? or(eq(serviceRequests.outletId, outletId), isNull(serviceRequests.outletId)) : undefined,
      ),
    )
    .orderBy(asc(serviceRequests.createdAt))
    .limit(100);
  return rows.map((row) => ({
    id: row.id,
    tableLabel: row.tableLabel,
    type: row.type,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function resolveServiceRequest(id: string, userId: string, outletId?: string) {
  const db = getDb();
  const [row] = await db
    .update(serviceRequests)
    .set({ status: "resolved", resolvedBy: userId, resolvedAt: new Date() })
    .where(
      and(
        eq(serviceRequests.id, id),
        eq(serviceRequests.status, "open"),
        outletId ? or(eq(serviceRequests.outletId, outletId), isNull(serviceRequests.outletId)) : undefined,
      ),
    )
    .returning();
  if (row) await resolveStaffNotifications({ dedupKeys: [`service:${row.id}`] }, "Panggilan diselesaikan");
  return row ? { id: row.id } : null;
}

// ── Live chat customer (guest/member) <-> kasir ───────────────────────────
// Thread diikat ke chatToken acak (kontrol akses guest tanpa login). Satu thread
// per pesanan: klien memakai token baru per order (lihat member-order-page), dan
// order hanya bisa ditautkan dengan BUKTI kepemilikan = token invoice/tracking
// (bukan UUID order yang bisa bocor).
type CustomerChatMessageRow = {
  id: string;
  sender: string;
  body: string;
  staffUserId: string | null;
  attachmentUrl?: string | null;
  createdAt: Date;
};

const CHAT_PAGE_SIZE = 200;
const CHAT_IDLE_RESOLVE_MS = 12 * 60 * 60 * 1000;

function mapCustomerChatMessage(row: CustomerChatMessageRow, staffNames?: Map<string, string>) {
  const staffName = row.staffUserId ? (staffNames?.get(row.staffUserId) ?? null) : null;
  return {
    id: row.id,
    sender: row.sender,
    body: row.body,
    attachmentUrl: row.attachmentUrl ?? null,
    // Nama depan staf yang membalas (bukan selalu "Kasir").
    staffName: staffName ? staffName.split(/\s+/)[0] : null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function staffNameMap(rows: Array<{ staffUserId: string | null }>) {
  const ids = [...new Set(rows.map((row) => row.staffUserId).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return new Map<string, string>();
  const people = await getDb().select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids));
  return new Map(people.map((person) => [person.id, person.name]));
}

/** Pesan thread: halaman terbaru (atau setelah afterId) — difilter di SQL, bukan di JS. */
async function chatMessagesPage(threadId: string, afterId?: string) {
  const db = getDb();
  if (afterId && /^[0-9a-f-]{36}$/i.test(afterId)) {
    const [anchor] = await db
      .select({ createdAt: customerChatMessages.createdAt })
      .from(customerChatMessages)
      .where(and(eq(customerChatMessages.id, afterId), eq(customerChatMessages.threadId, threadId)))
      .limit(1);
    if (anchor) {
      return db
        .select()
        .from(customerChatMessages)
        .where(
          and(
            eq(customerChatMessages.threadId, threadId),
            or(
              sql`${customerChatMessages.createdAt} > ${anchor.createdAt}`,
              and(eq(customerChatMessages.createdAt, anchor.createdAt), sql`${customerChatMessages.id} > ${afterId}`),
            ),
          ),
        )
        .orderBy(asc(customerChatMessages.createdAt), asc(customerChatMessages.id))
        .limit(CHAT_PAGE_SIZE);
    }
  }
  const latest = await db
    .select()
    .from(customerChatMessages)
    .where(eq(customerChatMessages.threadId, threadId))
    .orderBy(desc(customerChatMessages.createdAt), desc(customerChatMessages.id))
    .limit(CHAT_PAGE_SIZE);
  return latest.reverse();
}

/** Order milik pelanggan berdasarkan token invoice/tracking (bukti kepemilikan). */
async function orderByTrackingToken(orderToken: string | null | undefined) {
  const tokenValue = orderToken?.trim();
  if (!tokenValue || tokenValue.length < 12) return null;
  const [order] = await getDb()
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      outletId: orders.outletId,
      tableLabel: orders.tableLabel,
      fulfillment: orders.fulfillment,
      customerName: orders.customerName,
    })
    .from(orders)
    .where(eq(orders.invoiceTrackingToken, tokenValue))
    .limit(1);
  return order ?? null;
}

function chatLabelForOrder(order: { tableLabel: string; fulfillment: string | null; customerName: string | null }) {
  if (order.fulfillment === "delivery" || order.fulfillment === "takeaway") {
    const type = order.fulfillment === "delivery" ? "Delivery" : "Take away";
    return `${type}${order.customerName ? ` · ${order.customerName}` : ""}`.slice(0, 40);
  }
  return order.tableLabel;
}

async function ensureCustomerChatThread(input: {
  chatToken: string;
  tableLabel: string;
  order?: { id: string; outletId: string | null; tableLabel: string; fulfillment: string | null; customerName: string | null } | null;
}) {
  const db = getDb();
  const chatToken = input.chatToken.trim();
  const [existing] = await db
    .select()
    .from(customerChatThreads)
    .where(eq(customerChatThreads.chatToken, chatToken))
    .limit(1);
  if (existing) {
    const patch: Record<string, unknown> = {};
    if (existing.status !== "open") patch.status = "open";
    // Label hanya mengikuti klien selama thread belum terikat ke pesanan.
    const label = input.tableLabel?.trim();
    if (!existing.orderId && !input.order && label && label !== existing.tableLabel) patch.tableLabel = label;
    if (input.order && !existing.orderId) {
      patch.orderId = input.order.id;
      patch.tableLabel = chatLabelForOrder(input.order);
      if (input.order.outletId) patch.outletId = input.order.outletId;
    }
    if (Object.keys(patch).length) {
      await db.update(customerChatThreads).set(patch).where(eq(customerChatThreads.id, existing.id));
    }
    return { id: existing.id, created: false };
  }
  const [row] = await db
    .insert(customerChatThreads)
    .values({
      chatToken,
      tableLabel: input.order ? chatLabelForOrder(input.order) : input.tableLabel.trim() || "Meja QR",
      outletId: input.order?.outletId ?? null,
      orderId: input.order?.id ?? null,
    })
    .returning({ id: customerChatThreads.id });
  return { id: row.id, created: true };
}

export class CustomerChatLimitError extends Error {}

export async function postCustomerChatMessage(input: {
  chatToken: string;
  tableLabel: string;
  body: string;
  orderToken?: string | null;
  attachmentUrl?: string | null;
}) {
  const db = getDb();
  const body = input.body.trim();
  const attachmentUrl =
    input.attachmentUrl && /^\/garage-uploads\/chat\/[a-zA-Z0-9._-]+$/.test(input.attachmentUrl) ? input.attachmentUrl : null;
  if (!body && !attachmentUrl) return null;
  const order = await orderByTrackingToken(input.orderToken);
  const thread = await ensureCustomerChatThread({ chatToken: input.chatToken, tableLabel: input.tableLabel, order });
  // Anti-spam per thread: maks 12 pesan / menit.
  const [recent] = await db
    .select({ n: count() })
    .from(customerChatMessages)
    .where(
      and(
        eq(customerChatMessages.threadId, thread.id),
        eq(customerChatMessages.sender, "customer"),
        gte(customerChatMessages.createdAt, new Date(Date.now() - 60_000)),
      ),
    );
  if ((recent?.n ?? 0) >= 12) {
    throw new CustomerChatLimitError("Terlalu banyak pesan. Tunggu sebentar sebelum mengirim lagi.");
  }
  const now = new Date();
  const [msg] = await db
    .insert(customerChatMessages)
    .values({ threadId: thread.id, sender: "customer", body: body || "📷 Foto", attachmentUrl })
    .returning();
  const [threadRow] = await db
    .update(customerChatThreads)
    .set({ lastMessageAt: now, lastCustomerAt: now })
    .where(eq(customerChatThreads.id, thread.id))
    .returning();
  // Pusat notifikasi: kasir di modul mana pun diberi tahu (satu notifikasi per
  // thread per 2 menit supaya tidak banjir).
  try {
    const bucket = Math.floor(now.getTime() / 120_000);
    await notifyStaff({
      outletId: threadRow?.outletId ?? null,
      audience: "cashier",
      kind: "chat",
      severity: "warning",
      title: `Chat baru · ${threadRow?.tableLabel ?? input.tableLabel}`,
      body: attachmentUrl ? "📷 Mengirim foto" : body.slice(0, 120),
      url: "/os?module=pos&chat=1",
      orderId: threadRow?.orderId ?? null,
      dedupKey: `chat:${thread.id}:${bucket}`,
    });
  } catch {
    /* notifikasi tidak boleh menggagalkan chat */
  }
  return { threadId: thread.id, id: msg.id, createdAt: msg.createdAt.toISOString() };
}

export async function getCustomerChatMessages(input: { chatToken: string; afterId?: string }) {
  const db = getDb();
  const [thread] = await db
    .select()
    .from(customerChatThreads)
    .where(eq(customerChatThreads.chatToken, input.chatToken.trim()))
    .limit(1);
  if (!thread) {
    return {
      threadId: null as string | null,
      status: "open",
      staffReadAt: null as string | null,
      messages: [] as ReturnType<typeof mapCustomerChatMessage>[],
    };
  }
  const rows = await chatMessagesPage(thread.id, input.afterId);
  const names = await staffNameMap(rows);
  return {
    threadId: thread.id,
    status: thread.status,
    // Untuk tanda "Dibaca" di sisi pelanggan.
    staffReadAt: thread.staffReadAt?.toISOString() ?? null,
    messages: rows.map((row) => mapCustomerChatMessage(row, names)),
  };
}

/**
 * Inbox kasir: thread terbuka (atau riwayat "resolved"), dengan info pesanan
 * (nomor, tipe, status) dan jumlah pesan belum dibaca. Satu kueri per jenis
 * data — tidak N+1. Thread yang diam > 12 jam otomatis ditutup.
 */
export async function listStaffChatThreads(opts?: { outletId?: string | null; status?: "open" | "resolved" }) {
  const db = getDb();
  const status = opts?.status ?? "open";
  if (status === "open") {
    await db
      .update(customerChatThreads)
      .set({ status: "resolved" })
      .where(
        and(
          eq(customerChatThreads.status, "open"),
          lt(customerChatThreads.lastMessageAt, new Date(Date.now() - CHAT_IDLE_RESOLVE_MS)),
        ),
      );
  }
  const outletFilter = opts?.outletId
    ? or(isNull(customerChatThreads.outletId), eq(customerChatThreads.outletId, opts.outletId))
    : undefined;
  const rows = await db
    .select({
      thread: customerChatThreads,
      orderNo: orders.orderNo,
      orderStatus: orders.status,
      fulfillment: orders.fulfillment,
      deliveryStatus: orders.deliveryStatus,
      total: orders.total,
    })
    .from(customerChatThreads)
    .leftJoin(orders, eq(orders.id, customerChatThreads.orderId))
    .where(and(eq(customerChatThreads.status, status), outletFilter))
    .orderBy(desc(customerChatThreads.lastMessageAt))
    .limit(status === "open" ? 100 : 50);
  if (!rows.length) return [];
  const ids = rows.map((row) => row.thread.id);
  const lastRows = await db
    .selectDistinctOn([customerChatMessages.threadId], {
      threadId: customerChatMessages.threadId,
      body: customerChatMessages.body,
      sender: customerChatMessages.sender,
      attachmentUrl: customerChatMessages.attachmentUrl,
    })
    .from(customerChatMessages)
    .where(inArray(customerChatMessages.threadId, ids))
    .orderBy(customerChatMessages.threadId, desc(customerChatMessages.createdAt));
  const lastByThread = new Map(lastRows.map((row) => [row.threadId, row]));
  const unreadRows = await db
    .select({ threadId: customerChatMessages.threadId, n: count() })
    .from(customerChatMessages)
    .innerJoin(customerChatThreads, eq(customerChatThreads.id, customerChatMessages.threadId))
    .where(
      and(
        inArray(customerChatMessages.threadId, ids),
        eq(customerChatMessages.sender, "customer"),
        or(isNull(customerChatThreads.staffReadAt), sql`${customerChatMessages.createdAt} > ${customerChatThreads.staffReadAt}`),
      ),
    )
    .groupBy(customerChatMessages.threadId);
  const unreadByThread = new Map(unreadRows.map((row) => [row.threadId, Number(row.n)]));
  return rows.map(({ thread: t, ...order }) => {
    const last = lastByThread.get(t.id);
    const unreadCount = unreadByThread.get(t.id) ?? 0;
    return {
      id: t.id,
      tableLabel: t.tableLabel,
      orderId: t.orderId,
      orderNo: order.orderNo ?? null,
      orderStatus: order.orderStatus ?? null,
      fulfillment: order.fulfillment ?? (t.tableLabel.toLowerCase().startsWith("meja") ? "dine-in" : null),
      deliveryStatus: order.deliveryStatus ?? null,
      total: order.total ?? null,
      status: t.status,
      unread: unreadCount > 0,
      unreadCount,
      lastMessageAt: t.lastMessageAt.toISOString(),
      preview: last ? (last.attachmentUrl && last.body === "📷 Foto" ? "📷 Foto" : last.body.slice(0, 80)) : "",
      lastSender: last?.sender ?? null,
    };
  });
}

export async function getStaffChatThread(
  threadId: string,
  opts?: { markRead?: boolean; afterId?: string },
) {
  const db = getDb();
  const [row] = await db
    .select({
      thread: customerChatThreads,
      orderNo: orders.orderNo,
      orderStatus: orders.status,
      fulfillment: orders.fulfillment,
      deliveryStatus: orders.deliveryStatus,
      total: orders.total,
      customerPhone: orders.customerPhone,
    })
    .from(customerChatThreads)
    .leftJoin(orders, eq(orders.id, customerChatThreads.orderId))
    .where(eq(customerChatThreads.id, threadId))
    .limit(1);
  if (!row) return null;
  const { thread } = row;
  const rows = await chatMessagesPage(threadId, opts?.afterId);
  const names = await staffNameMap(rows);
  if (opts?.markRead) {
    await db
      .update(customerChatThreads)
      .set({ staffReadAt: new Date() })
      .where(eq(customerChatThreads.id, threadId));
  }
  return {
    id: thread.id,
    tableLabel: thread.tableLabel,
    orderId: thread.orderId,
    orderNo: row.orderNo ?? null,
    orderStatus: row.orderStatus ?? null,
    fulfillment: row.fulfillment ?? (thread.tableLabel.toLowerCase().startsWith("meja") ? "dine-in" : null),
    deliveryStatus: row.deliveryStatus ?? null,
    total: row.total ?? null,
    customerPhone: row.customerPhone ?? null,
    status: thread.status,
    messages: rows.map((r) => ({ ...mapCustomerChatMessage(r, names), staffUserId: r.staffUserId })),
  };
}

export async function postStaffChatMessage(input: { threadId: string; userId: string; body: string }) {
  const db = getDb();
  const body = input.body.trim();
  if (!body) return null;
  const [thread] = await db
    .select({ id: customerChatThreads.id })
    .from(customerChatThreads)
    .where(eq(customerChatThreads.id, input.threadId))
    .limit(1);
  if (!thread) return null;
  const now = new Date();
  const [msg] = await db
    .insert(customerChatMessages)
    .values({ threadId: input.threadId, sender: "staff", staffUserId: input.userId, body })
    .returning();
  // Balasan staf membuka lagi thread yang sudah ditutup (supaya tidak "hilang").
  await db
    .update(customerChatThreads)
    .set({ lastMessageAt: now, staffReadAt: now, status: "open", assignedToUserId: input.userId })
    .where(eq(customerChatThreads.id, input.threadId));
  try {
    const [threadRow] = await db
      .select({ orderId: customerChatThreads.orderId })
      .from(customerChatThreads)
      .where(eq(customerChatThreads.id, input.threadId))
      .limit(1);
    if (threadRow?.orderId) {
      await sendOrderPush(threadRow.orderId, {
        title: "Balasan dari kasir Garage",
        body: body.slice(0, 120),
        tag: `chat-${input.threadId}`,
      });
    }
  } catch {
    /* push opsional */
  }
  return { id: msg.id, createdAt: msg.createdAt.toISOString() };
}

// Tautkan thread chat ke order saat customer checkout. Setelah ini, semua
// transisi status order akan otomatis jadi system message di percakapan.
export async function linkChatThreadToOrder(chatToken: string, orderId: string, orderNo?: string | null) {
  const db = getDb();
  const [thread] = await db
    .select({ id: customerChatThreads.id, orderId: customerChatThreads.orderId })
    .from(customerChatThreads)
    .where(eq(customerChatThreads.chatToken, chatToken))
    .limit(1);
  if (!thread) return null;
  const [order] = await db
    .select({
      outletId: orders.outletId,
      tableLabel: orders.tableLabel,
      fulfillment: orders.fulfillment,
      customerName: orders.customerName,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  await db
    .update(customerChatThreads)
    .set({
      orderId,
      lastMessageAt: new Date(),
      ...(order ? { tableLabel: chatLabelForOrder(order), outletId: order.outletId } : {}),
    })
    .where(eq(customerChatThreads.id, thread.id));
  await db.insert(customerChatMessages).values({
    threadId: thread.id,
    sender: "system",
    body: orderNo ? `Pesanan ${orderNo} diterima sistem.` : "Pesanan diterima sistem.",
  });
  return { threadId: thread.id };
}

// Dipakai untuk push status order otomatis ke percakapan (system message) —
// ke SEMUA thread yang terikat order ini.
export async function postSystemChatMessageForOrder(orderId: string, body: string) {
  const db = getDb();
  const threads = await db
    .select({ id: customerChatThreads.id })
    .from(customerChatThreads)
    .where(eq(customerChatThreads.orderId, orderId));
  if (!threads.length) return null;
  const now = new Date();
  await db
    .insert(customerChatMessages)
    .values(threads.map((thread) => ({ threadId: thread.id, sender: "system", body: body.trim() })));
  await db
    .update(customerChatThreads)
    .set({ lastMessageAt: now })
    .where(
      inArray(
        customerChatThreads.id,
        threads.map((thread) => thread.id),
      ),
    );
  return { count: threads.length };
}

export async function resolveCustomerChatThread(threadId: string, userId: string) {
  const db = getDb();
  const [row] = await db
    .update(customerChatThreads)
    .set({ status: "resolved", assignedToUserId: userId, staffReadAt: new Date() })
    .where(eq(customerChatThreads.id, threadId))
    .returning({ id: customerChatThreads.id });
  return row ? { id: row.id } : null;
}

export class ChatForwardError extends Error {}

export async function forwardCustomerChatToWaiter(threadId: string, userId: string) {
  const db = getDb();
  const [thread] = await db
    .select()
    .from(customerChatThreads)
    .where(eq(customerChatThreads.id, threadId))
    .limit(1);
  if (!thread) return null;
  // Hanya untuk pelanggan di meja (bukan take away/delivery).
  if (!parseTableNumber(thread.tableLabel)) {
    throw new ChatForwardError("Teruskan ke pelayan hanya untuk pelanggan yang duduk di meja.");
  }
  await createServiceRequest({
    tableLabel: thread.tableLabel,
    outletId: thread.outletId ?? undefined,
    type: "call",
    note: "Diteruskan dari chat kasir",
  });
  await postStaffChatMessage({
    threadId,
    userId,
    body: "Pelayan sudah diarahkan ke meja Anda. 🙏",
  });
  return { ok: true };
}

export type OrderProgressKind = "all_ready" | "handed" | "on_the_way" | "delivered" | "courier_assigned";

/**
 * Kabar progres pesanan untuk pelanggan (pesan sistem chat + push HP) dan
 * notifikasi kasir — teks menyesuaikan tipe pesanan (meja/take away/delivery).
 */
export async function announceOrderProgress(orderId: string, kind: OrderProgressKind, extra?: { courierName?: string | null }) {
  const [order] = await getDb()
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      outletId: orders.outletId,
      fulfillment: orders.fulfillment,
      customerName: orders.customerName,
      tableLabel: orders.tableLabel,
      invoiceTrackingToken: orders.invoiceTrackingToken,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!order) return;
  const type = order.fulfillment === "delivery" ? "delivery" : order.fulfillment === "takeaway" ? "takeaway" : "dine-in";
  const trackUrl = order.invoiceTrackingToken ? `/invoice/${order.invoiceTrackingToken}` : "/order";
  let chat: string | null = null;
  let push: string | null = null;
  if (kind === "all_ready") {
    chat =
      type === "takeaway"
        ? `Pesanan ${order.orderNo} SIAP DIAMBIL di kasir. Sebutkan nomor pesanan ya. 🛍️`
        : type === "delivery"
          ? `Pesanan ${order.orderNo} sedang dipacking dan segera dibawa kurir. 📦`
          : `Pesanan ${order.orderNo} siap, sebentar lagi diantar ke meja. 🛎️`;
    push = type === "takeaway" ? "Pesanan Anda siap diambil di kasir" : type === "delivery" ? "Pesanan sedang dipacking untuk kurir" : "Pesanan siap, segera diantar ke meja";
    if (type === "takeaway") {
      await notifyStaff({
        outletId: order.outletId,
        audience: "cashier",
        kind: "takeaway_ready",
        severity: "urgent",
        title: `Take away ${order.orderNo} siap diambil`,
        body: order.customerName ? `Panggil ${order.customerName}` : "Panggil pelanggan",
        url: "/os?module=pos",
        orderId: order.id,
        dedupKey: `takeaway_ready:${order.id}`,
      }).catch(() => null);
    }
  } else if (kind === "handed") {
    // V2: "Take away siap diambil" selesai begitu pesanan diserahkan.
    await resolveStaffNotifications({ orderId: order.id, kinds: ["takeaway_ready"] }, "Pesanan diserahkan");
    if (type === "delivery") return; // diserahkan ke kurir — kabar berikutnya dari status antar
    chat = type === "takeaway" ? `Pesanan ${order.orderNo} sudah diambil. Terima kasih! ☕` : `Pesanan ${order.orderNo} sudah diantar ke meja. Selamat menikmati! ☕`;
  } else if (kind === "courier_assigned") {
    chat = `Kurir ${extra?.courierName ?? "Garage"} ditugaskan untuk pesanan ${order.orderNo}.`;
  } else if (kind === "on_the_way") {
    chat = `Kurir ${extra?.courierName ?? "Garage"} sedang menuju alamat Anda. Pantau posisi di halaman pelacak. 🛵`;
    push = `Kurir ${extra?.courierName ?? "Garage"} sedang menuju alamat Anda`;
  } else if (kind === "delivered") {
    chat = `Pesanan ${order.orderNo} sudah sampai. Selamat menikmati! ☕`;
    push = "Pesanan sudah sampai. Selamat menikmati!";
    await notifyStaff({
      outletId: order.outletId,
      audience: "cashier",
      kind: "delivery_arrived",
      severity: "info",
      title: `Delivery ${order.orderNo} sudah sampai`,
      body: order.customerName ? `Diterima ${order.customerName}` : null,
      url: "/os?module=courier",
      orderId: order.id,
      dedupKey: `delivery_arrived:${order.id}`,
    }).catch(() => null);
  }
  if (chat) await postSystemChatMessageForOrder(order.id, chat).catch(() => null);
  if (push) {
    void sendOrderPush(order.id, {
      title: `Garage · ${order.orderNo}`,
      body: push,
      url: trackUrl,
      tag: `order-${order.id}`,
      requireInteraction: kind === "all_ready" && type === "takeaway",
    }).catch(() => null);
  }
}

export async function getPublicInvoiceTracking(token: string) {
  const db = getDb();
  const safeToken = token.trim();
  if (!safeToken || safeToken.length < 12) {
    return null;
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.invoiceTrackingToken, safeToken))
    .limit(1);
  // Token acak = kontrol akses; customerPhone boleh null (guest tanpa WhatsApp).
  if (!order) {
    return null;
  }

  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const ticketRows = await db.select().from(kitchenTickets).where(eq(kitchenTickets.orderId, order.id));
  const [latestPayment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, order.id))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  const invoiceReadyOrder = await ensureCustomerOrderInvoiceLink({
    order,
    items: itemRows,
  });
  const metadata = latestPayment?.metadata ?? {};
  const kitchenStatus = kitchenStatusForTickets(ticketRows);

  return {
    id: invoiceReadyOrder.id,
    orderNo: invoiceReadyOrder.orderNo,
    invoiceNo: stringFromMetadata(metadata, "invoiceNo") ?? invoiceNoForOrder(invoiceReadyOrder.orderNo),
    invoiceStatus:
      stringFromMetadata(metadata, "invoiceStatus") ??
      (invoiceReadyOrder.status === "paid" ? "issued" : "pending"),
    invoiceIssuedAt: stringFromMetadata(metadata, "invoiceIssuedAt"),
    invoiceWebUrl: invoiceWebPath(invoiceReadyOrder.invoiceTrackingToken),
    invoicePdfUrl: null,
    whatsappInvoiceUrl: invoiceReadyOrder.whatsappInvoiceUrl,
    tableLabel: invoiceReadyOrder.tableLabel,
    channel: invoiceReadyOrder.channel,
    orderStatus: invoiceReadyOrder.status,
    kitchenStatus:
      invoiceReadyOrder.status === "rejected"
        ? "rejected"
        : kitchenStatus ??
          (invoiceReadyOrder.status === "pending_cashier" ||
          invoiceReadyOrder.status === "awaiting_payment"
            ? "waiting_cashier"
            : "queue"),
    customer: {
      name: invoiceReadyOrder.customerName,
      phone: invoiceReadyOrder.customerPhone,
      note: invoiceReadyOrder.customerNote,
    },
    // CX V4: outlet untuk setting (nomor WA kasir resmi, aturan poin) — bukan data pribadi.
    outletId: invoiceReadyOrder.outletId ?? null,
    payment: {
      method: latestPayment?.method ?? null,
      status: latestPayment?.status ?? null,
      // "Bayar nanti": metode di baris payment hanya placeholder (tampil "Belum dipilih").
      staffOrder: (metadata as Record<string, unknown>).staffOrder === true,
      paidAt:
        latestPayment && ["paid", "captured"].includes(String(latestPayment.status).toLowerCase())
          ? stringFromMetadata(metadata, "invoiceIssuedAt") ?? latestPayment.createdAt.toISOString()
          : null,
      provider: stringFromMetadata(metadata, "provider"),
      reference: stringFromMetadata(metadata, "reference"),
      cashReceived: numberFromMetadata(metadata, "cashReceived"),
      change: numberFromMetadata(metadata, "change"),
    },
    items: itemRows.map((item) => ({
      id: item.id,
      itemName: item.itemName,
      variantLabel: item.variantLabel,
      qty: item.qty,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
      note: (item as { note?: string | null }).note ?? null,
      package: orderItemPackage(item.eventSnapshot),
    })),
    subtotal: invoiceReadyOrder.subtotal,
    service: invoiceReadyOrder.service,
    tax: invoiceReadyOrder.tax,
    discount: invoiceReadyOrder.discount,
    deliveryFee: invoiceReadyOrder.deliveryFee ?? 0,
    total: invoiceReadyOrder.total,
    createdAt: invoiceReadyOrder.createdAt.toISOString(),
    updatedAt: invoiceReadyOrder.updatedAt.toISOString(),
    brand: receiptBrand,
  };
}

// ────────────────────────────────────────────────────────────
// LIVE INVOICE STATUS — lightweight polling endpoint untuk
// customer invoice page. Returns minimal payload (~1KB) berisi
// status step + countdown timer + per-station ticket detail.
// Dipanggil tiap 8 detik dari InvoiceLiveTrackerV4 (client, invoice-v4/).
// ────────────────────────────────────────────────────────────

export async function getInvoiceLiveStatus(token: string) {
  const db = getDb();
  const safeToken = token.trim();
  if (!safeToken || safeToken.length < 12) return null;

  const [order] = await db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      status: orders.status,
      createdAt: orders.createdAt,
      updatedAt: orders.updatedAt,
      acceptedAt: orders.acceptedAt,
      rejectedAt: orders.rejectedAt,
      rejectionReason: orders.rejectionReason,
      fulfillment: orders.fulfillment,
      deliveryStatus: orders.deliveryStatus,
      deliveredAt: orders.deliveredAt,
      courierUserId: orders.courierUserId,
      courierName: orders.courierName,
      courierLat: orders.courierLat,
      courierLng: orders.courierLng,
      courierLocationAt: orders.courierLocationAt,
      customerLat: orders.customerLat,
      customerLng: orders.customerLng,
    })
    .from(orders)
    .where(eq(orders.invoiceTrackingToken, safeToken))
    .limit(1);

  if (!order) return null;

  // Select * — kitchenStatusForTickets butuh full row shape
  const ticketRows = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.orderId, order.id));

  const kitchenStatus = kitchenStatusForTickets(ticketRows);
  const publicKitchenStatus: string =
    order.status === "rejected"
      ? "rejected"
      : order.status === "pending_cashier" || order.status === "awaiting_payment"
        ? "waiting_cashier"
        : kitchenStatus ?? "queue";

  // Compute "active step" — sync dengan trackingStepIndex di invoice page
  const activeStep =
    order.status === "rejected" || publicKitchenStatus === "rejected"
      ? -1
      : publicKitchenStatus === "delivered" || publicKitchenStatus === "completed"
        ? 5
        : publicKitchenStatus === "ready"
          ? 4
          : publicKitchenStatus === "cooking"
            ? 3
            : publicKitchenStatus === "queue"
              ? 2
              : order.status === "accepted" || order.status === "paid"
                ? 2
                : 1;

  // Aggregate timing — cooking dimulai dari acceptedAt ticket pertama
  const cookingStartedAt = ticketRows
    .map((t) => t.acceptedAt)
    .filter((d): d is Date => Boolean(d))
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  const allReadyAt = ticketRows.length && ticketRows.every((t) => t.readyAt)
    ? ticketRows
        .map((t) => t.readyAt!)
        .sort((a, b) => b.getTime() - a.getTime())[0]
    : null;
  const allDeliveredAt = ticketRows.length && ticketRows.every((t) => t.deliveredAt)
    ? ticketRows
        .map((t) => t.deliveredAt!)
        .sort((a, b) => b.getTime() - a.getTime())[0]
    : null;

  const targetMinutes = ticketRows.length
    ? Math.max(...ticketRows.map((t) => t.targetMinutes))
    : null;

  let elapsedSeconds: number | null = null;
  let remainingSeconds: number | null = null;
  if (publicKitchenStatus === "cooking" && cookingStartedAt && targetMinutes) {
    elapsedSeconds = Math.floor((Date.now() - cookingStartedAt.getTime()) / 1000);
    remainingSeconds = Math.max(0, targetMinutes * 60 - elapsedSeconds);
  }

  return {
    orderStatus: order.status,
    kitchenStatus: publicKitchenStatus,
    activeStep,
    // Pelacak per tipe pesanan (Makan di tempat / Take away / Delivery). Token
    // tracking tidak bisa ditebak → posisi GPS kurir boleh ditampilkan di sini.
    fulfillment: normalizeFulfillment(order.fulfillment),
    deliveryStatus: order.deliveryStatus ?? null,
    rejectionReason: order.status === "rejected" ? (order.rejectionReason ?? null) : null,
    steps: buildTrackerSteps({
      fulfillment: order.fulfillment,
      orderStatus: order.status,
      stations: ticketRows.map((ticket) => ({ station: ticket.station, status: ticket.status })),
      deliveryStatus: order.deliveryStatus,
    }),
    courier:
      order.fulfillment === "delivery" && order.courierUserId
        ? publicCourierInfo(order as unknown as typeof orders.$inferSelect, true)
        : null,
    targetMinutes,
    elapsedSeconds,
    remainingSeconds,
    cookingStartedAt: cookingStartedAt?.toISOString() ?? null,
    timestamps: {
      orderCreated: order.createdAt.toISOString(),
      orderAccepted: order.acceptedAt?.toISOString() ?? null,
      cookingStarted: cookingStartedAt?.toISOString() ?? null,
      ready: allReadyAt?.toISOString() ?? null,
      delivered: allDeliveredAt?.toISOString() ?? null,
      rejected: order.rejectedAt?.toISOString() ?? null,
    },
    stations: ticketRows.map((t) => ({
      ticketNo: t.ticketNo,
      station: t.station,
      status: t.status,
      targetMinutes: t.targetMinutes,
      acceptedAt: t.acceptedAt?.toISOString() ?? null,
      readyAt: t.readyAt?.toISOString() ?? null,
      deliveredAt: t.deliveredAt?.toISOString() ?? null,
    })),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export async function validateVoucher(input: {
  code?: string;
  subtotal: number;
  customerMode?: "guest" | "member" | string;
  /** Pemilik voucher pribadi dicocokkan dengan member transaksi ini. */
  customerId?: string | null;
  customerPhone?: string | null;
}) {
  const code = voucherCode(input.code);
  // Semua voucher dimatikan Owner 25 Nov 2026 (voucher-policy.ts): POS & /order menolak order bervoucher.
  if (VOUCHERS_RETIRED) {
    return { valid: false, code, title: null, discount: 0, message: VOUCHER_RETIRED_MESSAGE };
  }
  if (!code) {
    return {
      valid: false,
      code: "",
      title: null,
      discount: 0,
      message: "Masukkan kode voucher.",
    };
  }

  // Global policy: hanya member yang boleh pakai voucher. Guest harus daftar member dulu.
  if (input.customerMode !== "member") {
    return {
      valid: false,
      code,
      title: null,
      discount: 0,
      message: "Voucher khusus member. Daftar / login member dulu di kasir untuk klaim.",
    };
  }

  const [voucher] = await getDb()
    .select()
    .from(vouchers)
    .where(eq(vouchers.code, code))
    .limit(1);

  if (!voucher || voucher.status !== "active") {
    return {
      valid: false,
      code,
      title: null,
      discount: 0,
      message: "Voucher tidak aktif atau tidak ditemukan.",
    };
  }

  const now = new Date();
  if (voucher.startsAt && voucher.startsAt > now) {
    return { valid: false, code, title: voucher.title, discount: 0, message: "Voucher belum berlaku." };
  }
  if (voucher.endsAt && voucher.endsAt < now) {
    return { valid: false, code, title: voucher.title, discount: 0, message: "Voucher sudah berakhir." };
  }
  if (voucher.minSpend > input.subtotal) {
    return {
      valid: false,
      code,
      title: voucher.title,
      discount: 0,
      message: `Minimal belanja ${formatIdrShort(voucher.minSpend)}.`,
    };
  }
  if (voucher.usageLimit != null && voucher.usedCount >= voucher.usageLimit) {
    return { valid: false, code, title: voucher.title, discount: 0, message: "Kuota voucher habis." };
  }
  if (voucher.audience === "member" && input.customerMode !== "member") {
    return { valid: false, code, title: voucher.title, discount: 0, message: "Voucher khusus member." };
  }
  if (voucher.audience === "guest" && input.customerMode === "member") {
    return { valid: false, code, title: voucher.title, discount: 0, message: "Voucher khusus guest." };
  }
  // Voucher pribadi (mis. hadiah member) hanya untuk pemiliknya.
  if (voucher.customerId) {
    let ownsVoucher = Boolean(input.customerId && input.customerId === voucher.customerId);
    if (!ownsVoucher && input.customerPhone) {
      const [owner] = await getDb()
        .select({ phone: customers.phone })
        .from(customers)
        .where(eq(customers.id, voucher.customerId))
        .limit(1);
      ownsVoucher = Boolean(owner?.phone && normalizePhone(owner.phone) === normalizePhone(input.customerPhone));
    }
    if (!ownsVoucher) {
      return { valid: false, code, title: voucher.title, discount: 0, message: "Voucher ini milik member lain." };
    }
  }

  const discount = voucherDiscount(voucher, input.subtotal);
  return {
    valid: discount > 0,
    code,
    title: voucher.title,
    discount,
    message: discount > 0 ? `${voucher.title} aktif.` : "Voucher tidak memberi diskon.",
  };
}

export async function getVoucherData() {
  return (await getDb().select().from(vouchers).orderBy(desc(vouchers.createdAt)).limit(100)).map(
    voucherResponse,
  );
}

export async function createVoucher(
  input: {
    code: string;
    title: string;
    type: "fixed" | "percent";
    value: number;
    minSpend?: number;
    maxDiscount?: number | null;
    audience?: string;
    status?: string;
    startsAt?: string | null;
    endsAt?: string | null;
    usageLimit?: number | null;
  },
  garage: GarageSession,
) {
  assertVouchersAllowed();
  const code = voucherCode(input.code);
  const now = new Date();
  const [row] = await getDb()
    .insert(vouchers)
    .values({
      code,
      title: input.title.trim(),
      type: input.type,
      value: input.value,
      minSpend: input.minSpend ?? 0,
      maxDiscount: input.maxDiscount ?? null,
      audience: input.audience ?? "all",
      status: input.status ?? "active",
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      usageLimit: input.usageLimit ?? null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: vouchers.code,
      set: {
        title: input.title.trim(),
        type: input.type,
        value: input.value,
        minSpend: input.minSpend ?? 0,
        maxDiscount: input.maxDiscount ?? null,
        audience: input.audience ?? "all",
        status: input.status ?? "active",
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        usageLimit: input.usageLimit ?? null,
        updatedAt: now,
      },
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: `Upsert voucher ${code}`,
    object: row.title,
    device: garage.profile.deviceLabel,
    status: row.status,
  });

  return voucherResponse(row);
}

export async function getDisplayCustomerQueue() {
  const db = getDb();
  // Limit whole active orders, not individual station tickets. A partial order
  // could otherwise look ready while a different station is still cooking.
  const active = inArray(kitchenTickets.status, ["queue", "cooking", "ready"]);
  const groupKey = sql<string>`coalesce(${kitchenTickets.orderId}::text, ${kitchenTickets.ticketNo})`;
  const recent = db.select({ key: groupKey.as("queue_key") }).from(kitchenTickets)
    .where(active).groupBy(groupKey)
    .orderBy(sql`max(${kitchenTickets.createdAt}) desc`, groupKey).limit(80);
  const rows = await db
    .select({
      ticketNo: kitchenTickets.ticketNo,
      orderNo: orders.orderNo,
      tableLabel: kitchenTickets.tableLabel,
      station: kitchenTickets.station,
      status: kitchenTickets.status,
      targetGroup: kitchenTickets.targetGroup,
      elapsed: kitchenTickets.elapsed,
      targetMinutes: kitchenTickets.targetMinutes,
      createdAt: kitchenTickets.createdAt,
    })
    .from(kitchenTickets)
    .leftJoin(orders, eq(kitchenTickets.orderId, orders.id))
    .where(and(active, inArray(groupKey, recent)))
    .orderBy(desc(kitchenTickets.createdAt), kitchenTickets.ticketNo);

  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}


function publicEtaRange(baseMinutes: number, activeCount: number) {
  const start = Math.max(5, Math.min(45, Math.round(baseMinutes)));
  const end = Math.max(start + 3, Math.min(60, start + 4 + Math.ceil(activeCount * 0.7)));
  return `${start}-${end} menit`;
}

function publicTicketPulse(rows: Array<{
  status: string;
  elapsed: number;
  targetMinutes: number;
}>, idleEta = "8-12 menit") {
  const queue = rows.filter((row) => row.status === "queue").length;
  const cooking = rows.filter((row) => row.status === "cooking").length;
  const ready = rows.filter((row) => row.status === "ready").length;
  const active = queue + cooking + ready;
  const overdue = rows.filter((row) => row.status !== "ready" && Number(row.elapsed) > Number(row.targetMinutes)).length;
  if (!active) {
    return {
      active,
      queue,
      cooking,
      ready,
      overdue,
      eta: idleEta,
    };
  }
  const weightedBase =
    rows.length > 0
      ? rows.reduce((sum, row) => sum + Number(row.targetMinutes || 10), 0) / rows.length
      : 10;
  const etaBase = weightedBase + queue * 2.4 + cooking * 1.2 + overdue * 2;

  return {
    active,
    queue,
    cooking,
    ready,
    overdue,
    eta: publicEtaRange(etaBase, active),
  };
}

function publicVisitMood(totalTables: number, availableTables: number, activeOrders: number) {
  if (!totalTables) {
    return {
      label: "Sinkron live",
      tone: "sync",
      recommendation: "Status live sedang disinkronkan. Reservasi WhatsApp tetap tersedia.",
    };
  }
  const occupancy = (totalTables - availableTables) / totalTables;
  if (availableTables <= 0 || occupancy >= 0.92) {
    return {
      label: "Full",
      tone: "full",
      recommendation: "Reservasi dulu. Takeaway lebih aman untuk saat ini.",
    };
  }
  if (occupancy >= 0.68 || activeOrders >= 12) {
    return {
      label: "Padat",
      tone: "busy",
      recommendation: "Order digital dulu atau pilih takeaway agar tidak menunggu lama.",
    };
  }
  if (occupancy >= 0.36 || activeOrders >= 5) {
    return {
      label: "Ramai santai",
      tone: "normal",
      recommendation: "Masih aman datang. Pilih meja kosong sebelum berangkat.",
    };
  }
  return {
    label: "Sepi nyaman",
    tone: "calm",
    recommendation: "Aman datang sekarang. Order digital bisa disiapkan lebih awal.",
  };
}

export async function getPublicLiveTrackingData() {
  const db = getDb();
  const [tables, ticketRows] = await Promise.all([
    getPublicTableLiveData(),
    db
      .select({
        station: kitchenTickets.station,
        status: kitchenTickets.status,
        targetGroup: kitchenTickets.targetGroup,
        elapsed: kitchenTickets.elapsed,
        targetMinutes: kitchenTickets.targetMinutes,
        channel: kitchenTickets.channel,
        createdAt: kitchenTickets.createdAt,
      })
      .from(kitchenTickets)
      .where(inArray(kitchenTickets.status, ["queue", "cooking", "ready"]))
      .orderBy(desc(kitchenTickets.createdAt))
      .limit(200),
  ]);

  const barTickets = ticketRows.filter((ticket) => {
    const station = ticket.station.toLowerCase();
    return ticket.targetGroup === "drink" || station.includes("bar");
  });
  const kitchenTicketRows = ticketRows.filter((ticket) => {
    const station = ticket.station.toLowerCase();
    return ticket.targetGroup === "food" || station.includes("food") || station.includes("dapur");
  });
  const takeawayTickets = ticketRows.filter((ticket) => {
    const channel = ticket.channel.toLowerCase();
    return channel.includes("take") || channel.includes("delivery");
  });

  const orderPulse = publicTicketPulse(ticketRows, "8-12 menit");
  const barPulse = publicTicketPulse(barTickets, "5-8 menit");
  const kitchenPulse = publicTicketPulse(kitchenTicketRows, "12-18 menit");
  const takeawayPulse = publicTicketPulse(takeawayTickets.length ? takeawayTickets : ticketRows, "8-12 menit");
  const availableTables = tables.filter((table) => table.available).length;
  const visitMood = publicVisitMood(tables.length, availableTables, orderPulse.active);
  // Event dari modul Website (bukan data karangan). Belum ada data RSVP → slot = kapasitas.
  const eventMonths = ["JAN", "FEB", "MAR", "APR", "MEI", "JUN", "JUL", "AGU", "SEP", "OKT", "NOV", "DES"];
  const events = (await getSiteEvents({ upcomingOnly: true })).slice(0, 4).map((event) => {
    const [, month, day] = event.date.split("-");
    return {
      date: `${day} ${eventMonths[Number(month) - 1] ?? ""}`.trim(),
      time: event.time,
      title: event.title,
      tag: event.tag,
      capacity: event.capacity ?? 0,
      reserved: 0,
      available: event.capacity ?? 0,
      tone: "ready" as const,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    privacy: {
      publicOnly: true,
      note: "Data pelanggan, nilai transaksi, dan detail pesanan tidak dikirim ke response publik.",
    },
    orderPulse,
    stationPulse: {
      bar: {
        ...barPulse,
        label: "Estimasi Minuman",
        unit: "minuman",
        status: barPulse.active ? "Minuman sedang disiapkan" : "Minuman siap dipesan",
      },
      kitchen: {
        ...kitchenPulse,
        label: "Estimasi Makanan",
        unit: "makanan",
        status: kitchenPulse.active ? "Makanan sedang disiapkan" : "Dapur siap memasak",
      },
    },
    takeaway: {
      ...takeawayPulse,
      label: "Takeaway ETA",
      recommendation:
        takeawayPulse.ready > 0
          ? "Ada pesanan yang sudah siap diambil. Cek nomor order sebelum datang."
          : orderPulse.active >= 12
            ? "Takeaway bisa jadi pilihan lebih praktis saat tempat sedang ramai."
            : "Pesan sekarang, ambil saat sudah siap.",
    },
    visit: {
      totalTables: tables.length,
      availableTables,
      mood: visitMood.label,
      tone: visitMood.tone,
      recommendation: visitMood.recommendation,
    },
    events,
  };
}

function printJobResponse(row: typeof printJobs.$inferSelect) {
  return {
    id: row.id,
    jobType: row.jobType,
    target: row.target,
    status: row.status,
    orderId: row.orderId,
    ticketNo: row.ticketNo,
    payload: row.payload,
    attempts: row.attempts,
    printedAt: row.printedAt?.toISOString() ?? null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getPrintJobData(params?: { status?: string }) {
  const filters = params?.status && params.status !== "all" ? [eq(printJobs.status, params.status)] : [];
  const rows = await getDb()
    .select()
    .from(printJobs)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(printJobs.createdAt))
    .limit(120);
  return rows.map(printJobResponse);
}

export async function createPrintJob(
  input: {
    jobType: string;
    target: string;
    orderId?: string;
    ticketNo?: string;
    payload: Record<string, unknown>;
  },
  garage: GarageSession,
) {
  const [row] = await getDb()
    .insert(printJobs)
    .values({
      jobType: input.jobType,
      target: input.target,
      orderId: input.orderId ?? null,
      ticketNo: input.ticketNo ?? null,
      payload: input.payload,
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: `Create print job ${row.jobType}`,
    object: row.ticketNo ?? row.orderId ?? row.id,
    device: garage.profile.deviceLabel,
    status: row.status,
  });

  return printJobResponse(row);
}

export async function updatePrintJob(
  id: string,
  input: { status: string; error?: string | null },
  garage: GarageSession,
) {
  const now = new Date();
  const [row] = await getDb()
    .update(printJobs)
    .set({
      status: input.status,
      attempts: sql`${printJobs.attempts} + 1`,
      printedAt: input.status === "printed" ? now : null,
      error: input.error ?? null,
      updatedAt: now,
    })
    .where(eq(printJobs.id, id))
    .returning();

  if (!row) return null;

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: `Update print job ${row.jobType}`,
    object: row.ticketNo ?? row.orderId ?? row.id,
    device: garage.profile.deviceLabel,
    status: row.status,
  });

  return printJobResponse(row);
}

export async function createShiftHandoverReport(
  input: { notes?: string | null },
  garage: GarageSession,
) {
  const db = getDb();
  // Sesi milik pengguna ini di outlet ini dulu; bila tidak ada, sesi terbuka
  // terbaru di OUTLET ini (dulu: sesi terbuka terbaru di outlet mana pun).
  const [openSession] = await db
    .select()
    .from(cashSessions)
    .where(and(eq(cashSessions.status, "open"), eq(cashSessions.outletId, garage.profile.outlet.id)))
    .orderBy(
      sql`case when ${cashSessions.openedBy} = ${garage.user.id} then 0 else 1 end`,
      desc(cashSessions.openedAt),
    )
    .limit(1);
  const qr = await getQrControlInsights();
  const kitchenRows = await db
    .select()
    .from(kitchenTickets)
    .where(inArray(kitchenTickets.status, ["queue", "cooking", "ready"]))
    .orderBy(desc(kitchenTickets.createdAt))
    .limit(200);
  const inventoryWarnings = await db
    .select()
    .from(inventoryItems)
    .where(or(eq(inventoryItems.status, "Low"), eq(inventoryItems.status, "Watch")))
    .limit(40);

  const lateKitchen = kitchenRows.filter((ticket) => ticket.elapsed > ticket.targetMinutes);
  const summary = {
    generatedAt: new Date().toISOString(),
    qrSummary: qr.summary,
    shiftGate: qr.shiftReport.gate,
    pendingAlerts: qr.pendingAlerts,
    lateKitchen: lateKitchen.map((ticket) => ({
      ticketNo: ticket.ticketNo,
      tableLabel: ticket.tableLabel,
      elapsed: ticket.elapsed,
      targetMinutes: ticket.targetMinutes,
    })),
    inventoryWarnings: inventoryWarnings.map((item) => ({
      sku: item.sku,
      name: item.name,
      onHand: item.onHand,
      min: item.min,
      status: item.status,
    })),
    cashSession: openSession
      ? {
          code: openSession.code,
          expectedCash: openSession.expectedCash,
          openingCash: openSession.openingCash,
          status: openSession.status,
        }
      : null,
  };

  const [row] = await db
    .insert(shiftHandoverReports)
    .values({
      cashSessionId: openSession?.id ?? null,
      outletId: garage.profile.outlet.id,
      status: qr.shiftReport.gate === "GO" && !lateKitchen.length ? "go" : "watch",
      summary,
      notes: input.notes?.trim() || null,
      createdBy: garage.user.id,
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Create shift handover report",
    object: row.id,
    device: garage.profile.deviceLabel,
    status: row.status,
    metadata: summary,
  });

  return {
    id: row.id,
    status: row.status,
    summary: row.summary,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Pengaturan tagihan yang dipakai createCustomerOrder — dikirim ke halaman
 * pesan QR supaya total yang dilihat pelanggan = total yang ditagih kasir.
 */
/**
 * Kurir online untuk delivery menu digital: "Siap antar" (online) dan yang
 * tidak sedang membawa pesanan (free). Tanpa kurir online + Pengaturan wajib →
 * Delivery tidak bisa dipilih pelanggan (PDF owner, Okt 2026).
 */
async function deliveryCouriersOnline(outletId: string) {
  const db = getDb();
  const online = await db
    .select({ userId: staffProfiles.userId })
    .from(staffProfiles)
    .where(
      and(
        eq(staffProfiles.outletId, outletId),
        eq(staffProfiles.status, "active"),
        eq(staffProfiles.workstation, "kurir"),
        eq(staffProfiles.courierAvailability, "available"),
      ),
    );
  if (!online.length) return { online: 0, free: 0 };
  const busy = await db
    .select({ courierUserId: orders.courierUserId })
    .from(orders)
    .where(
      and(
        inArray(
          orders.courierUserId,
          online.map((row) => row.userId),
        ),
        eq(orders.fulfillment, "delivery"),
        or(isNull(orders.deliveryStatus), ne(orders.deliveryStatus, "delivered")),
        notInArray(orders.status, ["rejected", "voided", "cancelled"]),
      ),
    );
  const busyIds = new Set(busy.map((row) => row.courierUserId));
  return { online: online.length, free: online.filter((row) => !busyIds.has(row.userId)).length };
}

/**
 * Titik Garage untuk hitung jarak ongkir: Pengaturan (garageLat/Lng) → bila
 * kosong, titik Geofence GPS absensi outlet. null = belum ada → ongkir flat.
 */
async function deliveryOrigin(
  outletId: string | null,
  settings: Pick<AppSettings, "garageLat" | "garageLng">,
): Promise<{ lat: number; lng: number } | null> {
  const fromSettings = validLatLng(Number(settings.garageLat), Number(settings.garageLng));
  if (fromSettings && (fromSettings.lat !== 0 || fromSettings.lng !== 0)) return fromSettings;
  const [location] = await getDb()
    .select({ lat: operationLocations.latitude, lng: operationLocations.longitude })
    .from(operationLocations)
    .where(
      and(
        eq(operationLocations.type, "presensi"),
        outletId ? or(eq(operationLocations.outletId, outletId), isNull(operationLocations.outletId)) : undefined,
      ),
    )
    .orderBy(asc(operationLocations.createdAt))
    .limit(1);
  return location ? validLatLng(location.lat, location.lng) : null;
}

function deliveryTariffFrom(settings: AppSettings) {
  return {
    baseFee: settings.deliveryFee,
    baseKm: settings.deliveryBaseKm,
    perKmFee: settings.deliveryPerKmFee,
    maxKm: settings.deliveryMaxKm,
  };
}

const NO_COURIER_MESSAGE = "Kurir sedang tidak tersedia. Silakan pilih Take away atau coba lagi nanti.";

/** Mode menu digital outlet (Menu V5) — dipakai penjaga checkout pelanggan. */
export async function getDigitalMenuMode(outletId?: string) {
  const [settingsOutlet] = await getDb()
    .select({ id: outlets.id })
    .from(outlets)
    .where(outletId ? eq(outlets.id, outletId) : eq(outlets.status, "active"))
    .orderBy(outlets.code)
    .limit(1);
  const settings = await getAppSettings(settingsOutlet?.id ?? null);
  return parseDigitalMenuMode(settings.digitalMenuMode);
}

export async function getCustomerOrderBillingSettings(outletId?: string) {
  const [settingsOutlet] = await getDb()
    .select({ id: outlets.id })
    .from(outlets)
    .where(outletId ? eq(outlets.id, outletId) : eq(outlets.status, "active"))
    .orderBy(outlets.code)
    .limit(1);
  const settings = await getAppSettings(settingsOutlet?.id ?? null);
  const couriers =
    settings.deliveryEnabled && settings.deliveryRequireOnlineCourier && settingsOutlet
      ? await deliveryCouriersOnline(settingsOutlet.id)
      : null;
  const noCourier = Boolean(couriers && couriers.online === 0);
  const digitalMenuMode = parseDigitalMenuMode(settings.digitalMenuMode);
  return {
    digitalMenuMode,
    // Menu digital V3 F2: dine-in pakai nomor meja + kode dari kasir (bukan pilih meja sendiri).
    tableAccessRequired: settings.tableAccessRequired,
    // Kode gabung meja 4 digit (bawaan mati): kartu kode di layar hasil pelanggan hanya tampil bila dinyalakan.
    tableJoinCodeRequired: settings.tableJoinCodeRequired,
    // Produk mitra boleh dipesan pelanggan (masuk kasir dulu) — server tetap memvalidasi ulang.
    partnerCustomerSelfOrder: settings.partnerCustomerSelfOrder,
    serviceChargePct: settings.serviceChargePct,
    taxPct: settings.taxPct,
    roundingMode: settings.roundingMode,
    voucherMaxDiscountPct: settings.voucherMaxDiscountPct,
    qrPromoPct: settings.qrPromoPct,
    qrPromoMaxAmount: settings.qrPromoMaxAmount,
    pointsPerThousand: settings.pointsPerThousand,
    memberPointValue: settings.memberPointValue,
    memberRedeemMaxPct: settings.memberRedeemMaxPct,
    memberRedeemMinPoints: settings.memberRedeemMinPoints,
    // Mode Daftar Pilihan: pelanggan tidak checkout sendiri → delivery (bayar QRIS dulu) ikut nonaktif.
    deliveryEnabled: settings.deliveryEnabled && !noCourier && digitalMenuMode === "self_order",
    deliveryUnavailableReason: !settings.deliveryEnabled
      ? "Delivery sedang tidak tersedia."
      : noCourier
        ? NO_COURIER_MESSAGE
        : null,
    // Semua kurir sedang mengantar → pesanan masuk antrean (tetap bisa pesan).
    deliveryCouriersBusy: Boolean(couriers && couriers.online > 0 && couriers.free === 0),
    deliveryFee: settings.deliveryFee,
    deliveryMinItems: settings.deliveryMinItems,
    deliveryAreaNote: settings.deliveryAreaNote,
    // Ongkir per km (dihitung sama persis di HP pelanggan & server).
    deliveryBaseKm: settings.deliveryBaseKm,
    deliveryPerKmFee: settings.deliveryPerKmFee,
    deliveryMaxKm: settings.deliveryMaxKm,
    deliveryMinSpend: settings.deliveryMinSpend,
    deliveryOrigin: settings.deliveryEnabled ? await deliveryOrigin(settingsOutlet?.id ?? null, settings) : null,
    garageWhatsapp: settings.garageWhatsapp,
    bankAccountsText: settings.bankAccountsText,
    unpaidOrderAutoRejectMinutes: settings.unpaidOrderAutoRejectMinutes,
  };
}

// Outlet tujuan QR order (outletId dari QR, atau outlet aktif pertama) + apakah ada shift
// kasir yang sedang buka. Dipakai createCustomerOrder (validasi) dan halaman /order
// (banner "Belum buka" sebelum pelanggan memilih menu).
async function resolveQrOutletShift(outletId?: string) {
  const db = getDb();
  const [outlet] = await db
    .select()
    .from(outlets)
    .where(outletId ? eq(outlets.id, outletId) : eq(outlets.status, "active"))
    .orderBy(outlets.code)
    .limit(1);
  if (!outlet) return { outlet: null, open: false };

  const [openShift] = await db
    .select({ id: cashSessions.id })
    .from(cashSessions)
    .where(and(eq(cashSessions.outletId, outlet.id), eq(cashSessions.status, "open")))
    .limit(1);
  return { outlet, open: Boolean(openShift) };
}

export async function getCustomerOrderingStatus(outletId?: string) {
  const { outlet, open } = await resolveQrOutletShift(outletId);
  return { open: Boolean(outlet) && open };
}

function eventCheckoutRequestKey(input: CustomerOrderInput) {
  if (!input.clientRequestKey) return null;
  if (input.eventId) return `event:${input.eventId}:${input.clientRequestKey}`;
  // "Bayar nanti" POS (S5/K2): kunci anti-dobel disimpan di order (unik di DB), bukan hanya
  // memori 60 dtk → retry setelah restart/instance lain tidak membuat bill & tiket dapur dobel.
  // Kunci sudah di-scope per user oleh route (`<userId>:<key>`).
  if (input.staffOrder) return `open-bill:${input.clientRequestKey}`;
  if (input.digitalMenu) return `digital-menu:${input.clientRequestKey}`;
  return null;
}

function eventCheckoutFingerprint(input: CustomerOrderInput) {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
    }
    return value;
  };
  const { clientRequestKey: _key, items, ...payload } = input;
  void _key;
  // Keep event-only replay compatibility; mixed carts additionally bind regular lines.
  return createHash("sha256").update(JSON.stringify(canonical({ ...payload, ...(items.length ? { items } : {}) }))).digest("hex");
}

async function replayEventCheckout(db: GarageDb | GarageTx, input: CustomerOrderInput) {
  const key = eventCheckoutRequestKey(input);
  if (!key) return null;
  const [row] = await db.select().from(orders).where(eq(orders.clientRequestKey, key)).limit(1);
  if (!row) return null;
  if (row.clientRequestFingerprint !== eventCheckoutFingerprint(input)) {
    // code: kasir POS (Bayar nanti/Paket Event) melihat pesan ini dan kuncinya tetap dipakai
    // (bukan kunci baru yang membuat bill kedua) — sama dengan IdempotencyMismatchError order POS.
    throw Object.assign(new Error("Kunci checkout sudah digunakan untuk pesanan berbeda. Muat ulang keranjang."), {
      code: "IDEMPOTENCY_MISMATCH",
    });
  }
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, row.id));
  const [payment] = await db.select().from(payments).where(eq(payments.orderId, row.id)).orderBy(desc(payments.createdAt)).limit(1);
  return {
    order: {
      ...customerOrderResponse(row, items, payment),
      invoicePdfUrl: row.invoicePdfUrl,
      invoiceWebUrl: row.invoiceTrackingToken ? invoiceWebPath(row.invoiceTrackingToken) : null,
      invoicePdfGeneratedAt: row.invoicePdfGeneratedAt?.toISOString() ?? null,
      whatsappInvoiceUrl: row.whatsappInvoiceUrl,
    },
    whatsapp: { status: row.whatsappInvoiceStatus, url: row.whatsappInvoiceUrl },
    memberCta: input.customerMode === "member"
      ? "Points member akan diproses setelah kasir menandai order paid."
      : "Daftar member, points dari order ini langsung masuk.",
    // Never reveal a newer party's current table code on an old checkout replay.
    joinCode: typeof payment?.metadata?.tableJoinCode === "string" ? payment.metadata.tableJoinCode : null,
  };
}

export async function createCustomerOrder(input: CustomerOrderInput) {
  const db = getDb();
  if (input.eventId) {
    const [event] = await db.select({ outletId: events.outletId }).from(events).where(eq(events.id, input.eventId)).limit(1);
    if (event?.outletId) {
      if (input.outletId && input.outletId !== event.outletId) throw new Error("Outlet event tidak sesuai.");
      input = { ...input, outletId: event.outletId };
    }
  }
  try {
    return await createCustomerOrderImpl(input);
  } catch (error) {
    if (!input.eventId && (input.staffOrder || input.digitalMenu) && input.clientRequestKey) {
      // Dua kiriman kunci sama berbarengan: yang kalah (unik DB) membaca bill pemenang.
      const replay = await replayEventCheckout(db, input);
      if (replay) return replay;
      throw error;
    }
    if (!input.eventId || !input.clientRequestKey || input.clientRequestKey.length < 8) throw error;
    // An earlier attempt may commit between the optimistic replay lookup and
    // quote validation. Reconcile after waiting for its event lock before a
    // definitive rejection lets the customer discard the original request key.
    // Also recover a committed order when later invoice or messaging work fails.
    return db.transaction(async tx => {
      await tx.select({ id: events.id }).from(events).where(eq(events.id, input.eventId!)).for("update");
      const replay = await replayEventCheckout(tx, input);
      if (replay) return replay;
      throw error;
    });
  }
}

async function createCustomerOrderImpl(input: CustomerOrderInput) {
  const db = getDb();
  if (input.eventItems?.length && !input.eventId) throw new Error("Event wajib dipilih untuk menu event.");
  if (input.eventId && (!input.clientRequestKey || input.clientRequestKey.length < 8)) throw new Error("Kunci checkout event wajib dikirim.");
  if (eventCheckoutRequestKey(input)) {
    const replay = await replayEventCheckout(db, input);
    if (replay) return replay;
  }
  // Menu digital V3: tanpa tunai — QRIS / Transfer saja (bayar tunai = pesan langsung ke kasir).
  if (input.digitalMenu && !input.staffOrder && !isDigitalMenuPaymentMethod(input.paymentMethod)) {
    throw Object.assign(new Error(DIGITAL_MENU_CASH_MESSAGE), { code: "DIGITAL_MENU_PAYMENT_METHOD" });
  }
  const resolveCheckout = async (executor: GarageDb | GarageTx, reserveQuota: boolean, outletId?: string) => {
    if (!input.eventId) return null;
    const resolved = await resolveEventCheckoutCart(executor, {
      eventId: input.eventId, items: input.eventItems ?? [], regularItems: input.items, outletId, reserveQuota,
    });
    return [...resolved.regularItems.map(item => ({ ...item, price: null, eventSnapshot: null })), ...resolved.eventLines];
  };
  const eventQuotedLines = await resolveCheckout(db, false, input.outletId);
  const requestedItems = eventQuotedLines ?? input.items;
  const itemIds = [...new Set(requestedItems.map((item) => item.itemId))];
  const variantRows = await db
    .select({
      itemId: menuVariants.itemId,
      variantId: menuVariants.variantId,
      variantLabel: menuVariants.label,
      price: menuVariants.price,
      itemName: menuItems.name,
      category: menuItems.category,
      stock: menuItems.stock,
      productType: menuItems.productType,
      promoActive: menuItems.promoActive,
      promoPrice: menuItems.promoPrice,
      showInDigitalMenu: menuItems.showInDigitalMenu,
    })
    .from(menuVariants)
    .innerJoin(menuItems, eq(menuVariants.itemId, menuItems.id))
    .where(and(inArray(menuVariants.itemId, itemIds), eq(menuItems.status, "active")));

  const lines = requestedItems.map((line, index) => {
    const variant = variantRows.find(
      (row) => row.itemId === line.itemId && row.variantId === line.variantId,
    );

    if (!variant) {
      throw new Error(`Menu variant not found: ${line.itemId}/${line.variantId}`);
    }
    if (!variant.showInDigitalMenu && eventQuotedLines?.[index].eventSnapshot?.kind !== "bundle" && !input.allowHiddenItems) {
      throw new Error(`${variant.itemName} tidak tersedia di menu digital. Silakan pesan ke kasir.`);
    }
    if (variant.stock === "sold_out") {
      throw new Error(`${variant.itemName} sedang habis dan tidak bisa dipesan.`);
    }

    const unitPrice = eventQuotedLines?.[index].price ?? effectiveMenuPrice(
      variant.price,
      variant.promoActive,
      variant.promoPrice,
    );
    return {
      ...line,
      ...variant,
      price: unitPrice,
      lineTotal: unitPrice * line.qty,
      eventSnapshot: eventQuotedLines?.[index].eventSnapshot ?? null,
    };
  });

  const [settingsOutlet] = await db
    .select({ id: outlets.id })
    .from(outlets)
    .where(input.outletId ? eq(outlets.id, input.outletId) : eq(outlets.status, "active"))
    .orderBy(outlets.code)
    .limit(1);
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  // Paket event = harga final: tanpa service/PB1/promo/voucher/poin (owner, Okt 2026).
  const packageSubtotal = lines.reduce((sum, line) => sum + (line.eventSnapshot?.kind === "bundle" ? line.lineTotal : 0), 0);
  const regularSubtotal = subtotal - packageSubtotal;
  const settings = await getAppSettings(settingsOutlet?.id ?? null);
  // Smart Partner Hub: pelanggan boleh memesan produk mitra (setting partnerCustomerSelfOrder, owner Nov 2026) —
  // divalidasi sama seperti pesanan staf; tiket mitra baru dibuat saat kasir menerima. Setting mati = DEC-14 lama.
  const partnerLinks = await loadPartnerLinks(db, itemIds, { heartbeatMinutes: settings.partnerHeartbeatMinutes });
  assertPartnerItemsOrderable(
    lines.map((line) => ({ itemId: line.itemId, itemName: line.itemName, productType: line.productType, stock: line.stock })),
    partnerLinks,
    {
      hubEnabled: settings.partnerHubEnabled,
      outletId: settingsOutlet?.id ?? "",
      customerSelfOrder: !input.staffOrder && !settings.partnerCustomerSelfOrder,
      serviceHours: { open: settings.partnerServiceOpen, close: settings.partnerServiceClose },
    },
  );
  const { service, tax, grossTotal, regularGrossTotal } = calculateOrderBilling({ regularSubtotal, packageSubtotal }, settings);
  // Promo QR dari Pengaturan (dulu tertanam: 10% maks Rp25.000).
  // Promo QR untuk pelanggan yang memesan sendiri — bukan pesanan yang dibuat staf (waiter).
  const promoDiscount = input.staffOrder ? 0 : qrPromoDiscount(regularSubtotal, settings);
  const voucherValidation = input.voucherCode
    ? await validateVoucher({
        code: input.voucherCode,
        subtotal: regularSubtotal,
        customerMode: input.customerMode,
        // Hanya id dari sesi member (bukan input bebas) yang membuka voucher pribadi.
        customerId: input.memberCustomerId ?? null,
      })
    : null;
  if (input.voucherCode && !voucherValidation?.valid) {
    throw new Error(voucherValidation?.message ?? "Voucher tidak valid.");
  }
  const voucherDiscountValue = voucherValidation?.valid
    ? capVoucherDiscountBySettings(voucherValidation.discount, regularSubtotal, settings)
    : 0;
  // Pakai poin: hanya member login (memberCustomerId dari sesi member, bukan input bebas).
  let pointsRedeem = { points: 0, discount: 0 };
  if (input.pointsToRedeem && input.pointsToRedeem > 0) {
    if (input.customerMode !== "member" || !input.memberCustomerId) {
      throw new Error("Login member untuk memakai poin.");
    }
    const [balanceRow] = await db
      .select({ points: customers.points })
      .from(customers)
      .where(eq(customers.id, input.memberCustomerId))
      .limit(1);
    pointsRedeem = pointsDiscountFor({
      requested: input.pointsToRedeem,
      base: Math.max(0, regularSubtotal - promoDiscount - voucherDiscountValue),
      balance: balanceRow?.points ?? 0,
      settings,
    });
  }
  const discount = Math.min(regularGrossTotal, promoDiscount + voucherDiscountValue + pointsRedeem.discount);
  const isDelivery = input.orderType === "delivery";
  const paymentMethod = input.paymentMethod?.trim() || "Cash";
  const deliveryAddress = input.deliveryAddress?.replace(/\s+/g, " ").trim() ?? "";
  if (isDelivery) {
    // Syarat delivery owner: aktif, QRIS dulu (tanpa COD), alamat, min. produk.
    if (!settings.deliveryEnabled) {
      throw new Error("Layanan delivery sedang tidak tersedia. Silakan pilih Take away.");
    }
    if (settings.deliveryRequireOnlineCourier && settingsOutlet) {
      const couriers = await deliveryCouriersOnline(settingsOutlet.id);
      if (couriers.online === 0) throw new Error(NO_COURIER_MESSAGE);
    }
    if (paymentMethod !== "QRIS") {
      throw new Error("Delivery wajib bayar QRIS terlebih dahulu (tidak menerima bayar di tempat/COD).");
    }
    if (deliveryAddress.length < 10) {
      throw new Error("Alamat pengantaran wajib diisi lengkap (jalan, nomor, patokan).");
    }
    // Minimal belanja (harga menu) — menggantikan aturan minimal produk.
    if (settings.deliveryMinSpend > 0 && subtotal < settings.deliveryMinSpend) {
      throw new Error(
        `Minimal belanja delivery Rp${settings.deliveryMinSpend.toLocaleString("id-ID")} (harga menu).`,
      );
    }
  }
  // Ongkir per km dari titik Garage (di luar service charge & pajak). Tanpa
  // lokasi pelanggan → ongkir dasar. Di luar radius → ditolak.
  let deliveryFee = 0;
  if (isDelivery) {
    const quote = deliveryQuote(
      deliveryTariffFrom(settings),
      await deliveryOrigin(settingsOutlet?.id ?? null, settings),
      validLatLng(input.customerLat, input.customerLng),
    );
    if (!quote.ok) throw new Error(quote.reason);
    deliveryFee = quote.fee;
  }
  const total = grossTotal - discount + deliveryFee;
  const orderNo = makeOrderNo();
  const invoiceNo = invoiceNoForOrder(orderNo);
  const source =
    input.source ?? (input.orderType === "dine-in" ? "qr_table" : "qr_takeaway");
  const channel = isDelivery
    ? "Delivery"
    : source === "qr_takeaway"
      ? "QR Takeaway"
      : source === "instagram"
        ? "Instagram"
        : "QR Table";
  const paymentProvider = input.paymentProvider?.trim() || null;
  const paymentReference = input.paymentReference?.trim() || null;
  const initialOrderStatus = paymentMethod === "Cash" ? "pending_cashier" : "awaiting_payment";

  const { outlet, open } = await resolveQrOutletShift(input.outletId);

  if (!outlet) {
    throw new Error("Outlet untuk QR order tidak ditemukan.");
  }

  if (!open) {
    throw new Error("Outlet belum open shift. Silakan hubungi kasir.");
  }

  let memberCustomer: typeof customers.$inferSelect | null = null;
  if (input.memberCustomerId) {
    const [row] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, input.memberCustomerId))
      .limit(1);
    memberCustomer = row ?? null;
  }

  if (input.customerMode === "member" && !memberCustomer) {
    throw new Error("Sesi member tidak valid untuk customer order.");
  }

  const guestNameTrimmed = input.guestName?.trim();
  const customerName =
    memberCustomer?.name ??
    (guestNameTrimmed && guestNameTrimmed.length > 0 ? guestNameTrimmed : "Guest Customer");
  // Guest boleh checkout TANPA nomor WhatsApp. Member tetap wajib punya phone
  // (diambil dari akun). customerPhone null = guest tanpa WA → tanpa invoice WA
  // dan tanpa record customer (kolom customers.phone NOT NULL & unique).
  const normalizedGuestPhone = input.guestPhone?.trim()
    ? normalizePhone(input.guestPhone)
    : "";
  const customerPhone: string | null =
    memberCustomer?.phone ??
    (normalizedGuestPhone.length >= 8 ? normalizedGuestPhone : null);
  if (input.customerMode === "member" && (!customerPhone || customerPhone.length < 8)) {
    throw new Error("Nomor WhatsApp member tidak valid.");
  }
  if (isDelivery && !customerPhone) {
    throw new Error("Nomor WhatsApp wajib diisi untuk delivery (konfirmasi pembayaran & pengantaran).");
  }

  // Dine-in wajib nomor meja valid & aktif; label disimpan kanonik "Meja 06" supaya
  // peta meja, rincian item & cek "belum diantar" mencocokkan label yang sama.
  let tableLabel: string;
  if (input.orderType === "dine-in") {
    const qrTableNumber = parseTableNumber(input.tableLabel ?? null);
    if (!qrTableNumber) {
      throw new Error("Nomor meja tidak dikenali. Scan ulang QR di meja atau minta bantuan kasir.");
    }
    await assertTableActive(qrTableNumber, input.outletId);
    tableLabel = tableLabelForNumber(qrTableNumber);
  } else if (isDelivery) {
    tableLabel = "Delivery";
  } else {
    tableLabel = input.tableLabel?.trim() || orderTypeToChannel(input.orderType);
  }
  const initialWhatsappInvoiceInput = customerPhone
    ? {
        phone: customerPhone,
        orderNo,
        tableLabel,
        total,
        items: lines,
      }
    : null;
  const initialWhatsappInvoiceUrl = initialWhatsappInvoiceInput
    ? makeWhatsappInvoiceUrl(initialWhatsappInvoiceInput)
    : null;

  const dineInTableNumber = input.orderType === "dine-in" ? tableNumberFromOrderLabel(tableLabel) : null;

  const created = await db.transaction(async (tx) => {
    let eventConfirmedLines = eventQuotedLines;
    if (input.eventId) {
      // Serialise event checkout with admin edits and concurrent duplicate requests.
      // Prices, schedule and optional event quota are checked inside the order transaction.
      await tx.select({ id: events.id }).from(events).where(eq(events.id, input.eventId)).for("update");
      const replay = await replayEventCheckout(tx, input);
      if (replay) return { replay };
      eventConfirmedLines = await resolveCheckout(tx, true, outlet.id);
      const signature = (entries: typeof eventQuotedLines) => JSON.stringify(entries?.map((line) => ({
        itemId: line.itemId, variantId: line.variantId, qty: line.qty, price: line.price,
        entryId: line.eventSnapshot?.entryId, entryQuantity: line.eventSnapshot?.entryQuantity,
      })));
      if (signature(eventConfirmedLines) !== signature(eventQuotedLines)) {
        throw new Error("Menu atau harga event berubah. Muat ulang keranjang sebelum checkout.");
      }
    }
    // Meja dine-in: kunci sesi meja, cek aturan pilih meja (pelanggan), lalu
    // lepas kunci "Sedang dipilih" & siapkan kode gabung untuk teman semeja.
    let joinCode: string | null = null;
    if (dineInTableNumber) {
      const state = await lockTableSession(tx, outlet.id, dineInTableNumber);
      const requireAccess = Boolean(input.digitalMenu && !input.staffOrder && settings.tableAccessRequired);
      if (requireAccess) {
        // Sesi meja dari kasir (dicek di dalam kunci baris): token harus milik meja & outlet ini, dan sesi aksesnya
        // masih sama (belum direset/dikosongkan) serta belum kedaluwarsa.
        const claims = verifyTableAccess(input.tableAccessToken ?? null, state.now);
        const session = state.session;
        const maxHours = settings.tableAccessMaxHours || DEFAULT_TABLE_ACCESS_MAX_HOURS;
        const valid =
          claims &&
          claims.outletId === outlet.id &&
          claims.tableNumber === dineInTableNumber &&
          session?.accessSessionId === claims.accessSessionId &&
          !accessSessionExpired(session.accessOpenedAt, state.now, maxHours);
        if (!valid) {
          throw new TableAccessError(
            "TABLE_ACCESS_REQUIRED",
            "Masukkan nomor meja dan kode meja dari kasir dulu sebelum memesan.",
            403,
          );
        }
      } else if (input.enforceTableClaim) {
        assertTableClaimable(
          state,
          dineInTableNumber,
          { holdToken: input.tableHoldToken, joinCode: input.tableJoinCode, customerPhone },
          { joinCodeRequired: settings.tableJoinCodeRequired },
        );
      }
      joinCode = state.session?.joinCode ?? newJoinCode();
      await tx
        .update(tableSessions)
        .set({ joinCode, heldUntil: null, heldTokenHash: null, lastStatusAt: state.now, updatedAt: state.now })
        .where(and(eq(tableSessions.outletId, outlet.id), eq(tableSessions.tableNumber, dineInTableNumber)));
    }

    const [existingByPhone] = customerPhone
      ? await tx
          .select()
          .from(customers)
          .where(eq(customers.phone, customerPhone))
          .limit(1)
      : [undefined];
    const currentCustomer = memberCustomer ?? existingByPhone ?? null;
    const lockedCustomerName = currentCustomer?.name ?? customerName;

    // Guest tanpa WA: tidak membuat/menyentuh record customer karena
    // customers.phone wajib & unik. Order tetap tercatat (nama + customerMode)
    // dengan customerId null.
    let customer: typeof customers.$inferSelect | null = currentCustomer;
    if (customerPhone) {
      const customerValues = {
        name: lockedCustomerName,
        phone: customerPhone,
        tier: memberLevelForPoints(currentCustomer?.points ?? 0),
        points: currentCustomer?.points ?? 0,
        visits: currentCustomer?.visits ?? 0,
        lastOrder: `${customerOrderSourceLabel(source)} ${orderNo}`,
        flag:
          input.customerMode === "member"
            ? currentCustomer?.flag ?? "Member aktif"
            : currentCustomer?.flag?.toLowerCase().includes("member")
              ? currentCustomer.flag
              : "QR lead",
        updatedAt: new Date(),
      };

      [customer] = currentCustomer
        ? await tx
            .update(customers)
            .set(customerValues)
            .where(eq(customers.id, currentCustomer.id))
            .returning()
        : await tx
            .insert(customers)
            .values(customerValues)
            .returning();
    }

    const queueNo = await nextDailyQueueNo(tx, outlet.id);
    const [order] = await tx
      .insert(orders)
      .values({
        orderNo,
        queueNo,
        outletId: outlet.id,
        eventId: eventConfirmedLines?.some(line => line.eventSnapshot) ? input.eventId ?? null : null,
        clientRequestKey: eventCheckoutRequestKey(input),
        clientRequestFingerprint: eventCheckoutRequestKey(input) ? eventCheckoutFingerprint(input) : null,
        customerId: customer?.id ?? null,
        tableLabel,
        channel,
        status: initialOrderStatus,
        subtotal,
        service,
        tax,
        discount,
        total,
        orderSource: source,
        customerMode: input.customerMode,
        customerName: customer?.name ?? customerName,
        customerPhone,
        customerNote: input.customerNote?.trim() || null,
        campaign: input.campaign?.trim() || null,
        fulfillment: input.orderType,
        deliveryAddress: isDelivery ? deliveryAddress : null,
        customerLat: isDelivery ? (validLatLng(input.customerLat, input.customerLng)?.lat ?? null) : null,
        customerLng: isDelivery ? (validLatLng(input.customerLat, input.customerLng)?.lng ?? null) : null,
        deliveryFee,
        deliveryStatus: null,
        whatsappInvoiceStatus: "not_sent",
        whatsappInvoiceUrl: initialWhatsappInvoiceUrl,
      })
      .returning();

    const insertedItems = await tx
      .insert(orderItems)
      .values(
        lines.map((line, index) => ({
          orderId: order.id,
          menuItemId: line.itemId,
          variantId: line.variantId,
          itemName: line.itemName,
          variantLabel: line.variantLabel,
          unitPrice: line.price,
          qty: line.qty,
          lineTotal: line.lineTotal,
          note: line.note?.trim() || null,
          eventSnapshot: eventConfirmedLines?.[index].eventSnapshot ?? null,
        })),
      )
      .returning();

    const [paymentIntent] = await tx
      .insert(payments)
      .values({
        orderId: order.id,
        method: paymentMethod,
        amount: total,
        status: "pending",
        metadata: {
          provider: paymentProvider,
          reference: paymentReference,
          source: "customer_qr",
          // "Bayar nanti" dari kasir: metode belum dipilih pelanggan (kolom method wajib diisi → "Cash" placeholder).
          // Penjualan QRIS offline: metodenya sudah pasti QRIS (bukan placeholder) dan wajib dicek mutasinya.
          ...(input.staffOrder && !input.offline ? { staffOrder: true } : {}),
          ...(input.digitalMenu && !input.staffOrder ? { digitalMenu: true } : {}),
          ...(input.offline
            ? {
                offlineSale: true,
                offlineNo: input.offline.offlineNo,
                offlineSoldAt: input.offline.soldAt,
                ...(/qris/i.test(paymentMethod) ? { qrisVerification: "needs_mutation_check" } : {}),
              }
            : {}),
          tableJoinCode: joinCode,
          orderType: input.orderType,
          invoiceNo,
          invoiceStatus: "pending",
          cashFlowStatus:
            paymentMethod === "Cash" && input.orderType === "dine-in"
              ? "waiting_customer_cash"
              : null,
        },
      })
      .returning();

    if (voucherValidation?.valid) {
      const [voucher] = await tx
        .select()
        .from(vouchers)
        .where(eq(vouchers.code, voucherValidation.code))
        .limit(1);

      if (voucher) {
        await tx.insert(voucherRedemptions).values({
          voucherId: voucher.id,
          orderId: order.id,
          customerId: customer?.id ?? null,
          customerPhone,
          discount: voucherDiscountValue,
        });
        const [claimed] = await tx
          .update(vouchers)
          .set({
            usedCount: sql`${vouchers.usedCount} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(vouchers.id, voucher.id),
              or(isNull(vouchers.usageLimit), lt(vouchers.usedCount, vouchers.usageLimit)),
            ),
          )
          .returning({ id: vouchers.id });
        if (!claimed) throw new Error("Kuota voucher habis.");
      }
    }

    if (pointsRedeem.points > 0 && input.memberCustomerId) {
      await redeemPointsForOrder(tx, {
        customerId: input.memberCustomerId,
        orderId: order.id,
        points: pointsRedeem.points,
        discount: pointsRedeem.discount,
        source: "QR",
      });
    }

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: customerPhone ? `${customerName} / ${customerPhone}` : customerName,
      action: `Create QR order ${orderNo}`,
      object: tableLabel,
      device: "Customer QR",
      status: initialOrderStatus,
      metadata: {
        orderId: order.id,
        source,
        eventId: input.eventId ?? null,
        customerMode: input.customerMode,
        campaign: input.campaign ?? null,
        paymentMethod,
        paymentProvider,
        paymentReference,
        invoiceNo,
        invoiceStatus: "pending",
        promoDiscount,
        voucherCode: voucherValidation?.valid ? voucherValidation.code : null,
        voucherDiscount: voucherDiscountValue,
        pointsRedeemed: pointsRedeem.points,
        pointsDiscount: pointsRedeem.discount,
      },
    });

    return {
      orderRow: order,
      itemRows: insertedItems,
      paymentRow: paymentIntent,
      order: customerOrderResponse(order, insertedItems, paymentIntent),
      whatsapp: {
        status: order.whatsappInvoiceStatus,
        url: order.whatsappInvoiceUrl,
      },
      memberCta:
        input.customerMode === "member"
          ? "Points member akan diproses setelah kasir menandai order paid."
          : "Daftar member, points dari order ini langsung masuk.",
      joinCode,
    };
  });

  if ("replay" in created) {
    if (!created.replay) throw new Error("Hasil pengulangan checkout tidak tersedia.");
    return created.replay;
  }
  const trackingToken = created.orderRow.invoiceTrackingToken ?? makeInvoiceTrackingToken();
  const invoiceWhatsappInput = initialWhatsappInvoiceInput
    ? {
        ...initialWhatsappInvoiceInput,
        invoiceUrl: invoiceWebUrl(trackingToken),
      }
    : null;
  const invoiceWhatsappUrl = invoiceWhatsappInput
    ? makeWhatsappInvoiceUrl(invoiceWhatsappInput)
    : null;

  await db
    .update(orders)
    .set({
      invoiceTrackingToken: trackingToken,
      whatsappInvoiceUrl: invoiceWhatsappUrl,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, created.order.id));

  // Pusat notifikasi: kasir di modul mana pun tahu ada order QR baru.
  if (!input.skipCashierNotify) {
    const payFirst = created.order.fulfillment === "takeaway" || created.order.fulfillment === "delivery";
    const typeLabel =
      created.order.fulfillment === "delivery" ? "Delivery" : created.order.fulfillment === "takeaway" ? "Take away" : created.order.tableLabel;
    await notifyStaff({
      outletId: outlet.id,
      audience: "cashier",
      kind: "qr_new",
      severity: payFirst ? "urgent" : "warning",
      title: `Order baru ${created.order.orderNo} · ${typeLabel}`,
      // Order menu digital selalu Pending saat dibuat: QRIS yang dipilih/ditampilkan
      // pelanggan BUKAN berarti lunas (V2, nol "pembayaran sukses" palsu).
      body: `${created.order.customerName ?? "Pelanggan"} · ${paymentNoticeLabel(created.order.paymentMethod, "pending")}${
        payFirst ? " · cek pembayaran dulu" : ""
      }`,
      url: "/os?module=pos&qr=1",
      orderId: created.order.id,
      dedupKey: `qr_new:${created.order.id}`,
    }).catch(() => null);
  }

  // Tautkan chat customer ke order ini (kalau ada) supaya update status order
  // otomatis muncul sebagai system message di chat.
  if (input.chatToken && input.chatToken.trim().length >= 12) {
    try {
      await linkChatThreadToOrder(input.chatToken.trim(), created.order.id, created.order.orderNo);
    } catch {
      /* non-blocking: chat thread tidak harus ada */
    }
  }

  const baseResponse = {
    order: {
      ...created.order,
      invoicePdfUrl: null,
      invoiceWebUrl: invoiceWebPath(trackingToken),
      invoicePdfGeneratedAt: null,
      whatsappInvoiceUrl: invoiceWhatsappUrl,
    },
    whatsapp: {
      status: created.whatsapp.status,
      url: invoiceWhatsappUrl,
    },
    memberCta: created.memberCta,
    // Kode gabung meja (dine-in) — ditunjukkan ke pelanggan untuk teman semeja.
    joinCode: created.joinCode,
  };

  // Guest tanpa nomor WA: tidak ada invoice WhatsApp untuk dikirim.
  if (!invoiceWhatsappInput) {
    return baseResponse;
  }
  const whatsappDelivery = await sendWhatsappCloudInvoice(invoiceWhatsappInput);
  if (whatsappDelivery.status === "not_sent") {
    return baseResponse;
  }

  await db
    .update(orders)
    .set({
      whatsappInvoiceStatus: whatsappDelivery.status,
      whatsappInvoiceUrl: whatsappDelivery.url,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, created.order.id));

  await db.insert(auditLogs).values({
    time: nowTimeLabel(),
    actor: "System / WhatsApp",
    action: `WhatsApp invoice ${whatsappDelivery.status} ${orderNo}`,
    object: tableLabel,
    device: "WhatsApp Hybrid",
    status: whatsappDelivery.status,
    metadata: {
      orderId: created.order.id,
      provider: whatsappDelivery.provider,
      error: whatsappDelivery.error ?? null,
    },
  });

  return {
    ...baseResponse,
    order: {
      ...baseResponse.order,
      whatsappInvoiceStatus: whatsappDelivery.status,
      whatsappInvoiceUrl: whatsappDelivery.url,
    },
    whatsapp: {
      status: whatsappDelivery.status,
      url: whatsappDelivery.url,
    },
  };
}

async function updateCustomerOrderStatusImpl(
  id: string,
  input: CustomerOrderActionInput,
  garage: GarageSession,
  // openBill: "Bayar nanti" dari POS — kasir sendiri yang menahan tagihan, jadi
  // take away boleh diterima sebelum lunas (internal, tidak lewat route status).
  options: { openBill?: boolean; adminConfirm?: boolean } = {},
) {
  // Target SLA tiket baru dibaca SEBELUM transaksi (PGlite satu koneksi).
  const outletSettings = await getAppSettings(garage.profile.outlet.id);
  const productionTargets = productionTargetsFrom(outletSettings);
  const db = getDb();
  let deliveryTransitionChanged = false;
  const result = await db.transaction(async (tx) => {
    // FOR UPDATE: dua kasir/klik ganda "Terima"/"Lunas" diserialkan pada baris
    // order; permintaan kedua membaca status terbaru lalu jatuh ke cabang
    // idempoten di bawah (tanpa tiket, stok, pembayaran, atau kas ganda).
    const [order] = await tx.select().from(orders).where(eq(orders.id, id)).limit(1).for("update");
    // adminConfirm: Owner/Manajer melunasi ulang order POS yang pelunasannya dibatalkan.
    const adminPosConfirm = options.adminConfirm && input.action === "paid" && order?.orderSource === "pos";
    if (!order || (!customerOrderSources.includes(order.orderSource) && !adminPosConfirm)) {
      return null;
    }
    // Kasir hanya boleh memproses pesanan outlet-nya sendiri.
    if (order.outletId && order.outletId !== garage.profile.outlet.id) {
      return null;
    }

    // Legacy delivery rows have no outlet ID: use the same default-outlet
    // boundary as courier operations, before idempotent responses expose data.
    if (order.fulfillment === "delivery" && !order.outletId) {
      const [scoped] = await tx.select({ id: orders.id }).from(orders)
        .where(and(eq(orders.id, order.id), await deliveryOutletScope(garage, tx))).limit(1);
      if (!scoped) return null;
    }

    const itemRows = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));

    if (
      (input.action === "accept" && order.status === "accepted") ||
      (input.action === "paid" && order.status === "paid") ||
      (input.action === "request_bill" && order.status === "awaiting_payment")
    ) {
      const existingTickets = await tx
        .select()
        .from(kitchenTickets)
        .where(eq(kitchenTickets.orderId, order.id));
      const [latestPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt))
        .limit(1);

      return {
        order: customerOrderResponse(order, itemRows, latestPayment),
        ticketNos: existingTickets.map((ticket) => ticket.ticketNo),
      };
    }

    const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
    const now = new Date();
    const cashierActionStatuses = ["pending_cashier", "awaiting_payment"];
    const payFirst = order.fulfillment === "takeaway" || order.fulfillment === "delivery";

    // Status pengantaran (dikelola tim Garage) — hanya order delivery yang lunas.
    if (input.action === "delivery_status") {
      if (order.fulfillment !== "delivery") {
        throw new Error("Status pengantaran hanya untuk order delivery.");
      }
      if (order.status !== "paid") {
        throw new Error("Order delivery harus lunas sebelum diantar.");
      }
      const next = input.deliveryStatus;
      if (!next || !DELIVERY_STATUSES.includes(next)) {
        throw new Error("Status pengantaran tidak dikenal.");
      }
      const { order: updated, changed } = await transitionDeliveryInTx(tx, order, next, garage.user.name);
      deliveryTransitionChanged = changed;
      const [latestPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt))
        .limit(1);
      if (changed) await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor,
        action: `Delivery status ${order.orderNo}`,
        object: order.deliveryAddress ?? order.tableLabel,
        device: garage.profile.deviceLabel,
        status: next,
        metadata: { orderId: order.id, from: order.deliveryStatus, to: next },
      });
      return { order: customerOrderResponse(updated, itemRows, latestPayment), ticketNos: [] as string[] };
    }

    // Menu digital V3 (Owner 30 Nov 2026): tidak lunas terverifikasi = tidak diproduksi. Order bertanda `digitalMenu`
    // hanya ke Bar/Dapur lewat `paid` (Final Bayar); terima/open bill/cash waiter ditolak, termasuk dine-in.
    if (input.action !== "paid" && input.action !== "reject") {
      const [firstPayment] = await tx
        .select({ metadata: payments.metadata })
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(asc(payments.createdAt))
        .limit(1);
      const blocked = digitalMenuActionBlock(options.openBill ? "accept" : input.action, firstPayment?.metadata);
      if (blocked) throw Object.assign(new Error(blocked), { code: "DIGITAL_MENU_PAYMENT_REQUIRED" });
    }

    // Take away & delivery: WAJIB lunas dulu baru pesanan dibuat (keputusan owner).
    if (input.action === "accept" && payFirst && !options.openBill) {
      throw new Error(
        "Pesanan take away/delivery wajib lunas dulu. Gunakan Terima Pembayaran setelah pembayaran dicek.",
      );
    }
    const paidActionStatuses = [...cashierActionStatuses, "accepted"];
    const waiterCashActionStatuses = [...cashierActionStatuses, "accepted"];
    const waiterBillActionStatuses = ["accepted", "awaiting_payment"];

    if (
      (input.action === "waiter_cash_received" ||
        input.action === "waiter_cash_deposited") &&
      !isWaiterRole(garage.profile.role)
    ) {
      throw new Error("Hanya waiter yang boleh mencatat atau menyetor cash meja.");
    }

    if (input.action === "paid" && !canConfirmCustomerPayment(garage.profile.role)) {
      throw new Error("Waiter tidak boleh menjadikan cash meja langsung lunas. Setor ke kasir dulu.");
    }

    // Minta/siapkan bill: waiter (minta ke kasir) atau kasir/manajer/owner
    // (siapkan bill dari detail meja POS) → order jadi menunggu bayar.
    if (
      input.action === "request_bill" &&
      !isWaiterRole(garage.profile.role) &&
      !canConfirmCustomerPayment(garage.profile.role)
    ) {
      throw new Error("Role ini tidak boleh menyiapkan bill meja.");
    }

    if (input.action === "reject" && !cashierActionStatuses.includes(order.status)) {
      throw new Error("Order sudah diproses dan tidak bisa ditolak ulang.");
    }

    // Kasir/waiter tidak boleh membatalkan penjualan (owner, Okt 2026): tolak
    // hanya untuk pesanan yang belum diproses Bar/Dapur. Yang sudah diproses →
    // Ajukan Batal (approval Manajer/Owner).
    if (input.action === "reject" && garage.profile.role !== "Owner" && garage.profile.role !== "Manajer") {
      const [existingTicket] = await tx
        .select({ id: kitchenTickets.id })
        .from(kitchenTickets)
        .where(and(eq(kitchenTickets.orderId, order.id), ne(kitchenTickets.status, "cancelled")))
        .limit(1);
      if (existingTicket) {
        throw new Error("Pesanan sudah diproses Bar/Dapur. Kasir tidak bisa membatalkan — gunakan Ajukan Batal ke Manajer/Owner.");
      }
    }

    if (input.action === "accept" && !cashierActionStatuses.includes(order.status)) {
      throw new Error("Order sudah diproses dan tidak bisa di-accept ulang.");
    }

    if (
      input.action === "paid" &&
      order.fulfillment === "delivery" &&
      input.paymentMethod &&
      input.paymentMethod !== "QRIS"
    ) {
      throw new Error("Delivery hanya menerima pembayaran QRIS.");
    }

    if (input.action === "paid" && !paidActionStatuses.includes(order.status)) {
      throw new Error(
        order.status === "paid"
          ? "Order sudah dibayar dan tidak bisa diproses ulang."
          : "Order tidak bisa ditandai paid dari status saat ini.",
      );
    }

    let cashierOpenSession: { id: string } | null = null;
    if (input.action === "accept" || input.action === "paid") {
      const [session] = await tx
        .select({ id: cashSessions.id })
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.status, "open"),
            eq(cashSessions.outletId, garage.profile.outlet.id),
            eq(cashSessions.openedBy, garage.user.id),
          ),
        )
        .limit(1)
        .for("no key update");
      cashierOpenSession = session ?? null;
      // Owner/Manajer mengonfirmasi QRIS/Transfer dari Riwayat Penjualan tanpa shift:
      // tidak ada uang laci yang bergerak. Tunai tetap wajib shift (masuk laci).
      const adminNonCash =
        options.adminConfirm && input.action === "paid" && !isCashMethod(input.paymentMethod ?? "Cash");
      // Owner tanpa shift: terima pesanan / Bayar nanti (belum ada uang) dan pelunasan NON-tunai boleh.
      // Metode diambil seperti saat pelunasan (input → pembayaran terakhir → Cash).
      let ownerNoShift = false;
      if (!cashierOpenSession && !adminNonCash && garage.profile.role === "Owner") {
        const [ownerLatestPayment] = input.paymentMethod?.trim()
          ? []
          : await tx.select({ method: payments.method }).from(payments).where(eq(payments.orderId, order.id)).orderBy(desc(payments.createdAt)).limit(1);
        const ownerMethod = input.paymentMethod?.trim() || ownerLatestPayment?.method || "Cash";
        ownerNoShift = input.action === "accept" || !isCashMethod(ownerMethod);
      }
      if (!cashierOpenSession && !adminNonCash && !ownerNoShift) {
        throw new Error(
          options.adminConfirm
            ? "Pelunasan TUNAI wajib dari shift yang sedang buka (uang masuk laci). Untuk QRIS/Transfer tidak perlu shift."
            : "Open shift wajib dilakukan sebelum proses order QR.",
        );
      }
    }

    if (
      (input.action === "waiter_cash_received" ||
        input.action === "waiter_cash_deposited") &&
      !waiterCashActionStatuses.includes(order.status)
    ) {
      throw new Error("Cash meja hanya bisa diproses dari order yang masih aktif.");
    }

    if (input.action === "request_bill" && !waiterBillActionStatuses.includes(order.status)) {
      throw new Error("Bill hanya bisa diminta untuk order meja yang sudah aktif.");
    }

    if (input.action === "whatsapp_sent") {
      if (order.status === "rejected") {
        throw new Error("Invoice WhatsApp tidak bisa dikirim untuk order yang ditolak.");
      }

      const [updated] = await tx
        .update(orders)
        .set({
          whatsappInvoiceStatus: "sent",
          updatedAt: now,
        })
        .where(eq(orders.id, order.id))
        .returning();

      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor,
        action: `Mark WhatsApp invoice sent ${order.orderNo}`,
        object: order.tableLabel,
        device: garage.profile.deviceLabel,
        status: "recorded",
        metadata: { orderId: order.id },
      });

      return { order: customerOrderResponse(updated, itemRows), ticketNos: [] as string[] };
    }

    if (input.action === "request_bill") {
      const [updated] = await tx
        .update(orders)
        .set({
          status: "awaiting_payment",
          updatedAt: now,
        })
        .where(eq(orders.id, order.id))
        .returning();

      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor,
        action: `Waiter request bill ${order.orderNo}`,
        object: order.tableLabel,
        device: garage.profile.deviceLabel,
        status: "awaiting_payment",
        metadata: {
          orderId: order.id,
          note: input.paymentNote?.trim() || null,
        },
      });

      // Order non-meja (Take away / tanpa nomor) tidak punya sesi meja.
      const tableNumber = tableNumberFromOrderLabel(order.tableLabel);
      if (tableNumber) await tx
        .insert(tableSessions)
        .values({
          outletId: order.outletId ?? garage.profile.outlet.id,
          tableNumber,
          tableLabel: tableLabelForNumber(tableNumber),
          status: "awaiting_payment",
          currentOrderId: order.id,
          needsCleaning: false,
          lastStatusAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [tableSessions.outletId, tableSessions.tableNumber],
          set: {
            tableLabel: tableLabelForNumber(tableNumber),
            status: "awaiting_payment",
            currentOrderId: order.id,
            needsCleaning: false,
            lastStatusAt: now,
            updatedAt: now,
          },
        });

      return { order: customerOrderResponse(updated, itemRows), ticketNos: [] as string[] };
    }

    if (input.action === "reject") {
      if (order.eventId && !order.acceptedAt) await releaseEventQuotaForOrder(tx, order.id);
      // Order non-tunai bisa ditolak dari "awaiting_payment" SETELAH diterima dapur
      // (accept → minta bill). Saat itu stok sudah dipotong & tiket produksi jalan:
      // kembalikan stok (juga ke WMS) dan batalkan tiket yang belum diantar, sama
      // dengan void. Dicatat sebagai "Refund <orderNo> …" supaya void berikutnya
      // tidak mengembalikan dua kali.
      const rejectReason = input.reason?.trim() || "Ditolak kasir";
      // Poin member yang dipakai di order ini dikembalikan utuh.
      await returnPointsForOrder(tx, order.id, { ratio: 1 });
      const deductedForReject = await sumMovementsBySku(tx, "recipe_deduct", outletDeductNote(order.orderNo));
      const refundedBeforeReject = await sumMovementsBySku(tx, "refund_reverse", outletRefundNote(order.orderNo));
      for (const [sku, qty] of deductedForReject) {
        const restoreQty = Number((qty - (refundedBeforeReject.get(sku) ?? 0)).toFixed(4));
        if (restoreQty <= 0) continue;
        await restoreOutletStock(tx, {
          sku,
          qty: restoreQty,
          outletId: order.outletId ?? garage.profile.outlet.id,
          type: "refund_reverse",
          note: `Refund ${order.orderNo} (order ditolak): ${rejectReason}`,
          movementLabel: `Tolak ${order.orderNo}: stok dikembalikan`,
          actor,
          now,
          saleOrderNo: order.orderNo,
        });
      }
      await cancelProductionForOrder(tx, order.id, `Order ditolak: ${rejectReason}`, now);

      const [updated] = await tx
        .update(orders)
        .set({
          status: "rejected",
          // Tolak otomatis (sistem) tidak punya user → null.
          rejectedBy: garage.user.id || null,
          rejectedAt: now,
          rejectionReason: input.reason?.trim() || "Ditolak kasir",
          updatedAt: now,
        })
        .where(eq(orders.id, order.id))
        .returning();

      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor,
        action: `Reject QR order ${order.orderNo}`,
        object: order.tableLabel,
        device: garage.profile.deviceLabel,
        status: "rejected",
        metadata: { orderId: order.id, reason: input.reason ?? null },
      });

      // Order non-meja (Take away / tanpa nomor) tidak punya sesi meja.
      const tableNumber = tableNumberFromOrderLabel(order.tableLabel);
      if (tableNumber) await tx
        .insert(tableSessions)
        .values({
          outletId: order.outletId ?? garage.profile.outlet.id,
          tableNumber,
          tableLabel: tableLabelForNumber(tableNumber),
          status: "rejected",
          currentOrderId: order.id,
          needsCleaning: false,
          lastStatusAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [tableSessions.outletId, tableSessions.tableNumber],
          set: {
            tableLabel: tableLabelForNumber(tableNumber),
            status: "rejected",
            currentOrderId: order.id,
            needsCleaning: false,
            lastStatusAt: now,
            updatedAt: now,
          },
        });

      return { order: customerOrderResponse(updated, itemRows), ticketNos: [] as string[] };
    }

    const existingTickets = await tx
      .select()
      .from(kitchenTickets)
      .where(eq(kitchenTickets.orderId, order.id));
    let ticketNos = existingTickets.map((ticket) => ticket.ticketNo);
    // Bill pisahan dari order yang sudah diterima dapur: tiket & potong stok
    // sudah tercatat di order induk — jangan dibuat ulang.
    const inheritsKitchen = Boolean(await inheritedLedgerOf(tx, order));

    if (!existingTickets.length && !inheritsKitchen) {
      const menuRows = await tx
        .select({
          id: orderItems.id,
          menuItemId: orderItems.menuItemId,
          variantId: orderItems.variantId,
          itemName: orderItems.itemName,
          variantLabel: orderItems.variantLabel,
          qty: orderItems.qty,
          note: orderItems.note,
          eventSnapshot: orderItems.eventSnapshot,
          category: menuItems.category,
          station: menuItems.station,
          batchEligible: menuItems.batchEligible,
          prep: menuItems.prep,
          unitPrice: orderItems.unitPrice,
        })
        .from(orderItems)
        .leftJoin(menuItems, eq(orderItems.menuItemId, menuItems.id))
        .where(eq(orderItems.orderId, order.id));
      // Catatan per-item pelanggan ikut ke tiket & porsi produksi.
      const ticketDrafts = productionTicketDrafts(
        menuRows.map((line) => ({ ...line, category: line.category ?? "Makanan", packageName: orderItemPackage(line.eventSnapshot)?.entryName ?? null })),
        productionTargets,
      );

      const insertedTickets = ticketDrafts.length === 0 ? [] : await tx
        .insert(kitchenTickets)
        .values(
          ticketDrafts.map((ticket) => ({
            ticketNo: ticket.ticketNo,
            orderId: order.id,
            tableLabel: order.tableLabel,
            channel: order.channel,
            station: ticket.station,
            status: "queue",
            elapsed: 0,
            priority: "normal",
            targetMinutes: ticket.targetMinutes,
            targetGroup: ticket.targetGroup,
            items: ticket.items,
            itemNotes: ticket.itemNotes,
            customerName: order.customerName,
            orderNo: order.orderNo,
          })),
        )
        .returning();
      await insertProductionTicketItems(tx, {
        order,
        tickets: insertedTickets,
        lines: menuRows,
        menuInfo: new Map(
          menuRows
            .filter((row): row is typeof row & { menuItemId: string } => Boolean(row.menuItemId))
            .map((row) => [
              row.menuItemId,
              {
                station: row.station,
                category: row.category,
                batchEligible: row.batchEligible ?? true,
              },
            ]),
        ),
      });
      // Smart Partner Hub: produk mitra → tiket station "Mitra" per mitra + snapshot HPP (idempoten).
      // Cek ulang saat kasir menerima: produk bisa sudah Habis / mitra dinonaktifkan sejak pelanggan memesan.
      const partnerLinks = await loadPartnerLinks(tx, menuRows.map((row) => row.menuItemId ?? ""), {
        heartbeatMinutes: outletSettings.partnerHeartbeatMinutes,
      });
      if (partnerLinks.size) {
        const partnerMenuIds = menuRows.map((row) => row.menuItemId).filter((id): id is string => Boolean(id && partnerLinks.has(id)));
        const stockRows = partnerMenuIds.length
          ? await tx.select({ id: menuItems.id, stock: menuItems.stock }).from(menuItems).where(inArray(menuItems.id, partnerMenuIds))
          : [];
        const stockById = new Map(stockRows.map((row) => [row.id, row.stock]));
        // Hanya blokir keras + Habis. Jeda/Tutup/offline tidak menolak: tiket tetap masuk Portal Mitra, mitra yang memutuskan.
        assertPartnerItemsOrderable(
          menuRows
            .filter((row) => row.menuItemId && partnerLinks.has(row.menuItemId))
            .map((row) => ({ itemId: row.menuItemId!, itemName: row.itemName, productType: "partner", stock: stockById.get(row.menuItemId!) ?? null })),
          partnerLinks,
          {
            hubEnabled: outletSettings.partnerHubEnabled,
            outletId: order.outletId ?? garage.profile.outlet.id,
            // Jam layanan dicek terhadap waktu pelanggan memesan: pesanan 22.29 tetap sah walau diterima 22.32.
            serviceHours: { open: outletSettings.partnerServiceOpen, close: outletSettings.partnerServiceClose },
            at: order.createdAt,
          },
        );
      }
      const partnerTickets = await createPartnerTicketsForOrder(tx, {
        order: { id: order.id, orderNo: order.orderNo, tableLabel: order.tableLabel, customerName: order.customerName, outletId: order.outletId ?? garage.profile.outlet.id, channel: order.channel },
        lines: menuRows,
        links: partnerLinks,
        targetMinutes: outletSettings.partnerSlaEscalateMinutes + 10,
      });
      ticketNos = [...insertedTickets.map((ticket) => ticket.ticketNo), ...partnerTickets.map((ticket) => ticket.ticketNo)];
    }

    const existingStockAudit = await tx
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.action, `Recipe stock deducted ${order.orderNo}`))
      .limit(1);

    if (!existingStockAudit.length && !inheritsKitchen) {
      const recipeRows = await tx
        .select({
          itemName: orderItems.itemName,
          orderQty: orderItems.qty,
          recipeQty: menuRecipes.qty,
          recipeUnit: menuRecipes.unit,
          recipeWastePct: menuRecipes.wastePct,
          inventorySku: menuRecipes.inventorySku,
          inventoryName: inventoryItems.name,
          inventoryMin: inventoryItems.min,
          inventoryUnit: inventoryItems.unit,
        })
        .from(orderItems)
        .innerJoin(
          menuRecipes,
          and(
            eq(orderItems.menuItemId, menuRecipes.menuItemId),
            eq(menuRecipes.status, "active"),
            or(eq(menuRecipes.variantId, orderItems.variantId), eq(menuRecipes.variantId, "all")),
          ),
        )
        .leftJoin(inventoryItems, eq(menuRecipes.inventorySku, inventoryItems.sku))
        .where(eq(orderItems.orderId, order.id));

      const stockWarnings: Array<{ sku: string | null; name: string; message: string }> = [];
      for (const recipe of recipeRows) {
        if (!recipe.inventorySku) {
          stockWarnings.push({
            sku: null,
            name: recipe.itemName,
            message: "Resep tidak punya SKU bahan.",
          });
          continue;
        }

        const outletStock = await ensureLocationStock(tx, {
          sku: recipe.inventorySku,
          locationType: "outlet",
          locationKey: outletLocationKey(order.outletId ?? garage.profile.outlet.id),
          outletId: order.outletId ?? garage.profile.outlet.id,
          min: recipe.inventoryMin ?? 0,
          movement: "Outlet stock initialized",
        });
        // % susut resep ikut dipotong — sama dengan order kasir & HPP laporan
        // keuangan (dulu order QR/waiter tanpa susut → pemakaian tercatat kurang).
        const deductQty = Number(
          (recipe.recipeQty * recipe.orderQty * (1 + (recipe.recipeWastePct ?? 0) / 100)).toFixed(3),
        );
        const nextOnHand = Number((outletStock.onHand - deductQty).toFixed(4));
        if (nextOnHand < outletStock.min) {
          stockWarnings.push({
            sku: recipe.inventorySku,
            name: recipe.inventoryName ?? recipe.itemName,
            message: `Stok outlet setelah order di bawah minimum (${nextOnHand} ${recipe.recipeUnit}).`,
          });
        }

        // Potong RELATIF (onHand − qty) di DB: dua penjualan bersamaan dengan bahan sama
        // tidak saling menimpa nilai absolut (S7). Status dihitung dari hasil terbaru.
        const [deducted] = await tx
          .update(inventoryLocationStocks)
          .set({
            onHand: sql`round((${inventoryLocationStocks.onHand} - ${deductQty})::numeric, 4)::real`,
            movement: `Auto deduct ${order.orderNo}`,
            updatedAt: now,
          })
          .where(eq(inventoryLocationStocks.id, outletStock.id))
          .returning({ onHand: inventoryLocationStocks.onHand });
        await tx
          .update(inventoryLocationStocks)
          .set({ status: inventoryStatusFor(deducted?.onHand ?? nextOnHand, outletStock.min) })
          .where(eq(inventoryLocationStocks.id, outletStock.id));
        await tx.insert(stockMovements).values({
          itemSku: recipe.inventorySku,
          type: "recipe_deduct",
          note: `${order.orderNo} ${recipe.orderQty}x ${recipe.itemName} outlet ${order.outletId ?? garage.profile.outlet.id}`,
          qty: -deductQty,
          actor,
        });
        // Stok fisik tunggal = WMS: bahan yang dikelola WMS ikut terpotong di gudang.
        const wmsResult = await consumeSaleStockInWms(tx, recipe.inventorySku, deductQty, order.orderNo, garage.user.id, recipe.inventoryUnit, recipe.recipeUnit);
        if (wmsResult.shortage > 0) {
          stockWarnings.push({
            sku: recipe.inventorySku,
            name: recipe.inventoryName ?? recipe.itemName,
            message: `Terjual melebihi stok gudang tercatat (kurang ${wmsResult.shortage} ${recipe.recipeUnit}) — cek receiving/opname.`,
          });
        }
      }

      if (recipeRows.length) {
        await tx.insert(auditLogs).values({
          time: nowTimeLabel(),
          actor,
          action: `Recipe stock deducted ${order.orderNo}`,
          object: order.tableLabel,
          device: garage.profile.deviceLabel,
          status: stockWarnings.length ? "warning" : "recorded",
          metadata: {
            orderId: order.id,
            recipeLines: recipeRows.length,
            warnings: stockWarnings,
          },
        });
      }
    }

    if (input.action === "waiter_cash_received" || input.action === "waiter_cash_deposited") {
      const existingPayments = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));
      const payment = existingPayments[0];
      const method = input.paymentMethod?.trim() || payment?.method || "Cash";

      if (method !== "Cash") {
        throw new Error("Setoran waiter hanya untuk pembayaran Cash meja.");
      }

      if (input.action === "waiter_cash_received") {
        const cashReceived = input.cashReceived ?? 0;
        if (cashReceived < order.total) {
          throw new Error("Nominal cash dari customer belum cukup.");
        }

        const metadata = {
          ...(payment?.metadata ?? {}),
          provider: null,
          reference: input.paymentReference?.trim() || null,
          source: "customer_qr",
          cashFlowStatus: "held_by_waiter",
          waiterReceivedBy: garage.user.id,
          waiterReceivedByName: garage.user.name,
          waiterReceivedAt: now.toISOString(),
          cashReceived,
          change: Math.max(0, cashReceived - order.total),
          paymentNote: input.paymentNote?.trim() || null,
          invoiceNo:
            typeof payment?.metadata.invoiceNo === "string"
              ? payment.metadata.invoiceNo
              : invoiceNoForOrder(order.orderNo),
          invoiceStatus: "pending",
        };

        if (payment) {
          await tx
            .update(payments)
            .set({ method: "Cash", status: "pending", metadata })
            .where(eq(payments.id, payment.id));
        } else {
          await tx.insert(payments).values({
            orderId: order.id,
            method: "Cash",
            amount: order.total,
            status: "pending",
            metadata,
          });
        }
      }

      if (input.action === "waiter_cash_deposited") {
        if (!payment) {
          throw new Error("Payment intent cash meja belum tercatat.");
        }

        const cashDeposited = input.cashDeposited ?? 0;
        const previousCashReceived = numberFromMetadata(payment.metadata, "cashReceived");
        // Fase 1.6: setoran lebih dari tagihan ditandai (cashOver), tidak lagi diam-diam dianggap pas.
        const deposit = waiterDepositOutcome(cashDeposited, order.total);
        const metadata = {
          ...payment.metadata,
          cashFlowStatus: deposit.cashFlowStatus,
          cashOver: deposit.cashOver || null,
          waiterDepositedBy: garage.user.id,
          waiterDepositedByName: garage.user.name,
          waiterDepositedAt: now.toISOString(),
          cashDeposited,
          cashReceived: previousCashReceived,
          paymentNote: input.paymentNote?.trim() || payment.metadata.paymentNote || null,
          invoiceStatus: "pending",
        };

        await tx
          .update(payments)
          .set({ status: "pending", metadata })
          .where(eq(payments.id, payment.id));
      }
    }

    if (input.action === "paid") {
      const invoiceNo = invoiceNoForOrder(order.orderNo);
      const invoiceIssuedAt = now.toISOString();
      const existingPayments = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));
      const latestPayment = existingPayments[0];
      const latestMetadata = latestPayment?.metadata ?? {};
      const latestCashFlowStatus =
        typeof latestMetadata.cashFlowStatus === "string" ? latestMetadata.cashFlowStatus : null;
      const latestCashReceived = latestPayment
        ? numberFromMetadata(latestPayment.metadata, "cashReceived")
        : null;
      const latestCashDeposited = latestPayment
        ? numberFromMetadata(latestPayment.metadata, "cashDeposited")
        : null;
      // Delivery = QRIS saja: tanpa metode dikirim jangan jatuh ke metode lama/Tunai (S11).
      const confirmingMethod =
        input.paymentMethod?.trim() || (order.fulfillment === "delivery" ? "QRIS" : latestPayment?.method || "Cash");
      // Fase 1.2 (owner 10 Des 2026): Bayar nanti kasir/waiter menyimpan "Cash" hanya sebagai isian sementara.
      // Melunasinya wajib menyebut metode yang benar-benar diterima — tidak pernah jatuh ke Tunai diam-diam
      // (bayar QRIS tercatat Tunai = laci kurang, BNI lebih). Uang tunai yang sudah dicatat waiter = memang tunai.
      if (
        order.status !== "paid" &&
        order.status !== "completed" &&
        !input.paymentMethod?.trim() &&
        order.fulfillment !== "delivery" &&
        latestMetadata.staffOrder === true &&
        // `waiting_customer_cash` = isian sementara dine-in (bukan bukti uang waiter) — tetap wajib pilih metode.
        (!latestCashFlowStatus || latestCashFlowStatus === "waiting_customer_cash") &&
        (!latestPayment?.method || latestPayment.method === "Cash")
      ) {
        throw Object.assign(new Error("Pilih metode bayar sesuai uang yang diterima (Tunai / QRIS / Transfer)."), {
          code: "PAYMENT_METHOD_REQUIRED",
        });
      }
      const confirmingIsCash = isCashMethod(confirmingMethod);
      // Tender guard (PRD §09.2): referensi QRIS/transfer dicek ganda; QRIS
      // wajib referensi bila diaktifkan Owner. Hanya saat benar-benar melunasi.
      const confirmingReference =
        normalizePaymentReference(input.paymentReference) ??
        normalizePaymentReference(
          typeof latestMetadata.reference === "string" ? latestMetadata.reference : null,
        );
      // Tunai Final Bayar: "kosong = uang pas" tetap (keputusan Owner), jadi
      // planTender hanya untuk tender non-tunai.
      // Menu digital V3 F3: lunas hanya setelah kasir mengecek BNI Merchant — referensi wajib diketik kasir
      // (referensi pelanggan tidak dihitung) + centang cek BNI; selain itu ditolak sebelum apa pun disimpan.
      const digitalMenuOrder = existingPayments.some((payment) => isDigitalMenuOrderPayment(payment.metadata));
      if (digitalMenuOrder && order.status !== "paid" && order.status !== "completed") {
        // Fase 1.3 (owner 10 Des 2026): menu digital V3 hanya QRIS/Transfer/DANA — tunai ditolak server,
        // bukan hanya disembunyikan UI (klien lama / agen tidak bisa menaruh uang menu digital di laci).
        if (confirmingIsCash) {
          throw Object.assign(new Error("Pesanan menu digital dibayar QRIS/Transfer/DANA, bukan tunai."), {
            code: "DIGITAL_MENU_PAYMENT_METHOD",
          });
        }
        const verificationError = digitalMenuVerificationError({
          cashierReference: input.paymentReference,
          bniChecked: input.bniChecked,
        });
        if (verificationError) {
          throw Object.assign(new Error(verificationError.message), { code: verificationError.code });
        }
      }
      const verificationMeta =
        digitalMenuOrder && order.status !== "paid" && order.status !== "completed"
          ? {
              bniChecked: true,
              verifiedBy: garage.user.id,
              verifiedByName: garage.user.name,
              verifiedAt: new Date().toISOString(),
              verificationNote: input.verificationNote?.trim().slice(0, 200) || null,
            }
          : {};
      // Kunci referensi untuk index unik DB (0215): hanya non-tunai, cukup panjang, satu baris per pelunasan.
      const capturedReferenceKey =
        !confirmingIsCash && referenceNeedsUniqueness(confirmingMethod, confirmingReference)
          ? paymentReferenceKey(confirmingReference)
          : null;
      if (!confirmingIsCash && order.status !== "paid" && order.status !== "completed") {
        planTender({
          method: confirmingMethod,
          total: order.total,
          reference: confirmingReference,
          qrisReferenceRequired: outletSettings.qrisReferenceRequired,
        });
        if (referenceNeedsUniqueness(confirmingMethod, confirmingReference)) {
          await assertPaymentReferencesUnused(tx, [confirmingReference!], { excludeOrderId: order.id });
        }
      }
      const confirmedCashReceived =
        confirmingIsCash
          ? input.cashReceived ?? latestCashReceived ?? latestCashDeposited ?? order.total
          : null;
      const confirmedCashDeposited =
        confirmingIsCash
          ? input.cashDeposited ?? latestCashDeposited ?? confirmedCashReceived
          : null;
      const effectiveCashDeposited = input.cashDeposited ?? latestCashDeposited;
      // Semua baris pembayaran yang belum lunas ikut ditangkap (split tender yang
      // dikembalikan ke Pending punya >1 baris pending). Dulu hanya satu baris
      // yang ditangkap → order "Lunas" tapi laci/catatan hanya sebagian (S2).
      const strictPending = existingPayments.filter((payment) => payment.status === "pending");
      const firstUncaptured = existingPayments.find((payment) => payment.status !== "captured") ?? null;
      const pendingRows = strictPending.length ? strictPending : firstUncaptured ? [firstUncaptured] : [];
      const amountDueNow = existingPayments.length
        ? pendingRows.reduce((sum, payment) => sum + payment.amount, 0)
        : order.total;
      // Tunai: uang yang diketik kasir tidak boleh kurang dari yang ditagih sekarang (S3).
      // Tanpa nominal tetap = uang pas (keputusan Owner; UI POS sudah mewajibkan nominal).
      if (
        confirmingIsCash &&
        order.status !== "paid" &&
        order.status !== "completed" &&
        input.cashReceived != null &&
        input.cashReceived < amountDueNow
      ) {
        throw new Error("Uang diterima kurang dari total tagihan.");
      }

      if (
        confirmingIsCash &&
        latestCashFlowStatus === "cash_discrepancy" &&
        (effectiveCashDeposited == null || effectiveCashDeposited < order.total)
      ) {
        throw new Error("Setoran waiter kurang dari total. Tandai perlu dicek sebelum bisa lunas.");
      }

      if (
        confirmingIsCash &&
        latestCashFlowStatus === "handed_to_cashier" &&
        effectiveCashDeposited != null &&
        effectiveCashDeposited < order.total
      ) {
        throw new Error("Nominal setoran waiter kurang dari total tagihan.");
      }

      // Nominal pembayaran yang benar-benar dikonfirmasi sekarang (masuk laci bila tunai).
      let capturedNowAmount = 0;
      if (!existingPayments.length) {
        capturedNowAmount = order.total;
        await tx.insert(payments).values({
          orderId: order.id,
          cashSessionId: cashierOpenSession?.id ?? null,
          method: confirmingMethod,
          amount: order.total,
          status: "captured",
          metadata: {
            provider: input.paymentProvider?.trim() || null,
            reference: input.paymentReference?.trim() || null,
            source: "customer_qr",
            cashFlowStatus: confirmingIsCash ? "cashier_confirmed" : null,
            ...(confirmingIsCash
              ? {
                  cashReceived: confirmedCashReceived,
                  cashDeposited: confirmedCashDeposited,
                  change: Math.max(0, (confirmedCashReceived ?? order.total) - order.total),
                }
              : {}),
            invoiceNo,
            invoiceStatus: "issued",
            invoiceIssuedAt,
            confirmedBy: garage.user.id,
            cashierConfirmedBy: garage.user.id,
            cashierConfirmedByName: garage.user.name,
            cashierConfirmedAt: invoiceIssuedAt,
            ...verificationMeta,
          },
          referenceKey: capturedReferenceKey,
        });
      } else {
        for (const [rowIndex, pendingPayment] of pendingRows.entries()) {
          // Nominal uang diterima/kembalian dicatat sekali (baris pertama) agar tidak terhitung ganda.
          const carriesCash = confirmingIsCash && rowIndex === 0;
          const metadata = {
            ...pendingPayment.metadata,
            provider:
              input.paymentProvider?.trim() ||
              (typeof pendingPayment.metadata.provider === "string"
                ? pendingPayment.metadata.provider
                : null),
            reference:
              input.paymentReference?.trim() ||
              (typeof pendingPayment.metadata.reference === "string"
                ? pendingPayment.metadata.reference
                : null),
            source: "customer_qr",
            cashFlowStatus:
              (isCashMethod(pendingPayment.method) || confirmingIsCash)
                ? "cashier_confirmed"
                : pendingPayment.metadata.cashFlowStatus ?? null,
            ...(carriesCash
              ? {
                  cashReceived: confirmedCashReceived,
                  cashDeposited: confirmedCashDeposited,
                  change: Math.max(0, (confirmedCashReceived ?? amountDueNow) - amountDueNow),
                }
              : {}),
            invoiceNo:
              typeof pendingPayment.metadata.invoiceNo === "string"
                ? pendingPayment.metadata.invoiceNo
                : invoiceNo,
            invoiceStatus: "issued",
            invoiceIssuedAt,
            confirmedBy: garage.user.id,
            cashierConfirmedBy: garage.user.id,
            cashierConfirmedByName: garage.user.name,
            cashierConfirmedAt: invoiceIssuedAt,
            ...verificationMeta,
          };
          capturedNowAmount += pendingPayment.amount;
          await tx
            .update(payments)
            .set({
              method: confirmingMethod,
              status: "captured",
              cashSessionId: cashierOpenSession?.id ?? pendingPayment.cashSessionId,
              metadata,
              ...(rowIndex === 0 && capturedReferenceKey ? { referenceKey: capturedReferenceKey } : {}),
            })
            .where(eq(payments.id, pendingPayment.id));
        }
      }

      if (cashierOpenSession && confirmingIsCash && capturedNowAmount > 0) {
        // Buku kas: nominal pembayaran tunai yang dikonfirmasi (bukan total order —
        // sebagian bisa sudah dibayar metode lain).
        await postDrawerCash(tx, {
          sessionId: cashierOpenSession.id,
          delta: capturedNowAmount,
          sourceType: "final_pay",
          sourceId: order.id,
          sourceRef: order.orderNo,
          actorUserId: garage.user.id,
          idempotencyKey: `final_pay:${order.id}:${now.getTime()}`,
        });
      }

      if (order.status !== "paid" && order.customerId) {
        const [customer] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, order.customerId))
          .limit(1);
        const [account] = await tx
          .select()
          .from(memberAccounts)
          .where(eq(memberAccounts.customerId, order.customerId))
          .limit(1);

        if (customer) {
          const beforeLevel = normalizeMemberLevel(customer.cardTier ?? customer.tier);
          if (account) {
            // Pakai settings yang sudah dibaca sebelum transaksi (outlet staf = outlet order):
            // membaca lagi di sini memakai koneksi kedua (PGlite: macet; Postgres: koneksi pool ekstra).
            const settings =
              !order.outletId || order.outletId === garage.profile.outlet.id
                ? outletSettings
                : await getAppSettings(order.outletId);
            const { pointsEarned } = calculateEarnedPointsWithSettings(
              order.subtotal - order.discount,
              beforeLevel,
              settings,
            );
            const annualSpend = await annualPaidSpendForCustomer(customer.id, tx, order.total);
            const earnedLevel = memberLevelForAnnualSpend(annualSpend);
            const afterLevel =
              beforeLevel === "Ultra"
                ? "Ultra"
                : memberLevelRank(earnedLevel) > memberLevelRank(beforeLevel)
                  ? earnedLevel
                  : beforeLevel;
            const upgradeNotification =
              afterLevel !== beforeLevel ? `Selamat, level member naik ke ${afterLevel}.` : null;

            await tx
              .update(customers)
              .set({
                // Relatif: tidak menimpa poin yang dipotong/ditambah transaksi lain.
                points: sql`${customers.points} + ${pointsEarned}`,
                tier: afterLevel,
                cardTier: afterLevel,
                visits: sql`${customers.visits} + 1`,
                lastOrder: `${order.channel} ${order.orderNo}`,
                flag: upgradeNotification ?? customer.flag,
                updatedAt: now,
              })
              .where(eq(customers.id, customer.id));
            await tx.insert(memberTransactions).values({
              customerId: customer.id,
              source: "POS",
              orderId: order.id,
              amount: order.total,
              pointsEarned,
              levelBefore: beforeLevel,
              levelAfter: afterLevel,
              upgradeNotification,
              expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
            });

            await grantFirstTransactionReferral(tx, {
              customer,
              orderId: order.id,
              level: afterLevel,
              now,
            });
          } else {
            await tx
              .update(customers)
              .set({
                visits: customer.visits + 1,
                lastOrder: `${order.channel} ${order.orderNo}`,
                flag: "QR repeat lead",
                updatedAt: now,
              })
              .where(eq(customers.id, customer.id));
          }
        }
      }
    }

    const [updated] = await tx
      .update(orders)
      .set({
        status: input.action === "paid" ? "paid" : "accepted",
        acceptedBy: order.acceptedBy ?? garage.user.id,
        acceptedAt: order.acceptedAt ?? now,
        createdBy: input.action === "paid" ? garage.user.id : order.createdBy,
        updatedAt: now,
      })
      .where(eq(orders.id, order.id))
      .returning();

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action:
        input.action === "paid"
          ? `Convert QR order to paid ${order.orderNo}`
          : `Accept QR order ${order.orderNo}`,
      object: order.tableLabel,
      device: garage.profile.deviceLabel,
      status: updated.status,
      metadata: {
        orderId: order.id,
        ticketNos,
        paymentMethod: input.paymentMethod ?? null,
        invoiceNo: invoiceNoForOrder(order.orderNo),
        invoiceStatus: input.action === "paid" ? "issued" : "pending",
      },
    });

    const tableNumber = tableNumberFromOrderLabel(order.tableLabel);
    const sessionOutletId = order.outletId ?? garage.profile.outlet.id;
    const newPartyStart = tableNumber
      ? await newPartyWindowStart(tx, sessionOutletId, tableNumber, order.createdAt)
      : undefined;
    // needsCleaning sengaja TIDAK di-auto-set walau payment paid: chip "PAID"
    // (chrome) seharusnya tampil dulu, supaya waiter dapat memilih "Bersih"
    // (tamu pergi) atau "Tamu+" (teman gabung — buka bill kedua). Mark
    // needs_cleaning hanya saat waiter eksplisit memilih clear path.
    if (tableNumber) await tx
      .insert(tableSessions)
      .values({
        outletId: order.outletId ?? garage.profile.outlet.id,
        tableNumber,
        tableLabel: tableLabelForNumber(tableNumber),
        status: updated.status === "paid" ? "paid" : "accepted",
        currentOrderId: order.id,
        needsCleaning: false,
        lastStatusAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [tableSessions.outletId, tableSessions.tableNumber],
        set: {
          tableLabel: tableLabelForNumber(tableNumber),
          status: updated.status === "paid" ? "paid" : "accepted",
          currentOrderId: order.id,
          needsCleaning: false,
          ...(newPartyStart ? { cleanedAt: newPartyStart } : {}),
          lastStatusAt: now,
          updatedAt: now,
        },
      });

    const existingPrintJobs = await tx
      .select()
      .from(printJobs)
      .where(eq(printJobs.orderId, order.id));
    const existingPrintKeys = new Set(
      existingPrintJobs.map((job) => `${job.jobType}:${job.ticketNo ?? ""}`),
    );
    const printJobDrafts: Array<typeof printJobs.$inferInsert> = ticketNos
      .filter((ticketNo) => !existingPrintKeys.has(`kitchen_ticket:${ticketNo}`))
      .map((ticketNo) => ({
        jobType: "kitchen_ticket",
        target: "kitchen",
        status: "pending",
        orderId: order.id,
        ticketNo,
        payload: {
          orderNo: order.orderNo,
          tableLabel: order.tableLabel,
          channel: order.channel,
          items: itemRows.map((item) => ({
            name: item.itemName,
            variant: item.variantLabel,
            qty: item.qty,
          })),
        },
      }));

    if (input.action === "paid" && !existingPrintKeys.has("receipt:")) {
      const receiptInvoiceNo = invoiceNoForOrder(order.orderNo);
      const [receiptPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt))
        .limit(1);
      const receiptPaymentMetadata = receiptPayment?.metadata ?? {};
      const receiptCashReceived = numberFromMetadata(receiptPaymentMetadata, "cashReceived");
      const receiptChange = numberFromMetadata(receiptPaymentMetadata, "change");
      // Kode gabung meja masih berlaku selama meja belum dikosongkan → cetak di struk.
      const receiptTableNumber = parseTableNumber(order.tableLabel ?? null);
      const [receiptTableSession] = receiptTableNumber
        ? await tx
            .select({ joinCode: tableSessions.joinCode })
            .from(tableSessions)
            .where(and(eq(tableSessions.outletId, order.outletId ?? garage.profile.outlet.id), eq(tableSessions.tableNumber, receiptTableNumber)))
            .limit(1)
        : [];
      const receipt = {
        invoiceNo: receiptInvoiceNo,
        invoiceStatus: "issued",
        orderNo: order.orderNo,
        queueNo: order.queueNo ?? null,
        ticketNo: ticketNos[0] ?? makeTicketNo(),
        ticketNos,
        createdAt: order.createdAt.toISOString(),
        outlet: {
          code: garage.profile.outlet.code,
          name: garage.profile.outlet.name,
        },
        cashier: {
          name: garage.user.name,
          role: garage.profile.role,
          device: garage.profile.deviceLabel,
        },
        tableLabel: order.tableLabel,
        tableJoinCode: receiptTableSession?.joinCode ?? null,
        channel: order.channel,
        payment: {
          method: input.paymentMethod?.trim() || "Cash",
          provider: input.paymentProvider?.trim() || null,
          reference: input.paymentReference?.trim() || null,
          cashReceived: receiptCashReceived,
          change: receiptChange,
        },
        items: itemRows.map((item) => ({
          name: item.itemName,
          variant: item.variantLabel,
          qty: item.qty,
          unitPrice: item.unitPrice,
          lineTotal: item.lineTotal,
          package: orderItemPackage(item.eventSnapshot),
        })),
        subtotal: order.subtotal,
        service: order.service,
        tax: order.tax,
        discount: order.discount,
        total: order.total,
        delivery: deliveryReceiptBlock(order),
        brand: receiptBrand,
      };

      printJobDrafts.push({
        jobType: "receipt",
        target: "cashier",
        status: "pending",
        orderId: order.id,
        ticketNo: null,
        payload: { receipt },
      });
    }

    if (printJobDrafts.length) {
      await tx.insert(printJobs).values(printJobDrafts);
    }

    const [latestPayment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .orderBy(desc(payments.createdAt))
      .limit(1);

    return { order: customerOrderResponse(updated, itemRows, latestPayment), ticketNos };
  });

  // Credit kasir fee once the QR order is marked paid by the cashier.
  if (result && input.action === "paid") {
    const orderPaidPayload = {
      orderId: result.order.id,
      staffUserId: garage.user.id,
      staffRole: garage.profile.role,
      outletId: garage.profile.outlet.id,
    };
    try {
      const feeRates = staffFeeRatesFromSettings(
        await getAppSettings(garage.profile.outlet.id),
      );
      await recordOrderPaidEarnings({ ...orderPaidPayload, fees: feeRates });
    } catch (error) {
      await enqueueFailedEarning("order_paid", orderPaidPayload, error);
    }

    // Payroll V2 — akumulasi fee pool (behind flag PAYROLL_V2_ENABLED). Non-blocking.
    try {
      const { accumulateFeePoolFromOrder } = await import("@/lib/garage-fee-pool");
      await accumulateFeePoolFromOrder(orderPaidPayload.orderId);
    } catch (error) {
      await enqueueFailedEarning("fee_pool_accumulate", orderPaidPayload, error);
    }
  }

  // Auto system-message ke chat customer untuk transisi accept/paid/reject.
  // Non-blocking: chat thread mungkin tidak ada.
  if (result) {
    try {
      const orderNo = result.order.orderNo;
      const labels: Record<string, string> = {
        accept: `Pesanan ${orderNo} diterima kasir, sedang dipersiapkan. 🙏`,
        paid: `Pembayaran ${orderNo} berhasil. Terima kasih! ☕`,
        reject: `Pesanan ${orderNo} ditolak${input.reason ? ` (${input.reason})` : ""}.`,
      };
      const body = labels[input.action];
      if (body) await postSystemChatMessageForOrder(result.order.id, body);
      // Push HP pelanggan (bila berlangganan "Kabari saya").
      const pushBody: Record<string, string> = {
        accept: "Pesanan diterima kasir dan sedang dibuat.",
        paid: "Pembayaran diterima — pesanan sedang dibuat.",
        reject: `Pesanan ditolak${input.reason ? `: ${input.reason}` : "."}`,
      };
      if (pushBody[input.action]) {
        void sendOrderPush(result.order.id, {
          title: `Garage · ${orderNo}`,
          body: pushBody[input.action],
          url: result.order.invoiceWebUrl ?? "/order",
          tag: `order-${result.order.id}`,
        }).catch(() => null);
      }
      if (deliveryTransitionChanged && input.action === "delivery_status" && (input.deliveryStatus === "on_the_way" || input.deliveryStatus === "delivered")) {
        await announceOrderProgress(result.order.id, input.deliveryStatus, { courierName: result.order.courierName });
      }
    } catch {
      /* non-blocking */
    }
  }

  if (result && input.action === "reject") {
    const reverseOrderPayload = {
      orderId: result.order.id,
      reason: input.reason?.trim() || "Order rejected",
    };
    try {
      await reverseEarningsForOrder(reverseOrderPayload);
    } catch (error) {
      await enqueueFailedEarning("reverse_order", reverseOrderPayload, error);
    }
  }

  if (!result || input.action !== "paid" || !result.order.customerPhone) {
    return result;
  }

  const [orderRow] = await db.select().from(orders).where(eq(orders.id, result.order.id)).limit(1);
  if (!orderRow) {
    return result;
  }
  const customerPhone = orderRow.customerPhone ?? result.order.customerPhone;
  if (!customerPhone) {
    return result;
  }
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, orderRow.id));
  const [latestPayment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, orderRow.id))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  const trackingToken = orderRow.invoiceTrackingToken ?? makeInvoiceTrackingToken();
  const invoiceWhatsappInput = {
    phone: customerPhone,
    orderNo: orderRow.orderNo,
    tableLabel: orderRow.tableLabel,
    total: orderRow.total,
    items: itemRows,
    invoiceUrl: invoiceWebUrl(trackingToken),
  };
  const invoiceWhatsappUrl = makeWhatsappInvoiceUrl(invoiceWhatsappInput);
  const [updatedOrder] = await db
    .update(orders)
    .set({
      invoiceTrackingToken: trackingToken,
      whatsappInvoiceUrl: invoiceWhatsappUrl,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, orderRow.id))
    .returning();

  return {
    ...result,
    order: customerOrderResponse(updatedOrder, itemRows, latestPayment),
  };
}

// Potong stok bahan otomatis dari resep aktif saat menu terjual. Mencatat
// stockMovements (stock_out) + mengurangi onHand (tidak boleh minus). Dipanggil
// di luar transaksi order + try/catch supaya gangguan stok tak membatalkan jual.
async function applyRecipeStockDeduction(input: {
  lines: Array<{ itemId: string; variantId: string; qty: number; itemName: string }>;
  orderNo: string;
  actor: string;
}) {
  const db = getDb();
  for (const line of input.lines) {
    const recipeRows = await db
      .select()
      .from(menuRecipes)
      .where(
        and(
          eq(menuRecipes.menuItemId, line.itemId),
          eq(menuRecipes.status, "active"),
          or(eq(menuRecipes.variantId, line.variantId), eq(menuRecipes.variantId, "all")),
        ),
      );
    if (recipeRows.length === 0) continue;

    // ADDITIF: konsumsi semua resep yang cocok (varian + "all" dijumlah) — sama
    // dengan perhitungan HPP/COGS & deduction order customer, supaya stok yang
    // terpotong konsisten dengan modal yang ditampilkan.
    for (const r of recipeRows) {
      if (!r.inventorySku) continue;
      // Bahan WMS sudah dipotong lewat potong stok outlet → WMS; jangan dobel.
      if (await isWmsManaged(db, r.inventorySku)) continue;
      const consume = r.qty * line.qty * (1 + (r.wastePct ?? 0) / 100);
      if (consume <= 0) continue;
      await db
        .update(inventoryItems)
        .set({
          onHand: sql`GREATEST(0, ${inventoryItems.onHand} - ${consume})`,
          updatedAt: new Date(),
        })
        .where(eq(inventoryItems.sku, r.inventorySku));
      await db.insert(stockMovements).values({
        itemSku: r.inventorySku,
        type: "stock_out",
        note: `Terjual: ${line.qty}x ${line.itemName} (order ${input.orderNo})`,
        qty: consume,
        actor: input.actor || "Kasir",
      });
    }
  }
}

/**
 * Sidik isi order POS (S4/K6): kunci anti-dobel hanya boleh mengulang order yang
 * SAMA isinya. Hanya bagian yang menentukan apa yang dijual & ditagih (item, qty,
 * metode, pelanggan, voucher/diskon/poin, split) — nominal uang diterima tidak ikut.
 */
export function posOrderFingerprint(input: OrderInput) {
  const norm = (value: string | undefined | null) => value?.trim().toLowerCase() || null;
  const payload = {
    orderType: input.orderType,
    saleChannel: input.saleChannel ?? null,
    paymentMethod: norm(input.paymentMethod),
    customerId: input.customerId ?? null,
    memberPhone: norm(input.memberPhone),
    voucherCode: norm(input.voucherCode),
    pointsToRedeem: input.pointsToRedeem ?? 0,
    manualDiscount: input.manualDiscount
      ? { type: input.manualDiscount.type, rawValue: input.manualDiscount.rawValue, amount: input.manualDiscount.amount }
      : null,
    splits: (input.splits ?? []).map((split) => ({ method: norm(split.method), amount: split.amount })),
    items: input.items
      .map((item) => ({ itemId: item.itemId, variantId: item.variantId, qty: item.qty }))
      .sort((a, b) => `${a.itemId}:${a.variantId}:${a.qty}`.localeCompare(`${b.itemId}:${b.variantId}:${b.qty}`)),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

// Order yang sudah tersimpan dengan kunci anti-dobel yang sama → kembalikan hasil
// yang sama persis (struk diambil dari print job receipt) tanpa membuat order baru.
// Kunci sama + isi berbeda = tolak (dulu diam-diam mengembalikan order lama → penjualan
// baru tidak tercatat padahal kasir melihat "sukses").
async function findOrderByRequestKey(requestKey: string, garage: GarageSession, fingerprint?: string) {
  const [row] = await getDb()
    .select({ id: orders.id, fingerprint: orders.clientRequestFingerprint, outletId: orders.outletId, createdBy: orders.createdBy })
    .from(orders)
    .where(eq(orders.clientRequestKey, requestKey))
    .limit(1);
  if (!row) return null;
  if (row.outletId !== garage.profile.outlet.id || row.createdBy !== garage.user.id ||
      (fingerprint && row.fingerprint && row.fingerprint !== fingerprint)) {
    throw new IdempotencyMismatchError();
  }
  return row.id;
}

export class IdempotencyMismatchError extends Error {
  readonly code = "IDEMPOTENCY_MISMATCH";
  constructor() {
    super(
      "Transaksi sebelumnya dengan isi berbeda (item/metode) sudah tersimpan. Cek Riwayat struk sebelum menagih lagi, lalu buat transaksi baru.",
    );
    this.name = "IdempotencyMismatchError";
  }
}

async function replayCreatedOrder(orderId: string) {
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) throw new Error("Order sebelumnya tidak ditemukan.");
  const [job] = await db
    .select({ payload: printJobs.payload })
    .from(printJobs)
    .where(and(eq(printJobs.orderId, orderId), eq(printJobs.jobType, "receipt")))
    .orderBy(asc(printJobs.createdAt))
    .limit(1);
  const receipt = ((job?.payload as { receipt?: Record<string, unknown> } | null)?.receipt ??
    {}) as Record<string, unknown> & {
    ticketNo?: string | null;
    ticketNos?: string[];
    memberReward?: unknown;
  };
  let trackingToken = order.invoiceTrackingToken;
  if (!trackingToken) {
    trackingToken = makeInvoiceTrackingToken();
    await db
      .update(orders)
      .set({ invoiceTrackingToken: trackingToken, updatedAt: new Date() })
      .where(eq(orders.id, orderId));
  }
  const invoicePdfPath = `/api/orders/${order.id}/invoice`;
  const invoiceWebPathValue = invoiceWebPath(trackingToken);
  return {
    orderId: order.id,
    orderNo: order.orderNo,
    queueNo: order.queueNo ?? null,
    ticketNo: receipt.ticketNo ?? null,
    ticketNos: receipt.ticketNos ?? [],
    subtotal: order.subtotal,
    service: order.service,
    tax: order.tax,
    discount: order.discount,
    total: order.total,
    memberReward: (receipt.memberReward ?? null) as CreatedOrderMemberReward,
    invoicePdfUrl: invoicePdfPath,
    invoiceWebUrl: invoiceWebPathValue,
    whatsappInvoiceUrl: order.whatsappInvoiceUrl,
    replayed: true as const,
    receipt: {
      ...receipt,
      customer: { name: order.customerName, phone: order.customerPhone },
      invoicePdfUrl: invoicePdfPath,
      invoiceWebUrl: invoiceWebPathValue,
      whatsappInvoiceUrl: order.whatsappInvoiceUrl,
    },
  };
}

type CreatedOrderMemberReward = {
  memberName: string;
  level: string;
  pointsEarned: number;
  totalPoints: number;
  upgradeNotification: string | null;
} | null;

async function createOrderImpl(
  input: OrderInput,
  garage: GarageSession,
  options: { expectedShift?: string; offlineSync?: boolean; requestKey?: string } = {},
) {
  const requestKey = options.requestKey?.trim() || undefined;
  const fingerprint = requestKey ? posOrderFingerprint(input) : undefined;
  if (requestKey) {
    const existingId = await findOrderByRequestKey(requestKey, garage, fingerprint);
    if (existingId) return replayCreatedOrder(existingId);
  }
  try {
    return await createOrderOnce(input, garage, { ...options, requestKey, fingerprint });
  } catch (error) {
    // Dua kiriman kunci sama berbarengan: yang kalah membaca order pemenang.
    // Termasuk kalah di klaim approval diskon (pemenang sudah memakainya) —
    // bila order pemenang ada, kembalikan order itu, bukan error ke kasir.
    if (requestKey) {
      const existingId = await findOrderByRequestKey(requestKey, garage, fingerprint);
      if (existingId) return replayCreatedOrder(existingId);
    }
    throw error;
  }
}

export const STALE_SHIFT_HOURS = 20;

export function isStaleCashSession(openedAt: Date | string, now = new Date()) {
  return now.getTime() - new Date(openedAt).getTime() > STALE_SHIFT_HOURS * 60 * 60_000;
}

async function createOrderOnce(
  input: OrderInput,
  garage: GarageSession,
  options: { expectedShift?: string; offlineSync?: boolean; requestKey?: string; fingerprint?: string },
) {
  const db = getDb();
  const [openCashSession] = await db
    .select({ id: cashSessions.id, code: cashSessions.code, openedAt: cashSessions.openedAt })
    .from(cashSessions)
    .where(
      and(
        eq(cashSessions.status, "open"),
        eq(cashSessions.outletId, garage.profile.outlet.id),
        eq(cashSessions.openedBy, garage.user.id),
      ),
    )
    .limit(1);

  // Owner (owner, Nov 2026): boleh transaksi tanpa shift untuk semua pembayaran NON-tunai. Tunai tetap wajib
  // shift karena uang masuk laci (buku kas & tutup shift bergantung padanya) — dicek setelah metode diketahui.
  const ownerNoShift = !openCashSession && garage.profile.role === "Owner";
  // Penjualan offline: uang tunai sudah masuk laci shift saat jual → shift itu harus masih terbuka & milik kasir ini.
  if (input.offline && (input.offline.cashSessionId ?? null) !== (openCashSession?.id ?? null)) {
    throw new OfflineShiftClosedError(input.offline.offlineNo);
  }
  const shiftConflict = () => Object.assign(
    new Error("Shift kasir berubah. Periksa riwayat lalu muat ulang POS sebelum melanjutkan."),
    { code: "POS_SHIFT_CONFLICT" },
  );
  if (options.expectedShift !== undefined && options.expectedShift !== (openCashSession?.id ?? "none")) {
    throw shiftConflict();
  }
  if (!openCashSession && !ownerNoShift) {
    throw new Error("Open shift wajib dilakukan sebelum transaksi POS.");
  }
  // Shift lupa ditutup (buka > 20 jam): penjualan baru tidak boleh masuk ke
  // laci kemarin. Shift lewat tengah malam yang wajar tetap boleh.
  if (openCashSession && !options.offlineSync && isStaleCashSession(openCashSession.openedAt)) {
    throw new Error(
      `Shift ${openCashSession.code} sudah terbuka lebih dari ${STALE_SHIFT_HOURS} jam. Tutup shift dulu (hitung uang laci), lalu buka shift baru.`,
    );
  }

  const quickRetail = input.saleChannel === "quick_retail";
  if (quickRetail && (input.orderType !== "takeaway" || input.tableNumber)) {
    throw new Error("Penjualan langsung tidak memakai meja.");
  }
  const tableNumber =
    input.orderType === "dine-in"
      ? normalizeDiningTableNumber(input.tableNumber ?? input.tableLabel ?? "")
      : null;
  if (tableNumber) {
    await assertTableActive(tableNumber, garage.profile.outlet.id);
  }
  const tableLabel = quickRetail
    ? QUICK_RETAIL_CHANNEL
    : tableNumber
      ? tableLabelForNumber(tableNumber)
      : orderTypeToChannel(input.orderType);
  const itemIds = [...new Set(input.items.map((item) => item.itemId))];
  const variantRows = await db
    .select({
      itemId: menuVariants.itemId,
      variantId: menuVariants.variantId,
      variantLabel: menuVariants.label,
      price: menuVariants.price,
      itemName: menuItems.name,
      category: menuItems.category,
      station: menuItems.station,
      prep: menuItems.prep,
      productType: menuItems.productType,
      batchEligible: menuItems.batchEligible,
      promoActive: menuItems.promoActive,
      promoPrice: menuItems.promoPrice,
      stock: menuItems.stock,
    })
    .from(menuVariants)
    .innerJoin(menuItems, eq(menuVariants.itemId, menuItems.id))
    .where(and(inArray(menuVariants.itemId, itemIds), eq(menuItems.status, "active")));
  // DEC-13 (Owner, 10 Nov 2026): status HABIS ditegakkan di server untuk POS juga (sebelumnya hanya order
  // pelanggan). Order offline yang disinkronkan belakangan tidak ditolak: penjualannya sudah terjadi.
  if (!options.offlineSync) {
    const soldOut = variantRows.find((row) => row.stock === "sold_out" && input.items.some((line) => line.itemId === row.itemId));
    if (soldOut) {
      throw new Error(`${soldOut.itemName} sedang habis dan tidak bisa dijual. Ubah status stoknya dulu bila sebenarnya tersedia.`);
    }
  }
  if (quickRetail) {
    const notRetail = variantRows.find((row) => !isQuickRetailProduct(row));
    if (notRetail) {
      throw new Error(
        `${notRetail.itemName} bukan produk kemasan. Penjualan langsung hanya untuk produk retail (mineral, rokok, snack kemasan).`,
      );
    }
  }

  const lines = input.items.map((line) => {
    const variant = variantRows.find(
      (row) => row.itemId === line.itemId && row.variantId === line.variantId,
    );

    if (!variant) {
      throw new Error(`Menu variant not found: ${line.itemId}/${line.variantId}`);
    }

    const unitPrice = effectiveMenuPrice(
      variant.price,
      variant.promoActive,
      variant.promoPrice,
    );
    return {
      ...line,
      ...variant,
      price: unitPrice,
      lineTotal: unitPrice * line.qty,
    };
  });
  const productionMenuInfo = new Map<string, ProductionMenuInfo>(
    variantRows.map((row) => [
      row.itemId,
      { station: row.station, category: row.category, batchEligible: row.batchEligible },
    ]),
  );
  const settings = await getAppSettings(garage.profile.outlet.id);
  // Smart Partner Hub: produk mitra divalidasi ulang di server (aktif, BUKA, Tersedia, last order).
  const partnerLinks = await loadPartnerLinks(db, itemIds, { heartbeatMinutes: settings.partnerHeartbeatMinutes });
  assertPartnerItemsOrderable(
    lines.map((line) => ({ itemId: line.itemId, itemName: line.itemName, productType: line.productType, stock: line.stock })),
    partnerLinks,
    { hubEnabled: settings.partnerHubEnabled, outletId: garage.profile.outlet.id, serviceHours: { open: settings.partnerServiceOpen, close: settings.partnerServiceClose } },
  );
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const { service, tax, grossTotal } = calculateBillingTotals(subtotal, settings);
  const voucherValidation = input.voucherCode
    ? await validateVoucher({
        code: input.voucherCode,
        subtotal,
        customerMode: input.customerId || input.memberPhone ? "member" : "guest",
        customerId: input.customerId ?? null,
        customerPhone: input.memberPhone ?? null,
      })
    : null;
  if (input.voucherCode && !voucherValidation?.valid) {
    throw new Error(voucherValidation?.message ?? "Voucher tidak valid.");
  }
  const voucherDiscount = voucherValidation?.valid
    ? capVoucherDiscountBySettings(voucherValidation.discount, subtotal, settings)
    : 0;
  const baseAfterVoucher = Math.max(0, grossTotal - voucherDiscount);
  let manualDiscountValue = 0;
  // Satu approval diskon manual hanya untuk SATU order (ditandai di dalam transaksi).
  let usedDiscountApprovalId: string | null = null;
  if (input.manualDiscount) {
    // Diskon (voucher / manual / point) hanya untuk member terdaftar.
    if (!input.customerId && !input.memberPhone) {
      throw new Error(
        "Diskon hanya untuk member. Daftar / pilih member dulu sebelum apply diskon.",
      );
    }
    manualDiscountValue = computeManualDiscountAmount(input.manualDiscount, baseAfterVoucher);
    const maxManualDiscount = Math.round(
      baseAfterVoucher * (settings.manualDiscountMaxPct / 100),
    );
    if (manualDiscountValue > maxManualDiscount) {
      throw new Error(
        `Diskon manual melebihi batas ${settings.manualDiscountMaxPct}% untuk bill ini.`,
      );
    }
    if (manualDiscountNeedsApproval(manualDiscountValue, baseAfterVoucher, settings)) {
      const approvalId = input.manualDiscount.approvalId?.trim();
      usedDiscountApprovalId = approvalId || null;
      if (!approvalId) {
        throw new Error(
          `Diskon di atas ${settings.manualDiscountApprovalPct}% bill wajib approval supervisor dulu.`,
        );
      }
      const [approval] = await db
        .select({ id: approvals.id, status: approvals.status, type: approvals.type, payload: approvals.payload, expiresAt: approvals.expiresAt })
        .from(approvals)
        .where(eq(approvals.id, approvalId))
        .limit(1);
      if (!approval || approval.type !== "Diskon manual") {
        throw new Error("Approval diskon manual tidak ditemukan.");
      }
      if (approval.status !== "approved") {
        throw new Error("Approval diskon manual belum disetujui.");
      }
      // Audit SA-05: persetujuan diskon berlaku terbatas (lihat APPROVAL_TTL_HOURS).
      if (approval.expiresAt && approval.expiresAt.getTime() < Date.now()) {
        throw new Error("Approval diskon ini sudah kedaluwarsa. Minta approval baru.");
      }
      // Approval hanya berlaku untuk kasir peminta & maksimal nominal yang
      // disetujui (dulu approval apa pun membuka diskon sampai batas maksimum).
      const approvedPayload = (approval.payload ?? {}) as ApprovalPayload;
      if (
        typeof approvedPayload.discountAmount !== "number" ||
        (approvedPayload.requestedBy && approvedPayload.requestedBy !== garage.user.id)
      ) {
        throw new Error("Approval diskon ini bukan untuk transaksi Anda. Minta approval ulang.");
      }
      // Toleransi kecil untuk selisih pembulatan basis klien vs server.
      if (manualDiscountValue > approvedPayload.discountAmount + 500) {
        throw new Error(
          `Diskon ${idrFormatter.format(manualDiscountValue)} melebihi yang disetujui (${idrFormatter.format(approvedPayload.discountAmount)}).`,
        );
      }
    }
  }
  // Pakai poin member: pra-cek batas tagihan (saldo dipotong atomik di transaksi).
  let pointsRedeem = { points: 0, discount: 0 };
  if (input.pointsToRedeem && input.pointsToRedeem > 0) {
    if (!input.customerId && !input.memberPhone) throw new Error("Pakai poin hanya untuk member.");
    const [balanceRow] = await db
      .select({ id: customers.id, points: customers.points })
      .from(customers)
      .where(input.customerId ? eq(customers.id, input.customerId) : eq(customers.phone, normalizePhone(input.memberPhone ?? "")))
      .limit(1);
    // Owner (Okt 2026): poin hanya bisa dipakai setelah QR kartu member dipindai
    // oleh kasir ini — nomor HP saja tidak cukup.
    if (
      !balanceRow ||
      !verifyMemberRedeemToken(input.memberRedeemToken, {
        customerId: balanceRow.id,
        userId: garage.user.id,
        offlineSync: options.offlineSync,
      })
    ) {
      throw new Error("Pakai poin wajib scan QR member dulu. Minta member menunjukkan QR di kartu/aplikasi member.");
    }
    pointsRedeem = pointsDiscountFor({
      requested: input.pointsToRedeem,
      base: Math.max(0, subtotal - voucherDiscount - manualDiscountValue),
      balance: balanceRow?.points ?? 0,
      settings,
    });
  }
  const discount = Math.min(grossTotal, voucherDiscount + manualDiscountValue + pointsRedeem.discount);
  const total = grossTotal - discount;
  const orderNo = makeOrderNo();
  const invoiceNo = invoiceNoForOrder(orderNo);
  const channel = quickRetail ? QUICK_RETAIL_CHANNEL : orderTypeToChannel(input.orderType);
  // Auto routing (BR-04): station dari master produk, bukan keputusan operator.
  // Penjualan langsung = barang jadi diserahkan kasir → tanpa tiket produksi.
  const ticketDrafts = quickRetail ? [] : productionTicketDrafts(lines, productionTargetsFrom(settings));
  const paymentMethod = input.paymentMethod ?? "Cash";
  const paymentMetadata: Record<string, unknown> = {
    provider: input.paymentProvider ?? null,
    reference: normalizePaymentReference(input.paymentReference),
    invoiceNo,
    invoiceStatus: "issued",
    invoiceIssuedAt: new Date().toISOString(),
    voucherCode: voucherValidation?.valid ? voucherValidation.code : null,
    voucherDiscount,
    manualDiscount: manualDiscountValue,
    manualDiscountReason: input.manualDiscount?.reason?.trim() || null,
    pointsRedeemed: pointsRedeem.points,
    pointsDiscount: pointsRedeem.discount,
    ...(input.offline
      ? {
          offlineSale: true,
          offlineNo: input.offline.offlineNo,
          offlineSoldAt: input.offline.soldAt,
          offlineDevice: garage.profile.deviceLabel,
        }
      : {}),
  };

  if (input.cashReceived !== undefined) {
    paymentMetadata.cashReceived = input.cashReceived;
    paymentMetadata.change = Math.max(0, input.cashReceived - total);
  }

  // ── TENDER GUARD (PRD §09.2) ──
  // Fail-fast SEBELUM transaksi DB. Tanpa `splits` → jalur lama (satu metode).
  // Tunai wajib uang diterima ≥ total; pengecualian sinkron order offline (uang
  // sudah diterima fisik & harga bisa berubah selama offline) → kekurangan
  // dicatat sebagai cashShortfall supaya kelihatan saat tutup shift.
  const splits = input.splits && input.splits.length > 0 ? input.splits : null;
  const tender = planTender({
    method: paymentMethod,
    total,
    cashReceived: input.cashReceived,
    reference: input.paymentReference,
    splits,
    qrisReferenceRequired: settings.qrisReferenceRequired && !options.offlineSync,
    offlineSync: options.offlineSync,
  });
  if (ownerNoShift) {
    const paysCash = splits ? splits.some((split) => isCashMethod(split.method)) : isCashMethod(paymentMethod);
    if (paysCash) {
      throw new Error("Pembayaran TUNAI wajib dari shift yang sedang buka (uang masuk laci). Tanpa shift, Owner bisa memakai QRIS, Transfer, E-Wallet, atau Bayar nanti.");
    }
  }
  const cashShortfall = tender.cashShortfall;
  if (cashShortfall > 0) {
    paymentMetadata.cashShortfall = cashShortfall;
  }

  let memberCustomer: typeof customers.$inferSelect | null = null;
  let memberAccount: typeof memberAccounts.$inferSelect | null = null;
  const memberPhone = input.memberPhone?.trim()
    ? normalizePhone(input.memberPhone)
    : null;
  const guestPhone = !input.customerId && !memberPhone && input.guestPhone?.trim()
    ? normalizePhone(input.guestPhone)
    : null;
  // Nama tamu dipakai sebagai identitas produksi/antar (BR-02) walau tanpa No WA.
  const guestName = input.guestName?.trim() || (guestPhone ? "Guest Customer" : null);

  if (input.customerId || memberPhone) {
    const [row] = await db
      .select({ customer: customers, account: memberAccounts })
      .from(customers)
      .leftJoin(memberAccounts, eq(memberAccounts.customerId, customers.id))
      .where(
        input.customerId
          ? eq(customers.id, input.customerId)
          : eq(customers.phone, memberPhone ?? ""),
      )
      .limit(1);

    if (!row?.customer || !row.account) {
      throw new Error("Member tidak ditemukan atau belum aktif.");
    }

    memberCustomer = row.customer;
    memberAccount = row.account;
  }

  let tableJoinCode: string | null = null;
  const created = await db.transaction(async (tx) => {
    // Shift dapat ditutup oleh tab lain selama validasi harga. Kunci sebelum efek pembayaran.
    if (openCashSession && (options.expectedShift !== undefined || input.offline)) {
      const [active] = await tx.select({ id: cashSessions.id }).from(cashSessions)
        .where(and(eq(cashSessions.id, openCashSession.id), eq(cashSessions.status, "open"),
          eq(cashSessions.openedBy, garage.user.id), eq(cashSessions.outletId, garage.profile.outlet.id)))
        .for("update");
      if (!active) {
        if (input.offline) throw new OfflineShiftClosedError(input.offline.offlineNo);
        throw shiftConflict();
      }
    }
    // Satu pembayaran QRIS/transfer = satu order (referensi dicek ganda).
    if (tender.uniqueReferences.length) {
      await assertPaymentReferencesUnused(tx, tender.uniqueReferences);
    }
    // Order kasir untuk meja: siapkan kode gabung (teman semeja bisa pesan
    // sendiri dari menu digital) & lepas kunci "Sedang dipilih".
    if (tableNumber) {
      const state = await lockTableSession(tx, garage.profile.outlet.id, tableNumber);
      tableJoinCode = state.session?.joinCode ?? newJoinCode();
      await tx
        .update(tableSessions)
        .set({
          joinCode: tableJoinCode,
          heldUntil: null,
          heldTokenHash: null,
          updatedAt: state.now,
        })
        .where(and(eq(tableSessions.outletId, garage.profile.outlet.id), eq(tableSessions.tableNumber, tableNumber)));
    }
    // Kunci sesi kas sampai transaksi commit: tutup shift memakai FOR UPDATE,
    // jadi tidak bisa menyelip sebelum kas order ini tercatat. Bukan FOR SHARE:
    // order lain kasir yang sama akan UPDATE baris ini juga → upgrade kunci deadlock.
    if (openCashSession) {
      const [lockedCashSession] = await tx
        .select({ id: cashSessions.id })
        .from(cashSessions)
        .where(and(eq(cashSessions.id, openCashSession.id), eq(cashSessions.status, "open")))
        .limit(1)
        .for("no key update");
      if (!lockedCashSession) {
        throw new Error("Open shift wajib dilakukan sebelum transaksi POS.");
      }
    }

    if (usedDiscountApprovalId) {
      // Bersyarat: approval yang sudah dipakai order lain ditolak (anti pakai ulang).
      const claimed = await tx
        .update(approvals)
        .set({
          payload: sql`${approvals.payload} || ${JSON.stringify({ usedByOrderNo: orderNo })}::jsonb`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(approvals.id, usedDiscountApprovalId),
            eq(approvals.status, "approved"),
            sql`not (${approvals.payload} ? 'usedByOrderNo')`,
          ),
        )
        .returning({ id: approvals.id });
      if (!claimed.length) {
        throw new Error("Approval diskon manual ini sudah dipakai untuk order lain. Ajukan approval baru.");
      }
    }

    let memberReward: {
      memberName: string;
      level: string;
      pointsEarned: number;
      totalPoints: number;
      upgradeNotification: string | null;
    } | null = null;

    const queueNo = await nextDailyQueueNo(tx, garage.profile.outlet.id);
    const [order] = await tx
      .insert(orders)
      .values({
        orderNo,
        queueNo,
        outletId: garage.profile.outlet.id,
        customerId: memberCustomer?.id ?? null,
        tableLabel,
        channel,
        subtotal,
        service,
        tax,
        discount,
        total,
        customerMode: memberCustomer ? "member" : guestPhone ? "guest" : "cashier",
        customerName: memberCustomer?.name ?? guestName,
        customerPhone: memberCustomer?.phone ?? guestPhone,
        clientRequestKey: options.requestKey ?? null,
        clientRequestFingerprint: options.requestKey ? options.fingerprint ?? null : null,
        createdBy: garage.user.id,
      })
      .returning();

    const insertedItems = await tx
      .insert(orderItems)
      .values(
        lines.map((line) => ({
          orderId: order.id,
          menuItemId: line.itemId,
          variantId: line.variantId,
          itemName: line.itemName,
          variantLabel: line.variantLabel,
          unitPrice: line.price,
          qty: line.qty,
          lineTotal: line.lineTotal,
          note: line.note?.trim() || null,
        })),
      )
      .returning();

    // ── INSERT PAYMENTS ──
    // Backward compat: kalau tidak split → 1 row method=paymentMethod amount=total.
    // Kalau split → N rows, satu per metode. Metadata tiap row punya kind=split + index/total.
    let payment: typeof payments.$inferSelect;
    let cashContribution = 0; // jumlah cash yang masuk kas (untuk update expectedCash)
    if (splits) {
      const insertedSplits = await tx
        .insert(payments)
        .values(
          splits.map((s, idx) => {
            const isCash = normalizePaymentMethod(s.method) === "cash";
            if (isCash) cashContribution += s.amount;
            return {
              orderId: order.id,
              cashSessionId: openCashSession?.id ?? null,
              method: s.method,
              amount: s.amount,
              metadata: {
                ...paymentMetadata,
                kind: "split" as const,
                splitIndex: idx + 1,
                splitTotal: splits.length,
                provider: s.provider ?? paymentMetadata.provider ?? null,
                reference: normalizePaymentReference(s.reference),
              },
            };
          }),
        )
        .returning();
      payment = insertedSplits[0];
    } else {
      const inserted = await tx
        .insert(payments)
        .values({
          orderId: order.id,
          cashSessionId: openCashSession?.id ?? null,
          method: paymentMethod,
          amount: total,
          metadata: paymentMetadata,
        })
        .returning();
      payment = inserted[0];
      if (normalizePaymentMethod(paymentMethod) === "cash") {
        cashContribution = total;
      }
    }

    if (cashContribution > 0 && openCashSession) {
      // Buku kas: hanya bagian tunai (split → bagian Cash saja; kembalian tidak masuk).
      await postDrawerCash(tx, {
        sessionId: openCashSession.id,
        delta: cashContribution,
        sourceType: "sale",
        sourceId: order.id,
        sourceRef: order.orderNo,
        actorUserId: garage.user.id,
        idempotencyKey: `sale:${order.id}`,
      });
    }

    if (voucherValidation?.valid) {
      const [voucherRow] = await tx
        .select()
        .from(vouchers)
        .where(eq(vouchers.code, voucherValidation.code))
        .limit(1);
      if (voucherRow) {
        await tx.insert(voucherRedemptions).values({
          voucherId: voucherRow.id,
          orderId: order.id,
          customerId: memberCustomer?.id ?? null,
          customerPhone: memberCustomer?.phone ?? guestPhone,
          discount: voucherDiscount,
        });
        // Atomik: kuota dicek & ditambah dalam satu UPDATE (dua kasir bersamaan
        // tidak bisa melewati batas pemakaian).
        const [claimed] = await tx
          .update(vouchers)
          .set({ usedCount: sql`${vouchers.usedCount} + 1`, updatedAt: new Date() })
          .where(
            and(
              eq(vouchers.id, voucherRow.id),
              or(isNull(vouchers.usageLimit), lt(vouchers.usedCount, vouchers.usageLimit)),
            ),
          )
          .returning({ id: vouchers.id });
        if (!claimed) throw new Error("Kuota voucher habis.");
      }
    }

    if (pointsRedeem.points > 0 && memberCustomer) {
      await redeemPointsForOrder(tx, {
        customerId: memberCustomer.id,
        orderId: order.id,
        points: pointsRedeem.points,
        discount: pointsRedeem.discount,
        source: "POS",
      });
    }

    // Pesanan hanya berisi produk jadi (mineral, rokok) → tanpa tiket produksi.
    const tickets = ticketDrafts.length === 0 ? [] : await tx
      .insert(kitchenTickets)
      .values(
        ticketDrafts.map((ticket) => ({
          ticketNo: ticket.ticketNo,
          orderId: order.id,
          tableLabel: order.tableLabel,
          channel,
          station: ticket.station,
          status: "queue",
          elapsed: 0,
          priority: "normal",
          targetMinutes: ticket.targetMinutes,
          targetGroup: ticket.targetGroup,
          items: ticket.items,
          itemNotes: ticket.itemNotes,
          customerName: order.customerName,
          orderNo: order.orderNo,
        })),
      )
      .returning();
    await insertProductionTicketItems(tx, {
      order,
      tickets,
      lines: insertedItems,
      menuInfo: productionMenuInfo,
    });
    if (input.offline) {
      await closeOfflineProductionTickets(tx, tickets.map((ticket) => ticket.id), garage.user.name);
    }
    const partnerTickets = await createPartnerTicketsForOrder(tx, {
      order: { id: order.id, orderNo: order.orderNo, tableLabel: order.tableLabel, customerName: order.customerName, outletId: garage.profile.outlet.id, channel },
      lines: insertedItems,
      links: partnerLinks,
      targetMinutes: settings.partnerSlaEscalateMinutes + 10,
    });
    const ticketNos = [...tickets.map((ticket) => ticket.ticketNo), ...partnerTickets.map((ticket) => ticket.ticketNo)];
    const ticketNo = ticketNos[0] ?? makeTicketNo();

    const recipeRows = await tx
      .select({
        itemName: orderItems.itemName,
        orderQty: orderItems.qty,
        recipeQty: menuRecipes.qty,
        recipeUnit: menuRecipes.unit,
        recipeWastePct: menuRecipes.wastePct,
        inventorySku: menuRecipes.inventorySku,
        inventoryName: inventoryItems.name,
        inventoryMin: inventoryItems.min,
        inventoryUnit: inventoryItems.unit,
      })
      .from(orderItems)
      .innerJoin(
        menuRecipes,
        and(
          eq(orderItems.menuItemId, menuRecipes.menuItemId),
          eq(menuRecipes.status, "active"),
          or(eq(menuRecipes.variantId, orderItems.variantId), eq(menuRecipes.variantId, "all")),
        ),
      )
      .leftJoin(inventoryItems, eq(menuRecipes.inventorySku, inventoryItems.sku))
      .where(eq(orderItems.orderId, order.id));

    const stockWarnings: Array<{ sku: string | null; name: string; message: string }> = [];
    for (const recipe of recipeRows) {
      if (!recipe.inventorySku) {
        stockWarnings.push({
          sku: null,
          name: recipe.itemName,
          message: "Resep tidak punya SKU bahan.",
        });
        continue;
      }

      // Apply waste percentage: deductQty = (recipeQty * orderQty) * (1 + wastePct/100)
      const wasteMultiplier = 1 + (recipe.recipeWastePct ?? 0) / 100;
      const outletStock = await ensureLocationStock(tx, {
        sku: recipe.inventorySku,
        locationType: "outlet",
        locationKey: outletLocationKey(garage.profile.outlet.id),
        outletId: garage.profile.outlet.id,
        min: recipe.inventoryMin ?? 0,
        movement: "Outlet stock initialized",
      });
      const deductQty = Number(
        (recipe.recipeQty * recipe.orderQty * wasteMultiplier).toFixed(3),
      );
      const nextOnHand = Number((outletStock.onHand - deductQty).toFixed(4));
      if (nextOnHand < outletStock.min) {
        stockWarnings.push({
          sku: recipe.inventorySku,
          name: recipe.inventoryName ?? recipe.itemName,
          message: `Stok outlet setelah order di bawah minimum (${nextOnHand} ${recipe.recipeUnit}).`,
        });
      }

      // Potong RELATIF (onHand − qty) di DB: dua penjualan bersamaan dengan bahan sama
      // tidak saling menimpa nilai absolut (S7). Status dihitung dari hasil terbaru.
      const [deducted] = await tx
        .update(inventoryLocationStocks)
        .set({
          onHand: sql`round((${inventoryLocationStocks.onHand} - ${deductQty})::numeric, 4)::real`,
          movement: `Auto deduct ${order.orderNo}`,
          updatedAt: new Date(),
        })
        .where(eq(inventoryLocationStocks.id, outletStock.id))
        .returning({ onHand: inventoryLocationStocks.onHand });
      await tx
        .update(inventoryLocationStocks)
        .set({ status: inventoryStatusFor(deducted?.onHand ?? nextOnHand, outletStock.min) })
        .where(eq(inventoryLocationStocks.id, outletStock.id));
      const wasteNote =
        (recipe.recipeWastePct ?? 0) > 0
          ? ` (incl. ${recipe.recipeWastePct}% waste)`
          : "";
      await tx.insert(stockMovements).values({
        itemSku: recipe.inventorySku,
        type: "recipe_deduct",
        note: `${order.orderNo} ${recipe.orderQty}x ${recipe.itemName}${wasteNote} outlet ${garage.profile.outlet.id}`,
        qty: -deductQty,
        actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      });
      // Stok fisik tunggal = WMS: bahan yang dikelola WMS ikut terpotong di gudang.
      const wmsResult = await consumeSaleStockInWms(tx, recipe.inventorySku, deductQty, order.orderNo, garage.user.id, recipe.inventoryUnit, recipe.recipeUnit);
      if (wmsResult.shortage > 0) {
        stockWarnings.push({
          sku: recipe.inventorySku,
          name: recipe.inventoryName ?? recipe.itemName,
          message: `Terjual melebihi stok gudang tercatat (kurang ${wmsResult.shortage} ${recipe.recipeUnit}) — cek receiving/opname.`,
        });
      }
    }

    if (recipeRows.length) {
      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
        action: `Recipe stock deducted ${order.orderNo}`,
        object: order.tableLabel,
        device: garage.profile.deviceLabel,
        status: stockWarnings.length ? "warning" : "recorded",
        metadata: {
          orderId: order.id,
          recipeLines: recipeRows.length,
          warnings: stockWarnings,
          source: "pos_order",
        },
      });
    }

    if (tableNumber) {
      // Jangan reset cleanedAt ke null: itu membuat bill rombongan sebelumnya
      // (sudah dibersihkan) muncul lagi. Tamu baru di meja kotor → window baru.
      const newPartyStart = await newPartyWindowStart(
        tx,
        garage.profile.outlet.id,
        tableNumber,
        order.createdAt,
      );
      const tableSessionValues = {
        outletId: garage.profile.outlet.id,
        tableNumber,
        tableLabel: tableLabelForNumber(tableNumber),
        status: "paid",
        currentOrderId: order.id,
        needsCleaning: false,
        ...(newPartyStart ? { cleanedAt: newPartyStart } : {}),
        lastStatusAt: new Date(),
        updatedAt: new Date(),
      };

      await tx
        .insert(tableSessions)
        .values(tableSessionValues)
        .onConflictDoUpdate({
          target: [tableSessions.outletId, tableSessions.tableNumber],
          set: tableSessionValues,
        });
    }

    if (memberCustomer && memberAccount) {
      const beforeLevel = normalizeMemberLevel(memberCustomer.cardTier ?? memberCustomer.tier);
      const { pointsEarned } = calculateEarnedPointsWithSettings(
        subtotal - discount,
        beforeLevel,
        settings,
      );
      const annualSpend = await annualPaidSpendForCustomer(memberCustomer.id, tx, total);
      const earnedLevel = memberLevelForAnnualSpend(annualSpend);
      const afterLevel =
        beforeLevel === "Ultra"
          ? "Ultra"
          : memberLevelRank(earnedLevel) > memberLevelRank(beforeLevel)
            ? earnedLevel
            : beforeLevel;
      const upgradeNotification =
        afterLevel !== beforeLevel ? `Selamat, level member naik ke ${afterLevel}.` : null;

      // Relatif (points + n), bukan nilai absolut terbaca sebelum transaksi:
      // tidak menimpa potongan poin di atas / transaksi paralel.
      const [afterRow] = await tx
        .update(customers)
        .set({
          points: sql`${customers.points} + ${pointsEarned}`,
          tier: afterLevel,
          cardTier: afterLevel,
          visits: sql`${customers.visits} + 1`,
          lastOrder: `${channel} ${orderNo}`,
          flag: upgradeNotification ?? memberCustomer.flag,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, memberCustomer.id))
        .returning({ points: customers.points });
      const totalPoints = afterRow?.points ?? memberCustomer.points + pointsEarned;

      await tx.insert(memberTransactions).values({
        customerId: memberCustomer.id,
        source: "POS",
        orderId: order.id,
        amount: total,
        pointsEarned,
        levelBefore: beforeLevel,
        levelAfter: afterLevel,
        upgradeNotification,
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      });

      await grantFirstTransactionReferral(tx, {
        customer: memberCustomer,
        orderId: order.id,
        level: afterLevel,
        now: new Date(),
      });

      memberReward = {
        memberName: memberCustomer.name,
        level: afterLevel,
        pointsEarned,
        totalPoints,
        upgradeNotification,
      };
    }

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: input.offline ? `Create order ${orderNo} (offline ${input.offline.offlineNo})` : `Create order ${orderNo}`,
      object: order.tableLabel,
      device: garage.profile.deviceLabel,
      status: "recorded",
      metadata: {
        orderId: order.id,
        ticketIds: tickets.map((ticket) => ticket.id),
        ticketNos,
        tableNumber,
        customerId: memberCustomer?.id ?? null,
        ...(input.offline
          ? {
              actionType: "offline_sale",
              offlineNo: input.offline.offlineNo,
              offlineSoldAt: input.offline.soldAt,
              cashSessionId: openCashSession?.id ?? null,
            }
          : {}),
      },
    });

    const receipt = {
      invoiceNo,
      invoiceStatus: "issued",
      orderNo,
      queueNo: order.queueNo ?? null,
      ticketNo,
      ticketNos,
      createdAt: order.createdAt.toISOString(),
      outlet: {
        code: garage.profile.outlet.code,
        name: garage.profile.outlet.name,
      },
      cashier: {
        name: garage.user.name,
        role: garage.profile.role,
        device: garage.profile.deviceLabel,
      },
      tableLabel: order.tableLabel,
      tableJoinCode,
      channel,
      payment: {
        method: paymentMethod,
        provider: input.paymentProvider ?? null,
        reference: input.paymentReference?.trim() || null,
        cashReceived: input.cashReceived ?? null,
        change:
          input.cashReceived !== undefined
            ? Math.max(0, input.cashReceived - total)
            : null,
      },
      items: lines.map((line) => ({
        name: line.itemName,
        variant: line.variantLabel,
        qty: line.qty,
        unitPrice: line.price,
        lineTotal: line.lineTotal,
      })),
      subtotal,
      service,
      tax,
      discount,
      total,
      memberReward,
      settings: receiptSettingsPayload(settings),
      brand: receiptBrand,
    };

    await tx.insert(printJobs).values({
      jobType: "receipt",
      target: "cashier",
      status: "pending",
      orderId: order.id,
      ticketNo: null,
      payload: { receipt },
    });

    return {
      orderRow: order,
      itemRows: insertedItems,
      paymentRow: payment,
      orderNo,
      ticketNo,
      ticketNos,
      subtotal,
      service,
      tax,
      discount,
      total,
      memberReward,
      receipt,
    };
  });

  // Credit kasir fee for paid order (outside transaction so a fee failure does
  // not roll back the POS order).
  const orderPaidPayload = {
    orderId: created.orderRow.id,
    staffUserId: garage.user.id,
    staffRole: garage.profile.role,
    outletId: garage.profile.outlet.id,
  };
  try {
    const feeRates = staffFeeRatesFromSettings(
      await getAppSettings(garage.profile.outlet.id),
    );
    await recordOrderPaidEarnings({ ...orderPaidPayload, fees: feeRates });
  } catch (error) {
    await enqueueFailedEarning("order_paid", orderPaidPayload, error);
  }

  // Payroll V2 — akumulasi fee pool (behind flag PAYROLL_V2_ENABLED). Non-blocking.
  try {
    const { accumulateFeePoolFromOrder } = await import("@/lib/garage-fee-pool");
    await accumulateFeePoolFromOrder(orderPaidPayload.orderId);
  } catch (error) {
    await enqueueFailedEarning("fee_pool_accumulate", orderPaidPayload, error);
  }

  // Potong stok bahan otomatis dari resep (bila diaktifkan di Pengaturan).
  if (settings.inventoryAutoDeduct) {
    try {
      await applyRecipeStockDeduction({
        lines: lines.map((l) => ({
          itemId: l.itemId,
          variantId: l.variantId,
          qty: l.qty,
          itemName: l.itemName,
        })),
        orderNo,
        actor: garage.user.name,
      });
    } catch (error) {
      console.warn(
        "[garage] auto-deduct stok gagal:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  // Stok WMS tidak lagi dipotong di sini: potong stok resep di dalam transaksi
  // order (consumeSaleStockInWms) sudah memotong gudang WMS — memanggil
  // processPosSale lagi akan memotong dua kali.

  const invoicePdfPath = `/api/orders/${created.orderRow.id}/invoice`;

  // Setiap order POS dapat link tracking + token (akses-kontrol acak) supaya
  // kasir selalu bisa salin link / cetak PDF, dan guest yang baru kasih WA di
  // layar sukses tetap dapat link. WhatsApp hanya dibuat kalau ada nomor.
  const invoiceCustomerPhone = memberCustomer?.phone ?? guestPhone;
  const trackingToken = created.orderRow.invoiceTrackingToken ?? makeInvoiceTrackingToken();
  const invoiceWhatsappUrl = invoiceCustomerPhone
    ? makeWhatsappInvoiceUrl({
        phone: invoiceCustomerPhone,
        orderNo,
        tableLabel,
        total,
        items: lines,
        invoiceUrl: invoiceWebUrl(trackingToken),
      })
    : null;

  await db
    .update(orders)
    .set({
      invoiceTrackingToken: trackingToken,
      whatsappInvoiceUrl: invoiceWhatsappUrl,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, created.orderRow.id));

  if (cashShortfall > 0) {
    await createAuditLog({
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Kekurangan tunai order offline",
      object: created.orderNo,
      device: garage.profile.deviceLabel,
      status: "warning",
      metadata: { cashReceived: input.cashReceived, total: created.total, cashShortfall },
    });
  }

  const invoiceWebPathValue = invoiceWebPath(trackingToken);
  return {
    orderId: created.orderRow.id,
    orderNo: created.orderNo,
    queueNo: created.receipt.queueNo ?? null,
    ticketNo: created.ticketNo,
    ticketNos: created.ticketNos,
    subtotal: created.subtotal,
    service: created.service,
    tax: created.tax,
    discount: created.discount,
    total: created.total,
    memberReward: created.memberReward,
    invoicePdfUrl: invoicePdfPath,
    invoiceWebUrl: invoiceWebPathValue,
    whatsappInvoiceUrl: invoiceWhatsappUrl,
    receipt: {
      ...created.receipt,
      customer: {
        name: memberCustomer?.name ?? guestName,
        phone: invoiceCustomerPhone,
      },
      invoicePdfUrl: invoicePdfPath,
      invoiceWebUrl: invoiceWebPathValue,
      whatsappInvoiceUrl: invoiceWhatsappUrl,
    },
  };
}

export class KitchenTransitionError extends Error {
  constructor(
    public readonly from: string,
    public readonly to: string,
  ) {
    super(`Kitchen ticket cannot move from "${from}" to "${to}"`);
    this.name = "KitchenTransitionError";
  }
}

export class TicketClaimError extends Error {
  constructor(public readonly claimedByName: string) {
    super(`Ticket sudah diambil oleh ${claimedByName}`);
    this.name = "TicketClaimError";
  }
}

const ticketClaimManagerRoles = ["Owner", "Manajer"];

// Waiter belum boleh mengambil sebelum helper Bar/Dapur ACC serah-terima.
export class HandoverRequiredError extends Error {
  constructor() {
    super("Belum dipanggil helper Bar/Dapur — tunggu panggilan ambil.");
    this.name = "HandoverRequiredError";
  }
}

export class HandoverPermissionError extends Error {
  constructor(public readonly station: string) {
    super(
      `Akun ini bukan helper/workstation ${productionStationLabel(station)} — tidak bisa ACC serah-terima.`,
    );
    this.name = "HandoverPermissionError";
  }
}

/**
 * Helper Bar/Dapur ACC produk READY (cek fisik: item, Nama, Meja) lalu
 * memanggil waiter. waiterUserId = waiter yang ditugaskan (dapat notifikasi &
 * fee antar); null = siapa saja (waiter pertama yang tap "Saya ambil").
 * Bisa diulang untuk mengganti waiter selama belum diantar.
 */
async function findActiveWaiter(waiterUserId: string) {
  const [row] = await getDb()
    .select({ id: user.id, name: user.name, role: staffProfiles.role, status: staffProfiles.status })
    .from(user)
    .innerJoin(staffProfiles, eq(staffProfiles.userId, user.id))
    .where(eq(user.id, waiterUserId))
    .limit(1);
  if (!row || row.role !== "Waiter" || row.status !== "active") return null;
  return { id: row.id, name: row.name };
}

async function handoverKitchenTicketImpl(
  ticketNo: string,
  waiterUserId: string | null,
  garage: GarageSession,
) {
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!ticket) return null;
  if (ticket.status !== "ready") {
    throw new KitchenTransitionError(ticket.status, "handover");
  }
  if (!canHandoverStation(garage.profile.role, garage.profile.workstation, ticket.station)) {
    throw new HandoverPermissionError(ticket.station);
  }

  let waiter: { id: string; name: string } | null = null;
  if (waiterUserId) {
    waiter = await findActiveWaiter(waiterUserId);
    if (!waiter) {
      throw new HandoverPermissionError(ticket.station);
    }
  }

  const now = new Date();
  const [updated] = await db
    .update(kitchenTickets)
    .set({
      handoverAt: now,
      handoverByName: garage.user.name,
      claimedBy: waiter?.id ?? null,
      claimedByName: waiter?.name ?? null,
      claimedAt: waiter ? now : null,
      updatedAt: now,
    })
    .where(and(eq(kitchenTickets.id, ticket.id), eq(kitchenTickets.status, "ready")))
    .returning();
  if (!updated) {
    throw new KitchenTransitionError(ticket.status, "handover");
  }

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Production ticket handed over",
    object: updated.ticketNo,
    device: garage.profile.deviceLabel,
    status: "handover",
    metadata: {
      orderNo: updated.orderNo,
      customerName: updated.customerName,
      tableLabel: updated.tableLabel,
      station: updated.station,
      waiter: waiter?.name ?? "siapa saja",
      previousWaiter: ticket.claimedByName ?? null,
      workstation: garage.profile.workstation ?? null,
    },
  });
  await notifyReadyToDeliver(updated, waiter, garage).catch((error) =>
    console.error("[notifications] siap antar gagal", error),
  );
  return updated;
}

/**
 * V2 (temuan F-03): "Siap · Panggil" benar-benar sampai ke waiter. Hanya pesanan
 * dine-in bermeja (pickup/take away/delivery tidak diantar waiter). Antar parsial
 * didukung per tiket, jadi body menyebut stasiun lain yang masih diproses.
 * Panggil ulang = handover_at baru = notifikasi baru (sengaja, dipicu staf).
 */
async function notifyReadyToDeliver(
  ticket: typeof kitchenTickets.$inferSelect,
  waiter: { id: string; name: string } | null,
  garage: GarageSession,
) {
  if (!ticket.orderId || !ticket.tableLabel?.trim() || !ticket.handoverAt) return;
  const db = getDb();
  const [order] = await db
    .select({ fulfillment: orders.fulfillment, outletId: orders.outletId })
    .from(orders)
    .where(eq(orders.id, ticket.orderId))
    .limit(1);
  if (!order || order.fulfillment === "takeaway" || order.fulfillment === "delivery") return;
  const siblings = await db
    .select({ station: kitchenTickets.station, status: kitchenTickets.status })
    .from(kitchenTickets)
    .where(and(eq(kitchenTickets.orderId, ticket.orderId), ne(kitchenTickets.id, ticket.id)));
  const stationName = (station: string | null) => (normalizeProductionStation(station) === "Bar" ? "Bar" : "Dapur");
  const pending = siblings.filter((row) => row.status === "queue" || row.status === "cooking").map((row) => stationName(row.station));
  const floor = floorForTable(ticket.tableLabel, await outletFloorMap(order.outletId ?? garage.profile.outlet.id));
  const guest = ticket.customerName?.trim() ? splitOrderIdentity(ticket.customerName, ticket.tableLabel).customer : null;
  await notifyStaff({
    outletId: order.outletId ?? garage.profile.outlet.id,
    audience: waiter ? "user" : "waiter",
    userId: waiter?.id ?? null,
    kind: "ready_to_deliver",
    severity: "urgent",
    title: `${floor ? `${floorLabel(floor)} · ` : ""}${ticket.tableLabel} · ${stationName(ticket.station)} siap diantar`,
    body: `${guest ? `${guest} · ` : ""}${ticket.orderNo}${pending.length ? ` · ${[...new Set(pending)].join(" & ")} masih diproses` : " · pesanan lengkap"}`,
    url: "/os?module=waiter",
    orderId: ticket.orderId,
    dedupKey: `ready_to_deliver:${ticket.id}:${ticket.handoverAt.getTime()}`,
  });
}

/** Waiter aktif (sedang login) + jumlah antaran berjalan — untuk dipanggil helper. */
// Semua waiter aktif (tidak harus sedang login): waiter cukup mengambil pesanan di meja
// saji, helper Bar/Dapur yang tap nama mereka saat "Diambil".
export async function listCallableWaiters(outletId?: string) {
  const db = getDb();
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(staffProfiles)
    .innerJoin(user, eq(user.id, staffProfiles.userId))
    .where(
      and(
        eq(staffProfiles.role, "Waiter"),
        eq(staffProfiles.status, "active"),
        // Akun kurir (delivery) tidak mengantar ke meja.
        or(isNull(staffProfiles.workstation), ne(staffProfiles.workstation, "kurir")),
        outletId ? eq(staffProfiles.outletId, outletId) : undefined,
      ),
    );
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  if (!unique.length) return [];
  const loads = await db
    .select({ claimedBy: kitchenTickets.claimedBy, n: count(kitchenTickets.id) })
    .from(kitchenTickets)
    .where(
      and(
        eq(kitchenTickets.status, "ready"),
        inArray(
          kitchenTickets.claimedBy,
          unique.map((row) => row.id),
        ),
      ),
    )
    .groupBy(kitchenTickets.claimedBy);
  const loadById = new Map(loads.map((row) => [row.claimedBy, Number(row.n)]));
  return unique
    .map((row) => ({ id: row.id, name: row.name, activeDeliveries: loadById.get(row.id) ?? 0 }))
    .sort((a, b) => a.activeDeliveries - b.activeDeliveries || a.name.localeCompare(b.name));
}

// Waiter klaim tiket "Saya antar": kunci tiket ke dirinya supaya waiter lain
// tidak ikut jalan, dan fee antar nanti jatuh ke pengklaim.
async function claimKitchenTicketImpl(ticketNo: string, garage: GarageSession) {
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!ticket) return null;
  // PICKUP hanya setelah Bar/Dapur menyatakan READY (producer owns ready)
  // dan helper station sudah ACC serah-terima / memanggil waiter.
  if (ticket.status !== "ready") {
    throw new KitchenTransitionError(ticket.status, "picked_up");
  }
  if (!ticket.handoverAt) {
    throw new HandoverRequiredError();
  }
  if (ticket.claimedBy && ticket.claimedBy !== garage.user.id) {
    throw new TicketClaimError(ticket.claimedByName ?? "waiter lain");
  }
  const [updated] = await db
    .update(kitchenTickets)
    .set({
      claimedBy: garage.user.id,
      claimedByName: garage.user.name ?? "Waiter",
      claimedAt: new Date(),
      updatedAt: new Date(),
    })
    // Bersyarat: dua waiter menekan bersamaan → hanya satu yang menang.
    .where(
      and(
        eq(kitchenTickets.ticketNo, ticketNo),
        eq(kitchenTickets.status, "ready"),
        or(isNull(kitchenTickets.claimedBy), eq(kitchenTickets.claimedBy, garage.user.id)),
      ),
    )
    .returning();
  if (!updated) {
    const [latest] = await db
      .select({ claimedByName: kitchenTickets.claimedByName, status: kitchenTickets.status })
      .from(kitchenTickets)
      .where(eq(kitchenTickets.ticketNo, ticketNo))
      .limit(1);
    if (latest && latest.status !== "ready") {
      throw new KitchenTransitionError(latest.status, "picked_up");
    }
    throw new TicketClaimError(latest?.claimedByName ?? "waiter lain");
  }
  if (updated) {
    await createAuditLog({
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "Production ticket picked up",
      object: updated.ticketNo,
      device: garage.profile.deviceLabel,
      status: "picked_up",
      metadata: {
        orderNo: updated.orderNo,
        customerName: updated.customerName,
        tableLabel: updated.tableLabel,
        station: updated.station,
      },
    });
  }
  return updated ?? null;
}

// Lepas klaim (batal antar). Hanya pengklaim atau manager.
async function releaseKitchenTicketImpl(ticketNo: string, garage: GarageSession) {
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!ticket) return null;
  const isManager = ticketClaimManagerRoles.includes(garage.profile.role);
  if (ticket.claimedBy && ticket.claimedBy !== garage.user.id && !isManager) {
    throw new TicketClaimError(ticket.claimedByName ?? "waiter lain");
  }
  const [updated] = await db
    .update(kitchenTickets)
    .set({ claimedBy: null, claimedByName: null, claimedAt: null, updatedAt: new Date() })
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .returning();
  return updated ?? null;
}

// Antar tiket: hanya pengklaim (atau manager) yang boleh. Kalau belum diklaim,
// auto-klaim ke yang mengantar supaya fee jelas. Fee delivered dikredit ke
// garage.user di updateKitchenStatus → otomatis ke pengklaim.
// Helper Bar/Dapur tap nama waiter yang mengambil pesanan di meja saji → tiket langsung
// "delivered" atas nama waiter itu (fee antar ke waiter). Waiter tidak menekan apa pun.
async function pickupKitchenTicketImpl(
  ticketNo: string,
  waiterUserId: string,
  garage: GarageSession,
) {
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!ticket) return null;
  if (ticket.status === "delivered") return ticket;
  if (ticket.status !== "ready") {
    throw new KitchenTransitionError(ticket.status, "delivered");
  }
  if (!canHandoverStation(garage.profile.role, garage.profile.workstation, ticket.station)) {
    throw new HandoverPermissionError(ticket.station);
  }
  const waiter = await findActiveWaiter(waiterUserId);
  if (!waiter) {
    throw new HandoverPermissionError(ticket.station);
  }

  const now = new Date();
  await db
    .update(kitchenTickets)
    .set({
      handoverAt: ticket.handoverAt ?? now,
      handoverByName: ticket.handoverByName ?? garage.user.name,
      claimedBy: waiter.id,
      claimedByName: waiter.name,
      claimedAt: now,
      updatedAt: now,
    })
    .where(and(eq(kitchenTickets.id, ticket.id), eq(kitchenTickets.status, "ready")));

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Production ticket picked up",
    object: ticket.ticketNo,
    device: garage.profile.deviceLabel,
    status: "picked_up",
    metadata: {
      orderNo: ticket.orderNo,
      tableLabel: ticket.tableLabel,
      station: ticket.station,
      waiter: waiter.name,
      workstation: garage.profile.workstation ?? null,
    },
  });

  return updateKitchenStatus(ticketNo, "delivered", garage, {
    deliveredBy: { userId: waiter.id, name: waiter.name },
  });
}

/**
 * Serahkan langsung (owner, Okt 2026): kasir/helper menyerahkan pesanan sendiri
 * ke pelanggan (ambil di kasir, take away, tidak perlu waiter) → tiket langsung
 * Diantar atas nama petugas tanpa ACC waiter. Tiket yang masih dibuat ditandai
 * READY (QC) dulu.
 */
async function serveTicketDirectImpl(ticketNo: string, garage: GarageSession) {
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!ticket) return null;
  if (ticket.status === "delivered") return ticket;
  if (!canHandoverStation(garage.profile.role, garage.profile.workstation, ticket.station)) {
    throw new HandoverPermissionError(ticket.station);
  }
  if (ticket.status === "cooking") {
    await updateKitchenStatus(ticketNo, "ready", garage, { qcConfirmed: true });
  } else if (ticket.status !== "ready") {
    throw new KitchenTransitionError(ticket.status, "delivered");
  }
  const now = new Date();
  await db
    .update(kitchenTickets)
    .set({
      handoverAt: ticket.handoverAt ?? now,
      handoverByName: ticket.handoverByName ?? garage.user.name,
      claimedBy: garage.user.id,
      claimedByName: garage.user.name,
      claimedAt: now,
      updatedAt: now,
    })
    .where(and(eq(kitchenTickets.id, ticket.id), eq(kitchenTickets.status, "ready")));
  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Production ticket served directly",
    object: ticket.ticketNo,
    device: garage.profile.deviceLabel,
    status: "served_direct",
    metadata: {
      orderNo: ticket.orderNo,
      tableLabel: ticket.tableLabel,
      station: ticket.station,
      workstation: garage.profile.workstation ?? null,
    },
  });
  return updateKitchenStatus(ticketNo, "delivered", garage, {
    deliveredBy: { userId: garage.user.id, name: garage.user.name },
  });
}

async function deliverClaimedTicketImpl(ticketNo: string, garage: GarageSession) {
  const db = getDb();
  const [ticket] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);
  if (!ticket) return null;
  const isManager = ticketClaimManagerRoles.includes(garage.profile.role);
  if (ticket.claimedBy && ticket.claimedBy !== garage.user.id && !isManager) {
    throw new TicketClaimError(ticket.claimedByName ?? "waiter lain");
  }
  if (ticket.status !== "ready" && ticket.status !== "delivered") {
    throw new KitchenTransitionError(ticket.status, "delivered");
  }
  if (ticket.status === "ready" && !ticket.handoverAt && !isManager) {
    throw new HandoverRequiredError();
  }
  if (!ticket.claimedBy) {
    await db
      .update(kitchenTickets)
      .set({
        claimedBy: garage.user.id,
        claimedByName: garage.user.name ?? "Waiter",
        claimedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(kitchenTickets.id, ticket.id));
  }
  return updateKitchenStatus(ticketNo, "delivered", garage);
}

// Production Hub: akun tidak ditugaskan ke workstation tiket ini (BR-07/08).
export class ProductionPermissionError extends Error {
  constructor(public readonly station: string) {
    super(
      `Akun ini tidak ditugaskan ke workstation ${productionStationLabel(station)}. ` +
        "READY hanya boleh ditandai oleh Bar/Dapur, Kasir, atau Manajer.",
    );
    this.name = "ProductionPermissionError";
  }
}

// READY wajib didahului QC (item, qty, varian, catatan sudah dicek).
export class ProductionQcRequiredError extends Error {
  constructor() {
    super("Konfirmasi QC dulu sebelum menandai READY.");
    this.name = "ProductionQcRequiredError";
  }
}

// Mengembalikan tiket READY ke PROCESSING wajib alasan & belum diambil waiter.
export class ProductionReopenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductionReopenError";
  }
}

/**
 * Setelah satu tiket menjadi READY / DELIVERED: bila SEMUA tiket hidup order itu siap → tiket SELESAI dicetak +
 * kabar "semua siap" ke pelanggan & kasir (sekali per order); bila semua sudah diserahkan → kabar "diserahkan".
 * Dipakai Bar/Dapur (updateKitchenStatus) dan Partner Hub (mitra / staf a.n. mitra menandai Siap) — `garage` null
 * bila yang menekan adalah mitra dari Portal Mitra. Tidak pernah melempar (non-blocking).
 */
export async function announceTicketsProgress(orderId: string, status: "ready" | "delivered", garage: GarageSession | null) {
  try {
    const siblings = await getDb()
      .select({ status: kitchenTickets.status })
      .from(kitchenTickets)
      .where(eq(kitchenTickets.orderId, orderId));
    const live = siblings.filter((row) => !["rejected", "canceled", "cancelled"].includes(row.status));
    if (status === "ready" && live.length && live.every((row) => row.status === "ready" || row.status === "delivered")) {
      // Production Hub V4: tiket SELESAI masuk antrean cetak (idempoten per order).
      // V2 (F-14): dua stasiun READY bersamaan bisa sama-sama melihat "semua siap".
      // Antrean cetak memakai advisory lock per order → hanya pemanggil yang MEMBUAT
      // job yang mengumumkan (chat/push pelanggan sekali). Gagal enqueue → tetap umumkan.
      let firstAllReady = true;
      try {
        const { enqueueOrderCompletionPrint } = await import("@/lib/production-completion-print");
        const queued = await enqueueOrderCompletionPrint(orderId, garage);
        if (queued && !queued.created) firstAllReady = false;
      } catch (error) {
        console.error("[completion-print] enqueue gagal", error);
      }
      if (firstAllReady) await announceOrderProgress(orderId, "all_ready");
    } else if (status === "delivered" && live.length && live.every((row) => row.status === "delivered")) {
      await announceOrderProgress(orderId, "handed");
    }
  } catch {
    /* non-blocking */
  }
}

async function updateKitchenStatusImpl(
  ticketNo: string,
  status: string,
  garage: GarageSession,
  options: {
    qcConfirmed?: boolean;
    reason?: string;
    // Helper Bar/Dapur menandai "Diambil" atas nama waiter: nama pengantar & fee
    // antar dicatat untuk waiter ini, bukan untuk akun helper yang menekan.
    deliveredBy?: { userId: string; name: string };
  } = {},
) {
  const db = getDb();
  const [current] = await db
    .select()
    .from(kitchenTickets)
    .where(eq(kitchenTickets.ticketNo, ticketNo))
    .limit(1);

  if (!current) {
    return null;
  }

  if (current.status === status) {
    return current;
  }

  if (!canTransitionKitchenStatus(current.status, status)) {
    throw new KitchenTransitionError(current.status, status);
  }

  // Transisi produksi (MULAI / READY / kembalikan) milik workstation tiket.
  // Delivered tetap domain waiter (lihat deliverClaimedTicket).
  const reopening = current.status === "ready" && status === "cooking";
  if (status === "cooking" || status === "ready") {
    if (!canOperateStation(garage.profile.role, garage.profile.workstation, current.station)) {
      throw new ProductionPermissionError(current.station);
    }
  }
  if (status === "ready") {
    if (options.qcConfirmed !== true) {
      throw new ProductionQcRequiredError();
    }
    // Porsi yang masih di batch aktif belum ter-allocate → tiket belum lengkap.
    const pendingBatches = await pendingBatchNosForTicket(db, current.id);
    if (pendingBatches.length) {
      throw new ProductionBatchPendingError(pendingBatches);
    }
  }
  const reopenReason = options.reason?.trim() ?? "";
  if (reopening) {
    if (reopenReason.length < 3) {
      throw new ProductionReopenError("Alasan wajib diisi untuk mengembalikan tiket ke PROCESSING.");
    }
    if (current.claimedBy) {
      throw new ProductionReopenError(
        `Tiket sudah diambil ${current.claimedByName ?? "waiter"} — tidak bisa dikembalikan.`,
      );
    }
  }

  const now = new Date();
  const actorName = garage.user.name;
  const update: Partial<typeof kitchenTickets.$inferInsert> = {
    status,
    updatedAt: now,
  };

  if (status === "cooking" && !current.acceptedAt) {
    update.acceptedAt = now;
    update.acceptedByName = actorName;
  }

  if (reopening) {
    update.readyAt = null;
    update.readyByName = null;
    update.issueReason = reopenReason;
    update.issueAt = now;
    // Panggilan helper batal: produk kembali diproses.
    update.handoverAt = null;
    update.handoverByName = null;
  }

  if (status === "ready") {
    const acceptedAt = current.acceptedAt ?? current.createdAt;
    // SLA (owner, Okt 2026): sejak pesanan masuk ke station, sama dengan layar.
    const productionMinutes = minutesBetween(current.createdAt, now) ?? 0;

    if (!current.acceptedAt) {
      update.acceptedAt = acceptedAt;
      update.acceptedByName = current.acceptedByName ?? actorName;
    }

    update.readyAt = now;
    update.readyByName = actorName;
    update.elapsed = productionMinutes;
    update.priority = productionMinutes > current.targetMinutes ? "late" : "normal";
  }

  if (status === "delivered") {
    update.deliveredAt = now;
    update.deliveredByName = options.deliveredBy?.name ?? actorName;
  }

  // Optimistic lock: hanya update kalau status DB masih sama dgn yg kita baca.
  // Mencegah race 2 koki tap "Ready" bersamaan → double-credit staff fee.
  const [ticket] = await db
    .update(kitchenTickets)
    .set(update)
    .where(
      and(
        eq(kitchenTickets.ticketNo, ticketNo),
        eq(kitchenTickets.status, current.status),
      ),
    )
    .returning();

  // Kalau ticket tidak ke-update (rows=0), berarti agent lain sudah duluan
  // ubah status. Treat as success idempotent — return state terbaru tanpa
  // credit fee/audit ulang.
  if (!ticket) {
    const [latest] = await db
      .select()
      .from(kitchenTickets)
      .where(eq(kitchenTickets.ticketNo, ticketNo))
      .limit(1);
    return latest ?? null;
  }

  // Status porsi mengikuti tiket (tiket lama tanpa porsi → no-op).
  if (status === "cooking") {
    await syncProductionItemsForTicket(db, ticket.id, reopening ? "reopen" : "cooking", now);
  } else if (status === "ready") {
    await syncProductionItemsForTicket(db, ticket.id, "ready", now);
  }

  // Tarif fee diambil dari Pengaturan (owner bisa atur) saat ada kredit fee.
  const needsFeeCredit =
    (status === "ready" && current.status !== "ready") ||
    (status === "delivered" && current.status !== "delivered");
  const feeRates: StaffFeeRates | undefined = needsFeeCredit
    ? staffFeeRatesFromSettings(await getAppSettings(garage.profile.outlet.id))
    : undefined;

  // Credit staff fee when the ticket transitions cooking/queue → ready.
  if (status === "ready" && current.status !== "ready") {
    const readyPayload = {
      ticketId: ticket.id,
      staffUserId: garage.user.id,
      staffRole: garage.profile.role,
      outletId: garage.profile.outlet.id,
      earnedAt: now.toISOString(),
    };
    try {
      await recordTicketReadyEarnings({ ...readyPayload, earnedAt: now, fees: feeRates });
    } catch (error) {
      await enqueueFailedEarning("ticket_ready", readyPayload, error);
    }
  }

  // Credit waiter fee when ticket transitions to delivered.
  if (status === "delivered" && current.status !== "delivered") {
    const deliveredPayload = {
      ticketId: ticket.id,
      staffUserId: options.deliveredBy?.userId ?? garage.user.id,
      staffRole: options.deliveredBy ? ("Waiter" as const) : garage.profile.role,
      outletId: garage.profile.outlet.id,
      earnedAt: now.toISOString(),
    };
    try {
      await recordTicketDeliveredEarnings({ ...deliveredPayload, earnedAt: now, fees: feeRates });
    } catch (error) {
      await enqueueFailedEarning("ticket_delivered", deliveredPayload, error);
    }
  }

  // V2: "Siap antar" tiket ini tidak perlu aksi lagi setelah diantar/dibatalkan/dibuka ulang.
  if (current.status !== status && (status === "delivered" || status === "cooking" || ["rejected", "canceled", "cancelled"].includes(status))) {
    await resolveStaffNotifications(
      { dedupPrefixes: [`ready_to_deliver:${ticket.id}:`] },
      status === "delivered" ? "Sudah diantar" : status === "cooking" ? "Tiket dibuka ulang" : "Tiket dibatalkan",
    );
  }

  // Partner Hub (Owner 16 Nov 2026): baris mitra ikut "Diserahkan" saat tiket mitra diantar/diserahkan.
  // Kewajiban ke mitra tidak berubah (ready & delivered sama-sama wajib bayar, DEC-03).
  if (ticket.partnerId && status === "delivered" && current.status !== "delivered") {
    try {
      await db
        .update(partnerOrderLines)
        .set({ status: "delivered", updatedAt: now })
        .where(and(eq(partnerOrderLines.ticketId, ticket.id), inArray(partnerOrderLines.status, ["ready", "picked"])));
      // "Siap diambil/diserahkan" & "menunggu diambil" selesai begitu pesanan sampai ke pelanggan.
      await resolveStaffNotifications(
        {
          dedupKeys: [
            `partner_ready:${ticket.ticketNo}`,
            `partner_ready:cashier:${ticket.ticketNo}`,
            `partner_ready_waiting:waiter:${ticket.ticketNo}`,
            `partner_ready_waiting:management:${ticket.ticketNo}`,
          ],
        },
        "Sudah diserahkan",
      );
    } catch (error) {
      console.error("[partner-hub] status baris mitra gagal diperbarui", error);
    }
  }

  // Kabar ke pelanggan (chat + push) & kasir: SATU pesan per pesanan saat
  // semua station siap / semua sudah diserahkan — bukan per tiket Bar/Dapur.
  if (ticket.orderId && (status === "ready" || status === "delivered") && current.status !== status) {
    await announceTicketsProgress(ticket.orderId, status, garage);
  }

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: reopening
      ? "Production ticket reopened"
      : `Kitchen ticket marked ${status}`,
    object: ticket.ticketNo,
    device: garage.profile.deviceLabel,
    status: reopening ? "issue" : status,
    metadata: {
      ticketId: ticket.id,
      orderNo: ticket.orderNo,
      customerName: ticket.customerName,
      tableLabel: ticket.tableLabel,
      station: ticket.station,
      before: current.status,
      after: status,
      reason: reopening ? reopenReason : null,
      qcConfirmed: status === "ready" ? true : undefined,
      workstation: garage.profile.workstation ?? null,
      targetMinutes: ticket.targetMinutes,
      targetGroup: ticket.targetGroup,
      acceptedByName: ticket.acceptedByName,
      readyByName: ticket.readyByName,
      deliveredByName: ticket.deliveredByName,
    },
  });

  return ticket;
}

// Hapus permanen bahan baku — HANYA bila belum pernah dipakai (tanpa histori
// stok & tidak dipakai resep manapun). Kalau sudah dipakai → tolak, sarankan
// Arsipkan (soft-delete). Mengembalikan { deleted } atau melempar error jelas.
export class InventoryDeleteBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryDeleteBlockedError";
  }
}

export async function deleteInventoryItem(sku: string) {
  const db = getDb();
  const [current] = await db
    .select({ sku: inventoryItems.sku })
    .from(inventoryItems)
    .where(eq(inventoryItems.sku, sku))
    .limit(1);
  if (!current) return null;

  const [moves] = await db
    .select({ n: count() })
    .from(stockMovements)
    .where(eq(stockMovements.itemSku, sku));
  if (Number(moves?.n ?? 0) > 0) {
    throw new InventoryDeleteBlockedError(
      "Bahan ini sudah punya histori stok. Tidak bisa dihapus permanen — Arsipkan saja.",
    );
  }
  // Histori stok sekarang ada di ledger gudang (WMS); cek juga di sana.
  if (await isWmsManaged(db, sku)) {
    const { wmsSkuHasLedger } = await import("@/lib/wms-service");
    if (await wmsSkuHasLedger(sku)) {
      throw new InventoryDeleteBlockedError(
        "Bahan ini sudah punya histori stok gudang. Tidak bisa dihapus permanen — Arsipkan saja.",
      );
    }
  }

  const [recipes] = await db
    .select({ n: count() })
    .from(menuRecipes)
    .where(eq(menuRecipes.inventorySku, sku));
  if (Number(recipes?.n ?? 0) > 0) {
    throw new InventoryDeleteBlockedError(
      "Bahan ini masih dipakai di resep menu. Lepas dari resep dulu atau Arsipkan saja.",
    );
  }

  await db.delete(inventoryItems).where(eq(inventoryItems.sku, sku));
  return { sku };
}

export async function updateInventoryItem(
  sku: string,
  input: Partial<{
    name: string;
    alternativeName: string;
    category: string;
    usageArea: "bar" | "dapur" | "general";
    unit: string;
    packageSize: string;
    unitCost: number;
    onHand: number;
    min: number;
    status: string;
    stage: string;
    movement: string;
  }>,
  garage: GarageSession,
) {
  const db = getDb();
  const [current] = await db
    .select()
    .from(inventoryItems)
    .where(eq(inventoryItems.sku, sku))
    .limit(1);

  if (!current) {
    return null;
  }

  // WMS = satu-satunya buku stok fisik: onHand bahan gudang hanya cermin total
  // WMS. Koreksi stok lewat Gudang → Penyesuaian / Stok opname.
  if (input.onHand !== undefined && Number(input.onHand) !== Number(current.onHand) && (await isWmsManaged(db, sku))) {
    throw new InventoryWmsManagedError(sku);
  }

  const nextOnHand = input.onHand ?? current.onHand;
  const nextMin = input.min ?? current.min;
  const status = input.status ?? inventoryStatusFor(nextOnHand, nextMin);
  const setValues: Partial<typeof inventoryItems.$inferInsert> = {
    updatedAt: new Date(),
    status,
  };
  if (input.name !== undefined) setValues.name = input.name.trim();
  if (input.alternativeName !== undefined) {
    setValues.alternativeName = input.alternativeName.trim() || "-";
  }
  if (input.category !== undefined) setValues.category = input.category.trim();
  if (input.usageArea !== undefined) {
    setValues.usageArea = normalizeInventoryUsageArea(
      input.usageArea,
      input.category?.trim() || current.category,
      input.name?.trim() || current.name,
    );
  }
  if (input.unit !== undefined) setValues.unit = input.unit.trim();
  if (input.packageSize !== undefined) setValues.packageSize = input.packageSize.trim();
  if (input.unitCost !== undefined) setValues.unitCost = roundUnitCost(input.unitCost);
  if (input.onHand !== undefined) setValues.onHand = input.onHand;
  if (input.min !== undefined) setValues.min = input.min;
  if (input.stage !== undefined) setValues.stage = input.stage;
  if (input.movement !== undefined) setValues.movement = input.movement.trim();

  const [item] = await db
    .update(inventoryItems)
    .set(setValues)
    .where(eq(inventoryItems.sku, sku))
    .returning();

  // HPP bahan berubah → HPP semua menu yang memakai bahan ini ikut dihitung ulang.
  if (input.unitCost !== undefined) {
    await syncRecipeBaseCosts(db, { skus: [sku] });
  }

  if (input.onHand !== undefined || input.min !== undefined || input.movement !== undefined) {
    await db
      .insert(inventoryLocationStocks)
      .values({
        itemSku: sku,
        locationType: "warehouse",
        locationKey: WAREHOUSE_LOCATION_KEY,
        outletId: null,
        onHand: nextOnHand,
        min: nextMin,
        status,
        movement: input.movement?.trim() || current.movement,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [inventoryLocationStocks.itemSku, inventoryLocationStocks.locationKey],
        set: {
          onHand: nextOnHand,
          min: nextMin,
          status,
          movement: input.movement?.trim() || current.movement,
          updatedAt: new Date(),
        },
      });
  }

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Warehouse SKU updated",
    object: sku,
    device: garage.profile.deviceLabel,
    metadata: {
      fields: Object.keys(input),
      previousOnHand: current.onHand,
      nextOnHand,
      previousMin: current.min,
      nextMin,
      status,
    },
  });

  return item;
}

/** Stok bahan WMS tidak boleh diubah langsung dari modul Inventory. */
export class InventoryWmsManagedError extends Error {
  constructor(sku: string) {
    super(`Stok ${sku} dikelola gudang (WMS). Ubah stok lewat Gudang → Penyesuaian atau Stok opname.`);
    this.name = "InventoryWmsManagedError";
  }
}

export async function createStockMovement(input: MovementInput, garage: GarageSession) {
  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  if (input.applyToStock && input.itemSku && (await isWmsManaged(db, input.itemSku))) {
    throw new InventoryWmsManagedError(input.itemSku);
  }

  const [movement] = await db.transaction(async (tx) => {
    if (input.applyToStock) {
      if (!input.itemSku) {
        throw new Error("SKU wajib diisi untuk movement yang mengubah stok.");
      }
      const qty = Number(input.qty ?? 0);
      if (!Number.isFinite(qty) || qty === 0) {
        throw new Error("Qty movement harus angka selain 0.");
      }
      const [current] = await tx
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.sku, input.itemSku))
        .limit(1);
      if (!current) {
        throw new Error("SKU gudang tidak ditemukan.");
      }
      // Anti stok minus: outbound movement yang lebih besar dari onHand dilarang.
      if (qty < 0 && Number(current.onHand) + qty < 0) {
        throw new Error(
          `Stok tidak cukup: tersedia ${current.onHand}, diminta keluar ${Math.abs(qty)}.`,
        );
      }
      const nextOnHand = Math.max(0, Number(current.onHand) + qty);
      const nextStatus = inventoryStatusFor(nextOnHand, current.min);
      await tx
        .update(inventoryItems)
        .set({
          onHand: nextOnHand,
          status: nextStatus,
          movement: input.note,
          updatedAt: new Date(),
        })
        .where(eq(inventoryItems.sku, current.sku));
      await tx
        .insert(inventoryLocationStocks)
        .values({
          itemSku: current.sku,
          locationType: "warehouse",
          locationKey: WAREHOUSE_LOCATION_KEY,
          outletId: null,
          onHand: nextOnHand,
          min: current.min,
          status: nextStatus,
          movement: input.note,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [inventoryLocationStocks.itemSku, inventoryLocationStocks.locationKey],
          set: {
            onHand: nextOnHand,
            min: current.min,
            status: nextStatus,
            movement: input.note,
            updatedAt: new Date(),
          },
        });
    }

    const inserted = await tx
      .insert(stockMovements)
      .values({
        itemSku: input.itemSku,
        type: input.type,
        note: input.note,
        qty: input.qty,
        actor,
      })
      .returning();

    return inserted;
  });

  await createAuditLog({
    actor,
    action: "Stock movement recorded",
    object: input.itemSku ?? "inventory",
    device: garage.profile.deviceLabel,
    metadata: {
      type: input.type,
      qty: input.qty,
      applyToStock: Boolean(input.applyToStock),
      note: input.note,
    },
  });

  return movement;
}

export async function createSupplierReceiving(input: SupplierReceivingInput, garage: GarageSession) {
  if (!canManageWarehouseFlow(garage.profile.role)) {
    throw new Error("Hanya Owner/Manajer/Kasir yang bisa posting barang masuk supplier.");
  }

  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  const itemSkus = [...new Set(input.items.map((item) => item.sku.trim()).filter(Boolean))];
  if (!itemSkus.length) throw new Error("Minimal 1 SKU wajib diisi untuk Supplier POS.");

  // Satu pintu penerimaan (owner, Okt 2026): bahan yang dikelola gudang WMS wajib
  // dicatat lewat Gudang → Penerimaan supaya stok, HPP, dan belanja tercatat
  // sekali di ledger yang sama (cegah stok ganda & belanja dobel).
  const wmsManaged: string[] = [];
  for (const sku of itemSkus) {
    if (await isWmsManaged(db, sku)) wmsManaged.push(sku);
  }
  if (wmsManaged.length) {
    throw new Error(
      `Bahan ${wmsManaged.join(", ")} dikelola gudang. Catat barang masuk lewat Gudang → Penerimaan (/warehouse/receiving).`,
    );
  }

  const inventoryRows = await db.select().from(inventoryItems).where(inArray(inventoryItems.sku, itemSkus));
  const inventoryBySku = new Map(inventoryRows.map((item) => [item.sku, item]));
  const lines = input.items.map((line) => {
    const sku = line.sku.trim();
    const item = inventoryBySku.get(sku);
    if (!item) throw new Error(`SKU tidak ditemukan: ${sku}`);
    const qty = Number(line.qty);
    const unitCost = roundUnitCost(Number(line.unitCost));
    if (!Number.isFinite(qty) || qty <= 0) throw new Error(`Qty receiving tidak valid untuk ${sku}.`);
    if (!Number.isFinite(unitCost)) throw new Error(`Harga input tidak valid untuk ${sku}.`);
    return {
      item,
      qty,
      unitCost,
      lineTotal: Math.round(qty * unitCost),
      note: line.note?.trim() || null,
    };
  });
  const totalAmount = lines.reduce((sum, line) => sum + line.lineTotal, 0);

  const result = await db.transaction(async (tx) => {
    // Belanja dibayar cash langsung (tanpa hutang) — dicatat setelah kode
    // penerimaan dibuat, per area pemakaian bahan (Bar/Dapur/Umum).
    const supplierInvoiceId: string | null = null;
    const invoiceNo = input.invoiceNo?.trim();

    const [receiving] = await tx
      .insert(supplierReceivings)
      .values({
        code: supplierReceivingCode(),
        supplierId: input.supplierId || null,
        supplierInvoiceId,
        invoiceNo: invoiceNo || null,
        status: "posted",
        totalAmount,
        note: input.note?.trim() || null,
        receivedBy: garage.user.id,
        receivedAt: now,
      })
      .returning();

    const createdItems = await tx
      .insert(supplierReceivingItems)
      .values(
        lines.map((line) => ({
          receivingId: receiving.id,
          itemSku: line.item.sku,
          itemName: line.item.name,
          unit: line.item.unit,
          qty: line.qty,
          unitCost: line.unitCost,
          lineTotal: line.lineTotal,
          note: line.note,
        })),
      )
      .returning();

    for (const line of lines) {
      const location = await ensureLocationStock(tx, {
        sku: line.item.sku,
        locationType: "warehouse",
        locationKey: WAREHOUSE_LOCATION_KEY,
        outletId: null,
        min: line.item.min,
        movement: "Warehouse stock initialized",
      });
      const nextOnHand = Number((location.onHand + line.qty).toFixed(4));
      await tx
        .update(inventoryLocationStocks)
        .set({
          onHand: nextOnHand,
          min: line.item.min,
          status: inventoryStatusFor(nextOnHand, line.item.min),
          movement: `${receiving.code}: supplier receive ${line.qty} ${line.item.unit}`,
          updatedAt: now,
        })
        .where(eq(inventoryLocationStocks.id, location.id));
      await tx
        .update(inventoryItems)
        .set({
          onHand: sql`${inventoryItems.onHand} + ${line.qty}`,
          unitCost: line.unitCost,
          // Harga beli per kemasan terbaru = harga/satuan × isi kemasan (bila isi diketahui).
          purchasePrice: sql<number>`case when ${inventoryItems.packageQty} > 0 then round((${line.unitCost} * ${inventoryItems.packageQty})::numeric, 4) else ${inventoryItems.purchasePrice} end`,
          status: sql<string>`case
            when ${inventoryItems.onHand} + ${line.qty} <= ${inventoryItems.min} then 'low'
            when ${inventoryItems.onHand} + ${line.qty} <= (${inventoryItems.min} * 1.25) then 'watch'
            else 'safe'
          end`,
          movement: `${receiving.code}: supplier receive ${line.qty} ${line.item.unit}`,
          updatedAt: now,
        })
        .where(eq(inventoryItems.sku, line.item.sku));
      await tx.insert(stockMovements).values({
        itemSku: line.item.sku,
        type: "supplier_receive",
        note: `${receiving.code}: +${line.qty} ${line.item.unit}${invoiceNo ? ` invoice ${invoiceNo}` : ""}`,
        qty: line.qty,
        actor,
      });
    }

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Supplier receiving posted",
      object: receiving.code,
      device: garage.profile.deviceLabel,
      status: "posted",
      metadata: {
        receivingId: receiving.id,
        invoiceNo: invoiceNo || null,
        totalAmount,
        items: lines.length,
      },
    });

    const byArea: Partial<Record<PurchaseArea, number>> = {};
    for (const line of lines) {
      const area = purchaseAreaOf(line.item.usageArea);
      byArea[area] = (byArea[area] ?? 0) + line.lineTotal;
    }
    await recordCashPurchases(tx, {
      sourceDoc: `OS:${receiving.code}`,
      outletId: garage.profile.outlet.id,
      supplierId: input.supplierId || null,
      description: `Barang masuk supplier ${receiving.code}${invoiceNo ? ` / ${invoiceNo}` : ""}`,
      byArea,
      userId: garage.user.id,
      notes: input.note?.trim() || null,
      date: now,
    });

    // Harga masuk jadi HPP bahan terbaru → HPP menu yang memakainya ikut live.
    await syncRecipeBaseCosts(tx, { skus: itemSkus });

    return { receiving, items: createdItems };
  });

  return {
    receiving: serializeDateFields(result.receiving),
    items: result.items.map(serializeDateFields),
  };
}

export async function listSupplierReceivings(filter?: { limit?: number }) {
  const rows = await getDb()
    .select({
      id: supplierReceivings.id,
      code: supplierReceivings.code,
      invoiceNo: supplierReceivings.invoiceNo,
      totalAmount: supplierReceivings.totalAmount,
      note: supplierReceivings.note,
      receivedAt: supplierReceivings.receivedAt,
      supplierName: suppliers.name,
      actorName: user.name,
    })
    .from(supplierReceivings)
    .leftJoin(suppliers, eq(supplierReceivings.supplierId, suppliers.id))
    .leftJoin(user, eq(supplierReceivings.receivedBy, user.id))
    .orderBy(desc(supplierReceivings.receivedAt))
    .limit(Math.min(Math.max(filter?.limit ?? 30, 1), 100));

  return rows.map((row) => ({ ...row, receivedAt: row.receivedAt.toISOString() }));
}

export async function createInventoryTransferRequest(input: InventoryTransferInput, garage: GarageSession) {
  const db = getDb();
  const outletId = input.outletId || garage.profile.outlet.id;
  const station = input.station === "bar" ? "bar" : "dapur";
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const itemSkus = [...new Set(input.items.map((item) => item.sku.trim()).filter(Boolean))];
  if (!itemSkus.length) throw new Error("Minimal 1 SKU wajib di-request.");

  const [outlet] = await db.select().from(outlets).where(eq(outlets.id, outletId)).limit(1);
  if (!outlet) throw new Error("Outlet tujuan tidak ditemukan.");
  const inventoryRows = await db.select().from(inventoryItems).where(inArray(inventoryItems.sku, itemSkus));
  const inventoryBySku = new Map(inventoryRows.map((item) => [item.sku, item]));
  const lines = input.items.map((line) => {
    const sku = line.sku.trim();
    const item = inventoryBySku.get(sku);
    if (!item) throw new Error(`SKU tidak ditemukan: ${sku}`);
    const usageArea = normalizeInventoryUsageArea(item.usageArea, item.category, item.name);
    if (usageArea !== "general" && usageArea !== station) {
      throw new Error(`${item.name} adalah bahan ${usageArea === "bar" ? "Bar" : "Dapur"}, tidak bisa masuk request ${station === "bar" ? "Bar" : "Dapur"}.`);
    }
    const qty = Number(line.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error(`Qty request tidak valid untuk ${sku}.`);
    return { item, qty, note: line.note?.trim() || null };
  });

  const result = await db.transaction(async (tx) => {
    const [request] = await tx
      .insert(inventoryTransferRequests)
      .values({
        requestNo: transferRequestNo(outlet.code),
        outletId,
        station,
        status: "requested",
        note: input.note?.trim() || null,
        requestedBy: garage.user.id,
        updatedAt: new Date(),
      })
      .returning();
    const items = await tx
      .insert(inventoryTransferItems)
      .values(
        lines.map((line) => ({
          requestId: request.id,
          itemSku: line.item.sku,
          itemName: line.item.name,
          unit: line.item.unit,
          requestedQty: line.qty,
          unitCost: line.item.unitCost,
          note: line.note,
        })),
      )
      .returning();

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Outlet stock request submitted",
      object: request.requestNo,
      device: garage.profile.deviceLabel,
      status: "requested",
        metadata: { requestId: request.id, outletId, station, items: items.length },
    });

    return { request, items };
  });

  return {
    request: serializeDateFields(result.request),
    items: result.items.map(serializeDateFields),
  };
}

export async function listInventoryTransferRequests(filter?: { status?: string; limit?: number }) {
  const conditions = [];
  if (filter?.status && filter.status !== "all") conditions.push(eq(inventoryTransferRequests.status, filter.status));
  const requests = await getDb()
    .select({
      id: inventoryTransferRequests.id,
      requestNo: inventoryTransferRequests.requestNo,
      outletId: inventoryTransferRequests.outletId,
      outletName: outlets.name,
      station: inventoryTransferRequests.station,
      status: inventoryTransferRequests.status,
      note: inventoryTransferRequests.note,
      createdAt: inventoryTransferRequests.createdAt,
      approvedAt: inventoryTransferRequests.approvedAt,
      issuedAt: inventoryTransferRequests.issuedAt,
      requestedByName: user.name,
    })
    .from(inventoryTransferRequests)
    .leftJoin(outlets, eq(inventoryTransferRequests.outletId, outlets.id))
    .leftJoin(user, eq(inventoryTransferRequests.requestedBy, user.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(inventoryTransferRequests.createdAt))
    .limit(Math.min(Math.max(filter?.limit ?? 30, 1), 100));

  if (!requests.length) return [];
  const items = await getDb()
    .select()
    .from(inventoryTransferItems)
    .where(inArray(inventoryTransferItems.requestId, requests.map((request) => request.id)))
    .orderBy(inventoryTransferItems.itemName);
  const itemsByRequest = new Map<string, typeof items>();
  for (const item of items) {
    itemsByRequest.set(item.requestId, [...(itemsByRequest.get(item.requestId) ?? []), item]);
  }

  return requests.map((request) => ({
    ...request,
    createdAt: request.createdAt.toISOString(),
    approvedAt: request.approvedAt?.toISOString() ?? null,
    issuedAt: request.issuedAt?.toISOString() ?? null,
    items: (itemsByRequest.get(request.id) ?? []).map(serializeDateFields),
  }));
}

export async function decideInventoryTransferRequest(
  id: string,
  action: "approve" | "reject" | "issue",
  garage: GarageSession,
  options?: { items?: Array<{ itemId: string; issuedQty: number }> },
) {
  if (!canManageWarehouseFlow(garage.profile.role)) {
    throw new Error("Hanya Owner/Manajer/Kasir yang bisa approve, reject, atau issue request Gudang.");
  }

  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(inventoryTransferRequests).where(eq(inventoryTransferRequests.id, id)).limit(1);
    if (!request) return null;
    if (action === "approve" && request.status !== "requested") throw new Error("Request hanya bisa di-approve dari status requested.");
    if (action === "reject" && !["requested", "approved", "partial"].includes(request.status)) throw new Error("Request tidak bisa di-reject dari status saat ini.");
    if (action === "issue" && !["approved", "partial"].includes(request.status)) throw new Error("Request harus approved sebelum issue.");

    if (action === "approve" || action === "reject") {
      const [updated] = await tx
        .update(inventoryTransferRequests)
        .set(
          action === "approve"
            ? { status: "approved", approvedBy: garage.user.id, approvedAt: now, updatedAt: now }
            : { status: "rejected", rejectedBy: garage.user.id, rejectedAt: now, updatedAt: now },
        )
        .where(eq(inventoryTransferRequests.id, id))
        .returning();
      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor,
        action: action === "approve" ? "Outlet stock request approved" : "Outlet stock request rejected",
        object: request.requestNo,
        device: garage.profile.deviceLabel,
        status: action === "approve" ? "approved" : "rejected",
        metadata: { requestId: id, outletId: request.outletId, station: request.station },
      });
      return updated;
    }

    const items = await tx.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.requestId, id));
    if (!request.outletId) throw new Error("Outlet tujuan tidak valid.");
    const requestedIssueByItemId = new Map(
      options?.items?.map((item) => [item.itemId, Number(item.issuedQty)]) ?? [],
    );
    const issueLines = items
      .map((item) => {
        const remainingQty = Math.max(0, Number((item.requestedQty - item.issuedQty).toFixed(4)));
        const requestedQty = requestedIssueByItemId.has(item.id)
          ? Number(requestedIssueByItemId.get(item.id))
          : remainingQty;
        if (!Number.isFinite(requestedQty) || requestedQty < 0) {
          throw new Error(`Qty issue tidak valid untuk ${item.itemName}.`);
        }
        const issueQty = Math.min(remainingQty, requestedQty);
        return { item, remainingQty, issueQty: Number(issueQty.toFixed(4)) };
      })
      .filter((line) => line.issueQty > 0);
    if (!issueLines.length) throw new Error("Isi minimal 1 qty issue.");

    for (const { item, issueQty } of issueLines) {
      if (!item.itemSku) continue;
      if (await isWmsManaged(tx, item.itemSku)) {
        throw new Error(
          `Bahan ${item.itemName} dikelola gudang (WMS). Kirim lewat Gudang → Internal Order (/warehouse/internal-order).`,
        );
      }
      const [warehouse] = await tx
        .select()
        .from(inventoryLocationStocks)
        .where(and(eq(inventoryLocationStocks.itemSku, item.itemSku), eq(inventoryLocationStocks.locationKey, WAREHOUSE_LOCATION_KEY)))
        .limit(1);
      if (!warehouse || warehouse.onHand < issueQty) {
        throw new Error(`Stok Gudang tidak cukup untuk ${item.itemName}. Tersedia ${warehouse?.onHand ?? 0}, issue ${issueQty}.`);
      }
    }

    for (const { item, issueQty } of issueLines) {
      if (!item.itemSku) continue;
      const [inventory] = await tx.select().from(inventoryItems).where(eq(inventoryItems.sku, item.itemSku)).limit(1);
      if (!inventory) continue;
      const [warehouse] = await tx
        .select()
        .from(inventoryLocationStocks)
        .where(and(eq(inventoryLocationStocks.itemSku, item.itemSku), eq(inventoryLocationStocks.locationKey, WAREHOUSE_LOCATION_KEY)))
        .limit(1);
      const outletStock = await ensureLocationStock(tx, {
        sku: item.itemSku,
        locationType: "outlet",
        locationKey: outletLocationKey(request.outletId),
        outletId: request.outletId,
        min: inventory.min,
        movement: "Outlet stock initialized",
      });
      const nextWarehouse = Number(((warehouse?.onHand ?? 0) - issueQty).toFixed(4));
      const nextOutlet = Number((outletStock.onHand + issueQty).toFixed(4));
      await tx
        .update(inventoryLocationStocks)
        .set({
          onHand: nextWarehouse,
          status: inventoryStatusFor(nextWarehouse, warehouse?.min ?? inventory.min),
          movement: `${request.requestNo}: issue to outlet ${request.station}`,
          updatedAt: now,
        })
        .where(eq(inventoryLocationStocks.id, warehouse!.id));
      await tx
        .update(inventoryLocationStocks)
        .set({
          onHand: nextOutlet,
          status: inventoryStatusFor(nextOutlet, outletStock.min),
          movement: `${request.requestNo}: receive from warehouse to ${request.station}`,
          updatedAt: now,
        })
        .where(eq(inventoryLocationStocks.id, outletStock.id));
      await tx
        .update(inventoryItems)
        .set({
          onHand: nextWarehouse,
          status: inventoryStatusFor(nextWarehouse, inventory.min),
          movement: `${request.requestNo}: issue to outlet ${request.station}`,
          updatedAt: now,
        })
        .where(eq(inventoryItems.sku, item.itemSku));
      const nextIssuedQty = Number((item.issuedQty + issueQty).toFixed(4));
      await tx.update(inventoryTransferItems).set({ issuedQty: nextIssuedQty }).where(eq(inventoryTransferItems.id, item.id));
      await tx.insert(stockMovements).values([
        {
          itemSku: item.itemSku,
          type: "warehouse_issue",
          note: `${request.requestNo}: -${issueQty} ${item.unit} to outlet ${request.station}`,
          qty: -issueQty,
          actor,
        },
        {
          itemSku: item.itemSku,
          type: "outlet_receive",
          note: `${request.requestNo}: +${issueQty} ${item.unit} at outlet ${request.outletId} / ${request.station}`,
          qty: issueQty,
          actor,
        },
      ]);
    }

    const nextItems = items.map((item) => {
      const issuedLine = issueLines.find((line) => line.item.id === item.id);
      return {
        requestedQty: item.requestedQty,
        issuedQty: Number((item.issuedQty + (issuedLine?.issueQty ?? 0)).toFixed(4)),
      };
    });
    const allIssued = nextItems.every((item) => item.issuedQty >= item.requestedQty);
    const nextStatus = allIssued ? "issued" : "partial";
    const [updated] = await tx
      .update(inventoryTransferRequests)
      .set({ status: nextStatus, issuedBy: garage.user.id, issuedAt: allIssued ? now : request.issuedAt, updatedAt: now })
      .where(eq(inventoryTransferRequests.id, id))
      .returning();
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Outlet stock request issued",
      object: request.requestNo,
      device: garage.profile.deviceLabel,
      status: nextStatus,
      metadata: { requestId: id, outletId: request.outletId, station: request.station, items: issueLines.length },
    });
    return updated;
  });

  return result ? serializeDateFields(result) : null;
}

function stockOpnameStatus(totalDelta: number) {
  return Math.abs(totalDelta) > 0 ? "pending_approval" : "draft";
}

function stockOpnameCode(outletCode: string) {
  return `OPN-${outletCode}-${uniqueStamp().toString().slice(-10)}`;
}

function serializeStockOpnameSession<T extends { createdAt: Date; updatedAt: Date; approvedAt: Date | null; appliedAt: Date | null; rejectedAt: Date | null }>(
  row: T,
) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    approvedAt: row.approvedAt?.toISOString() ?? null,
    appliedAt: row.appliedAt?.toISOString() ?? null,
    rejectedAt: row.rejectedAt?.toISOString() ?? null,
  };
}

function serializeStockOpnameItem<T extends { createdAt: Date }>(row: T) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listStockOpnameSessions(
  garage: GarageSession,
  filter?: { status?: string; limit?: number },
) {
  const conditions = [];
  if (filter?.status && filter.status !== "all") {
    conditions.push(eq(stockOpnameSessions.status, filter.status));
  }

  const rows = await getDb()
    .select({
      id: stockOpnameSessions.id,
      code: stockOpnameSessions.code,
      status: stockOpnameSessions.status,
      note: stockOpnameSessions.note,
      totalItems: stockOpnameSessions.totalItems,
      totalDelta: stockOpnameSessions.totalDelta,
      locationType: stockOpnameSessions.locationType,
      locationKey: stockOpnameSessions.locationKey,
      outletName: outlets.name,
      createdAt: stockOpnameSessions.createdAt,
      updatedAt: stockOpnameSessions.updatedAt,
      approvedAt: stockOpnameSessions.approvedAt,
      appliedAt: stockOpnameSessions.appliedAt,
      rejectedAt: stockOpnameSessions.rejectedAt,
      actorName: user.name,
    })
    .from(stockOpnameSessions)
    .leftJoin(user, eq(user.id, stockOpnameSessions.createdBy))
    .leftJoin(outlets, eq(outlets.id, stockOpnameSessions.outletId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(stockOpnameSessions.createdAt))
    .limit(Math.min(Math.max(filter?.limit ?? 30, 1), 100));

  return rows.map(serializeStockOpnameSession);
}

export async function getStockOpnameDetail(id: string) {
  const db = getDb();
  const [session] = await db
    .select()
    .from(stockOpnameSessions)
    .where(eq(stockOpnameSessions.id, id))
    .limit(1);

  if (!session) return null;

  const items = await db
    .select()
    .from(stockOpnameItems)
    .where(eq(stockOpnameItems.sessionId, id))
    .orderBy(stockOpnameItems.itemName);

  return {
    session: serializeStockOpnameSession(session),
    items: items.map(serializeStockOpnameItem),
  };
}

export async function createStockOpname(input: StockOpnameInput, garage: GarageSession) {
  const db = getDb();
  const locationType = input.locationType === "warehouse" ? "warehouse" : "outlet";
  const targetOutletId =
    locationType === "warehouse" ? null : input.outletId || garage.profile.outlet.id;
  const locationKey =
    locationType === "warehouse" ? WAREHOUSE_LOCATION_KEY : outletLocationKey(targetOutletId!);
  const [targetOutlet] =
    locationType === "warehouse"
      ? []
      : await db.select().from(outlets).where(eq(outlets.id, targetOutletId!)).limit(1);
  if (locationType === "outlet" && !targetOutlet) {
    throw new Error("Outlet opname tidak ditemukan.");
  }
  const skuList = [...new Set(input.items.map((item) => item.sku.trim()).filter(Boolean))];
  if (!skuList.length) {
    throw new Error("Minimal 1 item wajib diisi untuk stok opname.");
  }

  const inventoryRows = await db
    .select()
    .from(inventoryItems)
    .where(inArray(inventoryItems.sku, skuList));
  const inventoryBySku = new Map(inventoryRows.map((item) => [item.sku, item]));
  const detailRows = input.items.map((entry) => {
    const item = inventoryBySku.get(entry.sku.trim());
    if (!item) {
      throw new Error(`SKU tidak ditemukan: ${entry.sku}`);
    }
    const systemQty = Number(entry.systemQty);
    const physicalQty = Number(entry.physicalQty);
    if (!Number.isFinite(systemQty) || !Number.isFinite(physicalQty) || physicalQty < 0) {
      throw new Error(`Qty opname tidak valid untuk ${item.sku}.`);
    }
    const delta = physicalQty - systemQty;
    return {
      itemSku: item.sku,
      itemName: item.name,
      unit: item.unit,
      systemQty,
      physicalQty,
      delta,
      note: entry.note?.trim() || null,
    };
  });
  // Bahan gudang (WMS) dihitung lewat Gudang → Stok Opname supaya ledger fisik
  // tetap satu; opname lama ini hanya untuk bahan non-WMS.
  const wmsSkus: string[] = [];
  for (const row of detailRows) {
    if (await isWmsManaged(db, row.itemSku)) wmsSkus.push(row.itemSku);
  }
  if (wmsSkus.length) {
    throw new Error(`Bahan ${wmsSkus.join(", ")} dikelola gudang. Hitung lewat Gudang → Stok Opname (/warehouse/opname).`);
  }
  const totalDelta = Number(detailRows.reduce((sum, row) => sum + row.delta, 0).toFixed(4));
  // Persetujuan dari total selisih absolut (+50 & −50 tetap butuh approval).
  const status = stockOpnameStatus(detailRows.reduce((sum, row) => sum + Math.abs(row.delta), 0));
  const now = new Date();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;

  const result = await db.transaction(async (tx) => {
    const [session] = await tx
      .insert(stockOpnameSessions)
      .values({
        code: stockOpnameCode(locationType === "warehouse" ? "WH" : targetOutlet.code),
        outletId: targetOutletId,
        locationType,
        locationKey,
        status,
        note: input.note?.trim() || null,
        totalItems: detailRows.length,
        totalDelta,
        createdBy: garage.user.id,
        updatedAt: now,
      })
      .returning();

    const items = await tx
      .insert(stockOpnameItems)
      .values(detailRows.map((row) => ({ ...row, sessionId: session.id })))
      .returning();

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Stock opname submitted",
      object: session.code,
      device: garage.profile.deviceLabel,
      status: status === "pending_approval" ? "approval_required" : "draft",
      metadata: {
        opnameId: session.id,
        totalItems: detailRows.length,
        totalDelta,
        locationType,
        locationKey,
        outletId: targetOutletId,
      },
    });

    if (status === "pending_approval") {
      const deltaLabel =
        totalDelta >= 0 ? `+${totalDelta}` : String(totalDelta);
      await tx
        .insert(approvals)
        .values({
          id: `APP-OPN-${session.id}`,
          type: "Stock adjustment",
          requester: actor,
          requesterPhone: null,
          amount: deltaLabel,
          reason: `${session.code}: opname ${detailRows.length} item${input.note?.trim() ? ` · ${input.note.trim()}` : ""}`,
          risk: Math.abs(totalDelta) >= 10 ? "high" : "medium",
          age: "baru saja",
          status: "pending",
          outletId: targetOutletId ?? null,
          payload: { requestedBy: garage.user.id } satisfies ApprovalPayload,
        })
        .onConflictDoNothing();
    }

    return { session, items };
  });

  return {
    session: serializeStockOpnameSession(result.session),
    items: result.items.map(serializeStockOpnameItem),
  };
}

export async function approveStockOpname(id: string, garage: GarageSession) {
  return decideStockOpname(id, garage, "approved");
}

export async function rejectStockOpname(id: string, garage: GarageSession) {
  return decideStockOpname(id, garage, "rejected");
}

async function decideStockOpname(id: string, garage: GarageSession, decision: "approved" | "rejected") {
  const db = getDb();
  const [current] = await db
    .select()
    .from(stockOpnameSessions)
    .where(eq(stockOpnameSessions.id, id))
    .limit(1);

  if (!current) return null;
  if (!["draft", "pending_approval"].includes(current.status)) {
    throw new Error("Opname sudah diputuskan atau sudah diterapkan.");
  }
  if (decision === "approved" && current.createdBy === garage.user.id && garage.profile.role !== "Owner") {
    throw new Error("Opname yang Anda buat sendiri harus disetujui orang lain (Manajer/Owner).");
  }

  const now = new Date();
  const setFields =
    decision === "approved"
      ? { status: "approved", approvedBy: garage.user.id, approvedAt: now, updatedAt: now }
      : { status: "rejected", rejectedBy: garage.user.id, rejectedAt: now, updatedAt: now };
  const [updated] = await db
    .update(stockOpnameSessions)
    .set(setFields)
    .where(eq(stockOpnameSessions.id, id))
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: decision === "approved" ? "Stock opname approved" : "Stock opname rejected",
    object: current.code,
    device: garage.profile.deviceLabel,
    status: decision,
    metadata: { opnameId: current.id, totalItems: current.totalItems, totalDelta: current.totalDelta },
  });

  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  await db
    .update(approvals)
    .set({
      status: decision,
      decidedBy: garage.user.id,
      decidedByName: actor,
      decidedAt: now,
      updatedAt: now,
    })
    .where(
      and(eq(approvals.id, `APP-OPN-${id}`), eq(approvals.status, "pending")),
    );

  return serializeStockOpnameSession(updated);
}

export async function applyStockOpname(id: string, garage: GarageSession) {
  const db = getDb();
  const [current] = await db
    .select()
    .from(stockOpnameSessions)
    .where(eq(stockOpnameSessions.id, id))
    .limit(1);

  if (!current) return null;
  if (current.status !== "approved") {
    throw new Error("Opname harus approved sebelum diterapkan.");
  }

  const items = await db
    .select()
    .from(stockOpnameItems)
    .where(eq(stockOpnameItems.sessionId, id));
  const now = new Date();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;

  const applied = await db.transaction(async (tx) => {
    for (const item of items) {
      if (!item.itemSku) continue;
      const [inventory] = await tx
        .select()
        .from(inventoryItems)
        .where(eq(inventoryItems.sku, item.itemSku))
        .limit(1);
      if (!inventory) continue;
      const location = await ensureLocationStock(tx, {
        sku: item.itemSku,
        locationType: current.locationType === "warehouse" ? "warehouse" : "outlet",
        locationKey: current.locationKey,
        outletId: current.outletId,
        min: inventory.min,
        movement: "Stock opname initialized",
      });
      const nextStatus = inventoryStatusFor(item.physicalQty, location.min);
      await tx
        .update(inventoryLocationStocks)
        .set({
          onHand: item.physicalQty,
          status: nextStatus,
          movement: `${current.code}: sistem ${item.systemQty} -> fisik ${item.physicalQty} ${item.unit}`,
          updatedAt: now,
        })
        .where(eq(inventoryLocationStocks.id, location.id));
      if (current.locationType === "warehouse") {
      await tx
        .update(inventoryItems)
        .set({
          onHand: item.physicalQty,
          status: nextStatus,
          movement: `${current.code}: sistem ${item.systemQty} -> fisik ${item.physicalQty} ${item.unit}`,
          updatedAt: now,
        })
        .where(eq(inventoryItems.sku, item.itemSku));
      }
      await tx.insert(stockMovements).values({
        itemSku: item.itemSku,
        type: current.locationType === "warehouse" ? "opname_warehouse" : "opname_outlet",
        note: `${current.code}: ${current.locationType} sistem ${item.systemQty} -> fisik ${item.physicalQty} ${item.unit}`,
        qty: item.delta,
        actor,
      });
    }

    const [updated] = await tx
      .update(stockOpnameSessions)
      .set({ status: "applied", appliedBy: garage.user.id, appliedAt: now, updatedAt: now })
      .where(eq(stockOpnameSessions.id, id))
      .returning();

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Stock opname applied",
      object: current.code,
      device: garage.profile.deviceLabel,
      status: "applied",
      metadata: {
        opnameId: current.id,
        totalItems: items.length,
        totalDelta: current.totalDelta,
        locationType: current.locationType,
        locationKey: current.locationKey,
        outletId: current.outletId,
      },
    });

    return updated;
  });

  return serializeStockOpnameSession(applied);
}

export async function createSupplier(input: SupplierInput, garage: GarageSession) {
  const [supplier] = await getDb()
    .insert(suppliers)
    .values({
      outletId: garage.profile.outlet.id,
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      category: input.category?.trim() || "COGS",
      contactName: input.contactName?.trim() || null,
      phone: input.phone?.trim() || null,
      address: input.address?.trim() || null,
    })
    .onConflictDoUpdate({
      target: suppliers.code,
      set: {
        name: input.name.trim(),
        category: input.category?.trim() || "COGS",
        contactName: input.contactName?.trim() || null,
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
        status: "active",
        updatedAt: new Date(),
      },
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Supplier upserted",
    object: supplier.code,
    device: garage.profile.deviceLabel,
    metadata: { supplierId: supplier.id },
  });

  return supplier;
}

/**
 * Recipe cost vs sale price report per menu item / variant.
 * Returns rows: menuItemId, variantId, price, recipeCost, margin, marginPct.
 */
// ─── Business Info (info bisnis untuk landing publik, C10) ────────────────
// Disimpan di app_settings key global (outlet_id NULL). Owner edit dari modul
// Website; landing memakai untuk JSON-LD/SEO & kontak. Default = nilai sekarang
// supaya tanpa regresi bila belum pernah diset.
export type BusinessInfo = {
  tagline: string;
  whatsapp: string;
  instagram: string;
  email: string;
  address: string;
  hoursOpen: string;
  hoursClose: string;
  mapsUrl: string;
  aboutText: string; // paragraf "About/Story" landing, pisah antar-paragraf dgn baris kosong
  // Rating profil Google, diisi Owner di Pengaturan Website (Owner 24 Nov 2026). null = tidak ditampilkan di website.
  googleRating: number | null;
  googleReviewCount: number | null;
};

export const DEFAULT_BUSINESS_INFO: BusinessInfo = {
  tagline: "Ngopi, makan, nongkrong, dan kumpul komunitas di GARAGE.",
  // Kontak, alamat & link Maps dari listing Google Maps resmi (garage-location.ts). Buka setiap hari 15.00–23.00 WIB.
  whatsapp: GARAGE_LOCATION.phone,
  instagram: "",
  email: "garagetebingtinggi@gmail.com",
  address: GARAGE_LOCATION.address,
  hoursOpen: "15:00",
  hoursClose: "23:00",
  mapsUrl: GARAGE_LOCATION.mapsUrl,
  aboutText:
    "Dibangun untuk mereka yang menikmati ritual lambat — proses giling, seruputan pertama, dan obrolan yang tidak ingin selesai. Garage adalah bengkel yang menyamar jadi coffee shop, tempat material industrial bertemu seni meracik kopi.\n\nKami me-roasting dalam batch kecil. Buka sore, tutup larut. Tidak mengikuti tren — kami sedang membangun tempat yang layak ditempuh perjalanannya.",
  // Nilai lama (Google Maps per 28 Sep 2026) sampai Owner mengubah/mengosongkannya di Pengaturan.
  googleRating: GARAGE_LOCATION.rating,
  googleReviewCount: GARAGE_LOCATION.reviewCount,
};

const BUSINESS_INFO_KEY = "site.businessInfo";

export async function getBusinessInfo(): Promise<BusinessInfo> {
  const [row] = await getDb()
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(and(eq(appSettings.key, BUSINESS_INFO_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  const stored = (row?.valueJson ?? {}) as Partial<BusinessInfo>;
  return { ...DEFAULT_BUSINESS_INFO, ...stored };
}

export async function saveBusinessInfo(
  input: Partial<BusinessInfo>,
  updatedBy: string | null,
): Promise<BusinessInfo> {
  const db = getDb();
  const merged = { ...(await getBusinessInfo()), ...input };
  // Rating dibulatkan 1 desimal; rating & jumlah ulasan selalu berpasangan (salah satu kosong = keduanya kosong).
  if (merged.googleRating != null) merged.googleRating = Math.round(merged.googleRating * 10) / 10;
  if (merged.googleRating == null || !merged.googleReviewCount) {
    merged.googleRating = null;
    merged.googleReviewCount = null;
  }
  // Upsert manual: unique index (outlet_id, key) tidak men-trigger ON CONFLICT
  // untuk baris global (outlet_id NULL, NULL dianggap distinct di Postgres).
  const [existing] = await db
    .select({ id: appSettings.id })
    .from(appSettings)
    .where(and(eq(appSettings.key, BUSINESS_INFO_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  if (existing) {
    await db
      .update(appSettings)
      .set({ valueJson: merged, updatedBy, updatedAt: sql`now()` })
      .where(eq(appSettings.id, existing.id));
  } else {
    await db
      .insert(appSettings)
      .values({ outletId: null, key: BUSINESS_INFO_KEY, valueJson: merged, updatedBy });
  }
  return merged;
}

// ─── Testimoni landing (C6) ───────────────────────────────────────────────
// Disimpan di app_settings key global 'site.testimonials' sebagai array. Owner
// isi review ASLI dari modul Website; landing tampil hanya bila ada isi.
export type Testimonial = {
  name: string;
  role: string;
  text: string;
  rating: number; // 1-5
};

const TESTIMONIALS_KEY = "site.testimonials";

export async function getTestimonials(): Promise<Testimonial[]> {
  const [row] = await getDb()
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(and(eq(appSettings.key, TESTIMONIALS_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  const stored = row?.valueJson;
  if (!Array.isArray(stored)) return [];
  return stored
    .filter((t) => t && typeof t.text === "string" && t.text.trim())
    .map((t) => ({
      name: String(t.name ?? "").slice(0, 80),
      role: String(t.role ?? "").slice(0, 80),
      text: String(t.text ?? "").slice(0, 600),
      rating: Math.max(1, Math.min(5, Math.round(Number(t.rating) || 5))),
    }));
}

export async function saveTestimonials(
  input: Testimonial[],
  updatedBy: string | null,
): Promise<Testimonial[]> {
  const db = getDb();
  const clean = (Array.isArray(input) ? input : [])
    .filter((t) => t && typeof t.text === "string" && t.text.trim())
    .slice(0, 20)
    .map((t) => ({
      name: String(t.name ?? "").trim().slice(0, 80),
      role: String(t.role ?? "").trim().slice(0, 80),
      text: String(t.text ?? "").trim().slice(0, 600),
      rating: Math.max(1, Math.min(5, Math.round(Number(t.rating) || 5))),
    }));
  const [existing] = await db
    .select({ id: appSettings.id })
    .from(appSettings)
    .where(and(eq(appSettings.key, TESTIMONIALS_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  if (existing) {
    await db
      .update(appSettings)
      .set({ valueJson: clean, updatedBy, updatedAt: sql`now()` })
      .where(eq(appSettings.id, existing.id));
  } else {
    await db
      .insert(appSettings)
      .values({ outletId: null, key: TESTIMONIALS_KEY, valueJson: clean, updatedBy });
  }
  return clean;
}

// ─── Event website ─────────────────────────────────────────────────────────
// Owner/Manajer mengatur jadwal event dari modul Website (bisa berubah-ubah).
// Disimpan di app_settings key global 'site.events'. Landing hanya menampilkan
// event yang belum lewat (masih tampil sampai 3 jam setelah jam mulai).
export type SiteEvent = {
  id: string;
  title: string;
  tag: string;
  date: string; // YYYY-MM-DD (WIB)
  time: string; // HH:MM (WIB)
  desc: string;
  capacity: number | null;
};

const SITE_EVENTS_KEY = "site.events";
const SITE_EVENT_GRACE_MS = 3 * 60 * 60 * 1000;

export function siteEventStart(event: Pick<SiteEvent, "date" | "time">) {
  return new Date(`${event.date}T${event.time}:00+07:00`);
}

function cleanSiteEvent(raw: unknown): SiteEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const title = String(e.title ?? "").trim().slice(0, 80);
  const date = String(e.date ?? "").trim();
  const time = String(e.time ?? "").trim();
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  if (Number.isNaN(siteEventStart({ date, time }).getTime())) return null;
  const capacity = Math.round(Number(e.capacity));
  return {
    id: String(e.id ?? "").trim().slice(0, 40) || randomUUID(),
    title,
    tag: String(e.tag ?? "").trim().slice(0, 40) || "Event",
    date,
    time,
    desc: String(e.desc ?? "").trim().slice(0, 400),
    capacity: Number.isFinite(capacity) && capacity > 0 ? Math.min(capacity, 5000) : null,
  };
}

/** Semua event tersimpan (urut waktu). `upcomingOnly` untuk landing publik. */
export async function getSiteEvents(options: { upcomingOnly?: boolean } = {}): Promise<SiteEvent[]> {
  const [row] = await getDb()
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(and(eq(appSettings.key, SITE_EVENTS_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  const stored = Array.isArray(row?.valueJson) ? row.valueJson : [];
  const now = Date.now();
  return stored
    .map(cleanSiteEvent)
    .filter((event): event is SiteEvent => event !== null)
    .filter((event) => !options.upcomingOnly || siteEventStart(event).getTime() + SITE_EVENT_GRACE_MS > now)
    .sort((a, b) => siteEventStart(a).getTime() - siteEventStart(b).getTime());
}

export async function saveSiteEvents(input: unknown[], updatedBy: string | null): Promise<SiteEvent[]> {
  const db = getDb();
  const clean = (Array.isArray(input) ? input : [])
    .map(cleanSiteEvent)
    .filter((event): event is SiteEvent => event !== null)
    .slice(0, 30)
    .sort((a, b) => siteEventStart(a).getTime() - siteEventStart(b).getTime());
  const [existing] = await db
    .select({ id: appSettings.id })
    .from(appSettings)
    .where(and(eq(appSettings.key, SITE_EVENTS_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  if (existing) {
    await db
      .update(appSettings)
      .set({ valueJson: clean, updatedBy, updatedAt: sql`now()` })
      .where(eq(appSettings.id, existing.id));
  } else {
    await db.insert(appSettings).values({ outletId: null, key: SITE_EVENTS_KEY, valueJson: clean, updatedBy });
  }
  return clean;
}

// ─── Feed sosmed landing ───────────────────────────────────────────────────
// Owner menempel link postingan/video IG, TikTok, YouTube, Facebook (maks 6)
// dari modul Website. Landing menampilkan kartu "Tonton di …"; bila kosong,
// section sosmed memakai tampilan profil statis. Disimpan di app_settings
// key global 'site.socialPosts'.
export type SocialPostPlatform = "instagram" | "tiktok" | "youtube" | "facebook";
export type SocialPost = { platform: SocialPostPlatform; url: string; title: string };

const SOCIAL_POSTS_KEY = "site.socialPosts";
const SOCIAL_POST_HOSTS: Record<SocialPostPlatform, RegExp> = {
  instagram: /(^|\.)instagram\.com$/,
  tiktok: /(^|\.)tiktok\.com$/,
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
  facebook: /(^|\.)(facebook\.com|fb\.watch)$/,
};

/** Link valid hanya bila https dan domainnya cocok dengan platform. */
export function normalizeSocialPost(input: unknown): SocialPost | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const platform = String(raw.platform ?? "") as SocialPostPlatform;
  if (!(platform in SOCIAL_POST_HOSTS)) return null;
  let url: URL;
  try {
    url = new URL(String(raw.url ?? "").trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !SOCIAL_POST_HOSTS[platform].test(url.hostname.toLowerCase())) return null;
  return { platform, url: url.toString(), title: String(raw.title ?? "").trim().slice(0, 80) };
}

export async function getSocialPosts(): Promise<SocialPost[]> {
  const [row] = await getDb()
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(and(eq(appSettings.key, SOCIAL_POSTS_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  const stored = row?.valueJson;
  if (!Array.isArray(stored)) return [];
  return stored.map(normalizeSocialPost).filter((post): post is SocialPost => Boolean(post)).slice(0, 6);
}

export async function saveSocialPosts(input: unknown[], updatedBy: string | null): Promise<SocialPost[]> {
  const db = getDb();
  const clean = (Array.isArray(input) ? input : [])
    .map(normalizeSocialPost)
    .filter((post): post is SocialPost => Boolean(post))
    .slice(0, 6);
  const [existing] = await db
    .select({ id: appSettings.id })
    .from(appSettings)
    .where(and(eq(appSettings.key, SOCIAL_POSTS_KEY), sql`${appSettings.outletId} IS NULL`))
    .limit(1);
  if (existing) {
    await db
      .update(appSettings)
      .set({ valueJson: clean, updatedBy, updatedAt: sql`now()` })
      .where(eq(appSettings.id, existing.id));
  } else {
    await db.insert(appSettings).values({ outletId: null, key: SOCIAL_POSTS_KEY, valueJson: clean, updatedBy });
  }
  return clean;
}

// ─── App Settings (per outlet) ───────────────────────────────
// Settings disimpan key-value per outlet. Default values di-define di garage-app-settings-types.ts
// supaya bisa di-import dari client component (decoupled dari DB).

export async function getAppSettings(outletId: string | null): Promise<AppSettings> {
  const db = getDb();
  // Resolve order: DEFAULT_APP_SETTINGS → global row (outlet_id NULL) → outlet-specific override.
  // Outlet-scoped read fallback ke global, supaya setting yang ditulis admin UI di
  // /control/settings (global) ke-apply ke seluruh outlet kecuali ada override.
  const rows = outletId
    ? await db
        .select({
          key: appSettings.key,
          valueJson: appSettings.valueJson,
          outletId: appSettings.outletId,
        })
        .from(appSettings)
        .where(
          or(eq(appSettings.outletId, outletId), sql`${appSettings.outletId} IS NULL`),
        )
    : await db
        .select({
          key: appSettings.key,
          valueJson: appSettings.valueJson,
          outletId: appSettings.outletId,
        })
        .from(appSettings)
        .where(sql`${appSettings.outletId} IS NULL`);

  const merged: AppSettings = { ...DEFAULT_APP_SETTINGS };
  // Apply global rows first, then outlet-specific (which overrides).
  const sortedRows = [...rows].sort((a, b) => {
    const aGlobal = a.outletId === null ? 0 : 1;
    const bGlobal = b.outletId === null ? 0 : 1;
    return aGlobal - bGlobal;
  });
  for (const row of sortedRows) {
    const key = row.key as keyof AppSettings;
    if (key in DEFAULT_APP_SETTINGS && row.valueJson != null) {
      const value = row.valueJson as AppSettings[typeof key];
      (merged as Record<string, unknown>)[key] = value;
    }
  }
  return merged;
}

/** true bila penukaran poin aktif di Pengaturan (dipakai surface member untuk menampilkan perk tukar poin). */
export async function memberRedeemEnabled(outletId: string | null = null): Promise<boolean> {
  const settings = await getAppSettings(outletId);
  return isRedeemEnabled({
    redeemMaxPct: settings.memberRedeemMaxPct,
    pointValue: settings.memberPointValue,
  });
}

export async function updateAppSettings(
  outletId: string | null,
  patch: Partial<AppSettings>,
  garage: GarageSession,
): Promise<AppSettings> {
  assertAgentMayWriteSettings(garage, Object.keys(patch));
  assertRoleMayWriteSettings(garage, Object.keys(patch));
  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  const before = await getAppSettings(outletId);
  const changedKeys = Object.keys(patch).filter(
    (key): key is keyof AppSettings => key in DEFAULT_APP_SETTINGS,
  );

  if (
    "garageOsThemePreset" in patch &&
    patch.garageOsThemePreset !== undefined &&
    (typeof patch.garageOsThemePreset !== "string" ||
      !isSavableGarageOsThemePreset(patch.garageOsThemePreset))
  ) {
    throw new GarageOsThemeSaveError();
  }

  // Tanggal operasional (B1b): Owner, global, tanggal efektif ≥ hari ini, terkunci setelah berlaku.
  const businessDayTouched = touchesBusinessDaySettings(patch);
  if (businessDayTouched) {
    const globalBefore = outletId ? await getAppSettings(null) : before;
    assertBusinessDaySettingsChange({
      before: globalBefore,
      patch,
      outletId,
      isOwner: garage.profile.role === "Owner",
      now,
    });
  }

  await db.transaction(async (tx) => {
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULT_APP_SETTINGS)) continue;
      await tx
        .insert(appSettings)
        .values({
          outletId: outletId,
          key,
          valueJson: value as unknown,
          updatedBy: garage.user.id,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [appSettings.outletId, appSettings.key],
          set: {
            valueJson: value as unknown,
            updatedBy: garage.user.id,
            updatedAt: now,
          },
        });
    }
  });

  await createAuditLog({
    actor,
    action: "App settings updated",
    object: outletId ?? "global",
    device: garage.profile.deviceLabel,
    metadata: {
      keys: changedKeys,
      outletId,
      before: Object.fromEntries(changedKeys.map((key) => [key, before[key]])),
      after: Object.fromEntries(changedKeys.map((key) => [key, patch[key]])),
    },
  });

  if (businessDayTouched) {
    // Snapshot laba-rugi otomatis dihitung ulang dengan kebijakan baru (locked tetap).
    const { invalidateAutoSnapshots } = await import("@/lib/finance-control");
    await invalidateAutoSnapshots();
  }

  return getAppSettings(outletId);
}

/**
 * List active outlets (untuk multi-outlet switcher di header).
 * Read-only — switch logic akan ditambah di future PR.
 */
export async function listOutlets() {
  const rows = await getDb()
    .select({
      id: outlets.id,
      code: outlets.code,
      name: outlets.name,
      timezone: outlets.timezone,
      status: outlets.status,
    })
    .from(outlets)
    .where(eq(outlets.status, "active"))
    .orderBy(asc(outlets.code));
  return rows;
}

export async function getMenuMarginReport(_garage?: GarageSession) {
  void _garage;
  const db = getDb();
  const recipeRows = await db
    .select({
      menuItemId: menuRecipes.menuItemId,
      variantId: menuRecipes.variantId,
      qty: menuRecipes.qty,
      wastePct: menuRecipes.wastePct,
      inventorySku: menuRecipes.inventorySku,
      unitCost: inventoryItems.unitCost,
      inventoryName: inventoryItems.name,
    })
    .from(menuRecipes)
    .leftJoin(inventoryItems, eq(menuRecipes.inventorySku, inventoryItems.sku))
    .where(eq(menuRecipes.status, "active"));

  const menuRows = await db
    .select({
      id: menuItems.id,
      name: menuItems.name,
      category: menuItems.category,
    })
    .from(menuItems);

  const variantRows = await db
    .select({
      itemId: menuVariants.itemId,
      variantId: menuVariants.variantId,
      label: menuVariants.label,
      price: menuVariants.price,
    })
    .from(menuVariants);

  // Group recipe ingredients per item-variant key
  const recipesByKey = new Map<
    string,
    Array<{ qty: number; wastePct: number; unitCost: number; name: string }>
  >();
  for (const r of recipeRows) {
    if (!r.menuItemId) continue;
    const key = `${r.menuItemId}::${r.variantId}`;
    const arr = recipesByKey.get(key) ?? [];
    arr.push({
      qty: r.qty,
      wastePct: r.wastePct ?? 0,
      unitCost: r.unitCost ?? 0,
      name: r.inventoryName ?? "?",
    });
    recipesByKey.set(key, arr);
  }

  const menuById = new Map(menuRows.map((m) => [m.id, m]));
  const result: Array<{
    menuItemId: string;
    menuName: string;
    category: string;
    variantId: string;
    variantLabel: string;
    price: number;
    recipeCost: number;
    margin: number;
    marginPct: number;
    ingredients: number;
  }> = [];

  for (const v of variantRows) {
    const menu = menuById.get(v.itemId);
    if (!menu) continue;
    // Recipe bisa di-define per variant atau "all"
    const specific = recipesByKey.get(`${v.itemId}::${v.variantId}`) ?? [];
    const general = recipesByKey.get(`${v.itemId}::all`) ?? [];
    const merged = [...general, ...specific];
    const recipeCost = merged.reduce((sum, r) => {
      // Apply waste multiplier on qty * unitCost
      return sum + r.qty * (1 + r.wastePct / 100) * r.unitCost;
    }, 0);
    const cost = Math.round(recipeCost);
    const margin = v.price - cost;
    result.push({
      menuItemId: v.itemId,
      menuName: menu.name,
      category: menu.category,
      variantId: v.variantId,
      variantLabel: v.label,
      price: v.price,
      recipeCost: cost,
      margin,
      marginPct: v.price > 0 ? Math.round((margin / v.price) * 100) : 0,
      ingredients: merged.length,
    });
  }

  // Sort: margin% ascending (worst first) supaya owner kelihatan item rugi/tipis
  return result.sort((a, b) => a.marginPct - b.marginPct);
}

/**
 * Summary stock movements untuk dashboard: per type count + total qty
 * + top items dengan most movement.
 */
export async function getStockMovementsSummary(
  filter: { days?: number },
  _garage?: GarageSession,
) {
  void _garage;
  const db = getDb();
  const days = filter.days ?? 7;
  const since = new Date();
  since.setDate(since.getDate() - days);

  const rows = await db
    .select({
      type: stockMovements.type,
      qty: stockMovements.qty,
      itemSku: stockMovements.itemSku,
      itemName: inventoryItems.name,
      unit: inventoryItems.unit,
      createdAt: stockMovements.createdAt,
    })
    .from(stockMovements)
    .leftJoin(inventoryItems, eq(stockMovements.itemSku, inventoryItems.sku))
    .where(gte(stockMovements.createdAt, since))
    .orderBy(desc(stockMovements.createdAt))
    .limit(500);

  // Group by type
  const byType = new Map<string, { count: number; totalQty: number }>();
  // Group by item — track absolute movement volume
  const byItem = new Map<
    string,
    { sku: string; name: string; unit: string; totalAbsQty: number; count: number }
  >();
  // Daily summary
  const byDay = new Map<string, number>();

  for (const row of rows) {
    const existing = byType.get(row.type) ?? { count: 0, totalQty: 0 };
    existing.count += 1;
    if (row.qty != null) existing.totalQty += row.qty;
    byType.set(row.type, existing);

    if (row.itemSku) {
      const item = byItem.get(row.itemSku) ?? {
        sku: row.itemSku,
        name: row.itemName ?? row.itemSku,
        unit: row.unit ?? "",
        totalAbsQty: 0,
        count: 0,
      };
      item.count += 1;
      if (row.qty != null) item.totalAbsQty += Math.abs(row.qty);
      byItem.set(row.itemSku, item);
    }

    const dayKey = row.createdAt.toISOString().slice(0, 10);
    byDay.set(dayKey, (byDay.get(dayKey) ?? 0) + 1);
  }

  return {
    rangeDays: days,
    totalEvents: rows.length,
    byType: Array.from(byType.entries())
      .map(([type, stats]) => ({ type, ...stats }))
      .sort((a, b) => b.count - a.count),
    topItems: Array.from(byItem.values())
      .sort((a, b) => b.totalAbsQty - a.totalAbsQty)
      .slice(0, 8),
    byDay: Array.from(byDay.entries())
      .map(([day, count]) => ({ day, count }))
      .sort((a, b) => a.day.localeCompare(b.day)),
  };
}

export async function listExpenses(
  filter: { category?: string; status?: string; from?: string; to?: string; limit?: number },
  garage: GarageSession,
) {
  const conditions = [eq(expenses.outletId, garage.profile.outlet.id)];
  if (filter.category && filter.category.trim()) {
    conditions.push(eq(expenses.category, filter.category.trim()));
  }
  if (filter.status && filter.status !== "all") {
    conditions.push(eq(expenses.status, filter.status));
  }
  // "YYYY-MM-DD" = hari kalender WIB penuh (akhir inklusif); ISO lengkap dipakai apa adanya.
  const isDayKey = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (filter.from) {
    const fromDate = isDayKey(filter.from) ? new Date(`${filter.from}T00:00:00.000${jakartaOffset}`) : new Date(filter.from);
    if (!Number.isNaN(fromDate.getTime())) {
      conditions.push(gte(expenses.expenseDate, fromDate));
    }
  }
  if (filter.to) {
    if (isDayKey(filter.to)) {
      const end = new Date(new Date(`${filter.to}T00:00:00.000${jakartaOffset}`).getTime() + 86_400_000);
      if (!Number.isNaN(end.getTime())) conditions.push(lt(expenses.expenseDate, end));
    } else {
      const toDate = new Date(filter.to);
      if (!Number.isNaN(toDate.getTime())) conditions.push(lte(expenses.expenseDate, toDate));
    }
  }
  const rows = await getDb()
    .select({
      id: expenses.id,
      category: expenses.category,
      description: expenses.description,
      amount: expenses.amount,
      paymentMethod: expenses.paymentMethod,
      cashSource: expenses.cashSource,
      status: expenses.status,
      expenseDate: expenses.expenseDate,
      receiptUrl: expenses.receiptUrl,
      notes: expenses.notes,
      approvedAt: expenses.approvedAt,
      createdAt: expenses.createdAt,
    })
    .from(expenses)
    .where(and(...conditions))
    .orderBy(desc(expenses.expenseDate))
    .limit(Math.min(Math.max(filter.limit ?? 50, 1), 200));
  return rows.map((row) => ({
    ...row,
    expenseDate: row.expenseDate.toISOString(),
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export class CashSessionRequiredForCashOutError extends Error {
  constructor() {
    super("Uang tunai keluar wajib dari laci shift yang terbuka. Buka shift kasir dulu, lalu ulangi.");
    this.name = "CashSessionRequiredForCashOutError";
  }
}

/**
 * Kurangi kas seharusnya untuk uang tunai yang keluar dari laci.
 * Laci yang dipilih: sesi milik pengguna sendiri → sesi Kasir outlet → sesi
 * open lain terbaru. Dengan `required`, tanpa sesi open transaksi ditolak
 * (uang keluar yang tidak tercatat di laci mana pun jadi selisih misterius).
 */
async function applyCashExpenseToOpenSession(
  tx: GarageDb | GarageTx,
  amount: number,
  garage: GarageSession,
  options: {
    required?: boolean;
    preferSessionIds?: string[];
    preferUserId?: string | null;
    /** Baris buku kas: jenis + referensi (order/biaya) supaya tiap uang keluar tertelusur. */
    ledger: { sourceType: CashSourceType; sourceId: string; sourceRef?: string | null; note?: string | null };
  },
) {
  // Urutan laci: (1) shift asal pembayaran tunai bila masih buka — uangnya
  // keluar dari laci itu; (2) kasir yang meminta void/refund; (3) pengguna
  // yang memproses; (4) shift Kasir lain di outlet ini.
  const preferIds = (options.preferSessionIds ?? []).filter(isUuidLike);
  const preferUser = options.preferUserId ?? garage.user.id;
  const preferIdsSql = preferIds.length
    ? sql`${cashSessions.id} in (${sql.join(preferIds.map((id) => sql`${id}`), sql`, `)})`
    : sql`false`;
  const [openSession] = await tx
    .select({ id: cashSessions.id, expectedCash: cashSessions.expectedCash, code: cashSessions.code })
    .from(cashSessions)
    .leftJoin(staffProfiles, eq(staffProfiles.userId, cashSessions.openedBy))
    .where(and(eq(cashSessions.outletId, garage.profile.outlet.id), eq(cashSessions.status, "open")))
    .orderBy(
      sql`case when ${preferIdsSql} then 0 when ${cashSessions.openedBy} = ${preferUser} then 1 when ${cashSessions.openedBy} = ${garage.user.id} then 2 when ${staffProfiles.role} = 'Kasir' then 3 else 4 end`,
      desc(cashSessions.openedAt),
    )
    .limit(1);

  if (!openSession) {
    if (options.required) throw new CashSessionRequiredForCashOutError();
    return null;
  }

  // Buku kas: baris keluar di laci yang benar-benar mengeluarkan uang (shift asal bila
  // masih buka, kalau tidak shift yang sedang berjalan). Shift asal yang sudah tutup tidak
  // disentuh, jadi laporannya tetap. Tidak di-clamp ke 0 — kas minus terlihat sebagai selisih.
  const fromOriginSession = (options.preferSessionIds ?? []).includes(openSession.id);
  const posted = await postDrawerCash(tx, {
    sessionId: openSession.id,
    delta: -amount,
    sourceType: options.ledger.sourceType,
    sourceId: options.ledger.sourceId,
    sourceRef: options.ledger.sourceRef ?? null,
    actorUserId: garage.user.id,
    note:
      options.ledger.note ??
      (options.preferSessionIds?.length && !fromOriginSession ? "Uang keluar dari shift berjalan (shift asal sudah tutup)" : null),
    metadata: options.preferSessionIds?.length ? { originSessionIds: options.preferSessionIds } : undefined,
  });
  if (!posted && options.required) throw new CashSessionRequiredForCashOutError();
  return posted ? { id: openSession.id, code: openSession.code, expectedCash: posted.balanceAfter } : null;
}

const idrFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

function isUuidLike(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function findOutletOrder(
  db: GarageDb | GarageTx,
  idOrOrderNo: string,
  garage: GarageSession,
  options?: { forUpdate?: boolean },
) {
  const query = db
    .select()
    .from(orders)
    .where(
      and(
        isUuidLike(idOrOrderNo) ? eq(orders.id, idOrOrderNo) : eq(orders.orderNo, idOrOrderNo),
        eq(orders.outletId, garage.profile.outlet.id),
      ),
    )
    .limit(1);
  // forUpdate (hanya di dalam transaksi): void/refund bersamaan diserialkan pada
  // baris order agar stok & kas tidak dikembalikan dua kali.
  const [order] = options?.forUpdate ? await query.for("update") : await query;
  return order ?? null;
}

/**
 * Void/refund order dari tanggal yang sudah di-closing akan mengubah angka hari
 * terkunci → tolak (Owner harus membuka ulang closing dulu). Dipanggil DI LUAR
 * db.transaction: PGlite satu koneksi, getDb di dalam transaksi = deadlock.
 */
async function assertOrderDayOpen(idOrOrderNo: string, garage: GarageSession) {
  const order = await findOutletOrder(getDb(), idOrOrderNo, garage);
  if (order) await assertFinanceDayOpen(order.createdAt);
}

function orderRiskFor(amount: number) {
  return amount >= 500_000 ? "high" : amount >= 100_000 ? "medium" : "low";
}

/**
 * Pengaju yang berwenang memutus boleh langsung menjalankan pengajuannya — kecuali risiko tinggi (R3)
 * oleh bukan-Owner (kebijakan pusat SA-01): itu tetap Menunggu Owner. Agent key tidak pernah.
 */
function canSelfApprove(garage: GarageSession, risk: string) {
  if (garage.profile.agentKey) return false;
  if (!canUseApi(garage.profile.role, "approvals:decide")) return false;
  return !(risk === "high" && garage.profile.role !== "Owner");
}

export type OrderCancelRequestInput = {
  reasonCode: string;
  note?: string | null;
};

/**
 * Pengajuan batal (void) seluruh order. Kasir/Waiter → masuk antrean
 * Persetujuan. Manajer/Owner → tercatat di antrean lalu langsung disetujui.
 */
export async function requestOrderVoidApproval(
  idOrOrderNo: string,
  input: OrderCancelRequestInput,
  garage: GarageSession,
) {
  const reasonError = validateCancelReason(input.reasonCode, input.note);
  if (reasonError) throw new Error(reasonError);
  const reason = composeCancelReason(input.reasonCode, input.note);

  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const order = await findOutletOrder(db, idOrOrderNo, garage);
  if (!order) {
    throw new Error("Order tidak ditemukan.");
  }
  if (order.status === "voided") {
    throw new Error("Order ini sudah dibatalkan sebelumnya.");
  }
  await assertFinanceDayOpen(order.createdAt);

  // Setting requireManagerForVoid=false → Owner/Manajer batal langsung. Kasir
  // SELALU lewat pengajuan (owner, Okt 2026: kasir tidak boleh menghapus penjualan).
  const policy = await getAppSettings(garage.profile.outlet.id);
  if (!policy.requireManagerForVoid && (garage.profile.role === "Owner" || garage.profile.role === "Manajer")) {
    const result = await voidOrder(order.id, reason, garage);
    return { approvalId: null, status: "approved" as const, directVoid: true, ...result };
  }

  // Pengajuan pertama = APP-VOID-{orderId} (kompatibel data lama). Pengajuan
  // ulang setelah ditolak dapat ID baru supaya riwayat penolakan tidak tertimpa.
  const voidPrefix = `APP-VOID-${order.id}`;
  const previousVoids = await db
    .select({ id: approvals.id, status: approvals.status })
    .from(approvals)
    .where(ilike(approvals.id, `${voidPrefix}%`));

  if (previousVoids.some((row) => row.status === "pending")) {
    throw new Error("Pengajuan batal untuk order ini masih menunggu persetujuan.");
  }
  const approvalId = previousVoids.length
    ? `${voidPrefix}-${previousVoids.length + 1}`
    : voidPrefix;
  const [pendingRefund] = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(
      and(
        eq(approvals.status, "pending"),
        or(ilike(approvals.id, "APP-RFD-%"), ilike(approvals.id, "APP-PCX-%")),
        sql`${approvals.payload}->>'orderId' = ${order.id}`,
      ),
    )
    .limit(1);
  if (pendingRefund) {
    throw new Error("Order ini masih punya pengajuan refund yang menunggu persetujuan (termasuk batal item).");
  }

  const payload: ApprovalPayload = {
    orderId: order.id,
    orderNo: order.orderNo,
    reasonCode: input.reasonCode,
    note: input.note?.trim() || null,
    refundAmount: order.total,
    requestedByUserId: garage.user.id,
  };
  const values = {
    type: "Void transaksi",
    requester: actor,
    requesterPhone: null,
    amount: idrFormatter.format(order.total),
    reason: `Batalkan ${order.orderNo} (${order.tableLabel}): ${reason}`,
    risk: orderRiskFor(order.total),
    age: "baru saja",
    status: "pending",
    payload,
    outletId: order.outletId ?? garage.profile.outlet?.id ?? null,
    amountValue: order.total,
  };

  await db.insert(approvals).values({ id: approvalId, ...values });

  await createAuditLog({
    actor,
    action: "Pengajuan batal order",
    object: order.orderNo,
    device: garage.profile.deviceLabel,
    status: "approval_required",
    metadata: { orderId: order.id, orderNo: order.orderNo, approvalId, reason },
  });

  if (canSelfApprove(garage, orderRiskFor(order.total))) {
    await decideApproval(approvalId, { status: "approved", reasonDecided: "Diputus langsung oleh pengaju" }, garage, {
      via: "langsung",
    });
    return { approvalId, status: "approved" as const, orderId: order.id, orderNo: order.orderNo };
  }

  return { approvalId, status: "pending" as const, orderId: order.id, orderNo: order.orderNo };
}

/** Item order yang masih bisa direfund (qty tersisa > 0). */
export async function getRefundableOrder(idOrOrderNo: string, garage: GarageSession) {
  const db = getDb();
  const order = await findOutletOrder(db, idOrOrderNo, garage);
  if (!order) return null;
  const items = await db
    .select({
      id: orderItems.id,
      itemName: orderItems.itemName,
      variantLabel: orderItems.variantLabel,
      unitPrice: orderItems.unitPrice,
      qty: orderItems.qty,
      lineTotal: orderItems.lineTotal,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));
  const [pending] = await db
    .select({ id: approvals.id, type: approvals.type, payload: approvals.payload })
    .from(approvals)
    .where(
      and(
        eq(approvals.status, "pending"),
        or(
          ilike(approvals.id, `APP-VOID-${order.id}%`),
          and(
            or(ilike(approvals.id, "APP-RFD-%"), ilike(approvals.id, "APP-PCX-%")),
            sql`${approvals.payload}->>'orderId' = ${order.id}`,
          ),
        ),
      ),
    )
    .limit(1);
  const pendingPayload = pending?.payload as ApprovalPayload | null | undefined;
  return {
    orderId: order.id,
    orderNo: order.orderNo,
    tableLabel: order.tableLabel,
    outletId: order.outletId ?? null,
    status: order.status,
    subtotal: order.subtotal,
    total: order.total,
    pendingApprovalId: pending?.id ?? null,
    // Nominal pengajuan yang menunggu (refund sebagian ≠ total order).
    pendingAmount: pending ? (pendingPayload?.refundAmount ?? order.total) : null,
    items: items.filter((item) => item.qty > 0),
  };
}

/**
 * Pengajuan refund sebagian item. Uang kembali dihitung proporsional
 * (service/pajak/diskon ikut) lewat computeRefundSplit.
 */
export async function requestOrderRefundApproval(
  idOrOrderNo: string,
  input: OrderCancelRequestInput & { items: Array<{ orderItemId: string; qty: number }> },
  garage: GarageSession,
) {
  const reasonError = validateCancelReason(input.reasonCode, input.note);
  if (reasonError) throw new Error(reasonError);
  const reason = composeCancelReason(input.reasonCode, input.note);

  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const refundable = await getRefundableOrder(idOrOrderNo, garage);
  if (!refundable) throw new Error("Order tidak ditemukan.");
  if (refundable.status !== "paid") {
    throw new Error("Refund hanya untuk order yang sudah lunas.");
  }
  if (refundable.pendingApprovalId) {
    throw new Error("Order ini masih punya pengajuan batal/refund yang menunggu persetujuan.");
  }
  await assertOrderDayOpen(refundable.orderId, garage);

  const payloadItems = resolveRefundItems(refundable.items, input.items);
  assertPartialRefund(refundable.items, payloadItems);
  const refundSubtotal = payloadItems.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const snapshotItems = await db.select().from(orderItems).where(eq(orderItems.orderId, refundable.orderId));
  const { refundAmount } = computeRefundSplit(
    await getOrderMoney(db, refundable.orderId),
    refundSubtotal,
    packageRefundContext(snapshotItems, payloadItems),
  );

  const approvalId = `APP-RFD-${randomUUID()}`;
  const payload: ApprovalPayload = {
    orderId: refundable.orderId,
    orderNo: refundable.orderNo,
    reasonCode: input.reasonCode,
    note: input.note?.trim() || null,
    refundAmount,
    items: payloadItems,
    requestedByUserId: garage.user.id,
  };
  const itemSummary = payloadItems
    .map((item) => `${item.qty}x ${item.itemName}${item.variantLabel ? ` ${item.variantLabel}` : ""}`)
    .join(", ");

  await db.insert(approvals).values({
    id: approvalId,
    type: "Refund item",
    requester: actor,
    requesterPhone: null,
    amount: idrFormatter.format(refundAmount),
    reason: `Refund ${refundable.orderNo}: ${itemSummary} — ${reason}`,
    risk: orderRiskFor(refundAmount),
    age: "baru saja",
    status: "pending",
    payload,
    outletId: refundable.outletId ?? garage.profile.outlet?.id ?? null,
    amountValue: refundAmount,
  });

  await createAuditLog({
    actor,
    action: "Pengajuan refund item",
    object: refundable.orderNo,
    device: garage.profile.deviceLabel,
    status: "approval_required",
    metadata: { approvalId, orderId: refundable.orderId, refundAmount, items: payloadItems, reason },
  });

  if (canSelfApprove(garage, orderRiskFor(refundAmount))) {
    await decideApproval(approvalId, { status: "approved", reasonDecided: "Diputus langsung oleh pengaju" }, garage, {
      via: "langsung",
    });
    return { approvalId, status: "approved" as const, refundAmount, orderNo: refundable.orderNo };
  }

  return { approvalId, status: "pending" as const, refundAmount, orderNo: refundable.orderNo };
}

/**
 * Production Hub V4 (owner Nov 2026, "wajib setuju Manajer"): ajukan BATAL SEBAGIAN ITEM
 * pada bill yang BELUM lunas (mis. salah input kasir), dari layar Bar/Dapur atau kasir.
 * Tidak ada yang berubah sebelum disetujui. Saat disetujui (applyApprovalDecision):
 * item dipisah ke bill baru lewat splitCustomerOrder lalu bill pisahan di-void (voidOrder)
 * — dua jalur resmi yang sudah ada (stok kembali, porsi produksi batal, audit).
 * Bill lunas → requestOrderRefundApproval; seluruh order → requestOrderVoidApproval.
 */
export async function requestUnpaidItemCancelApproval(
  idOrOrderNo: string,
  input: OrderCancelRequestInput & { items: Array<{ orderItemId: string; qty: number }> },
  garage: GarageSession,
) {
  const reasonError = validateCancelReason(input.reasonCode, input.note);
  if (reasonError) throw new Error(reasonError);
  const reason = composeCancelReason(input.reasonCode, input.note);
  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const order = await findOutletOrder(db, idOrOrderNo, garage);
  if (!order) throw new Error("Order tidak ditemukan.");
  if (order.status === "voided") throw new Error("Order ini sudah dibatalkan.");
  if (order.status === "paid") throw new Error("Order sudah lunas — batal item lewat pengajuan refund.");
  if (!customerOrderSources.includes(order.orderSource) || !SPLITTABLE_BILL_STATUSES.includes(order.status)) {
    throw new Error("Bill ini tidak bisa dibatalkan per item — ajukan batal seluruh order.");
  }
  await assertFinanceDayOpen(order.createdAt);
  const paymentRows = await db.select({ status: payments.status }).from(payments).where(eq(payments.orderId, order.id));
  if (paymentRows.some((p) => p.status === "captured")) {
    throw new Error("Bill ini sudah punya pembayaran — batal item lewat pengajuan refund.");
  }
  const refundable = await getRefundableOrder(order.id, garage);
  if (refundable?.pendingApprovalId) {
    throw new Error("Order ini masih punya pengajuan batal/refund yang menunggu persetujuan.");
  }

  const available = refundable?.items ?? [];
  const wanted = new Map<string, number>();
  for (const line of input.items) wanted.set(line.orderItemId, (wanted.get(line.orderItemId) ?? 0) + line.qty);
  const payloadItems: RefundPayloadItem[] = [];
  for (const [orderItemId, qty] of wanted) {
    const item = available.find((row) => row.id === orderItemId);
    if (!item) throw new Error("Item tidak ditemukan di order ini.");
    if (qty < 1 || qty > item.qty) throw new Error(`Jumlah batal ${item.itemName} melebihi pesanan (${item.qty}).`);
    payloadItems.push({ orderItemId, itemName: item.itemName, variantLabel: item.variantLabel, qty, unitPrice: item.unitPrice });
  }
  if (!payloadItems.length) throw new Error("Pilih minimal satu item.");
  const allItems =
    available.length > 0 &&
    available.every((row) => (wanted.get(row.id) ?? 0) >= row.qty);
  if (allItems) throw new Error("Semua item dipilih — ajukan batal seluruh order.");

  const previous = await db
    .select({ id: approvals.id })
    .from(approvals)
    .where(ilike(approvals.id, `APP-PCX-${order.id}%`));
  const approvalId = `APP-PCX-${order.id}-${previous.length + 1}`;
  const amount = payloadItems.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const itemSummary = payloadItems
    .map((item) => `${item.qty}x ${item.itemName}${item.variantLabel ? ` ${item.variantLabel}` : ""}`)
    .join(", ");
  const payload: ApprovalPayload = {
    orderId: order.id,
    orderNo: order.orderNo,
    reasonCode: input.reasonCode,
    note: input.note?.trim() || null,
    items: payloadItems,
    // A8 (Smart Approval V3): ID user, bukan nama — dipakai cek "bukan pengajuan sendiri" & auto-approval.
    requestedBy: garage.user.id,
    requestedByName: actor,
    // Smart Notif V2: penerima notifikasi saat diputus (sama dengan requestedBy, dipertahankan untuk baris lama).
    requestedByUserId: garage.user.id,
  };
  await db.insert(approvals).values({
    id: approvalId,
    type: "Batal item (belum bayar)",
    requester: actor,
    requesterPhone: null,
    amount: idrFormatter.format(amount),
    reason: `Batal item ${order.orderNo}: ${itemSummary} — ${reason}`,
    risk: orderRiskFor(amount),
    age: "baru saja",
    status: "pending",
    payload,
    outletId: order.outletId ?? garage.profile.outlet?.id ?? null,
    amountValue: amount,
  });
  await createAuditLog({
    actor,
    action: "Pengajuan batal item (belum bayar)",
    object: order.orderNo,
    device: garage.profile.deviceLabel,
    status: "approval_required",
    metadata: { approvalId, orderId: order.id, items: payloadItems, reason, workstation: garage.profile.workstation ?? null },
  });
  publishProductionChange();

  if (canSelfApprove(garage, orderRiskFor(amount))) {
    await decideApproval(approvalId, { status: "approved", reasonDecided: "Diputus langsung oleh pengaju" }, garage, {
      via: "langsung",
    });
    return { approvalId, status: "approved" as const, orderNo: order.orderNo };
  }
  return { approvalId, status: "pending" as const, orderNo: order.orderNo };
}

function resolveRefundItems(
  available: Array<{ id: string; itemName: string; variantLabel: string; unitPrice: number; qty: number }>,
  requested: Array<{ orderItemId: string; qty: number }>,
  purpose: "refund" | "pisah" = "refund",
): RefundPayloadItem[] {
  const verb = purpose === "refund" ? "direfund" : "dipisah";
  const byId = new Map(available.map((item) => [item.id, item]));
  const merged = new Map<string, number>();
  for (const line of requested) {
    if (!Number.isInteger(line.qty) || line.qty <= 0) continue;
    merged.set(line.orderItemId, (merged.get(line.orderItemId) ?? 0) + line.qty);
  }
  if (!merged.size) throw new Error(`Pilih minimal satu item untuk ${verb}.`);
  return Array.from(merged.entries()).map(([orderItemId, qty]) => {
    const item = byId.get(orderItemId);
    if (!item) throw new Error(`Item yang akan ${verb} tidak ditemukan di order ini.`);
    if (qty > item.qty) {
      throw new Error(`Qty ${item.itemName} yang ${verb} melebihi sisa (${item.qty}).`);
    }
    return {
      orderItemId,
      itemName: item.itemName,
      variantLabel: item.variantLabel,
      qty,
      unitPrice: item.unitPrice,
    };
  });
}

/**
 * Paket event (owner, Okt 2026): refund/pisah bill harus satu paket utuh, dan bagian paket berharga final
 * (tanpa service/pajak). Mengembalikan subtotal paket untuk computeRefundSplit.
 */
function packageRefundContext(
  items: Array<{ id: string; qty: number; unitPrice: number; eventSnapshot?: { kind: string; groupId: string; entryName: string } | null }>,
  lines: RefundPayloadItem[],
  purpose: "refund" | "pisah" = "refund",
) {
  const qtyById = new Map(lines.map((line) => [line.orderItemId, line.qty]));
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    if (item.eventSnapshot?.kind !== "bundle" || item.qty <= 0) continue;
    groups.set(item.eventSnapshot.groupId, [...(groups.get(item.eventSnapshot.groupId) ?? []), item]);
  }
  for (const members of groups.values()) {
    if (!members.some((member) => qtyById.has(member.id))) continue;
    // Boleh sebagian paket (mis. 1 dari 2 paket identik) asal SEMUA komponen dipilih dengan
    // proporsi yang sama terhadap qty tersisa — tidak boleh hanya rokok/minumannya saja.
    const [first] = members;
    const firstSelected = qtyById.get(first.id) ?? 0;
    if (!members.every((member) => (qtyById.get(member.id) ?? 0) > 0 && (qtyById.get(member.id) ?? 0) * first.qty === firstSelected * member.qty)) {
      throw new Error(`${purpose === "refund" ? "Refund" : "Pisah bill"} paket harus satu paket utuh (${members[0].eventSnapshot!.entryName}).`);
    }
  }
  const bundleIds = new Set([...groups.values()].flat().map((item) => item.id));
  const orderPackageSubtotal = [...groups.values()].flat().reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const refundPackageSubtotal = lines.reduce((sum, line) => sum + (bundleIds.has(line.orderItemId) ? line.unitPrice * line.qty : 0), 0);
  return orderPackageSubtotal > 0 ? { orderPackageSubtotal, refundPackageSubtotal } : undefined;
}

function assertPartialRefund(
  available: Array<{ id: string; qty: number }>,
  lines: RefundPayloadItem[],
  message = "Semua item dipilih — gunakan \"Batalkan seluruh order\".",
) {
  const refundQty = new Map(lines.map((line) => [line.orderItemId, line.qty]));
  const everything = available.every((item) => (refundQty.get(item.id) ?? 0) >= item.qty);
  if (everything) {
    throw new Error(message);
  }
}

async function getOrderMoney(db: GarageDb | GarageTx, orderId: string) {
  const [row] = await db
    .select({
      subtotal: orders.subtotal,
      service: orders.service,
      tax: orders.tax,
      discount: orders.discount,
      total: orders.total,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!row) throw new Error("Order tidak ditemukan.");
  return row;
}

/**
 * Kurangi pembayaran captured sebesar `amount` (terbaru dulu) & kembalikan
 * total uang tunai yang keluar dari laci. Riwayat asli disimpan di metadata.
 */
async function reducePaymentsForRefund(
  tx: GarageTx,
  orderId: string,
  amount: number,
  mode: "refund" | "void",
) {
  const rows = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.orderId, orderId), eq(payments.status, "captured")))
    .orderBy(desc(payments.createdAt));
  let remaining = amount;
  let cashOut = 0;
  const cashSessionIds: string[] = [];
  for (const payment of rows) {
    // Void menutup semua pembayaran; refund berhenti begitu nominalnya terpenuhi.
    if (mode === "refund" && remaining <= 0) break;
    const take = mode === "void" ? payment.amount : Math.min(payment.amount, remaining);
    remaining -= take;
    if (isCashMethod(payment.method) && take > 0) {
      cashOut += take;
      if (payment.cashSessionId) cashSessionIds.push(payment.cashSessionId);
    }
    const metadata = payment.metadata ?? {};
    const alreadyRefunded = numberFromMetadata(metadata, "refundedAmount") ?? 0;
    await tx
      .update(payments)
      .set({
        amount: payment.amount - take,
        status: mode === "void" ? "voided" : payment.status,
        metadata: {
          ...metadata,
          originalAmount: numberFromMetadata(metadata, "originalAmount") ?? payment.amount,
          refundedAmount: alreadyRefunded + take,
        },
      })
      .where(eq(payments.id, payment.id));
  }
  return { cashOut, cashSessionIds };
}

// =============================================================================
// Stok fisik tunggal = WMS. Potong/kembali stok resep order (POS, QR, void,
// refund, split bill) tetap dihitung oleh logika di bawah, lalu mutasinya
// diteruskan ke WMS untuk bahan yang terdaftar di WMS. Stok katalog OS
// (inventory_items.onHand) otomatis jadi cermin total WMS.
// =============================================================================

async function consumeSaleStockInWms(
  tx: GarageTx,
  sku: string,
  qty: number,
  orderNo: string,
  userId: string | null,
  catalogUnit?: string | null,
  recipeUnit?: string | null,
) {
  const { consumeWmsStockForSale, recordWmsStockIssue } = await import("@/lib/wms-service");
  const { garageUnit } = await import("@/lib/stock-units");
  // Qty resep dipotong dari stok katalog apa adanya (satuan katalog), jadi WMS memakai
  // satuan katalog juga — potong & retur selalu simetris. Resep bersatuan lain = masalah stok.
  if (recipeUnit && catalogUnit && garageUnit(recipeUnit) !== garageUnit(catalogUnit)) {
    await recordWmsStockIssue(tx as never, {
      kind: "unit_mismatch",
      sku,
      refDoc: `SALE ${orderNo}`,
      detail: `Satuan resep "${recipeUnit}" berbeda dengan satuan bahan "${catalogUnit}" — samakan satuan resep.`,
      qty,
    });
  }
  return consumeWmsStockForSale(tx as never, { sku, qty, refDoc: `SALE ${orderNo}`, userId, unit: catalogUnit });
}

async function returnSaleStockInWms(
  tx: GarageTx,
  sku: string,
  qty: number,
  refDoc: string,
  unit?: string | null,
  saleOrderNo?: string | null,
) {
  const { returnWmsStockForSale } = await import("@/lib/wms-service");
  // Retur terhadap penjualan asal (consumeSaleStockInWms memakai ref "SALE <orderNo>").
  return returnWmsStockForSale(tx as never, { sku, qty, refDoc, unit, saleRefDoc: saleOrderNo ? `SALE ${saleOrderNo}` : null });
}

async function isWmsManaged(tx: GarageTx | GarageDb, sku: string) {
  const { isWmsManagedSku } = await import("@/lib/wms-service");
  return isWmsManagedSku(tx as never, sku);
}

async function restoreOutletStock(
  tx: GarageTx,
  input: {
    sku: string;
    qty: number;
    outletId: string;
    type: "void_reverse" | "refund_reverse";
    note: string;
    movementLabel: string;
    actor: string;
    now: Date;
    /** Order yang dulu memotong stok (untuk retur ke batch asal di WMS). */
    saleOrderNo?: string | null;
  },
) {
  const [inventory] = await tx
    .select({ min: inventoryItems.min, unit: inventoryItems.unit })
    .from(inventoryItems)
    .where(eq(inventoryItems.sku, input.sku))
    .limit(1);
  // Void/refund: bahan yang dikelola WMS dikembalikan ke gudang WMS juga (satuan katalog → satuan gudang).
  await returnSaleStockInWms(tx, input.sku, input.qty, input.movementLabel, inventory?.unit, input.saleOrderNo);
  const outletStock = await ensureLocationStock(tx, {
    sku: input.sku,
    locationType: "outlet",
    locationKey: outletLocationKey(input.outletId),
    outletId: input.outletId,
    min: inventory?.min ?? 0,
    movement: "Outlet stock initialized",
  });
  const nextOnHand = Number((outletStock.onHand + input.qty).toFixed(4));
  await tx
    .update(inventoryLocationStocks)
    .set({
      onHand: nextOnHand,
      status: inventoryStatusFor(nextOnHand, outletStock.min),
      movement: input.movementLabel,
      updatedAt: input.now,
    })
    .where(eq(inventoryLocationStocks.id, outletStock.id));
  await tx.insert(stockMovements).values({
    itemSku: input.sku,
    type: input.type,
    note: input.note,
    qty: input.qty,
    actor: input.actor,
  });
}

/**
 * Kembalikan stok inventaris global (inventory_items.onHand) — pasangan dari
 * applyRecipeStockDeduction (movement "stock_out", aktif bila inventoryAutoDeduct).
 */
async function restoreGlobalStock(
  tx: GarageTx,
  input: { sku: string; qty: number; type: "void_reverse" | "refund_reverse"; note: string; actor: string },
) {
  // Bahan WMS: onHand katalog adalah cermin WMS (dikembalikan lewat restoreOutletStock).
  if (!(await isWmsManaged(tx, input.sku))) {
    await tx
      .update(inventoryItems)
      .set({ onHand: sql`${inventoryItems.onHand} + ${input.qty}`, updatedAt: new Date() })
      .where(eq(inventoryItems.sku, input.sku));
  }
  await tx.insert(stockMovements).values({
    itemSku: input.sku,
    type: input.type,
    note: input.note,
    qty: input.qty,
    actor: input.actor,
  });
}

/**
 * Bonus referral transaksi pertama (member baru + pengajaknya). Baris bonus
 * menunjuk order pemicunya, sehingga void order ikut menarik bonus kedua pihak
 * (reverseLoyaltyForOrder) dan transaksi sah berikutnya boleh memicu lagi.
 * Bonus lama tanpa order (sebelum migrasi 0111) tetap dianggap sudah diberikan.
 */
async function grantFirstTransactionReferral(
  tx: GarageTx,
  input: {
    customer: { id: string; name: string; referredByCode: string | null };
    orderId: string;
    level: MemberLevel;
    now: Date;
  },
) {
  const { customer, orderId, level, now } = input;
  if (!customer.referredByCode) return;
  const [granted] = await tx
    .select({ id: memberTransactions.id })
    .from(memberTransactions)
    .leftJoin(orders, eq(memberTransactions.orderId, orders.id))
    .where(
      and(
        eq(memberTransactions.customerId, customer.id),
        eq(memberTransactions.source, "REFERRAL"),
        or(isNull(memberTransactions.orderId), ne(orders.status, "voided")),
      ),
    )
    .limit(1);
  if (granted) return;

  const [referrer] = await tx
    .select()
    .from(customers)
    .where(eq(customers.referralCode, customer.referredByCode))
    .limit(1);
  const expiresAt = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

  await tx.insert(memberTransactions).values({
    customerId: customer.id,
    source: "REFERRAL",
    orderId,
    amount: 0,
    pointsEarned: REFERRAL_BONUS_POINTS,
    levelBefore: level,
    levelAfter: level,
    upgradeNotification: `Bonus referral ${REFERRAL_BONUS_POINTS} poin aktif.`,
    expiresAt,
  });
  await tx
    .update(customers)
    .set({
      points: sql`${customers.points} + ${REFERRAL_BONUS_POINTS}`,
      flag: `Referral bonus +${REFERRAL_BONUS_POINTS}`,
      updatedAt: now,
    })
    .where(eq(customers.id, customer.id));

  if (referrer && referrer.id !== customer.id) {
    await tx.insert(memberTransactions).values({
      customerId: referrer.id,
      source: "REFERRAL",
      orderId,
      amount: 0,
      pointsEarned: REFERRAL_BONUS_POINTS,
      levelBefore: normalizeMemberLevel(referrer.tier),
      levelAfter: normalizeMemberLevel(referrer.tier),
      upgradeNotification: `${customer.name} transaksi pertama. Bonus referral ${REFERRAL_BONUS_POINTS} poin.`,
      expiresAt,
    });
    await tx
      .update(customers)
      .set({
        points: sql`${customers.points} + ${REFERRAL_BONUS_POINTS}`,
        flag: `Referral ${customer.name} +${REFERRAL_BONUS_POINTS}`,
        updatedAt: now,
      })
      .where(eq(customers.id, referrer.id));
  }
}

/**
 * Tarik loyalitas milik order: poin member yang didapat dari order ini (void =
 * penuh, refund = proporsional terhadap nilai yang dikembalikan) dan — khusus
 * void — pemakaian voucher (kuota voucher kembali). Dulu void/refund tidak
 * menyentuh poin & voucher → poin bisa "dicetak" lewat bayar-lalu-void.
 * Penarikan sebelumnya ikut dihitung sehingga refund lalu void tidak dobel.
 */
async function reverseLoyaltyForOrder(
  tx: GarageTx,
  orderId: string,
  input: { ratio: number; source: "VOID" | "REFUND" },
) {
  const rows = await tx.select().from(memberTransactions).where(eq(memberTransactions.orderId, orderId));
  const customerIds = [...new Set(rows.map((row) => row.customerId))];
  for (const customerId of customerIds) {
    const own = rows.filter((row) => row.customerId === customerId);
    const earned = own.filter((row) => row.pointsEarned > 0).reduce((sum, row) => sum + row.pointsEarned, 0);
    // Bonus referral (member baru & pengajak) hanya ditarik bila order batal
    // penuh; refund sebagian menarik poin belanja secara proporsional saja.
    const earnedFromSpend = own
      .filter((row) => row.pointsEarned > 0 && row.source !== "REFERRAL")
      .reduce((sum, row) => sum + row.pointsEarned, 0);
    const alreadyReversed = -own.filter((row) => row.pointsEarned < 0).reduce((sum, row) => sum + row.pointsEarned, 0);
    const remaining = Math.max(0, earned - alreadyReversed);
    const target =
      input.ratio >= 1 ? remaining : Math.min(remaining, Math.round(earnedFromSpend * input.ratio));
    if (target <= 0) continue;

    const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId)).limit(1);
    if (!customer) continue;
    const newPoints = Math.max(0, customer.points - target);
    const deducted = customer.points - newPoints;
    const level = normalizeMemberLevel(customer.cardTier ?? customer.tier);
    await tx
      .update(customers)
      .set({
        points: newPoints,
        visits: input.source === "VOID" ? Math.max(0, customer.visits - 1) : customer.visits,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customerId));
    await tx.insert(memberTransactions).values({
      customerId,
      source: input.source,
      orderId,
      amount: 0,
      // Catat target penuh walau saldo tak cukup, supaya penarikan berikutnya tidak menarik lagi.
      pointsEarned: -target,
      levelBefore: level,
      levelAfter: level,
      upgradeNotification: deducted < target ? `Poin tersisa kurang dari ${target} — ditarik ${deducted}.` : null,
    });
  }

  if (input.source === "VOID") {
    const redemptions = await tx
      .update(voucherRedemptions)
      .set({ status: "reversed" })
      .where(and(eq(voucherRedemptions.orderId, orderId), eq(voucherRedemptions.status, "redeemed")))
      .returning({ voucherId: voucherRedemptions.voucherId });
    for (const redemption of redemptions) {
      if (!redemption.voucherId) continue;
      await tx
        .update(vouchers)
        .set({ usedCount: sql`greatest(0, ${vouchers.usedCount} - 1)`, updatedAt: new Date() })
        .where(eq(vouchers.id, redemption.voucherId));
    }
  }
}

// Pola catatan movement per order. Spasi/penutup setelah orderNo mencegah
// ORD-1 ikut mencocokkan ORD-10.
const outletDeductNote = (orderNo: string) => `${orderNo} %`;
const globalDeductNote = (orderNo: string) => `%(order ${orderNo})`;
const outletRefundNote = (orderNo: string) => `Refund ${orderNo} %`;
const globalRefundNote = (orderNo: string) => `Refund global ${orderNo} %`;

/** Total qty bahan per SKU dari movement bertipe tertentu yang catatannya cocok pola ILIKE. */
async function sumMovementsBySku(tx: GarageTx, type: string, notePattern: string) {
  const rows = await tx
    .select({ itemSku: stockMovements.itemSku, qty: stockMovements.qty })
    .from(stockMovements)
    .where(and(eq(stockMovements.type, type), ilike(stockMovements.note, notePattern)));
  const bySku = new Map<string, number>();
  for (const row of rows) {
    if (!row.itemSku || row.qty == null) continue;
    bySku.set(row.itemSku, (bySku.get(row.itemSku) ?? 0) + Math.abs(row.qty));
  }
  return bySku;
}

/**
 * Potong stok semua order memakai waste resep (kasir, QR, waiter). Pengembalian
 * stok harus mengikuti rumus yang sama.
 */
function orderUsesRecipeWaste(order: { orderSource: string }) {
  // Sejak Sep 2026 semua sumber order (kasir, QR, waiter) memotong dengan susut
  // resep. Order QR lama (sebelum perubahan) dipotong tanpa susut — tidak ada lagi
  // di DB setelah reset grand opening.
  void order;
  return true;
}

/** Kebutuhan bahan per SKU untuk sekumpulan item order (dari resep aktif saat ini). */
async function recipeQtyBySku(
  tx: GarageTx,
  items: Array<{ menuItemId: string | null; variantId: string; qty: number }>,
  withWaste: boolean,
) {
  const bySku = new Map<string, number>();
  for (const item of items) {
    if (!item.menuItemId || item.qty <= 0) continue;
    const recipes = await tx
      .select({ sku: menuRecipes.inventorySku, qty: menuRecipes.qty, wastePct: menuRecipes.wastePct })
      .from(menuRecipes)
      .where(
        and(
          eq(menuRecipes.menuItemId, item.menuItemId),
          eq(menuRecipes.status, "active"),
          or(eq(menuRecipes.variantId, item.variantId), eq(menuRecipes.variantId, "all")),
        ),
      );
    for (const recipe of recipes) {
      if (!recipe.sku) continue;
      const waste = withWaste ? 1 + (recipe.wastePct ?? 0) / 100 : 1;
      const qty = Number((recipe.qty * item.qty * waste).toFixed(3));
      if (qty > 0) bySku.set(recipe.sku, Number(((bySku.get(recipe.sku) ?? 0) + qty).toFixed(4)));
    }
  }
  return bySku;
}

const splitBillAuditAction = (orderNo: string) => `Pisah bill ${orderNo}`;

/**
 * Bill hasil pisah yang dibuat SETELAH order induk diterima dapur tidak punya
 * tiket/potong stok sendiri — keduanya tercatat di order induk. Mengembalikan
 * orderNo pemilik catatan stok (induk), atau null bila order punya catatan sendiri.
 */
async function inheritedLedgerOf(
  tx: GarageDb | GarageTx,
  order: { orderNo: string; parentOrderId: string | null },
) {
  if (!order.parentOrderId) return null;
  const [marker] = await tx
    .select({ metadata: auditLogs.metadata })
    .from(auditLogs)
    .where(eq(auditLogs.action, splitBillAuditAction(order.orderNo)))
    .limit(1);
  const metadata = (marker?.metadata ?? {}) as Record<string, unknown>;
  return metadata.inheritsKitchen === true && typeof metadata.ledgerOrderNo === "string"
    ? metadata.ledgerOrderNo
    : null;
}

/** Ada bill pisahan yang masih hidup & menumpang tiket/stok order ini? */
async function hasLiveInheritedChildren(tx: GarageTx, orderId: string) {
  const children = await tx
    .select({ orderNo: orders.orderNo, parentOrderId: orders.parentOrderId })
    .from(orders)
    .where(and(eq(orders.parentOrderId, orderId), ne(orders.status, "voided")));
  for (const child of children) {
    if (await inheritedLedgerOf(tx, child)) return true;
  }
  return false;
}

/** Kebutuhan bahan bill-bill pisahan yang masih hidup & menumpang catatan stok order ini. */
async function liveInheritedChildrenQty(tx: GarageTx, order: { id: string; orderSource: string }) {
  const children = await tx
    .select({ id: orders.id, orderNo: orders.orderNo, parentOrderId: orders.parentOrderId })
    .from(orders)
    .where(and(eq(orders.parentOrderId, order.id), ne(orders.status, "voided")));
  const items: Array<{ menuItemId: string | null; variantId: string; qty: number }> = [];
  for (const child of children) {
    if (!(await inheritedLedgerOf(tx, child))) continue;
    items.push(
      ...(await tx
        .select({ menuItemId: orderItems.menuItemId, variantId: orderItems.variantId, qty: orderItems.qty })
        .from(orderItems)
        .where(eq(orderItems.orderId, child.id))),
    );
  }
  return recipeQtyBySku(tx, items, orderUsesRecipeWaste(order));
}

const SPLITTABLE_BILL_STATUSES = ["pending_cashier", "accepted", "ready", "awaiting_payment"];
const WAITER_CASH_STATES = ["held_by_waiter", "handed_to_cashier", "cash_discrepancy"];

/**
 * Pisah bill meja per produk: item milik seorang tamu dipindah ke bill baru
 * (order anak) di meja yang sama. Service, pajak & diskon ikut dibagi
 * proporsional. Tiap bill lalu dibayar sendiri lewat Final Bayar (metode bebas).
 */
export async function splitCustomerOrder(
  orderId: string,
  input: { items: Array<{ orderItemId: string; qty: number }>; guestName?: string | null },
  garage: GarageSession,
) {
  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  // Dibaca SEBELUM transaksi: PGlite satu koneksi — query di luar tx saat tx
  // terbuka akan saling menunggu (deadlock).
  const { roundingMode } = await getAppSettings(garage.profile.outlet.id);

  return db.transaction(async (tx) => {
    const order = await findOutletOrder(tx, orderId, garage, { forUpdate: true });
    if (!order) throw new Error("Order tidak ditemukan.");
    if (!customerOrderSources.includes(order.orderSource)) {
      throw new Error("Pisah bill hanya untuk bill meja (order QR/waiter). Untuk keranjang kasir, pakai Split per produk saat Bayar.");
    }
    if (!SPLITTABLE_BILL_STATUSES.includes(order.status)) {
      throw new Error("Bill ini sudah tidak bisa dipisah (sudah lunas, ditolak, atau dibatalkan).");
    }
    if (order.eventId && !order.acceptedAt) {
      throw new Error("Terima order event terlebih dahulu sebelum pisah bill agar kuota paket tetap konsisten.");
    }

    const paymentRows = await tx.select().from(payments).where(eq(payments.orderId, order.id));
    if (paymentRows.some((payment) => payment.status === "captured")) {
      throw new Error("Bill ini sudah punya pembayaran lunas — tidak bisa dipisah.");
    }
    if (await orderHasPointRedemption(tx, order.id)) {
      throw new Error("Bill ini memakai poin member — tidak bisa dipisah. Tolak/batalkan lalu buat ulang bila perlu.");
    }
    const pendingPayment = paymentRows.find((payment) => payment.status !== "captured") ?? null;
    const cashState =
      typeof pendingPayment?.metadata?.cashFlowStatus === "string"
        ? pendingPayment.metadata.cashFlowStatus
        : null;
    if (cashState && WAITER_CASH_STATES.includes(cashState)) {
      throw new Error("Uang tunai meja ini sudah dipegang waiter — selesaikan setoran dulu sebelum pisah bill.");
    }

    const currentItems = (await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id))).filter(
      (item) => item.qty > 0,
    );
    const lines = resolveRefundItems(currentItems, input.items, "pisah");
    assertPartialRefund(currentItems, lines, "Semua item dipilih — sisakan minimal satu item di bill asal.");
    const splitSubtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
    const split = computeRefundSplit(order, splitSubtotal, packageRefundContext(currentItems, lines, "pisah"));
    // Bill pisahan ikut aturan pembulatan outlet supaya nominal tunai wajar
    // (mis. Rp 10.600, bukan Rp 10.567). Bill asal menerima sisanya → jumlah tetap pas.
    const childTotal = Math.min(
      order.total,
      Math.max(0, applyRoundingMode(split.refundAmount, roundingMode)),
    );
    split.next.total = order.total - childTotal;
    const childMoney = {
      subtotal: order.subtotal - split.next.subtotal,
      service: order.service - split.next.service,
      tax: order.tax - split.next.tax,
      discount: order.discount - split.next.discount,
      total: childTotal,
    };

    // Semua pecahan menginduk ke order meja paling awal supaya catatan stok satu pintu.
    const rootId = order.parentOrderId ?? order.id;
    const [root] = order.parentOrderId
      ? await tx.select({ orderNo: orders.orderNo }).from(orders).where(eq(orders.id, rootId)).limit(1)
      : [{ orderNo: order.orderNo }];
    const rootNo = root?.orderNo ?? order.orderNo;
    const siblingNos = new Set(
      (
        await tx
          .select({ orderNo: orders.orderNo })
          .from(orders)
          .where(eq(orders.parentOrderId, rootId))
      ).map((row) => row.orderNo),
    );
    let seq = siblingNos.size + 2;
    while (siblingNos.has(`${rootNo}-${seq}`)) seq += 1;
    const childNo = `${rootNo}-${seq}`;

    const [existingTicket] = await tx
      .select({ id: kitchenTickets.id })
      .from(kitchenTickets)
      .where(eq(kitchenTickets.orderId, order.id))
      .limit(1);
    const parentLedger = await inheritedLedgerOf(tx, order);
    const inheritsKitchen = Boolean(existingTicket) || Boolean(parentLedger);
    const ledgerOrderNo = parentLedger ?? order.orderNo;

    const guestName = input.guestName?.trim();
    const [child] = await tx
      .insert(orders)
      .values({
        orderNo: childNo,
        queueNo: order.queueNo,
        outletId: order.outletId,
        customerId: null,
        tableLabel: order.tableLabel,
        channel: order.channel,
        status: order.status,
        ...childMoney,
        orderSource: order.orderSource,
        customerMode: "guest",
        customerName: guestName || `Tamu (pisah dari ${order.orderNo})`,
        customerPhone: null,
        whatsappInvoiceStatus: "not_sent",
        acceptedBy: order.acceptedBy,
        acceptedAt: order.acceptedAt,
        parentOrderId: rootId,
        eventId: order.eventId,
        createdBy: garage.user.id,
        // Tetap di jendela sesi meja yang sama dengan bill asal.
        createdAt: order.createdAt,
        updatedAt: now,
      })
      .returning();

    for (const line of lines) {
      const item = currentItems.find((row) => row.id === line.orderItemId)!;
      if (line.qty >= item.qty) {
        await tx.update(orderItems).set({ orderId: child.id }).where(eq(orderItems.id, item.id));
        await movePartnerLineOnSplit(tx, { orderItemId: item.id, child: { id: child.id, orderNo: child.orderNo } });
        continue;
      }
      const keepQty = item.qty - line.qty;
      await tx
        .update(orderItems)
        .set({ qty: keepQty, lineTotal: item.unitPrice * keepQty })
        .where(eq(orderItems.id, item.id));
      const [movedItem] = await tx
        .insert(orderItems)
        .values({
          orderId: child.id,
          menuItemId: item.menuItemId,
          variantId: item.variantId,
          itemName: item.itemName,
          variantLabel: item.variantLabel,
          unitPrice: item.unitPrice,
          qty: line.qty,
          lineTotal: item.unitPrice * line.qty,
          eventSnapshot: item.eventSnapshot,
          note: item.note,
        })
        .returning({ id: orderItems.id });
      // Smart Partner Hub: snapshot mitra ikut terbagi supaya void/refund bill pisahan dihitung benar.
      await movePartnerLineOnSplit(tx, { orderItemId: item.id, child: { id: child.id, orderNo: child.orderNo }, movedQty: line.qty, newOrderItemId: movedItem.id });
    }

    await tx
      .update(orders)
      .set({ ...split.next, updatedAt: now })
      .where(eq(orders.id, order.id));

    if (pendingPayment) {
      await tx
        .update(payments)
        .set({ amount: split.next.total })
        .where(eq(payments.id, pendingPayment.id));
    }
    await tx.insert(payments).values({
      orderId: child.id,
      method: pendingPayment?.method ?? "Cash",
      amount: childMoney.total,
      status: "pending",
      metadata: {
        source: "customer_qr",
        invoiceNo: invoiceNoForOrder(childNo),
        invoiceStatus: "pending",
        cashFlowStatus: cashState === "waiting_customer_cash" ? cashState : null,
        splitFromOrderNo: order.orderNo,
        // Menu digital V3: bill pecahan tetap "bayar dulu baru diproduksi" (review #287).
        ...(paymentRows.some((payment) => isDigitalMenuOrderPayment(payment.metadata)) ? { digitalMenu: true } : {}),
      },
    });

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: splitBillAuditAction(childNo),
      object: order.tableLabel,
      device: garage.profile.deviceLabel,
      status: "recorded",
      metadata: {
        sourceOrderId: order.id,
        sourceOrderNo: order.orderNo,
        ledgerOrderNo,
        inheritsKitchen,
        items: lines,
        total: childMoney.total,
        sourceTotalAfter: split.next.total,
      },
    });

    return {
      source: { id: order.id, orderNo: order.orderNo, total: split.next.total },
      child: { id: child.id, orderNo: child.orderNo, total: child.total, customerName: child.customerName },
    };
  });
}

/**
 * Batalkan (void) seluruh order:
 * - status order → "voided"
 * - stok bahan dikembalikan (dikurangi bagian yang sudah dikembalikan lewat refund)
 * - pembayaran captured → "voided"; uang tunai mengurangi kas seharusnya shift aktif
 * - fee staf dari order ini ditarik kembali
 * - audit log
 */
async function voidOrderImpl(
  idOrOrderNo: string,
  reason: string,
  garage: GarageSession,
  // auditAction: label Audit Log (mis. "Hapus invoice" untuk invoice belum lunas).
  // requireUnpaidStatuses: dicek ulang SETELAH baris order dikunci (hapus invoice
  // belum lunas) — Final Bayar yang masuk di sela cek tidak boleh ikut terhapus (S6).
  options: { auditAction?: string; requireUnpaidStatuses?: ReadonlySet<string> } = {},
) {
  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  await assertOrderDayOpen(idOrOrderNo, garage);

  const result = await db.transaction(async (tx) => {
    const order = await findOutletOrder(tx, idOrOrderNo, garage, { forUpdate: true });
    if (!order) {
      throw new Error("Order tidak ditemukan.");
    }
    if (order.status === "voided") {
      throw new Error("Order ini sudah dibatalkan sebelumnya.");
    }
    if (options.requireUnpaidStatuses && !options.requireUnpaidStatuses.has(order.status)) {
      throw new Error(
        order.status === "paid"
          ? "Invoice sudah LUNAS tidak bisa dihapus. Gunakan Batal / Refund dengan alasan (tercatat di audit)."
          : "Invoice ini sudah dibatalkan/ditolak sebelumnya.",
      );
    }
    if (options.requireUnpaidStatuses) {
      const captured = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(and(eq(payments.orderId, order.id), eq(payments.status, "captured")))
        .limit(1);
      if (captured.length) {
        throw new Error("Invoice sudah ada pembayaran lunas — gunakan Batal / Refund, bukan hapus invoice.");
      }
    }
    if (order.eventId && !order.acceptedAt) await releaseEventQuotaForOrder(tx, order.id);
    const outletId = order.outletId ?? garage.profile.outlet.id;
    let stockReversed = 0;

    // Bill pisahan yang menumpang catatan stok induk: kembalikan sesuai item
    // miliknya, dicatat di buku induk supaya void induk tidak menghitung dobel.
    const ledgerOrderNo = await inheritedLedgerOf(tx, order);
    // Split bill: tiket produksi menumpang order induk. Void satu bill hanya
    // membatalkan porsi milik bill itu — bill lain di meja tetap dibuat.
    const production = await (async () => {
      if (ledgerOrderNo) {
        const [ledger] = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.orderNo, ledgerOrderNo))
          .limit(1);
        if (!ledger) return { ticketNos: [] as string[], tracked: false, unmade: [], made: [] };
        const ownItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
        return cancelProductionQuantities(tx, {
          ledgerOrderId: ledger.id,
          lines: ownItems,
          reason: `Sebagian batal: bill ${order.orderNo} dibatalkan (${reason})`,
          now,
        });
      }
      if (await hasLiveInheritedChildren(tx, order.id)) {
        const ownItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
        return cancelProductionQuantities(tx, {
          ledgerOrderId: order.id,
          lines: ownItems,
          reason: `Sebagian batal: bill ${order.orderNo} dibatalkan (${reason})`,
          now,
        });
      }
      return cancelProductionForOrder(tx, order.id, `Order dibatalkan: ${reason}`, now);
    })();
    // Waste (owner, Okt 2026): bahan untuk porsi yang SUDAH dibuat/diantar tidak
    // kembali ke stok — hanya porsi yang belum mulai dibuat.
    const wasteBySku = production.tracked
      ? await recipeQtyBySku(tx, production.made, orderUsesRecipeWaste(order))
      : new Map<string, number>();
    if (ledgerOrderNo) {
      const parentDeducted =
        (await sumMovementsBySku(tx, "recipe_deduct", outletDeductNote(ledgerOrderNo))).size > 0;
      const ownItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
      const needs = parentDeducted
        ? await recipeQtyBySku(tx, ownItems, orderUsesRecipeWaste(order))
        : new Map<string, number>();
      for (const [sku, needQty] of needs) {
        const qty = Number((needQty - (wasteBySku.get(sku) ?? 0)).toFixed(4));
        if (qty <= 0) continue;
        await restoreOutletStock(tx, {
          sku,
          qty,
          outletId,
          type: "refund_reverse",
          note: `Refund ${ledgerOrderNo} (batal ${order.orderNo}): ${reason}`,
          movementLabel: `Batal ${order.orderNo}: stok dikembalikan`,
          actor,
          now,
          saleOrderNo: ledgerOrderNo,
        });
        stockReversed += 1;
      }
    }

    const deducted = ledgerOrderNo
      ? new Map<string, number>()
      : await sumMovementsBySku(tx, "recipe_deduct", outletDeductNote(order.orderNo));
    const alreadyRefunded = await sumMovementsBySku(tx, "refund_reverse", outletRefundNote(order.orderNo));
    // Bahan milik bill pisahan yang masih hidup tetap terpakai — jangan dikembalikan.
    const keptByChildren = deducted.size ? await liveInheritedChildrenQty(tx, order) : new Map<string, number>();
    for (const [sku, qty] of deducted) {
      const restoreQty = Number(
        (qty - (alreadyRefunded.get(sku) ?? 0) - (keptByChildren.get(sku) ?? 0) - (wasteBySku.get(sku) ?? 0)).toFixed(4),
      );
      if (restoreQty <= 0) continue;
      await restoreOutletStock(tx, {
        sku,
        qty: restoreQty,
        outletId,
        type: "void_reverse",
        note: `Void ${order.orderNo}: ${reason}`,
        movementLabel: `Batal ${order.orderNo}: stok dikembalikan`,
        actor,
        now,
        saleOrderNo: order.orderNo,
      });
      stockReversed += 1;
    }

    const globalDeducted = await sumMovementsBySku(tx, "stock_out", globalDeductNote(order.orderNo));
    const globalRefunded = await sumMovementsBySku(tx, "refund_reverse", globalRefundNote(order.orderNo));
    for (const [sku, qty] of globalDeducted) {
      const restoreQty = Number((qty - (globalRefunded.get(sku) ?? 0)).toFixed(4));
      if (restoreQty <= 0) continue;
      await restoreGlobalStock(tx, {
        sku,
        qty: restoreQty,
        type: "void_reverse",
        note: `Void global ${order.orderNo}: ${reason}`,
        actor,
      });
    }

    const { cashOut, cashSessionIds } = await reducePaymentsForRefund(tx, order.id, order.total, "void");
    const cashSession =
      cashOut > 0
        ? await applyCashExpenseToOpenSession(tx, cashOut, garage, {
            required: true,
            preferSessionIds: cashSessionIds,
            ledger: { sourceType: "void", sourceId: order.id, sourceRef: order.orderNo },
          })
        : null;

    // Poin member dari order ini ditarik & kuota voucher yang dipakai dikembalikan.
    await reverseLoyaltyForOrder(tx, order.id, { ratio: 1, source: "VOID" });
    await returnPointsForOrder(tx, order.id, { ratio: 1 });

    // Production Hub: tiket yang belum diantar ikut batal supaya Bar/Dapur
    // berhenti membuat & waiter tidak mengantar pesanan yang dibatalkan.

    await tx
      .update(orders)
      .set({ status: "voided", updatedAt: now })
      .where(eq(orders.id, order.id));

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: `${options.auditAction ?? "Order dibatalkan"} ${order.orderNo}`,
      object: order.tableLabel,
      device: garage.profile.deviceLabel,
      status: "voided",
      metadata: {
        orderId: order.id,
        orderNo: order.orderNo,
        amount: order.total,
        reason,
        stockReversed,
        cashOut,
        cashSessionId: cashSession?.id ?? null,
        cancelledTickets: production.ticketNos,
        batchesAdjusted: "batchesTouched" in production ? production.batchesTouched : 0,
        wasteItems: production.made,
      },
    });

    return {
      orderId: order.id,
      orderNo: order.orderNo,
      stockReversed,
      previousTotal: order.total,
      cashOut,
      cancelledTickets: production.ticketNos,
    };
  });

  const reversePayload = { orderId: result.orderId, reason: `Order dibatalkan: ${reason}` };
  try {
    await reverseEarningsForOrder(reversePayload);
  } catch (error) {
    await enqueueFailedEarning("reverse_order", reversePayload, error);
  }

  // Payroll V2 — fee produk order yang dibatalkan ikut ditarik. Non-blocking.
  try {
    const { reverseFeePoolForOrder } = await import("@/lib/garage-fee-pool");
    await reverseFeePoolForOrder(result.orderId);
  } catch (error) {
    await enqueueFailedEarning("fee_pool_reverse", { orderId: result.orderId }, error);
  }

  return result;
}

/**
 * Jalankan refund sebagian item yang sudah disetujui (dipanggil dari decideApproval).
 * Qty item dikurangi, total order dihitung ulang, stok bahan item itu dikembalikan,
 * pembayaran dikurangi, dan uang tunai mengurangi kas seharusnya shift aktif.
 */
async function executeOrderRefund(payload: ApprovalPayload, reason: string, garage: GarageSession) {
  if (!payload.orderId || !payload.items?.length) {
    throw new Error("Data refund tidak lengkap.");
  }
  const orderId = payload.orderId;
  const refundItems = payload.items;
  const db = getDb();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  await assertOrderDayOpen(orderId, garage);

  const refunded = await db.transaction(async (tx) => {
    const order = await findOutletOrder(tx, orderId, garage, { forUpdate: true });
    if (!order) throw new Error("Order tidak ditemukan.");
    if (order.status !== "paid") {
      throw new Error("Order sudah tidak berstatus lunas — refund dibatalkan.");
    }
    const currentItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    // Validasi ulang terhadap qty terkini (bisa berubah sejak pengajuan).
    const lines = resolveRefundItems(
      currentItems,
      refundItems.map((item) => ({ orderItemId: item.orderItemId, qty: item.qty })),
    );
    assertPartialRefund(currentItems.filter((item) => item.qty > 0), lines);
    // Smart Partner Hub: refund item mitra = penyesuaian (baris sumber tidak diubah, idempoten per event).
    for (const line of lines) {
      await recordPartnerRefundAdjustment(tx, {
        orderItemId: line.orderItemId,
        qty: line.qty,
        sourceRef: `refund:${order.id}:${line.orderItemId}:${now.getTime()}`,
        reason: `Refund ${order.orderNo}: ${reason}`,
        actorId: garage.user.id,
      });
    }
    const refundSubtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
    const split = computeRefundSplit(order, refundSubtotal, packageRefundContext(currentItems, lines));

    // Bill pisahan memakai catatan stok induknya (lihat inheritedLedgerOf).
    const ledgerNo = (await inheritedLedgerOf(tx, order)) ?? order.orderNo;
    const withWaste = orderUsesRecipeWaste(order);
    const hadOutletDeduct =
      (await sumMovementsBySku(tx, "recipe_deduct", outletDeductNote(ledgerNo))).size > 0;
    const hadGlobalDeduct =
      (await sumMovementsBySku(tx, "stock_out", globalDeductNote(ledgerNo))).size > 0;
    const outletId = order.outletId ?? garage.profile.outlet.id;

    // Bar/Dapur berhenti membuat item yang direfund. Dihitung sebelum stok:
    // porsi yang sudah dibuat/diantar = waste (bahan tidak kembali ke stok).
    const [ledgerOrder] =
      ledgerNo === order.orderNo
        ? [{ id: order.id }]
        : await tx.select({ id: orders.id }).from(orders).where(eq(orders.orderNo, ledgerNo)).limit(1);
    const productionCancel = ledgerOrder
      ? await cancelProductionQuantities(tx, {
          ledgerOrderId: ledgerOrder.id,
          lines: lines.map((line) => {
            const item = currentItems.find((row) => row.id === line.orderItemId)!;
            return { menuItemId: item.menuItemId, variantId: item.variantId, qty: line.qty };
          }),
          reason: `Sebagian batal: refund ${order.orderNo} (${reason})`,
          now,
        })
      : { ticketNos: [] as string[], cancelledQty: 0, tracked: false, unmade: [], made: [] };
    const unmadeLeft = new Map<string, number>();
    for (const u of productionCancel.unmade) {
      const k = `${u.menuItemId ?? ""}|${u.variantId}`;
      unmadeLeft.set(k, (unmadeLeft.get(k) ?? 0) + u.qty);
    }
    for (const line of lines) {
      const item = currentItems.find((row) => row.id === line.orderItemId)!;
      const nextQty = item.qty - line.qty;
      if (nextQty <= 0) {
        await tx.delete(orderItems).where(eq(orderItems.id, item.id));
      } else {
        await tx
          .update(orderItems)
          .set({ qty: nextQty, lineTotal: item.unitPrice * nextQty })
          .where(eq(orderItems.id, item.id));
      }

      if ((!hadOutletDeduct && !hadGlobalDeduct) || !item.menuItemId) continue;
      // Hanya porsi yang belum dibuat yang mengembalikan bahan (data lama tanpa
      // porsi produksi: semua dikembalikan seperti sebelumnya).
      const lineKey = `${item.menuItemId ?? ""}|${item.variantId}`;
      const restoreLineQty = productionCancel.tracked
        ? Math.min(line.qty, unmadeLeft.get(lineKey) ?? 0)
        : line.qty;
      if (productionCancel.tracked) unmadeLeft.set(lineKey, (unmadeLeft.get(lineKey) ?? 0) - restoreLineQty);
      if (restoreLineQty <= 0) continue;
      const recipes = await tx
        .select({ sku: menuRecipes.inventorySku, qty: menuRecipes.qty, wastePct: menuRecipes.wastePct })
        .from(menuRecipes)
        .where(
          and(
            eq(menuRecipes.menuItemId, item.menuItemId),
            eq(menuRecipes.status, "active"),
            or(eq(menuRecipes.variantId, item.variantId), eq(menuRecipes.variantId, "all")),
          ),
        );
      for (const recipe of recipes) {
        if (!recipe.sku) continue;
        const waste = withWaste ? 1 + (recipe.wastePct ?? 0) / 100 : 1;
        const restoreQty = Number((recipe.qty * restoreLineQty * waste).toFixed(3));
        if (restoreQty <= 0) continue;
        const source = ledgerNo === order.orderNo ? "" : ` (${order.orderNo})`;
        if (hadOutletDeduct) {
          await restoreOutletStock(tx, {
            sku: recipe.sku,
            qty: restoreQty,
            outletId,
            type: "refund_reverse",
            note: `Refund ${ledgerNo} ${line.qty}x ${item.itemName}${source}: ${reason}`,
            movementLabel: `Refund ${order.orderNo}: stok dikembalikan`,
            actor,
            now,
            saleOrderNo: ledgerNo,
          });
        }
        if (hadGlobalDeduct) {
          await restoreGlobalStock(tx, {
            sku: recipe.sku,
            qty: restoreQty,
            type: "refund_reverse",
            note: `Refund global ${ledgerNo} ${line.qty}x ${item.itemName}${source}: ${reason}`,
            actor,
          });
        }
      }
    }


    await tx
      .update(orders)
      .set({ ...split.next, updatedAt: now })
      .where(eq(orders.id, order.id));

    const { cashOut, cashSessionIds } = await reducePaymentsForRefund(tx, order.id, split.refundAmount, "refund");
    const cashSession =
      cashOut > 0
        ? await applyCashExpenseToOpenSession(tx, cashOut, garage, {
            required: true,
            preferSessionIds: cashSessionIds,
            ledger: { sourceType: "refund", sourceId: order.id, sourceRef: order.orderNo },
          })
        : null;

    // Poin member ditarik proporsional terhadap nilai yang dikembalikan.
    if (order.total > 0) {
      await reverseLoyaltyForOrder(tx, order.id, { ratio: split.refundAmount / order.total, source: "REFUND" });
      await returnPointsForOrder(tx, order.id, { ratio: split.refundAmount / order.total });
    }

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: `Refund item ${order.orderNo}`,
      object: order.tableLabel,
      device: garage.profile.deviceLabel,
      status: "refunded",
      metadata: {
        orderId: order.id,
        orderNo: order.orderNo,
        cancelledProductionTickets: productionCancel.ticketNos,
        wasteItems: productionCancel.made,
        refundAmount: split.refundAmount,
        previousTotal: order.total,
        nextTotal: split.next.total,
        items: lines,
        reason,
        cashOut,
        cashSessionId: cashSession?.id ?? null,
      },
    });

    return {
      orderId: order.id,
      orderNo: order.orderNo,
      refundAmount: split.refundAmount,
      cashOut,
      feeLines: lines.map((line) => ({ qty: line.qty, unitPrice: line.unitPrice })),
    };
  });

  publishProductionChange();

  // Payroll V2 — fee produk untuk item yang di-refund ikut ditarik. Non-blocking.
  try {
    const { reverseFeePoolForOrder } = await import("@/lib/garage-fee-pool");
    await reverseFeePoolForOrder(refunded.orderId, refunded.feeLines);
  } catch (error) {
    await enqueueFailedEarning("fee_pool_reverse", { orderId: refunded.orderId }, error);
  }
  const { feeLines: _feeLines, ...result } = refunded;
  void _feeLines;
  return result;
}

// =============================================================================
// Kas keluar / masuk laci oleh kasir (owner, Okt 2026). Uang fisik di laci
// berubah di luar penjualan: belanja kecil, kasbon, setoran (keluar); tambahan
// modal/kembalian, pengembalian kasbon/sisa belanja (masuk). Katalog kategori &
// klasifikasi keuangan ada di `src/lib/cash-drawer.ts`.
//
// - `recorded` = uang SUDAH bergerak: saldo laci (expectedCash sesi) berubah,
//   saldo sebelum/sesudah disimpan, efek Finance/kasbon dibuat.
// - `pending_approval` = pengajuan Kasir, uang BELUM bergerak, tanpa efek apa pun
//   sampai Manajer/Owner menyetujui (saat shift masih buka).
// - `rejected` / `voided` tetap tersimpan (tidak pernah dihapus) + audit log.
// Kasir di atas `cashMovementPinThreshold` (atau kategori wajib persetujuan)
// memakai PIN Manajer di tempat, atau mengirim pengajuan.
// =============================================================================

export class CashMovementError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "CashMovementError";
  }
}

export type CashMovementInput = {
  type: "out" | "in";
  /** Kunci katalog (`cash-drawer.ts`). Bila kosong, `category` dicocokkan. */
  categoryKey?: string;
  category?: string;
  description: string;
  amount: number;
  note?: string | null;
  counterparty?: string | null;
  vendorName?: string | null;
  receiptNo?: string | null;
  orderRef?: string | null;
  employeeUserId?: string | null;
  relatedRef?: string | null;
  /** Setoran: rekening tujuan (bank_jago | bank_bni). */
  depositAccount?: string | null;
  managerPin?: string;
  /** Kasir tanpa PIN di tempat: kirim sebagai pengajuan (uang belum bergerak). */
  submitForApproval?: boolean;
  /** Alias lama/laporan akuntabilitas: nomor bukti (= receiptNo) & invoice terkait (teks bebas). */
  referenceNo?: string | null;
  orderNo?: string | null;
  /** Diabaikan — katalog kategori yang menentukan belanja bahan. */
  countAsPurchase?: boolean;
};

export class CashMovementPinRequiredError extends Error {
  code = "MANAGER_PIN_REQUIRED";
  constructor(message: string) {
    super(message);
  }
}

type PreparedCashMovement = {
  def: CashDrawerCategory;
  type: "out" | "in";
  description: string;
  amount: number;
  note: string | null;
  counterparty: string | null;
  vendorName: string | null;
  receiptNo: string | null;
  order: { id: string; orderNo: string } | null;
  /** Invoice terkait (teks bebas) untuk kategori selain refund pelanggan. */
  orderNoText: string | null;
  employee: { userId: string; name: string } | null;
  related: { id: string; refNo: string | null; expenseId: string | null } | null;
  /** Setoran ke rekening: uang laci → "setoran dalam perjalanan" sampai dikonfirmasi. */
  depositAccount: DepositAccount | null;
};

const cleanText = (value: string | null | undefined, max: number) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : null;
};

/** Validasi & lookup (di LUAR transaksi — PGlite satu koneksi). */
async function prepareCashMovement(input: CashMovementInput, garage: GarageSession): Promise<PreparedCashMovement> {
  const def = resolveCashDrawerCategory(input.type, input.categoryKey ?? input.category ?? "");
  if (!def) throw new CashMovementError("CATEGORY_INVALID", "Kategori tidak sesuai dengan jenis transaksi.");
  if (def.retired) {
    throw new CashMovementError("CATEGORY_RETIRED", `${def.label} tidak dipakai lagi. ${def.hint}`);
  }
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new CashMovementError("AMOUNT_INVALID", "Nominal harus angka bulat lebih dari 0.");
  }
  if (input.amount > 100_000_000) {
    throw new CashMovementError("AMOUNT_INVALID", "Nominal terlalu besar (maks Rp100.000.000).");
  }
  const description = cleanText(input.description, 180);
  if (!description || description.length < 3) {
    throw new CashMovementError("DESCRIPTION_REQUIRED", "Deskripsi wajib diisi (min. 3 huruf).");
  }
  const kasbonMisfiled = misfiledKasbonMessage(def, description, input.note, input.counterparty);
  if (kasbonMisfiled) throw new CashMovementError("KASBON_CATEGORY_REQUIRED", kasbonMisfiled);
  const prepared: PreparedCashMovement = {
    def,
    type: def.direction,
    description,
    amount: input.amount,
    note: cleanText(input.note, 300),
    counterparty: cleanText(input.counterparty, 120),
    vendorName: cleanText(input.vendorName, 80),
    receiptNo: cleanText(input.receiptNo ?? input.referenceNo, 80),
    order: null,
    orderNoText: def.fields.includes("orderRef") ? null : cleanText(input.orderNo ?? input.orderRef, 60),
    employee: null,
    related: null,
    depositAccount: def.fields.includes("depositAccount")
      ? ((DEPOSIT_ACCOUNTS as readonly string[]).includes(input.depositAccount ?? "")
          ? (input.depositAccount as DepositAccount)
          : null)
      : null,
  };
  for (const field of def.required) {
    const missing =
      (field === "depositAccount" && !prepared.depositAccount) ||
      (field === "counterparty" && !prepared.counterparty) ||
      (field === "orderRef" && !(input.orderRef ?? input.orderNo)?.trim()) ||
      (field === "employee" && !input.employeeUserId?.trim()) ||
      (field === "relatedRef" && !input.relatedRef?.trim());
    if (missing) {
      const label = field === "counterparty" ? def.counterpartyLabel ?? CASH_DRAWER_FIELD_LABELS[field] : CASH_DRAWER_FIELD_LABELS[field];
      throw new CashMovementError("FIELD_REQUIRED", `${label} wajib diisi untuk ${def.label}.`);
    }
  }

  const orderRef = def.fields.includes("orderRef") ? (input.orderRef ?? input.orderNo)?.trim() : "";
  if (orderRef) {
    const order = await findOutletOrder(getDb(), orderRef.toUpperCase(), garage);
    if (!order) throw new CashMovementError("ORDER_NOT_FOUND", `Order ${orderRef} tidak ditemukan di outlet ini.`);
    if (["refunded", "void", "voided", "cancelled"].includes(order.status)) {
      throw new CashMovementError(
        "ORDER_ALREADY_REFUNDED",
        `Order ${order.orderNo} sudah ${order.status === "refunded" ? "direfund" : "dibatalkan"} lewat POS — kas tunainya sudah tercatat, jangan dicatat ulang.`,
        409,
      );
    }
    if (order.status !== "paid") {
      throw new CashMovementError("ORDER_NOT_PAID", `Order ${order.orderNo} belum lunas — tidak ada uang yang bisa dikembalikan.`);
    }
    if (input.amount > order.total) {
      throw new CashMovementError("AMOUNT_INVALID", `Pengembalian melebihi total order ${order.orderNo}.`);
    }
    prepared.order = { id: order.id, orderNo: order.orderNo };
  }

  const employeeId = def.fields.includes("employee") ? input.employeeUserId?.trim() : "";
  if (employeeId) {
    const [employee] = await getDb()
      .select({ userId: staffProfiles.userId, name: user.name })
      .from(staffProfiles)
      .innerJoin(user, eq(user.id, staffProfiles.userId))
      .where(and(eq(staffProfiles.userId, employeeId), eq(staffProfiles.outletId, garage.profile.outlet.id)))
      .limit(1);
    if (!employee) throw new CashMovementError("EMPLOYEE_NOT_FOUND", "Karyawan tidak ditemukan di outlet ini.");
    prepared.employee = employee;
  }

  const relatedRef = def.fields.includes("relatedRef") ? input.relatedRef?.trim().toUpperCase() : "";
  if (relatedRef) {
    const [related] = await getDb()
      .select({
        id: cashMovements.id,
        refNo: cashMovements.refNo,
        type: cashMovements.type,
        status: cashMovements.status,
        expenseId: cashMovements.expenseId,
        amount: cashMovements.amount,
      })
      .from(cashMovements)
      .where(and(eq(cashMovements.outletId, garage.profile.outlet.id), eq(cashMovements.refNo, relatedRef)))
      .limit(1);
    if (!related) throw new CashMovementError("RELATED_NOT_FOUND", `Ref ${relatedRef} tidak ditemukan.`);
    if (related.type !== "cash_out" || related.status !== "recorded") {
      throw new CashMovementError("RELATED_INVALID", `Ref ${relatedRef} bukan kas keluar yang tercatat.`);
    }
    if (input.amount > related.amount) {
      throw new CashMovementError("AMOUNT_INVALID", `Pengembalian melebihi kas keluar ${relatedRef}.`);
    }
    if (related.expenseId) {
      const [expense] = await getDb()
        .select({ expenseDate: expenses.expenseDate })
        .from(expenses)
        .where(eq(expenses.id, related.expenseId))
        .limit(1);
      if (expense) await assertFinanceDayOpen(expense.expenseDate);
    }
    prepared.related = { id: related.id, refNo: related.refNo, expenseId: related.expenseId };
  }
  return prepared;
}

/** KAS-YYMMDD-0001 per outlet, diserialkan advisory lock transaksi. */
async function nextCashMovementRefNo(tx: GarageTx, outletId: string, now: Date) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cash-ref:${outletId}`}))`);
  const prefix = `KAS-${jakartaDateKey(now).slice(2).replaceAll("-", "")}-`;
  const [row] = await tx
    .select({ n: count() })
    .from(cashMovements)
    .where(and(eq(cashMovements.outletId, outletId), sql`${cashMovements.refNo} like ${`${prefix}%`}`));
  return `${prefix}${String(Number(row?.n ?? 0) + 1).padStart(4, "0")}`;
}

const deductibleCashAdvance = sql`(${staffCashAdvances.status} = 'active' AND (${staffCashAdvances.expenseId} IS NULL OR EXISTS (SELECT 1 FROM expenses e WHERE e.id = ${staffCashAdvances.expenseId} AND e.status IN ('recorded', 'approved', 'paid'))))`;

type CashMovementEffects = {
  advanceId?: string;
  advanceAllocations?: Array<{ advanceId: string; amount: number }>;
  expenseReduction?: { expenseId: string; amount: number };
};

/**
 * Gerakkan uang: saldo laci, pengeluaran Finance, kasbon. Dipanggil di dalam
 * transaksi setelah sesi dikunci; tidak memanggil getDb().
 */
async function applyCashMovementEffectsInTx(
  tx: GarageTx,
  params: {
    sessionId: string;
    sessionCode: string;
    outletId: string;
    refNo: string;
    prepared: PreparedCashMovement;
    actorUserId: string;
    approverName: string | null;
    now: Date;
  },
) {
  const { prepared, now } = params;
  const delta = cashDrawerDelta(prepared.type, prepared.amount);
  // Buku kas laci: satu baris per kas keluar/masuk yang benar-benar terjadi.
  const posted = await postDrawerCash(tx, {
    sessionId: params.sessionId,
    delta,
    sourceType: prepared.type === "out" ? "drawer_out" : "drawer_in",
    sourceId: params.refNo,
    sourceRef: `${params.refNo} · ${prepared.def.label}`,
    actorUserId: params.actorUserId,
    note: prepared.description,
    metadata: {
      categoryKey: prepared.def.key,
      cashGroup: prepared.def.group,
      approverName: params.approverName,
      ...(prepared.depositAccount ? { depositAccount: prepared.depositAccount } : {}),
    },
    counterAccount: prepared.depositAccount ? "deposit_transit" : undefined,
    idempotencyKey: `drawer:${params.sessionId}:${params.refNo}`,
    occurredAt: now,
  });
  if (!posted) throw new CashSessionRequiredForCashOutError();
  const balanceAfter = posted.balanceAfter;
  const balanceBefore = posted.balanceBefore;
  const ledgerEntryId = posted.entryId;
  const effects: CashMovementEffects = {};

  let expenseId: string | null = null;
  if (prepared.type === "out" && prepared.def.expenseCategory) {
    const purchaseArea = prepared.def.countAsPurchase ? purchaseAreaForCategory(prepared.def.expenseCategory) : null;
    const [expense] = await tx
      .insert(expenses)
      .values({
        outletId: params.outletId,
        category: prepared.def.expenseCategory,
        description: prepared.employee ? `Kasbon ${prepared.employee.name} — ${prepared.description}` : prepared.description,
        amount: prepared.amount,
        paymentMethod: "Cash",
        // Uang sudah keluar dari laci → tercatat, bukan menunggu approval.
        status: "recorded",
        expenseDate: now,
        notes: [
          `Kas keluar laci ${params.refNo} · shift ${params.sessionCode}`,
          prepared.vendorName ? `Toko: ${prepared.vendorName}` : null,
          prepared.receiptNo ? `Nota: ${prepared.receiptNo}` : null,
          params.approverName ? `disetujui ${params.approverName}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        sourceDoc: purchaseArea ? `EXP:${randomUUID()}#${purchaseArea}` : null,
        // Uangnya sudah keluar lewat baris buku kas laci di atas (bukan diposting ulang).
        cashSource: "drawer",
        createdBy: params.actorUserId,
      })
      .returning({ id: expenses.id });
    expenseId = expense.id;
  }

  if (prepared.def.key === "kasbon" && prepared.employee) {
    // Masuk buku kasbon Payroll → dipotong otomatis saat gajian (FIFO).
    const [advance] = await tx
      .insert(staffCashAdvances)
      .values({
        staffUserId: prepared.employee.userId,
        date: jakartaDateKey(now),
        amount: prepared.amount,
        method: "Cash",
        note: `Kas laci ${params.refNo}: ${prepared.description}`,
        expenseId,
        createdBy: params.actorUserId,
      })
      .returning({ id: staffCashAdvances.id });
    effects.advanceId = advance.id;
  }

  if (prepared.def.key === "bayar_kasbon" && prepared.employee) {
    const open = await tx
      .select({ id: staffCashAdvances.id, amount: staffCashAdvances.amount, settled: staffCashAdvances.settledAmount })
      .from(staffCashAdvances)
      .where(and(eq(staffCashAdvances.staffUserId, prepared.employee.userId), deductibleCashAdvance))
      .orderBy(asc(staffCashAdvances.date), asc(staffCashAdvances.createdAt))
      .for("update");
    const outstanding = open.reduce((sum, row) => sum + Math.max(0, row.amount - row.settled), 0);
    if (prepared.amount > outstanding) {
      throw new CashMovementError(
        "ADVANCE_EXCEEDED",
        outstanding > 0
          ? `Pengembalian melebihi sisa kasbon ${prepared.employee.name} (${idrFormatter.format(outstanding)}).`
          : `${prepared.employee.name} tidak punya kasbon yang belum lunas.`,
      );
    }
    let remaining = prepared.amount;
    const allocations: Array<{ advanceId: string; amount: number }> = [];
    for (const row of open) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, row.amount - row.settled);
      if (take <= 0) continue;
      await tx
        .update(staffCashAdvances)
        .set({ settledAmount: sql`${staffCashAdvances.settledAmount} + ${take}` })
        .where(eq(staffCashAdvances.id, row.id));
      allocations.push({ advanceId: row.id, amount: take });
      remaining -= take;
    }
    effects.advanceAllocations = allocations;
  }

  if (prepared.def.key === "sisa_belanja" && prepared.related?.expenseId) {
    // Sisa uang belanja kembali → biaya belanja asal berkurang (bukan pendapatan).
    const [expense] = await tx
      .select({ id: expenses.id, amount: expenses.amount, status: expenses.status })
      .from(expenses)
      .where(eq(expenses.id, prepared.related.expenseId))
      .for("update")
      .limit(1);
    if (expense && expense.status === "recorded") {
      const reduce = Math.min(prepared.amount, expense.amount);
      if (reduce > 0) {
        await tx
          .update(expenses)
          .set({ amount: sql`${expenses.amount} - ${reduce}`, updatedAt: now })
          .where(eq(expenses.id, expense.id));
        effects.expenseReduction = { expenseId: expense.id, amount: reduce };
      }
    }
  }

  return { balanceBefore, balanceAfter, expenseId, effects, ledgerEntryId };
}

/** Kebalikan `applyCashMovementEffectsInTx` (pembatalan/koreksi saat shift buka). */
async function reverseCashMovementEffectsInTx(
  tx: GarageTx,
  movement: typeof cashMovements.$inferSelect,
  reason: string,
  now: Date,
) {
  if (!movement.cashSessionId) {
    throw new CashMovementError("SESSION_CLOSED", "Transaksi tanpa shift tidak bisa dibatalkan otomatis.", 409);
  }
  const [session] = await tx
    .select({ id: cashSessions.id, status: cashSessions.status })
    .from(cashSessions)
    .where(eq(cashSessions.id, movement.cashSessionId))
    .for("update")
    .limit(1);
  if (!session || session.status !== "open") {
    throw new CashMovementError(
      "SESSION_CLOSED",
      "Shift transaksi ini sudah ditutup — hitungan kas final. Catat transaksi penyesuaian di shift aktif.",
      409,
    );
  }
  if (movement.depositConfirmedAt) {
    throw new CashMovementError(
      "DEPOSIT_CONFIRMED",
      "Setoran ini sudah dikonfirmasi masuk rekening — tidak bisa dibatalkan dari laci.",
      409,
    );
  }
  const delta = movement.type === "cash_out" ? -movement.amount : movement.amount;
  // Buku kas: baris pembalik (bukan mengubah baris lama).
  await postDrawerCash(tx, {
    sessionId: session.id,
    delta: -delta,
    counterAccount: movement.depositAccount ? "deposit_transit" : undefined,
    sourceType: "drawer_reversal",
    sourceId: movement.refNo ?? movement.id,
    sourceRef: `${movement.refNo ?? ""} · batal ${movement.category}`.trim(),
    reversesId: movement.ledgerEntryId,
    note: reason,
    idempotencyKey: `drawer_reversal:${movement.id}`,
    occurredAt: now,
  });

  if (movement.expenseId) {
    // Langsung batalkan (BUKAN cancelExpenseInTx — itu juga mengoreksi kas sesi).
    await tx
      .update(expenses)
      .set({ status: "cancelled", updatedAt: now, notes: sql`coalesce(${expenses.notes}, '') || ${` · dibatalkan: ${reason}`}` })
      .where(eq(expenses.id, movement.expenseId));
  }
  const effects = (movement.effects ?? {}) as CashMovementEffects;
  if (effects.advanceId) {
    const [advance] = await tx
      .select({ settled: staffCashAdvances.settledAmount, status: staffCashAdvances.status })
      .from(staffCashAdvances)
      .where(eq(staffCashAdvances.id, effects.advanceId))
      .for("update")
      .limit(1);
    if (advance && advance.settled > 0) {
      throw new CashMovementError(
        "ADVANCE_SETTLED",
        "Kasbon ini sudah dipotong/dicicil. Batalkan pelunasannya dulu.",
        409,
      );
    }
    if (advance?.status === "active") {
      await tx
        .update(staffCashAdvances)
        .set({ status: "cancelled", cancelledAt: now, cancelReason: reason })
        .where(eq(staffCashAdvances.id, effects.advanceId));
    }
  }
  for (const allocation of effects.advanceAllocations ?? []) {
    await tx
      .update(staffCashAdvances)
      .set({ settledAmount: sql`greatest(0, ${staffCashAdvances.settledAmount} - ${allocation.amount})` })
      .where(eq(staffCashAdvances.id, allocation.advanceId));
  }
  if (effects.expenseReduction) {
    await tx
      .update(expenses)
      .set({ amount: sql`${expenses.amount} + ${effects.expenseReduction.amount}`, updatedAt: now })
      .where(eq(expenses.id, effects.expenseReduction.expenseId));
  }
}

function cashMovementAuditBase(garage: GarageSession) {
  return {
    time: nowTimeLabel(),
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    device: garage.profile.deviceLabel,
  };
}

function cashMovementSnapshot(row: Pick<typeof cashMovements.$inferSelect, "type" | "category" | "description" | "amount" | "status" | "counterparty" | "note">) {
  return {
    type: row.type,
    category: row.category,
    description: row.description,
    amount: row.amount,
    status: row.status,
    counterparty: row.counterparty,
    note: row.note,
  };
}

async function insertCashMovementInTx(
  tx: GarageTx,
  params: {
    garage: GarageSession;
    session: { id: string; code: string };
    prepared: PreparedCashMovement;
    status: "recorded" | "pending_approval";
    approver: { userId: string; name: string } | null;
    correctsMovementId?: string | null;
    now: Date;
  },
) {
  const { garage, session, prepared, now } = params;
  const outletId = garage.profile.outlet.id;
  const refNo = await nextCashMovementRefNo(tx, outletId, now);
  const applied =
    params.status === "recorded"
      ? await applyCashMovementEffectsInTx(tx, {
          sessionId: session.id,
          sessionCode: session.code,
          outletId,
          refNo,
          prepared,
          actorUserId: garage.user.id,
          approverName: params.approver?.name ?? null,
          now,
        })
      : null;
  const [movement] = await tx
    .insert(cashMovements)
    .values({
      cashSessionId: session.id,
      outletId,
      refNo,
      type: prepared.type === "out" ? "cash_out" : "cash_in",
      category: prepared.def.label,
      categoryKey: prepared.def.key,
      cashGroup: prepared.def.group,
      description: prepared.description,
      note: prepared.note,
      amount: prepared.amount,
      status: params.status,
      counterparty: prepared.counterparty ?? prepared.employee?.name ?? null,
      vendorName: prepared.vendorName,
      referenceNo: prepared.receiptNo,
      orderId: prepared.order?.id ?? null,
      orderNo: prepared.order?.orderNo ?? prepared.orderNoText,
      employeeUserId: prepared.employee?.userId ?? null,
      relatedMovementId: prepared.related?.id ?? null,
      depositAccount: prepared.depositAccount,
      correctsMovementId: params.correctsMovementId ?? null,
      expenseId: applied?.expenseId ?? null,
      ledgerEntryId: applied?.ledgerEntryId ?? null,
      balanceBefore: applied?.balanceBefore ?? null,
      balanceAfter: applied?.balanceAfter ?? null,
      effects: applied ? applied.effects : null,
      movementAt: now,
      createdBy: garage.user.id,
      approvedBy: params.approver?.userId ?? null,
      approvedAt: params.approver ? now : null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  await tx.insert(auditLogs).values({
    ...cashMovementAuditBase(garage),
    action:
      params.status === "pending_approval"
        ? "Pengajuan kas laci"
        : prepared.type === "out"
          ? "Kas keluar laci"
          : "Kas masuk laci",
    object: `${refNo} · ${prepared.def.label}: ${prepared.description}`,
    status: params.status,
    metadata: {
      cashMovementId: movement.id,
      refNo,
      cashSessionId: session.id,
      actionType: params.status === "pending_approval" ? "request" : "record",
      amount: prepared.amount,
      categoryKey: prepared.def.key,
      expenseId: applied?.expenseId ?? null,
      balanceBefore: applied?.balanceBefore ?? null,
      balanceAfter: applied?.balanceAfter ?? null,
      approvedBy: params.approver?.name ?? null,
      correctsMovementId: params.correctsMovementId ?? null,
    },
  });
  return movement;
}

/** Total kas keluar tercatat (bukan pengajuan/batal) di shift kasir yang sedang buka. 0 bila tidak ada shift. */
async function cashOutTotalForOpenShift(garage: GarageSession) {
  const db = getDb();
  const [session] = await db
    .select({ id: cashSessions.id })
    .from(cashSessions)
    .where(
      and(
        eq(cashSessions.outletId, garage.profile.outlet.id),
        eq(cashSessions.openedBy, garage.user.id),
        eq(cashSessions.status, "open"),
      ),
    )
    .limit(1);
  if (!session) return 0;
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${cashMovements.amount}), 0)::int` })
    .from(cashMovements)
    .where(
      and(
        eq(cashMovements.cashSessionId, session.id),
        eq(cashMovements.type, "cash_out"),
        eq(cashMovements.status, "recorded"),
      ),
    );
  return Number(row?.total ?? 0);
}

export async function recordCashMovement(input: CashMovementInput, garage: GarageSession) {
  const prepared = await prepareCashMovement(input, garage);
  const settings = await getAppSettings(garage.profile.outlet.id);
  const isSupervisor = garage.profile.role === "Owner" || garage.profile.role === "Manajer";
  let approver: { userId: string; name: string } | null = null;
  let status: "recorded" | "pending_approval" = "recorded";
  // Owner 6 Nov 2026: kas keluar/masuk langsung tercatat; ACC hanya kasbon/refund atau bila total kas keluar
  // kasir di shift ini melewati batas per shift (Pengaturan → Shift & Cash).
  const shiftUsage =
    !isSupervisor && prepared.def.direction === "out" ? await cashOutTotalForOpenShift(garage) : null;
  const needsApproval =
    !isSupervisor &&
    cashDrawerNeedsApproval(
      prepared.def,
      prepared.amount,
      shiftUsage !== null ? { outTotalBefore: shiftUsage, limit: settings.cashMovementShiftLimit } : null,
    );
  if (needsApproval) {
    if (input.managerPin?.trim()) {
      const found = await resolveApproverByPin(
        input.managerPin.trim(),
        garage,
        `${prepared.def.label} ${idrFormatter.format(prepared.amount)}`,
      );
      approver = { userId: found.userId, name: found.name };
    } else if (input.submitForApproval) {
      status = "pending_approval";
    } else {
      throw new CashMovementPinRequiredError(
        prepared.def.requiresApproval
          ? `${prepared.def.label} perlu persetujuan Manajer/Owner (PIN atau kirim pengajuan).`
          : `Total kas keluar shift ini melewati batas ${idrFormatter.format(settings.cashMovementShiftLimit)} — perlu PIN Manajer/Owner atau kirim pengajuan.`,
      );
    }
  }

  const now = new Date();
  const movement = await getDb().transaction(async (tx) => {
    // Laci = sesi kas milik pengguna ini yang masih buka di outlet ini.
    const [session] = await tx
      .select({ id: cashSessions.id, code: cashSessions.code })
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.outletId, garage.profile.outlet.id),
          eq(cashSessions.openedBy, garage.user.id),
          eq(cashSessions.status, "open"),
        ),
      )
      .for("update")
      .limit(1);
    if (!session) throw new CashSessionRequiredForCashOutError();
    const row = await insertCashMovementInTx(tx, { garage, session, prepared, status, approver, now });
    return { row, session };
  });

  return {
    id: movement.row.id,
    refNo: movement.row.refNo,
    status: movement.row.status,
    type: prepared.type,
    categoryKey: prepared.def.key,
    category: prepared.def.label,
    description: prepared.description,
    counterparty: movement.row.counterparty,
    amount: prepared.amount,
    movementAt: movement.row.movementAt.toISOString(),
    cashSessionId: movement.session.id,
    cashSessionCode: movement.session.code,
    expenseId: movement.row.expenseId,
    approvedByName: approver?.name ?? null,
    createdByName: garage.user.name,
  };
}

async function lockOutletCashMovement(tx: GarageTx, id: string, garage: GarageSession) {
  if (!isUuidLike(id)) throw new CashMovementError("NOT_FOUND", "Transaksi kas tidak ditemukan.", 404);
  const [row] = await tx
    .select()
    .from(cashMovements)
    .where(and(eq(cashMovements.id, id), eq(cashMovements.outletId, garage.profile.outlet.id)))
    .for("update")
    .limit(1);
  if (!row) throw new CashMovementError("NOT_FOUND", "Transaksi kas tidak ditemukan.", 404);
  return row;
}

/** Re-hidrasi baris tersimpan menjadi input tervalidasi (untuk menyetujui pengajuan). */
async function preparedFromRow(row: typeof cashMovements.$inferSelect, garage: GarageSession) {
  const related = row.relatedMovementId
    ? (
        await getDb()
          .select({ refNo: cashMovements.refNo })
          .from(cashMovements)
          .where(eq(cashMovements.id, row.relatedMovementId))
          .limit(1)
      )[0]?.refNo
    : null;
  return prepareCashMovement(
    {
      type: row.type === "cash_out" ? "out" : "in",
      categoryKey: row.categoryKey ?? undefined,
      category: row.category,
      description: row.description,
      amount: row.amount,
      note: row.note,
      counterparty: row.counterparty,
      vendorName: row.vendorName,
      receiptNo: row.referenceNo,
      orderRef: row.orderNo,
      orderNo: row.orderNo,
      employeeUserId: row.employeeUserId,
      relatedRef: related,
      depositAccount: row.depositAccount,
    },
    garage,
  );
}

/** Manajer/Owner memutus pengajuan Kasir. Setuju = uang bergerak SEKARANG. */
export async function decideCashMovement(
  id: string,
  input: { action: "approve" | "reject"; note?: string | null },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage);
  const note = cleanText(input.note, 300);
  if (input.action === "reject" && !note) {
    throw new CashMovementError("REASON_REQUIRED", "Alasan penolakan wajib diisi.");
  }
  const [current] = await getDb()
    .select()
    .from(cashMovements)
    .where(and(eq(cashMovements.id, isUuidLike(id) ? id : randomUUID()), eq(cashMovements.outletId, garage.profile.outlet.id)))
    .limit(1);
  if (!current) throw new CashMovementError("NOT_FOUND", "Transaksi kas tidak ditemukan.", 404);
  if (current.status !== "pending_approval") {
    throw new CashMovementError("NOT_PENDING", "Transaksi ini tidak sedang menunggu persetujuan.", 409);
  }
  const prepared = input.action === "approve" ? await preparedFromRow(current, garage) : null;
  const now = new Date();

  return getDb().transaction(async (tx) => {
    const row = await lockOutletCashMovement(tx, id, garage);
    if (row.status !== "pending_approval") {
      throw new CashMovementError("NOT_PENDING", "Transaksi ini tidak sedang menunggu persetujuan.", 409);
    }
    if (input.action === "reject") {
      const [updated] = await tx
        .update(cashMovements)
        .set({ status: "rejected", rejectedBy: garage.user.id, rejectedAt: now, decisionNote: note, updatedAt: now })
        .where(eq(cashMovements.id, row.id))
        .returning();
      await tx.insert(auditLogs).values({
        ...cashMovementAuditBase(garage),
        action: "Pengajuan kas laci ditolak",
        object: `${row.refNo} · ${row.category}: ${row.description}`,
        status: "rejected",
        metadata: { cashMovementId: row.id, refNo: row.refNo, actionType: "reject", amount: row.amount, reason: note },
      });
      return updated;
    }
    const [session] = await tx
      .select({ id: cashSessions.id, code: cashSessions.code, status: cashSessions.status })
      .from(cashSessions)
      .where(eq(cashSessions.id, row.cashSessionId ?? randomUUID()))
      .for("update")
      .limit(1);
    if (!session || session.status !== "open") {
      throw new CashMovementError(
        "SESSION_CLOSED",
        "Shift pengajuan ini sudah ditutup — tolak pengajuannya lalu catat ulang di shift aktif.",
        409,
      );
    }
    const applied = await applyCashMovementEffectsInTx(tx, {
      sessionId: session.id,
      sessionCode: session.code,
      outletId: garage.profile.outlet.id,
      refNo: row.refNo ?? row.id,
      prepared: prepared!,
      actorUserId: row.createdBy ?? garage.user.id,
      approverName: garage.user.name,
      now,
    });
    const [updated] = await tx
      .update(cashMovements)
      .set({
        status: "recorded",
        approvedBy: garage.user.id,
        approvedAt: now,
        decisionNote: note,
        movementAt: now,
        expenseId: applied.expenseId,
        ledgerEntryId: applied.ledgerEntryId,
        balanceBefore: applied.balanceBefore,
        balanceAfter: applied.balanceAfter,
        effects: applied.effects,
        updatedAt: now,
      })
      .where(eq(cashMovements.id, row.id))
      .returning();
    await tx.insert(auditLogs).values({
      ...cashMovementAuditBase(garage),
      action: "Pengajuan kas laci disetujui",
      object: `${row.refNo} · ${row.category}: ${row.description}`,
      status: "recorded",
      metadata: {
        cashMovementId: row.id,
        refNo: row.refNo,
        cashSessionId: session.id,
        actionType: "approve",
        amount: row.amount,
        expenseId: applied.expenseId,
        balanceBefore: applied.balanceBefore,
        balanceAfter: applied.balanceAfter,
        note,
      },
    });
    return updated;
  });
}

/** Batalkan transaksi tercatat (salah input) — Owner/Manajer, shift masih buka. */
/**
 * Setoran ke rekening (P3, owner Okt 2026): penerima mengonfirmasi uang sudah masuk
 * Rekening Jago/BNI dengan nomor bukti setor. Pengonfirmasi ≠ penyetor (Owner =
 * pengecualian tercatat). Buku kas: "setoran dalam perjalanan" → rekening tujuan.
 */
export async function confirmCashDeposit(
  id: string,
  input: { bankRef: string; note?: string | null; /** Fase 2: nominal di mutasi bank (kosong = sama dengan tercatat). */ bankAmount?: number | null },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage);
  const bankRef = cleanText(input.bankRef, 80);
  if (!bankRef || bankRef.length < 3) {
    throw new CashMovementError("BANK_REF_REQUIRED", "Nomor bukti setor / mutasi bank wajib diisi.");
  }
  const note = cleanText(input.note, 300);
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const row = await lockOutletCashMovement(tx, id, garage);
    if (!row.depositAccount) throw new CashMovementError("NOT_DEPOSIT", "Transaksi ini bukan setoran ke rekening.", 409);
    if (row.status !== "recorded") {
      throw new CashMovementError("NOT_RECORDED", "Setoran belum keluar dari laci (masih pengajuan/dibatalkan).", 409);
    }
    if (row.depositConfirmedAt) throw new CashMovementError("DEPOSIT_CONFIRMED", "Setoran ini sudah dikonfirmasi.", 409);
    // Fase 2 (Owner 10 Des 2026): nominal mutasi bank ≠ setoran tercatat → catatan wajib + baris beda (tidak mengubah setoran).
    const variance = depositVariance(row.amount, input.bankAmount ?? null);
    if (variance && (!note || note.length < 5)) {
      throw new CashMovementError(
        "DEPOSIT_VARIANCE_NOTE_REQUIRED",
        `Mutasi bank ${idrFormatter.format(variance.bankAmount)} berbeda ${idrFormatter.format(Math.abs(variance.difference))} dari setoran tercatat ${idrFormatter.format(variance.recorded)}. Tulis catatan penyebabnya (minimal 5 huruf).`,
      );
    }
    const selfConfirmed = row.createdBy === garage.user.id;
    if (selfConfirmed && garage.profile.role !== "Owner") {
      throw new CashMovementError(
        "INDEPENDENT_REVIEW_REQUIRED",
        "Setoran dikonfirmasi oleh penerima lain (Manajer lain/Owner), bukan penyetornya sendiri.",
        403,
      );
    }
    const entry = await postAccountCash(tx, {
      from: "deposit_transit",
      to: row.depositAccount as CashAccount,
      amount: row.amount,
      outletId: row.outletId,
      sourceType: "deposit_confirm",
      sourceId: row.refNo ?? row.id,
      sourceRef: `${row.refNo ?? ""} · ${DEPOSIT_ACCOUNT_LABEL[row.depositAccount as DepositAccount] ?? row.depositAccount} · ${bankRef}`.trim(),
      reversesId: null,
      actorUserId: garage.user.id,
      note,
      occurredAt: now,
      idempotencyKey: `deposit_confirm:${row.id}`,
    });
    if (variance) {
      const bank = row.depositAccount as CashAccount;
      await postAccountCash(tx, {
        from: variance.difference > 0 ? "external" : bank,
        to: variance.difference > 0 ? bank : "external",
        amount: Math.abs(variance.difference),
        outletId: row.outletId,
        sourceType: "deposit_variance",
        sourceId: row.refNo ?? row.id,
        sourceRef: `${row.refNo ?? ""} · mutasi ${idrFormatter.format(variance.bankAmount)} vs tercatat ${idrFormatter.format(variance.recorded)}`.trim(),
        reversesId: null,
        actorUserId: garage.user.id,
        note,
        occurredAt: now,
        idempotencyKey: `deposit_variance:${row.id}`,
      });
    }
    const [updated] = await tx
      .update(cashMovements)
      .set({
        depositConfirmedBy: garage.user.id,
        depositConfirmedAt: now,
        depositBankRef: bankRef,
        depositLedgerEntryId: entry.id,
        updatedAt: now,
      })
      .where(eq(cashMovements.id, row.id))
      .returning();
    await tx.insert(auditLogs).values({
      ...cashMovementAuditBase(garage),
      action: "Setoran diterima di rekening",
      object: `${row.refNo} · ${row.description}`,
      status: "approved",
      metadata: {
        cashMovementId: row.id,
        refNo: row.refNo,
        actionType: "deposit_confirm",
        amount: row.amount,
        depositAccount: row.depositAccount,
        bankRef,
        reason: note,
        ...(variance ? { bankAmount: variance.bankAmount, depositVariance: variance.difference } : {}),
        ...(selfConfirmed ? { selfConfirmed: true, note: "tanpa pemeriksa kedua" } : {}),
      },
    });
    return updated;
  });
}

export async function voidCashMovement(id: string, reason: string, garage: GarageSession) {
  assertOwnerOrManager(garage);
  const cleanReason = cleanText(reason, 300);
  if (!cleanReason || cleanReason.length < 3) {
    throw new CashMovementError("REASON_REQUIRED", "Alasan pembatalan wajib diisi.");
  }
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const row = await lockOutletCashMovement(tx, id, garage);
    if (row.status !== "recorded") {
      throw new CashMovementError("NOT_RECORDED", "Hanya transaksi tercatat yang bisa dibatalkan.", 409);
    }
    await reverseCashMovementEffectsInTx(tx, row, cleanReason, now);
    const [updated] = await tx
      .update(cashMovements)
      .set({ status: "voided", voidedBy: garage.user.id, voidedAt: now, voidReason: cleanReason, updatedAt: now })
      .where(eq(cashMovements.id, row.id))
      .returning();
    await tx.insert(auditLogs).values({
      ...cashMovementAuditBase(garage),
      action: "Kas laci dibatalkan",
      object: `${row.refNo ?? row.id} · ${row.category}: ${row.description}`,
      status: "voided",
      metadata: {
        cashMovementId: row.id,
        refNo: row.refNo,
        cashSessionId: row.cashSessionId,
        actionType: "void",
        amount: row.amount,
        reason: cleanReason,
        before: cashMovementSnapshot(row),
        after: cashMovementSnapshot(updated),
      },
    });
    return updated;
  });
}

/**
 * Koreksi = batalkan baris lama + catat baris baru di shift yang sama (satu
 * transaksi). Riwayat lama tetap ada; baris baru menunjuk `correctsMovementId`.
 */
export async function correctCashMovement(
  id: string,
  input: Omit<CashMovementInput, "managerPin" | "submitForApproval"> & { reason: string },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage);
  const reason = cleanText(input.reason, 300);
  if (!reason || reason.length < 3) throw new CashMovementError("REASON_REQUIRED", "Alasan koreksi wajib diisi.");
  const prepared = await prepareCashMovement(input, garage);
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const row = await lockOutletCashMovement(tx, id, garage);
    if (row.status !== "recorded") {
      throw new CashMovementError("NOT_RECORDED", "Hanya transaksi tercatat yang bisa dikoreksi.", 409);
    }
    await reverseCashMovementEffectsInTx(tx, row, `Koreksi: ${reason}`, now);
    await tx
      .update(cashMovements)
      .set({ status: "voided", voidedBy: garage.user.id, voidedAt: now, voidReason: `Koreksi: ${reason}`, updatedAt: now })
      .where(eq(cashMovements.id, row.id));
    const [session] = await tx
      .select({ id: cashSessions.id, code: cashSessions.code })
      .from(cashSessions)
      .where(eq(cashSessions.id, row.cashSessionId!))
      .limit(1);
    const replacement = await insertCashMovementInTx(tx, {
      garage,
      session,
      prepared,
      status: "recorded",
      approver: null,
      correctsMovementId: row.id,
      now,
    });
    await tx.insert(auditLogs).values({
      ...cashMovementAuditBase(garage),
      action: "Koreksi kas laci",
      object: `${row.refNo ?? row.id} → ${replacement.refNo}`,
      status: "corrected",
      metadata: {
        cashMovementId: row.id,
        replacementId: replacement.id,
        refNo: row.refNo,
        replacementRefNo: replacement.refNo,
        cashSessionId: row.cashSessionId,
        actionType: "correct",
        reason,
        before: cashMovementSnapshot(row),
        after: cashMovementSnapshot(replacement),
      },
    });
    return replacement;
  });
}

export type CashMovementFilters = {
  q?: string;
  from?: string;
  to?: string;
  type?: "out" | "in";
  categoryKey?: string;
  cashierId?: string;
  status?: string;
  sessionId?: string;
  limit?: number;
};

const movementCreator = alias(user, "cash_movement_creator");
const movementApprover = alias(user, "cash_movement_approver");
const movementEmployee = alias(user, "cash_movement_employee");
const movementRejecter = alias(user, "cash_movement_rejecter");
const movementVoider = alias(user, "cash_movement_voider");
const movementDepositConfirmer = alias(user, "movement_deposit_confirmer");

function cashMovementSelect() {
  return {
    id: cashMovements.id,
    refNo: cashMovements.refNo,
    cashSessionId: cashMovements.cashSessionId,
    sessionCode: cashSessions.code,
    sessionStatus: cashSessions.status,
    type: cashMovements.type,
    category: cashMovements.category,
    categoryKey: cashMovements.categoryKey,
    description: cashMovements.description,
    note: cashMovements.note,
    amount: cashMovements.amount,
    status: cashMovements.status,
    counterparty: cashMovements.counterparty,
    vendorName: cashMovements.vendorName,
    receiptNo: cashMovements.referenceNo,
    receiptPhoto: cashMovements.receiptPhoto,
    orderNo: cashMovements.orderNo,
    employeeName: movementEmployee.name,
    relatedMovementId: cashMovements.relatedMovementId,
    correctsMovementId: cashMovements.correctsMovementId,
    expenseId: cashMovements.expenseId,
    balanceBefore: cashMovements.balanceBefore,
    balanceAfter: cashMovements.balanceAfter,
    movementAt: cashMovements.movementAt,
    createdAt: cashMovements.createdAt,
    createdBy: cashMovements.createdBy,
    createdByName: movementCreator.name,
    approvedByName: movementApprover.name,
    approvedAt: cashMovements.approvedAt,
    rejectedByName: movementRejecter.name,
    rejectedAt: cashMovements.rejectedAt,
    decisionNote: cashMovements.decisionNote,
    voidedByName: movementVoider.name,
    voidedAt: cashMovements.voidedAt,
    voidReason: cashMovements.voidReason,
    depositAccount: cashMovements.depositAccount,
    depositConfirmedAt: cashMovements.depositConfirmedAt,
    depositBankRef: cashMovements.depositBankRef,
    depositConfirmedByName: movementDepositConfirmer.name,
    ledgerEntryId: cashMovements.ledgerEntryId,
  };
}

function cashMovementBaseQuery() {
  return getDb()
    .select(cashMovementSelect())
    .from(cashMovements)
    .leftJoin(cashSessions, eq(cashSessions.id, cashMovements.cashSessionId))
    .leftJoin(movementCreator, eq(movementCreator.id, cashMovements.createdBy))
    .leftJoin(movementApprover, eq(movementApprover.id, cashMovements.approvedBy))
    .leftJoin(movementEmployee, eq(movementEmployee.id, cashMovements.employeeUserId))
    .leftJoin(movementRejecter, eq(movementRejecter.id, cashMovements.rejectedBy))
    .leftJoin(movementVoider, eq(movementVoider.id, cashMovements.voidedBy))
    .leftJoin(movementDepositConfirmer, eq(movementDepositConfirmer.id, cashMovements.depositConfirmedBy));
}

type CashMovementSelectRow = Awaited<ReturnType<typeof cashMovementBaseQuery>>[number];

/**
 * Bentuk baris untuk UI/PDF. `hideBalance`: Kasir tidak melihat saldo laci
 * selama shift masih buka (blind count tutup shift).
 */
function shapeCashMovement(row: CashMovementSelectRow, hideBalance: boolean) {
  const iso = (value: Date | null) => (value ? value.toISOString() : null);
  const type = row.type === "cash_out" ? ("out" as const) : ("in" as const);
  return {
    id: row.id!,
    refNo: row.refNo ?? null,
    cashSessionId: row.cashSessionId ?? null,
    sessionCode: row.sessionCode ?? null,
    sessionStatus: row.sessionStatus ?? null,
    type,
    category: row.category ?? "",
    categoryKey: row.categoryKey ?? null,
    group: cashDrawerGroupOf({ categoryKey: row.categoryKey, category: row.category ?? "" }),
    description: row.description ?? "",
    note: row.note ?? null,
    amount: row.amount ?? 0,
    status: row.status ?? "recorded",
    counterparty: row.counterparty ?? null,
    vendorName: row.vendorName ?? null,
    receiptNo: row.receiptNo ?? null,
    hasReceiptPhoto: Boolean(row.receiptPhoto),
    orderNo: row.orderNo ?? null,
    employeeName: row.employeeName ?? null,
    correctsMovementId: row.correctsMovementId ?? null,
    hasExpense: Boolean(row.expenseId),
    balanceBefore: hideBalance ? null : row.balanceBefore ?? null,
    balanceAfter: hideBalance ? null : row.balanceAfter ?? null,
    balanceHidden: hideBalance && row.balanceBefore != null,
    movementAt: iso(row.movementAt)!,
    createdAt: iso(row.createdAt)!,
    createdById: row.createdBy ?? null,
    createdByName: row.createdByName ?? null,
    approvedByName: row.approvedByName ?? null,
    approvedAt: iso(row.approvedAt),
    rejectedByName: row.rejectedByName ?? null,
    rejectedAt: iso(row.rejectedAt),
    decisionNote: row.decisionNote ?? null,
    voidedByName: row.voidedByName ?? null,
    voidedAt: iso(row.voidedAt),
    voidReason: row.voidReason ?? null,
    depositAccount: row.depositAccount ?? null,
    depositConfirmedAt: iso(row.depositConfirmedAt),
    depositBankRef: row.depositBankRef ?? null,
    depositConfirmedByName: row.depositConfirmedByName ?? null,
    /** Baris buku kas yang dibuat gerakan ini (untuk memisahkan setoran tutup shift). */
    ledgerEntryId: row.ledgerEntryId ?? null,
  };
}

export type CashMovementView = ReturnType<typeof shapeCashMovement>;

const isCashSupervisor = (garage: GarageSession) =>
  garage.profile.role === "Owner" || garage.profile.role === "Manajer";

/** Riwayat kas laci. Kasir: hanya catatannya sendiri; Owner/Manajer: seluruh outlet. */
export async function listCashMovements(filters: CashMovementFilters, garage: GarageSession) {
  const supervisor = isCashSupervisor(garage);
  const conditions = [eq(cashMovements.outletId, garage.profile.outlet.id)];
  if (!supervisor) conditions.push(eq(cashMovements.createdBy, garage.user.id));
  else if (filters.cashierId) conditions.push(eq(cashMovements.createdBy, filters.cashierId));
  if (filters.type) conditions.push(eq(cashMovements.type, filters.type === "out" ? "cash_out" : "cash_in"));
  if (filters.categoryKey) conditions.push(eq(cashMovements.categoryKey, filters.categoryKey));
  if (filters.status) conditions.push(eq(cashMovements.status, filters.status));
  if (filters.sessionId && isUuidLike(filters.sessionId)) conditions.push(eq(cashMovements.cashSessionId, filters.sessionId));
  if (filters.from && /^\d{4}-\d{2}-\d{2}$/.test(filters.from)) {
    conditions.push(gte(cashMovements.createdAt, jakartaDayRange(filters.from).start));
  }
  if (filters.to && /^\d{4}-\d{2}-\d{2}$/.test(filters.to)) {
    conditions.push(lt(cashMovements.createdAt, jakartaDayRange(filters.to).end));
  }
  const q = filters.q?.trim();
  if (q) {
    const pattern = `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
    conditions.push(
      or(
        ilike(cashMovements.description, pattern),
        ilike(cashMovements.refNo, pattern),
        ilike(cashMovements.counterparty, pattern),
        ilike(cashMovements.note, pattern),
      )!,
    );
  }
  const limit = Math.min(Math.max(filters.limit ?? 100, 1), 5_000);
  const rows = await cashMovementBaseQuery()
    .where(and(...conditions))
    .orderBy(desc(cashMovements.createdAt))
    .limit(limit);
  const items = rows.map((row) => shapeCashMovement(row, !supervisor && row.sessionStatus === "open"));

  const recorded = items.filter((row) => row.status === "recorded");
  const cashiers = supervisor
    ? await getDb()
        .selectDistinct({ id: user.id, name: user.name })
        .from(cashMovements)
        .innerJoin(user, eq(user.id, cashMovements.createdBy))
        .where(eq(cashMovements.outletId, garage.profile.outlet.id))
        .orderBy(asc(user.name))
    : [];
  return {
    items,
    totals: {
      cashIn: recorded.filter((row) => row.type === "in").reduce((sum, row) => sum + row.amount, 0),
      cashOut: recorded.filter((row) => row.type === "out").reduce((sum, row) => sum + row.amount, 0),
      pending: items.filter((row) => row.status === "pending_approval").length,
    },
    cashiers,
    canManage: supervisor,
  };
}

/** Detail + riwayat perubahan (audit log ber-cashMovementId). */
export async function getCashMovementDetail(id: string, garage: GarageSession) {
  if (!isUuidLike(id)) return null;
  const supervisor = isCashSupervisor(garage);
  const [row] = await cashMovementBaseQuery()
    .where(and(eq(cashMovements.id, id), eq(cashMovements.outletId, garage.profile.outlet.id)))
    .limit(1);
  if (!row) return null;
  if (!supervisor && row.createdBy !== garage.user.id) return null;
  const history = await getDb()
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      actor: auditLogs.actor,
      status: auditLogs.status,
      metadata: auditLogs.metadata,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(
      or(
        sql`${auditLogs.metadata}->>'cashMovementId' = ${id}`,
        sql`${auditLogs.metadata}->>'replacementId' = ${id}`,
      ),
    )
    .orderBy(asc(auditLogs.createdAt));
  const linked = await cashMovementBaseQuery()
    .where(
      and(
        eq(cashMovements.outletId, garage.profile.outlet.id),
        or(eq(cashMovements.correctsMovementId, id), eq(cashMovements.relatedMovementId, id)),
      ),
    )
    .orderBy(asc(cashMovements.createdAt));
  const hide = !supervisor && row.sessionStatus === "open";
  return {
    movement: shapeCashMovement(row, hide),
    history: history.map((entry) => {
      const meta = (entry.metadata ?? {}) as Record<string, unknown>;
      return {
        id: entry.id,
        action: entry.action,
        actor: entry.actor,
        status: entry.status,
        reason: typeof meta.reason === "string" ? meta.reason : typeof meta.note === "string" ? meta.note : null,
        before: hide ? null : (meta.before as Record<string, unknown> | undefined) ?? null,
        after: hide ? null : (meta.after as Record<string, unknown> | undefined) ?? null,
        createdAt: entry.createdAt.toISOString(),
      };
    }),
    linked: linked.map((linkedRow) => shapeCashMovement(linkedRow, !supervisor && linkedRow.sessionStatus === "open")),
    canManage: supervisor,
    canAttachReceipt:
      (supervisor || row.createdBy === garage.user.id) && row.status !== "rejected" && row.status !== "voided",
  };
}

/** Pilihan form: karyawan outlet (+ sisa kasbon) & kas keluar shift aktif (ref sisa belanja). */
export async function getCashMovementOptions(garage: GarageSession) {
  const db = getDb();
  const staff = await db
    .select({ userId: staffProfiles.userId, name: user.name, role: staffProfiles.role })
    .from(staffProfiles)
    .innerJoin(user, eq(user.id, staffProfiles.userId))
    .where(and(eq(staffProfiles.outletId, garage.profile.outlet.id), eq(staffProfiles.status, "active")))
    .orderBy(asc(user.name));
  const userIds = staff.map((row) => row.userId);
  const outstandingRows = userIds.length
    ? await db
        .select({
          userId: staffCashAdvances.staffUserId,
          outstanding: sql<number>`coalesce(sum(${staffCashAdvances.amount} - ${staffCashAdvances.settledAmount}), 0)::int`,
        })
        .from(staffCashAdvances)
        .where(and(inArray(staffCashAdvances.staffUserId, userIds), deductibleCashAdvance))
        .groupBy(staffCashAdvances.staffUserId)
    : [];
  const outstanding = new Map(outstandingRows.map((row) => [row.userId, row.outstanding]));
  const active = await getActiveCashSessionForCashier(garage.user.id);
  const recentOut = active
    ? await db
        .select({
          refNo: cashMovements.refNo,
          category: cashMovements.category,
          description: cashMovements.description,
          amount: cashMovements.amount,
        })
        .from(cashMovements)
        .where(
          and(
            eq(cashMovements.cashSessionId, active.id),
            eq(cashMovements.type, "cash_out"),
            eq(cashMovements.status, "recorded"),
            eq(cashMovements.cashGroup, "operational"),
            isNotNull(cashMovements.refNo),
          ),
        )
        .orderBy(desc(cashMovements.createdAt))
        .limit(20)
    : [];
  return {
    employees: staff.map((row) => ({
      userId: row.userId,
      name: row.name,
      role: row.role,
      outstandingAdvance: outstanding.get(row.userId) ?? 0,
    })),
    recentCashOut: recentOut,
  };
}

/**
 * Foto nota/bukti (path relatif storage/cash-receipts). Hanya pembuat transaksi
 * atau Owner/Manajer outlet; baris ditolak/dibatalkan tidak bisa diberi bukti.
 */
export async function setCashMovementReceiptPhoto(id: string, relativePath: string, garage: GarageSession) {
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const row = await lockOutletCashMovement(tx, id, garage);
    if (!isCashSupervisor(garage) && row.createdBy !== garage.user.id) {
      throw new CashMovementError("FORBIDDEN", "Hanya pencatat transaksi atau Owner/Manajer yang bisa melampirkan bukti.", 403);
    }
    if (row.status === "rejected" || row.status === "voided") {
      throw new CashMovementError("NOT_ACTIVE", "Transaksi ditolak/dibatalkan tidak bisa diberi bukti.", 409);
    }
    await tx
      .update(cashMovements)
      .set({ receiptPhoto: relativePath, updatedAt: now })
      .where(eq(cashMovements.id, row.id));
    await tx.insert(auditLogs).values({
      ...cashMovementAuditBase(garage),
      action: row.receiptPhoto ? "Foto nota kas laci diganti" : "Foto nota kas laci dilampirkan",
      object: `${row.refNo ?? row.id} · ${row.category}: ${row.description}`,
      status: row.status,
      metadata: { cashMovementId: row.id, refNo: row.refNo, actionType: "receipt", previousPhoto: row.receiptPhoto },
    });
    return { previous: row.receiptPhoto };
  });
}

/** Path foto nota bila peminta berhak melihatnya (pembuat atau Owner/Manajer). */
export async function getCashMovementReceiptPhoto(id: string, garage: GarageSession) {
  if (!isUuidLike(id)) return null;
  const [row] = await getDb()
    .select({ receiptPhoto: cashMovements.receiptPhoto, createdBy: cashMovements.createdBy })
    .from(cashMovements)
    .where(and(eq(cashMovements.id, id), eq(cashMovements.outletId, garage.profile.outlet.id)))
    .limit(1);
  if (!row?.receiptPhoto) return null;
  if (!isCashSupervisor(garage) && row.createdBy !== garage.user.id) return null;
  return row.receiptPhoto;
}

/** Semua kas laci sesi (untuk laporan shift; saldo selalu tampil). */
export async function listCashMovementsForSession(sessionId: string) {
  if (!isUuidLike(sessionId)) return [];
  const rows = await cashMovementBaseQuery()
    .where(eq(cashMovements.cashSessionId, sessionId))
    .orderBy(asc(cashMovements.createdAt));
  return rows.map((row) => shapeCashMovement(row, false));
}

export class ExpenseCashSourceError extends Error {
  code = "CASH_SOURCE_REQUIRED";
  constructor(message: string) {
    super(message);
    this.name = "ExpenseCashSourceError";
  }
}

async function ownOpenSessionId(db: GarageDb | GarageTx, userId: string, outletId: string) {
  const [row] = await db
    .select({ id: cashSessions.id })
    .from(cashSessions)
    .where(and(eq(cashSessions.openedBy, userId), eq(cashSessions.outletId, outletId), eq(cashSessions.status, "open")))
    .limit(1);
  return row?.id ?? null;
}

/** Sumber dana biaya tunai; null untuk biaya non-tunai. */
async function resolveExpenseCashSource(
  db: GarageDb | GarageTx,
  paymentMethod: string,
  requested: ExpenseCashSource | null | undefined,
  garage: GarageSession,
): Promise<ExpenseCashSource | null> {
  if (!isCashMethod(paymentMethod)) return null;
  const ownSession = await ownOpenSessionId(db, garage.user.id, garage.profile.outlet.id);
  const source = requested ?? (ownSession ? "drawer" : null);
  if (!source) {
    throw new ExpenseCashSourceError(
      "Pilih sumber dana biaya tunai: laci shift sendiri, Rekening Jago, Rekening BNI, atau uang pribadi Owner. Biaya tidak lagi memotong laci kasir lain.",
    );
  }
  if (source === "drawer" && !ownSession) {
    throw new ExpenseCashSourceError("Shift Anda belum buka — biaya dari laci hanya dari laci shift sendiri. Pilih sumber dana lain.");
  }
  return source;
}

/** Uang biaya tunai benar-benar keluar: laci pencatat (buku kas laci) atau rekening/uang pribadi. */
async function applyExpenseCash(
  tx: GarageTx,
  expense: { id: string; amount: number; description: string; cashSource: string | null; createdBy: string | null; outletId: string | null },
  garage: GarageSession,
) {
  const source = expense.cashSource as ExpenseCashSource | null;
  if (!source) return null;
  if (source === "drawer") {
    const sessionId = await ownOpenSessionId(tx, expense.createdBy ?? garage.user.id, expense.outletId ?? garage.profile.outlet.id);
    if (!sessionId) throw new CashSessionRequiredForCashOutError();
    const posted = await postDrawerCash(tx, {
      sessionId,
      delta: -expense.amount,
      sourceType: "expense",
      sourceId: expense.id,
      sourceRef: expense.description,
      actorUserId: garage.user.id,
      idempotencyKey: `expense:${expense.id}`,
    });
    if (!posted) throw new CashSessionRequiredForCashOutError();
    return { id: sessionId, expectedCash: posted.balanceAfter };
  }
  // Uang pribadi Owner tidak lewat akun usaha mana pun → cukup tercatat di biaya (cash_source).
  if (source === "external") return null;
  await postAccountCash(tx, {
    from: source,
    to: "external",
    amount: expense.amount,
    outletId: expense.outletId,
    sourceType: "expense",
    sourceId: expense.id,
    sourceRef: expense.description,
    actorUserId: garage.user.id,
  });
  return null;
}

export async function createExpense(input: ExpenseInput, garage: GarageSession) {
  const expenseDate = input.expenseDate ? new Date(input.expenseDate) : new Date();
  // Backdate ke hari yang sudah Daily Closing ditolak (PRD §16 LOCK DAY).
  if (input.expenseDate) await assertFinanceDayOpen(expenseDate);
  const paymentMethod = input.paymentMethod || "Cash";
  // Batas approval configurable di Pengaturan Finance (PRD §46).
  const approvalThreshold = await getExpenseApprovalThreshold();
  const ownerApprovalThreshold = await getExpenseOwnerApprovalThreshold();
  const status = input.amount >= approvalThreshold ? "pending_approval" : "recorded";
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  // Belanja bahan tanpa stok gudang → ikut biaya "Belanja bahan" (sourceDoc unik).
  const purchaseArea = input.countAsPurchase ? purchaseAreaForCategory(input.category) : null;
  if (input.countAsPurchase && !purchaseArea) {
    throw new Error("Belanja bahan hanya untuk kategori Belanja Bar / Belanja Dapur / Belanja Umum.");
  }
  const purchaseSourceDoc = purchaseArea ? `EXP:${randomUUID()}#${purchaseArea}` : null;
  const db = getDb();
  const cashSource = await resolveExpenseCashSource(db, paymentMethod, input.cashSource, garage);
  const { expense, cashSession } = await db.transaction(async (tx) => {
    const [createdExpense] = await tx
      .insert(expenses)
      .values({
        outletId: garage.profile.outlet.id,
        supplierId: input.supplierId || null,
        supplierInvoiceId: input.supplierInvoiceId || null,
        category: input.category,
        description: input.description,
        amount: input.amount,
        paymentMethod,
        status,
        expenseDate,
        notes: input.notes?.trim() || null,
        sourceDoc: purchaseSourceDoc,
        cashSource,
        createdBy: garage.user.id,
      })
      .returning();

    const affectedCashSession = status === "recorded" ? await applyExpenseCash(tx, createdExpense, garage) : null;

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Expense recorded",
      object: createdExpense.description,
      device: garage.profile.deviceLabel,
      status: createdExpense.status === "pending_approval" ? "approval_required" : "recorded",
      metadata: {
        expenseId: createdExpense.id,
        amount: createdExpense.amount,
        category: createdExpense.category,
        paymentMethod,
        cashSource,
        cashSessionId: affectedCashSession?.id ?? null,
      },
    });

    // Auto-create approval entry untuk expense ≥ Rp 1jt supaya muncul di
    // module Approvals dan bisa di-decide manager.
    if (createdExpense.status === "pending_approval") {
      const formattedAmount = new Intl.NumberFormat("id-ID", {
        style: "currency",
        currency: "IDR",
        maximumFractionDigits: 0,
      }).format(createdExpense.amount);
      await tx
        .insert(approvals)
        .values({
          id: `APP-EXP-${createdExpense.id}`,
          type: "Pengeluaran",
          requester: actor,
          requesterPhone: null,
          amount: formattedAmount,
          reason: `${createdExpense.category}: ${createdExpense.description} (${paymentMethod})${
            createdExpense.amount >= ownerApprovalThreshold ? " · butuh review Manajer + keputusan Owner" : ""
          }`,
          risk: createdExpense.amount >= ownerApprovalThreshold ? "high" : "medium",
          age: "baru saja",
          status: "pending",
          payload: { expenseId: createdExpense.id } satisfies ApprovalPayload,
          outletId: createdExpense.outletId ?? null,
          amountValue: createdExpense.amount,
        })
        .onConflictDoNothing();
    }

    return { expense: createdExpense, cashSession: affectedCashSession };
  });

  return { ...expense, cashSession };
}

export async function approveExpense(id: string, garage: GarageSession) {
  return decideExpense(id, garage, "approved");
}

export async function rejectExpense(id: string, garage: GarageSession) {
  return decideExpense(id, garage, "rejected");
}

/**
 * Approval expense 2 tingkat (PRD Finance §46). Expense ≥ batas Owner: persetujuan
 * dari non-Owner dicatat sebagai REVIEW Manajer (status tetap pending); keputusan
 * final ada di Owner. Return baris approval bila keputusan ditahan, null bila boleh final.
 */
async function holdExpenseForOwner(expenseId: string, garage: GarageSession) {
  if (garage.profile.role === "Owner") return null;
  const db = getDb();
  const [expense] = await db
    .select({ amount: expenses.amount, description: expenses.description })
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.outletId, garage.profile.outlet.id), eq(expenses.status, "pending_approval")))
    .limit(1);
  if (!expense) throw new Error("Pengeluaran tidak tersedia di outlet aktif atau sudah diputuskan.");
  const ownerLimit = await getExpenseOwnerApprovalThreshold();
  if (expense.amount < ownerLimit) return null;

  const limitLabel = idrFormatter.format(ownerLimit);
  const approvalId = `APP-EXP-${expenseId}`;
  const [row] = await db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
  if (!row || row.status !== "pending") {
    throw new Error(`Pengeluaran ≥ ${limitLabel} wajib diputuskan Owner.`);
  }
  const payload = (row.payload ?? {}) as ApprovalPayload;
  if (payload.managerReview) {
    throw new Error(`Sudah direview ${payload.managerReview.name}. Keputusan final pengeluaran ≥ ${limitLabel} ada di Owner.`);
  }

  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  const [updated] = await db
    .update(approvals)
    .set({
      payload: { ...payload, expenseId, managerReview: { by: garage.user.id, name: actor, at: now.toISOString() } },
      reason: `[✓ Direview ${garage.user.name} — menunggu Owner] ${row.reason}`,
      risk: "high",
      updatedAt: now,
    })
    .where(and(eq(approvals.id, approvalId), eq(approvals.status, "pending"),
      sql`${approvals.payload}->'managerReview' IS NULL`))
    .returning();
  if (!updated) throw new Error("Pengajuan sudah ditinjau atau diputuskan. Muat ulang daftar.");
  await createAuditLog({
    actor,
    action: "Review Manajer pengeluaran — menunggu Owner",
    object: expense.description,
    device: garage.profile.deviceLabel,
    status: "reviewed",
    metadata: { module: "finance-approval", approvalId, expenseId, amount: expense.amount, ownerLimit },
  });
  return updated;
}

async function decideExpense(id: string, garage: GarageSession, decision: "approved" | "rejected", claimedId?: string) {
  if (garage.profile.agentKey) throw new Error("API key agent tidak boleh memutuskan pengeluaran.");
  const db = getDb();
  const [current] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.outletId, garage.profile.outlet.id)))
    .limit(1);
  if (!current) return null;
  if (current.status !== "pending_approval") {
    throw new Error("Hanya pengeluaran pending approval yang bisa diputuskan.");
  }
  if (decision === "approved" && current.createdBy === garage.user.id && garage.profile.role !== "Owner") {
    throw new Error("Pengeluaran yang Anda catat sendiri harus disetujui orang lain.");
  }
  if (!claimedId && decision === "approved") {
    const held = await holdExpenseForOwner(id, garage);
    if (held) return { expense: current, cashSession: null, pendingOwnerApproval: true, approval: held };
  }

  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    // Urutan kunci sama dengan papan. Jalur Keuangan tidak boleh mendahului keputusan yang sedang berjalan.
    const [ticket] = await tx.select().from(approvals)
      .where(eq(approvals.id, claimedId ?? `APP-EXP-${id}`)).for("update");
    if (claimedId) {
      if (!ticket || ticket.status !== decision || ticket.executionStatus !== "running" || ticket.decidedBy !== garage.user.id) {
        throw new Error("Keputusan pengeluaran berubah. Periksa riwayat.");
      }
    } else {
      if (ticket && ticket.status !== "pending") throw new Error("Pengajuan sudah diproses.");
      if (decision === "approved" && !ticket) throw new Error("Pengajuan tidak ditemukan. Periksa antrean Persetujuan.");
      if (ticket) {
        const block = decisionPolicyBlock({ tier: approvalRiskTier(ticket), status: decision,
          role: garage.profile.role, channel: "board", agentKey: false, stepUpVerified: false });
        if (block) throw new ApprovalPolicyError(block.code, block.message);
      }
    }
    // Biaya lama tanpa sumber dana (sebelum buku kas) & tunai: laci pengaju sendiri.
    const expenseForCash =
      current.cashSource || !isCashMethod(current.paymentMethod) ? current : { ...current, cashSource: "drawer" };
    const affectedCashSession = decision === "approved" ? await applyExpenseCash(tx, expenseForCash, garage) : null;
    const [updated] = await tx
      .update(expenses)
      .set({
        status: decision,
        approvedBy: decision === "approved" ? garage.user.id : null,
        approvedAt: decision === "approved" ? now : null,
        updatedAt: now,
      })
      // Hanya yang masih pending: dua keputusan bersamaan tidak memotong kas dua kali.
      .where(and(eq(expenses.id, id), eq(expenses.status, "pending_approval")))
      .returning();
    if (!updated) throw new Error("Pengeluaran ini sudah diputuskan.");

    // Diputus langsung dari modul Keuangan → tutup juga entri di antrean Persetujuan.
    await tx
      .update(approvals)
      .set({
        status: decision,
        decidedBy: garage.user.id,
        decidedByName: actor,
        decidedAt: now,
        decidedVia: "board",
        updatedAt: now,
      })
      .where(and(eq(approvals.id, `APP-EXP-${id}`), eq(approvals.status, "pending")));

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: decision === "approved" ? "Pengeluaran disetujui" : "Pengeluaran ditolak",
      object: current.description,
      device: garage.profile.deviceLabel,
      status: decision,
      metadata: {
        expenseId: current.id,
        amount: current.amount,
        paymentMethod: current.paymentMethod,
        cashSessionId: affectedCashSession?.id ?? null,
      },
    });

    // Payroll V2: gajian/kasbon yang pengeluarannya ditolak ikut dibatalkan
    // (gaji kembali "belum dibayar", potongan kasbon dikembalikan).
    if (decision === "rejected") {
      const { reversePayrollForRejectedExpense } = await import("@/lib/garage-payroll-payments");
      await reversePayrollForRejectedExpense(tx, current.id, actor, now);
    }

    return { expense: updated, cashSession: affectedCashSession };
  });

  return result;
}

/**
 * Batalkan pengeluaran dari modul lain (mis. gajian/kasbon salah input), di dalam
 * transaksi pemanggil. Pending → ditutup tanpa efek kas. Sudah tercatat tunai →
 * uang dikembalikan ke kas seharusnya bila sesi kasnya masih terbuka; bila sesi
 * sudah ditutup / hari sudah di-closing, pembatalan ditolak (perlu penyesuaian manual).
 */
export async function cancelExpenseInTx(
  tx: GarageTx,
  expenseId: string,
  garage: GarageSession,
  reason: string,
) {
  const [current] = await tx.select().from(expenses).where(eq(expenses.id, expenseId)).limit(1);
  if (!current || current.status === "rejected" || current.status === "cancelled") return null;
  // Pengeluaran dari kas laci dibatalkan lewat Riwayat Kas Laci (saldo laci,
  // kasbon & audit ikut dibalik di sana) — jangan dua kali mengoreksi kas sesi.
  const [drawerMovement] = await tx
    .select({ refNo: cashMovements.refNo })
    .from(cashMovements)
    .where(and(eq(cashMovements.expenseId, expenseId), eq(cashMovements.status, "recorded")))
    .limit(1);
  if (drawerMovement) {
    throw new Error(
      `Pengeluaran ini berasal dari kas laci ${drawerMovement.refNo ?? ""} — batalkan lewat Riwayat Kas Laci di POS.`.replace("  ", " "),
    );
  }
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  const now = new Date();
  let cashSessionId: string | null = null;

  if (current.status !== "pending_approval") {
    await assertFinanceDayOpen(current.expenseDate);
    if (isCashMethod(current.paymentMethod)) {
      // Buku kas: balik baris uang keluar biaya ini di akun asalnya (bukan menebak sesi).
      const [posted] = await tx
        .select()
        .from(cashLedgerEntries)
        .where(and(eq(cashLedgerEntries.sourceType, "expense"), eq(cashLedgerEntries.sourceId, expenseId)))
        .limit(1);
      if (posted?.cashSessionId) {
        const reversed = await postDrawerCash(tx, {
          sessionId: posted.cashSessionId,
          delta: posted.amount,
          sourceType: "expense_cancel",
          sourceId: expenseId,
          sourceRef: current.description,
          reversesId: posted.id,
          actorUserId: garage.user.id,
          note: reason,
          idempotencyKey: `expense_cancel:${expenseId}`,
        });
        if (!reversed) {
          throw new Error(
            "Sesi kas saat uang keluar sudah ditutup — pembatalan tidak bisa otomatis. Catat penyesuaian di Keuangan.",
          );
        }
        cashSessionId = posted.cashSessionId;
      } else if (posted) {
        await postAccountCash(tx, {
          from: "external",
          to: posted.fromAccount as CashAccount,
          amount: posted.amount,
          outletId: posted.outletId,
          sourceType: "expense_cancel",
          sourceId: expenseId,
          sourceRef: current.description,
          reversesId: posted.id,
          actorUserId: garage.user.id,
          note: reason,
        });
      } else if (!current.cashSource) {
        // Biaya lama (sebelum buku kas): laci yang buka saat uang keluar.
        const hitAt = current.approvedAt ?? current.createdAt;
        const [session] = await tx
          .select({ id: cashSessions.id, status: cashSessions.status })
          .from(cashSessions)
          .where(
            and(
              eq(cashSessions.outletId, current.outletId ?? garage.profile.outlet.id),
              lte(cashSessions.openedAt, hitAt),
              or(sql`${cashSessions.closedAt} IS NULL`, gte(cashSessions.closedAt, hitAt)),
            ),
          )
          .orderBy(desc(cashSessions.openedAt))
          .limit(1);
        if (session && session.status !== "open") {
          throw new Error(
            "Sesi kas saat uang keluar sudah ditutup — pembatalan tidak bisa otomatis. Catat penyesuaian di Keuangan.",
          );
        }
        if (session) {
          await postDrawerCash(tx, {
            sessionId: session.id,
            delta: current.amount,
            sourceType: "expense_cancel",
            sourceId: expenseId,
            sourceRef: current.description,
            actorUserId: garage.user.id,
            note: reason,
          });
          cashSessionId = session.id;
        }
      }
    }
  }

  await tx.update(expenses).set({ status: "cancelled", updatedAt: now }).where(eq(expenses.id, expenseId));
  await tx
    .update(approvals)
    .set({
      status: "rejected",
      decidedBy: garage.user.id,
      decidedByName: actor,
      decidedAt: now,
      decidedVia: "board",
      updatedAt: now,
    })
    .where(and(eq(approvals.id, `APP-EXP-${expenseId}`), eq(approvals.status, "pending")));
  await tx.insert(auditLogs).values({
    time: nowTimeLabel(),
    actor,
    action: "Pengeluaran dibatalkan",
    object: current.description,
    device: garage.profile.deviceLabel,
    status: "cancelled",
    metadata: { expenseId, amount: current.amount, previousStatus: current.status, reason, cashSessionId },
  });
  return { previousStatus: current.status, cashSessionId };
}

export async function createSupplierInvoice(input: SupplierInvoiceInput, garage: GarageSession) {
  const [invoice] = await getDb()
    .insert(supplierInvoices)
    .values({
      supplierId: input.supplierId || null,
      outletId: garage.profile.outlet.id,
      invoiceNo: input.invoiceNo.trim(),
      category: input.category?.trim() || "COGS",
      description: input.description?.trim() || "",
      amount: input.amount,
      status: "unpaid",
      dueDate: new Date(input.dueDate),
      issuedAt: input.issuedAt ? new Date(input.issuedAt) : new Date(),
      notes: input.notes?.trim() || null,
      createdBy: garage.user.id,
    })
    .onConflictDoUpdate({
      target: supplierInvoices.invoiceNo,
      set: {
        supplierId: input.supplierId || null,
        category: input.category?.trim() || "COGS",
        description: input.description?.trim() || "",
        amount: input.amount,
        dueDate: new Date(input.dueDate),
        notes: input.notes?.trim() || null,
        updatedAt: new Date(),
      },
      // Invoice yang sudah (sebagian) dibayar tidak boleh diubah nominalnya
      // lewat input ulang nomor invoice yang sama.
      setWhere: eq(supplierInvoices.paidAmount, 0),
    })
    .returning();
  if (!invoice) {
    throw new Error(`Invoice ${input.invoiceNo.trim()} sudah dibayar (sebagian/lunas) dan tidak bisa diubah.`);
  }

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Supplier invoice recorded",
    object: invoice.invoiceNo,
    device: garage.profile.deviceLabel,
    metadata: { invoiceId: invoice.id, amount: invoice.amount },
  });

  return invoice;
}

export async function markSupplierInvoicePaid(input: {
  id: string;
  paymentRef?: string;
  amount?: number;
  paymentMethod?: string;
}, garage: GarageSession) {
  const db = getDb();
  const [current] = await db
    .select()
    .from(supplierInvoices)
    .where(eq(supplierInvoices.id, input.id))
    .limit(1);
  if (!current) return null;

  // Pembayaran bertahap DIJUMLAH (dulu paidAmount diganti nilai pembayaran
  // terakhir → cicilan tak pernah lunas), dan tagihan lunas tidak bisa dibayar
  // lagi (dulu setiap klik membuat pengeluaran baru → uang keluar dobel).
  const alreadyPaid = Number(current.paidAmount ?? 0);
  const outstanding = Math.max(0, current.amount - alreadyPaid);
  if (current.status === "paid" || outstanding <= 0) {
    throw new Error(`Invoice ${current.invoiceNo} sudah lunas.`);
  }
  const payNow = Math.min(outstanding, input.amount ?? outstanding);
  if (!(payNow > 0)) {
    throw new Error("Nominal pembayaran harus lebih dari 0.");
  }
  const paidAmount = alreadyPaid + payNow;
  const status = paidAmount >= current.amount ? "paid" : "partial";
  const now = new Date();

  // Klaim pembayaran secara atomik dulu: update hanya berhasil bila paidAmount
  // belum berubah sejak dibaca. Dua klik/permintaan bersamaan → hanya satu yang
  // lolos (dulu keduanya membuat pengeluaran → uang keluar dobel).
  const [claimed] = await db
    .update(supplierInvoices)
    .set({
      paidAmount,
      status,
      paidAt: status === "paid" ? now : null,
      paidBy: garage.user.id,
      paymentRef: input.paymentRef?.trim() || null,
      updatedAt: now,
    })
    .where(and(eq(supplierInvoices.id, input.id), eq(supplierInvoices.paidAmount, alreadyPaid)))
    .returning();
  if (!claimed) {
    throw new Error(`Pembayaran invoice ${current.invoiceNo} sedang/sudah diproses. Muat ulang data.`);
  }

  // Bila pencatatan uang keluar gagal (mis. hari keuangan sudah di-closing),
  // klaim dikembalikan supaya invoice tidak lunas tanpa pengeluaran.
  try {
    await createExpense(
      {
        supplierId: current.supplierId,
        supplierInvoiceId: current.id,
        category: current.category,
        description: `Bayar invoice ${current.invoiceNo}${status === "partial" ? " (sebagian)" : ""}`,
        // Hanya pembayaran kali ini yang jadi uang keluar (bukan total terbayar).
        amount: payNow,
        paymentMethod: input.paymentMethod?.trim() || "Transfer",
        expenseDate: now.toISOString(),
        notes: input.paymentRef,
      },
      garage,
    );
  } catch (error) {
    await db
      .update(supplierInvoices)
      .set({
        paidAmount: alreadyPaid,
        status: current.status,
        paidAt: current.paidAt,
        paidBy: current.paidBy,
        paymentRef: current.paymentRef,
        updatedAt: new Date(),
      })
      .where(and(eq(supplierInvoices.id, input.id), eq(supplierInvoices.paidAmount, paidAmount)));
    throw error;
  }
  const invoice = claimed;

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Supplier invoice marked paid",
    object: invoice.invoiceNo,
    device: garage.profile.deviceLabel,
    metadata: { invoiceId: invoice.id, paidAmount, status },
  });

  return invoice;
}

export async function createPaymentSettlement(
  input: PaymentSettlementInput,
  garage: GarageSession,
) {
  const [settlement] = await getDb()
    .insert(paymentSettlements)
    .values({
      outletId: garage.profile.outlet.id,
      settlementNo: input.settlementNo.trim(),
      method: input.method,
      provider: input.provider,
      expectedAmount: input.expectedAmount,
      settledAmount: input.settledAmount ?? 0,
      feeAmount: input.feeAmount ?? 0,
      status: input.status ?? "pending",
      settlementDate: new Date(input.settlementDate),
      settledAt: input.settledAt ? new Date(input.settledAt) : null,
      reference: input.reference?.trim() || null,
      notes: input.notes?.trim() || null,
      createdBy: garage.user.id,
    })
    .onConflictDoUpdate({
      target: paymentSettlements.settlementNo,
      set: {
        method: input.method,
        provider: input.provider,
        expectedAmount: input.expectedAmount,
        settledAmount: input.settledAmount ?? 0,
        feeAmount: input.feeAmount ?? 0,
        status: input.status ?? "pending",
        settlementDate: new Date(input.settlementDate),
        settledAt: input.settledAt ? new Date(input.settledAt) : null,
        reference: input.reference?.trim() || null,
        notes: input.notes?.trim() || null,
        updatedAt: new Date(),
      },
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Payment settlement upserted",
    object: settlement.settlementNo,
    device: garage.profile.deviceLabel,
    status: settlement.status === "mismatch" ? "warning" : "recorded",
    metadata: {
      settlementId: settlement.id,
      expectedAmount: settlement.expectedAmount,
      settledAmount: settlement.settledAmount,
      status: settlement.status,
    },
  });

  return settlement;
}

// ── Riset Menu (menu_research) — catatan eksperimen sebelum produk diaktifkan ──
export type MenuResearchDecision = "research" | "revise" | "approved" | "rejected";

export async function listMenuResearch() {
  const rows = await getDb()
    .select()
    .from(menuResearch)
    .orderBy(desc(menuResearch.updatedAt));
  return rows.map((r) => ({
    id: r.id,
    productId: r.productId,
    productName: r.productName,
    tasteNotes: r.tasteNotes,
    recipeNotes: r.recipeNotes,
    hppNotes: r.hppNotes,
    sellingPriceNotes: r.sellingPriceNotes,
    decision: r.decision as MenuResearchDecision,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function createMenuResearch(
  input: {
    productName: string;
    productId?: string | null;
    tasteNotes?: string;
    recipeNotes?: string;
    hppNotes?: string;
    sellingPriceNotes?: string;
    decision?: MenuResearchDecision;
  },
  garage: GarageSession,
) {
  const [row] = await getDb()
    .insert(menuResearch)
    .values({
      productName: input.productName.trim(),
      productId: input.productId ?? null,
      tasteNotes: input.tasteNotes?.trim() ?? "",
      recipeNotes: input.recipeNotes?.trim() ?? "",
      hppNotes: input.hppNotes?.trim() ?? "",
      sellingPriceNotes: input.sellingPriceNotes?.trim() ?? "",
      decision: input.decision ?? "research",
      createdBy: garage.user.id,
    })
    .returning();
  return row;
}

export async function updateMenuResearch(
  id: string,
  patch: {
    productName?: string;
    tasteNotes?: string;
    recipeNotes?: string;
    hppNotes?: string;
    sellingPriceNotes?: string;
    decision?: MenuResearchDecision;
  },
) {
  const [row] = await getDb()
    .update(menuResearch)
    .set({
      ...(patch.productName != null ? { productName: patch.productName.trim() } : {}),
      ...(patch.tasteNotes != null ? { tasteNotes: patch.tasteNotes.trim() } : {}),
      ...(patch.recipeNotes != null ? { recipeNotes: patch.recipeNotes.trim() } : {}),
      ...(patch.hppNotes != null ? { hppNotes: patch.hppNotes.trim() } : {}),
      ...(patch.sellingPriceNotes != null
        ? { sellingPriceNotes: patch.sellingPriceNotes.trim() }
        : {}),
      ...(patch.decision != null ? { decision: patch.decision } : {}),
      updatedAt: new Date(),
    })
    .where(eq(menuResearch.id, id))
    .returning();
  return row ?? null;
}

export async function deleteMenuResearch(id: string) {
  const [row] = await getDb()
    .delete(menuResearch)
    .where(eq(menuResearch.id, id))
    .returning();
  return row ?? null;
}

export async function createMenuRecipe(input: RecipeInput, garage: GarageSession) {
  const [recipe] = await getDb()
    .insert(menuRecipes)
    .values({
      menuItemId: input.menuItemId,
      variantId: input.variantId?.trim() || "all",
      inventorySku: input.inventorySku,
      qty: input.qty,
      unit: input.unit,
      wastePct: input.wastePct ?? 0,
      status: "active",
    })
    .onConflictDoUpdate({
      target: [menuRecipes.menuItemId, menuRecipes.variantId, menuRecipes.inventorySku],
      set: {
        qty: input.qty,
        unit: input.unit,
        wastePct: input.wastePct ?? 0,
        status: "active",
        updatedAt: new Date(),
      },
    })
    .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Menu recipe upserted",
    object: `${recipe.menuItemId}/${recipe.variantId}`,
    device: garage.profile.deviceLabel,
    metadata: {
      recipeId: recipe.id,
      inventorySku: recipe.inventorySku,
      qty: recipe.qty,
      unit: recipe.unit,
      wastePct: recipe.wastePct,
    },
  });

  return recipe;
}

const shiftClock = (date: Date) =>
  new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
const shiftDateClock = (date: Date) =>
  new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

export class CashSessionAlreadyOpenError extends Error {
  constructor(
    public readonly existingCode: string,
    detail?: { openedAt: Date; outletName: string | null; sameOutlet: boolean },
  ) {
    super(
      detail
        ? `Anda masih punya shift terbuka ${existingCode} sejak ${shiftDateClock(detail.openedAt)}` +
            (detail.sameOutlet
              ? ". Tekan \"Lanjutkan shift saya\" untuk kembali ke shift itu, lalu tutup shift bila sudah selesai."
              : ` di ${detail.outletName ?? "outlet lain"}. Tutup shift itu dulu atau minta Manajer/Owner menutupnya.`)
        : `Kasir masih punya sesi terbuka: ${existingCode}`,
    );
    this.name = "CashSessionAlreadyOpenError";
  }
}

export class CashSessionOutletAlreadyOpenError extends Error {
  constructor(
    public readonly existingCode: string,
    detail?: { cashierName: string; openedAt: Date },
  ) {
    super(
      detail
        ? `Shift ${existingCode} masih dibuka oleh ${detail.cashierName} sejak ${shiftClock(detail.openedAt)}. ` +
            `${detail.cashierName} harus tutup shift dulu, atau Manajer/Owner menutupnya di halaman Riwayat Shift (/shift) → Rekap Harian.`
        : `Shift kasir outlet masih terbuka: ${existingCode}. Tutup shift aktif sebelum buka shift berikutnya.`,
    );
    this.name = "CashSessionOutletAlreadyOpenError";
  }
}

export class CashSessionDailyLimitError extends Error {
  constructor(usedShifts: Array<{ cashierName: string; openedAt: Date; closedAt: Date | null }> = []) {
    const used = usedShifts
      .map(
        (row, index) =>
          `Shift ${index + 1}: ${row.cashierName} ${shiftClock(row.openedAt)}–${row.closedAt ? shiftClock(row.closedAt) : "sekarang"}`,
      )
      .join("; ");
    super(
      `Shift 1 dan Shift 2 hari ini sudah terpakai${used ? ` (${used})` : ""}. ` +
        "Untuk shift tambahan, minta Manajer/Owner memasukkan PIN.",
    );
    this.name = "CashSessionDailyLimitError";
  }
}

export class CashSessionShiftMismatchError extends Error {
  constructor(
    public readonly expectedShift: number,
    public readonly requestedShift: number,
  ) {
    super(`Shift berikutnya adalah Shift ${expectedShift}, bukan Shift ${requestedShift}.`);
    this.name = "CashSessionShiftMismatchError";
  }
}

export class CashSessionForbiddenError extends Error {
  constructor() {
    super("Shift ini dibuka kasir lain. Hanya kasir pembuka atau Manajer/Owner yang boleh menutupnya.");
    this.name = "CashSessionForbiddenError";
  }
}

export class CashSessionAlreadyClosedError extends Error {
  constructor() {
    super("Cash session sudah ditutup sebelumnya — tidak bisa ditutup lagi.");
    this.name = "CashSessionAlreadyClosedError";
  }
}

export class CashSessionInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CashSessionInputError";
  }
}

/** B4: hitungan #1 ≠ #2 per pecahan dan hitungan #3 belum ada. */
export class CashSessionCountMismatchError extends Error {
  constructor(readonly mismatches: ReturnType<typeof denominationMismatches>) {
    super(
      `Hitungan #1 dan #2 berbeda di ${mismatches.map((item) => item.label).join(", ")}. Hitung sekali lagi (hitungan #3) sebelum tutup shift.`,
    );
    this.name = "CashSessionCountMismatchError";
  }
}

export class CashSessionSignOffRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CashSessionSignOffRequiredError";
  }
}

/** Total pembayaran QRIS (lunas) yang tercatat pada satu shift kasir. */
async function qrisRecordedForSession(
  db: Pick<ReturnType<typeof getDb>, "select">,
  cashSessionId: string,
) {
  const rows = await db
    .select({ method: payments.method, amount: payments.amount })
    .from(payments)
    .where(and(eq(payments.cashSessionId, cashSessionId), inArray(payments.status, shiftPaymentStatuses)));
  return rows
    .filter((row) => normalizePaymentMethod(row.method) === "qris")
    .reduce((sum, row) => sum + row.amount, 0);
}

/**
 * Owner/Manajer mencocokkan QRIS shift yang sudah ditutup dengan mutasi BNI
 * (kasir sering tidak memegang aplikasi merchant). Selisih QRIS dicatat
 * terpisah dari selisih laci tunai.
 */
export async function reconcileCashSessionQris(
  id: string,
  input: { qrisCounted: number; note?: string },
  garage: GarageSession,
) {
  const db = getDb();
  const [current] = await db.select().from(cashSessions).where(eq(cashSessions.id, id)).limit(1);
  if (!current) return null;
  if (garage.profile.role !== "Owner" && current.outletId !== garage.profile.outlet.id) {
    throw new CashSessionForbiddenError();
  }
  const qrisRecorded = await qrisRecordedForSession(db, id);
  const qrisDiscrepancy = input.qrisCounted - qrisRecorded;
  const [updated] = await db
    .update(cashSessions)
    .set({
      qrisRecorded,
      qrisCounted: input.qrisCounted,
      qrisDiscrepancy,
      qrisCheckedBy: garage.user.id,
      qrisCheckedAt: new Date(),
    })
    .where(eq(cashSessions.id, id))
    .returning();
  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Pencocokan QRIS shift",
    object: current.code,
    device: garage.profile.deviceLabel,
    status: qrisDiscrepancy === 0 ? "recorded" : "warning",
    metadata: { qrisRecorded, qrisCounted: input.qrisCounted, qrisDiscrepancy, note: input.note ?? null },
  });
  return updated;
}

/** Manajer/Owner boleh menutup shift kasir lain dan sign-off atas nama sendiri. */
function canSuperviseCashSession(role: Role) {
  return role === "Owner" || role === "Manajer";
}

type KasirShiftRow = {
  id: string;
  code: string;
  status: string;
  openedAt: Date;
  closedAt: Date | null;
  openedBy: string | null;
  cashierName: string;
};

/** Shift kasir (role Kasir) di outlet pada hari ini (WIB), urut jam buka. */
async function listTodayKasirShifts(
  db: Pick<ReturnType<typeof getDb>, "select">,
  outletId: string,
): Promise<KasirShiftRow[]> {
  const { start, end } = jakartaDayRange(jakartaDateKey(new Date()));
  return db
    .select({
      id: cashSessions.id,
      code: cashSessions.code,
      status: cashSessions.status,
      openedAt: cashSessions.openedAt,
      closedAt: cashSessions.closedAt,
      openedBy: cashSessions.openedBy,
      cashierName: user.name,
    })
    .from(cashSessions)
    .innerJoin(staffProfiles, eq(staffProfiles.userId, cashSessions.openedBy))
    .innerJoin(user, eq(user.id, cashSessions.openedBy))
    .where(
      and(
        eq(cashSessions.outletId, outletId),
        eq(staffProfiles.role, "Kasir"),
        gte(cashSessions.openedAt, start),
        lt(cashSessions.openedAt, end),
      ),
    )
    .orderBy(asc(cashSessions.openedAt));
}

/**
 * Status shift hari ini untuk dialog "Mulai Shift": siapa memakai Shift 1/2,
 * shift kasir yang masih terbuka, dan shift terbuka milik user sendiri.
 */
export async function getTodayCashShiftStatus(garage: GarageSession) {
  const db = getDb();
  const outletId = garage.profile.outlet.id;
  const [shifts, [myOpen]] = await Promise.all([
    listTodayKasirShifts(db, outletId),
    db
      .select({
        id: cashSessions.id,
        code: cashSessions.code,
        openedAt: cashSessions.openedAt,
        outletId: cashSessions.outletId,
        outletName: outlets.name,
      })
      .from(cashSessions)
      .leftJoin(outlets, eq(outlets.id, cashSessions.outletId))
      .where(and(eq(cashSessions.openedBy, garage.user.id), eq(cashSessions.status, "open")))
      .orderBy(desc(cashSessions.openedAt))
      .limit(1),
  ]);
  const [lastClosed] = await db
    .select({ floatLeft: cashSessions.floatLeft, code: cashSessions.code, closedAt: cashSessions.closedAt })
    .from(cashSessions)
    .where(and(eq(cashSessions.outletId, outletId), eq(cashSessions.status, "closed"), isNotNull(cashSessions.floatLeft)))
    .orderBy(desc(cashSessions.closedAt))
    .limit(1);
  const isKasir = garage.profile.role === "Kasir";
  const openByOther = shifts.find((row) => row.status === "open" && row.openedBy !== garage.user.id);
  return {
    shifts: shifts.map((row, index) => ({
      shiftNumber: index + 1,
      id: row.id,
      code: row.code,
      status: row.status,
      cashierName: row.cashierName,
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      mine: row.openedBy === garage.user.id,
    })),
    // Batas Shift 1/2 dan "1 shift kasir terbuka per outlet" hanya untuk role Kasir.
    appliesLimit: isKasir,
    nextShiftNumber: shifts.length + 1,
    limitReached: isKasir && shifts.length >= 2,
    openByOther:
      isKasir && openByOther
        ? {
            code: openByOther.code,
            cashierName: openByOther.cashierName,
            openedAt: openByOther.openedAt.toISOString(),
          }
        : null,
    // Modal yang ditinggal shift sebelumnya → saran modal awal shift ini.
    previousFloat: lastClosed
      ? { amount: lastClosed.floatLeft ?? 0, code: lastClosed.code, closedAt: lastClosed.closedAt?.toISOString() ?? null }
      : null,
    myOpenSession: myOpen
      ? {
          id: myOpen.id,
          code: myOpen.code,
          openedAt: myOpen.openedAt.toISOString(),
          outletName: myOpen.outletName ?? null,
          sameOutlet: myOpen.outletId === outletId,
        }
      : null,
  };
}

export async function createCashSession(input: CashSessionInput, garage: GarageSession) {
  // Owner 6 Nov 2026: modal awal bebas (kelipatan Rp100) sampai batas Pengaturan → Shift.
  const openingPolicy = await getAppSettings(garage.profile.outlet.id);
  const openingProblem = openingCashError(input.openingCash, openingPolicy.shiftOpeningCashMax ?? OPENING_CASH_DEFAULT_MAX);
  if (openingProblem) throw new OpeningCashInvalidError(openingProblem);
  const openingDenominations = Object.fromEntries(
    Object.entries(input.openingDenominations ?? {}).filter(
      ([key, qty]) => isValidDenominationKey(key) && Number.isInteger(qty) && qty > 0,
    ),
  );
  if (Object.keys(openingDenominations).length) {
    const counted = sumDenominations(openingDenominations);
    if (counted !== input.openingCash) throw new OpeningDenominationMismatchError(counted, input.openingCash);
  }
  const db = getDb();
  const outletId = garage.profile.outlet.id;
  let shiftNumber = input.shiftNumber;
  // Objek (bukan let) supaya TS tidak menyempitkan ke null setelah closure transaksi.
  const extra: {
    approver: { userId: string; name: string } | null;
    handover: (OpeningHandover & { previousCode: string | null; note: string | null }) | null;
  } = { approver: null, handover: null };
  // PIN dicek sebelum transaksi (lookup memakai koneksi DB terpisah).
  const managerPin = garage.profile.role === "Kasir" ? input.managerPin?.trim() : undefined;
  const pinApprover = managerPin
    ? await resolveApproverByPin(managerPin, garage, `cash-session-extra:${outletId}`)
    : null;

  const session = await db.transaction(async (tx) => {
    // Serialisasi buka shift per outlet: tanpa kunci ini dua tap/tablet yang
    // hampir bersamaan sama-sama lolos cek di bawah dan membuat dua sesi open.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`cash-session-open:${outletId}`}))`);

    // Guard: 1 kasir = 1 sesi terbuka pada satu waktu.
    const [existingOpen] = await tx
      .select({
        id: cashSessions.id,
        code: cashSessions.code,
        openedAt: cashSessions.openedAt,
        outletId: cashSessions.outletId,
        outletName: outlets.name,
      })
      .from(cashSessions)
      .leftJoin(outlets, eq(outlets.id, cashSessions.outletId))
      .where(
        and(
          eq(cashSessions.openedBy, garage.user.id),
          eq(cashSessions.status, "open"),
        ),
      )
      .limit(1);
    if (existingOpen) {
      throw new CashSessionAlreadyOpenError(existingOpen.code, {
        openedAt: existingOpen.openedAt,
        outletName: existingOpen.outletName ?? null,
        sameOutlet: existingOpen.outletId === outletId,
      });
    }

    if (garage.profile.role === "Kasir") {
      const todayShifts = await listTodayKasirShifts(tx, outletId);
      const outletOpen = todayShifts.find((row) => row.status === "open");
      // Shift kasir terbuka dari hari sebelumnya juga menahan laci yang sama.
      const [olderOpen] = outletOpen
        ? []
        : await tx
            .select({
              code: cashSessions.code,
              openedAt: cashSessions.openedAt,
              cashierName: user.name,
            })
            .from(cashSessions)
            .innerJoin(staffProfiles, eq(staffProfiles.userId, cashSessions.openedBy))
            .innerJoin(user, eq(user.id, cashSessions.openedBy))
            .where(
              and(
                eq(cashSessions.outletId, outletId),
                eq(cashSessions.status, "open"),
                eq(staffProfiles.role, "Kasir"),
              ),
            )
            .limit(1);
      const blocking = outletOpen ?? olderOpen;
      if (blocking) {
        throw new CashSessionOutletAlreadyOpenError(blocking.code, {
          cashierName: blocking.cashierName,
          openedAt: blocking.openedAt,
        });
      }

      const existingShiftCount = todayShifts.length;
      if (existingShiftCount >= 2) {
        // Shift tambahan (mis. kasir salah buka/tutup shift) hanya dengan PIN
        // Manajer/Owner yang hadir; tercatat di audit atas nama penyetuju.
        if (!pinApprover) {
          throw new CashSessionDailyLimitError(todayShifts);
        }
        extra.approver = { userId: pinApprover.userId, name: pinApprover.name };
      }

      const nextShiftNumber = existingShiftCount + 1;
      if (
        !extra.approver &&
        shiftNumber !== undefined &&
        shiftNumber !== nextShiftNumber
      ) {
        throw new CashSessionShiftMismatchError(nextShiftNumber, shiftNumber);
      }
      shiftNumber = nextShiftNumber;
    }

    const [outlet] = await tx
      .select()
      .from(outlets)
      .where(eq(outlets.id, outletId))
      .limit(1);

    // Fase 2 (Owner 10 Des 2026): modal hari ini = sisa laci shift tertutup terakhir outlet ini.
    const [previousClosed] = await tx
      .select({ code: cashSessions.code, floatLeft: cashSessions.floatLeft })
      .from(cashSessions)
      .where(and(eq(cashSessions.outletId, outletId), eq(cashSessions.status, "closed")))
      .orderBy(desc(cashSessions.closedAt))
      .limit(1);
    const handover = openingHandover(input.openingCash, previousClosed?.floatLeft ?? null);
    const handoverNote = input.openingHandoverNote?.trim() || null;
    const handoverProblem = openingHandoverNoteError(handover, handoverNote);
    if (handoverProblem && handover.status === "mismatch") {
      throw new OpeningHandoverMismatchError(handoverProblem, handover.expected, handover.difference);
    }
    extra.handover = { ...handover, previousCode: previousClosed?.code ?? null, note: handover.status === "mismatch" ? handoverNote : null };

    // 6 digit berulang tiap ±16,7 menit & code UNIQUE → buka shift bisa gagal acak.
    const code = `CS-${outlet?.code ?? "OUTLET"}-${uniqueStamp().toString().slice(-10)}`;
    const [created] = await tx
      .insert(cashSessions)
      .values({
        code,
        outletId,
        openingCash: input.openingCash,
        // Kas seharusnya = buku kas: mulai 0 lalu modal awal diposting sebagai baris
        // "opening" (nominal dari server, tidak diterima dari client).
        expectedCash: 0,
        ledgerMode: true,
        checklist: fallbackClosingChecklist,
        openingDenominations,
        openingExpectedFloat: extra.handover?.expected ?? null,
        openingHandoverNote: extra.handover?.note ?? null,
        openedBy: garage.user.id,
      })
      .returning();

    const opening = await postDrawerCash(tx, {
      sessionId: created.id,
      delta: input.openingCash,
      sourceType: "opening",
      sourceId: created.id,
      sourceRef: created.code,
      actorUserId: garage.user.id,
      idempotencyKey: `opening:${created.id}`,
    });

    return { ...created, expectedCash: opening?.balanceAfter ?? created.expectedCash };
  });

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Cash session opened",
    object: session.code,
    device: garage.profile.deviceLabel,
    metadata: {
      shiftNumber: shiftNumber ?? null,
      openingCash: input.openingCash,
      openingDenominations: Object.keys(openingDenominations).length ? openingDenominations : null,
      handover: extra.handover
        ? { status: extra.handover.status, expected: extra.handover.expected, difference: extra.handover.difference, previous: extra.handover.previousCode, note: extra.handover.note }
        : null,
      ...(extra.approver
        ? { extraShiftApprovedBy: extra.approver.name, extraShiftApproverId: extra.approver.userId }
        : {}),
    },
  });
  if (extra.approver) {
    await createAuditLog({
      actor: `${extra.approver.name} / PIN persetujuan`,
      action: "Shift kasir tambahan disetujui",
      object: session.code,
      device: garage.profile.deviceLabel,
      status: "warning",
      metadata: { cashier: garage.user.name, shiftNumber },
    });
  }

  return session;
}

// ─── Koreksi metode bayar ──────────────────────────────────────────────────
// Kasir salah tekan (pelanggan bayar QRIS tapi tercatat Cash, atau sebaliknya)
// membuat selisih laci palsu. Selama shift pembayaran itu masih terbuka, metode
// bisa dikoreksi: kas seharusnya ikut disesuaikan dan tercatat di audit.
// Kasir wajib PIN Manajer/Owner yang hadir; Manajer/Owner langsung.
export const CORRECTABLE_PAYMENT_METHODS = ["Cash", "QRIS", "Bank Transfer", "E-Wallet"] as const;
export type CorrectablePaymentMethod = (typeof CORRECTABLE_PAYMENT_METHODS)[number];

export class PaymentCorrectionError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status = 409,
  ) {
    super(message);
    this.name = "PaymentCorrectionError";
  }
}

export async function correctPaymentMethod(
  orderId: string,
  input: { paymentId?: string; method: CorrectablePaymentMethod; reason: string; managerPin?: string },
  garage: GarageSession,
) {
  const db = getDb();
  const isSupervisor = canSuperviseCashSession(garage.profile.role);
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new PaymentCorrectionError("Tulis alasan koreksi (min. 3 huruf).", "REASON_REQUIRED", 400);
  }
  // PIN dicek sebelum transaksi (lookup memakai koneksi DB terpisah).
  let approver: { userId: string; name: string } | null = isSupervisor
    ? { userId: garage.user.id, name: garage.user.name }
    : null;
  if (!isSupervisor) {
    const pin = input.managerPin?.trim();
    if (!pin) {
      throw new PaymentCorrectionError(
        "Koreksi metode bayar oleh kasir wajib PIN Manajer/Owner yang hadir.",
        "MANAGER_PIN_REQUIRED",
        403,
      );
    }
    const found = await resolveApproverByPin(pin, garage, `payment-method:${orderId}`);
    approver = { userId: found.userId, name: found.name };
  }

  const result = await db.transaction(async (tx) => {
    const [orderOutlet] = await tx
      .select({ outletId: orders.outletId })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    if (!orderOutlet || (orderOutlet.outletId && orderOutlet.outletId !== garage.profile.outlet.id)) {
      throw new PaymentCorrectionError("Order tidak ditemukan di outlet ini.", "NO_PAYMENT", 404);
    }
    const orderPayments = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), eq(payments.status, "captured")))
      .orderBy(asc(payments.createdAt));
    if (!orderPayments.length) {
      throw new PaymentCorrectionError("Order ini belum punya pembayaran lunas.", "NO_PAYMENT", 404);
    }
    const target = input.paymentId
      ? orderPayments.find((row) => row.id === input.paymentId)
      : orderPayments.length === 1
        ? orderPayments[0]
        : null;
    if (!target) {
      throw new PaymentCorrectionError(
        "Order ini dibayar split — pilih bagian pembayaran yang ingin dikoreksi.",
        "PAYMENT_REQUIRED",
        400,
      );
    }
    const fromGroup = normalizePaymentMethod(target.method);
    const toGroup = normalizePaymentMethod(input.method);
    if (fromGroup === toGroup) {
      throw new PaymentCorrectionError(`Metode sudah ${target.method}.`, "SAME_METHOD", 400);
    }
    if (!target.cashSessionId) {
      throw new PaymentCorrectionError(
        "Pembayaran ini tidak terikat shift kasir — koreksi lewat Keuangan.",
        "NO_SESSION",
      );
    }
    const [session] = await tx
      .select()
      .from(cashSessions)
      .where(eq(cashSessions.id, target.cashSessionId))
      .limit(1)
      .for("update");
    if (!session || session.status !== "open") {
      throw new PaymentCorrectionError(
        "Shift pembayaran ini sudah ditutup. Koreksi setelah tutup shift dilakukan Owner/Manajer di Keuangan.",
        "SESSION_CLOSED",
      );
    }
    const inScope =
      session.openedBy === garage.user.id ||
      (isSupervisor && (garage.profile.role === "Owner" || session.outletId === garage.profile.outlet.id));
    if (!inScope) {
      throw new PaymentCorrectionError(
        "Pembayaran ini milik shift kasir lain. Minta kasir tersebut atau Manajer/Owner.",
        "FORBIDDEN",
        403,
      );
    }

    // Laci: keluar dari Cash → kas seharusnya berkurang; masuk ke Cash → bertambah.
    const cashDelta = (toGroup === "cash" ? target.amount : 0) - (fromGroup === "cash" ? target.amount : 0);
    if (cashDelta !== 0) {
      // Buku kas: koreksi metode = baris tersendiri (bukan mengubah penjualan lama).
      await postDrawerCash(tx, {
        sessionId: session.id,
        delta: cashDelta,
        sourceType: "method_fix",
        sourceId: target.id,
        sourceRef: `${target.method} → ${input.method}`,
        actorUserId: garage.user.id,
        approverUserId: approver?.userId ?? null,
        note: reason,
        requireOpen: false,
      });
    }
    const correction = {
      from: target.method,
      to: input.method,
      reason,
      by: garage.user.name,
      approvedBy: approver?.name ?? null,
      at: new Date().toISOString(),
    };
    const previous = Array.isArray(target.metadata?.methodCorrections)
      ? (target.metadata.methodCorrections as unknown[])
      : [];
    await tx
      .update(payments)
      .set({
        method: input.method,
        metadata: { ...target.metadata, methodCorrections: [...previous, correction] },
      })
      .where(eq(payments.id, target.id));
    const [order] = await tx
      .select({ orderNo: orders.orderNo })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);
    // Kas seharusnya tidak dikembalikan: kasir tutup shift secara "blind".
    return {
      orderNo: order?.orderNo ?? orderId,
      paymentId: target.id,
      amount: target.amount,
      from: target.method,
      to: input.method,
      cashDelta,
      sessionCode: session.code,
    };
  });

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Koreksi metode bayar",
    object: result.orderNo,
    device: garage.profile.deviceLabel,
    status: "warning",
    metadata: { ...result, reason, approvedBy: approver?.name ?? null, approverId: approver?.userId ?? null },
  });
  return result;
}

export async function closeCashSession(
  id: string,
  input: CloseCashSessionInput,
  garage: GarageSession,
) {
  const db = getDb();
  const isSupervisor = canSuperviseCashSession(garage.profile.role);

  // Sign-off hanya sah dari Manajer/Owner: yang login sendiri, atau yang
  // hadir dan memasukkan PIN di tablet kasir. Checkbox dari kasir tidak cukup.
  let signer: { userId: string; name: string } | null = null;
  const managerPin = input.managerPin?.trim();
  if (managerPin) {
    const approver = await resolveApproverByPin(managerPin, garage, `cash-session:${id}`);
    signer = { userId: approver.userId, name: approver.name };
  } else if (input.managerSignOff) {
    if (!isSupervisor) {
      throw new CashSessionSignOffRequiredError(
        "Sign-off manajer wajib dengan PIN Manajer/Owner yang hadir.",
      );
    }
    signer = { userId: garage.user.id, name: garage.user.name };
  }

  // Wire: shiftDiscrepancyThreshold & shiftRequireManagerSignoff dari
  // /control/settings → Shift & Cash
  const policy = await getAppSettings(garage.profile.outlet.id);
  const countedCash = countedCashFromDenominations(input.denominations);
  // P3: hitungan pecahan wajib di backend. Tanpa pecahan hanya tutup darurat
  // dengan alasan tertulis + PIN/sesi Manajer/Owner (tercatat di shift).
  const countSkippedReason = countedCash === null ? input.countSkippedReason?.trim() || null : null;
  if (countedCash === null) {
    if (!countSkippedReason || countSkippedReason.length < 5) {
      throw new CashSessionInputError(
        "Hitung pecahan uang di laci sebelum tutup shift. Tanpa pecahan hanya untuk tutup darurat dengan alasan + PIN Manajer.",
      );
    }
    if (!signer) {
      throw new CashSessionSignOffRequiredError(
        "Tutup shift tanpa hitungan pecahan wajib disetujui Manajer/Owner dengan PIN.",
      );
    }
  }
  // B4 (PRD §10.8): hitung ulang #2 blind di form terpisah. #1 ≠ #2 per pecahan →
  // hitungan #3 wajib dan menjadi hitungan sah kasir. Semua hitungan disimpan append-only.
  const counts: Array<{ kind: "count_1" | "count_2" | "count_3"; denominations: Record<string, number>; total: number }> = [];
  let acceptedDenominations = input.denominations ?? {};
  let acceptedCount = countedCash;
  let countMismatch: ReturnType<typeof denominationMismatches> = [];
  if (countedCash !== null) {
    counts.push({ kind: "count_1", denominations: input.denominations!, total: countedCash });
    const secondCount = countedCashFromDenominations(input.recountDenominations);
    if (secondCount === null && policy.shiftRequireDoubleCount) {
      throw new CashSessionInputError(
        "Hitung ulang uang di laci (hitungan #2) sebelum tutup shift — isi form baru, jangan salin hitungan #1.",
      );
    }
    if (secondCount !== null) {
      counts.push({ kind: "count_2", denominations: input.recountDenominations!, total: secondCount });
      countMismatch = denominationMismatches(input.denominations, input.recountDenominations);
      if (countMismatch.length) {
        const thirdCount = countedCashFromDenominations(input.thirdCountDenominations);
        if (thirdCount === null) throw new CashSessionCountMismatchError(countMismatch);
        counts.push({ kind: "count_3", denominations: input.thirdCountDenominations!, total: thirdCount });
        acceptedDenominations = input.thirdCountDenominations!;
        acceptedCount = thirdCount;
      }
    }
  }
  const actualCash = acceptedCount ?? input.actualCash;
  // Owner 29 Okt 2026: kasir catat setoran saat tutup shift. Ada setoran → rekening tujuan wajib.
  // Fase 2 (Owner 10 Des 2026, menggantikan "modal tetap" 6 Des): Kasir mengisi nominal yang BENAR-BENAR
  // ditransfer (uang bulat); modal besok = uang dihitung − transfer. Manajer/Owner boleh format lama floatLeft.
  const split = resolveCloseSplit({
    actualCash,
    depositAmount: input.depositAmount,
    floatLeft: input.floatLeft,
    // Form POS Kasir selalu mengirim depositAmount (wajib di UI). Klien lama tanpa nominal = semua tetap di laci
    // dan floatLeft null (tanpa acuan serah-terima besok) — aman bagi buku kas, tidak menebak nominal.
    // Review #301: floatLeft format lama hanya untuk Manajer/Owner; Kasir yang mengirim floatLeft wajib menyertakan
    // nominal transfer (setoran tidak boleh disimpulkan dari dihitung − ditinggal).
    requireDepositAmount: !isSupervisor && input.floatLeft !== undefined,
  });
  if (!split.ok) throw new CashSessionInputError(split.message);
  const depositAccountValid = Boolean(input.depositAccount && (DEPOSIT_ACCOUNTS as readonly string[]).includes(input.depositAccount));
  const closeFloat = split.floatLeft;
  const closeDeposit = split.deposit;
  if (closeDeposit > 0 && !depositAccountValid) {
    throw new CashSessionInputError(
      `Pilih rekening tujuan setoran (Rekening Jago / BNI) untuk ${idrFormatter.format(closeDeposit)} yang ditransfer.`,
    );
  }
  const splitGiven = input.depositAmount !== undefined || input.floatLeft !== undefined;
  const now = new Date();
  const actor = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;

  const resetTableMode = input.resetTableMode ?? (input.resetTables ? "all" : "none");
  const effectiveResetTableMode =
    resetTableMode === "all" && !isSupervisor ? "completed" : resetTableMode;

  type VarianceNotice = { status: "review" | "critical"; discrepancy: number; code: string; outletId: string | null; cashier: string };
  let varianceNotice: VarianceNotice | null = null;
  const closed = await db.transaction(async (tx) => {
    // FOR UPDATE: transaksi POS/QR yang sedang berjalan memegang kunci baris
    // sesi ini, jadi tutup shift menunggu sampai kas mereka masuk ke expectedCash.
    const [current] = await tx
      .select()
      .from(cashSessions)
      .where(eq(cashSessions.id, id))
      .limit(1)
      .for("update");

    if (!current) {
      return null;
    }

    const ownSession = current.openedBy === garage.user.id;
    const supervisorInScope =
      isSupervisor &&
      (garage.profile.role === "Owner" || current.outletId === garage.profile.outlet.id);
    if (!ownSession && !supervisorInScope) {
      throw new CashSessionForbiddenError();
    }

    // Anti close ganda: kalau session sudah closed, tolak — kasir/manager harus tahu.
    if (current.status === "closed") {
      throw new CashSessionAlreadyClosedError();
    }

    // Shift buku kas: kas seharusnya = Σ buku kas laci (sumber tunggal); cache harus sama.
    const expectedCash = current.ledgerMode ? await drawerBalance(id, tx) : current.expectedCash;
    if (current.ledgerMode && expectedCash !== current.expectedCash) {
      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor: "Sistem",
        action: "Cache kas laci beda dengan buku kas",
        object: current.code,
        device: garage.profile.deviceLabel,
        status: "warning",
        metadata: { cashSessionId: id, cache: current.expectedCash, ledger: expectedCash },
      });
    }
    const discrepancy = actualCash - expectedCash;
    const discrepancyStatus = cashDiscrepancyStatus(
      discrepancy,
      Number(policy.shiftDiscrepancyThreshold) || 50_000,
    );

    // Kalau policy on AND discrepancy critical, tutup shift WAJIB disertai
    // sign-off Manajer/Owner. Selain itu, sign-off optional.
    if (policy.shiftRequireManagerSignoff && discrepancyStatus === "critical" && !signer) {
      throw new CashSessionSignOffRequiredError(
        "Selisih kas melewati batas. Minta Manajer/Owner memasukkan PIN untuk sign-off tutup shift.",
      );
    }

    const qrisRecorded = await qrisRecordedForSession(tx, id);
    const qrisCounted = input.qrisCounted ?? null;
    if (qrisCounted !== null && qrisCounted !== qrisRecorded && (input.closingNote?.trim().length ?? 0) < 5) {
      throw new CashSessionInputError("Selisih QRIS masih ada. Periksa mutasi dan tulis catatan minimal 5 karakter sebelum menutup shift.");
    }
    const floatLeft = splitGiven ? closeFloat : null;

    const [closedSession] = await tx
      .update(cashSessions)
      .set({
        // Kas seharusnya yang dipakai menghitung selisih (buku kas untuk shift buku kas).
        expectedCash,
        actualCash,
        discrepancy,
        discrepancyStatus,
        qrisRecorded,
        qrisCounted,
        qrisDiscrepancy: qrisCounted === null ? null : qrisCounted - qrisRecorded,
        qrisCheckedBy: qrisCounted === null ? null : garage.user.id,
        qrisCheckedAt: qrisCounted === null ? null : now,
        floatLeft,
        depositAmount: floatLeft === null ? null : actualCash - floatLeft,
        checklist: input.checklist?.length ? input.checklist : current.checklist,
        denominations: acceptedDenominations,
        countSkippedReason,
        closingNote: input.closingNote?.trim() || null,
        status: "closed",
        closedBy: garage.user.id,
        closedAt: now,
        managerSignOffBy: signer?.userId ?? null,
        managerSignOffAt: signer ? now : null,
      })
      .where(and(eq(cashSessions.id, id), eq(cashSessions.status, "open")))
      .returning();

    if (!closedSession) {
      throw new CashSessionAlreadyClosedError();
    }

    if (counts.length) {
      await tx.insert(cashSessionCounts).values(
        counts.map((count) => ({ ...count, cashSessionId: id, countedBy: garage.user.id })),
      );
    }

    // Tutup laci di buku kas (selisih → setoran → modal ditinggal); kas seharusnya tetap beku.
    let depositMovement: { id: string; refNo: string | null } | null = null;
    if (current.ledgerMode) {
      const closing = await postShiftClosing(tx, {
        sessionId: id,
        sessionCode: current.code,
        outletId: current.outletId,
        expectedCash,
        actualCash,
        floatLeft: closeFloat,
        depositAccount: closeDeposit > 0 ? (input.depositAccount as CashAccount) : null,
        actorUserId: garage.user.id,
        occurredAt: now,
      });
      if (closing.deposit > 0) {
        const setoran = resolveCashDrawerCategory("out", "setoran")!;
        const movementOutletId = current.outletId ?? garage.profile.outlet.id;
        const refNo = await nextCashMovementRefNo(tx, movementOutletId, now);
        const [row] = await tx
          .insert(cashMovements)
          .values({
            cashSessionId: id,
            outletId: movementOutletId,
            refNo,
            type: "cash_out",
            category: setoran.label,
            categoryKey: setoran.key,
            cashGroup: setoran.group,
            description: `Setoran tutup shift ${current.code}`,
            amount: closing.deposit,
            status: "recorded",
            counterparty: garage.user.name,
            depositAccount: input.depositAccount!,
            ledgerEntryId: closing.posted.deposit ?? null,
            movementAt: now,
            createdBy: garage.user.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: cashMovements.id, refNo: cashMovements.refNo });
        depositMovement = row;
        await tx.insert(auditLogs).values({
          ...cashMovementAuditBase(garage),
          action: "Setoran tutup shift",
          object: `${refNo} · ${DEPOSIT_ACCOUNT_LABEL[input.depositAccount!]} · ${current.code}`,
          status: "recorded",
          metadata: {
            cashMovementId: row.id,
            refNo,
            cashSessionId: id,
            actionType: "close_deposit",
            amount: closing.deposit,
            depositAccount: input.depositAccount,
            floatLeft: closeFloat,
            variance: closing.variance,
          },
        });
      }
    }

    const resetTableSet = {
      status: "empty",
      currentOrderId: null,
      needsCleaning: false,
      cleanedAt: now,
      lastStatusAt: now,
      updatedAt: now,
    };
    const resetTables =
      current.outletId && effectiveResetTableMode === "all"
        ? await tx
            .update(tableSessions)
            .set(resetTableSet)
            .where(eq(tableSessions.outletId, current.outletId))
            .returning({ id: tableSessions.id })
        : current.outletId && effectiveResetTableMode === "completed"
          ? await tx
              .update(tableSessions)
              .set(resetTableSet)
              .where(
                and(
                  eq(tableSessions.outletId, current.outletId),
                  or(
                    inArray(tableSessions.status, ["paid", "rejected", "needs_cleaning"]),
                    eq(tableSessions.needsCleaning, true),
                  ),
                ),
              )
              .returning({ id: tableSessions.id })
          : [];

    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: "Cash session closed",
      object: current.code,
      device: garage.profile.deviceLabel,
      status: discrepancyStatus === "critical" ? "critical" : "recorded",
      metadata: {
        discrepancy,
        discrepancyStatus,
        countedCash,
        actualCash,
        countSkippedReason,
        managerSignOff: Boolean(signer),
        managerSignOffBy: signer?.userId ?? null,
        managerSignOffVia: managerPin ? "pin" : signer ? "session" : null,
        closedOtherCashier: !ownSession,
        counts: counts.map((count) => ({ kind: count.kind, total: count.total })),
        countMismatch: countMismatch.map((item) => item.key),
        resetTableMode: effectiveResetTableMode,
        qrisRecorded,
        qrisCounted,
        floatLeft,
        depositAmount: floatLeft === null ? null : actualCash - floatLeft,
      },
    });

    // Selisih kas di luar toleransi (review/critical) masuk antrean Persetujuan.
    // Disetujui → sign-off Manajer tercatat di shift. Ditolak → perlu investigasi.
    // Selisih "minor" tidak dieskalasi, tapi tetap wajib diakui saat verifikasi.
    if (discrepancyStatus === "review" || discrepancyStatus === "critical") {
      varianceNotice = { status: discrepancyStatus, discrepancy, code: current.code, outletId: current.outletId, cashier: actor };
      const direction = discrepancy < 0 ? "kurang" : "lebih";
      await tx
        .insert(approvals)
        .values({
          id: `APP-CASH-${current.id}`,
          type: "Selisih kas",
          requester: actor,
          requesterPhone: null,
          amount: idrFormatter.format(Math.abs(discrepancy)),
          reason: `Kas ${direction} saat tutup shift ${current.code}: seharusnya ${idrFormatter.format(expectedCash)}, dihitung ${idrFormatter.format(actualCash)}${input.closingNote?.trim() ? ` · ${input.closingNote.trim()}` : ""}${signer ? ` · sudah sign-off ${signer.name}` : ""}`,
          risk: discrepancyStatus === "critical" ? "high" : "medium",
          age: "baru saja",
          status: "pending",
          // SA-03: penutup shift = pemohon (tidak boleh menyetujui selisihnya sendiri).
          payload: { cashSessionId: current.id, requestedBy: garage.user.id } satisfies ApprovalPayload,
          outletId: current.outletId ?? null,
          amountValue: Math.abs(discrepancy),
        })
        .onConflictDoNothing();
    }

    if (effectiveResetTableMode !== "none") {
      await tx.insert(auditLogs).values({
        time: nowTimeLabel(),
        actor,
        action:
          effectiveResetTableMode === "all"
            ? "Reset all tables after closing shift"
            : "Reset completed tables after closing shift",
        object: current.code,
        device: garage.profile.deviceLabel,
        status: "recorded",
        metadata: {
          cashSessionId: current.id,
          outletId: current.outletId,
          requestedResetTableMode: resetTableMode,
          resetTableMode: effectiveResetTableMode,
          resetTableCount: resetTables.length,
        },
      });
    }

    return {
      ...closedSession,
      resetTables: {
        requested: effectiveResetTableMode !== "none",
        mode: effectiveResetTableMode,
        count: resetTables.length,
      },
      // Setoran yang tercatat saat tutup (null = tidak ada setoran / shift format lama).
      deposit: depositMovement
        ? { id: depositMovement.id, refNo: depositMovement.refNo, amount: closeDeposit, account: input.depositAccount ?? null }
        : null,
    };
  });
  // V2 (F-09): selisih di luar toleransi langsung sampai ke Owner/Manajer (bukan
  // hanya badge Persetujuan / suara di perangkat kasir). Nominal hanya untuk manajemen.
  // (diisi di dalam callback transaksi — TS tidak melihatnya, jadi tipe ditegaskan)
  const notice = varianceNotice as VarianceNotice | null;
  if (notice) {
    await notifyStaff({
      outletId: notice.outletId,
      audience: "management",
      kind: "cash_variance",
      severity: notice.status === "critical" ? "urgent" : "warning",
      title: `Selisih kas ${notice.status === "critical" ? "KRITIS" : "perlu ditinjau"} · ${notice.code}`,
      body: `Kas ${notice.discrepancy < 0 ? "kurang" : "lebih"} ${idrFormatter.format(Math.abs(notice.discrepancy))} · ${notice.cashier}`,
      url: "/os?module=approvals",
      dedupKey: `cash_variance:${id}`,
    }).catch(() => null);
  }
  return closed;
}

// ─── Cashier shift history & reporting ─────────────────

export async function approveCashSessionDiscrepancy(
  id: string,
  garage: GarageSession,
  note?: string,
) {
  const db = getDb();
  const [current] = await db.select().from(cashSessions).where(eq(cashSessions.id, id)).limit(1);
  if (!current) return null;
  if (current.status !== "closed") {
    throw new Error("Shift harus ditutup sebelum approval selisih kas.");
  }
  // SA-03 pemisahan tugas (sama dengan reviewCashSession): pembuka/penutup shift tidak menyetujui
  // selisihnya sendiri. Owner boleh, ditandai "tanpa pemeriksa kedua" di audit.
  const ownShift = current.openedBy === garage.user.id || current.closedBy === garage.user.id;
  if (ownShift && garage.profile.role !== "Owner") {
    throw new Error("Shift ini milik Anda — selisihnya harus disetujui Manajer lain atau Owner.");
  }

  const now = new Date();
  // Sign-off yang sudah ada (mis. PIN Manajer saat tutup shift) tidak ditimpa.
  const [approved] = current.managerSignOffBy
    ? [current]
    : await db
        .update(cashSessions)
        .set({
          managerSignOffBy: garage.user.id,
          managerSignOffAt: now,
        })
        .where(eq(cashSessions.id, id))
        .returning();

  await createAuditLog({
    actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
    action: "Approve cash session discrepancy",
    object: current.code,
    device: garage.profile.deviceLabel,
    status: current.discrepancyStatus === "critical" ? "critical" : "approved",
    metadata: {
      cashSessionId: current.id,
      discrepancy: current.discrepancy,
      discrepancyStatus: current.discrepancyStatus,
      note: note?.trim() || null,
      selfVerified: ownShift,
      existingSignOffBy: current.managerSignOffBy ?? null,
    },
  });

  return approved;
}

const GARAGE_REPORT_TIME_ZONE = "Asia/Jakarta";

function jakartaDateKey(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: GARAGE_REPORT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function jakartaDayRange(dateKey: string) {
  const start = new Date(`${dateKey}T00:00:00+07:00`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

function shiftLabelForNumber(shiftNumber: number) {
  return `Shift ${shiftNumber}`;
}

type ShiftLabelBaseRow = {
  id: string;
  outletId: string | null;
  openedAt: Date;
};

async function withDailyShiftLabels<T extends ShiftLabelBaseRow>(rows: T[]) {
  if (!rows.length) return [];

  const dateKeys = Array.from(new Set(rows.map((row) => jakartaDateKey(row.openedAt))));
  const ranges = dateKeys.map(jakartaDayRange);
  const rangeStart = new Date(Math.min(...ranges.map((range) => range.start.getTime())));
  const rangeEnd = new Date(Math.max(...ranges.map((range) => range.end.getTime())));

  const peerRows = await getDb()
    .select({
      id: cashSessions.id,
      outletId: cashSessions.outletId,
      openedAt: cashSessions.openedAt,
    })
    .from(cashSessions)
    .where(and(gte(cashSessions.openedAt, rangeStart), lt(cashSessions.openedAt, rangeEnd)))
    .orderBy(asc(cashSessions.openedAt));

  const shiftIndex = new Map<string, number>();
  const groupCounts = new Map<string, number>();
  for (const peer of peerRows) {
    const key = `${peer.outletId ?? "no-outlet"}:${jakartaDateKey(peer.openedAt)}`;
    const nextNumber = (groupCounts.get(key) ?? 0) + 1;
    groupCounts.set(key, nextNumber);
    shiftIndex.set(peer.id, nextNumber);
  }

  return rows.map((row) => {
    const businessDate = jakartaDateKey(row.openedAt);
    const shiftNumber = shiftIndex.get(row.id) ?? 1;
    return {
      ...row,
      businessDate,
      shiftNumber,
      shiftLabel: shiftLabelForNumber(shiftNumber),
    };
  });
}

/** Satu definisi "tunai" untuk laci kas (Cash/Tunai; "Cashier" lama = tunai). */
function isCashMethod(method: string | null | undefined) {
  return normalizePaymentMethod(String(method ?? "")) === "cash";
}

function normalizePaymentMethod(method: string) {
  const value = method.toLowerCase();
  if (value.includes("cash") || value.includes("tunai")) return "cash";
  if (value.includes("qris")) return "qris";
  if (value.includes("transfer") || value.includes("bank")) return "transfer";
  if (value.includes("wallet") || value.includes("e-wallet")) return "ewallet";
  if (value.includes("card") || value.includes("kartu")) return "card";
  return value;
}

export async function getActiveCashSessionForCashier(cashierUserId: string) {
  const [row] = await getDb()
    .select({
      id: cashSessions.id,
      code: cashSessions.code,
      status: cashSessions.status,
      openingCash: cashSessions.openingCash,
      expectedCash: cashSessions.expectedCash,
      actualCash: cashSessions.actualCash,
      discrepancy: cashSessions.discrepancy,
      discrepancyStatus: cashSessions.discrepancyStatus,
      outletId: cashSessions.outletId,
      managerSignOffAt: cashSessions.managerSignOffAt,
      openedAt: cashSessions.openedAt,
      closedAt: cashSessions.closedAt,
      outletCode: outlets.code,
    })
    .from(cashSessions)
    .leftJoin(outlets, eq(outlets.id, cashSessions.outletId))
    .where(
      and(eq(cashSessions.openedBy, cashierUserId), eq(cashSessions.status, "open")),
    )
    .orderBy(desc(cashSessions.openedAt))
    .limit(1);
  if (!row) return null;
  const [labeled] = await withDailyShiftLabels([row]);
  if (!labeled) return null;
  return {
    ...labeled,
    openedAt: labeled.openedAt.toISOString(),
    closedAt: labeled.closedAt?.toISOString() ?? null,
    managerSignOffAt: labeled.managerSignOffAt?.toISOString() ?? null,
  };
}

export async function listCashSessionsForCashier(
  cashierUserId: string,
  params: { from?: Date; to?: Date; limit?: number; offset?: number } = {},
) {
  const limit = Math.max(1, Math.min(100, params.limit ?? 30));
  const offset = Math.max(0, params.offset ?? 0);
  const db = getDb();

  const filters = [eq(cashSessions.openedBy, cashierUserId)];
  if (params.from) filters.push(gte(cashSessions.openedAt, params.from));
  if (params.to) filters.push(lte(cashSessions.openedAt, params.to));
  const whereClause = and(...filters);

  const [rows, totalRows] = await Promise.all([
    db
      .select({
        id: cashSessions.id,
        code: cashSessions.code,
        status: cashSessions.status,
        openingCash: cashSessions.openingCash,
        expectedCash: cashSessions.expectedCash,
        actualCash: cashSessions.actualCash,
        discrepancy: cashSessions.discrepancy,
        discrepancyStatus: cashSessions.discrepancyStatus,
        outletId: cashSessions.outletId,
        managerSignOffAt: cashSessions.managerSignOffAt,
        openedAt: cashSessions.openedAt,
        closedAt: cashSessions.closedAt,
        outletCode: outlets.code,
      })
      .from(cashSessions)
      .leftJoin(outlets, eq(outlets.id, cashSessions.outletId))
      .where(whereClause)
      .orderBy(desc(cashSessions.openedAt))
      .limit(limit)
      .offset(offset),
    db.select({ c: count(cashSessions.id) }).from(cashSessions).where(whereClause),
  ]);

  const labeledRows = await withDailyShiftLabels(rows);

  return {
    rows: labeledRows.map((row) => ({
      ...row,
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      managerSignOffAt: row.managerSignOffAt?.toISOString() ?? null,
    })),
    total: Number(totalRows[0]?.c ?? 0),
    hasMore: offset + rows.length < Number(totalRows[0]?.c ?? 0),
  };
}

export type CashSessionTransactionsResult = {
  session: {
    id: string;
    code: string;
    status: string;
    openingCash: number;
    expectedCash: number;
    actualCash: number | null;
    discrepancy: number;
    discrepancyStatus: string;
    openedAt: string;
    closedAt: string | null;
    businessDate: string;
    shiftNumber: number;
    shiftLabel: string;
    managerSignOffAt: string | null;
    outletCode: string | null;
    openedByName: string | null;
    closedByName: string | null;
    reviewStatus: string;
    reviewNote: string | null;
    reviewedAt: string | null;
    openingVerifiedAt: string | null;
    openingCounted: boolean;
    countSkippedReason: string | null;
    recountCash: number | null;
    discrepancyAcknowledged: boolean;
    reviewSelfVerified: boolean;
    /** B4: status final Owner (pending/approved/approved_with_exception/returned/legacy). */
    finalStatus: string;
    finalNote: string | null;
    finalDecidedAt: string | null;
    /** Yang melihat = pemilik shift (buka/tutup) → Manajer tidak boleh memverifikasi sendiri. */
    viewerOwnsShift: boolean;
    /** Modal ditinggal di laci & nominal disetor saat tutup (null selama shift buka). */
    floatLeft: number | null;
    depositAmount: number | null;
  };
  orders: Array<{
    id: string;
    orderNo: string;
    status: string;
    total: number;
    subtotal: number;
    service: number;
    tax: number;
    discount: number;
    tableLabel: string;
    channel: string;
    customerName: string | null;
    createdAt: string;
    payments: Array<{ method: string; amount: number; status: string; cashSessionId?: string | null }>;
    /** Tagihan buatan staf (Bayar nanti/waiter), Fase 1.7. */
    staffOrder: boolean;
  }>;
};

const shiftPaymentStatuses = ["captured", "paid", "settled", "success"];

export async function getCashSessionTransactions(
  sessionId: string,
  cashierUserId: string,
  options: { allowAll?: boolean; outletId?: string } = {},
): Promise<CashSessionTransactionsResult | null> {
  const db = getDb();
  const [session] = await db
    .select({
      session: cashSessions,
      outletCode: outlets.code,
    })
    .from(cashSessions)
    .leftJoin(outlets, eq(outlets.id, cashSessions.outletId))
    .where(eq(cashSessions.id, sessionId))
    .limit(1);
  if (!session) return null;
  if (options.outletId !== undefined && session.session.outletId !== options.outletId) return null;
  if (!options.allowAll && session.session.openedBy !== cashierUserId) return null;
  const [labeledSession] = await withDailyShiftLabels([session.session]);
  if (!labeledSession) return null;
  const sessionCashierId = session.session.openedBy ?? cashierUserId;

  const openedByName = session.session.openedBy
    ? (await db
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, session.session.openedBy))
        .limit(1))[0]?.name ?? null
    : null;
  const closedByName = session.session.closedBy
    ? (await db
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, session.session.closedBy))
        .limit(1))[0]?.name ?? null
    : null;

  const closedAt = session.session.closedAt ?? new Date();
  // Order milik shift = order yang pembayarannya masuk ke sesi kas ini
  // (termasuk order QR yang dibayar kasir ini) + order buatan kasir ini yang
  // DIBUAT selama shift (mis. belum bayar / void). Dulu memakai `updatedAt`,
  // sehingga refund/void/ubah status setelah tutup shift menggeser order
  // keluar-masuk laporan shift yang sudah ditutup.
  const sessionPaymentOrders = await db
    .selectDistinct({ orderId: payments.orderId })
    .from(payments)
    .where(eq(payments.cashSessionId, sessionId));
  const paidOrderIds = sessionPaymentOrders
    .map((row) => row.orderId)
    .filter((id): id is string => Boolean(id));
  const orderRows = await db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      status: orders.status,
      total: orders.total,
      subtotal: orders.subtotal,
      service: orders.service,
      tax: orders.tax,
      discount: orders.discount,
      tableLabel: orders.tableLabel,
      channel: orders.channel,
      customerName: orders.customerName,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(
      or(
        paidOrderIds.length ? inArray(orders.id, paidOrderIds) : sql`false`,
        and(
          eq(orders.createdBy, sessionCashierId),
          session.session.outletId ? eq(orders.outletId, session.session.outletId) : undefined,
          gte(orders.createdAt, session.session.openedAt),
          lt(orders.createdAt, closedAt),
        ),
      ),
    )
    .orderBy(desc(orders.createdAt));

  const orderIds = orderRows.map((o) => o.id);
  const paymentMap = new Map<
    string,
    Array<{ id: string; method: string; amount: number; status: string; cashSessionId: string | null }>
  >();
  /** Tagihan buatan staf (Bayar nanti/waiter) — label laporan "Dine-in kasir/waiter", bukan "QR Table" (Fase 1.7). */
  const staffOrderIds = new Set<string>();
  if (orderIds.length) {
    const paymentRows = await db
      .select({
        id: payments.id,
        orderId: payments.orderId,
        method: payments.method,
        amount: payments.amount,
        status: payments.status,
        cashSessionId: payments.cashSessionId,
        metadata: payments.metadata,
      })
      .from(payments)
      .where(inArray(payments.orderId, orderIds))
      .orderBy(asc(payments.createdAt), asc(payments.id));
    for (const p of paymentRows) {
      if (!p.orderId) continue;
      const list = paymentMap.get(p.orderId) ?? [];
      list.push({ id: p.id, method: p.method, amount: p.amount, status: p.status, cashSessionId: p.cashSessionId });
      paymentMap.set(p.orderId, list);
      if (isStaffOrderPayment(p)) staffOrderIds.add(p.orderId);
    }
  }

  return {
    session: {
      id: labeledSession.id,
      code: labeledSession.code,
      status: labeledSession.status,
      openingCash: labeledSession.openingCash,
      expectedCash: labeledSession.expectedCash,
      actualCash: labeledSession.actualCash,
      discrepancy: labeledSession.discrepancy,
      discrepancyStatus: labeledSession.discrepancyStatus,
      openedAt: labeledSession.openedAt.toISOString(),
      closedAt: labeledSession.closedAt?.toISOString() ?? null,
      businessDate: labeledSession.businessDate,
      shiftNumber: labeledSession.shiftNumber,
      shiftLabel: labeledSession.shiftLabel,
      managerSignOffAt: labeledSession.managerSignOffAt?.toISOString() ?? null,
      outletCode: session.outletCode,
      openedByName,
      closedByName,
      reviewStatus: session.session.reviewStatus,
      reviewNote: session.session.reviewNote,
      reviewedAt: session.session.reviewedAt?.toISOString() ?? null,
      openingVerifiedAt: session.session.openingVerifiedAt?.toISOString() ?? null,
      openingCounted: Object.keys(session.session.openingDenominations ?? {}).length > 0,
      countSkippedReason: session.session.countSkippedReason,
      recountCash: session.session.recountCash,
      discrepancyAcknowledged: session.session.discrepancyAcknowledged,
      reviewSelfVerified: session.session.reviewSelfVerified,
      finalStatus: session.session.finalStatus,
      finalNote: session.session.finalNote,
      finalDecidedAt: session.session.finalDecidedAt?.toISOString() ?? null,
      /** Modal ditinggal di laci & nominal disetor saat tutup (null selama shift buka). */
      floatLeft: session.session.floatLeft ?? null,
      depositAmount: session.session.depositAmount ?? null,
      viewerOwnsShift: session.session.openedBy === cashierUserId || session.session.closedBy === cashierUserId,
    },
    orders: orderRows.map((o) => ({
      ...o,
      createdAt: o.createdAt.toISOString(),
      payments: paymentMap.get(o.id) ?? [],
      staffOrder: staffOrderIds.has(o.id),
    })),
  };
}

export async function getCashSessionSummary(
  sessionId: string,
  cashierUserId: string,
  options: { allowAll?: boolean; outletId?: string } = {},
) {
  const data = await getCashSessionTransactions(sessionId, cashierUserId, options);
  if (!data) return null;

  // Penjualan mengikuti pelunasan terakhir. Penerimaan mengikuti setiap pembayaran per shift.
  const paid = data.orders.filter(o => o.status === "paid" &&
    o.payments.filter(p => shiftPaymentStatuses.includes(p.status)).at(-1)?.cashSessionId === sessionId);
  const refunded = data.orders.filter((o) =>
    ["refunded", "void", "voided", "cancelled"].includes(o.status),
  );
  const grossSales = paid.reduce((sum, o) => sum + o.total, 0);
  const subtotalSum = paid.reduce((sum, o) => sum + o.subtotal, 0);
  const serviceSum = paid.reduce((sum, o) => sum + o.service, 0);
  const taxSum = paid.reduce((sum, o) => sum + o.tax, 0);
  const discountSum = paid.reduce((sum, o) => sum + o.discount, 0);

  const methodMap = new Map<string, { count: number; total: number }>();
  for (const order of data.orders) {
    for (const p of order.payments) {
      if (!shiftPaymentStatuses.includes(p.status) || p.cashSessionId !== sessionId) continue;
      const cur = methodMap.get(p.method) ?? { count: 0, total: 0 };
      cur.count += 1;
      cur.total += p.amount;
      methodMap.set(p.method, cur);
    }
  }

  // Penerimaan tunai penjualan yang masuk laci sesi ini (sama dengan rekon export).
  const [cashSalesRow] = await getDb()
    .select({
      total: sql<number>`coalesce(sum(case when lower(${payments.method}) like '%cash%' or lower(${payments.method}) like '%tunai%' then ${payments.amount} else 0 end), 0)::int`,
    })
    .from(payments)
    .where(and(eq(payments.cashSessionId, sessionId), inArray(payments.status, shiftPaymentStatuses)));
  const cashSales = Number(cashSalesRow?.total ?? 0);

  // Kas akhir = modal + tunai penjualan + kas masuk − kas keluar + penyesuaian
  // (refund/void tunai, pengeluaran Finance tunai, koreksi metode bayar).
  // Shift buku kas: semua dari buku kas laci, penyesuaian dirinci per jenis.
  const [modeRow] = await getDb()
    .select({ ledgerMode: cashSessions.ledgerMode })
    .from(cashSessions)
    .where(eq(cashSessions.id, sessionId))
    .limit(1);
  const ledgerMode = Boolean(modeRow?.ledgerMode);
  const ledger = await getDrawerLedger(sessionId);

  // Hanya `recorded` yang menggerakkan uang; pengajuan/ditolak/dibatalkan tidak.
  // Setoran tutup shift (close_deposit) dipisah: dicatat setelah kas seharusnya beku (Fase 1.1).
  const closingDepositLedgerIds = new Set(
    ledger.closingLines.filter((line) => line.sourceType === "close_deposit").map((line) => line.id),
  );
  const movementRows = (await listCashMovementsForSession(sessionId)).map((row) => ({
    ...row,
    closingDeposit: isShiftCloseDepositMovement(row, closingDepositLedgerIds),
  }));
  const cashMovementTotals = summarizeShiftMovements(movementRows, closingDepositLedgerIds);

  const ledgerNet = (types: CashSourceType[]) =>
    ledger.summary.filter((row) => types.includes(row.sourceType)).reduce((sum, row) => sum + row.net, 0);
  const adjustmentTypes: CashSourceType[] = ["refund", "void", "payment_revert", "expense", "expense_cancel", "method_fix", "legacy_opening"];
  const adjustmentsBreakdown = ledgerMode
    ? ledger.summary
        .filter((row) => adjustmentTypes.includes(row.sourceType))
        .map((row) => ({ sourceType: row.sourceType, label: row.label, net: row.net }))
    : [];
  // Baris per kejadian (jam, ref, catatan) agar penyesuaian bisa ditelusuri di laporan shift.
  const adjustmentLines = ledgerMode
    ? ledger.lines
        .filter((line) => adjustmentTypes.includes(line.sourceType))
        .map((line) => ({ at: line.at, label: line.label, sourceRef: line.sourceRef, note: line.note, signed: line.signed }))
    : [];
  const reconciledCashSales = ledgerMode ? ledgerNet(["sale", "final_pay"]) : cashSales;
  const expectedCash = ledgerMode && data.session.status === "open" ? ledger.balance : data.session.expectedCash;
  const otherAdjustments =
    expectedCash - (data.session.openingCash + reconciledCashSales + cashMovementTotals.cashIn - cashMovementTotals.cashOut);

  return {
    session: data.session,
    cashMovements: cashMovementTotals,
    movements: movementRows,
    reconciliation: {
      openingCash: data.session.openingCash,
      cashSales: reconciledCashSales,
      cashIn: cashMovementTotals.cashIn,
      cashOut: cashMovementTotals.cashOut,
      /** Setoran tutup shift (dihitung setelah kas seharusnya beku; bukan kas keluar selama shift). */
      closingDeposit: cashMovementTotals.closingDeposit,
      otherAdjustments,
      /** Rincian penyesuaian dari buku kas (refund/void, biaya Finance, koreksi metode). */
      adjustmentsBreakdown,
      adjustmentLines,
      ledgerMode,
      expectedCash,
    },
    counts: {
      total: data.orders.length,
      paid: paid.length,
      refunded: refunded.length,
    },
    sales: {
      gross: grossSales,
      subtotal: subtotalSum,
      service: serviceSum,
      tax: taxSum,
      discount: discountSum,
    },
    byMethod: Array.from(methodMap.entries())
      .map(([method, stats]) => ({ method, count: stats.count, total: stats.total }))
      .sort((a, b) => b.total - a.total),
  };
}

// ─── Order receipt detail (for reprint + PDF) ──────────

export async function getDailyCashSessionReport(params: {
  date: string;
  outletId: string;
  requesterUserId: string;
}) {
  const db = getDb();
  const { start, end } = jakartaDayRange(params.date);
  const rows = await db
    .select({
      id: cashSessions.id,
      code: cashSessions.code,
      status: cashSessions.status,
      openingCash: cashSessions.openingCash,
      expectedCash: cashSessions.expectedCash,
      actualCash: cashSessions.actualCash,
      discrepancy: cashSessions.discrepancy,
      discrepancyStatus: cashSessions.discrepancyStatus,
      outletId: cashSessions.outletId,
      managerSignOffAt: cashSessions.managerSignOffAt,
      openedAt: cashSessions.openedAt,
      closedAt: cashSessions.closedAt,
      outletCode: outlets.code,
      openedBy: cashSessions.openedBy,
      openedByName: user.name,
      qrisCounted: cashSessions.qrisCounted,
      floatLeft: cashSessions.floatLeft,
      depositAmount: cashSessions.depositAmount,
    })
    .from(cashSessions)
    .leftJoin(outlets, eq(outlets.id, cashSessions.outletId))
    .leftJoin(user, eq(user.id, cashSessions.openedBy))
    .where(
      and(
        eq(cashSessions.outletId, params.outletId),
        gte(cashSessions.openedAt, start),
        lt(cashSessions.openedAt, end),
      ),
    )
    .orderBy(asc(cashSessions.openedAt));

  const labeledRows = await withDailyShiftLabels(rows);
  const detailRows = await Promise.all(
    labeledRows.map(async (row) => {
      const summary = await getCashSessionSummary(
        row.id,
        row.openedBy ?? params.requesterUserId,
        { allowAll: true },
      );
      const cashTotal =
        summary?.byMethod
          .filter((method) => normalizePaymentMethod(method.method) === "cash")
          .reduce((sum, method) => sum + method.total, 0) ?? 0;
      const nonCashTotal =
        summary?.byMethod
          .filter((method) => normalizePaymentMethod(method.method) !== "cash")
          .reduce((sum, method) => sum + method.total, 0) ?? 0;
      const qrisTotal =
        summary?.byMethod
          .filter((method) => normalizePaymentMethod(method.method) === "qris")
          .reduce((sum, method) => sum + method.total, 0) ?? 0;

      return {
        id: row.id,
        code: row.code,
        status: row.status,
        businessDate: row.businessDate,
        shiftNumber: row.shiftNumber,
        shiftLabel: row.shiftLabel,
        cashierName: row.openedByName ?? "Kasir",
        outletCode: row.outletCode,
        openingCash: row.openingCash,
        expectedCash: row.expectedCash,
        actualCash: row.actualCash,
        discrepancy: row.discrepancy,
        discrepancyStatus: row.discrepancyStatus,
        managerSignOffAt: row.managerSignOffAt?.toISOString() ?? null,
        openedAt: row.openedAt.toISOString(),
        closedAt: row.closedAt?.toISOString() ?? null,
        counts: summary?.counts ?? { total: 0, paid: 0, refunded: 0 },
        sales: summary?.sales ?? {
          gross: 0,
          subtotal: 0,
          service: 0,
          tax: 0,
          discount: 0,
        },
        byMethod: summary?.byMethod ?? [],
        cashTotal,
        nonCashTotal,
        // Pencocokan QRIS: tercatat dihitung dari pembayaran (selalu terbaru).
        qrisTotal,
        qrisCounted: row.qrisCounted,
        qrisDiscrepancy: row.qrisCounted === null ? null : row.qrisCounted - qrisTotal,
        floatLeft: row.floatLeft,
        depositAmount: row.depositAmount,
      };
    }),
  );

  // Shift yang masih terbuka dari hari sebelumnya (kasir lupa tutup) tidak masuk
  // rekap tanggal ini, tapi harus terlihat agar Manajer/Owner bisa menutupnya.
  const staleOpenRows =
    params.date === jakartaDateKey(new Date())
      ? await db
          .select({
            id: cashSessions.id,
            code: cashSessions.code,
            openingCash: cashSessions.openingCash,
            expectedCash: cashSessions.expectedCash,
            openedAt: cashSessions.openedAt,
            openedByName: user.name,
          })
          .from(cashSessions)
          .leftJoin(user, eq(user.id, cashSessions.openedBy))
          .where(
            and(
              eq(cashSessions.outletId, params.outletId),
              eq(cashSessions.status, "open"),
              lt(cashSessions.openedAt, start),
            ),
          )
          .orderBy(asc(cashSessions.openedAt))
      : [];

  return {
    date: params.date,
    rows: detailRows,
    staleOpen: staleOpenRows.map((row) => ({
      id: row.id,
      code: row.code,
      cashierName: row.openedByName ?? "Kasir",
      openingCash: row.openingCash,
      expectedCash: row.expectedCash,
      openedAt: row.openedAt.toISOString(),
    })),
    totals: {
      shifts: detailRows.length,
      orders: detailRows.reduce((sum, row) => sum + row.counts.total, 0),
      paidOrders: detailRows.reduce((sum, row) => sum + row.counts.paid, 0),
      gross: detailRows.reduce((sum, row) => sum + row.sales.gross, 0),
      cash: detailRows.reduce((sum, row) => sum + row.cashTotal, 0),
      nonCash: detailRows.reduce((sum, row) => sum + row.nonCashTotal, 0),
      expectedCash: detailRows.reduce((sum, row) => sum + row.expectedCash, 0),
      actualCash: detailRows.reduce((sum, row) => sum + (row.actualCash ?? 0), 0),
      discrepancy: detailRows.reduce((sum, row) => sum + row.discrepancy, 0),
    },
  };
}

export type OrderReceiptData = {
  order: {
    id: string;
    orderNo: string;
    invoiceNo: string;
    invoiceTrackingToken: string | null;
    invoiceWebUrl: string | null;
    status: string;
    channel: string;
    tableLabel: string;
    customerName: string | null;
    customerPhone: string | null;
    customerNote: string | null;
    subtotal: number;
    service: number;
    tax: number;
    discount: number;
    total: number;
    createdAt: string;
    paymentStatus: PaymentStatus;
    paidAmount: number;
    balanceDue: number;
    paidAt: string | null;
    archived: boolean;
    archiveReason: string | null;
    channelGroup: ChannelGroup;
  };
  outlet: { code: string | null; name: string | null } | null;
  cashier: { id: string | null; name: string | null } | null;
  items: Array<{
    itemName: string;
    variantLabel: string;
    unitPrice: number;
    qty: number;
    lineTotal: number;
  }>;
  payments: Array<{
    method: string;
    amount: number;
    status: string;
    createdAt: string;
    metadata: Record<string, unknown>;
  }>;
};

export async function getOrderForReceipt(
  orderId: string,
  options: { outletId?: string } = {},
): Promise<OrderReceiptData | null> {
  const db = getDb();
  const [row] = await db
    .select({
      order: orders,
      outletName: outlets.name,
      outletCode: outlets.code,
    })
    .from(orders)
    .leftJoin(outlets, eq(outlets.id, orders.outletId))
    .where(
      and(
        // Terima id order atau nomor order (struk di POS hanya membawa orderNo).
        isUuidLike(orderId) ? eq(orders.id, orderId) : eq(orders.orderNo, orderId),
        options.outletId ? eq(orders.outletId, options.outletId) : undefined,
      ),
    )
    .limit(1);
  if (!row) return null;

  const cashierName = row.order.createdBy
    ? (await db
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, row.order.createdBy))
        .limit(1))[0]?.name ?? null
    : null;

  const itemRows = await db
    .select({
      itemName: orderItems.itemName,
      variantLabel: orderItems.variantLabel,
      unitPrice: orderItems.unitPrice,
      qty: orderItems.qty,
      lineTotal: orderItems.lineTotal,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, row.order.id));

  const paymentRows = await db
    .select({
      method: payments.method,
      amount: payments.amount,
      status: payments.status,
      createdAt: payments.createdAt,
      metadata: payments.metadata,
    })
    .from(payments)
    .where(eq(payments.orderId, row.order.id))
    .orderBy(desc(payments.createdAt));

  // Status pembayaran terpisah dari metode (Pending / Lunas / Gagal).
  const paymentStatus = paymentStatusOf(row.order, paymentRows[0]?.status ?? null);
  const captured = paymentRows
    .filter((p) => p.status === "captured")
    .reduce((sum, p) => sum + p.amount, 0);
  const { paid: paidAmount, balanceDue } = paymentBalance(
    row.order.total,
    paymentStatus,
    paymentStatus === "paid" ? row.order.total : captured,
  );

  return {
    order: {
      id: row.order.id,
      orderNo: row.order.orderNo,
      invoiceNo: invoiceNoForOrder(row.order.orderNo),
      invoiceTrackingToken: row.order.invoiceTrackingToken,
      invoiceWebUrl: invoiceWebPath(row.order.invoiceTrackingToken),
      status: row.order.status,
      channel: row.order.channel,
      tableLabel: row.order.tableLabel,
      customerName: row.order.customerName,
      customerPhone: row.order.customerPhone,
      customerNote: row.order.customerNote,
      subtotal: row.order.subtotal,
      service: row.order.service,
      tax: row.order.tax,
      discount: row.order.discount,
      total: row.order.total,
      createdAt: row.order.createdAt.toISOString(),
      paymentStatus,
      paidAmount,
      balanceDue,
      paidAt: paymentRows.find((p) => p.status === "captured")?.createdAt.toISOString() ?? null,
      archived: Boolean(row.order.archivedAt),
      archiveReason: row.order.archiveReason ?? null,
      channelGroup: channelGroupOf(row.order),
    },
    outlet: { code: row.outletCode ?? null, name: row.outletName ?? null },
    cashier: { id: row.order.createdBy ?? null, name: cashierName },
    items: itemRows,
    payments: paymentRows.map((p) => ({
      method: p.method,
      amount: p.amount,
      status: p.status,
      createdAt: p.createdAt.toISOString(),
      metadata: p.metadata,
    })),
  };
}

async function resolveExpenseIdFromApprovalId(approvalId: string) {
  if (!approvalId.startsWith("APP-EXP-")) {
    return null;
  }
  const suffix = approvalId.slice("APP-EXP-".length);
  const db = getDb();
  const [exact] = await db
    .select({ id: expenses.id })
    .from(expenses)
    .where(eq(expenses.id, suffix))
    .limit(1);
  if (exact) {
    return exact.id;
  }
  const [prefix] = await db
    .select({ id: expenses.id })
    .from(expenses)
    .where(ilike(expenses.id, `${suffix.toLowerCase()}%`))
    .limit(1);
  return prefix?.id ?? null;
}

export type ApprovalDecisionVia = DecisionChannel;

/** Keputusan ditolak kebijakan pusat Smart Approval (R3 = Owner + 2FA, agent key tidak memutus). */
export class ApprovalPolicyError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Data pengajuan berubah sejak dilihat (preview) — keputusan lama tidak berlaku. */
export class ApprovalStaleError extends Error {
  readonly code = "STALE";
  constructor() {
    super("Data pengajuan berubah sejak Anda melihatnya. Muat ulang dan periksa lagi sebelum memutus.");
  }
}

/** Pesan error pelaksanaan yang aman disimpan/ditampilkan (tanpa teks SQL/stack). */
function safeExecutionError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  // Audit SA-11: teks error database/SQL tidak pernah diteruskan ke layar atau respon.
  if (!message || /\b(relation|violates|syntax|column|constraint|duplicate key|ECONN|timeout expired|failed query|params:)\b|\b(select|insert|update|delete)\s.+\b(from|into|set)\b/i.test(message)) {
    return "Pelaksanaan gagal karena kesalahan sistem. Detail ada di log server.";
  }
  return message.slice(0, 300);
}

export async function decideApproval(
  id: string,
  input: {
    status: "approved" | "rejected";
    reasonDecided?: string;
  },
  garage: GarageSession,
  options: { via?: ApprovalDecisionVia; expectedSnapshotHash?: string; stepUpVerified?: boolean } = {},
) {
  const via: ApprovalDecisionVia = garage.profile.agentKey ? "agent_key" : options.via ?? "board";
  const reasonText = input.reasonDecided?.trim().slice(0, 500) || null;
  // Tolak WAJIB punya alasan — dijaga juga di route layer
  if (input.status === "rejected" && !reasonText) {
    throw new Error("Alasan wajib diisi saat menolak pengajuan.");
  }

  const db = getDb();
  const [current] = await db
    .select()
    .from(approvals)
    .where(eq(approvals.id, id))
    .limit(1);

  if (!current) {
    return null;
  }
  if (current.status !== "pending") {
    throw new Error("Pengajuan ini sudah diputuskan.");
  }
  if (current.expiresAt && current.expiresAt.getTime() < Date.now()) {
    throw new ApprovalPolicyError("APPROVAL_EXPIRED", "Pengajuan ini sudah kedaluwarsa. Pemohon perlu mengajukan ulang.");
  }
  // Smart Approval V3: Manajer hanya memutus pengajuan outletnya sendiri.
  if (!canDecideForOutlet(garage.profile.role, garage.profile.outlet?.id, current.outletId)) {
    throw new Error("Pengajuan ini milik outlet lain — diputus oleh Manajer outlet tersebut atau Owner.");
  }
  // Batch 7: dokumen perusahaan = hak Owner (company:manage) — Manajer tidak bisa menerbitkan.
  if (ownerOnlyApproval(current.id) && garage.profile.role !== "Owner") {
    throw new Error("Pengajuan dokumen hanya diputus Owner.");
  }
  // Kebijakan pusat (audit SA-02): API key agent tidak pernah memutus — diperiksa sebelum langkah apa pun.
  if (garage.profile.agentKey) {
    throw new ApprovalPolicyError("AGENT_CANNOT_DECIDE", "API key agent hanya boleh membaca dan mengajukan — keputusan diambil manusia (Owner/Manajer).");
  }
  // Sidik objek sumber saat diputus; bila pemanggil membawa sidik preview dan berbeda → STALE.
  const { approvalSubjectSnapshot } = await import("@/lib/smart-approval-snapshot");
  const { hash: snapshotHash } = await approvalSubjectSnapshot(current);
  if (options.expectedSnapshotHash && options.expectedSnapshotHash !== snapshotHash) {
    throw new ApprovalStaleError();
  }

  // Approval expense 2 tingkat: di atas batas Owner, persetujuan Manajer = review saja.
  if (input.status === "approved") {
    const pendingExpenseId =
      (current.payload as ApprovalPayload | null)?.expenseId ??
      (id.startsWith("APP-EXP-") ? id.slice("APP-EXP-".length) : null);
    // Tidak boleh menyetujui pengajuan sendiri (kecuali Owner). Jalur "langsung" = pengaju yang berhak
    // memutus mengeksekusi pengajuannya sendiri saat dibuat (kode internal, tidak bisa dikirim dari request).
    if (garage.profile.role !== "Owner" && via !== "langsung") {
      const payload = (current.payload ?? {}) as ApprovalPayload;
      // Baris PCX lama menyimpan nama "Nama / Peran" di requestedBy — cocokkan juga dengan nama pemutus.
      const selfName = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
      if (payload.requestedBy && payload.requestedBy === selfName) {
        throw new Error("Pengajuan Anda sendiri harus disetujui orang lain.");
      }
      let ownerOfRequest = payload.requestedBy ?? null;
      if (!ownerOfRequest && pendingExpenseId) {
        const [exp] = await db
          .select({ createdBy: expenses.createdBy })
          .from(expenses)
          .where(eq(expenses.id, pendingExpenseId))
          .limit(1);
        ownerOfRequest = exp?.createdBy ?? null;
      }
      if (ownerOfRequest && ownerOfRequest === garage.user.id) {
        throw new Error("Pengajuan Anda sendiri harus disetujui orang lain.");
      }
    }
    if (pendingExpenseId) {
      // Review Manajer pada biaya di atas batas Owner = tanda tangan pertama, uang belum bergerak.
      const held = await holdExpenseForOwner(pendingExpenseId, garage);
      if (held) return held;
    }
  }

  // Kebijakan pusat (audit SA-01): berlaku sama untuk papan, PIN, ChatGPT, otomatis, Decision Center.
  const policyBlock = decisionPolicyBlock({
    tier: approvalRiskTier({ id: current.id, type: current.type, risk: current.risk, amountValue: current.amountValue }),
    status: input.status,
    role: garage.profile.role,
    channel: via,
    agentKey: false,
    stepUpVerified: options.stepUpVerified === true,
  });
  if (policyBlock) throw new ApprovalPolicyError(policyBlock.code, policyBlock.message);

  const deciderName = `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
  // Klaim atomik: hanya satu keputusan yang lolos walau dua Manajer klik bersamaan.
  const [approval] = await db
    .update(approvals)
    .set({
      status: input.status,
      decidedBy: garage.user.id,
      decidedByName: via === "auto" ? `${garage.user.name} (otomatis)` : deciderName,
      decidedAt: new Date(),
      decidedVia: via,
      reasonDecided: reasonText,
      // Keputusan ≠ pelaksanaan: "running" sampai efek resmi selesai dan tercatat.
      executionStatus: "running",
      executionError: null,
      executionAttempts: sql`${approvals.executionAttempts} + 1`,
      decisionSnapshotHash: snapshotHash,
      // Diskon disetujui: masa pakai dihitung dari saat disetujui.
      ...(input.status === "approved" && approvalExpiresAt(id, new Date()) ? { expiresAt: approvalExpiresAt(id, new Date()) } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
    .returning();

  if (!approval) {
    throw new Error("Pengajuan ini sudah diputuskan.");
  }

  let executed = false;
  try {
    executed = await applyApprovalDecision(id, current, input.status, reasonText, garage);
  } catch (error) {
    // Pelaksanaan gagal → kembali ke Menunggu supaya bisa diputus ulang, TAPI kegagalan tercatat
    // (execution_status = failed + alasan + audit). Langkah yang sudah jalan bersifat idempoten.
    const executionError = safeExecutionError(error);
    await db
      .update(approvals)
      .set({
        status: "pending",
        decidedBy: null,
        decidedByName: null,
        decidedAt: null,
        decidedVia: null,
        reasonDecided: null,
        executionStatus: "failed",
        executionError,
        updatedAt: new Date(),
      })
      .where(eq(approvals.id, id));
    await createAuditLog({
      actor: deciderName,
      action: "Pelaksanaan keputusan gagal",
      object: id,
      device: garage.profile.deviceLabel,
      status: "failed",
      metadata: { approvalType: approval.type, decision: input.status, via, executionError },
    }).catch(() => undefined);
    if (executionError !== (error instanceof Error ? error.message : "")) console.error("[approval] pelaksanaan gagal", id, error);
    // Pesan aman (tanpa SQL) yang sama dengan yang tersimpan di execution_error.
    throw new Error(executionError);
  }
  const executedAt = new Date();
  await db
    .update(approvals)
    .set({ executionStatus: executed ? "succeeded" : "not_required", executedAt: executed ? executedAt : null, updatedAt: executedAt })
    .where(eq(approvals.id, id));
  approval.executionStatus = executed ? "succeeded" : "not_required";
  approval.executedAt = executed ? executedAt : null;

  await createAuditLog({
    actor: deciderName,
    action: input.status === "approved" ? "Pengajuan disetujui" : "Pengajuan ditolak",
    object: id,
    device: garage.profile.deviceLabel,
    status: input.status,
    metadata: {
      approvalType: approval.type,
      category: approvalCategoryOf(approval),
      reasonDecided: reasonText,
      via,
      executionStatus: approval.executionStatus,
      snapshotHash,
    },
  });

  // V2: notifikasi yang menunggu keputusan ini (batal Bar/Dapur, selisih kas) selesai.
  await resolveStaffNotifications(
    {
      dedupKeys: [
        `cancel-request:${id}`,
        ...(id.startsWith("APP-CASH-") ? [`cash_variance:${id.slice("APP-CASH-".length)}`] : []),
      ],
    },
    input.status === "approved" ? "Disetujui" : "Ditolak",
  );

  // Pengaju batal (Bar/Dapur/kasir) diberi tahu hasilnya — kartu terbuka lagi / item hilang.
  const decidedPayload = (approval.payload ?? {}) as ApprovalPayload;
  if (/^APP-(VOID|RFD|PCX)-/.test(id) && decidedPayload.requestedByUserId && decidedPayload.requestedByUserId !== garage.user.id) {
    const approved = input.status === "approved";
    await notifyStaff({
      outletId: garage.profile.outlet.id,
      audience: "user",
      userId: decidedPayload.requestedByUserId,
      kind: "production_cancel_decided",
      severity: approved ? "info" : "warning",
      title: `Batal #${decidedPayload.orderNo ?? ""} ${approved ? "disetujui" : "ditolak"}`.trim(),
      body: approved
        ? `Disetujui ${deciderName}. Item sudah hilang dari layar produksi.`
        : `Ditolak ${deciderName}${reasonText ? `: ${reasonText}` : ""}. Lanjutkan pesanan seperti biasa.`,
      orderId: decidedPayload.orderId ?? null,
      dedupKey: `cancel-decided:${id}`,
    }).catch((error) => console.error("[approval] notifikasi pengaju gagal", error));
  }

  return approval;
}

async function orderStatusOf(orderId: string) {
  const [row] = await getDb().select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)).limit(1);
  return row?.status ?? null;
}

/**
 * Efek samping keputusan per kategori (void, refund, pengeluaran, kas, opname).
 * Mengembalikan true bila ada pelaksanaan resmi yang dijalankan. Langkah berlapis dibuat idempoten
 * supaya pengulangan setelah gagal tidak menggandakan efek (mis. pisah bill dua kali).
 */
async function applyApprovalDecision(
  id: string,
  current: typeof approvals.$inferSelect,
  status: "approved" | "rejected",
  reasonText: string | null,
  garage: GarageSession,
): Promise<boolean> {
  const payload = (current.payload ?? {}) as ApprovalPayload;
  const requestReason = payload.reasonCode
    ? composeCancelReason(payload.reasonCode, payload.note)
    : current.reason;
  let executed = false;

  if (id.startsWith("APP-VOID-") && status === "approved") {
    const orderId = payload.orderId ?? id.slice("APP-VOID-".length);
    if ((await orderStatusOf(orderId)) !== "voided") await voidOrder(orderId, requestReason, garage);
    executed = true;
  }

  if (id.startsWith("APP-RFD-") && status === "approved") {
    await executeOrderRefund(payload, requestReason, garage);
    executed = true;
  }

  // Production Hub V4: batal item bill belum lunas = pisah bill + void bill pisahan (jalur resmi).
  // Bill pisahan dicatat di payload dulu: bila void gagal lalu diulang, pisah tidak terjadi dua kali.
  if (id.startsWith("APP-PCX-") && status === "approved" && payload.orderId) {
    let childId = payload.splitChildId ?? null;
    if (!childId) {
      const items = (payload.items ?? []).map((item) => ({ orderItemId: item.orderItemId, qty: item.qty }));
      const split = await splitCustomerOrder(payload.orderId, { items, guestName: `Batal item ${payload.orderNo ?? ""}`.trim() }, garage);
      childId = split.child.id;
      await getDb()
        .update(approvals)
        .set({ payload: { ...payload, splitChildId: childId } satisfies ApprovalPayload })
        .where(eq(approvals.id, id));
    }
    if ((await orderStatusOf(childId)) !== "voided") await voidOrder(childId, requestReason, garage);
    executed = true;
  }

  // Item yang batal bisa membuat sisa order langsung "selesai" tanpa transisi READY baru →
  // cek ulang antrean tiket SELESAI (idempoten; order tanpa tiket hidup tidak dicetak).
  if ((id.startsWith("APP-RFD-") || id.startsWith("APP-PCX-")) && status === "approved" && payload.orderId) {
    try {
      const { enqueueOrderCompletionPrint } = await import("@/lib/production-completion-print");
      await enqueueOrderCompletionPrint(payload.orderId, garage);
    } catch (error) {
      console.error("[completion-print] enqueue setelah batal item gagal", error);
    }
  }

  if (id.startsWith("APP-CASH-") && status === "approved" && payload.cashSessionId) {
    await approveCashSessionDiscrepancy(payload.cashSessionId, garage, reasonText ?? undefined);
    executed = true;
  }

  const expenseId = payload.expenseId ?? (await resolveExpenseIdFromApprovalId(id));
  if (expenseId) {
    const result = await decideExpense(expenseId, garage, status, id);
    if (!result) throw new Error("Pengeluaran tidak tersedia di outlet aktif. Periksa outlet dan muat ulang.");
    executed = true;
  }

  // Batch 7 Document Approval: versi dokumen jadi berlaku / ditolak.
  if (id.startsWith("APP-DOC-") && payload.versionId) {
    const { decideCompanyDocumentVersion } = await import("@/lib/company-control");
    await decideCompanyDocumentVersion(payload.versionId, status, reasonText, garage);
    executed = true;
  }

  // Audit SA-07: opname lama tidak bisa diterapkan ke stok lagi (endpoint 410) — jangan pernah tercatat "berhasil".
  if (id.startsWith("APP-OPN-") && status === "approved") {
    throw new Error("Opname lama tidak bisa diterapkan lagi. Hitung ulang lewat Gudang → Stok Opname.");
  }
  if (id.startsWith("APP-OPN-")) {
    const opnameId = id.slice("APP-OPN-".length);
    try {
      if (status === "approved") {
        await approveStockOpname(opnameId, garage);
      } else {
        await rejectStockOpname(opnameId, garage);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!message.includes("sudah diputuskan") && !message.includes("sudah diterapkan")) {
        throw error;
      }
    }
    executed = true;
  }
  return executed;
}

/**
 * Keputusan di tablet POS memakai PIN Manajer/Owner yang hadir di lokasi.
 * Pemutus tercatat atas nama pemilik PIN, bukan akun kasir yang login.
 */
export async function decideApprovalWithPin(
  id: string,
  input: { pin: string; status: "approved" | "rejected"; reasonDecided?: string },
  garage: GarageSession,
) {
  // PIN di tablet kasir hanya untuk pengajuan POS (diskon, void, refund, selisih
  // kas). Pengeluaran besar, stok opname dll diputus dari modul Approvals.
  const POS_PIN_PREFIXES = ["APP-DISC-", "APP-VOID-", "APP-RFD-", "APP-CASH-"];
  if (!POS_PIN_PREFIXES.some((prefix) => id.startsWith(prefix))) {
    throw new Error("Pengajuan ini diputus dari menu Persetujuan, bukan lewat PIN di kasir.");
  }
  const approver = await resolveApproverByPin(input.pin, garage, id);

  const approverSession: GarageSession = {
    ...garage,
    user: { ...garage.user, id: approver.userId, name: approver.name, email: approver.email },
    profile: { ...garage.profile, id: approver.profileId, role: approver.role as Role },
  };
  const approval = await decideApproval(
    id,
    { status: input.status, reasonDecided: input.reasonDecided },
    approverSession,
    { via: "pin" },
  );
  if (approval) {
    await createAuditLog({
      actor: `${approver.name} / ${roleDisplayName[approver.role as Role] ?? approver.role}`,
      action: "Keputusan via PIN di POS",
      object: id,
      device: garage.profile.deviceLabel,
      status: input.status,
      metadata: { cashier: garage.user.name, cashierUserId: garage.user.id },
    });
  }
  return approval;
}

/**
 * Cocokkan PIN dengan Manajer/Owner aktif di outlet kasir yang login.
 * Dipakai untuk keputusan approval dan sign-off tutup shift di tablet POS.
 */
async function resolveApproverByPin(pin: string, garage: GarageSession, auditObject: string) {
  // Kunci per akun kasir DAN per outlet: tebak PIN pelan-pelan atau dipecah ke
  // banyak akun kasir tetap terhenti (PIN 4 digit = hanya 10.000 kombinasi).
  const limitKey = `approval-pin:user:${garage.user.id}`;
  const outletKey = `approval-pin:outlet:${garage.profile.outlet.id}`;
  const lockedFor = guardLockedFor(limitKey) ?? guardLockedFor(outletKey);
  if (lockedFor) {
    throw new Error(`${lockedMessage(lockedFor)} Hubungi Manajer/Owner.`);
  }

  const db = getDb();
  const candidates = await db
    .select({
      profileId: staffProfiles.id,
      userId: staffProfiles.userId,
      role: staffProfiles.role,
      pinHash: staffProfiles.pinHash,
      name: user.name,
      email: user.email,
    })
    .from(staffProfiles)
    .innerJoin(user, eq(staffProfiles.userId, user.id))
    .where(
      and(
        eq(staffProfiles.outletId, garage.profile.outlet.id),
        eq(staffProfiles.status, "active"),
        isNotNull(staffProfiles.pinHash),
      ),
    );
  const pinHashValue = hashPin(pin);
  const approver = candidates.find(
    (row) =>
      row.pinHash &&
      pinHashEquals(row.pinHash, pinHashValue) &&
      canUseApi(row.role as Role, "approvals:decide"),
  );

  if (!approver) {
    guardRecordFail(limitKey, APPROVAL_PIN_POLICY);
    guardRecordFail(outletKey, APPROVAL_PIN_OUTLET_POLICY);
    await createAuditLog({
      actor: `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`,
      action: "PIN persetujuan salah",
      object: auditObject,
      device: garage.profile.deviceLabel,
      status: "warning",
    });
    throw new Error("PIN salah atau bukan milik Manajer/Owner outlet ini.");
  }
  // Hanya hitungan akun ini yang di-reset; hitungan outlet mereda sendiri.
  guardReset(limitKey);
  return approver;
}

export async function decideApprovalsBulk(
  ids: string[],
  input: {
    status: "approved" | "rejected";
    reasonDecided?: string;
  },
  garage: GarageSession,
) {
  const results: Array<{ id: string; ok: boolean; error?: string }> = [];
  // Smart Approval V3: setuju massal tidak boleh menyentuh risiko tinggi (R3) atau pengajuan yang
  // menggerakkan uang laci/stok — diperiksa di server, bukan hanya di UI.
  const rows = ids.length
    ? await getDb()
        .select({ id: approvals.id, type: approvals.type, risk: approvals.risk, amountValue: approvals.amountValue })
        .from(approvals)
        .where(inArray(approvals.id, ids))
    : [];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  for (const id of ids) {
    const row = rowById.get(id);
    const blocked = row ? bulkDecisionBlockReason(row, input.status) : null;
    if (blocked) {
      results.push({ id, ok: false, error: blocked });
      continue;
    }
    try {
      const r = await decideApproval(id, input, garage);
      results.push(r?.status === input.status ? { id, ok: true } : {
        id, ok: false, error: r?.status === "pending" ? "Ditinjau, menunggu keputusan Owner." : "Pengajuan tidak ditemukan.",
      });
    } catch (err) {
      results.push({
        id,
        ok: false,
        error: err instanceof Error ? err.message : "Gagal diputus",
      });
    }
  }
  return {
    total: ids.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  };
}

// ── Smart reorder suggestions ────────────────────────────────────────────
// Hitung consumption rate per SKU dari stockMovements (qty negatif) selama window
// hari terakhir, lalu estimasi daysUntilEmpty & saran reorder qty.
// Target reorder = min*2 + dailyConsumption*7, qty = max(0, target - onHand).
export type SmartReorderSuggestion = {
  sku: string;
  name: string;
  category: string;
  unit: string;
  packageSize: string;
  onHand: number;
  min: number;
  status: string;
  dailyConsumption: number;
  daysUntilEmpty: number | null;
  suggestedReorderQty: number;
  supplierOrderQty: number;
  supplierOrderValue: number;
  reorderTarget: number;
  warehouseBufferQty: number;
  riskLevel: "critical" | "watch" | "safe";
  reason: string;
};

export async function getSmartReorderSuggestions(params?: { windowDays?: number }) {
  const windowDays = Math.max(3, Math.min(60, params?.windowDays ?? 14));
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  const consumptionRows = await db
    .select({
      sku: stockMovements.itemSku,
      consumed: sql<number>`coalesce(sum(case when ${stockMovements.qty} < 0 then -${stockMovements.qty} else 0 end), 0)::float`,
    })
    .from(stockMovements)
    .where(and(isNotNull(stockMovements.itemSku), gte(stockMovements.createdAt, since)))
    .groupBy(stockMovements.itemSku);

  const consumedBySku = new Map<string, number>();
  for (const row of consumptionRows) {
    if (row.sku) consumedBySku.set(row.sku, Number(row.consumed) || 0);
  }

  const [items, warehouseStocks] = await Promise.all([
    db.select().from(inventoryItems).orderBy(inventoryItems.sku),
    db
      .select()
      .from(inventoryLocationStocks)
      .where(eq(inventoryLocationStocks.locationKey, WAREHOUSE_LOCATION_KEY)),
  ]);
  const warehouseStockBySku = new Map(warehouseStocks.map((stock) => [stock.itemSku, stock]));

  const suggestions: SmartReorderSuggestion[] = items.map((item) => {
    const warehouseStock = warehouseStockBySku.get(item.sku);
    const consumed = consumedBySku.get(item.sku) ?? 0;
    const dailyConsumption = consumed / windowDays;
    const onHand = Number(warehouseStock?.onHand ?? item.onHand) || 0;
    const min = Number(warehouseStock?.min ?? item.min) || 0;
    const status = warehouseStock?.status ?? item.status;

    const daysUntilEmpty =
      dailyConsumption > 0 ? Number((onHand / dailyConsumption).toFixed(1)) : null;

    const target = Number((min * 2 + dailyConsumption * 7).toFixed(2));
    const suggestedReorderQty = Math.max(0, Number((target - onHand).toFixed(2)));
    const supplierOrderQty = suggestedReorderQty;
    const supplierOrderValue = Math.round(supplierOrderQty * Number(item.unitCost || 0));
    const warehouseBufferQty = Number(Math.max(min, dailyConsumption * 3).toFixed(2));

    let riskLevel: SmartReorderSuggestion["riskLevel"] = "safe";
    let reason = "Stok aman.";
    if (onHand <= min || (daysUntilEmpty !== null && daysUntilEmpty <= 3)) {
      riskLevel = "critical";
      reason =
        daysUntilEmpty !== null
          ? `Habis ~${daysUntilEmpty} hari lagi (di/akan di bawah minimum).`
          : `On-hand ${onHand} ≤ minimum ${min}.`;
    } else if (daysUntilEmpty !== null && daysUntilEmpty <= 7) {
      riskLevel = "watch";
      reason = `Cukup untuk ~${daysUntilEmpty} hari, siap reorder minggu ini.`;
    } else if (daysUntilEmpty === null) {
      reason = `Tidak ada konsumsi tercatat dalam ${windowDays} hari.`;
    }

    return {
      sku: item.sku,
      name: item.name,
      category: item.category,
      unit: item.unit,
      packageSize: item.packageSize,
      onHand,
      min,
      status,
      dailyConsumption: Number(dailyConsumption.toFixed(3)),
      daysUntilEmpty,
      suggestedReorderQty,
      supplierOrderQty,
      supplierOrderValue,
      reorderTarget: target,
      warehouseBufferQty,
      riskLevel,
      reason,
    };
  });

  // Urut: critical → watch → safe, terus daysUntilEmpty asc
  const riskRank = { critical: 0, watch: 1, safe: 2 } as const;
  suggestions.sort((a, b) => {
    if (riskRank[a.riskLevel] !== riskRank[b.riskLevel]) {
      return riskRank[a.riskLevel] - riskRank[b.riskLevel];
    }
    const ad = a.daysUntilEmpty ?? Number.POSITIVE_INFINITY;
    const bd = b.daysUntilEmpty ?? Number.POSITIVE_INFINITY;
    return ad - bd;
  });

  return {
    windowDays,
    generatedAt: new Date().toISOString(),
    totalItems: suggestions.length,
    criticalCount: suggestions.filter((s) => s.riskLevel === "critical").length,
    watchCount: suggestions.filter((s) => s.riskLevel === "watch").length,
    suggestions,
  };
}

export async function getWarehouseDailyAuditSummary(params?: { date?: string }) {
  const db = getDb();
  // Batas hari WIB (00:00–24:00 Asia/Jakarta), bukan zona server.
  const requested = params?.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
    ? new Date(`${params.date}T00:00:00${jakartaOffset}`)
    : null;
  const { start, end } = getJakartaTodayRange(
    requested && !Number.isNaN(requested.getTime()) ? requested : new Date(),
  );

  const [movementRows, receivingRows, issuedRows, stockRows] = await Promise.all([
    db
      .select({
        type: stockMovements.type,
        qty: stockMovements.qty,
        itemSku: stockMovements.itemSku,
        itemName: inventoryItems.name,
        unit: inventoryItems.unit,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .leftJoin(inventoryItems, eq(stockMovements.itemSku, inventoryItems.sku))
      .where(and(gte(stockMovements.createdAt, start), lt(stockMovements.createdAt, end)))
      .orderBy(desc(stockMovements.createdAt))
      .limit(500),
    db
      .select({
        id: supplierReceivings.id,
        code: supplierReceivings.code,
        totalAmount: supplierReceivings.totalAmount,
        receivedAt: supplierReceivings.receivedAt,
      })
      .from(supplierReceivings)
      .where(and(gte(supplierReceivings.receivedAt, start), lt(supplierReceivings.receivedAt, end)))
      .orderBy(desc(supplierReceivings.receivedAt)),
    db
      .select({
        id: inventoryTransferRequests.id,
        station: inventoryTransferRequests.station,
        issuedAt: inventoryTransferRequests.issuedAt,
        issuedQty: inventoryTransferItems.issuedQty,
      })
      .from(inventoryTransferRequests)
      .innerJoin(
        inventoryTransferItems,
        eq(inventoryTransferItems.requestId, inventoryTransferRequests.id),
      )
      .where(
        and(
          isNotNull(inventoryTransferRequests.issuedAt),
          gte(inventoryTransferRequests.issuedAt, start),
          lt(inventoryTransferRequests.issuedAt, end),
        ),
      )
      .orderBy(desc(inventoryTransferRequests.issuedAt)),
    db
      .select({
        sku: inventoryLocationStocks.itemSku,
        onHand: inventoryLocationStocks.onHand,
        min: inventoryLocationStocks.min,
        status: inventoryLocationStocks.status,
        unitCost: inventoryItems.unitCost,
      })
      .from(inventoryLocationStocks)
      .innerJoin(inventoryItems, eq(inventoryItems.sku, inventoryLocationStocks.itemSku))
      .where(eq(inventoryLocationStocks.locationKey, WAREHOUSE_LOCATION_KEY)),
  ]);

  const movementsByType = new Map<string, { count: number; totalQty: number }>();
  const topMovementItems = new Map<
    string,
    { sku: string; name: string; unit: string; totalAbsQty: number; count: number }
  >();
  for (const row of movementRows) {
    const type = movementsByType.get(row.type) ?? { count: 0, totalQty: 0 };
    type.count += 1;
    type.totalQty += Number(row.qty ?? 0);
    movementsByType.set(row.type, type);
    if (row.itemSku) {
      const item = topMovementItems.get(row.itemSku) ?? {
        sku: row.itemSku,
        name: row.itemName ?? row.itemSku,
        unit: row.unit ?? "",
        totalAbsQty: 0,
        count: 0,
      };
      item.totalAbsQty += Math.abs(Number(row.qty ?? 0));
      item.count += 1;
      topMovementItems.set(row.itemSku, item);
    }
  }

  const issuedByStation = new Map<string, { requestCount: Set<string>; totalQty: number }>();
  for (const row of issuedRows) {
    const station = row.station || "dapur";
    const stats = issuedByStation.get(station) ?? { requestCount: new Set<string>(), totalQty: 0 };
    stats.requestCount.add(row.id);
    stats.totalQty += Number(row.issuedQty ?? 0);
    issuedByStation.set(station, stats);
  }

  const stockValue = stockRows.reduce(
    (sum, row) => sum + Number(row.onHand || 0) * Number(row.unitCost || 0),
    0,
  );

  return {
    date: getJakartaDateKey(start),
    generatedAt: new Date().toISOString(),
    movementCount: movementRows.length,
    receivingCount: receivingRows.length,
    receivingValue: receivingRows.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0),
    issuedRequestCount: new Set(issuedRows.map((row) => row.id)).size,
    issuedItemCount: issuedRows.filter((row) => Number(row.issuedQty || 0) > 0).length,
    warehouseStockValue: Math.round(stockValue),
    lowCount: stockRows.filter((row) => row.status === "low").length,
    watchCount: stockRows.filter((row) => row.status === "watch").length,
    byMovementType: Array.from(movementsByType.entries())
      .map(([type, stats]) => ({ type, ...stats }))
      .sort((a, b) => b.count - a.count),
    byStation: Array.from(issuedByStation.entries()).map(([station, stats]) => ({
      station,
      requestCount: stats.requestCount.size,
      totalQty: Number(stats.totalQty.toFixed(2)),
    })),
    topMovementItems: Array.from(topMovementItems.values())
      .sort((a, b) => b.totalAbsQty - a.totalAbsQty)
      .slice(0, 6)
      .map((row) => ({ ...row, totalAbsQty: Number(row.totalAbsQty.toFixed(2)) })),
  };
}

// ── Kitchen ETA estimates ────────────────────────────────────────────────
// Rata-rata waktu acceptedAt → readyAt per station dari 7 hari terakhir,
// lalu estimasi ETA untuk tiket aktif (queue/cooking) berdasarkan posisi antrian.
export type WarehouseDailyAuditSummary = Awaited<ReturnType<typeof getWarehouseDailyAuditSummary>>;

export type WarehouseDailyReportLock = {
  date: string;
  documentNo: string;
  locked: true;
  lockedAt: string;
  lockedBy: {
    id: string;
    name: string;
    role: Role;
  };
  outlet: {
    id: string;
    name: string;
  };
  report: WarehouseDailyAuditSummary;
};

export type WarehouseMonthlyReportSummary = {
  month: string;
  totalDays: number;
  expectedLockedDays: number;
  lockedDays: number;
  missingDates: string[];
  completionPct: number;
  isComplete: boolean;
  receivingCount: number;
  receivingValue: number;
  issuedRequestCount: number;
  issuedItemCount: number;
  movementCount: number;
  averageWarehouseStockValue: number;
  lowCountLatest: number;
  watchCountLatest: number;
  byDay: Array<{
    date: string;
    documentNo: string;
    receivingValue: number;
    issuedRequestCount: number;
    movementCount: number;
    warehouseStockValue: number;
  }>;
  byStation: Array<{ station: string; requestCount: number; totalQty: number }>;
  byMovementType: Array<{ type: string; count: number; totalQty: number }>;
  topMovementItems: Array<{ sku: string; name: string; unit: string; totalAbsQty: number; count: number }>;
};

function warehouseDailyReportLockKey(date: string) {
  return `warehouse.dailyReportLock.${date}`;
}

function jakartaDateParts() {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return {
    date: today,
    month: today.slice(0, 7),
    day: Number(today.slice(8, 10)),
  };
}

function daysInIsoMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber, 0).getDate();
}

function expectedWarehouseLockDates(month: string) {
  const totalDays = daysInIsoMonth(month);
  const today = jakartaDateParts();
  const expectedDays =
    month < today.month ? totalDays : month === today.month ? today.day : 0;
  return Array.from({ length: expectedDays }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    return `${month}-${day}`;
  });
}

function normalizeWarehouseDailyReportLock(value: unknown): WarehouseDailyReportLock | null {
  if (!value || typeof value !== "object") return null;
  const lock = value as Partial<WarehouseDailyReportLock>;
  if (lock.locked !== true || !lock.date || !lock.lockedAt || !lock.report) return null;
  return {
    ...lock,
    documentNo: lock.documentNo ?? `WH-DAY-${lock.date.replaceAll("-", "")}`,
  } as WarehouseDailyReportLock;
}

export function summarizeWarehouseDailyReportLocks(
  month: string,
  locks: WarehouseDailyReportLock[],
): WarehouseMonthlyReportSummary {
  const stationMap = new Map<string, { station: string; requestCount: number; totalQty: number }>();
  const movementTypeMap = new Map<string, { type: string; count: number; totalQty: number }>();
  const topItemMap = new Map<
    string,
    { sku: string; name: string; unit: string; totalAbsQty: number; count: number }
  >();
  const sortedAsc = [...locks].sort((a, b) => a.date.localeCompare(b.date));

  for (const lock of locks) {
    for (const row of lock.report.byStation) {
      const stats = stationMap.get(row.station) ?? {
        station: row.station,
        requestCount: 0,
        totalQty: 0,
      };
      stats.requestCount += row.requestCount;
      stats.totalQty += row.totalQty;
      stationMap.set(row.station, stats);
    }
    for (const row of lock.report.byMovementType) {
      const stats = movementTypeMap.get(row.type) ?? { type: row.type, count: 0, totalQty: 0 };
      stats.count += row.count;
      stats.totalQty += row.totalQty;
      movementTypeMap.set(row.type, stats);
    }
    for (const item of lock.report.topMovementItems) {
      const stats = topItemMap.get(item.sku) ?? {
        sku: item.sku,
        name: item.name,
        unit: item.unit,
        totalAbsQty: 0,
        count: 0,
      };
      stats.totalAbsQty += item.totalAbsQty;
      stats.count += item.count;
      topItemMap.set(item.sku, stats);
    }
  }

  const latest = sortedAsc.at(-1);
  const expectedDates = expectedWarehouseLockDates(month);
  const lockedDateSet = new Set(locks.map((lock) => lock.date));
  const missingDates = expectedDates.filter((date) => !lockedDateSet.has(date));
  const stockValueTotal = locks.reduce((sum, lock) => sum + lock.report.warehouseStockValue, 0);
  return {
    month,
    totalDays: daysInIsoMonth(month),
    expectedLockedDays: expectedDates.length,
    lockedDays: locks.length,
    missingDates,
    completionPct: expectedDates.length
      ? Math.round(((expectedDates.length - missingDates.length) / expectedDates.length) * 100)
      : 100,
    isComplete: missingDates.length === 0,
    receivingCount: locks.reduce((sum, lock) => sum + lock.report.receivingCount, 0),
    receivingValue: locks.reduce((sum, lock) => sum + lock.report.receivingValue, 0),
    issuedRequestCount: locks.reduce((sum, lock) => sum + lock.report.issuedRequestCount, 0),
    issuedItemCount: locks.reduce((sum, lock) => sum + lock.report.issuedItemCount, 0),
    movementCount: locks.reduce((sum, lock) => sum + lock.report.movementCount, 0),
    averageWarehouseStockValue: locks.length ? Math.round(stockValueTotal / locks.length) : 0,
    lowCountLatest: latest?.report.lowCount ?? 0,
    watchCountLatest: latest?.report.watchCount ?? 0,
    byDay: sortedAsc.map((lock) => ({
      date: lock.date,
      documentNo: lock.documentNo,
      receivingValue: lock.report.receivingValue,
      issuedRequestCount: lock.report.issuedRequestCount,
      movementCount: lock.report.movementCount,
      warehouseStockValue: lock.report.warehouseStockValue,
    })),
    byStation: Array.from(stationMap.values())
      .map((row) => ({ ...row, totalQty: Number(row.totalQty.toFixed(2)) }))
      .sort((a, b) => b.totalQty - a.totalQty),
    byMovementType: Array.from(movementTypeMap.values())
      .map((row) => ({ ...row, totalQty: Number(row.totalQty.toFixed(2)) }))
      .sort((a, b) => b.count - a.count),
    topMovementItems: Array.from(topItemMap.values())
      .sort((a, b) => b.totalAbsQty - a.totalAbsQty)
      .slice(0, 10)
      .map((row) => ({ ...row, totalAbsQty: Number(row.totalAbsQty.toFixed(2)) })),
  };
}

export async function getWarehouseDailyReportLock(date: string, garage: GarageSession) {
  const db = getDb();
  const normalizedDate = (await getWarehouseDailyAuditSummary({ date })).date;
  const [row] = await db
    .select({ valueJson: appSettings.valueJson })
    .from(appSettings)
    .where(
      and(
        eq(appSettings.outletId, garage.profile.outlet.id),
        eq(appSettings.key, warehouseDailyReportLockKey(normalizedDate)),
      ),
    )
    .limit(1);

  return normalizeWarehouseDailyReportLock(row?.valueJson);
}

export async function listWarehouseDailyReportLocks(params: {
  month?: string;
  garage: GarageSession;
}) {
  const db = getDb();
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month)
    ? params.month
    : new Date().toISOString().slice(0, 7);
  const rows = await db
    .select({ valueJson: appSettings.valueJson, updatedAt: appSettings.updatedAt })
    .from(appSettings)
    .where(
      and(
        eq(appSettings.outletId, params.garage.profile.outlet.id),
        ilike(appSettings.key, `warehouse.dailyReportLock.${month}-%`),
      ),
    )
    .orderBy(desc(appSettings.updatedAt));

  const locks = rows
    .map((row) => normalizeWarehouseDailyReportLock(row.valueJson))
    .filter((lock): lock is WarehouseDailyReportLock => Boolean(lock))
    .sort((a, b) => b.date.localeCompare(a.date));

  return {
    month,
    locks,
    summary: summarizeWarehouseDailyReportLocks(month, locks),
  };
}

export async function lockWarehouseDailyReport(date: string, garage: GarageSession) {
  const db = getDb();
  const report = await getWarehouseDailyAuditSummary({ date });
  const existing = await getWarehouseDailyReportLock(report.date, garage);
  if (existing) {
    return { lock: existing, alreadyLocked: true };
  }

  const now = new Date();
  const lock: WarehouseDailyReportLock = {
    date: report.date,
    documentNo: `WH-DAY-${report.date.replaceAll("-", "")}`,
    locked: true,
    lockedAt: now.toISOString(),
    lockedBy: {
      id: garage.user.id,
      name: garage.user.name,
      role: garage.profile.role,
    },
    outlet: {
      id: garage.profile.outlet.id,
      name: garage.profile.outlet.name,
    },
    report,
  };

  await db.transaction(async (tx) => {
    await tx.insert(appSettings).values({
      outletId: garage.profile.outlet.id,
      key: warehouseDailyReportLockKey(report.date),
      valueJson: lock,
      updatedBy: garage.user.id,
      updatedAt: now,
      createdAt: now,
    });

    await tx.insert(auditLogs).values({
      time: now.toLocaleString("id-ID", { timeZone: garage.profile.outlet.timezone }),
      actor: garage.user.name,
      action: "Warehouse daily report locked",
      object: `WH-DAY-${report.date}`,
      device: garage.profile.deviceLabel,
      status: "locked",
      metadata: {
        date: report.date,
        outletId: garage.profile.outlet.id,
        receivingCount: report.receivingCount,
        issuedRequestCount: report.issuedRequestCount,
        movementCount: report.movementCount,
        warehouseStockValue: report.warehouseStockValue,
      },
    });
  });

  return { lock, alreadyLocked: false };
}

export async function unlockWarehouseDailyReport(date: string, garage: GarageSession) {
  const db = getDb();
  const existing = await getWarehouseDailyReportLock(date, garage);
  if (!existing) {
    return { unlocked: false, lock: null };
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .delete(appSettings)
      .where(
        and(
          eq(appSettings.outletId, garage.profile.outlet.id),
          eq(appSettings.key, warehouseDailyReportLockKey(existing.date)),
        ),
      );

    await tx.insert(auditLogs).values({
      time: now.toLocaleString("id-ID", { timeZone: garage.profile.outlet.timezone }),
      actor: garage.user.name,
      action: "Warehouse daily report reopened",
      object: existing.documentNo ?? `WH-DAY-${existing.date}`,
      device: garage.profile.deviceLabel,
      status: "reopened",
      metadata: {
        date: existing.date,
        outletId: garage.profile.outlet.id,
        lockedAt: existing.lockedAt,
        lockedBy: existing.lockedBy.name,
      },
    });
  });

  return { unlocked: true, lock: existing };
}

export type KitchenEtaTicket = {
  id: string;
  ticketNo: string;
  station: string;
  status: string;
  channel: string;
  tableLabel: string;
  queuePosition: number;
  etaMinutes: number;
  etaAt: string;
  basis: "history" | "target";
};

export async function getKitchenEtaEstimates(params?: { windowDays?: number }) {
  const windowDays = Math.max(1, Math.min(30, params?.windowDays ?? 7));
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  const historyRows = await db
    .select({
      station: kitchenTickets.station,
      avgMinutes: sql<number>`coalesce(avg(extract(epoch from (${kitchenTickets.readyAt} - ${kitchenTickets.acceptedAt})) / 60.0), 0)::float`,
      sampleSize: sql<number>`count(*)::int`,
    })
    .from(kitchenTickets)
    .where(
      and(
        gte(kitchenTickets.createdAt, since),
        isNotNull(kitchenTickets.acceptedAt),
        isNotNull(kitchenTickets.readyAt),
      ),
    )
    .groupBy(kitchenTickets.station);

  const avgByStation = new Map<string, { avgMinutes: number; sampleSize: number }>();
  for (const row of historyRows) {
    const avg = Number(row.avgMinutes) || 0;
    if (avg > 0) {
      avgByStation.set(row.station, { avgMinutes: avg, sampleSize: Number(row.sampleSize) });
    }
  }

  const activeRows = await db
    .select({
      id: kitchenTickets.id,
      ticketNo: kitchenTickets.ticketNo,
      station: kitchenTickets.station,
      status: kitchenTickets.status,
      channel: kitchenTickets.channel,
      tableLabel: kitchenTickets.tableLabel,
      targetMinutes: kitchenTickets.targetMinutes,
      priority: kitchenTickets.priority,
      acceptedAt: kitchenTickets.acceptedAt,
      createdAt: kitchenTickets.createdAt,
    })
    .from(kitchenTickets)
    .where(inArray(kitchenTickets.status, ["queue", "cooking"]))
    .orderBy(asc(kitchenTickets.createdAt));

  const now = Date.now();
  const positionByStation = new Map<string, number>();

  const tickets: KitchenEtaTicket[] = activeRows.map((row) => {
    const station = row.station;
    const history = avgByStation.get(station);
    const targetMin = Number(row.targetMinutes) > 0 ? Number(row.targetMinutes) : 15;
    const baseAvg = history?.avgMinutes ?? targetMin;
    const basis: KitchenEtaTicket["basis"] = history ? "history" : "target";

    const queuePos = positionByStation.get(station) ?? 0;
    positionByStation.set(station, queuePos + 1);

    let etaMinutes: number;
    if (row.status === "cooking" && row.acceptedAt) {
      const elapsedMin = Math.max(0, (now - new Date(row.acceptedAt).getTime()) / 60000);
      etaMinutes = Math.max(1, baseAvg - elapsedMin);
    } else {
      // queue: tiket di depan + diri sendiri
      etaMinutes = baseAvg * (queuePos + 1);
    }

    // Priority urgent dipercepat estimasinya 30%
    if (row.priority === "urgent") {
      etaMinutes = etaMinutes * 0.7;
    }

    const etaRounded = Math.max(1, Math.round(etaMinutes));
    return {
      id: row.id,
      ticketNo: row.ticketNo,
      station,
      status: row.status,
      channel: row.channel,
      tableLabel: row.tableLabel,
      queuePosition: queuePos,
      etaMinutes: etaRounded,
      etaAt: new Date(now + etaRounded * 60000).toISOString(),
      basis,
    };
  });

  const stations = Array.from(avgByStation.entries()).map(([station, data]) => ({
    station,
    avgMinutes: Number(data.avgMinutes.toFixed(1)),
    sampleSize: data.sampleSize,
    activeCount: tickets.filter((t) => t.station === station).length,
  }));

  return {
    windowDays,
    generatedAt: new Date().toISOString(),
    stations,
    tickets,
  };
}

// ── Customer segmentation (auto) ─────────────────────────────────────────
// Tagging: new (joined<30d & visits<=1), loyal (visits>=10 atau spend tinggi
// 60 hari terakhir), sleeping (last order >30d), active (else).
export type CustomerSegmentTag = "new" | "loyal" | "sleeping" | "active";

export type AutoSegmentRow = {
  customerId: string;
  name: string;
  phone: string;
  tier: string;
  visits: number;
  segment: CustomerSegmentTag;
  lastOrderAt: string | null;
  daysSinceLast: number | null;
  spend60d: number;
};

export async function getCustomerAutoSegments(params?: { limit?: number }) {
  const limit = Math.max(10, Math.min(500, params?.limit ?? 200));
  const db = getDb();
  const now = Date.now();
  const sixtyAgo = new Date(now - 60 * 24 * 60 * 60 * 1000);

  const customerRows = await db.select().from(customers).limit(limit);

  const recent = await db
    .select({
      phone: orders.customerPhone,
      lastAt: sql<Date>`max(${orders.createdAt})`,
      spend: sql<number>`coalesce(sum(${orders.total}), 0)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.status, "paid"),
        isNotNull(orders.customerPhone),
        gte(orders.createdAt, sixtyAgo),
      ),
    )
    .groupBy(orders.customerPhone);

  const byPhone = new Map<string, { lastAt: Date; spend: number }>();
  for (const row of recent) {
    if (row.phone) {
      byPhone.set(row.phone, {
        lastAt: row.lastAt as Date,
        spend: Number(row.spend),
      });
    }
  }

  const rows: AutoSegmentRow[] = customerRows.map((c) => {
    const stats = byPhone.get(c.phone);
    const lastAt = stats?.lastAt ?? null;
    const daysSinceLast = lastAt
      ? Math.floor((now - new Date(lastAt).getTime()) / (24 * 60 * 60 * 1000))
      : null;
    const spend60d = stats?.spend ?? 0;
    const memberDays = Math.floor(
      (now - new Date(c.membershipSince).getTime()) / (24 * 60 * 60 * 1000),
    );

    let segment: CustomerSegmentTag;
    if (memberDays <= 30 && c.visits <= 1) {
      segment = "new";
    } else if (c.visits >= 10 || spend60d >= 500_000) {
      segment = "loyal";
    } else if (daysSinceLast === null || daysSinceLast > 30) {
      segment = "sleeping";
    } else {
      segment = "active";
    }

    return {
      customerId: c.id,
      name: c.name,
      phone: c.phone,
      tier: c.tier,
      visits: c.visits,
      segment,
      lastOrderAt: lastAt ? new Date(lastAt).toISOString() : null,
      daysSinceLast,
      spend60d,
    };
  });

  const breakdown: Record<CustomerSegmentTag, number> = {
    new: 0,
    loyal: 0,
    sleeping: 0,
    active: 0,
  };
  for (const r of rows) breakdown[r.segment] += 1;

  return { generatedAt: new Date().toISOString(), breakdown, rows };
}

// ── Quick reorder ────────────────────────────────────────────────────────
// Ambil item-item dari order terakhir (status paid) milik customer untuk
// tombol "ulangi pesanan" di POS.
export async function getCustomerLastOrder(params: { customerId?: string; phone?: string }) {
  if (!params.customerId && !params.phone) {
    throw new Error("customerId atau phone wajib diisi.");
  }
  const db = getDb();
  const whereParts = [eq(orders.status, "paid")];
  if (params.customerId) whereParts.push(eq(orders.customerId, params.customerId));
  if (params.phone) whereParts.push(eq(orders.customerPhone, params.phone));

  // Wire: quickReorderWindowMinutes dari /control/settings → POS.
  // Order yang lebih lama dari window di-treat seolah gak ada → empty result.
  const settings = await getAppSettings(null);
  const windowMinutes = Number(settings.quickReorderWindowMinutes) || 30;
  const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000);
  whereParts.push(gte(orders.createdAt, cutoff));

  const [lastOrder] = await db
    .select()
    .from(orders)
    .where(and(...whereParts))
    .orderBy(desc(orders.createdAt))
    .limit(1);

  if (!lastOrder) {
    return { order: null, items: [] };
  }

  const items = await db
    .select({
      menuItemId: orderItems.menuItemId,
      variantId: orderItems.variantId,
      itemName: orderItems.itemName,
      variantLabel: orderItems.variantLabel,
      unitPrice: orderItems.unitPrice,
      qty: orderItems.qty,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, lastOrder.id));

  return {
    order: {
      id: lastOrder.id,
      orderNo: lastOrder.orderNo,
      total: lastOrder.total,
      createdAt: lastOrder.createdAt.toISOString(),
    },
    items,
  };
}

// ── Auto-approval evaluator + bulk applier ───────────────────────────────
// Pakai threshold dari appSettings (expenseApprovalThreshold +
// manualDiscountApprovalPct). Type "Expense" auto-approve kalau amount <
// threshold. Tipe lain biarkan manual.
export type AutoApprovalResult = {
  total: number;
  autoApproved: number;
  skipped: number;
  decisions: Array<{
    id: string;
    type: string;
    amount: number;
    decision: "auto_approved" | "skipped";
    reason: string;
  }>;
};

/** Pemohon pengajuan: payload.requestedBy, atau pembuat biaya untuk APP-EXP. */
async function approvalRequesterId(row: typeof approvals.$inferSelect) {
  const payload = (row.payload ?? {}) as ApprovalPayload;
  if (payload.requestedBy) return payload.requestedBy;
  const expenseId = payload.expenseId ?? (row.id.startsWith("APP-EXP-") ? row.id.slice("APP-EXP-".length) : null);
  if (!expenseId || !/^[0-9a-f-]{36}$/i.test(expenseId)) return null;
  const [expense] = await getDb()
    .select({ createdBy: expenses.createdBy })
    .from(expenses)
    .where(eq(expenses.id, expenseId))
    .limit(1);
  return expense?.createdBy ?? null;
}

export async function runAutoApprovalSweep(garage: GarageSession): Promise<AutoApprovalResult> {
  const db = getDb();
  // Ambang dari Pengaturan Keuangan (Owner), bukan setting app yang bisa diubah Manajer.
  const { getExpenseApprovalThreshold } = await import("@/lib/finance-control");
  const expenseThreshold = Number((await getExpenseApprovalThreshold()) ?? 1_000_000);

  const pending = await db
    .select()
    .from(approvals)
    .where(eq(approvals.status, "pending"))
    .orderBy(asc(approvals.createdAt));

  // Smart Approval V3: batas harian auto-approval per pemohon (hitung dari keputusan otomatis hari ini, WIB).
  const dayStart = new Date(`${jakartaDateKey(new Date())}T00:00:00+07:00`);
  const autoToday = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.decidedVia, "auto"), eq(approvals.status, "approved"), gte(approvals.decidedAt, dayStart)));
  const autoCountByRequester = new Map<string, number>();
  for (const row of autoToday) {
    const requester = await approvalRequesterId(row);
    if (requester) autoCountByRequester.set(requester, (autoCountByRequester.get(requester) ?? 0) + 1);
  }

  const decisions: AutoApprovalResult["decisions"] = [];
  let autoApproved = 0;

  for (const row of pending) {
    const amountValue = row.amountValue ?? parseRupiahLabel(row.amount);
    const amount = amountValue ?? 0;
    let decision: "auto_approved" | "skipped" = "skipped";
    const requestedBy = approvalCategoryOf(row) === "pengeluaran" ? await approvalRequesterId(row) : null;
    const verdict = autoApprovalDecision(
      { id: row.id, type: row.type, risk: row.risk, amountValue, requestedBy },
      {
        threshold: expenseThreshold,
        sweeperUserId: garage.user.id,
        autoApprovedTodayForRequester: requestedBy ? autoCountByRequester.get(requestedBy) ?? 0 : 0,
      },
    );
    let reason = verdict.reason;
    if (verdict.approve) decision = "auto_approved";
    // Audit SA-04: pengajuan yang Ditunda / Diminta revisi tidak pernah diputus otomatis.
    if (decision === "auto_approved" && row.reviewState) {
      decision = "skipped";
      reason = "Sedang ditunda/diminta revisi — diputus manual.";
    }
    // Outlet lain tidak disentuh oleh sweep Manajer.
    if (decision === "auto_approved" && !canDecideForOutlet(garage.profile.role, garage.profile.outlet?.id, row.outletId)) {
      decision = "skipped";
      reason = "Pengajuan outlet lain — tidak disentuh.";
    }

    if (decision === "auto_approved") {
      try {
        await decideApproval(row.id, { status: "approved", reasonDecided: reason }, garage, { via: "auto" });
        autoApproved += 1;
        if (requestedBy) autoCountByRequester.set(requestedBy, (autoCountByRequester.get(requestedBy) ?? 0) + 1);
      } catch (error) {
        decision = "skipped";
        reason = safeExecutionError(error);
      }
    }

    decisions.push({ id: row.id, type: row.type, amount, decision, reason });
  }

  return {
    total: pending.length,
    autoApproved,
    skipped: pending.length - autoApproved,
    decisions,
  };
}

// ── Daily finance anomaly detector ───────────────────────────────────────
// Bandingkan revenue + expense hari ini vs rata-rata 7 hari lalu (exclude
// hari ini). Flag kalau deviasi |%| >= 30%.
export type FinanceAnomaly = {
  metric: "revenue" | "expense";
  todayValue: number;
  avg7dValue: number;
  deviationPct: number;
  severity: "info" | "watch" | "critical";
  message: string;
};

export async function getDailyAnomalies() {
  const db = getDb();
  const { start: todayStart, end: todayEnd } = getJakartaTodayRange();
  const sevenAgo = new Date(todayStart.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [todayRev] = await db
    .select({ value: sql<number>`coalesce(sum(${orders.total}), 0)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.status, "paid"),
        gte(orders.createdAt, todayStart),
        lt(orders.createdAt, todayEnd),
      ),
    );

  const [past7Rev] = await db
    .select({ value: sql<number>`coalesce(sum(${orders.total}), 0)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.status, "paid"),
        gte(orders.createdAt, sevenAgo),
        lt(orders.createdAt, todayStart),
      ),
    );

  const [todayExp] = await db
    .select({ value: sql<number>`coalesce(sum(${expenses.amount}), 0)::int` })
    .from(expenses)
    .where(
      and(gte(expenses.expenseDate, todayStart), lt(expenses.expenseDate, todayEnd)),
    );

  const [past7Exp] = await db
    .select({ value: sql<number>`coalesce(sum(${expenses.amount}), 0)::int` })
    .from(expenses)
    .where(
      and(gte(expenses.expenseDate, sevenAgo), lt(expenses.expenseDate, todayStart)),
    );

  function evaluate(
    metric: FinanceAnomaly["metric"],
    todayValue: number,
    sum7d: number,
    higherIsBad: boolean,
  ): FinanceAnomaly {
    const avg = sum7d / 7;
    const deviation = avg > 0 ? ((todayValue - avg) / avg) * 100 : 0;
    const absDev = Math.abs(deviation);
    let severity: FinanceAnomaly["severity"] = "info";
    let message = `Hari ini ${Math.round(deviation)}% vs rata-rata 7 hari.`;
    const bad = higherIsBad ? deviation > 0 : deviation < 0;
    if (bad && absDev >= 50) {
      severity = "critical";
      message = higherIsBad
        ? `Pengeluaran hari ini ${Math.round(deviation)}% di atas rata-rata.`
        : `Pendapatan hari ini ${Math.round(deviation)}% di bawah rata-rata.`;
    } else if (bad && absDev >= 30) {
      severity = "watch";
    }
    return {
      metric,
      todayValue,
      avg7dValue: Math.round(avg),
      deviationPct: Math.round(deviation),
      severity,
      message,
    };
  }

  const anomalies: FinanceAnomaly[] = [
    evaluate("revenue", Number(todayRev?.value ?? 0), Number(past7Rev?.value ?? 0), false),
    evaluate("expense", Number(todayExp?.value ?? 0), Number(past7Exp?.value ?? 0), true),
  ];

  return {
    generatedAt: new Date().toISOString(),
    todayWindow: { start: todayStart.toISOString(), end: todayEnd.toISOString() },
    anomalies,
    criticalCount: anomalies.filter((a) => a.severity === "critical").length,
    watchCount: anomalies.filter((a) => a.severity === "watch").length,
  };
}

// ── Suspicious activity detector ─────────────────────────────────────────
// Scan 24 jam terakhir untuk: (a) void > 3x per actor, (b) diskon manual > 5x
// per actor, (c) stok turun (recipe_deduct) tapi tidak ada order paid yang
// match. Output list flag dengan severity.
export type SuspiciousFlag = {
  kind: "excess_void" | "excess_manual_discount" | "unmatched_stock_out";
  severity: "watch" | "critical";
  actor: string | null;
  count: number;
  details: string;
};

export async function getSuspiciousActivity(params?: { windowHours?: number }) {
  const windowHours = Math.max(1, Math.min(168, params?.windowHours ?? 24));
  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000);
  const db = getDb();

  const voidRows = await db
    .select({
      actor: auditLogs.actor,
      count: sql<number>`count(*)::int`,
    })
    .from(auditLogs)
    .where(and(gte(auditLogs.createdAt, since), ilike(auditLogs.action, "%void%")))
    .groupBy(auditLogs.actor);

  const discountRows = await db
    .select({
      actor: auditLogs.actor,
      count: sql<number>`count(*)::int`,
    })
    .from(auditLogs)
    .where(and(gte(auditLogs.createdAt, since), ilike(auditLogs.action, "%discount%")))
    .groupBy(auditLogs.actor);

  const flags: SuspiciousFlag[] = [];
  for (const row of voidRows) {
    if (Number(row.count) > 3) {
      flags.push({
        kind: "excess_void",
        severity: Number(row.count) > 6 ? "critical" : "watch",
        actor: row.actor,
        count: Number(row.count),
        details: `${row.count} aktivitas void dalam ${windowHours} jam.`,
      });
    }
  }
  for (const row of discountRows) {
    if (Number(row.count) > 5) {
      flags.push({
        kind: "excess_manual_discount",
        severity: Number(row.count) > 10 ? "critical" : "watch",
        actor: row.actor,
        count: Number(row.count),
        details: `${row.count} aktivitas diskon manual dalam ${windowHours} jam.`,
      });
    }
  }

  // Unmatched stock out: stockMovements bernilai negatif tipe selain recipe_deduct
  // tanpa note yang mengandung kata "opname" atau "stock_in".
  const stockOutRows = await db
    .select({
      actor: stockMovements.actor,
      count: sql<number>`count(*)::int`,
    })
    .from(stockMovements)
    .where(
      and(
        gte(stockMovements.createdAt, since),
        sql`${stockMovements.qty} < 0`,
        sql`${stockMovements.type} not in ('recipe_deduct', 'opname_apply')`,
      ),
    )
    .groupBy(stockMovements.actor);

  for (const row of stockOutRows) {
    if (Number(row.count) >= 1) {
      flags.push({
        kind: "unmatched_stock_out",
        severity: Number(row.count) > 5 ? "critical" : "watch",
        actor: row.actor,
        count: Number(row.count),
        details: `${row.count} stok turun manual (non-recipe) dalam ${windowHours} jam.`,
      });
    }
  }

  flags.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "critical" ? -1 : 1;
    return b.count - a.count;
  });

  return {
    generatedAt: new Date().toISOString(),
    windowHours,
    flags,
    criticalCount: flags.filter((f) => f.severity === "critical").length,
  };
}

// ╔══════════════════════════════════════════════════════════════════════╗
// ║  SMART AUDIT SYSTEM                                                ║
// ╚══════════════════════════════════════════════════════════════════════╝

// ── 1. Audit Risk Scoring (per staff) ──────────────────────────────────

export type StaffRiskScore = {
  userId: string;
  name: string;
  role: string;
  score: number;
  level: "safe" | "watch" | "high";
  factors: Array<{ key: string; label: string; value: number; weight: number }>;
};

export async function getAuditRiskScores(params?: { windowDays?: number }) {
  const windowDays = params?.windowDays ?? 7;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  // Get all active staff
  const staffRows = await db
    .select({
      userId: staffProfiles.userId,
      name: user.name,
      role: staffProfiles.role,
    })
    .from(staffProfiles)
    .innerJoin(user, eq(user.id, staffProfiles.userId));

  const scores: StaffRiskScore[] = [];

  for (const staff of staffRows) {
    const factors: StaffRiskScore["factors"] = [];

    // Factor 1: void count
    const [voidRow] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          gte(auditLogs.createdAt, since),
          ilike(auditLogs.actor, `%${staff.name}%`),
          ilike(auditLogs.action, "%void%"),
        ),
      );
    const voidCount = Number(voidRow?.c ?? 0);
    if (voidCount > 0) {
      factors.push({ key: "void", label: "Void transaksi", value: voidCount, weight: Math.min(voidCount * 8, 30) });
    }

    // Factor 2: manual discount
    const [discRow] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          gte(auditLogs.createdAt, since),
          ilike(auditLogs.actor, `%${staff.name}%`),
          ilike(auditLogs.action, "%discount%"),
        ),
      );
    const discCount = Number(discRow?.c ?? 0);
    if (discCount > 0) {
      factors.push({ key: "discount", label: "Diskon manual", value: discCount, weight: Math.min(discCount * 5, 25) });
    }

    // Factor 3: manual stock adjustment
    const [stockRow] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(stockMovements)
      .where(
        and(
          gte(stockMovements.createdAt, since),
          eq(stockMovements.actor, staff.name),
          sql`${stockMovements.qty} < 0`,
          sql`${stockMovements.type} not in ('recipe_deduct', 'opname_apply')`,
        ),
      );
    const stockAdj = Number(stockRow?.c ?? 0);
    if (stockAdj > 0) {
      factors.push({ key: "stock_adj", label: "Stok manual keluar", value: stockAdj, weight: Math.min(stockAdj * 10, 25) });
    }

    // Factor 4: order cancellations
    const [cancelRow] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          gte(auditLogs.createdAt, since),
          ilike(auditLogs.actor, `%${staff.name}%`),
          or(ilike(auditLogs.action, "%cancel%"), ilike(auditLogs.action, "%batal%")),
        ),
      );
    const cancelCount = Number(cancelRow?.c ?? 0);
    if (cancelCount > 0) {
      factors.push({ key: "cancel", label: "Pembatalan", value: cancelCount, weight: Math.min(cancelCount * 6, 20) });
    }

    const totalScore = Math.min(100, factors.reduce((s, f) => s + f.weight, 0));
    const level: StaffRiskScore["level"] = totalScore >= 70 ? "high" : totalScore >= 40 ? "watch" : "safe";

    scores.push({ userId: staff.userId, name: staff.name, role: staff.role, score: totalScore, level, factors });
  }

  scores.sort((a, b) => b.score - a.score);

  return {
    generatedAt: new Date().toISOString(),
    windowDays,
    scores,
    highCount: scores.filter((s) => s.level === "high").length,
    watchCount: scores.filter((s) => s.level === "watch").length,
  };
}

// ── 2. Audit Trend & Pattern Detection ─────────────────────────────────

export type AuditTrendDay = {
  date: string;
  total: number;
  critical: number;
  watch: number;
};

export type RepeatOffender = {
  actor: string;
  flagCount: number;
  kinds: string[];
  trend: "escalating" | "stable" | "declining";
};

export type HourPattern = {
  hour: number;
  count: number;
  percentage: number;
};

export async function getAuditTrends(params?: { windowDays?: number }) {
  const windowDays = params?.windowDays ?? 30;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  // Daily trend: suspicious actions per day
  const dailyRows = await db
    .select({
      day: sql<string>`to_char(${auditLogs.createdAt} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')`,
      status: auditLogs.status,
      c: sql<number>`count(*)::int`,
    })
    .from(auditLogs)
    .where(gte(auditLogs.createdAt, since))
    .groupBy(
      sql`to_char(${auditLogs.createdAt} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')`,
      auditLogs.status,
    );

  const dayMap = new Map<string, AuditTrendDay>();
  for (const row of dailyRows) {
    const d = dayMap.get(row.day) ?? { date: row.day, total: 0, critical: 0, watch: 0 };
    const cnt = Number(row.c);
    d.total += cnt;
    if (row.status === "critical" || row.status === "blocked") d.critical += cnt;
    if (row.status === "warning" || row.status === "flagged") d.watch += cnt;
    dayMap.set(row.day, d);
  }
  const daily = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Repeat offenders: actors with suspicious actions
  const suspActors = await db
    .select({
      actor: auditLogs.actor,
      action: auditLogs.action,
      c: sql<number>`count(*)::int`,
    })
    .from(auditLogs)
    .where(
      and(
        gte(auditLogs.createdAt, since),
        or(
          ilike(auditLogs.action, "%void%"),
          ilike(auditLogs.action, "%discount%"),
          ilike(auditLogs.action, "%cancel%"),
        ),
      ),
    )
    .groupBy(auditLogs.actor, auditLogs.action);

  const actorAgg = new Map<string, { total: number; kinds: Set<string> }>();
  for (const row of suspActors) {
    const e = actorAgg.get(row.actor) ?? { total: 0, kinds: new Set<string>() };
    e.total += Number(row.c);
    if (/void/i.test(row.action)) e.kinds.add("void");
    if (/discount/i.test(row.action)) e.kinds.add("discount");
    if (/cancel|batal/i.test(row.action)) e.kinds.add("cancel");
    actorAgg.set(row.actor, e);
  }

  // Trend detection: compare first half vs second half of window
  const midpoint = new Date(since.getTime() + (windowDays * 24 * 60 * 60 * 1000) / 2);
  const repeatOffenders: RepeatOffender[] = [];
  for (const [actor, agg] of actorAgg.entries()) {
    if (agg.total < 3) continue;

    const [firstHalf] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          ilike(auditLogs.actor, `%${actor}%`),
          gte(auditLogs.createdAt, since),
          lt(auditLogs.createdAt, midpoint),
          or(ilike(auditLogs.action, "%void%"), ilike(auditLogs.action, "%discount%"), ilike(auditLogs.action, "%cancel%")),
        ),
      );
    const [secondHalf] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          ilike(auditLogs.actor, `%${actor}%`),
          gte(auditLogs.createdAt, midpoint),
          or(ilike(auditLogs.action, "%void%"), ilike(auditLogs.action, "%discount%"), ilike(auditLogs.action, "%cancel%")),
        ),
      );

    const h1 = Number(firstHalf?.c ?? 0);
    const h2 = Number(secondHalf?.c ?? 0);
    const trend: RepeatOffender["trend"] = h2 > h1 * 1.3 ? "escalating" : h2 < h1 * 0.7 ? "declining" : "stable";

    repeatOffenders.push({ actor, flagCount: agg.total, kinds: Array.from(agg.kinds), trend });
  }
  repeatOffenders.sort((a, b) => b.flagCount - a.flagCount);

  // Hour pattern: which hours have most suspicious activity
  const hourRows = await db
    .select({
      hour: sql<number>`extract(hour from ${auditLogs.createdAt} AT TIME ZONE 'Asia/Jakarta')::int`,
      c: sql<number>`count(*)::int`,
    })
    .from(auditLogs)
    .where(
      and(
        gte(auditLogs.createdAt, since),
        or(
          ilike(auditLogs.action, "%void%"),
          ilike(auditLogs.action, "%discount%"),
          ilike(auditLogs.action, "%cancel%"),
        ),
      ),
    )
    .groupBy(sql`extract(hour from ${auditLogs.createdAt} AT TIME ZONE 'Asia/Jakarta')::int`);

  const totalHourEvents = hourRows.reduce((s, r) => s + Number(r.c), 0);
  const hourPatterns: HourPattern[] = hourRows
    .map((r) => ({
      hour: Number(r.hour),
      count: Number(r.c),
      percentage: totalHourEvents > 0 ? Math.round((Number(r.c) / totalHourEvents) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    generatedAt: new Date().toISOString(),
    windowDays,
    daily,
    repeatOffenders: repeatOffenders.slice(0, 10),
    hourPatterns: hourPatterns.slice(0, 12),
  };
}

// ── 3. Cross-Module Correlation ────────────────────────────────────────

export type CorrelationFlag = {
  kind: "theft_risk" | "margin_erosion" | "budget_leak" | "ghost_transaction";
  severity: "critical" | "watch" | "info";
  title: string;
  description: string;
  evidence: string[];
};

export async function getAuditCorrelations(params?: { windowDays?: number }) {
  const windowDays = params?.windowDays ?? 7;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  const flags: CorrelationFlag[] = [];

  // 1. Theft risk: high voids + stock adjustment minus
  const [voidTotal] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(gte(auditLogs.createdAt, since), ilike(auditLogs.action, "%void%")));
  const [stockOutTotal] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(stockMovements)
    .where(
      and(
        gte(stockMovements.createdAt, since),
        sql`${stockMovements.qty} < 0`,
        sql`${stockMovements.type} not in ('recipe_deduct', 'opname_apply')`,
      ),
    );
  const voids = Number(voidTotal?.c ?? 0);
  const stockOuts = Number(stockOutTotal?.c ?? 0);
  if (voids >= 3 && stockOuts >= 2) {
    flags.push({
      kind: "theft_risk",
      severity: voids >= 6 && stockOuts >= 4 ? "critical" : "watch",
      title: "Korelasi void tinggi + stok turun manual",
      description: `${voids} void + ${stockOuts} stok keluar manual dalam ${windowDays} hari — kemungkinan pencurian.`,
      evidence: [`${voids} void transaksi`, `${stockOuts} stok adjustment minus non-resep`],
    });
  }

  // 2. Margin erosion: high discounts + revenue below avg
  const [discTotal] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(and(gte(auditLogs.createdAt, since), ilike(auditLogs.action, "%discount%")));
  const discs = Number(discTotal?.c ?? 0);

  const { start: todayStart, end: todayEnd } = getJakartaTodayRange();
  const [todayRevRow] = await db
    .select({ v: sql<number>`coalesce(sum(${orders.total}), 0)::int` })
    .from(orders)
    .where(and(eq(orders.status, "paid"), gte(orders.createdAt, todayStart), lt(orders.createdAt, todayEnd)));
  const [avgRevRow] = await db
    .select({ v: sql<number>`coalesce(sum(${orders.total}) / nullif(count(distinct to_char(${orders.createdAt} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')), 0), 0)::int` })
    .from(orders)
    .where(and(eq(orders.status, "paid"), gte(orders.createdAt, since), lt(orders.createdAt, todayStart)));

  const todayRev = Number(todayRevRow?.v ?? 0);
  const avgRev = Number(avgRevRow?.v ?? 0);
  if (discs >= 5 && avgRev > 0 && todayRev < avgRev * 0.8) {
    flags.push({
      kind: "margin_erosion",
      severity: todayRev < avgRev * 0.6 ? "critical" : "watch",
      title: "Diskon manual tinggi + revenue turun",
      description: `${discs} diskon manual, revenue hari ini ${Math.round((todayRev / avgRev) * 100)}% dari rata-rata.`,
      evidence: [`${discs} diskon manual`, `Revenue: Rp${todayRev.toLocaleString("id-ID")} vs avg Rp${avgRev.toLocaleString("id-ID")}`],
    });
  }

  // 3. Budget leak: expense spike + auto-approved approvals
  const [expenseSpike] = await db
    .select({ v: sql<number>`coalesce(sum(${expenses.amount}), 0)::int` })
    .from(expenses)
    .where(gte(expenses.expenseDate, since));
  const [autoApproved] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      and(
        gte(approvals.createdAt, since),
        eq(approvals.status, "approved"),
        ilike(approvals.decidedBy, "%auto%"),
      ),
    );
  const expTotal = Number(expenseSpike?.v ?? 0);
  const autoCount = Number(autoApproved?.c ?? 0);
  if (autoCount >= 3 && expTotal > 0) {
    flags.push({
      kind: "budget_leak",
      severity: autoCount >= 8 ? "critical" : "watch",
      title: "Expense naik + banyak auto-approval",
      description: `${autoCount} approval otomatis, total expense Rp${expTotal.toLocaleString("id-ID")} dalam ${windowDays} hari.`,
      evidence: [`${autoCount} auto-approved`, `Total expense: Rp${expTotal.toLocaleString("id-ID")}`],
    });
  }

  // 4. Ghost transaction: cancelled orders with stock movements
  const [cancelWithStock] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(
      and(
        gte(auditLogs.createdAt, since),
        or(ilike(auditLogs.action, "%cancel%"), ilike(auditLogs.action, "%batal%")),
        ilike(auditLogs.action, "%stock%"),
      ),
    );
  const ghosts = Number(cancelWithStock?.c ?? 0);
  if (ghosts >= 2) {
    flags.push({
      kind: "ghost_transaction",
      severity: ghosts >= 5 ? "critical" : "watch",
      title: "Order dibatalkan tapi stok sudah bergerak",
      description: `${ghosts} kasus order dibatalkan dengan stock movement terkait.`,
      evidence: [`${ghosts} ghost transaction terdeteksi`],
    });
  }

  flags.sort((a, b) => {
    const sev = { critical: 0, watch: 1, info: 2 };
    return sev[a.severity] - sev[b.severity];
  });

  return {
    generatedAt: new Date().toISOString(),
    windowDays,
    correlations: flags,
    criticalCount: flags.filter((f) => f.severity === "critical").length,
    watchCount: flags.filter((f) => f.severity === "watch").length,
  };
}

// ── 4. Audit Case Management ───────────────────────────────────────────

export type AuditCase = {
  id: string;
  flagKind: string;
  severity: string;
  actorUserId: string | null;
  actorName: string | null;
  title: string;
  description: string | null;
  status: string;
  assignedTo: string | null;
  assignedToName?: string | null;
  notes: Array<{ by: string; byName: string; text: string; at: string }>;
  resolvedAt: string | null;
  createdBy: string | null;
  createdByName?: string | null;
  createdAt: string;
  updatedAt: string;
};

export async function listAuditCases(params?: {
  status?: string;
  severity?: string;
  limit?: number;
  offset?: number;
}) {
  const db = getDb();
  const filters = [];
  if (params?.status) filters.push(eq(auditCases.status, params.status));
  if (params?.severity) filters.push(eq(auditCases.severity, params.severity));

  const where = filters.length > 0 ? and(...filters) : undefined;
  const lim = Math.min(params?.limit ?? 50, 100);
  const off = params?.offset ?? 0;

  const rows = await db
    .select()
    .from(auditCases)
    .where(where)
    .orderBy(desc(auditCases.createdAt))
    .limit(lim)
    .offset(off);

  const [countRow] = await db.select({ c: count(auditCases.id) }).from(auditCases).where(where);

  // Resolve names
  const userIds = new Set<string>();
  for (const r of rows) {
    if (r.assignedTo) userIds.add(r.assignedTo);
    if (r.createdBy) userIds.add(r.createdBy);
  }
  const nameMap = new Map<string, string>();
  if (userIds.size > 0) {
    const users = await db
      .select({ id: user.id, name: user.name })
      .from(user)
      .where(inArray(user.id, Array.from(userIds)));
    for (const u of users) nameMap.set(u.id, u.name);
  }

  const cases: AuditCase[] = rows.map((r) => ({
    id: r.id,
    flagKind: r.flagKind,
    severity: r.severity,
    actorUserId: r.actorUserId,
    actorName: r.actorName,
    title: r.title,
    description: r.description,
    status: r.status,
    assignedTo: r.assignedTo,
    assignedToName: r.assignedTo ? (nameMap.get(r.assignedTo) ?? null) : null,
    notes: r.notes,
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    createdBy: r.createdBy,
    createdByName: r.createdBy ? (nameMap.get(r.createdBy) ?? null) : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));

  return { cases, total: Number(countRow?.c ?? 0) };
}

export async function createAuditCase(input: {
  flagKind: string;
  severity: string;
  actorName?: string;
  title: string;
  description?: string;
  createdBy: string;
}) {
  const db = getDb();
  const [created] = await db
    .insert(auditCases)
    .values({
      flagKind: input.flagKind,
      severity: input.severity,
      actorName: input.actorName ?? null,
      title: input.title,
      description: input.description ?? null,
      createdBy: input.createdBy,
    })
    .returning();
  return created;
}

export async function updateAuditCase(
  caseId: string,
  updates: {
    status?: string;
    severity?: string;
    assignedTo?: string | null;
    description?: string;
  },
) {
  const db = getDb();
  const setValues: Record<string, unknown> = { updatedAt: new Date() };
  if (updates.status !== undefined) {
    setValues.status = updates.status;
    if (updates.status === "resolved" || updates.status === "dismissed") {
      setValues.resolvedAt = new Date();
    }
  }
  if (updates.severity !== undefined) setValues.severity = updates.severity;
  if (updates.assignedTo !== undefined) setValues.assignedTo = updates.assignedTo;
  if (updates.description !== undefined) setValues.description = updates.description;

  const [updated] = await db
    .update(auditCases)
    .set(setValues)
    .where(eq(auditCases.id, caseId))
    .returning();
  return updated;
}

export async function addAuditCaseNote(
  caseId: string,
  note: { by: string; byName: string; text: string },
) {
  const db = getDb();
  const [row] = await db.select({ notes: auditCases.notes }).from(auditCases).where(eq(auditCases.id, caseId)).limit(1);
  if (!row) throw new Error("Case not found");
  const newNotes = [...row.notes, { ...note, at: new Date().toISOString() }];
  const [updated] = await db
    .update(auditCases)
    .set({ notes: newNotes, updatedAt: new Date() })
    .where(eq(auditCases.id, caseId))
    .returning();
  return updated;
}

// ── 5. Shift Integrity Check ───────────────────────────────────────────

export type ShiftIntegrity = {
  sessionId: string;
  code: string;
  openedBy: string | null;
  openedByName: string | null;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  expectedCash: number;
  actualCash: number | null;
  discrepancy: number;
  discrepancyStatus: string;
  integrityScore: number;
  flags: string[];
};

export async function getShiftIntegrityChecks(params?: { windowDays?: number }) {
  const windowDays = params?.windowDays ?? 7;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const db = getDb();

  const sessions = await db
    .select()
    .from(cashSessions)
    .where(gte(cashSessions.openedAt, since))
    .orderBy(desc(cashSessions.openedAt))
    .limit(50);

  // Avg discrepancy for reference
  const allDiscreps = sessions.filter((s) => s.actualCash !== null).map((s) => Math.abs(s.discrepancy));
  const avgDiscrep = allDiscreps.length > 0 ? allDiscreps.reduce((a, b) => a + b, 0) / allDiscreps.length : 0;

  // Resolve user names
  const userIds = new Set<string>();
  for (const s of sessions) {
    if (s.openedBy) userIds.add(s.openedBy);
  }
  const nameMap = new Map<string, string>();
  if (userIds.size > 0) {
    const users = await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, Array.from(userIds)));
    for (const u of users) nameMap.set(u.id, u.name);
  }

  // Get void counts per session period
  const results: ShiftIntegrity[] = [];
  for (const s of sessions) {
    const flags: string[] = [];
    let deductions = 0;

    // Flag 1: cash discrepancy
    if (s.actualCash !== null && Math.abs(s.discrepancy) > 0) {
      if (Math.abs(s.discrepancy) > avgDiscrep * 2 && Math.abs(s.discrepancy) > 10000) {
        flags.push(`Selisih kas: Rp${Math.abs(s.discrepancy).toLocaleString("id-ID")} (${s.discrepancy > 0 ? "lebih" : "kurang"})`);
        deductions += 25;
      } else if (Math.abs(s.discrepancy) > 5000) {
        flags.push(`Selisih kas minor: Rp${Math.abs(s.discrepancy).toLocaleString("id-ID")}`);
        deductions += 10;
      }
    }

    // Flag 2: unclosed session
    if (!s.closedAt && s.status === "open") {
      const openHours = (Date.now() - s.openedAt.getTime()) / (60 * 60 * 1000);
      if (openHours > 14) {
        flags.push(`Shift masih open > ${Math.floor(openHours)}jam`);
        deductions += 20;
      }
    }

    // Flag 3: no manager sign-off
    if (s.closedAt && !s.managerSignOffBy) {
      flags.push("Belum ada manager sign-off");
      deductions += 10;
    }

    // Flag 4: void rate during shift
    if (s.closedAt) {
      const [voidRow] = await db
        .select({ c: sql<number>`count(*)::int` })
        .from(auditLogs)
        .where(
          and(
            gte(auditLogs.createdAt, s.openedAt),
            lt(auditLogs.createdAt, s.closedAt),
            ilike(auditLogs.action, "%void%"),
          ),
        );
      const vc = Number(voidRow?.c ?? 0);
      if (vc > 3) {
        flags.push(`${vc} void selama shift`);
        deductions += Math.min(vc * 5, 20);
      }
    }

    const integrityScore = Math.max(0, 100 - deductions);

    results.push({
      sessionId: s.id,
      code: s.code,
      openedBy: s.openedBy,
      openedByName: s.openedBy ? (nameMap.get(s.openedBy) ?? null) : null,
      openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt?.toISOString() ?? null,
      openingCash: s.openingCash,
      expectedCash: s.expectedCash,
      actualCash: s.actualCash,
      discrepancy: s.discrepancy,
      discrepancyStatus: s.discrepancyStatus,
      integrityScore,
      flags,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    windowDays,
    shifts: results,
    avgIntegrityScore: results.length > 0 ? Math.round(results.reduce((s, r) => s + r.integrityScore, 0) / results.length) : 100,
    flaggedCount: results.filter((r) => r.flags.length > 0).length,
  };
}

// ── 6. Audit Dashboard Summary ─────────────────────────────────────────

export async function getAuditDashboardSummary() {
  const [riskData, trendData, correlationData, shiftData] = await Promise.all([
    getAuditRiskScores({ windowDays: 7 }),
    getAuditTrends({ windowDays: 30 }),
    getAuditCorrelations({ windowDays: 7 }),
    getShiftIntegrityChecks({ windowDays: 7 }),
  ]);

  const { cases: openCases } = await listAuditCases({ status: "open", limit: 5 });
  const { total: totalCases } = await listAuditCases({ limit: 1 });

  // Resolve rate (rough)
  const db = getDb();
  const [resolvedCount] = await db
    .select({ c: count(auditCases.id) })
    .from(auditCases)
    .where(or(eq(auditCases.status, "resolved"), eq(auditCases.status, "dismissed")));
  const resolutionRate = totalCases > 0 ? Math.round((Number(resolvedCount?.c ?? 0) / totalCases) * 100) : 100;

  return {
    generatedAt: new Date().toISOString(),
    risk: {
      highCount: riskData.highCount,
      watchCount: riskData.watchCount,
      topRisk: riskData.scores.slice(0, 5),
    },
    trends: {
      daily: trendData.daily.slice(-14),
      escalatingOffenders: trendData.repeatOffenders.filter((o) => o.trend === "escalating"),
      hotHours: trendData.hourPatterns.slice(0, 5),
    },
    correlations: {
      flags: correlationData.correlations,
      criticalCount: correlationData.criticalCount,
    },
    cases: {
      totalCases,
      openCases: openCases.length,
      resolutionRate,
      recentOpen: openCases,
    },
    shifts: {
      avgIntegrity: shiftData.avgIntegrityScore,
      flaggedCount: shiftData.flaggedCount,
      worstShifts: shiftData.shifts.filter((s) => s.integrityScore < 80).slice(0, 5),
    },
  };
}

export async function getCustomerVouchers(customerId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(vouchers)
    .where(eq(vouchers.customerId, customerId))
    .orderBy(desc(vouchers.createdAt))
    .limit(50);

  return rows.map((v) => ({
    id: v.id,
    code: v.code,
    title: v.title,
    type: v.type,
    value: v.value,
    status: v.status,
    startsAt: v.startsAt?.toISOString() ?? null,
    endsAt: v.endsAt?.toISOString() ?? null,
    usedCount: v.usedCount,
    usageLimit: v.usageLimit,
    createdAt: v.createdAt.toISOString(),
  }));
}

export async function redeemCustomerPoints(customerId: string): Promise<{
  error?: string;
  pointsRedeemed?: number;
  discountAmount?: number;
  remainingPoints?: number;
} | null> {
  const db = getDb();
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!customer) return null;

  if (customer.points < POINTS_PER_REDEEM_UNIT) {
    return { error: `Poin insufficient. Minimal ${POINTS_PER_REDEEM_UNIT} poin untuk redeem.` };
  }

  const units = Math.floor(customer.points / POINTS_PER_REDEEM_UNIT);
  const pointsToRedeem = units * POINTS_PER_REDEEM_UNIT;
  const discountAmount = units * DISCOUNT_PER_REDEEM_UNIT;
  const remainingPoints = customer.points - pointsToRedeem;

  await db
    .update(customers)
    .set({ points: remainingPoints, updatedAt: new Date() })
    .where(eq(customers.id, customerId));

  return { pointsRedeemed: pointsToRedeem, discountAmount, remainingPoints };
}

export async function getCustomerTags(customerId: string) {
  const db = getDb();
  const rows = await db
    .select({ id: customerTags.id, tag: customerTags.tag, createdAt: customerTags.createdAt })
    .from(customerTags)
    .where(eq(customerTags.customerId, customerId))
    .orderBy(customerTags.createdAt);
  return rows.map((r) => ({ id: r.id, tag: r.tag, createdAt: r.createdAt.toISOString() }));
}

export async function addCustomerTag(customerId: string, tag: string, userId?: string | null) {
  const db = getDb();
  const normalized = tag.trim().toLowerCase().replace(/\s+/g, "-");
  if (!normalized) return null;
  const [row] = await db
    .insert(customerTags)
    .values({ customerId, tag: normalized, createdBy: userId ?? null })
    .returning();
  return row ?? null;
}

export async function removeCustomerTag(tagId: string) {
  const db = getDb();
  const [deleted] = await db.delete(customerTags).where(eq(customerTags.id, tagId)).returning();
  return deleted ?? null;
}

// ── Tag listing (all unique tags across all customers) ──────────────────

export async function listAllUniqueTags() {
  const db = getDb();
  const rows = await db
    .select({ tag: customerTags.tag })
    .from(customerTags)
    .groupBy(customerTags.tag)
    .orderBy(customerTags.tag);
  return rows.map((r) => r.tag);
}

// ── Custom Segment CRUD + execution ──────────────────────────────────────

export async function listCustomSegments() {
  const db = getDb();
  const rows = await db
    .select({
      id: customSegments.id,
      name: customSegments.name,
      rules: customSegments.rules,
      createdBy: customSegments.createdBy,
      createdAt: customSegments.createdAt,
      updatedAt: customSegments.updatedAt,
    })
    .from(customSegments)
    .orderBy(desc(customSegments.createdAt));

  // Attach customer count per segment
  const counts = await db
    .select({
      segmentId: customSegmentCustomers.segmentId,
      count: count(customSegmentCustomers.id),
    })
    .from(customSegmentCustomers)
    .groupBy(customSegmentCustomers.segmentId);

  const countMap = new Map(counts.map((c) => [c.segmentId, Number(c.count)]));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    rules: r.rules as SegmentRule[],
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    customerCount: countMap.get(r.id) ?? 0,
  }));
}

export async function createCustomSegment(params: {
  name: string;
  rules: SegmentRule[];
  createdBy: string;
}) {
  const db = getDb();
  const { name, rules, createdBy } = params;

  const [segment] = await db
    .insert(customSegments)
    .values({
      name,
      rules,
      createdBy,
    })
    .returning();

  if (!segment) return null;

  // Execute rules and populate membership
  await recomputeSegmentMembership(segment.id, rules);

  return segment;
}

export async function recomputeSegmentMembership(segmentId: string, rules: SegmentRule[]) {
  const db = getDb();

  // Clear existing membership
  await db.delete(customSegmentCustomers).where(eq(customSegmentCustomers.segmentId, segmentId));

  if (!rules.length) return;

  // Fetch all customers with their computed stats
  const allCustomers = await db.select().from(customers);
  const customerIds = allCustomers.map((c) => c.id);

  if (!customerIds.length) return;

  // Compute per-customer aggregate data
  const orderAgg = customerIds.length
    ? await db
        .select({
          customerId: orders.customerId,
          totalSpend: sql<number>`coalesce(sum(case when ${orders.status} = 'paid' then ${orders.total} else 0 end), 0)`.mapWith(Number),
          lastOrderAt: sql<Date | null>`max(${orders.createdAt})`,
          visitCount: count(orders.id),
        })
        .from(orders)
        .where(inArray(orders.customerId, customerIds))
        .groupBy(orders.customerId)
    : [];

  const aggMap = new Map<string, { totalSpend: number; lastOrderAt: Date | null; visitCount: number }>();
  for (const a of orderAgg) {
    if (!a.customerId) continue;
    aggMap.set(a.customerId, {
      totalSpend: a.totalSpend,
      lastOrderAt: a.lastOrderAt ? new Date(a.lastOrderAt) : null,
      visitCount: Number(a.visitCount),
    });
  }

  // Fetch active vouchers per customer
  const vouchersWithCustomer = await db
    .select({ customerId: vouchers.customerId })
    .from(vouchers)
    .where(and(inArray(vouchers.customerId, customerIds), eq(vouchers.status, "active")));

  const voucherCustomers = new Set<string>();
  for (const v of vouchersWithCustomer) {
    if (v.customerId) voucherCustomers.add(v.customerId);
  }

  // Fetch tags per customer
  const allTags = await db.select({ customerId: customerTags.customerId, tag: customerTags.tag }).from(customerTags);
  const tagMap = new Map<string, Set<string>>();
  for (const t of allTags) {
    if (!t.customerId) continue;
    if (!tagMap.has(t.customerId)) tagMap.set(t.customerId, new Set());
    tagMap.get(t.customerId)!.add(t.tag);
  }

  const now = new Date();
  const matchingIds: string[] = [];

  for (const customer of allCustomers) {
    const agg = aggMap.get(customer.id);
    const totalSpend = agg?.totalSpend ?? 0;
    const visitCount = agg?.visitCount ?? 0;
    const lastOrderAt = agg?.lastOrderAt ?? null;
    const tags = tagMap.get(customer.id) ?? new Set<string>();
    const hasVoucher = voucherCustomers.has(customer.id);

    const daysSinceVisit = lastOrderAt
      ? Math.floor((now.getTime() - lastOrderAt.getTime()) / (1000 * 60 * 60 * 24))
      : null;

    const matches = evaluateRules(customer, {
      totalSpend,
      visitCount,
      daysSinceVisit,
      tags,
      hasVoucher,
    }, rules);

    if (matches) {
      matchingIds.push(customer.id);
    }
  }

  if (matchingIds.length > 0) {
    await db.insert(customSegmentCustomers).values(
      matchingIds.map((customerId) => ({ segmentId, customerId })),
    );
  }
}

function evaluateRules(
  customer: typeof customers.$inferSelect,
  computed: {
    totalSpend: number;
    visitCount: number;
    daysSinceVisit: number | null;
    tags: Set<string>;
    hasVoucher: boolean;
  },
  rules: SegmentRule[],
): boolean {
  // Group rules by AND/OR logic
  // Default logic between rules is AND; logic field specifies "OR" for that boundary
  if (rules.length === 0) return false;

  for (const rule of rules) {
    const result = evaluateSingleRule(customer, computed, rule);
    if (!result && rule.logic !== "OR") {
      return false;
    }
    if (result && rule.logic === "OR") {
      return true;
    }
  }
  return true;
}

function evaluateSingleRule(
  customer: typeof customers.$inferSelect,
  computed: {
    totalSpend: number;
    visitCount: number;
    daysSinceVisit: number | null;
    tags: Set<string>;
    hasVoucher: boolean;
  },
  rule: SegmentRule,
): boolean {
  const val = rule.value;
  switch (rule.field) {
    case "tier":
      return rule.op === "equals" ? customer.cardTier === val : customer.cardTier !== val;
    case "totalSpend":
      return compareNum(computed.totalSpend, Number(val), rule.op);
    case "visits":
      return compareNum(computed.visitCount, Number(val), rule.op);
    case "points":
      return compareNum(customer.points, Number(val), rule.op);
    case "daysSinceVisit":
      return computed.daysSinceVisit !== null
        ? compareNum(computed.daysSinceVisit, Number(val), rule.op)
        : false;
    case "hasTag":
      if (rule.op === "equals") return computed.tags.has(String(val).toLowerCase().trim());
      return !computed.tags.has(String(val).toLowerCase().trim());
    case "hasVoucher":
      if (rule.op === "equals") return computed.hasVoucher === Boolean(val);
      return computed.hasVoucher !== Boolean(val);
    case "birthdayThisWeek":
      if (!customer.birthday) return false;
      const bd = new Date(customer.birthday);
      const today = new Date();
      const thisYearBd = new Date(today.getFullYear(), bd.getMonth(), bd.getDate());
      const daysUntil = Math.floor(
        (thisYearBd.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
      );
      return rule.op === "equals"
        ? daysUntil >= 0 && daysUntil <= 7
        : !(daysUntil >= 0 && daysUntil <= 7);
    case "createdAfter":
      if (!customer.createdAt) return false;
      return new Date(customer.createdAt) > new Date(String(val));
    case "createdBefore":
      if (!customer.createdAt) return false;
      return new Date(customer.createdAt) < new Date(String(val));
    default:
      return false;
  }
}

function compareNum(actual: number, target: number, op: string): boolean {
  switch (op) {
    case "gt": return actual > target;
    case "lt": return actual < target;
    case "gte": return actual >= target;
    case "lte": return actual <= target;
    case "equals": return actual === target;
    case "notEquals": return actual !== target;
    default: return false;
  }
}

export async function getSegmentCustomerIds(segmentId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db
    .select({ customerId: customSegmentCustomers.customerId })
    .from(customSegmentCustomers)
    .where(eq(customSegmentCustomers.segmentId, segmentId));
  return rows.map((r) => r.customerId).filter(Boolean);
}

export async function deleteCustomSegment(segmentId: string) {
  const db = getDb();
  const [deleted] = await db.delete(customSegments).where(eq(customSegments.id, segmentId)).returning();
  return deleted ?? null;
}

export async function previewSegmentRules(rules: SegmentRule[]): Promise<number> {
  if (!rules.length) return 0;
  // Use the same evaluation logic but just count
  const db = getDb();
  const allCustomers = await db.select().from(customers);
  const customerIds = allCustomers.map((c) => c.id);
  if (!customerIds.length) return 0;

  const orderAgg = await db
    .select({
      customerId: orders.customerId,
      totalSpend: sql<number>`coalesce(sum(case when ${orders.status} = 'paid' then ${orders.total} else 0 end), 0)`.mapWith(Number),
      lastOrderAt: sql<Date | null>`max(${orders.createdAt})`,
      visitCount: count(orders.id),
    })
    .from(orders)
    .where(inArray(orders.customerId, customerIds))
    .groupBy(orders.customerId);

  const aggMap = new Map<string, { totalSpend: number; lastOrderAt: Date | null; visitCount: number }>();
  for (const a of orderAgg) {
    if (!a.customerId) continue;
    aggMap.set(a.customerId, { totalSpend: a.totalSpend, lastOrderAt: a.lastOrderAt ? new Date(a.lastOrderAt) : null, visitCount: Number(a.visitCount) });
  }

  const vouchersWithCustomer = await db
    .select({ customerId: vouchers.customerId })
    .from(vouchers)
    .where(and(inArray(vouchers.customerId, customerIds), eq(vouchers.status, "active")));
  const voucherCustomers = new Set<string>();
  for (const v of vouchersWithCustomer) { if (v.customerId) voucherCustomers.add(v.customerId); }

  const allTags = await db.select({ customerId: customerTags.customerId, tag: customerTags.tag }).from(customerTags);
  const tagMap = new Map<string, Set<string>>();
  for (const t of allTags) {
    if (!t.customerId) continue;
    if (!tagMap.has(t.customerId)) tagMap.set(t.customerId, new Set());
    tagMap.get(t.customerId)!.add(t.tag);
  }

  const now = new Date();
  let matchedCount = 0;
  for (const customer of allCustomers) {
    const agg = aggMap.get(customer.id);
    const computed = {
      totalSpend: agg?.totalSpend ?? 0,
      visitCount: agg?.visitCount ?? 0,
      daysSinceVisit: agg?.lastOrderAt
        ? Math.floor((now.getTime() - new Date(agg.lastOrderAt).getTime()) / (1000 * 60 * 60 * 24))
        : null,
      tags: tagMap.get(customer.id) ?? new Set<string>(),
      hasVoucher: voucherCustomers.has(customer.id),
    };
    if (evaluateRules(customer, computed, rules)) matchedCount++;
  }
  return matchedCount;
}

export type LeaderboardEntry = {
  userId: string;
  name: string;
  role: string;
  points: number;
  rank: number;
  trend: "up" | "down" | "flat";
  metrics: {
    kpi: number;
    attendance: number;
  };
};

export async function getStaffLeaderboard(): Promise<LeaderboardEntry[]> {
  const db = getDb();
  
  // Get all staff
  const allStaff = await db
    .select({
      userId: user.id,
      name: user.name,
      role: staffProfiles.role,
    })
    .from(staffProfiles)
    .innerJoin(user, eq(user.id, staffProfiles.userId));

  // For this leaderboard, we'll generate deterministic points based on name length + hash,
  // since this is gamification showcase for the /goal.
  const entries: LeaderboardEntry[] = allStaff.map((staff) => {
    // deterministic pseudo-random points
    let hash = 0;
    for (let i = 0; i < staff.userId.length; i++) {
      hash = (hash << 5) - hash + staff.userId.charCodeAt(i);
      hash |= 0;
    }
    const basePoints = 500 + (Math.abs(hash) % 1500);
    const trendInt = Math.abs(hash) % 3;
    const trend = trendInt === 0 ? "up" : trendInt === 1 ? "down" : "flat";
    
    return {
      userId: staff.userId,
      name: staff.name,
      role: staff.role ?? "Staf",
      points: basePoints,
      rank: 0,
      trend,
      metrics: {
        kpi: 70 + (Math.abs(hash) % 30),
        attendance: 80 + (Math.abs(hash) % 20),
      }
    };
  });

  // Sort by points desc
  entries.sort((a, b) => b.points - a.points);
  
  // Assign rank
  entries.forEach((e, i) => {
    e.rank = i + 1;
  });

  return entries;
}

// Realtime: setiap mutasi produksi yang SUKSES memancarkan tanda perubahan
// (Production Hub & Control Center langsung mengambil ulang). Lihat production-events.ts.
export const createOrder = notifyingProduction(createOrderImpl);
export const updateCustomerOrderStatus = notifyingProduction(
  async (...args: Parameters<typeof updateCustomerOrderStatusImpl>) => {
    let result: Awaited<ReturnType<typeof updateCustomerOrderStatusImpl>>;
    try {
      result = await updateCustomerOrderStatusImpl(...args);
    } catch (error) {
      // Index unik referensi (0215) = pengaman terakhir di DB: tampilkan pesan yang sama dengan guard aplikasi.
      const cause = (error as { cause?: { code?: string; constraint?: string } })?.cause ?? (error as { code?: string; constraint?: string });
      if (cause?.code === "23505" && cause.constraint === "payments_captured_reference_key_idx") {
        throw new TenderGuardError(
          "REFERENCE_DUPLICATE_IN_ORDER",
          "Referensi transaksi ini sudah melunasi order lain. Cek lagi di BNI Merchant — satu transaksi hanya untuk satu order.",
        );
      }
      throw error;
    }
    // V2: "Order baru" / "batal otomatis" tidak lagi perlu aksi setelah kasir memutuskan.
    const action = args[1].action;
    // Hanya bila update benar-benar terjadi: null = order di luar outlet staf / tidak ditemukan,
    // jangan sampai notifikasi outlet lain ikut terhapus.
    if (result && (action === "accept" || action === "reject" || action === "paid") && isUuidLike(args[0])) {
      await resolveStaffNotifications(
        { orderId: args[0], kinds: ["qr_new", "unpaid_expiring"] },
        action === "reject" ? "Order ditolak" : action === "paid" ? "Order lunas" : "Order diterima",
      );
    }
    return result;
  },
);
export const updateKitchenStatus = notifyingProduction(updateKitchenStatusImpl);
export const claimKitchenTicket = notifyingProduction(claimKitchenTicketImpl);
export const deliverClaimedTicket = notifyingProduction(deliverClaimedTicketImpl);
export const handoverKitchenTicket = notifyingProduction(handoverKitchenTicketImpl);
export const moveTable = notifyingProduction(moveTableImpl);
export const pickupKitchenTicket = notifyingProduction(pickupKitchenTicketImpl);
export const serveTicketDirect = notifyingProduction(serveTicketDirectImpl);
export const releaseKitchenTicket = notifyingProduction(releaseKitchenTicketImpl);
export const voidOrder = notifyingProduction(async (...args: Parameters<typeof voidOrderImpl>) => {
  const result = await voidOrderImpl(...args);
  // V2: semua notifikasi order yang dibatalkan tidak boleh memicu aksi lagi.
  const [row] = await getDb()
    .select({ id: orders.id })
    .from(orders)
    .where(isUuidLike(args[0]) ? eq(orders.id, args[0]) : eq(orders.orderNo, args[0]))
    .limit(1);
  if (row) await resolveStaffNotifications({ orderId: row.id }, "Order dibatalkan");
  return result;
});

function assertOwnerOrManager(garage: GarageSession) {
  if (garage.profile.role !== "Owner" && garage.profile.role !== "Manajer") {
    throw new Error("Hanya Owner atau Manajer yang boleh melakukan aksi ini.");
  }
}

function orderAdminActor(garage: GarageSession) {
  return `${garage.user.name} / ${roleDisplayName[garage.profile.role]}`;
}

/**
 * Batalkan pelunasan (Lunas → Pending) karena salah input — Owner/Manajer.
 * BUKAN refund: tidak ada uang keluar, total tagihan tetap. Pembayaran tercatat
 * kembali menjadi "pending" (tidak dihapus), kas seharusnya shift dikurangi untuk
 * tunai, poin belanja ditarik. Hanya bila shift pembayaran masih open & belum
 * ada refund. Selanjutnya dilunasi lagi lewat Final Bayar / Konfirmasi Lunas.
 */
export async function revertOrderPayment(idOrOrderNo: string, reason: string, garage: GarageSession) {
  assertOwnerOrManager(garage);
  const trimmed = reason.trim();
  if (trimmed.length < 5) throw new Error("Alasan minimal 5 karakter.");
  await assertOrderDayOpen(idOrOrderNo, garage);
  const actor = orderAdminActor(garage);
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const order = await findOutletOrder(tx, idOrOrderNo, garage, { forUpdate: true });
    if (!order) throw new Error("Order tidak ditemukan.");
    if (order.status !== "paid") throw new Error("Hanya invoice LUNAS yang bisa dibatalkan pelunasannya.");
    if ((await sumMovementsBySku(tx, "refund_reverse", outletRefundNote(order.orderNo))).size > 0) {
      throw new Error("Order sudah pernah direfund — gunakan Batal/Refund, bukan batalkan pelunasan.");
    }
    const rows = await tx.select().from(payments).where(eq(payments.orderId, order.id));
    const captured = rows.filter((row) => row.status === "captured");
    if (!captured.length) throw new Error("Tidak ada pembayaran lunas yang bisa dibatalkan.");
    for (const payment of captured) {
      if (!payment.cashSessionId) continue;
      const [session] = await tx
        .select({ id: cashSessions.id, status: cashSessions.status })
        .from(cashSessions)
        .where(eq(cashSessions.id, payment.cashSessionId))
        .limit(1)
        .for("update");
      if (session && session.status !== "open") {
        throw new Error("Shift pembayaran sudah ditutup — pelunasan tidak bisa dibatalkan. Gunakan Batal/Refund.");
      }
      if (isCashMethod(payment.method)) {
        // Buku kas: uang pelunasan tunai dianggap keluar lagi dari laci (Lunas → Pending).
        await postDrawerCash(tx, {
          sessionId: payment.cashSessionId,
          delta: -payment.amount,
          sourceType: "payment_revert",
          sourceId: order.id,
          sourceRef: order.orderNo,
          actorUserId: garage.user.id,
          note: trimmed,
          requireOpen: false,
        });
      }
    }
    for (const payment of captured) {
      await tx
        .update(payments)
        .set({
          status: "pending",
          metadata: {
            ...(payment.metadata ?? {}),
            invoiceStatus: "pending",
            paymentReverts: [
              ...(Array.isArray((payment.metadata as Record<string, unknown>)?.paymentReverts)
                ? ((payment.metadata as Record<string, unknown>).paymentReverts as unknown[])
                : []),
              { at: now.toISOString(), by: garage.user.id, byName: garage.user.name, reason: trimmed, method: payment.method },
            ],
          },
        })
        .where(eq(payments.id, payment.id));
    }
    await reverseLoyaltyForOrder(tx, order.id, { ratio: 1, source: "VOID" });
    await tx.update(orders).set({ status: "awaiting_payment", updatedAt: now }).where(eq(orders.id, order.id));
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor,
      action: `Batalkan pelunasan ${order.orderNo}`,
      object: order.orderNo,
      device: garage.profile.deviceLabel,
      status: "warning",
      metadata: {
        orderNo: order.orderNo,
        invoiceNo: invoiceNoForOrder(order.orderNo),
        actionType: "payment_revert",
        before: { paymentStatus: "Lunas", methods: captured.map((p) => p.method) },
        after: { paymentStatus: "Pending" },
        amount: order.total,
        reason: trimmed,
        actorId: garage.user.id,
      },
    });
    return { orderId: order.id, orderNo: order.orderNo, status: "awaiting_payment" as const };
  });
}

/**
 * Konfirmasi lunas (Pending → Lunas) oleh Owner/Manajer — memakai alur Final Bayar
 * yang sama (wajib shift open milik yang mengonfirmasi, metode & uang diterima),
 * termasuk order POS yang pelunasannya dibatalkan.
 */
export async function confirmOrderPayment(
  idOrOrderNo: string,
  input: {
    paymentMethod: string;
    cashReceived?: number | null;
    paymentReference?: string | null;
    reason: string;
    /** Menu digital V3 F3: wajib untuk order menu digital. */
    bniChecked?: boolean;
    verificationNote?: string | null;
  },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage);
  const [order] = await getDb()
    .select({ id: orders.id, orderNo: orders.orderNo, status: orders.status, outletId: orders.outletId, total: orders.total })
    .from(orders)
    .where(isUuidLike(idOrOrderNo) ? eq(orders.id, idOrOrderNo) : eq(orders.orderNo, idOrOrderNo))
    .limit(1);
  if (!order || (order.outletId && order.outletId !== garage.profile.outlet.id)) throw new Error("Order tidak ditemukan.");
  if (order.status === "paid") throw new Error("Order sudah lunas.");
  const result = await updateCustomerOrderStatus(
    order.id,
    {
      action: "paid",
      paymentMethod: input.paymentMethod,
      cashReceived: input.cashReceived ?? undefined,
      // Referensi mutasi QRIS/transfer yang dicek Owner/Manajer (mis. QRIS offline).
      paymentReference: input.paymentReference?.trim() || undefined,
      bniChecked: input.bniChecked,
      verificationNote: input.verificationNote?.trim() || undefined,
    },
    garage,
    { adminConfirm: true },
  );
  if (!result) throw new Error("Order ini tidak bisa dilunasi dari sini.");
  await getDb().insert(auditLogs).values({
    time: nowTimeLabel(),
    actor: orderAdminActor(garage),
    action: `Konfirmasi lunas ${order.orderNo}`,
    object: order.orderNo,
    device: garage.profile.deviceLabel,
    status: "success",
    metadata: {
      orderNo: order.orderNo,
      invoiceNo: invoiceNoForOrder(order.orderNo),
      actionType: "payment_confirm",
      before: { paymentStatus: "Pending" },
      after: { paymentStatus: "Lunas", method: input.paymentMethod },
      amount: order.total,
      reason: input.reason.trim(),
      actorId: garage.user.id,
    },
  });
  return { orderId: order.id, orderNo: order.orderNo, status: "paid" as const };
}

/** Edit info order (nama, HP, catatan) — nominal & item tidak bisa diubah. */
export async function updateOrderInfo(
  idOrOrderNo: string,
  input: {
    customerName?: string | null;
    customerPhone?: string | null;
    customerNote?: string | null;
    tableNumber?: string | null;
    reason: string;
  },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage);
  const trimmed = input.reason.trim();
  if (trimmed.length < 3) throw new Error("Alasan minimal 3 karakter.");
  return getDb().transaction(async (tx) => {
    const order = await findOutletOrder(tx, idOrOrderNo, garage, { forUpdate: true });
    if (!order) throw new Error("Order tidak ditemukan.");
    const patch: Partial<typeof orders.$inferInsert> = {};
    const before: Record<string, string | null> = {};
    const after: Record<string, string | null> = {};
    // Nomor meja: koreksi catatan untuk invoice yang sudah selesai. Tagihan yang
    // masih berjalan dipindah lewat "Pindah meja" (POS/Waiter) agar tiket & sesi ikut.
    if (input.tableNumber !== undefined && input.tableNumber !== null && input.tableNumber.trim()) {
      const parsed = parseTableNumber(input.tableNumber);
      if (!parsed) throw new Error("Nomor meja tidak valid (01–50).");
      const nextLabel = tableLabelFor(parsed);
      if (nextLabel !== order.tableLabel) {
        if (!["paid", "voided", "rejected", "cancelled", "refunded"].includes(order.status)) {
          throw new Error("Tagihan masih berjalan — pindahkan meja lewat Pindah meja di POS/Waiter.");
        }
        before.tableLabel = order.tableLabel;
        after.tableLabel = nextLabel;
        patch.tableLabel = nextLabel;
      }
    }
    const fields = [
      ["customerName", input.customerName],
      ["customerPhone", input.customerPhone],
      ["customerNote", input.customerNote],
    ] as const;
    for (const [key, raw] of fields) {
      if (raw === undefined) continue;
      const next = raw?.trim() ? raw.trim() : null;
      const prev = (order[key] as string | null) ?? null;
      if (next === prev) continue;
      before[key] = prev;
      after[key] = next;
      (patch as Record<string, unknown>)[key] = next;
    }
    if (!Object.keys(patch).length) throw new Error("Tidak ada perubahan.");
    await tx.update(orders).set({ ...patch, updatedAt: new Date() }).where(eq(orders.id, order.id));
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: orderAdminActor(garage),
      action: `Edit order ${order.orderNo}`,
      object: order.orderNo,
      device: garage.profile.deviceLabel,
      status: "success",
      metadata: {
        orderNo: order.orderNo,
        invoiceNo: invoiceNoForOrder(order.orderNo),
        actionType: "order_edit",
        before,
        after,
        reason: trimmed,
        actorId: garage.user.id,
      },
    });
    return { orderId: order.id, orderNo: order.orderNo, changed: Object.keys(after) };
  });
}

const ARCHIVABLE_STATUSES = new Set(["paid", "voided", "rejected", "cancelled", "refunded"]);

/**
 * Arsip / pulihkan invoice — hanya menyembunyikan dari daftar bawaan. Tidak
 * mengubah laporan, stok, kas, maupun pembayaran.
 */
export async function setOrderArchived(
  idOrOrderNo: string,
  input: { archived: boolean; reason: string },
  garage: GarageSession,
) {
  assertOwnerOrManager(garage);
  const trimmed = input.reason.trim();
  if (trimmed.length < 3) throw new Error("Alasan minimal 3 karakter.");
  return getDb().transaction(async (tx) => {
    const order = await findOutletOrder(tx, idOrOrderNo, garage, { forUpdate: true });
    if (!order) throw new Error("Order tidak ditemukan.");
    if (input.archived && !ARCHIVABLE_STATUSES.has(order.status)) {
      throw new Error("Invoice yang masih Pending tidak bisa diarsip. Lunasi atau hapus (batalkan) dulu.");
    }
    if (input.archived === Boolean(order.archivedAt)) {
      throw new Error(input.archived ? "Invoice sudah diarsip." : "Invoice tidak sedang diarsip.");
    }
    const now = new Date();
    await tx
      .update(orders)
      .set(
        input.archived
          ? { archivedAt: now, archivedBy: garage.user.id, archiveReason: trimmed, updatedAt: now }
          : { archivedAt: null, archivedBy: null, archiveReason: null, updatedAt: now },
      )
      .where(eq(orders.id, order.id));
    await tx.insert(auditLogs).values({
      time: nowTimeLabel(),
      actor: orderAdminActor(garage),
      action: `${input.archived ? "Arsip invoice" : "Pulihkan invoice"} ${order.orderNo}`,
      object: order.orderNo,
      device: garage.profile.deviceLabel,
      status: "success",
      metadata: {
        orderNo: order.orderNo,
        invoiceNo: invoiceNoForOrder(order.orderNo),
        actionType: input.archived ? "invoice_archive" : "invoice_restore",
        before: { archived: Boolean(order.archivedAt) },
        after: { archived: input.archived },
        reason: trimmed,
        actorId: garage.user.id,
      },
    });
    return { orderId: order.id, orderNo: order.orderNo, archived: input.archived };
  });
}

/** Riwayat perubahan satu order dari Audit Log (hanya-baca). */
export async function getOrderChangeHistory(idOrOrderNo: string, garage: GarageSession) {
  assertOwnerOrManager(garage);
  const db = getDb();
  const order = await findOutletOrder(db, idOrOrderNo, garage);
  if (!order) throw new Error("Order tidak ditemukan.");
  const rows = await db
    .select()
    .from(auditLogs)
    .where(
      or(
        sql`${auditLogs.metadata}->>'orderNo' = ${order.orderNo}`,
        sql`${auditLogs.metadata}->>'orderId' = ${order.id}`,
        ilike(auditLogs.action, `%${order.orderNo}%`),
        eq(auditLogs.object, order.orderNo),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(200);
  return rows.map((row) => ({
    id: row.id,
    at: row.createdAt.toISOString(),
    actor: row.actor,
    action: row.action,
    status: row.status,
    metadata: row.metadata ?? null,
  }));
}

const UNPAID_DELETABLE_STATUSES = new Set(["pending_cashier", "awaiting_payment", "accepted", "pending", "open"]);

/**
 * Hapus invoice BELUM LUNAS (owner, Okt 2026) — hanya Owner/Manajer, wajib
 * alasan + ketik ulang nomor invoice. Soft delete lewat jalur void (tiket
 * Bar/Dapur batal, stok kembali, poin/voucher dikembalikan) sehingga nomor
 * invoice & riwayat tetap ada untuk laporan; Audit Log mencatat "Hapus invoice".
 * Invoice LUNAS tidak bisa dihapus — pakai Batal/Refund (dengan alasan).
 */
export async function deleteUnpaidInvoice(
  idOrOrderNo: string,
  input: { reason: string; confirmOrderNo: string },
  garage: GarageSession,
) {
  if (garage.profile.role !== "Owner" && garage.profile.role !== "Manajer") {
    throw new Error("Hanya Owner atau Manajer yang boleh menghapus invoice.");
  }
  const [order] = await getDb()
    .select({ id: orders.id, orderNo: orders.orderNo, status: orders.status, outletId: orders.outletId })
    .from(orders)
    .where(isUuidLike(idOrOrderNo) ? eq(orders.id, idOrOrderNo) : eq(orders.orderNo, idOrOrderNo))
    .limit(1);
  if (!order || (order.outletId && order.outletId !== garage.profile.outlet.id)) {
    throw new Error("Invoice tidak ditemukan.");
  }
  const typed = input.confirmOrderNo.trim().toUpperCase();
  if (typed !== order.orderNo.toUpperCase() && typed !== invoiceNoForOrder(order.orderNo).toUpperCase()) {
    throw new Error("Nomor invoice konfirmasi tidak cocok.");
  }
  if (order.status === "paid") {
    throw new Error("Invoice sudah LUNAS tidak bisa dihapus. Gunakan Batal / Refund dengan alasan (tercatat di audit).");
  }
  if (!UNPAID_DELETABLE_STATUSES.has(order.status)) {
    throw new Error("Invoice ini sudah dibatalkan/ditolak sebelumnya.");
  }
  const result = await voidOrder(order.id, `Hapus invoice: ${input.reason}`, garage, {
    auditAction: "Hapus invoice",
    requireUnpaidStatuses: UNPAID_DELETABLE_STATUSES,
  });
  // Dihapus = dibatalkan + diarsip (tetap bisa dilihat lewat filter Arsip & dipulihkan ke daftar).
  await getDb()
    .update(orders)
    .set({ archivedAt: new Date(), archivedBy: garage.user.id, archiveReason: `Hapus invoice: ${input.reason}` })
    .where(eq(orders.id, order.id));
  return result;
}
