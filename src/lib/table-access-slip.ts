// Slip kode meja untuk tamu — menu digital V3 F4 (Owner 1 Des 2026). Dicetak kasir setelah "Buka sesi meja" lalu diberikan
// ke tamu: Meja + Lantai, KODE 6 angka (spasi antar angka supaya mudah dibaca), langkah memesan. Murni (tanpa printer).
import { createLayout, type ReceiptLayoutOptions } from "@/lib/receipt-layout";

export type TableAccessSlipInput = {
  tableLabel: string;
  floorLabel: string;
  code: string;
  brandName?: string | null;
  expiresAt?: string | null;
};

export function buildTableAccessSlip(input: TableAccessSlipInput, options: ReceiptLayoutOptions = {}) {
  const layout = createLayout(options);
  layout.center((input.brandName || "GARAGE COFFEE").toUpperCase());
  layout.banner("KODE MEJA");
  layout.center(`${input.tableLabel} - ${input.floorLabel}`);
  layout.blank();
  layout.center(input.code.split("").join(" "));
  layout.blank();
  layout.divider();
  layout.text("1. Scan QR menu di meja/kasir");
  layout.text("2. Pilih Makan di Tempat");
  layout.text(`3. Isi nomor meja ${input.tableLabel.replace(/\D/g, "") || input.tableLabel} + kode di atas`);
  layout.text("4. Bayar QRIS/Transfer, kirim bukti");
  layout.divider();
  layout.center("Teman semeja pakai kode yang sama.");
  layout.center("Berlaku sampai meja dikosongkan.");
  if (input.expiresAt) {
    const time = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(
      new Date(input.expiresAt),
    );
    layout.center(`Paling lama sampai ${time} WIB.`);
  }
  layout.center("Jangan bagikan ke orang lain.");
  layout.blank();
  return layout.output();
}
