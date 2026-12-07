---
name: garage-meja-menu
description: Aturan WAJIB meja (nomor, status, warna, hold, join code, pindah meja) dan mode menu digital (self_order / waiter_list, Menu V5). Muat sebelum mengubah meja, QR meja, /order, atau alur dine-in.
---

# garage-meja-menu

> Dipindah apa adanya dari `CLAUDE.md` (Nov 2026, hemat token). Aturan Owner di sini tetap mengikat penuh.
> Baca hanya bagian yang relevan (Grep judul/kata kunci) bila file ini panjang.

## Table (Meja) Rules

- Table numbers/labels go through `src/lib/garage-tables.ts` only: `parseTableNumber`
  (strict, never truncates "123" → "23"), `tableLabelFor` → canonical "Meja 06".
  Max 50 (`MAX_TABLE_NUMBER`, matches table-call voice assets & QR cards).
- Tables in use per outlet live in `dining_tables` (Pengaturan → Meja & QR,
  `/api/tables/config`). No rows for an outlet → all 01–50 active. `floor` (migration 0183, Crystal V5) = lantai per
  meja; null → `defaultTableFloor` (01–25 = 1, 26–50 = 2). Customer picker groups/filters via `src/lib/table-floor-view.ts`. Inactive tables
  are hidden from waiter/POS maps and rejected for dine-in orders.
- Live table state = `getTableLiveData({ outletId })` / `getTableLiveRow` (always pass
  the staff outlet). Bill window = orders since `table_sessions.cleanedAt`; only
  "empty" resets `cleanedAt`. Previous-day unpaid bills surface as
  `staleFromPreviousDay` ("Cek kasir"), never auto-cancelled.
- `moveTable` moves every open bill + kitchen tickets + open service requests in one
  transaction (join code moves too).
- Table UI colours (owner PDF "Flow Pemesanan Menu Digital", Okt 2026) — same on
  customer menu, waiter, POS, smart floor, landing: Kosong green, Sedang dipilih
  yellow, Terisi red (sub-label Belum bayar / Di kasir / Lunas), Reserved blue,
  Perlu dibersihkan grey, Meja kamu = thick white outline + check. Always with a
  text label. Palette lives in `src/lib/garage-table-status.ts`.
- Customer dine-in (`/order`): pick table first (QR meja = confirm "Kamu di Meja 07,
  benar?"), server hold `table_sessions.held_until` (`tableHoldMinutes`, FOR UPDATE
  in tx). Occupied tables: setting `tableJoinCodeRequired` (default OFF, owner Nov 2026) — OFF = anyone scanning the table QR
  may add orders to that table's bill (`assertTableClaimable` returns "join"; picker shows a confirm sheet; cashier still accepts
  every order); ON = 4-digit `join_code` (cleared when emptied), except a re-order whose WhatsApp number
  (`normalizePhone`) matches a live bill at that table (`lockTableSession().liveBillPhones`; picker "Saya sudah pesan di meja
  ini", hold route rate-limited per IP). Cleaning/reserved/held-by-other still win; a sent code must still be correct.
  `/api/customer/orders` sets `enforceTableClaim`; staff orders don't.
- Digital menu mode (Menu V5, owner 4 Nov 2026) = setting `digitalMenuMode` per outlet (`src/lib/digital-menu-mode.ts`):
  `self_order` (default, flow above) or `waiter_list` (customer builds a Daftar Pilihan → "Tunjukkan ke Waiter" QR =
  `/order?table=NN&mode=waiter&daftar=<base64url ids/qty/notes, no prices>`; waiter's Pesankan opens prefilled, validated
  against the current menu). `/api/customer/orders` returns 403 `DIGITAL_MENU_VIEW_ONLY` in `waiter_list`; delivery is off and
  no table hold is needed in that mode. Staff orders are unaffected. Daftar Pilihan is kept in sessionStorage per outlet & table.
- Waiter (audit 6 Des 2026): Pesankan (`/api/waiter/orders`) wajib kunci anti-dobel durable — klien mengirim
  `X-Idempotency-Key` beku per isi keranjang (`staffSubmission` di `member-order-page.tsx`), route meneruskan
  `clientRequestKey: waiter:<userId>:<key>` → disimpan di order (`open-bill:` + sidik isi; isi beda = 409; cache memori route
  diikat kunci + sidik isi). Jawaban hilang (sinyal/5xx/IN_PROGRESS) = percobaan "belum pasti": kirim berikutnya memakai ISI +
  kunci lama sampai terkonfirmasi; perubahan keranjang setelahnya tidak dibuang, waiter diberi tahu. Error route waiter
  lewat `serviceErrorResponse`. Laci detail meja: fokus hanya saat dibuka (onClose lewat ref; polling 6 dtk tidak boleh mencuri
  fokus). Panggilan meja: gagal memuat = daftar lama tetap (tanpa toast ganda), "Selesai" 404 = sudah ditangani staf lain,
  badge umur `serviceRequestWait` (≥3 mnt kuning, ≥5 mnt merah). Kembali dari Pesankan (bfcache `pageshow`) me-reset tombol.
- Lantai di titik antar (Owner 7 Des 2026, spec `docs/superpowers/specs/2026-12-07-waiter-siap-antar-lantai-design.md`):
  satu aturan `floorForTable`/`floorLabel` (`src/lib/table-floor.ts`, peta server `outletFloorMap` = `dining_tables.floor`
  menang, sisanya 01–25 = 1). Lantai tampil di banner tiket cetak `>>> LT 2 · MEJA 27 <<<`, kartu & antrean SIAP Bar/Dapur
  (`FloorBadge`, Lt 1 amber, lainnya chrome, selalu teks "LT n"), judul notifikasi `LT 2 · Meja 27 · Bar siap diantar`
  (body diawali nama TAMU via `splitOrderIdentity`, tanpa bunyi baru), dan Waiter: tab "Siap Antar" (`waiter-siap-antar.tsx`,
  aturan murni `src/lib/waiter-siap-antar.ts`) dikelompokkan per lantai (lantai dengan tiket tertua di atas); belum di-ACC
  helper = "Dicek … tunggu dipanggil" tanpa tombol; dipanggil untuk waiter lain = nama, tanpa tombol; "Sudah diantar" =
  endpoint deliver lama. Peta meja: chip "Semua lantai / Lantai n" bila >1 lantai, nama tamu bill aktif di kartu.
- Menu V5 customer extras (5 Nov 2026): table pick in `waiter_list` = info only (`table-info-v5.tsx`, GET only, never holds/occupies);
  Signature = product tag "Signature", Unggulan = `featured` (never the same badge); AYA 3D = lazy `three` (`aya-stage-3d.tsx`, official
  V5 layers, 2D fallback); AYA chat stays rule-based (no AI key in frontend). Details: skill `garage-menu-v5`.

- Tanpa voucher & tanpa Promo QR (Owner 25 Nov 2026): `/order` tidak punya tombol "Kode promo"/isian voucher dan tidak ada
  banner "Welcome QR"; diskon otomatis Promo QR = 0 (`qrPromoDiscount`, `voucher-policy.ts`). Poin member tetap bisa dipakai.

- Digital Menu V3 F1 (DITERAPKAN): order `/api/customer/orders` = `digitalMenu: true` (metadata pembayaran), hanya QRIS/Transfer
  (Cash → 400 `DIGITAL_MENU_PAYMENT_METHOD`), aturan murni `src/lib/digital-menu-v3.ts`: `accept`/open bill/cash waiter ditolak
  (`DIGITAL_MENU_PAYMENT_REQUIRED`), tiket Bar/Dapur hanya lewat `paid` (Final Bayar). Kunci checkout durable
  `digital-menu:<scope>:<key>` + sidik isi (`IDEMPOTENCY_MISMATCH` 409). Order lama tanpa penanda & order staf tidak berubah.
- Digital Menu V3 F2 sesi meja (DITERAPKAN 1 Des 2026): setting `tableAccessRequired` (default nyala; mati = cadangan darurat
  → alur pilih meja lama). Kasir: POS Meja (F3) → "Buka sesi meja" → Lantai Bawah(1)/Atas(2) → meja kosong → kode 6 angka
  (`openTableAccessSession`; meja dengan sesi aktif = `TABLE_IN_USE`). Tamu: QR umum `/order` → Makan di Tempat → nomor meja +
  kode (`POST /api/customer/tables/access`, cookie httpOnly `garage_table_access`, HMAC `src/lib/table-access.ts`, 6 percobaan
  per meja/IP/10 mnt). Order dine-in `digitalMenu` wajib token = meja & `table_sessions.access_session_id` yang sama
  (`TABLE_ACCESS_REQUIRED`). Reset kode (alasan wajib, audit) / kosongkan meja (menghapus kolom akses) / pindah meja (kode
  sama, sesi baru) mematikan token lama. Kode hanya di data staf (`TableLiveRow.access`), tidak pernah di peta publik/audit.
  Meja kosong yang sudah dibuka = status live `seated` (pelanggan: Terisi). Umur sesi = `tableAccessMaxHours` (default 6).
- Digital Menu V3 F3 verifikasi BNI (DITERAPKAN 1 Des 2026): Final Bayar order `digitalMenu` wajib referensi transaksi BNI
  DIKETIK KASIR (≥ 6 huruf/angka; referensi pelanggan tidak dipakai) + `bniChecked: true` (`digitalMenuVerificationError`);
  metadata `verifiedBy/verifiedByName/verifiedAt/verificationNote`. `payments.reference_key` + unique index parsial
  (captured, migrasi 0215) = satu transaksi tidak bisa melunasi 2 order. `sweepUnpaidOrders` juga menolak order menu digital
  (termasuk dine-in) TANPA bukti setelah `unpaidOrderAutoRejectMinutes`; yang sudah kirim bukti tidak pernah ditolak otomatis.
  POS: dialog Final Bayar (centang "Sudah dicek di BNI Merchant"), Belum Bayar filter "Perlu dicek BNI", Lihat bukti, Tolak.
  Tiket Bar/Dapur & capture satu transaksi → tidak ada kondisi "lunas tanpa tiket" (tidak perlu kirim ulang produksi).
- Digital Menu V3 F4 (DITERAPKAN 1 Des 2026): status publik memuat `digitalMenu`/`proofUploaded`/`closedReason`
  (expired = alasan `Tidak dibayar dalam N menit`); `/order` menampilkan `PaymentJourney` (aturan `paymentJourney`):
  Pesanan dibuat · Bukti terkirim · Dicek kasir · Lunas · Sedang dibuat · Siap · Selesai — bukti/WA bukan tanda lunas.
  WA bukti format baku `buildPaymentProofMessage`. Tanpa Full Screen di menu digital (Welcome: "Mulai lihat menu").
  QR umum `/order?source=qr` + kartu `/api/customer/qr-card?generic=1` & `/order/qr-print`. Slip kode meja
  `buildTableAccessSlip` (POS "Cetak kode").
- Digital Menu V3 F5 (1 Des 2026): uji penerimaan 31 butir `docs/digital-menu-v3/F5-UJI-PENERIMAAN.md`, panduan kasir
  `PANDUAN-KASIR.md`, laporan Owner `LAPORAN-OWNER.md`. Prompt kerja asli: `docs/digital-menu-v3/PROMPT-V3.md`.
- Tanpa kode meja + DANA + WA otomatis (Owner 1 Des 2026, migrasi 0216): `tableAccessRequired` bawaan MATI (nilai tersimpan
  ikut dimatikan; nyalakan hanya untuk acara ramai). Dine-in: Makan di Tempat → menu langsung (tanpa layar kode/pemilih meja)
  → checkout: Nama (wajib) → Meja (wajib, tombol "Pilih meja" membuka `CustomerTablePicker` = kunci meja server; lembar
  checkout ditutup dulu lalu dibuka lagi) → Catatan (selalu terlihat, opsional) → Pembayaran wajib QRIS / Transfer bank /
  DANA. DANA = metode `E-Wallet` (+ provider "DANA 08…"), nomor dari baris e-wallet `bankAccountsText`
  (`splitPaymentAccounts` di `src/lib/bank-accounts.ts`); verifikasi kasir sama (referensi + centang, label "BNI Merchant /
  aplikasi DANA"). Layar hasil: `PayToCard` (QRIS / nomor tujuan + Salin) + tombol utama "Kirim bukti ke WhatsApp" — pesan
  `buildPaymentProofMessage` terisi nama, meja, item, catatan, total, metode + tujuan, waktu, link invoice (WA tidak dibuka
  paksa; satu ketukan). Ketukan WA dicatat (`POST /api/customer/orders/proof-whatsapp` → `paymentProofAt` tanpa file):
  masuk tab kasir "Perlu dicek" dan TIDAK PERNAH ditolak otomatis (sama dengan file bukti; keputusan Owner: "yang sudah
  bayar tidak boleh hilang", malam Minggu ramai) — hanya kasir yang menolak. Lewat `unpaidOrderAutoRejectMinutes` tanpa
  dilunasi → satu pengingat `digital_proof_waiting` ke kasir/Owner (`remindProofWaiting` di `garage-courier.ts`). Tanpa
  bukti sama sekali tetap batal otomatis. E-wallet menu digital = DANA saja. Kartu kode gabung 4 digit hanya tampil bila `tableJoinCodeRequired` nyala. POS: tombol "Buka sesi
  meja" hanya saat `tableAccessRequired` nyala.

- Wajib bayar online + bukti WhatsApp (Owner 3 Des 2026): checkout pelanggan menampilkan kotak `online-payment-required`
  ("Pembayaran wajib online: QRIS, Transfer bank, atau DANA … Tanpa bukti di WhatsApp, pesanan tidak akan diproses"),
  `PaymentProofPanel` menampilkan `proof-required-note`. Kasir: dialog Final Bayar order menu digital = daftar cek
  `finalize-check-steps` (1 status bukti `proofStatusLabel`: unggahan ≠ tanda WA, BELUM ada = jangan terima, 2 cocokkan di `digitalMenuCheckSource(method)`: QRIS → BNI Merchant,
  Transfer → mutasi rekening, E-Wallet → aplikasi DANA, 3 ketik referensi). Order menu digital diterima lewat
  "Cek Bayar & Terima" (skill `garage-pos`).
- QRIS bisa diperbesar (Owner 3 Des 2026): `order/qris-viewer.tsx` (`QrisViewer`) dipakai di checkout & `PayToCard`. Gambar asli
  900×1184 tanpa optimasi (tajam), ketuk = layar penuh putih (nominal, "Kembali" atas & bawah, Back HP/Esc menutup lewat
  history.pushState). Di dalam sheet/dialog dirender di tempat; di luar dialog WAJIB portal ke body (stacking context kartu).
  Di layar "Tinggal bayar" ada tombol "Sudah bayar? Kirim bukti ke WhatsApp" → menutup layar penuh & membuka tautan WA
  `garage-wa-notice`. Format pesan bukti (`buildPaymentProofMessage`): *DETAIL PESANAN* (Order ID, Nama, WhatsApp, Meja,
  item, catatan) + *PEMBAYARAN* (Total dibayar, Metode, Waktu pesan, Invoice) + "Screenshot bukti … lampirkan".
