---
name: garage-partner-hub
description: Aturan WAJIB Smart Partner Hub (mitra resmi, produk partner, portal /partner & /mitra, settlement, payout, harga, website promo). Muat sebelum mengubah apa pun terkait mitra/partner.
---

# garage-partner-hub

> Dipindah apa adanya dari `CLAUDE.md` (Nov 2026, hemat token). Aturan Owner di sini tetap mengikat penuh.
> Baca hanya bagian yang relevan (Grep judul/kata kunci) bila file ini panjang.

- Smart Partner Hub (Owner 10 Nov 2026, `docs/partner-hub/`, migration 0188): official registered partners only (rokok/cookies/retail
  stay Quick Retail). Setting `partnerHubEnabled` per outlet (default OFF = old behaviour; partner products hidden). Pure rules
  `partner-hub-rules.ts`; order hooks `partner-hub-orders.ts` (no garage-service import); server `partner-hub-service.ts`; PDF
  `partner-report-pdf.ts`. Partner products = `menu_items.product_type 'partner'` + station `none` (no Bar/Dapur ticket) +
  `partner_product_links` (one partner per item, inactive until Owner approves). Availability = `menu_items.stock` ready/sold_out
  (unlimited, no qty/WMS). Order rule (owner 12 Nov 2026): anyone (customer, waiter, cashier) may order a partner product while it
  is Tersedia; `partnerOrderBlockReason` blocks only hub off / partner not aktif / product not approved / Habis, re-validated on every
  order and at cashier accept (`assertPartnerItemsOrderable`). BUKA/JEDA/TUTUP/offline/last order never refuse an order: the ticket
  goes to the portal and the partner accepts or rejects; screens show it as `partner.note` (`partnerServiceNote`), never as a lock; customer self-order of partner items follows setting `partnerCustomerSelfOrder` (default ON,
  owner Nov 2026; OFF = old DEC-14). Customer orders wait for the cashier; partner tickets are created only at cashier accept, which
  re-validates the hard rules + Habis only. Orders create one `kitchen_tickets`
  row per partner (station `Mitra`, `partner_id`) + `partner_order_lines` with price/HPP snapshot (UNIQUE order_item). Production
  Hub excludes `partner_id` tickets. Partner portal `/partner` uses its own session (`partner-auth.ts`, cookie
  `garage_partner_session`, never staff_profiles); `partner_id` always from the session. Ready (mitra) sets `handoverAt` so the
  existing waiter claim/deliver works. Liability (DEC-03) = HPP of lines whose ticket is ready/delivered; void before ready = 0;
  refund = `partner_adjustments` row. Settlement lines hold `active_line_key` UNIQUE (anti-double); Owner approve → one
  `expenses` row "HPP Mitra" (`sourceDoc PSET:<no>`); payouts (`partner_payouts`, reference & idempotency UNIQUE) never touch
  the drawer; Manajer records → Owner verifies (Owner = self_verified). FINAL PDF only after approval, official logo required
  (fail-closed), versions + checksum in `partner_reports` (regenerated from snapshot). `partner_events` is append-only.
  Staff UI `/partners` (tabs per role; POS nav "Partner Hub" when enabled).
  Hardening (11 Nov 2026, migration 0189): effective service status = `effectiveOperationalStatus` (Buka/Jeda never carries past
  05:00 WIB; portal heartbeat `partners.last_seen_at` older than `partnerHeartbeatMinutes` → "offline", 0 = off) — always go through
  `loadPartnerLinks`. Rejected paid tickets stay on the cashier monitor (`needsRefund`) until refunded via
  `POST /api/pos/partner-orders/[ticketNo]/refund` (existing refund/void approval, no new money path). `partnerSlaEscalateMinutes`
  = one urgent notify per ticket (cashier + management). Partner Web Push = `partner_push_subscriptions` (`sendPartnerPush`, sent
  after commit). Owner with 2FA must pass `totpCode` to approve a settlement. Payout proof photos reuse `storage/cash-receipts`.
  Split bill moves/splits `partner_order_lines` (`movePartnerLineOnSplit`). Kasir MAY see partner HPP/profit (Owner 15 Nov 2026, A3;
  Excel export, dashboard, internal PDF stay Owner/Manajer); session 7 days.
  Public partner portal (11 Nov 2026, migration 0190): `/mitra` (Crystal V5, `partner-public/partner-landing.tsx`) → public
  `POST /api/partner-applications` (rate limit + honeypot, one active application per WhatsApp) → `partner_applications`; staff tab
  "Pendaftar Mitra" (`desk-applications.tsx`); Owner "Jadikan mitra" (`convertPartnerApplication`) = partner DRAFT + products INACTIVE.
  PRD 05 catalog (Es Krim Pokat Au 4 SKU, Dimsum 20 SKU) lives only in `partner-hub-catalog.ts` (test pins the PRD numbers) and is
  imported by Owner via `POST /api/partners/import-catalog` (idempotent, draft/inactive). Product settings = `updatePartnerProductSettings`
  (display only); price rule HPP + margin = `applyPartnerMarginRule` (Owner, goes through `setPartnerProductPrice` history).
  Operasional (11 Nov 2026, no migration): sidebar module `partners` (Owner/Manajer) → `/partners`; Kelola Mitra activation checklist +
  "Aktifkan mitra sekarang" (path follows `PARTNER_STATUS_FLOW`); partner/account phones must be digits (`partnerPhoneOrThrow`).
  Rejected-unrefunded partner tickets never age out of the cashier queue. SLA escalation + "siap belum diambil" run in the server
  sweeper (`sweepPartnerSla`, instrumentation-node, dedup per ticket). Partner gets push on settlement approved / payout verified.
  Portal: earnings + history by period (`/api/partner/finance`, `/api/partner/tickets?scope=history&from&to`), payouts list,
  read-only Info kerja sama, self PIN change `POST /api/partner/auth/pin` (old PIN, weak PIN refused, sessionVersion+1), reject
  reasons panel. Staff: product photo upload (`/api/partners/products/[linkId]/image` → `/garage-uploads/menu`), variants add/remove
  (Owner), price history + event log, payout void button, Excel `GET /api/partners/finance-export` (Owner/Manajer; ringkasan,
  terlaris = `partnerBestSellers`, transaksi), Owner dashboard widget `/api/partners/dashboard`, waiter card "Ambil dari Mitra".
  Growth (Nov 2026, migration 0191, `docs/partner-hub/01-IMPLEMENTASI.md`): pure rules `partner-hub-insights.ts` (price proposals,
  performance report, health alerts — neutral wording). Partner price proposals = `partner_price_proposals` (one pending per variant,
  partial unique index); master price changes only on Owner approval through `applyPartnerPrice` (the single price writer, also used by
  `setPartnerProductPrice`); reject needs a reason. Portal shows the partner's own harga setor (same as its finance lines). Performance
  (`/api/partner/performance`, `/api/partners/[id]/performance`, setting `partnerPrepTargetMinutes`) and health (`/api/partners/health`,
  Owner/Manajer, read-only) never change data. Partner product Tersedia/Habis belongs to the partner: `updateMenuProductStock` /
  `updateMenuProduct` throw `PartnerProductStockError` (409) for `product_type 'partner'`, bulk stock/type actions skip them, and
  the POS "Atur Stok Habis" dialog hides them and never resets them. Waiter "Ambil dari Mitra" groups ready tickets per table
  (`groupPickupByTable`) with Klaim/Antar semua — still one call per ticket to the existing claim/deliver endpoints.
  Open screens refresh partner status: `usePartnerMenuRefresh` (digital menu `/api/customer/menu`, POS/waiter `/api/menu`) every
  30 s while visible + on focus, only when the list has partner items; `mergePartnerStatus` (`partner-menu-refresh.ts`) copies only
  `stock`/`partner` of partner items (event prices, bundle variants, cart untouched; missing item = locked).
  Partner products are never edited through the general product form: `PATCH /api/menu/[id]` checks `partnerProductEditBlock`
  BEFORE schema validation (409 `PARTNER_PRODUCT_EDIT`, names the partner) and `updateMenuProduct` only lets tags/sortOrder/featured
  through (`PartnerProductEditError`); Inventory "Kelola Produk" shows the Partner Hub hint instead of opening the form.
  Wrong partner = Owner "Pindahkan ke mitra lain" (`movePartnerProduct`, `POST /api/partners/products/[linkId]/move`, reason
  required): only future orders follow the new partner, old lines/liabilities stay, pending price proposals are cancelled, events on
  both partners. Bulk = "Pindahkan semua produk…" (`movePartnerProducts`, `POST /api/partners/[id]/products/move`, optional `linkIds`;
  one tx, links locked FOR UPDATE, a foreign link rejects the whole request; UI always sends the ids the Owner saw). Health alerts `NO_PORTAL_ACCOUNT` (products, no portal account) and `NO_ACTIVE_PRODUCT` (account, no products).
  Decision stays with the partner (12 Nov 2026, migration 0192): rejected ticket on an UNPAID bill = cashier "Keluarkan dari bill"
  (same endpoint `/api/pos/partner-orders/[ticketNo]/refund` → `requestUnpaidItemCancelApproval`, APP-PCX); `needsRefund` follows the
  bill the partner line now lives on; Belum Bayar shows a warning chip only (Final Bayar is never blocked). Garage cancelling an order
  (`cancelProductionForOrder` / `cancelProductionQuantities`) calls `schedulePartnerCancelNotice` (push + event
  `ticket_cancelled_by_garage`), portal shows "Dibatalkan Garage" for 10 min (`listRecentlyCancelledTickets`). Staff-set PINs: weak PIN
  refused (`isWeakPartnerPin`), `partner_accounts.must_change_pin` → `requirePartnerSession` returns 403 `PIN_CHANGE_REQUIRED` except
  with `allowPinChangePending` (me, pin, logout). `moveTable` updates `partner_order_lines.table_label`. Partner payouts ARE posted to the cash book
  (owner 12 Nov 2026): a VERIFIED payout from bank_jago/bank_bni = one `partner_payout` row bank → external (`postPayoutToLedger`,
  one per payout); void = `partner_payout_void` reversal row; `external` and unverified (`recorded`) payouts are never posted; payouts
  verified before this change are not backfilled (Owner corrects the bank balance via opening-balance certification).
  Self-order digital menu shows partner items with the partner status ("Tersedia di mitra" or the partner reason, never the Garage OS stock "Sold Out") plus "Disiapkan mitra · <nama>"; with `partnerCustomerSelfOrder` OFF the stepper is replaced by "Pesan ke kasir atau waiter" (DEC-14). POS search: Enter on an exact SKU/barcode (product or variant, partner items included) adds that variant (scanner).
  Media marketing (11 Nov 2026, no migration): homepage section `#mitra` (`partner-showcase.tsx`, public `GET /api/site/partner-products`,
  no HPP/contact) + hero tab "Mitra" + mobile drawer links. A product shows only when Owner picks it (tag `PARTNER_WEBSITE_TAG`
  "Promo Website", max 8, `setPartnerWebsitePromotion`) AND it still passes `partnerMarketingBlockers` (partner aktif + verified bank,
  product approved, real photo, description ≥15, in digital menu, price > HPP) and the outlet hub is on. Owner panel "Media marketing
  website" in product settings. `/partner` login = Crystal V5 split layout (`partner-login.css`).
  Status control (15 Nov 2026, no migration): Kelola Mitra list row = clickable status chip → `PartnerStatusControl`
  (`partner-status-control.tsx`) with actions from pure `partnerStatusActions(status, role)` → dialog (effect, active orders,
  missing activation requirements, reason) → `POST /api/partners/[id]/status-action` → `applyPartnerStatusAction` (checks
  activation requirements BEFORE the path so status never stops halfway, pushes the partner). Aktif/disetujui/nonaktif = Owner
  (`partnerStatusNeedsOwner`); freeze/draft/verifikasi = Owner or Manajer. `listPartners` returns `readiness`, `activeOrders`.
  Kasir (Owner 16 Nov 2026, no migration, guide `docs/partner-hub/03-PANDUAN-KASIR.md`):
  - POS "Pesanan Mitra" / "Penjualan Mitra Hari Ini" open as native panels in `PosV6ModuleSheet` (kind `partners`), not an iframe.
  - Card buttons come from pure `partnerDeskPlan` / `partnerDeskSteps` (`src/lib/partner-cashier-rules.ts`): one primary action per
    status. Take away/delivery (`isPartnerPickupOrder`) + money holder = "Serahkan ke pelanggan" → `POST /api/pos/partner-orders/[no]/handover`
    (`handoverPartnerTicket`: READY only, never skips the partner like `serve_direct`; claimed by someone else = Owner/Manajer only).
  - Partner "Siap" runs `announceTicketsProgress` (garage-service, shared with Bar/Dapur): completion print + "semua siap" once per order.
    `partner_ready` also goes to the cashier for pickup orders.
  - A delivered partner ticket sets its `partner_order_lines` to `delivered` and resolves the partner_ready notifications.
  - Shift report "Penjualan Mitra" = `partnerShiftSales` over the shift's order ids (`partnerSalesForOrders`): sales, modal mitra
    (= wajib bayar), profit Garage, plus pending / rejected / unpaid-bill / refund. Shown in the PDF (`renderPartnerSales`), the POS
    card and the shift detail via `GET /api/finance/cash-sessions/[id]/partner-sales`. Open shift is allowed: no drawer cash.
    Read-only; payment to partners stays the daily settlement.
  - Same partner detail is printed in the shift-close PDF (`generateShiftReportPdf(summary, txs, partners)`, route
    `cash-sessions/[id]/report`) and the thermal shift slip (`buildShiftSlipContent({...shift, partners})`, fetched by
    `printShiftSlip` from `/partner-sales`). Shared helpers `partnerProductLabel` / `partnerReportNotes` /
    `hasPartnerReport` in `partner-cashier-rules.ts`. Partner load failure = report still renders without the section.
  - Service hours `partnerServiceOpen`/`partnerServiceClose` (default 17:00–00:00 WIB since Owner 1 Des 2026 — partners close
    automatically at midnight, migration 0216 set the stored value; empty = no limit) are an exception to
    "status never refuses":
    - outside the window `partnerOrderBlockReason` refuses (card label "Tutup · buka 17.00");
    - cashier accept checks against `orders.createdAt`;
    - `sweepPartnerServiceHours` (server sweeper) sets Buka/Jeda → Tutup once after close and sends an open reminder.
    Tests set the hours to "" when they are not testing them.
  - Robustness (Owner 16 Nov 2026, no migration):
    - Partner sweepers run through `runMonitoredJob` (`background-job-runner.ts`, pure rules in `background-job-health.ts`).
      3 consecutive failures → one Owner notification (`system_alert`, 1×/hour), then one `system_recovered`. Messages never
      carry raw error text. Status shows in Kesehatan mitra (`/api/partners/health` `jobs`).
    - Daily cross-check "Cek silang laporan shift": `partnerShiftCoverage` / `partnerShiftCoverageForDay`,
      `GET /api/pos/partner-finance/coverage`, card in Keuangan Mitra. It lists payable partner lines that are in no shift
      report (e.g. Owner without shift). Read-only.
    - Pesanan Mitra keeps the last cards and shows an offline banner when polling fails.
    - Saldo utang mitra & umur (Owner 10 Des 2026, Fase 5 "kas kasir rapi", no migration): `partnerDebtAgingForOutlet`
      (pure rules `partner-debt-aging.ts`), `GET /api/pos/partner-finance/aging` (Owner/Manajer), card in Keuangan Mitra.
      Debt = payable lines (DEC-03) in no settlement + approved adjustments, plus settlements draft/submitted/approved/
      partially_paid not yet paid (liabilityTotal − paidAmount). Age = days since the oldest line/period; > 7 days = red.
      Lookback 120 days. Read-only: payment still goes through settlement → Owner approval (2FA) → payout with reference.
    - E2E `e2e/partner-cashier.spec.ts` runs in release-check: own partner `KSR`, Owner QRIS without a shift, frozen at the end.
  - Index `partner_order_lines_order_idx` (migration 0195, `CREATE INDEX IF NOT EXISTS`) serves per-order reads (shift report, cross-check).
- Foto produk (Owner 18 Nov 2026, no migration): mitra AND Garage OS may upload a partner product photo. Portal `POST /api/partner/products/[linkId]/image`
  (partner session, other partner's link = 404) and staff `POST /api/partners/products/[linkId]/image` (Owner/Manajer) share
  `partner-product-image.ts` (multipart `image`, JPG/PNG/WebP ≤8 MB → WebP ≤200 KB, `/garage-uploads/menu`) and the single writer
  `setPartnerProductImage` (access checked BEFORE the file is written; event `product_photo`). Display only: price, approval and
  Promo Website pick are unchanged.
  Owner/Manajer change or remove ANY partner photo (also one the partner uploaded) straight from the product card in Kelola Mitra
  (`ProductPhoto` in `desk-manage.tsx`; `DELETE /api/partners/products/[linkId]/image` = `setPartnerProductImage(..., async () => null)`).
  The Pengaturan form never sends `imageUrl` (a stale form must not overwrite a newer partner photo). Portal section "Foto produk" (`partner-portal-photos.tsx`) lists all the partner's products incl. pending.
- Audit 23 Nov 2026: pisah bill SEBAGIAN untuk item mitra yang barisnya sudah di setoran aktif (`active_line_key`) ditolak
  (`movePartnerLineOnSplit` → `PartnerOrderError`, pesan menyebut nomor setoran); pindah seluruh qty tetap boleh. Sebelumnya
  baris pecahan baru (createdAt sama) bisa disetor lagi → mitra dibayar dua kali. HPP Mitra di laba: lihat skill `garage-kas`.
- Produk mandiri mitra (Owner 23 Nov 2026, migration 0211): mitra mengajukan produk sendiri dari Portal Mitra tab "Produk"
  (`partner-portal-products.tsx`, formulir 3 langkah Info → Harga → Foto & kirim). Pure rules `partner-product-submission.ts`
  (validasi bahasa awam, kode `<KODE>-Mnn`, ID varian, `partnerProductView`), body Zod `partner-product-submission-schema.ts`.
  `partner_product_links.submission_status`: NULL = didaftarkan staf (alur lama); `pending` | `revision` | `approved` | `withdrawn`
  + `submission_note` (catatan mitra), `review_note` (catatan Garage). Server: `submitPartnerProductByPartner`
  (`POST /api/partner/products`; partner_id dari sesi, mitra nonaktif ditolak, maks `MAX_OPEN_PARTNER_SUBMISSIONS` terbuka,
  baris mitra dikunci FOR UPDATE) → produk link NONAKTIF + `menu_items.status 'archived'` (tidak tampil/tidak bisa dipesan) +
  riwayat harga "Usulan awal dari mitra" + notif management. Mitra boleh ubah/tarik HANYA pending/revision
  (`PATCH`/`DELETE /api/partner/products/[linkId]`; mitra lain = 404; tarik = soft `withdrawn`, disembunyikan dari
  `listPartnerProducts`, pengajuan harga pending dibatalkan). Owner/Manajer "Minta perbaikan" (`POST /api/partners/products/[linkId]/revision`,
  catatan ≥5 huruf, push ke mitra). Persetujuan tetap HANYA Owner lewat `setPartnerProductActive` (menandai `approved`, push mitra;
  `withdrawn` tidak bisa disetujui). Harga jual dari mitra = usulan; Owner ubah lewat Pengaturan/harga sebelum menyetujui.
  Setelah disetujui, perubahan harga lewat Pengajuan harga (alur lama). Portal Mitra kini bertab: Pesanan · Produk · Keuangan · Akun
  (tab terakhir diingat di sessionStorage). Foto produk ada di kartu "Produk saya" (komponen lama `partner-portal-photos.tsx` dihapus).
  Antrean pengajuan (Owner 23 Nov 2026, no migration): `listPartnerProductSubmissions` (Owner/Manajer, baca saja; pending tertua dulu
  lalu revision) → `GET /api/partners/product-submissions` + ikut di `GET /api/partners/dashboard` (`submissions`, juga saat hub OFF).
  UI `partner-submission-queue.tsx`: Dashboard (di atas kartu Partner Hub, maks 4, hanya bila ada yang menunggu) & Kelola Mitra
  (kartu atas, "dikembalikan ke mitra" dilipat). Target periksa `SUBMISSION_REVIEW_TARGET_HOURS` = 24 jam (lewat = merah).
  "Periksa" → `/partners?tab=manage&partner=<id>&product=<linkId>`: DeskManage membuka mitra, menggulir & menyorot produk.
  `listPartners` memberi `pendingSubmissions` (chip per mitra). Semua waktu ditampilkan WIB (`submissionTimeWib`).
  Panduan foto (Owner 24 Nov 2026, no migration): langkah "Foto & kirim" menampilkan `PhotoGuide` (`partner-photo-guide.tsx`):
  1 contoh bagus + 3 "hindari" (gelap/buram/terlalu jauh) dari SATU foto menu asli + efek CSS (tanpa aset baru), 3 tips; dilipat
  setelah ada foto. `PhotoQualityNotice` membaca foto terpilih di browser (32×32 canvas) → `photoQualityHints` (pure): gelap =
  p90 kecerahan < 75 (foto menu Garage yang bergaya gelap tetap lolos; jangan ganti ke rata-rata), pucat = rata-rata > 215,
  resolusi < 500 px, rasio > 1.35. Hanya saran, tidak pernah memblokir kirim/unggah.
- Tutup tengah malam (Owner 1 Des 2026): `partnerServiceClose` = "00:00" → `sweepPartnerServiceHours` menutup Buka/Jeda sekali
  sejak 00.00 WIB; pesanan mitra 00.00–17.00 ditolak. Pengingat settlement kasir (`SETTLEMENT_REMINDER.closeHour` = 24) baru
  berbunyi setelah tengah malam, bukan 23.00.

