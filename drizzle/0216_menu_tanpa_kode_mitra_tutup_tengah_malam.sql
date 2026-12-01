-- Owner 1 Des 2026: menu digital TANPA kode meja dari kasir (tamu memilih meja sendiri saat checkout) dan produk mitra
-- tutup otomatis jam 00.00 WIB. Hanya dua kunci app_settings yang diubah (nilai tersimpan); default kode ikut diubah.
-- Tidak ada data transaksi yang disentuh. Owner tetap bisa mengubah keduanya di Pengaturan.
UPDATE "app_settings" SET "value_json" = 'false'::jsonb, "updated_at" = now() WHERE "key" = 'tableAccessRequired';--> statement-breakpoint
UPDATE "app_settings" SET "value_json" = '"00:00"'::jsonb, "updated_at" = now() WHERE "key" = 'partnerServiceClose' AND "value_json" <> '""'::jsonb;
