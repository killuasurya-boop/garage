# Warna POS: 3 lapis pemetaan (U9, 25 Nov 2026)

Owner memilih **versi aman**: tampilan POS tidak diubah. Yang dipasang hanya pengaman (tes penjaga dan harness
piksel) dan dokumen ini. Penggantian massal kelas warna ditunda sampai bisa dibuktikan aman per preset.

## Kenapa warna POS rumit

Komponen POS lama ditulis untuk tema gelap dengan kelas hex Tailwind, misalnya `bg-[#111116]`, `border-[#34343c]`,
`text-[#b8b8bf]` dan `text-white`. Warna akhirnya ditentukan tiga lapis selector substring `[class*="…"]` yang
bertumpuk. Semua lapis memakai `!important`.

| Lapis | Berlaku saat | Lokasi | Isi |
|---|---|---|---|
| 1. Preset tema OS | Selalu: `.garage-shell[data-garage-preset]`, juga di Garage Dark | `src/app/globals.css` ±1715–1840 | Border dan latar gelap → `--garage-line`, `--garage-bg-1` milik preset OS (Pengaturan → tema) |
| 2. Tema kasir lama | `.garage-shell[data-cashier-theme] …`; sebagian juga `:not(garage-default)` | `src/app/globals.css` ±990–1330 | Teks abu → `--cashier-muted`, teks putih di tombol merah, dll. |
| 3. Remap POS V6 | Tema kasir ≠ `garage-default` (Signature, Clear, Warm Coffee, Focus Blue) | `src/components/garage/pos/pos-v6.css` ±715–756 dan 958–1030 | Latar, border dan teks hex → token `--pos-*` per tema (`globals.css` ±401–770) |

Akibatnya, satu kelas hex bisa tampil berbeda menurut kombinasi **preset OS × tema kasir**. Hasilnya juga bisa salah
kalau sebuah kelas hex tidak ada di daftar salah satu lapis. Misalnya kelas hex baru bisa membuat teks putih tampil
di atas latar putih pada tema terang.

## Aturan untuk kode baru (wajib)

- **Warna baru di file POS memakai token `--pos-*`, bukan hex.** Contoh: `bg-[var(--pos-surface)]`,
  `text-[var(--pos-text)]`, `text-[var(--pos-muted)]`, `border-[var(--pos-border)]`, `bg-[var(--pos-accent)]`. Daftar
  token ada di `globals.css`; kontras AA-nya dites di `pos-v6.test.ts`.
- Penjaga: `src/components/garage/pos/pos-color-classes.test.ts` menghitung kelas warna hex per file POS.
  - Jumlahnya **tidak boleh naik**. File POS baru wajib 0, kecuali file hasil pecah `pos-view.tsx` yang memindah kelas lama
    apa adanya. Baseline file asal harus turun sebanyak yang dipindah, dan `TOTAL_CAP` (jumlah semua baseline) hanya boleh
    turun.
  - Kalau angkanya turun karena migrasi, perbarui `BASELINE` di tes itu.
- Status bermakna (lunas = hijau, habis/bahaya = merah, peringatan = amber) memakai token `--pos-success`,
  `--pos-accent`, `--pos-warning`.

## Harness piksel (bukti "tampilan tidak berubah")

`e2e/pos-theme-visual.spec.ts` memotret 6 layar di 5 tema kasir, jadi 30 gambar. Layarnya: katalog + keranjang,
dialog Bayar, Belum Bayar, Meja, Riwayat Struk, dan katalog HP 390. Saat memotret, jam dibekukan, sedangkan maskot
AYA dan indikator dev disembunyikan. Dua run tanpa perubahan kode menghasilkan **0 piksel beda**.

```bash
# folder di luar .e2e-data (server E2E menghapus .e2e-data tiap start)
POS_VISUAL_DIR=/tmp/pos-visual/before npx playwright test e2e/pos-theme-visual.spec.ts --project=desktop-1366 --trace off
# … ubah kode …
POS_VISUAL_DIR=/tmp/pos-visual/after npx playwright test e2e/pos-theme-visual.spec.ts --project=desktop-1366 --trace off
node scripts/pos-visual-diff.mjs /tmp/pos-visual/before /tmp/pos-visual/after   # gambar diff → /tmp/pos-visual/after/_diff
```

Batasan harness: harness hanya memakai preset OS bawaan (default akun seed). Preset OS lain dan dialog dari
komponen bersama (Kas Keluar/Masuk, Tutup Shift, laporan) belum dipotret.

## Rencana migrasi bertahap

1. Untuk tiap peran warna, buat token yang nilai gelapnya sama dengan hex asli dan nilai terangnya sama dengan target
   remap sekarang. Contoh: `--pos-l-line` (#34343c), `--pos-l-panel-deep` (#111116), `--pos-l-dim` (#b8b8bf).
2. Migrasi satu file kecil per PR, dimulai dari `pos-quick-retail.tsx` (25) dan `pos-event-bundles.tsx` (39).
   Kerjakan latar solid, border dan teks abu lebih dulu. `text-white`, warna aksen dan kelas ber-opacity punya
   pengecualian konteks, jadi digarap paling akhir.
3. Setiap PR wajib membawa harness piksel 5 tema dengan 0 selisih. Tambahkan pemotretan dengan minimal satu preset OS
   terang, lalu turunkan `BASELINE` di tes penjaga.
4. Hapus kelas dari daftar remap lapis 3 hanya setelah kelas itu tidak dipakai lagi di file POS **dan** komponen
   bersama.

## Tahap 1 selesai: `pos-quick-retail.tsx` (Des 2026, 25 → 16 kelas hex)

- Token peran ada di akhir `pos-v6.css`, pada elemen ber-`data-cashier-theme-scope` (dan `:root` untuk dialog tanpa scope,
  mis. Owner/Manajer di luar mode kiosk). Nilai bawaan (gelap) sama dengan
  hex asli. Untuk tema selain `garage-default`, nilainya sama dengan hasil remap lapis 3:
  - `--pos-l-amber` (#f5a742 → `--pos-warning`)
  - `--pos-l-amber-soft` (#ffd08a → `--pos-warning`)
  - `--pos-l-line` (#34343c → `--pos-border`)
  - `--pos-l-soft` (#d0d0d6 → `--pos-text-2`)
  - `--pos-l-faint` (#6b6b75 → `--pos-muted`)
- Dialog POS di-portal ke `body`, jadi berada di luar `.garage-shell`. Akibatnya preset OS (lapis 1) tidak berlaku di
  dalam dialog, dan yang menentukan warnanya hanya `data-cashier-theme-scope`. Token dialog cukup mengikuti scope itu.
  Elemen di permukaan POS (di dalam `.garage-shell`, mis. tombol pembuka) masih terkena preset OS, jadi **belum**
  dimigrasi.
- Ada dua kelas yang sengaja tetap hex karena aturan konteks lain menimpa kelas utilitas biasa. Remap lama memakai
  `!important`, token tidak:
  - bintang di tab Favorit aktif (`.pos-v6-qr-tab[data-active] svg { color: currentColor !important }`)
  - teks pesan error di kotak merah `bg-[#d11a2a]/14`
- Kelas yang juga tetap hex: badge solid `bg-[#d11a2a] text-white` / `bg-[#f5a742] text-black` (dikecualikan dari
  remap `text-white`), kelas ber-opacity, dan `DialogContent` (ditimpa `.pos-v6-qr`).
- Bukti: harness 5 tema, layar `07-penjualan-langsung` 0 piksel beda. Keadaan yang tidak dipotret (pesan error, kosong,
  catatan) dicek dengan probe warna terhitung kelas lama vs baru di dalam dialog untuk 5 tema; hasilnya identik.
- `pos-color-classes.test.ts` juga memastikan setiap `--pos-l-*` yang dipakai file POS terdefinisi untuk gelap dan
  terang.

## Tahap 2 selesai: `pos-event-bundles.tsx` (Des 2026, 39 → 21 kelas hex)

- Dialog Paket Event tidak memakai `data-cashier-theme-scope`, jadi di semua tema tampil gelap (hex mentah). Token baru
  untuk dialog ini mengambil nilai `:root`, yaitu hex asli, sehingga tampilannya identik. Nilai untuk tema terang
  disamakan dengan target remap lapis 3; nilai itu baru berlaku bila suatu saat dialog ini diberi scope tema
  (keputusan tampilan Owner, belum dilakukan).
- Token baru:
  - `--pos-l-line-soft` (#3a3a42) dan `--pos-l-line-strong` (#4a4a54), keduanya → `--pos-border`
  - `--pos-l-panel` (#18181f) dan `--pos-l-panel-raised` (#25252d), keduanya → `--pos-surface-muted`
  - `--pos-l-text-soft` (#d4d4d8), `--pos-l-text-light` (#e4e4e7) dan `--pos-l-text-quiet` (#c8c8cc), ketiganya →
    `--pos-text-2`
- Kelas yang tetap hex:
  - `text-white`
  - kelas ber-opacity
  - badge solid `bg-[#f5a742] text-black`
  - kelas tombol pembuka (di permukaan POS, terkena preset OS)
  - `#e5e2dc` dan `#ffd6d6`, karena keduanya tidak punya target remap lapis 3
- Bukti: dialog ini butuh data event aktif, jadi tidak dipotret harness. Gantinya, warna terhitung kelas lama dan baru
  dibandingkan di dalam `[data-slot="dialog-content"]` tanpa scope (konteks yang sama dengan portal dialog) untuk
  5 tema; hasilnya identik. Harness 5 tema untuk layar lain juga tetap 0 beda.
