# Menu Digital V3 — Uji Penerimaan (F5, 1 Des 2026; diperbarui 2 Des 2026)

## Pembaruan 2 Des 2026 — alur tanpa kode meja (PR #289 dan rapikan)
Sejak 2 Des 2026 kode meja **mati secara bawaan**. Butir "Sesi meja" di bawah hanya berlaku bila Owner menyalakan kode meja.
Butir yang menggantikannya untuk alur bawaan:

| # | Butir | Status | Bukti |
|---|---|---|---|
| B1 | Dine-in langsung ke menu tanpa layar kode/pemilih meja | PASS | E2E `table-selector.spec.ts` (HP 390 & desktop), `digital-menu-tablet.spec.ts` (768) |
| B2 | Checkout: nama wajib, meja wajib dipilih di checkout, catatan opsional | PASS | E2E `table-selector` (Belum pilih meja → Pilih meja → konfirmasi → Meja NN) |
| B3 | Cara bayar wajib dipilih sendiri: QRIS / Transfer bank / DANA, tanpa Tunai | PASS | E2E: tanpa pilihan tombol Kirim nonaktif + alasan; tidak ada Tunai; integrasi DANA (`E-Wallet`) |
| B4 | Setelah pesan: tujuan bayar + tombol Kirim bukti ke WhatsApp berisi detail order & pembayaran | PASS | E2E: isi pesan WA (nama, meja, pesanan, catatan, DANA + nomor); unit `whatsapp-link.test.ts` |
| B5 | Tombol WA mencatat bukti → kasir "Perlu dicek", tidak pernah batal otomatis, pengingat setelah batas | PASS | Integrasi `digital-menu-v3.integration.test.ts`; unit `pos-pending-bills.test.ts` |
| B6 | Pesanan tanpa bukti batal otomatis setelah batas (30 mnt) | PASS | Integrasi (sweep) |
| B7 | Final Bayar DANA (referensi + centang) → lunas + tiket Bar/Dapur | PASS | Integrasi |
| B8 | Mitra tutup otomatis 00.00; pesanan mitra setelah tengah malam ditolak | PASS | Unit `partner-hub-rules.test.ts`; integrasi `partner-hub.integration.test.ts` |
| B9 | Bayar sungguhan (QRIS/Transfer/DANA) & cetak di printer toko | NOT TESTED | Uji manual di toko (lihat bawah) |

Uji manual di toko (alur bawaan):
1. HP: pesan 1 item → pilih meja → DANA → Kirim ke kasir.
2. Bayar DANA nominal kecil → Kirim bukti ke WhatsApp → lampirkan screenshot.
3. POS F6 → tab Perlu dicek → pesanan ada (tanda Bukti via WhatsApp).
4. Final Bayar → ketik nomor transaksi DANA → centang → tiket muncul di Bar/Dapur.
5. Cetak ulang kartu QR umum (`/order/qr-print`).

---

Ini 31 butir uji dari prompt V3. Statusnya:

- **PASS** = sudah dibuktikan tes otomatis. Kolom "Bukti" menyebut file tesnya.
- **FAIL** = tes menunjukkan fitur belum benar.
- **NOT TESTED** = belum bisa dibuktikan otomatis, misalnya butuh HP, QRIS, atau rekening sungguhan. Perlu dicek manual saat uji staging/toko.
- **N/A** = tidak berlaku karena desain sistem.

Kode yang diuji: branch `claude/peaceful-johnson-x5856n` (PR #288, belum di-merge).

Lokasi tes:

- Integrasi memakai database nyata PGlite. Filenya `src/lib/table-access.integration.test.ts` dan `src/lib/digital-menu-v3.integration.test.ts`.
- E2E memakai browser Playwright, di folder `e2e/`.

Hasil seluruh tes pada run terakhir:

- vitest 2589+ lulus;
- E2E menu digital dan POS lulus;
- `pos-nav` hanya gagal saat digabung karena urutan tes, dan lulus 3/3 saat dijalankan sendiri.

## Sesi meja

| # | Butir | Status | Bukti / catatan |
|---|---|---|---|
| 1 | QR umum dapat membuka menu digital | PASS | E2E `order-landing` "QR umum membuka pilihan tipe pesanan"; tes kartu `qr-table-card.test.ts` (QR terpindai = `/order?source=qr` tanpa meja) |
| 2 | Nomor meja dapat dimasukkan pelanggan | PASS | E2E `table-access.spec.ts`, `table-selector.spec.ts`, `digital-menu-tablet.spec.ts` |
| 3 | Kode akses divalidasi | PASS | Integrasi: kode salah → `TABLE_ACCESS_INVALID`, meja belum dibuka → `TABLE_NOT_OPENED`. E2E: kode salah ditolak di HP tamu |
| 4 | Satu meja hanya satu sesi aktif | PASS | Integrasi: buka meja yang sama lagi → `TABLE_IN_USE`. E2E: meja yang sudah dibuka hilang dari daftar meja kosong |
| 5 | Pelanggan lain tidak dapat mengambil alih sesi | PASS* | Integrasi: tanpa token / token meja lain / token palsu → `TABLE_ACCESS_REQUIRED`. *Sesuai keputusan Owner, orang yang tahu kode = teman semeja dan boleh ikut memesan. Kode bocor → kasir **Reset kode** (token lama mati, teruji) |
| 6 | Refresh tidak menghilangkan sesi yang sah | PASS | E2E `table-access.spec.ts`: HP tamu dimuat ulang tetap di meja yang sama (cookie httpOnly) |
| 7 | Kasir dapat melepaskan meja | PASS | Integrasi: kosongkan meja → token & kode tidak berlaku. Tombol "Bersihkan meja" memakai alur yang sudah ada |

## Anti order palsu

| # | Butir | Status | Bukti / catatan |
|---|---|---|---|
| 8 | Order ID dibuat backend | PASS | Nomor order & UUID dibuat server (`createCustomerOrder`); semua tes integrasi |
| 9 | Harga dihitung backend | PASS | Integrasi "total dihitung dari harga database" |
| 10 | Manipulasi harga frontend ditolak | PASS* | Integrasi: harga/total palsu dari klien **diabaikan** (bukan ditolak dengan pesan); total tetap dari database |
| 11 | Duplikasi request tidak membuat order ganda | PASS | Integrasi: kunci sama + isi sama = order sama; isi beda → `IDEMPOTENCY_MISMATCH` (tersimpan di DB, tahan restart) |
| 12 | Order pending tidak masuk produksi | PASS | Integrasi: tanpa tiket Bar/Dapur; Terima/Bayar nanti ditolak (`DIGITAL_MENU_PAYMENT_REQUIRED`), juga untuk bill pecahan |
| 13 | Order belum dibayar tidak masuk laporan pendapatan | PASS | Integrasi F5: metrik pendapatan tidak berubah saat order dibuat; bertambah setelah verifikasi BNI |

## QRIS & Transfer

| # | Butir | Status | Bukti / catatan |
|---|---|---|---|
| 14 | QRIS resmi dapat digunakan | NOT TESTED | Gambar QRIS statis BNI resmi sudah dipakai (`src/lib/garage-qris.ts`). Scan & bayar sungguhan perlu dicoba di toko |
| 15 | Transfer bank dapat digunakan | PASS (sistem) / NOT TESTED (uang nyata) | Integrasi: order Transfer → verifikasi → lunas. Rekening dari Pengaturan `bankAccountsText` — Owner perlu memastikan nomornya benar |
| 16 | Nominal pembayaran sesuai tagihan | PASS | Total dihitung server dan ditampilkan di QRIS/Transfer & dialog Final Bayar; kasir mencocokkan nominal di BNI |
| 17 | Screenshot palsu tidak dapat meloloskan verifikasi | PASS | Unggah bukti tidak mengubah status (tetap belum lunas). Lunas hanya lewat Final Bayar + referensi BNI diketik kasir + centang cek BNI (integrasi: tanpa itu ditolak) |
| 18 | Transaksi yang tidak ditemukan ditolak | PASS* | *Pengecekan di BNI dilakukan kasir (tidak ada API BNI). Sistem: tombol Tolak dengan alasan "Pembayaran tidak ditemukan di BNI"; integrasi: order ditolak tidak lunas & tanpa tiket |
| 19 | Satu transaksi tidak dapat dipakai dua pesanan | PASS | Integrasi: referensi sama ditolak oleh aplikasi **dan** oleh index unik database (`payments.reference_key`) |
| 20 | Kasir dapat melakukan verifikasi manual | PASS | Integrasi: verifikasi lengkap → lunas + data verifikasi (siapa, kapan, catatan) |
| 21 | Pembayaran yang ditolak tidak menjadi PAID | PASS | Integrasi: tolak → status `rejected`, tanpa tiket; kedaluwarsa otomatis tanpa bukti → `rejected` (alasan batas bayar) |

## POS & produksi

| # | Butir | Status | Bukti / catatan |
|---|---|---|---|
| 22 | Pembayaran terverifikasi dapat masuk POS | PASS | Integrasi: status `paid` + pembayaran captured (muncul di riwayat POS/laporan) |
| 23 | Bar menerima item yang benar | PASS* | Integrasi: tiket produksi dibuat saat lunas. *Pembagian Bar/Dapur memakai jalur yang sudah ada & diuji di tes produksi (tidak diubah V3) |
| 24 | Kitchen menerima item yang benar | PASS* | Sama dengan #23 |
| 25 | Order tidak dikirim dua kali | PASS | Final Bayar kedua pada order lunas tidak membuat tiket baru (jalur idempoten yang sudah ada); kunci checkout anti-dobel (#11) |
| 26 | Kegagalan integrasi dapat diproses ulang | N/A | Tiket Bar/Dapur dan pelunasan disimpan dalam **satu transaksi database**: bila tiket gagal, pelunasan ikut batal (tidak pernah "lunas tanpa tiket"), kasir cukup ulangi Final Bayar |

## UI/UX

| # | Butir | Status | Bukti / catatan |
|---|---|---|---|
| 27 | Smartphone responsif | PASS | E2E proyek `mobile-390` (`order-landing`, `table-selector`), tanpa overflow horizontal |
| 28 | Tablet responsif | PASS | E2E `digital-menu-tablet.spec.ts` (768×1024) tanpa overflow |
| 29 | Desktop responsif | PASS | E2E proyek `desktop-1366` |
| 30 | Full Screen sudah dihilangkan | PASS | E2E: layar sambutan tanpa tombol layar penuh, tidak ada tombol "Keluar layar penuh" |
| 31 | Indikator meja tetap berfungsi | PASS | Integrasi: meja dibuka = status `seated` di peta staf, "Terisi" di peta pelanggan, tanpa kode di peta publik |

## Ringkasan
- PASS: 29 butir. Empat di antaranya diberi tanda * karena ada catatan desain: #5, #10, #18, #23/#24.
- NOT TESTED: #14 (QRIS sungguhan), ditambah sebagian #15 (transfer uang nyata).
- N/A: #26.
- FAIL: tidak ada.

## Wajib dicek manual sebelum dipakai melayani tamu
Lakukan di staging atau di toko, dengan HP sungguhan:
1. Kasir membuka meja di POS, lalu tamu scan QR umum dan masuk meja dengan kodenya.
2. Tamu memesan dengan QRIS: scan, lalu bayar nominal kecil. Kasir mencari transaksinya di BNI Merchant, mengetik referensi, mencentang cek BNI, lalu Final Bayar. Tiket harus muncul di Bar/Dapur.
3. Ulangi dengan Transfer ke rekening di Pengaturan.
4. Coba Final Bayar dengan referensi yang sama untuk pesanan lain. Harus ditolak.
5. Cetak kode meja dan kartu QR umum di printer toko.
