# Waiter: Siap Antar per lantai — desain

Tanggal: 7 Des 2026 · Diminta Owner · Ukuran: proyek kecil–menengah

## Kenapa
Waiter sering bingung saat **mengantar pesanan dari Bar/Dapur ke meja**: pesanan untuk lantai 1 atau 2,
nama pemesan siapa, dan nomor meja berapa. Data lantai (`dining_tables.floor`, bawaan Meja 01–25 = Lt 1,
26–50 = Lt 2) dan nama tamu sudah ada di sistem, tetapi tidak tampil di titik serah-terima.

## Tujuan
- Di setiap tempat waiter melihat pesanan siap, tiga hal selalu tampil dan tidak terpotong:
  **LANTAI · MEJA · NAMA**.
- Aplikasi Waiter punya daftar **Siap Antar** yang dikelompokkan per lantai, lengkap dengan item,
  station, dan lama menunggu, serta tombol **Sudah diantar**.
- Peta meja Waiter bisa dilihat per lantai.

## Bukan tujuan / anti-tujuan
- Tidak mengubah aturan serah-terima: waiter tetap hanya bisa menandai diantar setelah helper Bar/Dapur
  ACC (`HandoverRequiredError`); tiket yang dipanggil untuk waiter tertentu tetap milik waiter itu.
- Tidak membagi waiter per lantai (opsi C ditolak untuk sekarang).
- Tidak menambah bunyi baru: notifikasi "siap diantar" sudah berbunyi lewat lonceng staf
  (`ready_to_deliver`); dobel bunyi = gagal.
- Tidak mengubah alur pembayaran/kasir.

## Pendekatan (dipilih: B)
- A. Lantai di tiket cetak + papan Bar/Dapur + peta Waiter saja — kecil, tetapi waiter tetap bergantung pada
  kertas/papan di counter.
- **B. A + daftar Siap Antar di aplikasi Waiter (dipilih Owner, "Kerjakan")** — lantai, meja, dan nama ada di
  HP waiter, termasuk saat sedang di lantai lain.
- C. B + waiter per lantai — hanya cocok bila waiter dibagi per lantai; ditunda.

## Desain
1. **Satu aturan lantai** `src/lib/table-floor.ts` (murni): `floorForTable(tableLabel, floorMap?)` →
   nomor lantai atau `null` (takeaway/tanpa meja); `floorMap` dari Pengaturan → Meja, bila kosong pakai
   `defaultTableFloor`. `floorLabel(n)` → "LT 2". Server memuat peta lantai outlet dari `dining_tables`.
2. **Data**: `ProductionTicketView.floor` (papan Bar/Dapur & tiket cetak) dan tiket `/api/waiter/tickets`
   diberi `floor` (outlet akun). Notifikasi `ready_to_deliver` berjudul `LT 2 · Meja 27 · Bar siap diantar`
   dan body memuat nama tamu.
3. **Tiket cetak**: banner `>>> LT 2 · MEJA 27 <<<` (fallback lantai bawaan bila tidak dikirim).
4. **Papan Bar/Dapur**: badge lantai di kartu, warna beda Lt 1 / Lt 2 + teks (bukan warna saja).
5. **Aplikasi Waiter**:
   - Tab ketiga **Siap Antar** (badge jumlah yang sudah dipanggil). Kelompok per lantai (lantai dengan
     antaran tertua di atas), kartu: plat meja besar, nama tamu, item ringkas, station, umur sejak siap.
     Status: *Dicek Bar/Dapur* (belum ACC, tanpa tombol) → *Dipanggil — ambil* (tombol **Sudah diantar**) →
     milik waiter lain (nama, tanpa tombol). Untuk waiter yang dipanggil khusus: tanda "Untuk Anda".
   - Peta meja: pilihan **Semua · Lantai 1 · Lantai 2** (dari `row.floor`), kartu meja menampilkan nama tamu
     bill aktif bila ada.
   - Prioritas lantai & detail meja menulis lantai.

## Batasan
- Polling 6 dtk + stream produksi yang sudah ada; tanpa provider realtime baru.
- Teks uang/nama/meja tidak boleh terpotong di 390×844 dan 1366×900; target sentuh ≥ 44 px;
  hormati `prefers-reduced-motion`. Palet Garage (asphalt, chrome, merah, amber); Lt 1/Lt 2 dibedakan
  dengan label teks + aksen (amber vs chrome), bukan hijau/biru SaaS.

## Diserahkan ke pembuat
- Urutan dalam kelompok lantai: tertua siap dulu.
- Item ringkas: maks. 3 baris + "+N lainnya".
