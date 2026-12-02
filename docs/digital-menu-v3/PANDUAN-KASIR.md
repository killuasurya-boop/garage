# Panduan Kasir — Menu Digital (berlaku sejak 2 Des 2026)

Prinsipnya:

- Tamu memesan dari HP lewat **QR**. **Tidak perlu kode meja**: tamu memilih meja sendiri saat checkout.
- Pesanan baru dibuat Bar/Dapur setelah **kasir mengecek pembayarannya** di BNI Merchant atau aplikasi DANA.

## 1. Tamu memesan (di HP tamu)
1. Scan QR → pilih **Makan di Tempat** → pilih menu.
2. Checkout:
   - isi **nama** (wajib);
   - **pilih meja** (wajib);
   - tulis **catatan** (opsional);
   - pilih **cara bayar** (wajib): **QRIS**, **Transfer bank**, atau **DANA**.
3. Setelah tekan **Kirim ke kasir**, layar tamu menampilkan QRIS atau nomor tujuan (dengan tombol Salin) dan total yang harus dibayar.
4. Tamu bayar, lalu tekan **Kirim bukti ke WhatsApp**:
   - pesan WhatsApp sudah terisi otomatis: nomor order, nama, meja, daftar pesanan, catatan, total, cara bayar dan tujuan, waktu, serta link invoice;
   - tamu tinggal melampirkan screenshot bukti bayar.

Tamu hanya bisa bayar QRIS, Transfer bank, atau DANA. Kalau mau bayar tunai, layani langsung di kasir. Tombol **Terima** ditolak untuk pesanan menu digital, dan itu memang disengaja.

## 2. Mengecek pembayaran (wajib)
1. Buka **Belum Bayar (F6)**.
   - Tab **Perlu dicek** berisi pesanan yang sudah mengirim bukti, lewat WhatsApp atau unggahan.
   - Tanda **Bukti via WhatsApp** berarti cek dulu chat WA Admin.
   - Tanda **Bukti bayar masuk** berarti tamu mengunggah file; tekan **Lihat bukti**.
2. Cari transaksi dengan **nominal dan waktu yang sama**:
   - QRIS atau Transfer bank: di **BNI Merchant** atau mutasi rekening;
   - DANA: di **aplikasi DANA**.
3. Kalau ketemu, tekan **Final Bayar**:
   - cara bayar sudah terpilih sesuai pesanan (QRIS / Transfer / DANA);
   - **ketik nomor transaksi**;
   - centang **"Sudah dicek"**;
   - tekan lunas. Pesanan langsung masuk Bar/Dapur.
4. Kalau tidak ketemu, jangan dilunasi. Tekan **Tolak** dengan alasan "Pembayaran tidak ditemukan di BNI".

Yang perlu diingat:
- Screenshot atau pesan WhatsApp **bukan** tanda lunas. Hanya transaksi yang benar-benar masuk yang dihitung.
- Satu nomor transaksi hanya bisa melunasi satu pesanan. Kalau sistem menolak "referensi sudah dipakai", cek ulang transaksinya.

## 3. Aturan batal otomatis
- Pesanan yang **sudah mengirim bukti** (WhatsApp atau unggah) **tidak pernah batal otomatis**. Hanya kasir yang bisa menolak.
- Kalau pesanan itu belum dicek lebih dari 30 menit, kasir dan Owner mendapat pengingat **"bukti bayar belum dicek"**.
- Pesanan **tanpa bukti sama sekali** batal otomatis setelah 30 menit, supaya meja tidak tertahan pesanan iseng. Batas ini bisa diubah di Pengaturan.

## 4. Tamu selesai
- Tekan **Bersihkan / Kosongkan meja** seperti biasa.
- Kalau tamu pindah meja, pakai **Pindah meja** di POS.

## 5. Mode kode meja (opsional, untuk acara ramai)
Owner bisa menyalakan **Pengaturan → "Dine-in QR wajib kode meja dari kasir"**. Bila nyala:
1. Kasir membuka meja di POS: **Meja (F3) → Buka sesi meja** → pilih lantai → pilih meja.
2. Kasir memberikan kode 6 angka ke tamu, atau menekan **Cetak kode**.

Bila mati (bawaan), tombol Buka sesi meja tidak tampil.
