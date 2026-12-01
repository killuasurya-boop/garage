# Laporan Owner — Menu Digital V3 (1 Des 2026)

> **Pembaruan 1 Des 2026 malam (PR #289):** kode meja dimatikan. Alurnya sekarang:
>
> 1. Tamu memilih menu.
> 2. Saat checkout tamu mengisi nama, memilih meja, menulis catatan, dan memilih cara bayar: QRIS, Transfer bank, atau DANA.
> 3. Tamu menekan **Kirim bukti ke WhatsApp**. Detail pesanan sudah terisi otomatis.
> 4. Tombol itu juga mencatat bahwa bukti sudah dikirim. Pesanan masuk ke tab kasir "Perlu dicek" dan **tidak pernah hilang otomatis**; hanya kasir yang boleh menolak. Lewat 30 menit belum dicek, kasir dan Owner diingatkan. Pesanan tanpa bukti sama sekali tetap batal otomatis setelah 30 menit.
>
> Kasir tetap wajib mencocokkan pembayaran sebelum pesanan dibuat. Mitra tutup otomatis jam 00.00.

Status:

- F0 dan F1 sudah **live** (PR #287, deploy #256).
- F2, F3, dan F4 ada di **PR #288**, siap ditinjau dan **belum di-merge**.
- Detail uji ada di [F5-UJI-PENERIMAAN.md](F5-UJI-PENERIMAAN.md).
- Panduan untuk kasir ada di [PANDUAN-KASIR.md](PANDUAN-KASIR.md).
- Audit dan rencana ada di [AUDIT-2026-11-30.md](AUDIT-2026-11-30.md).

## COMPLETED
- **Anti order palsu:**
  - menu digital hanya menerima QRIS/Transfer;
  - pesanan tidak masuk Bar/Dapur sebelum lunas terverifikasi;
  - kunci checkout anti-dobel tersimpan di database;
  - harga dan total selalu dihitung server;
  - bill pecahan tetap terlindungi.
  - Pesanan kasir, waiter, dan Bayar nanti tidak berubah.
- **Sesi meja:**
  - kasir membuka meja (Lantai Bawah/Atas → meja → kode 6 angka);
  - satu sesi aktif per meja;
  - tamu masuk dengan nomor meja + kode (cookie aman, tahan refresh);
  - Reset kode dengan audit;
  - kosongkan dan pindah meja ikut mengatur sesi;
  - batas percobaan kode;
  - mode cadangan bisa dimatikan Owner.
- **Verifikasi pembayaran:**
  - referensi BNI diketik kasir + centang "sudah dicek di BNI Merchant";
  - data verifikasi tersimpan;
  - satu transaksi tidak bisa melunasi dua pesanan (aplikasi + database);
  - kedaluwarsa otomatis untuk pesanan tanpa bukti;
  - di Belum Bayar ada tab "Perlu dicek BNI", Lihat bukti, dan Tolak.
- **Tampilan pelanggan:**
  - tahapan pesanan yang jelas (bukti terkirim ≠ lunas; ditolak ≠ kedaluwarsa);
  - pesan WhatsApp bukti dengan format V3;
  - Full Screen dihapus.
- **QR dan cetak:** kartu QR umum (tanpa nomor meja) dan slip kode meja dari POS.
- **Database:** dua migrasi yang hanya menambah kolom/index: 0214 (sesi akses meja) dan 0215 (kunci referensi pembayaran). Tidak ada data yang diubah atau dihapus.

## PARTIALLY COMPLETED
- **Redesign tampilan menu:** perilaku dan alur sudah V3, tetapi tampilan menu tetap memakai standar Crystal V5 yang sudah ada. Redesign total visual belum dikerjakan; bisa dijadikan fase sendiri.

## NOT IMPLEMENTED (dengan alasan)
- **Integrasi otomatis BNI / QRIS dinamis:** tidak ada API BNI Merchant dan belum ada akun payment gateway resmi. Verifikasi tetap manual oleh kasir, dan sistem memastikan langkah itu benar-benar dijalankan.
- **"Kirim ulang produksi":** tidak diperlukan. Tiket Bar/Dapur dan pelunasan tersimpan dalam satu transaksi, jadi kondisi lunas-tanpa-tiket tidak pernah terjadi.

## NOT TESTED
- Scan dan bayar QRIS sungguhan, transfer uang nyata ke rekening di Pengaturan, dan cetak di printer toko. Ini perlu uji manual di staging atau toko; daftarnya ada di F5-UJI-PENERIMAAN.md.

## BLOCKED / perlu Owner
- Pastikan **nomor rekening** (Pengaturan → `bankAccountsText`) dan **nomor WhatsApp Admin** (`garageWhatsapp`) sudah benar.
- Batas waktu bayar: saat ini **30 menit**. Umur sesi meja: **6 jam**. Keduanya bisa diubah di Pengaturan.
- Keputusan rilis: PR #288 belum di-merge, dan merge = deploy produksi.

## Risiko & mitigasi
- **Kebiasaan baru kasir** (buka meja, verifikasi BNI): bagikan PANDUAN-KASIR.md dan latih staf sebelum rilis.
- **Saat sangat ramai,** proses verifikasi BNI menambah langkah. Mitigasinya:
  - tab "Perlu dicek BNI" memprioritaskan pesanan yang sudah mengirim bukti;
  - kalau sistem kode meja bermasalah, mode cadangan bisa dimatikan untuk sementara.
- **Kode meja bisa dibagikan tamu ke orang lain.** Mitigasinya: Reset kode, kosongkan meja setelah tamu pulang, dan batas umur sesi 6 jam.

## Rekomendasi berikutnya
1. Rilis PR #288 di luar jam ramai, setelah staf dilatih. Lalu jalankan 5 langkah uji manual di toko.
2. Kalau Owner punya akun payment gateway resmi dengan QRIS dinamis + callback, verifikasi bisa dibuat otomatis tanpa mengubah aturan "tidak lunas = tidak diproduksi".
3. Redesign visual menu digital sebagai fase terpisah.
