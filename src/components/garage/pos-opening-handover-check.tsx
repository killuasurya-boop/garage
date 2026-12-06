"use client";

import { AlertTriangle, CheckCircle2, KeyRound } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { OPENING_HANDOVER_REASON_MIN, openingHandoverDiff } from "@/lib/opening-cash";

const rupiah = (value: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

export type PreviousFloat = { amount: number; code: string } | null;

/** Pesan validasi sisi klien (server tetap memeriksa ulang), atau null bila boleh lanjut. */
export function openingHandoverProblem(input: {
  openingCash: number;
  previousFloat: PreviousFloat;
  reason: string;
  isKasir: boolean;
  managerPin: string;
}) {
  const diff = openingHandoverDiff(input.openingCash, input.previousFloat?.amount);
  if (diff === 0) return null;
  if (input.reason.trim().length < OPENING_HANDOVER_REASON_MIN) {
    return "Modal awal beda dengan uang yang ditinggal shift sebelumnya. Hitung ulang laci, atau tulis alasannya.";
  }
  if (input.isKasir && !/^\d{4,8}$/.test(input.managerPin)) {
    return "Modal awal beda dengan serah terima — minta PIN Manajer/Owner.";
  }
  return null;
}

/**
 * Serah terima modal (owner 6 Des 2026): modal awal dibandingkan dengan uang yang ditinggal shift sebelumnya.
 * Sama → centang hijau. Beda → wajib alasan (+ PIN Manajer/Owner untuk Kasir), tercatat insiden "Selisih serah
 * terima modal" supaya selisih tidak jatuh diam-diam ke shift ini.
 */
export function OpeningHandoverCheck({
  openingCash,
  previousFloat,
  reason,
  onReasonChange,
  isKasir,
  managerPin,
  onManagerPinChange,
  showPinField = true,
}: {
  openingCash: number | null;
  previousFloat: PreviousFloat;
  reason: string;
  onReasonChange: (value: string) => void;
  isKasir: boolean;
  managerPin: string;
  onManagerPinChange: (value: string) => void;
  /** false bila kolom PIN sudah tampil di atas (shift tambahan) — PIN yang sama dipakai. */
  showPinField?: boolean;
}) {
  if (!previousFloat || previousFloat.amount <= 0 || !openingCash) return null;
  const diff = openingHandoverDiff(openingCash, previousFloat.amount);

  if (diff === 0) {
    return (
      <p
        data-testid="opening-handover-ok"
        className="flex items-center gap-2 rounded-md border border-[#4a4a54] bg-white/[0.055] px-3 py-2 text-xs text-[#d6d6dc]"
      >
        <CheckCircle2 className="size-4 shrink-0 text-[#e7e9ee]" aria-hidden />
        Modal awal sama dengan uang yang ditinggal {previousFloat.code}.
      </p>
    );
  }

  return (
    <div
      data-testid="opening-handover-mismatch"
      className="space-y-2 rounded-lg border border-[#f5a742]/60 bg-[#f5a742]/12 p-3"
      role="status"
    >
      <p className="flex items-start gap-2 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#ffd08a]" aria-hidden />
        <span className="min-w-0">
          <span className="block font-bold text-white">
            Modal awal {diff > 0 ? "lebih" : "kurang"} {rupiah(Math.abs(diff))} dari serah terima
          </span>
          <span className="block text-xs leading-5 text-[#d6d6dc]">
            {previousFloat.code} meninggalkan {rupiah(previousFloat.amount)}, diisi {rupiah(openingCash)}. Hitung ulang laci dulu. Bila
            memang beda, tulis alasannya{isKasir ? " dan minta PIN Manajer/Owner" : ""} — tercatat sebagai insiden untuk diperiksa.
          </span>
        </span>
      </p>
      <Textarea
        value={reason}
        onChange={(event) => onReasonChange(event.target.value)}
        maxLength={200}
        rows={2}
        placeholder="Alasan, mis. Rp170.000 diambil Owner untuk belanja (ada bukti)"
        aria-label="Alasan modal awal beda"
        data-testid="opening-handover-reason"
        className="border-[#4a4a54] bg-black/25 text-sm"
      />
      {isKasir && showPinField ? (
        <div>
          <label htmlFor="opening-handover-pin" className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[#ffd08a]">
            <KeyRound className="size-3.5" aria-hidden /> PIN Manajer/Owner
          </label>
          <Input
            id="opening-handover-pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            value={managerPin}
            onChange={(event) => onManagerPinChange(event.target.value.replace(/\D/g, "").slice(0, 8))}
            className="h-11 border-[#4a4a54] bg-black/30 font-mono tracking-[0.3em]"
            data-testid="opening-handover-pin"
          />
        </div>
      ) : null}
    </div>
  );
}
