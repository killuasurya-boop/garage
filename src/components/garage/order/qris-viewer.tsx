"use client";

// QRIS bisa diperbesar (Owner 3 Des 2026): gambar QRIS di menu digital lebih jelas, ketuk = layar penuh (latar putih,
// QR sebesar layar, nominal), tombol "Kembali" atas & bawah, tombol "Back" HP / Esc juga menutup. Opsional tombol
// "Sudah bayar? Kirim bukti" yang menutup layar penuh lalu membawa tamu ke langkah kirim bukti WhatsApp.

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Expand, MessageCircle } from "lucide-react";

const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function QrisViewer({
  src,
  total,
  onSendProof,
  sendProofLabel = "Sudah bayar? Kirim bukti ke WhatsApp",
  thumbClassName = "w-[240px]",
}: {
  src: string;
  /** Nominal yang harus dibayar (ditampilkan besar di layar penuh). */
  total?: number;
  /** Bila ada: tombol di layar penuh → tutup lalu arahkan ke langkah kirim bukti. */
  onSendProof?: () => void;
  sendProofLabel?: string;
  thumbClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  // Di dalam dialog/sheet (checkout) layar penuh dirender di tempat — portal ke body akan terkena pointer-events:none &
  // focus trap Radix. Di luar dialog (layar "Tinggal bayar") WAJIB ke body: kartu induk membuat stacking context sehingga
  // navigasi bawah menutupi layar penuh.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const pushedHistory = useRef(false);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const thumbRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    // Ditutup lewat tombol: buang entri riwayat yang kita tambahkan supaya "Back" HP berikutnya tidak menutup apa-apa.
    if (pushedHistory.current) {
      pushedHistory.current = false;
      window.history.back();
    }
    thumbRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    // Tombol Back HP menutup layar penuh, bukan meninggalkan halaman pesanan.
    try {
      window.history.pushState({ qrisViewer: true }, "");
      pushedHistory.current = true;
    } catch {
      pushedHistory.current = false;
    }
    const onPop = () => {
      pushedHistory.current = false;
      setOpen(false);
    };
    // Capture di window (sebelum document): Esc hanya menutup QRIS, tidak ikut menutup sheet checkout di belakangnya.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    backButtonRef.current?.focus();
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={thumbRef}
        type="button"
        onClick={() => {
          const insideDialog = thumbRef.current?.closest(
            '[role="dialog"], [data-slot="sheet-content"], [data-slot="dialog-content"]',
          );
          setPortalTarget(insideDialog ? null : document.body);
          setOpen(true);
        }}
        data-testid="qris-thumb"
        aria-label="Perbesar QRIS ke layar penuh"
        className={`garage-press group mx-auto block cursor-zoom-in rounded-lg bg-white p-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.35)] ${thumbClassName}`}
      >
        <Image
          src={src}
          alt="QRIS GARAGE"
          width={900}
          height={1184}
          unoptimized
          className="h-auto w-full rounded-sm object-contain [image-rendering:crisp-edges]"
        />
        <span className="mt-2 flex items-center justify-center gap-1.5 rounded-md bg-[#111] px-2 py-2 text-sm font-bold text-white">
          <Expand className="size-4" aria-hidden />
          Ketuk untuk perbesar
        </span>
      </button>

      {open
        ? withPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="QRIS layar penuh"
              data-testid="qris-fullscreen"
              className="fixed inset-0 z-[130] flex flex-col bg-white text-[#111]"
            >
              <div className="flex items-center gap-2 border-b border-black/10 px-3 pb-2 pt-[max(8px,env(safe-area-inset-top))]">
                <button
                  ref={backButtonRef}
                  type="button"
                  onClick={close}
                  data-testid="qris-back"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-black/20 px-3 text-base font-bold text-[#111] active:bg-black/5"
                >
                  <ArrowLeft className="size-5" aria-hidden />
                  Kembali
                </button>
                {typeof total === "number" ? (
                  <span className="ml-auto text-right leading-tight">
                    <span className="block text-xs font-semibold text-black/60">
                      Bayar tepat
                    </span>
                    <span className="block font-mono text-xl font-black tabular-nums">
                      {rupiah.format(total)}
                    </span>
                  </span>
                ) : null}
              </div>

              <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
                <Image
                  src={src}
                  alt="QRIS GARAGE"
                  width={900}
                  height={1184}
                  unoptimized
                  priority
                  className="h-full max-h-full w-auto max-w-full object-contain"
                />
              </div>

              <div className="grid gap-2 border-t border-black/10 px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
                <p className="text-center text-sm font-semibold text-black/70">
                  Scan dengan aplikasi bank / e-wallet, bayar nominal tepat,
                  lalu screenshot bukti bayar.
                </p>
                {onSendProof ? (
                  <button
                    type="button"
                    data-testid="qris-send-proof"
                    onClick={() => {
                      close();
                      onSendProof();
                    }}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-[#25d366] px-4 text-base font-bold text-black"
                  >
                    <MessageCircle className="size-5" aria-hidden />
                    {sendProofLabel}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={close}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-md border border-black/25 px-4 text-base font-bold text-[#111]"
                >
                  <ArrowLeft className="size-5" aria-hidden />
                  Kembali
                </button>
              </div>
            </div>,
            portalTarget,
          )
        : null}
    </>
  );
}

function withPortal(node: ReactNode, target: HTMLElement | null) {
  return target ? createPortal(node, target) : node;
}
