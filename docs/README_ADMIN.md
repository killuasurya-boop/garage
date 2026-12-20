# Garage OS — Panduan Admin

Untuk Owner, Admin, dan Manager yang mengelola sistem (bukan kasir harian).

---

## Setup Outlet Pertama Kali

1. Login sebagai **Owner / CEO**
2. Buka `/control/branches` — Outlet default sudah ada dari seed
3. Edit nama outlet, jam operasi, lokasi (untuk geofence attendance)

## Setup Staff

1. `/control/users` — Tambah staff
2. Set role + outlet
3. Kirim kredensial awal (password default = `garage12345`)
4. **Wajib**: minta staff ganti password di first-login (panel `/account/password?required=1` otomatis muncul kalau `passwordResetRequired=true`)

## Setup 2FA (Wajib untuk Owner)

1. `/control/2fa` — Scan QR di app authenticator (Google Authenticator / Authy)
2. Confirm kode 6 digit
3. **Setelah aktif, login berikutnya akan minta challenge 2FA**

> **Tips**: Setelah enable, kalau policy `securityRequire2faForOwner` aktif (default ON di production), akses ke `/control/*` di-paksa via 2FA.

## Setting yang penting

`/control/settings` — pengaturan global + per-outlet:

| Setting | Default | Pengaruh |
|---|---|---|
| `securityRequire2faForOwner` | true | Paksa 2FA Owner |
| `shiftDiscrepancyThreshold` | 50000 | Selisih kas > rupiah ini → masuk approval |
| `shiftRequireManagerSignoff` | true | Sign-off manager wajib untuk closing critical |
| `lowStockThreshold` | (per item) | Kapan stok jadi "low" |

## Backup DB

Snapshot manual:
```bash
# PGlite (dev/single-outlet)
robocopy D:\GARAGEFIX\pglite-data-running D:\backup\garage-snapshot-$(date) /E /B

# Postgres production (Neon/lainnya)
node --env-file=.env.production scripts/backup.mjs
# Hasil di backups/garage-YYYYMMDD-HHMMSS.sql
```

Restore:
```bash
psql "$DATABASE_URL" < backups/garage-YYYYMMDD-HHMMSS.sql
```

## Approval Board

`/os?module=approvals` — semua aksi sensitif yang menunggu keputusan:
- **Selisih kas closing** (otomatis dibuat saat tutup shift critical)
- **Manual discount** (kasir minta diskon di POS)
- **Refund / void order**

Approve / reject **bulk** via tombol di header. Setiap keputusan tercatat di audit log.

## Monitoring

- `/os?module=audit` — semua aksi user (immutable)
- `/control/health` — status sistem (DB, AI provider, queue)
- `/control/financial` — KPI keuangan multi-outlet
- `/control/risk` — anomaly detection AI

---

## Troubleshooting Cepat

### "BACKEND BELUM DIKONFIGURASI"
PGlite lock basi. Lihat `docs/README_TECHNICAL.md` → bagian DB Recovery.

### Kasir tidak bisa buka shift
Cek `/control/financial` apakah shift sebelumnya sudah ditutup. Cash session tidak boleh ada 2 yang `open` sekaligus per outlet.

### Order POS tidak muncul di KDS
Cek role koki/barista — KDS auto-filter station (Bar untuk Barista, Food untuk Koki).

### Login owner tapi tidak bisa akses /control
Cek role di `/control/users` — harus `Owner / CEO`. Cek juga 2FA — kalau policy on dan belum setup, akan paksa ke `/control/2fa`.

### Owner lupa password
Staf lain (termasuk Manajer) di-reset oleh Owner lewat `/control/users` → Reset Password. Manajer tidak bisa me-reset
Owner. Bila **Owner** lupa password:

1. Ada Owner lain yang masih bisa login → minta Owner itu me-reset lewat `/control/users`.
2. Tidak ada → pemulihan darurat, dijalankan **Owner sendiri** lewat SSH di VPS (folder Garage, tempat `docker-compose.yml`):
   ```bash
   docker compose run --rm migrate node_modules/.bin/tsx src/db/owner-password-reset.ts --email <email-owner>
   ```
   Ketik password baru 2× (min. 12 karakter, ketikan tidak tampil). Skrip hanya untuk akun Owner; password tidak
   pernah lewat argumen, chat, atau log.
   **Tanpa SSH (lewat GitHub):** Settings → Secrets and variables → Actions → buat secret
   `OWNER_RECOVERY_PASSWORD` (password baru, min. 12 karakter) → tab Actions → "Pemulihan Password Owner" → Run
   workflow → isi email Owner → setelah hijau, **hapus secret itu**. Hanya pemilik repo yang bisa menjalankannya;
   GitHub harus bisa SSH ke VPS (sama seperti Deploy VPS).
3. Hasil: semua sesi lama Owner keluar, login berikutnya wajib ganti password, lalu kode 2FA seperti biasa (2FA tidak
   diubah). Tercatat di Audit sebagai `user.reset_password` oleh "Pemulihan darurat (VPS)".

Jangan pernah membagikan password baru ke siapa pun (termasuk agen AI) — ketik langsung di terminal VPS.

---

Untuk operasional staff harian, lihat `docs/README_USER.md`.
Untuk troubleshooting teknis & deploy, lihat `docs/README_TECHNICAL.md`.
