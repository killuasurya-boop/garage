"use client";

// Tahapan pesanan menu digital V3 F4 (Owner 1 Des 2026): pelanggan melihat jelas bedanya Pesanan dibuat · Bukti terkirim
// · Dicek kasir · Lunas · Sedang dibuat · Siap · Selesai, serta Ditolak vs Kedaluwarsa. Aturan murni `paymentJourney`
// (src/lib/digital-menu-v3.ts); komponen ini hanya menampilkan.

import { Check, CircleAlert } from "lucide-react";

import { paymentJourney } from "@/lib/digital-menu-v3";
import type { PublicOrderStatus } from "@/lib/garage-api-types";

export function PaymentJourney({ status }: { status: PublicOrderStatus }) {
  const journey = paymentJourney({
    orderStatus: status.orderStatus,
    kitchenStatus: status.kitchenStatus,
    proofUploaded: Boolean(status.proofUploaded),
    closedReason: status.closedReason ?? null,
    rejectionReason: status.rejectionReason ?? null,
  });

  if (journey.outcome === "closed") {
    return (
      <div className="mt-3 rounded-lg border border-garage-red/50 bg-garage-bg-2 p-3" role="status" data-testid="payment-journey">
        <p className="flex items-center gap-2 text-base font-bold text-white">
          <CircleAlert className="size-5 shrink-0 text-garage-red-bright" aria-hidden />
          {journey.headline}
        </p>
        <p className="mt-1 text-sm leading-6 text-garage-dim">{journey.detail}</p>
      </div>
    );
  }

  return (
    <div className="mt-3" data-testid="payment-journey">
      <p className="text-base font-bold text-white" role="status">
        {journey.headline}
      </p>
      <p className="mt-1 text-sm leading-6 text-garage-dim">{journey.detail}</p>
      <ol className="mt-3 grid gap-1.5" aria-label="Tahapan pesanan">
        {journey.steps.map((step) => (
          <li
            key={step.key}
            className="flex items-center gap-2.5 text-sm"
            aria-current={step.state === "current" ? "step" : undefined}
            data-state={step.state}
          >
            <span
              className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                step.state === "done"
                  ? "border-garage-success bg-garage-success/20 text-white"
                  : step.state === "current"
                    ? "border-garage-amber bg-garage-amber/20 text-white"
                    : "border-garage-line-2 text-garage-dim"
              }`}
              aria-hidden
            >
              {step.state === "done" ? <Check className="size-3.5" /> : null}
            </span>
            <span className={step.state === "todo" ? "text-garage-dim" : "font-semibold text-white"}>{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
