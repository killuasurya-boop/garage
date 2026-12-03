"use client";

// Layar hasil pesanan menu digital (Owner 1 Des 2026): tamu tetap melihat KE MANA harus membayar setelah pesanan dibuat
// — gambar QRIS, atau nomor rekening bank / DANA + tombol salin — beserta total. Data tujuan dari Pengaturan
// (`bankAccountsText`), dicocokkan dengan `paymentProvider` yang dipilih saat checkout.

import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { QrisViewer } from "@/components/garage/order/qris-viewer";
import { parseBankAccounts, type BankAccount } from "@/lib/bank-accounts";

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });

/** Akun tujuan yang dipilih saat checkout ("DANA 0813…" / "BNI 2114…"); null bila tidak ketemu. */
export function payToAccount(paymentProvider: string | null | undefined, bankAccountsText: string | null | undefined): BankAccount | null {
  const provider = (paymentProvider ?? "").trim().toUpperCase();
  if (!provider) return null;
  return parseBankAccounts(bankAccountsText).find((account) => provider === `${account.bank} ${account.number}`.toUpperCase()) ?? null;
}

export function paymentMethodLabel(method: string | null | undefined) {
  if (!method) return "-";
  if (/e-?wallet|dana/i.test(method)) return "DANA";
  if (/transfer/i.test(method)) return "Transfer bank";
  return method;
}

/** Tombol "Salin nomor" (rekening / DANA). Gagal menyalin = diam (nomor tetap terlihat untuk diketik). */
export function CopyNumberButton({ value, label = "Salin" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value.replace(/\s/g, ""));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={copied ? "Nomor tersalin" : `${label} nomor ${value}`}
      className="garage-press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-garage-line-2 px-3 text-sm font-bold text-white hover:bg-garage-bg-3"
    >
      {copied ? <Check className="size-4 text-[#86efac]" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? "Tersalin" : label}
    </button>
  );
}

export function PayToCard({
  paymentMethod,
  paymentProvider,
  bankAccountsText,
  total,
  qrisImageSrc,
  onSendProof,
}: {
  paymentMethod: string | null | undefined;
  paymentProvider: string | null | undefined;
  bankAccountsText: string | null | undefined;
  total: number;
  qrisImageSrc: string;
  /** Tombol di QRIS layar penuh: buka WhatsApp kirim bukti (pesan detail terisi otomatis). */
  onSendProof?: () => void;
}) {
  const isQris = /qris/i.test(paymentMethod ?? "");
  const account = isQris ? null : payToAccount(paymentProvider, bankAccountsText);

  return (
    <div className="mt-4 rounded-xl border border-garage-line bg-garage-bg-2/60 p-4" data-testid="pay-to-card">
      {/* Arah A (Owner 2 Des 2026): langkah 1 dari 2 setelah pesan. */}
      <p className="flex items-center gap-2 text-base font-bold text-white">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-garage-red font-mono text-sm font-bold" aria-hidden>1</span>
        Bayar lewat {paymentMethodLabel(paymentMethod)}
      </p>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-garage-line pb-3">
        <span className="text-sm text-garage-dim">Nominal tepat</span>
        <span className="font-mono text-2xl font-black tabular-nums text-white">{rupiah.format(total)}</span>
      </div>
      {isQris ? (
        <div className="mt-3">
          <QrisViewer src={qrisImageSrc} total={total} onSendProof={onSendProof} thumbClassName="w-full max-w-[280px]" />
        </div>
      ) : account ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-garage-line bg-garage-bg-1 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white">{account.bank}</p>
            <p className="font-mono text-base font-bold tabular-nums text-white">{account.number}</p>
            <p className="text-sm text-garage-dim">a.n. {account.holder}</p>
          </div>
          <CopyNumberButton value={account.number} label="Salin nomor" />
        </div>
      ) : paymentProvider ? (
        <p className="mt-2 text-sm text-garage-dim">Tujuan: {paymentProvider}</p>
      ) : null}
    </div>
  );
}
