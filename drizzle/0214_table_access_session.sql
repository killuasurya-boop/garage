-- Menu digital V3 F2 (Owner 1 Des 2026): sesi akses meja. Kasir membuka meja (pilih lantai) → kode 6 digit untuk tamu.
-- Kolom baru saja (nullable, tanpa backfill): semua meja mulai "belum dibuka". Tidak ada data yang diubah/dihapus.
ALTER TABLE "table_sessions" ADD COLUMN "access_session_id" uuid;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "access_code" text;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "access_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "access_opened_by" text;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "access_floor" integer;