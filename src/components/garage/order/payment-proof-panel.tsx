"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, MessageCircle, Upload } from "lucide-react";

import type { CustomerOrder } from "@/lib/garage-api-types";
import { buildGarageOrderNotice, buildPaymentProofMessage, waLink } from "@/lib/whatsapp-link";

// Setelah checkout QRIS/Transfer: unggah bukti bayar lalu kirim ringkasan
// pesanan ke WhatsApp Garage (link wa.me, gratis). Berlaku untuk dine-in,
// take away, dan delivery.
export function PaymentProofPanel({
  token,
  order,
  invoiceUrl,
  garageWhatsapp,
  alreadyPaid,
}: {
  token: string;
  order: CustomerOrder;
  invoiceUrl: string | null;
  garageWhatsapp: string;
  alreadyPaid: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploaded, setUploaded] = useState(Boolean(order.paymentProofUrl));
  const [error, setError] = useState<string | null>(null);
  const [waSent, setWaSent] = useState(false);

  /** Tombol WA = bukti dikirim (Owner 1 Des 2026): dicatat tanpa menunggu supaya WhatsApp tetap langsung terbuka. */
  function markWhatsappSent() {
    if (!order.digitalMenu) return;
    setWaSent(true);
    try {
      void fetch("/api/customer/orders/proof-whatsapp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      /* abaikan: WA tetap terbuka */
    }
  }

  async function upload(file: File) {
    setUploading(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("token", token);
      body.set("file", file);
      const res = await fetch("/api/customer/orders/payment-proof", { method: "POST", body });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? "Bukti gagal diunggah. Coba lagi.");
      setUploaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bukti gagal diunggah. Coba lagi.");
    } finally {
      setUploading(false);
    }
  }

  // Menu digital V3 F4: format baku bukti bayar ke Admin (WA bukan tanda lunas).
  const waUrl = waLink(
    garageWhatsapp,
    order.digitalMenu
      ? buildPaymentProofMessage({
          orderNo: order.orderNo,
          tableLabel: order.tableLabel,
          fulfillment: order.fulfillment ?? null,
          paymentMethod: order.paymentMethod,
          paymentProvider: order.paymentProvider,
          total: order.total,
          subtotal: order.subtotal,
          service: order.service,
          tax: order.tax,
          discount: order.discount,
          createdAt: order.createdAt,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          items: order.items,
          customerNote: order.customerNote,
          invoiceUrl,
        })
      : buildGarageOrderNotice(
      {
        orderNo: order.orderNo,
        tableLabel: order.tableLabel,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        fulfillment: order.fulfillment ?? null,
        total: order.total,
        items: order.items,
        invoiceUrl,
        paymentMethod: [order.paymentMethod, order.paymentProvider].filter(Boolean).join(" · ") || null,
      },
      uploaded,
    ),
  );

  if (alreadyPaid) return null;
  const waButton = waUrl ? (
    <a
      href={waUrl}
      target="_blank"
      rel="noreferrer"
      onClick={markWhatsappSent}
      data-testid="garage-wa-notice"
      className={`garage-press inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-[#25d366] px-4 font-bold text-black ${
        order.digitalMenu ? "min-h-12 text-base" : "h-11 text-sm"
      }`}
    >
      <MessageCircle size={order.digitalMenu ? 18 : 16} />
      {order.digitalMenu ? "Kirim bukti ke WhatsApp" : "Kirim ke WA Garage"}
    </a>
  ) : null;
  const uploadButton = (
    <button
      type="button"
      onClick={() => inputRef.current?.click()}
      disabled={uploading}
      className="garage-press inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-md border border-garage-line-2 bg-garage-bg-2 px-4 text-sm font-bold text-white disabled:opacity-60"
    >
      {uploading ? (
        <Loader2 size={16} className="animate-spin" />
      ) : uploaded ? (
        <CheckCircle2 size={16} className="text-[#86efac]" />
      ) : (
        <Upload size={16} />
      )}
      {uploaded ? "Bukti terunggah · Ganti" : order.digitalMenu ? "Unggah bukti di sini (opsional)" : "Unggah bukti bayar"}
    </button>
  );
  return (
    <div className={`mt-4 rounded-xl border p-4 ${order.digitalMenu ? "border-garage-line bg-garage-bg-2/60" : "border-garage-amber/45 bg-garage-amber/[0.07]"}`} data-testid="payment-proof-panel">
      {order.digitalMenu ? (
        <p className="flex items-center gap-2 text-base font-bold text-white">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-garage-bg-3 font-mono text-sm font-bold" aria-hidden>2</span>
          Kirim bukti ke kasir
        </p>
      ) : (
        <p className="text-sm font-bold text-white">Sudah transfer / scan QRIS?</p>
      )}
      {order.digitalMenu ? (
        // Owner 1 Des 2026: satu ketukan ke WhatsApp Admin dengan detail order & pembayaran terisi otomatis.
        <>
          <p className="mt-2 text-sm leading-6 text-garage-dim">
            Pesan sudah terisi detail pesananmu. Lampirkan screenshot bukti bayar, lalu kirim.
          </p>
          <p className="mt-2 rounded-md border border-garage-amber/55 bg-garage-amber/10 px-3 py-2 text-sm font-bold leading-6 text-white" data-testid="proof-required-note">
            Wajib: tanpa bukti bayar di WhatsApp, pesanan tidak akan diproses.
          </p>
          <div className="mt-3 grid gap-2">
            {waButton}
            {uploadButton}
          </div>
          {waSent ? (
            <p role="status" className="mt-2 text-sm font-semibold text-[#86efac]" data-testid="wa-proof-sent">
              Terkirim ke WhatsApp? Kasir sedang mengecek pembayaranmu.
            </p>
          ) : null}
          <p className="mt-2 text-xs text-garage-dim">
            WhatsApp & bukti bukan tanda lunas — kasir mencocokkan transaksimu dulu, lalu pesanan dibuat.
          </p>
        </>
      ) : (
        <>
          <p className="mt-0.5 text-sm text-garage-dim">Unggah bukti bayar supaya kasir cepat mengonfirmasi, lalu kabari Garage lewat WhatsApp.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            {uploadButton}
            {waButton}
          </div>
        </>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {error ? (
        <p role="alert" className="mt-2 text-sm text-[#ffb3b3]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
