# Panduan Kasir — Menu Digital V3

> **Pembaruan 1 Des 2026 (Owner): kode meja TIDAK dipakai.** Tamu memilih meja sendiri saat checkout (Nama → Meja →
> Catatan → Pembayaran QRIS / Transfer bank / DANA), lalu menekan **Kirim bukti ke WhatsApp** (detail pesanan terisi
> otomatis). Kasir tidak perlu "Buka sesi meja" — langkah 1 di bawah hanya berlaku bila Owner menyalakan lagi
> **Pengaturan → "Dine-in QR wajib kode meja dari kasir"**. Langkah 3 (cek pembayaran) tetap wajib; untuk DANA cek di
> aplikasi DANA, ketik nomor transaksinya, centang "Sudah dicek".

Panduan ini berlaku setelah rilis PR #288. Prinsipnya:

- Tamu dine-in memesan dari HP dengan **satu QR umum**.
- Pesanan baru dibuat Bar/Dapur setelah **kasir mengecek pembayarannya di BNI Merchant**.

## 1. Tamu datang dan duduk
1. Di POS buka **Meja (F3)**, lalu tekan **Buka sesi meja**.
2. Pilih **Lantai Bawah** atau **Lantai Atas**, lalu pilih nomor meja tamu.
3. Kode 6 angka muncul. Tekan **Cetak kode** dan berikan slipnya ke tamu, atau sebutkan kodenya.
4. Teman satu meja memakai kode yang sama.

Kalau meja tidak muncul di daftar, berarti meja itu masih dipakai atau perlu dibersihkan. Kosongkan meja dulu.

## 2. Tamu memesan
- Tamu scan QR umum, pilih **Makan di Tempat**, lalu mengisi nomor meja dan kode.
- Tamu hanya bisa bayar **QRIS** atau **Transfer**. Kalau mau bayar tunai, layani langsung di kasir.
- Pesanan masuk ke **Pesanan QR / Belum Bayar** dengan status belum lunas. Tombol **Terima** ditolak untuk pesanan ini, dan itu memang disengaja.

## 3. Mengecek pembayaran (wajib)
1. Buka **Belum Bayar (F6)**. Tab **Perlu dicek BNI** berisi pesanan yang buktinya sudah dikirim tamu.
2. Buka aplikasi **BNI Merchant** dan cari transaksi dengan **nominal dan waktu yang sama**.
3. Kalau ketemu, tekan **Final Bayar**:
   - pilih QRIS atau Transfer;
   - **ketik nomor referensi transaksi dari BNI**;
   - centang **"Sudah dicek di BNI Merchant"**;
   - tekan lunas. Pesanan langsung masuk Bar/Dapur.
4. Kalau tidak ketemu, jangan dilunasi. Tekan **Tolak** dengan alasan "Pembayaran tidak ditemukan di BNI".

Hal yang perlu diingat saat mengecek:
- Screenshot atau pesan WhatsApp dari tamu **bukan** bukti lunas. Hanya transaksi yang benar-benar ada di BNI yang dihitung.
- Satu referensi BNI hanya bisa melunasi satu pesanan. Kalau sistem menolak "referensi sudah dipakai", cek ulang transaksinya.
- Pesanan yang tidak dibayar dan tidak mengirim bukti akan ditolak otomatis setelah 30 menit (bisa diatur di Pengaturan).

## 4. Tamu selesai
- Tekan **Bersihkan / Kosongkan meja** seperti biasa. Kode meja langsung tidak berlaku.
- Kalau kode tersebar ke orang lain, buka detail meja dan tekan **Reset kode** (wajib isi alasan). HP lama harus memasukkan kode baru.
- Kalau tamu pindah meja, kodenya ikut pindah, tapi tamu perlu masuk ulang dengan nomor meja baru.

## 5. Darurat
Kalau sistem kode meja bermasalah saat ramai, Owner/Manajer bisa mematikan **Pengaturan → "Dine-in QR wajib kode meja dari kasir"**. Tamu lalu kembali memilih meja sendiri seperti dulu. Aturan bayar dulu baru diproduksi tetap berlaku.
