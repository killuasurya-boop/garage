"use client";

// Dipecah dari pos-view.tsx (Des 2026, tahap 1 — tanpa perubahan perilaku). Panel & dialog POS yang jarang dibuka
// dimuat terpisah (Fase 3 tahap C) dan dipramuat saat browser senggang (`preloadPosLazyPanels`).

import dynamic from "next/dynamic";

export const PosModuleFallback = () => (
  <div className="px-4 py-10 text-center text-sm text-zinc-400">Memuat POS...</div>
);
export const VoiceSettingsDialog = dynamic(
  () => import("@/components/garage/voice-settings-dialog").then((m) => m.VoiceSettingsDialog),
  { loading: PosModuleFallback },
);
export const VoiceStatusBadge = dynamic(
  () => import("@/components/garage/voice-settings-dialog").then((m) => m.VoiceStatusBadge),
  { loading: PosModuleFallback },
);

// Panel & dialog yang jarang dibuka dimuat terpisah (Fase 3 tahap C): file awal POS lebih kecil, layar kasir
// siap lebih cepat. Semuanya dipramuat saat browser senggang (`preloadPosLazyPanels`) supaya dialog tetap
// langsung terbuka — juga saat halaman POS dibiarkan terbuka melewati deploy baru (file lama sudah diganti).
export const POS_LAZY_LOADERS = {
  themeStudio: () => import("@/components/garage/pos/pos-v6-theme-studio"),
  tableDetail: () => import("@/components/garage/pos/pos-table-detail-dialog"),
  moduleSheet: () => import("@/components/garage/pos/pos-v6-module-sheet"),
  closeShift: () => import("@/components/garage/pos-close-shift-form"),
  printer: () => import("@/components/garage/device-printer-panel"),
  salesReport: () => import("@/components/garage/sales-report"),
  shiftSummary: () => import("@/components/garage/pos-shift-sales-summary"),
  partnerShift: () => import("@/components/garage/partner-hub/partner-shift-sales"),
  invoiceDelete: () => import("@/components/garage/pos-invoice-delete-dialog"),
  cashDrawer: () => import("@/components/garage/cash-drawer-dialog"),
  delivery: () => import("@/components/garage/delivery-order-panel"),
  memberQr: () => import("@/components/garage/member-qr-scan-dialog"),
  cartSplit: () => import("@/components/garage/pos-cart-split-dialog"),
} as const;

let posLazyPreloaded = false;
export function preloadPosLazyPanels() {
  if (posLazyPreloaded) return;
  posLazyPreloaded = true;
  for (const load of Object.values(POS_LAZY_LOADERS)) void load().catch(() => undefined);
}

export const PosLazyLoading = () => (
  <p role="status" className="px-3 py-4 text-sm text-[#c4c4cc]">
    Memuat…
  </p>
);
export const PosV6ThemeStudio = dynamic(() => POS_LAZY_LOADERS.themeStudio().then((m) => m.PosV6ThemeStudio), { ssr: false });
export const PosTableDetailDialog = dynamic(() => POS_LAZY_LOADERS.tableDetail().then((m) => m.PosTableDetailDialog), { ssr: false });
export const PosV6ModuleSheet = dynamic(() => POS_LAZY_LOADERS.moduleSheet().then((m) => m.PosV6ModuleSheet), { ssr: false });
export const CloseShiftForm = dynamic(() => POS_LAZY_LOADERS.closeShift().then((m) => m.CloseShiftForm), { ssr: false, loading: PosLazyLoading });
export const DevicePrinterPanel = dynamic(() => POS_LAZY_LOADERS.printer().then((m) => m.DevicePrinterPanel), { ssr: false, loading: PosLazyLoading });
export const SalesReport = dynamic(() => POS_LAZY_LOADERS.salesReport().then((m) => m.SalesReport), { ssr: false, loading: PosLazyLoading });
export const PosShiftSalesSummary = dynamic(() => POS_LAZY_LOADERS.shiftSummary().then((m) => m.PosShiftSalesSummary), { ssr: false, loading: PosLazyLoading });
export const PartnerShiftSalesCard = dynamic(() => POS_LAZY_LOADERS.partnerShift().then((m) => m.PartnerShiftSalesCard), { ssr: false, loading: PosLazyLoading });
export const PosInvoiceDeleteDialog = dynamic(() => POS_LAZY_LOADERS.invoiceDelete().then((m) => m.PosInvoiceDeleteDialog), { ssr: false });
export const CashDrawerDialog = dynamic(() => POS_LAZY_LOADERS.cashDrawer().then((m) => m.CashDrawerDialog), { ssr: false });
export const DeliveryOrderPanel = dynamic(() => POS_LAZY_LOADERS.delivery().then((m) => m.DeliveryOrderPanel), { ssr: false, loading: PosLazyLoading });
export const MemberQrScanDialog = dynamic(() => POS_LAZY_LOADERS.memberQr().then((m) => m.MemberQrScanDialog), { ssr: false });
export const PosCartSplitDialog = dynamic(() => POS_LAZY_LOADERS.cartSplit().then((m) => m.PosCartSplitDialog), { ssr: false });
