---
name: garage-kas
description: Aturan WAJIB uang/kas Garage OS: shift & laci, Kas Keluar/Masuk, buku kas tunggal (cash_ledger_entries), petty cash, closing & setoran, final Owner, risk B6, laporan Owner B7, Finance profit, Sponsor Event. Muat sebelum menyentuh apa pun yang memindahkan atau melaporkan uang.
---

# garage-kas

> Dipindah apa adanya dari `CLAUDE.md` (Nov 2026, hemat token). Aturan Owner di sini tetap mengikat penuh.
> Baca hanya bagian yang relevan (Grep judul/kata kunci) bila file ini panjang.

- Cashier accountability (owner, Okt 2026, migration 0142): opening denomination count
  (`cash_sessions.opening_denominations`, total must equal opening cash; coin Rp1.000 key `1000k`; opening cash is any
  amount in Rp100 steps up to `shiftOpeningCashMax`, e.g. Rp55.200 — `src/lib/opening-cash.ts`, owner Nov 2026),
  petty cash = separate fund in `petty_cash_entries` (Kasir submits expense, Owner/Manajer approve/topup;
  never touches drawer `expectedCash`), `shift_incidents`, manager review (`review_status`). Full A4 PDF
  `GET /api/reports/cashier-accountability` (`shift-accountability-report.ts` data, `-pdf.ts` render),
  file names by operational date. Logic in `src/lib/cashier-accountability.ts`.
- Kas Keluar / Masuk Laci (owner, Okt 2026, migration 0144): category catalog = `src/lib/cash-drawer.ts`
  only (direction, report group, Finance expense category, required fields). Only operational categories
  create an `expenses` row; Kasbon → `staff_cash_advances` (non-P&L, deducted at payroll); refund/setoran/
  brankas are never costs; cash-in is never sales. Logic in `recordCashMovement` / `decideCashMovement` /
  `voidCashMovement` / `correctCashMovement` (`garage-service.ts`): ref `KAS-YYMMDD-0001`, balance before/after
  from session `expectedCash`; only status `recorded` moves money (`pending_approval` = Kasir request, money not
  moved yet; rejected/voided kept, never deleted). Kasir cash in/out is recorded at once (owner Nov 2026); only kasbon +
  refund_pelanggan (`requiresApproval`) or a cash-out pushing the shift total over `cashMovementShiftLimit` need a Manager PIN or
  a request (`cashDrawerNeedsApproval`). Cash-out ≥ `cashMovementPinThreshold` without receipt photo → Kontrol Kas queue
  `cash_out_no_receipt`; risk rule `CASH_OUT_DIRECT_HIGH` (review priority only); void/correct = Owner/Manajer, session still open, reason + audit before/after.
  Drawer expenses can't be cancelled from Finance/Payroll (`cancelExpenseInTx` guard). Kasir never sees drawer
  balance while the shift is open (`redactOpenShiftSummary`). Receipt photos live in non-public
  `storage/cash-receipts`, served only via `/api/finance/cash-movements/[id]/receipt`.
- Buku kas tunggal (owner, Okt 2026, P1 closing, migration 0159, `docs/AUDIT-P0-CLOSING-2026-10.md`):
  - Every rupiah that moves = one immutable row in `cash_ledger_entries` (from/to `cash_accounts`: drawer, petty,
    bank_jago, bank_bni, qris_clearing, external). DB trigger blocks UPDATE/DELETE; corrections = reversal rows
    (`reverses_id`). Only the grand-opening reset may purge (`SET LOCAL garage.cash_ledger_purge = 'on'`).
  - Never write `cash_sessions.expected_cash` directly: use `postDrawerCash` (`src/lib/cash-ledger.ts`), which posts
    the row and updates the cache in the same tx. Writers: opening, sale (cash part only), final_pay (confirmed
    payment amount, not order total), refund/void (drawer actually paying out, origin shift untouched), method_fix,
    payment_revert, drawer_out/in + drawer_reversal, expense/expense_cancel.
  - `cash_sessions.ledger_mode`: shift reports/closing use the ledger (`getDrawerLedger`, `drawerBalance`); old-format
    shifts keep the legacy formula with a label. Open shifts at migration got a `legacy_opening` row.
  - Finance cash expenses need `cashSource` (`src/lib/cash-sources.ts`): drawer = only the recorder's own open shift;
    bank_jago/bank_bni posted as account rows; external (Owner personal money) not posted. No shift + no source =
    `ExpenseCashSourceError` — never cut another cashier's drawer. Payroll/agent expenses default to external.
  - Petty cash (P2, migration 0160): approval ≠ payment. Balance = ledger account `petty` (`pettyCashBalance*` via
    `accountBalance`), moves only on "pay" (`decidePettyCashEntry` decision `pay`, recipient required for expenses,
    advisory lock per outlet, never below 0). Kasir/Manajer entries are submitted; approver ≠ creator. Owner entries
    are approved+paid at once with `self_approved` ("tanpa pemeriksa kedua"). Top-up has `fund_source`
    (bank_jago/bank_bni/external). Cancel after pay = `petty_reversal` ledger row; history never changes. Old approved
    entries were backfilled as paid at their entry time.
  - Closing & access (P3/P4, migration 0161):
    - Denominations are mandatory in `closeCashSession`. Closing without them = emergency only:
      `countSkippedReason` + Manager PIN.
    - Discrepancy status (`cashDiscrepancyStatus`, labels in `src/lib/cash-discrepancy.ts`):
      - `ok` only at Rp0.
      - `minor` ≤ Rp10.000: not escalated, still shown.
      - `review`/`critical`: approval queue.
    - `actual_cash` = cashier's first count, never overwritten; the checker's recount goes in `recount_*`.
    - `reviewCashSession`:
      - verifier ≠ shift opener/closer (Owner = `review_self_verified`, "tanpa pemeriksa kedua");
      - Manajer outlet-scoped (`assertSessionAccess`);
      - "verified" with a discrepancy (first count or recount) needs `acknowledgeDiscrepancy` + note.
    - Incidents are resolved by Owner/another Manajer, never the reporter.
  - Setoran (no brankas, no handover to Owner):
    - Category `setoran` requires `depositAccount` (bank_jago/bank_bni) and posts drawer → `deposit_transit`.
    - `confirmCashDeposit` (Owner/Manajer ≠ depositor, bank ref) posts `deposit_transit` → bank.
    - A confirmed setoran can't be voided.
    - Category `brankas` is `retired`.
    - Setoran at shift close (owner 29 Okt 2026, "kasir catat setoran"): `closeCashSession` needs `depositAccount` when
      counted − `floatLeft` > 0 (no `floatLeft` = everything stays in the drawer). `postShiftClosing` (`cash-ledger.ts`) closes the
      shift drawer to 0 with `close_variance` / `close_deposit` (drawer → deposit_transit + a `setoran` cash_movements row,
      confirmed later via `confirmCashDeposit`) / `close_float` rows. These `SHIFT_CLOSE_SOURCE_TYPES` never touch
      `expected_cash` and are excluded from `drawerBalance` / shift ledger lines (`getDrawerLedger().closingLines`).
  - Owner cash oversight (P5): `/control/cash-closing` panel `CashOversightPanel`. Data and Excel come from one
    `getCashOversight` (`src/lib/cash-oversight.ts`; labels in `-meta.ts`; xlsx in `-xlsx.ts`) via
    `GET /api/control/cash-oversight` (Owner only).
    - Action queues: discrepant shifts not acknowledged, review >24h, unconfirmed deposits, pending cash-outs,
      petty submitted / approved-unpaid, open incidents, QRIS mismatch.
    - Control exceptions: emergency close, self-verified, Owner petty, self-confirmed deposit, cache≠ledger.
    - Read-only except the inline deposit confirm (existing endpoint).
  - Opening balances (P6, migration 0162): `src/lib/cash-opening.ts` (labels `-meta.ts`), `/api/control/cash-opening`
    (Owner only), card `CashOpeningCard` in the oversight panel.
    - Migration backfill rows (`request_hash = 'legacy'`, `isLegacyLedgerRow`) are `legacy_unverified`; never recompute them.
    - Owner certifies the real balance once per scope (petty per outlet, bank_jago/bank_bni global) with evidence and
      `expectedLedgerBalance` (stale = `LEDGER_CHANGED`); difference = one `opening_balance` row, external ↔ account.
      `cash_opening_certifications` is immutable (same trigger as the ledger) and CLEARed by the grand-opening reset.
    - The drawer is activated at the shift boundary (opening count), never certified here.
    - T25: `cashLedgerFingerprint` = `scripts/cash-ledger-fingerprint.sql` (test keeps them identical); restore drill in
      `docs/DEPLOY_VPS.md`.
  - Cocokkan QRIS dulu (owner 6 Des 2026, "kasir sering selisih"; data Nov: 15/19 shift aplikasi BNI > QRIS tercatat, laci
    kurang di shift yang sama = salah tekan Tunai padahal QRIS): form tutup shift langkah 1 = total QRIS aplikasi BNI vs QRIS
    tercatat (`src/lib/qris-reconcile.ts`, data dari `close-check` lewat `ShiftCloseCheckPanel onData`), BARU langkah 2 hitung laci.
    Beda → tombol "Cari & koreksi" membuka Koreksi metode bayar dengan transaksi bernominal sama disorot (`qrisSuspectIds`;
    BNI lebih → Tunai, sistem lebih → QRIS) dan diurutkan teratas. Selisih QRIS tetap ada → wajib centang "sudah dicek" + catatan
    (≥5 huruf); input BNI kosong tetap boleh. Hanya QRIS (non-tunai) yang dibandingkan — kas seharusnya tetap tidak dikirim ke Kasir.
  - [DIGANTI Fase 2, 10 Des 2026 — lihat "Kas Kasir Rapi — Fase 2" di bawah] Modal tetap (owner 6 Des 2026, "1 shift/hari; petty cash bebas asal sama waktu buka dan tutup"): modal awal saat buka
    shift BEBAS berapa saja (tidak dicek ke float shift kemarin; aturan serah-terima lama dihapus). Saat tutup, Kasir TIDAK memilih
    nominal ditinggal: `closeCashSession` menetapkan `floatLeft = requiredFloatLeft(openingCash, actualCash)` (min(modal, hitungan))
    di dalam transaksi, sisanya = setoran (rekening wajib bila > 0). `floatLeft` dari klien Kasir yang berbeda ditolak. Form Kasir
    tidak mengirim `floatLeft` (modal awal ter-redaksi blind count → klien tidak tahu angkanya) dan selalu minta rekening; nominal
    ditinggal/disetor tampil setelah shift ditutup. Manajer/Owner tetap bebas memilih float. Tes: `shift-close-deposit`.
  - Probe `closing-audit-probe.integration.test.ts`: no `it.fails` left. Tests close shifts with
    `cashCount(amount)` (`test-helpers/cash-count.ts`) for both `denominations` and `recountDenominations`.
  - B4 (owner, Okt 2026, migration 0167, PRD §10.8/§13):
    - Double blind count: `closeCashSession` needs `recountDenominations` (#2, empty form, never copied from #1)
      while setting `shiftRequireDoubleCount` is on (default OFF since migration 0181, owner Nov 2026: count once). #1 ≠ #2 per denomination (`denominationMismatches`)
      → `CashSessionCountMismatchError` (409 `COUNT_MISMATCH`) until `thirdCountDenominations` (#3) is sent; #3
      becomes `actual_cash`/`denominations`. Every count (+ manager recount) is an append-only row in
      `cash_session_counts` (trigger; purge only with the grand-opening GUC).
    - Cashier close and manager verify are NOT final. `cash_sessions.final_status`: pending → approved |
      approved_with_exception | returned (→ review `needs_followup`, manager re-verifies); `legacy` = closed before B4.
      Final = Owner only via `src/lib/cash-final-approval.ts` (`GET/POST /api/finance/cash-sessions/[id]/final`):
      preview recomputes a summary hash + step-up challenge; decide re-locks the row, recomputes the hash (changed
      data → `STALE`), verifies TOTP (`step-up-totp.ts`), `final_version` guards concurrent decisions. Any exception
      (discrepancy, count #3, emergency close, open incidents, self-verified…) forbids plain "approve".
    - Step-up TOTP (`step-up-totp.ts`, table `step_up_challenges`): challenge bound to user/purpose/subject/summary
      hash, single-use nonce (hash only), 5 min; used codes stored hashed (no replay). Never log codes or secrets.
    - B7a (migration 0168): each final decision inserts an append-only `cash_session_final_snapshots` row
      (`finalReportId` = `FIN-<code>-V01`, summary, hash, exceptions). Shift PDF: DRAFT watermark until final,
      count history, Owner block, audit metadata; file name `officialShiftFileName` (PRD §20.2).
  - B6 risk (migration 0169, PRD §14): rules are pure in `src/lib/risk-rules.ts` (explainable, LV = review priority,
    never an accusation — tests forbid accusing words; repeat rules use shift denominators; QRIS/bank alerts are not
    cashier custody). `risk-engine.ts` upserts by `dedupe_key` and only refreshes OPEN alerts (human dispositions
    are never overwritten); scans run in background after close/review/final (`scanRiskInBackground`). Manajer can
    not review alerts about themself; SUBSTANTIATED/CLOSED/OPEN are Owner only; escalation creates an `audit_cases` row.
  - B7b (no migration, PRD §13.5/§16.1/§20.2): `owner-reports-build.ts` (pure: daily dossier, monthly ledger, case dossier;
    shortage/surplus never netted; missing data = `UNAVAILABLE_METRICS`, never 0), `owner-reports.ts` (DB loaders; shift numbers
    come from `getShiftAccountability`), `owner-reports-pdf.ts` (PDF B CLOSING / C FINANCIAL_AUDIT / D CASE, B7a writer).
    `GET /api/reports/owner-official?type=closing|monthly|case[&format=pdf]` Owner only; UI `OwnerDossierPanel` (Kontrol Kas).
  - B7c: `cash-ledger-report.ts` (period cash book per account from `cash_ledger_entries`, running balance, opening+in−out=closing
    checked against `accountBalance`, `external` = flows only), PDF `cash-ledger-pdf.ts`, Excel `cash-ledger-xlsx.ts`;
    `type=ledger&month=|from&to[&format=pdf|xlsx]` (all outlets — bank accounts are global). Query schema: `owner-reports-query.ts`.

- Sponsor Event (owner 16 Nov 2026, migration 0194, `docs/sponsor-event/01-IMPLEMENTASI.md`): Owner only (logged in; Manajer and
  agent keys refused in `assertOwnerHuman`), UI `/control/sponsors`, API `/api/sponsors/**`. Sponsor money ALWAYS lands in
  Rekening Jago: each payment = one `sponsor_income` ledger row external → bank_jago in the same tx (`recordSponsorPayment`,
  idempotency key, bank reference unique while posted); void = `sponsor_income_void` reversal row, never an edit/delete.
  P&L: `otherIncome` (from the ledger by business date) adds to net profit, never to net sales (ENGINE_VERSION 6). In-kind
  sponsorship is a note only (no ledger, no P&L). Installments are allocated earliest-due-first (pure `event-sponsor-rules.ts`);
  reminders via `sweepSponsorReminders` (H-3, due day, late day 1/3/7 then weekly; neutral wording). The GIGS platform
  (separate stack, `/event`) is not changed by this module. Public branding (logo, https link, `show_on_website` default
  false) is display-only, never money/contact — see skill `garage-event-lineup` (migration 0201).
- Biaya Event (GIGS EO Fase 2, owner 17 Nov 2026, migration 0198): event costs are paid from bank_jago/bank_bni (one
  `event_expense` ledger row bank → external in the same tx) or `external` (Owner personal money, no ledger row). Void =
  `event_expense_void` reversal. P&L reads `event_expense_payments` (paid date +, void date −) as category `Biaya Event`
  (`non_operating`, ENGINE_VERSION 7) — never omzet. Details: skill `garage-event-lineup`.

## Kas Kasir Rapi — Fase 1 (Owner 10 Des 2026, rencana `kas kasir rapi & laporan V10`)
Audit 25 Nov–9 Des: 15 shift, 0 pas. Aturan baru (tes di file yang disebut):
- Setoran tutup shift BUKAN kas keluar: `getCashSessionSummary` memisahkan movement yang `ledgerEntryId`-nya baris
  `close_deposit` (pure `src/lib/shift-movement-totals.ts`) → `cashMovements.closingDeposit` / `reconciliation.closingDeposit`,
  `cashOut` & `otherAdjustments` tanpa setoran itu (dulu baris merah palsu "Tidak ada di buku kas laci"). Movement punya flag
  `closingDeposit`; `session.floatLeft/depositAmount` ikut di ringkasan (null selama buka). Export Excel Finance juga
  (`not exists … source_type = 'close_deposit'`). Setoran TENGAH shift tetap kas keluar. Tes: `shift-close-deposit`.
- Cek QRIS BUTA di form tutup shift: angka QRIS sistem baru tampil setelah kasir mengetik total BNI dan menekan "Cocokkan"
  (`blindQrisCheck`, input terkunci; "Ketik ulang" boleh). Angka BNI pertama + ketik ulang dicatat sebagai baris checklist
  (`qrisBlindAuditLabel`). `qrisReconcile(x, null)` tidak lagi menyebut angka sistem. Tes: `qris-reconcile.test.ts`.
- Kasbon tidak boleh lewat "Pengeluaran Lain-lain": `misfiledKasbonMessage` (`cash-drawer.ts`, teks kasbon/kas bon/pinjam/
  bon karyawan di deskripsi/catatan/penerima) → `CashMovementError KASBON_CATEGORY_REQUIRED` di `prepareCashMovement` + validasi
  dialog. Hanya `lain_keluar` (kategori belanja boleh kata "pinjam"). Tes: `cash-drawer-kasbon.test.ts`, `cashier-simplify`.

## Kas Kasir Rapi — Fase 2: setor uang bulat & serah-terima modal (Owner 10 Des 2026, migration 0217)
Menggantikan "modal tetap" 6 Des (`requiredFloatLeft` dihapus). Aturan murni `src/lib/shift-handover.ts`, tes
`shift-handover.test.ts` + `shift-close-deposit.integration.test.ts`.
- Tutup shift: Kasir mengisi **jumlah yang BENAR-BENAR ditransfer** (`depositAmount`, uang bulat; saran = lembar 100rb & 50rb,
  bisa diubah; "Tidak transfer" = 0). `resolveCloseSplit`: 0 ≤ transfer ≤ dihitung, `floatLeft` = dihitung − transfer (modal besok),
  rekening wajib bila transfer > 0. Form Kasir wajib isi (validasi UI). Server: klien lama tanpa nominal = semua tetap di laci,
  `floatLeft` null (tanpa acuan besok) — tidak menebak. Manajer/Owner tetap boleh `floatLeft` (format lama); Kasir
  mengirim `floatLeft` tanpa `depositAmount` → ditolak (setoran tidak disimpulkan, review #301).
- Buka shift: `cash_sessions.opening_expected_float` = `floatLeft` shift TERTUTUP terakhir outlet (null = format lama → tidak dicek).
  Modal ≠ itu tanpa `openingHandoverNote` ≥5 huruf → 409 `OPENING_HANDOVER_MISMATCH` (pesan menyebut sisa kemarin & beda; form
  menampilkan kolom catatan `OpeningHandoverNote`). Catatan disimpan di `opening_handover_note` + audit `handover`.
  Kontrol Kas Owner: antrean `opening_handover_mismatch`.
- Konfirmasi setoran (`confirmCashDeposit`): `bankAmount` opsional (nominal mutasi). Beda dari setoran tercatat → catatan wajib
  (`DEPOSIT_VARIANCE_NOTE_REQUIRED`) + baris ledger `deposit_variance` (external → bank bila lebih, bank → external bila kurang);
  setoran tercatat TIDAK diubah, rekening = mutasi bank. Audit `depositVariance` → pengecualian Kontrol Kas `deposit_bank_variance`.
  UI: Kontrol Kas (inline) + detail kas laci.

## Kas Kasir Rapi — Fase 3: Laporan Kas Kasir PDF V10 (Owner 10 Des 2026, tanpa migrasi)
SATU laporan per shift, satu sumber angka. Builder murni `src/lib/shift-report-v10.ts` (`buildShiftReportV10`, input
`ShiftAccountability` dari `getShiftAccountability`) → loader `shift-report-v10-data.ts` (riwayat 7 shift tertutup kasir yang sama +
HPP hanya bila `canSeeProductHpp`) → render pdfkit `shift-report-v10-pdf.ts` (pola `OfficialPdfWriter`). Tes
`shift-report-v10.test.ts` + "Fase 3" di `shift-close-deposit.integration.test.ts`.
- Route `GET /api/finance/cash-sessions/[id]/report` = V10 (guard tetap; Kasir hanya shift miliknya, 409 selama shift buka —
  blind count). Tautan per-shift (Kontrol Kas, Dossier Owner, detail shift) mengarah ke route ini. `cashier-accountability`
  harian/multi-shift & "Laporan Lengkap" tetap. `garage-shift-report-pdf.ts` lama masih dipakai test — jangan dihapus diam-diam.
- No. laporan `FIN-<kode>-V01`; watermark DRAFT sampai final Owner. Urutan: 5 kotak status (nilai pendek; rincian di baris
  bawahnya) → 1 rekonsiliasi laci (baris anak tidak ikut dijumlah) → 2 non-tunai → 3 ke mana uang pergi + serah-terima modal →
  4 temuan (prioritas + PIC; pemeriksaan, bukan tuduhan) → 5 pecahan → 6 kas keluar/masuk (TANPA setoran tutup shift) →
  7 Bayar nanti → 8 penjualan per saluran/jam → 9 riwayat selisih (lebih & kurang dijumlah TERPISAH) → 10 lampiran transaksi →
  11 produk/HPP/mitra (Owner/Manajer) → 12 catatan → 13 pernyataan & 3 tanda tangan → kontrol otomatis + hash SHA-256.
- Kontrol cross-foot wajib OK: rumus = seharusnya; dihitung = ditransfer + modal besok; lampiran lunas = penjualan bersih;
  saluran = penjualan bersih; setoran tutup shift tidak dihitung kas keluar. GAGAL ditampilkan, tidak disembunyikan.
- Shift sebelum Fase 2 (`opening_expected_float` null) → serah-terima "Format lama", tidak dihitung ulang.
- Penjualan V10 = order lunas yang pembayaran lunas TERAKHIRNYA tercatat di shift ini (sama dengan `salesHppForCashSession`);
  Bayar nanti yang dilunasi di shift lain = "Lunas di shift lain", tidak dihitung (review #302).
- Teks PDF hanya karakter WinAnsi (font standar pdfkit): jangan pakai ⇄ → ✔ dll; pakai "->", "/", "OK".

## Kas Kasir Rapi — Fase 4: V10.1 detail pro (Owner 10 Des 2026, tanpa migrasi)
Aturan murni `src/lib/shift-report-v101.ts` (tes `shift-report-v101.test.ts`); loader `loadV101Input` di `shift-report-v10-data.ts`
(gagal muat = laporan tetap V10, tidak menggagalkan PDF). Ada data V10.1 → versi laporan "V10.1" + lampiran L1–L8 SETELAH pengesahan:
- L1 kandidat penyebab selisih: baris (pembayaran, kembalian, kas keluar/masuk tercatat) bernominal = |selisih|, atau PASANGAN dua
  baris (kolam ≤80, ≤5 pasangan). Hanya setelah tutup & selisih ≠ 0. Petunjuk pemeriksaan, bukan tuduhan.
- L2 analisa tunai dari `payments.metadata.cashReceived/change`: diterima − kembalian = nominal tercatat. Tidak tercatat dihitung
  terpisah (bukan 0); tanpa data → "tidak bisa dicek" (`balanced` null). Split tender tidak dianalisa (uang diterima per order).
- L3 kronologi saldo laci per jam WIB dari `getDrawerLedger().lines` — HANYA setelah tutup (blind count).
- L4 tiket Bar/Dapur/Mitra yang sudah dibuat (`readyAt` atau status ready/delivered) tetapi order tidak lunas.
- L5 pembatalan (`acc.voids`) + cetak ulang struk (audit `Reprint receipt <orderNo>`).
- L6 hak mitra per mitra (`partnerShiftSales`): uang mitra ikut di laci/rekening sampai setoran mitra.
- L7 checklist QRIS per transaksi (jam, order, referensi, nominal, kotak centang) untuk dicocokkan dengan mutasi BNI.
- L8 pembanding: shift tertutup outlet sama, hari WIB sama, jam buka ±2 jam, maks 4 dalam 35 hari; angka dari pembayaran lunas
  di shift (rumus sama untuk shift ini & pembanding).

## Finance Rules

- Profit bersih = omzet bersih − belanja bahan (penerimaan gudang, cash lunas) − biaya tetap harian − biaya lain
  (`cogsBasis: "purchase"`, lihat `docs/KONSEP-KEUANGAN.md`). Penerimaan gudang mencatat `expenses` lunas per area
  via `recordCashPurchases` (`src/lib/finance-purchases.ts`, `sourceDoc` idempoten) — tidak membuat hutang supplier.
  Hanya expense ber-`sourceDoc` yang jadi biaya bahan; expense/pelunasan kategori belanja lain = cash-out saja.
- Target profit bersih/bulan (`netProfitTargetMonthly`) = patokan balik modal (`computeCapitalTarget`).
- HPP Mitra (audit Owner 23 Nov 2026, ENGINE_VERSION 8): biaya setoran mitra yang disetujui (expense `sourceDoc` `PSET:…`,
  `approvePartnerSettlement`) = biaya bahan SEKALI. `loadDayRaws` memisahkannya ke `DayRaw.partnerCost` (tidak masuk
  `expenses` per kategori, `purchases`, maupun stok awal `loadOpeningStockPurchases`) → `DayFigure.cogsPartner`, ditambahkan ke
  `cogs` di mode purchase DAN recipe; arus kas tetap (grup `cogs_purchase`). Dulu terhitung dua kali (opex + belanja). Baris
  laporan "Setoran mitra (HPP mitra)". Tanggal biaya = 12.00 WIB hari penjualan (`periodFrom` + 12 jam). Hari yang sudah
  dikunci (snapshot `locked`) tidak dihitung ulang.

## Laporan penjualan + HPP produk (Owner 24 Nov 2026, tanpa migrasi)
- Satu sumber: `src/lib/sales-hpp-summary.ts` (murni) + `src/lib/sales-hpp-report.ts` (loader). HPP = **HPP per produk**
  (`menu_variants.base_cost`: resep / harga modal retail / harga setor mitra) × qty dari order `paid` — BUKAN belanja gudang,
  bukan persen. Varian HPP 0 = dihitung Rp0 + ditandai "HPP belum diisi". Satuan: Bar = cup, Dapur & mitra = porsi, lainnya pcs.
- PDF tutup shift (`cash-sessions/[id]/report`, loader `salesHppForCashSession`: order lunas yang pembayaran captured
  TERAKHIRNYA masuk sesi itu → bill shift A yang dibayar di shift B hanya terhitung di B): bagian "Penjualan per Kategori &
  Produk" (qty & omzet item untuk semua);
  HPP, laba kotor, "laba setelah biaya shift" (laba kotor − kas keluar laci kelompok `operational`) HANYA bila
  `canSeeProductHpp(role)` = Owner/Manajer. Kasir tidak pernah melihat HPP/laba produk sendiri (beda dengan mitra A3).
- Laporan Harian Rekening Bersama: `GET /api/finance/reports/daily-bank?from&to&format=json|pdf|xlsx` (`finance:read`, maks
  62 hari). Angka Finance (`getDayFigures`: omzet, diskon, refund, upah, biaya tetap & operasional, non-op, pendapatan lain,
  uang masuk per metode tanpa "Modal"; Daily Closing = "Dikunci") + HPP produk. `closeFinanceDay` membekukan ringkasan HPP
  produk di `finance_daily_closings.figures.productSales` (tanpa migrasi); hari dikunci tanpa itu (sebelum fitur) = label
  "Dikunci, HPP dihitung ulang" (`dailyBankStatusLabel`), tidak pernah disebut beku. Laba bersih = omzet bersih − HPP produk −
  upah − biaya operasional − non-op + pendapatan lain (`buildDailyBankReport`). Ini laporan baca saja; P&L Finance tetap
  memakai `cogsBasis` di pengaturan. PDF 1 halaman/tanggal (`daily-bank-report-pdf.ts`), Excel 1 baris/tanggal
  (`daily-bank-report-xlsx.ts`, teks aman rumus), "Salin ringkasan" WA (`dailyBankReportText`). UI: kartu di Closing Keuangan
  (`DailyBankReportCard`).
