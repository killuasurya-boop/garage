# SOP Kas Kasir V10 — Garage Coffee

Berlaku sejak 10 Desember 2026, keputusan Owner. Rencana kerjanya bernama "Kas kasir rapi", Fase 1–5.

Tujuan: setiap shift **balance di 3 titik**.

1. **Laci:** uang dihitung = uang seharusnya.
2. **Setoran:** nominal yang ditransfer = mutasi bank.
3. **Modal:** modal hari ini = sisa modal kemarin.

Kalau ada beda, beda itu harus terlihat dan punya catatan, bukan ditutup-tutupi.

---

## 1. Buka shift (Kasir)

1. Ambil amplop/laci modal. Hitung **per pecahan** di layar Buka Shift.
2. Layar menampilkan **"Modal dari kemarin: Rp X"**, yaitu sisa yang ditinggal shift sebelumnya.
3. Kalau hitungan Anda ≠ X, isi **catatan** (minimal 5 huruf), misalnya "Rp2.000 ditambah dari dompet". Tanpa catatan, shift tidak bisa dibuka.
4. Beda modal otomatis masuk antrean **Kontrol Kas Owner**. Itu bahan pemeriksaan, bukan hukuman.

## 2. Selama shift

| Aturan | Kenapa |
|---|---|
| Satu laci, satu kasir. Jangan pinjam laci shift lain. | Selisih bisa ditelusuri ke satu orang. |
| QRIS dianggap lunas **hanya setelah notifikasi BNI masuk**. | Mencegah "QRIS gagal" yang tercatat lunas. |
| **Final Bayar "Bayar nanti": pilih metode sendiri** (Tunai/QRIS/Transfer). Sistem tidak lagi memilih Tunai otomatis. | Pola utama selisih lama: QRIS tercatat Tunai, sehingga laci kurang dan BNI lebih. |
| Order dari menu digital (QR meja) tidak bisa dibayar Tunai. | Ditolak server. |
| Bayar nanti dilunasi ≤ 60 menit atau sebelum tamu pulang. | Bill menggantung adalah sumber selisih. |
| Kasbon karyawan pakai kategori **Kasbon Karyawan** (perlu ACC), bukan "Lain-lain". | Kasbon dipotong gaji, bukan biaya. Sistem menolak "kasbon/pinjam" di Lain-lain. |
| Setoran waiter lebih dari tagihan ditandai **"uang lebih"**. | Kembalian jangan tertinggal di laci. |
| Tulis setiap kas keluar/masuk saat itu juga, dengan nota bila ada. | Kas keluar tanpa catatan = selisih kurang. |

## 3. Tutup shift (Kasir), urutannya wajib

1. **Cek QRIS buta.** Buka aplikasi BNI dan ketik **total QRIS** shift ini. Setelah itu tekan **Cocokkan**; baru sesudahnya angka sistem dan bedanya tampil.
2. **Hitung uang laci per pecahan.** Sistem bisa meminta hitung ulang bila hitungan pertama dan kedua berbeda.
3. **Transfer uang bulat.**
   - Isi **"Jumlah ditransfer"**, yaitu nominal yang BENAR-BENAR Anda transfer ke rekening usaha (Jago/BNI). Tombol saran memakai lembar Rp100.000 dan Rp50.000; nominalnya boleh diubah.
   - Tidak transfer? Tekan **"Tidak transfer"** (Rp0).
   - Sistem menampilkan **"Modal besok = dihitung − ditransfer"**. Sisa uang itu yang ditinggal di laci untuk shift berikutnya.
4. Pilih rekening tujuan, tulis catatan bila ada yang aneh, lalu tutup shift.
5. Selama shift masih buka, Kasir **tidak pernah melihat "uang seharusnya"**. Laporan baru bisa diunduh setelah shift ditutup.

## 4. Laporan Kas Kasir V10/V10.1 (PDF)

Diunduh dari detail shift lewat tombol "Laporan Kas V10", atau dari Kontrol Kas / Dossier Owner.

**Cara membaca:**

- **5 kotak status** di halaman 1: laci, QRIS, setoran bank, serah-terima modal, dan jumlah temuan.
- **Bagian 1, rekonsiliasi:** setiap baris bisa dijumlah dengan kalkulator. Setoran tutup shift **tidak** dihitung sebagai kas keluar.
- **Bagian 3, ke mana uang pergi:** dihitung = ditransfer + modal besok.
- **Bagian 4, temuan:** prioritas pemeriksaan dengan penanggung jawab (PIC). Ini **bukan tuduhan**.
- **Kontrol otomatis** di akhir laporan: semua baris harus "OK". Baris "GAGAL" sengaja ditampilkan dan tidak disembunyikan.
- **Lampiran V10.1 (L1–L8)**, bahan pemeriksaan Manajer/Owner:
  - L1 kandidat penyebab selisih;
  - L2 uang diterima dan kembalian;
  - L3 saldo laci per jam;
  - L4 produk sudah dibuat tapi belum lunas;
  - L5 pembatalan dan cetak ulang struk;
  - L6 hak mitra;
  - L7 checklist QRIS per transaksi;
  - L8 pembanding hari yang sama.
- Laporan bertanda **DRAFT** sampai Owner memfinalkan.

## 5. Owner/Manajer, H+1 (paling lambat 12.00 WIB)

1. **Konfirmasi setoran** di Kontrol Kas: isi **nominal mutasi bank**.
   - Kalau berbeda dari setoran tercatat, wajib isi catatan. Sistem lalu membuat baris penyesuaian `deposit_variance`; setoran asli tidak diubah.
2. **Verifikasi shift.** Buka PDF V10 dan periksa temuan, L1 (kandidat selisih), dan L7 (centang QRIS terhadap mutasi BNI). Lalu verifikasi, atau minta hitung ulang.
3. **Antrean "beda serah-terima modal":** pastikan catatan kasir masuk akal.
4. **Mitra:**
   - Lihat kartu **"Saldo utang mitra & umur"** di Keuangan Mitra. Utang lebih dari 7 hari tampil merah.
   - Cara bayar: Rekap setoran → setujui (2FA) → payout transfer dari rekening usaha dengan nomor referensi.
   - Tidak ada kategori laci "Bayar Mitra": mitra **tidak** dibayar dari laci.

## 6. Bereskan data lama (sekali jalan, Owner)

- [ ] Cocokkan mutasi QRIS BNI 9 Des dengan Rp468.000 tercatat (penjelasan +Rp31.000).
- [ ] Mutasi Jago 8 Des vs setoran Rp1.021.000 (dugaan transfer Rp1.080.000): konfirmasi dengan nominal mutasi asli.
- [ ] Konfirmasi setoran tertunda "dalam perjalanan" (±47 setoran) satu per satu sesuai mutasi.
- [ ] Verifikasi 15 shift 25 Nov–9 Des yang belum diperiksa.
- [ ] Pindahkan kasbon 9 Des dari "Lain-lain" ke Kasbon Karyawan, lewat baris pembalik, bukan edit.
- [ ] Setoran mitra 16 Nov–9 Des: DSM Rp3.581.000, PAU Rp861.000, SHA Rp23.000. Urutannya: cocokkan dengan mitra → buat setoran → setujui → payout + nomor referensi → verifikasi.

## 7. Prinsip yang tidak boleh dilanggar

- Setiap rupiah yang bergerak = satu baris buku kas yang **tidak bisa diedit atau dihapus**. Koreksi = baris pembalik.
- Kasir tidak melihat uang seharusnya selama shift buka (blind count).
- Keputusan uang (setujui setoran mitra, final shift) hanya oleh **Owner + 2FA**.
- Shift sebelum 10 Des tetap terbaca dengan label **"format lama"** dan tidak dihitung ulang.
