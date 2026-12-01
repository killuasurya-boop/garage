-- Menu digital V3 F3 (Owner 1 Des 2026): kunci referensi transaksi yang sudah melunasi + index unik parsial (hanya
-- pembayaran captured). Kolom baru tanpa backfill, jadi data lama (termasuk referensi lama yang mungkin dobel) tidak disentuh.
ALTER TABLE "payments" ADD COLUMN "reference_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_captured_reference_key_idx" ON "payments" USING btree ("reference_key") WHERE "payments"."status" = 'captured' and "payments"."reference_key" is not null;