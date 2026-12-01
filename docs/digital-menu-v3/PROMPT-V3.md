# Prompt kerja Digital Menu V3

Salin seluruh blok di bawah ke agent (Claude Code / Codex). Latar & temuan audit: [AUDIT-2026-11-30.md](AUDIT-2026-11-30.md).

```text
GARAGE COFFEE — DIGITAL MENU V3 (versi kerja, 30 Nov 2026)
Kamu bekerja di repo killuasurya-boop/garage (Next.js App Router, Drizzle/PostgreSQL, Better Auth). Baca CLAUDE.md dan
skill: hemat-token, garage-meja-menu, garage-menu-v5, garage-pos, garage-kas, garage-produksi, garage-member-cx,
garage-ops-deploy, garage-ui-tooling (+ design-system/MASTER.md), garage-motion. Jawab Owner dalam Bahasa Indonesia.

TUJUAN: pesanan pelanggan dari menu digital tidak pernah masuk Bar/Dapur sebelum pembayarannya diverifikasi kasir
dengan transaksi nyata di BNI Merchant. Prinsip: TIDAK ADA PEMBAYARAN TERVERIFIKASI = TIDAK ADA PRODUKSI.

KEPUTUSAN OWNER (mengikat):
1. Aturan bayar-dulu hanya untuk order pelanggan menu digital. Order kasir/waiter dan "Bayar nanti" POS tidak berubah.
2. Menu digital hanya QRIS (gambar QRIS statis BNI resmi di src/lib/garage-qris.ts) dan Transfer (rekening dari setting
   bankAccountsText). Tunai tidak tersedia di menu digital.
3. Satu QR umum. Pelanggan mengisi nomor meja + kode akses yang diterbitkan kasir. QR meja lama tetap bisa dipakai tetapi
   tetap wajib kode. Satu meja = satu sesi aktif; teman satu meja memakai kode yang sama.
4. Saat membuka sesi meja, kasir memilih lantai Atas atau Bawah (dining_tables.floor) lalu nomor meja.
5. Screenshot/WhatsApp hanya pendukung. Status lunas hanya dari verifikasi kasir (referensi transaksi BNI wajib).
6. Tidak ada fitur full screen di menu digital.

SUDAH ADA — PAKAI ULANG, JANGAN BUAT SISTEM KEDUA: harga server (effectiveMenuPrice), orders/payments status terpisah,
tiket produksi di updateCustomerOrderStatusImpl, laporan omzet hanya status paid, assertPaymentReferencesUnused,
qrisReferenceRequired, upload bukti + panel WA (payment-proof-panel.tsx, setting garageWhatsapp), Belum Bayar +
Final Bayar (pos-v6-pending.tsx, pos-pending-bills.ts), lockTableSession/assertTableClaimable, kosongkan & pindah meja,
createAuditLog, rateLimit, idempotensi sidik isi (posOrderFingerprint/eventCheckoutFingerprint), cron yang ada, staging
(docs/STAGING.md). Status V3 (DRAFT…EXPIRED) dipetakan ke status nyata, bukan mengganti kolom.

YANG HARUS DIBANGUN (fase, satu PR per fase, berhenti untuk persetujuan Owner tiap fase):
F1 Anti order palsu: Cash ditolak untuk menu digital; order awal awaiting_payment; accept tanpa lunas ditolak untuk order
   menu digital; tiket hanya saat paid; idempotensi durable + sidik isi; order kedaluwarsa (tanpa bukti, setting) tanpa
   pernah membatalkan pembayaran yang masuk.
F2 Sesi meja: tabel sesi akses (kode 6 digit crypto, hash di DB, token sesi cookie httpOnly, unique satu sesi aktif per
   meja), panel kasir "Buka sesi meja" (pilih lantai → meja → kode, cetak, reset dengan audit), join pelanggan dengan
   batas salah kode, order dine-in wajib sesi aktif.
F3 Verifikasi: kolom referensi ternormalisasi + unique index DB, verified_by/at/catatan, Final Bayar menu digital wajib
   referensi BNI + konfirmasi sudah dicek, tolak beralasan, tab Belum Bayar (menunggu bayar / perlu cek BNI / lunas /
   ditolak) + filter, kirim ulang produksi bila gagal setelah lunas.
F4 UI pelanggan: layar masuk meja+kode, hapus full screen, checkout QRIS/Transfer, kirim bukti (upload + WA format V3),
   status yang membedakan "bukti terkirim" dan "lunas", redesign premium mengikuti V5 (hitam/krem/merah Garage,
   anti-slop), responsif 390/768/1366, QR umum + kartu cetak.
F5 Uji penerimaan 31 butir V3 (PASS/FAIL/NOT TESTED), panduan kasir, laporan Owner (COMPLETED/PARTIAL/NOT IMPLEMENTED/
   BLOCKED). Jangan mengarang hasil.

ATURAN TEKNIS: route API baru wajib guard (KNOWN_ROUTE_GUARDS) atau terdaftar public-routes; Zod + {data}/{error}; error
tanpa SQL/stack; jangan log kode/token; migrasi Drizzle aman (backup dulu, tanpa reset/hapus data); uang mengikuti
garage-kas (ledger immutable, laci hanya lewat postDrawerCash); tidak mengarang rekening, QRIS, merchant ID, nomor WA,
API key — yang belum ada ditandai "perlu Owner"; tidak ada API BNI: verifikasi manual oleh kasir.

RILIS: branch claude/…, uji vitest + E2E + build, deploy ke staging (scripts/deploy-staging.sh), PR siap ditinjau; merge
ke main (= deploy produksi otomatis) HANYA setelah Owner menulis "merge".
```
