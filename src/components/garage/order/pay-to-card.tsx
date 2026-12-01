"use client";

// Layar hasil pesanan menu digital (Owner 1 Des 2026): tamu tetap melihat KE MANA harus membayar setelah pesanan dibuat
// — gambar QRIS, atau nomor rekening bank / DANA + tombol salin — beserta total. Data tujuan dari Pengaturan
// (`bankAccountsText`), dicocokkan dengan `paymentProvider` yang dipilih saat checkout.

import Image from "next/image";
import { useState } from "react";
import { Check, Copy } from "lucide-react";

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

export function PayToCard({
  paymentMethod,
  paymentProvider,
  bankAccountsText,
  total,
  qrisImageSrc,
}: {
  paymentMethod: string | null | undefined;
  paymentProvider: string | null | undefined;
  bankAccountsText: string | null | undefined;
  total: number;
  qrisImageSrc: string;
}) {
  const [copied, setCopied] = useState(false);
  const isQris = /qris/i.test(paymentMethod ?? "");
  const account = isQris ? null : payToAccount(paymentProvider, bankAccountsText);

  async function copyNumber(value: string) {
    try {
      await navigator.clipboard.writeText(value.replace(/\s/g, ""));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-garage-line bg-garage-bg-2/60 p-3" data-testid="pay-to-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-bold text-white">Bayar {paymentMethodLabel(paymentMethod)}</p>
        <p className="font-mono text-lg font-black tabular-nums text-white">{rupiah.format(total)}</p>
      </div>
      {isQris ? (
        <div className="mx-auto mt-3 w-[200px] rounded-md bg-white p-2">
          <Image src={qrisImageSrc} alt="QRIS GARAGE" width={220} height={220} className="aspect-square w-full rounded-sm object-contain" />
        </div>
      ) : account ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-garage-line bg-garage-bg-1 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white">{account.bank}</p>
            <p className="font-mono text-base font-bold tabular-nums text-white">{account.number}</p>
            <p className="text-sm text-garage-dim">a.n. {account.holder}</p>
          </div>
          <button
            type="button"
            onClick={() => void copyNumber(account.number)}
            className="garage-press inline-flex min-h-11 items-center gap-1.5 rounded-md border border-garage-line-2 px-3 text-sm font-bold text-white hover:bg-garage-bg-3"
          >
            {copied ? <Check className="size-4 text-[#86efac]" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {copied ? "Tersalin" : "Salin nomor"}
          </button>
        </div>
      ) : paymentProvider ? (
        <p className="mt-2 text-sm text-garage-dim">Tujuan: {paymentProvider}</p>
      ) : null}
    </div>
  );
}
