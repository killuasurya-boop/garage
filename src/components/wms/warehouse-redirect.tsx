"use client";

import { useEffect } from "react";

// Modul "Produk & Gudang" lama digantikan GARAGE WMS (route /warehouse, shell
// sendiri). Saat modul inventory dibuka di Garage OS, arahkan ke WMS.
export function WarehouseRedirect() {
  useEffect(() => {
    window.location.replace("/warehouse");
  }, []);
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
      <span className="size-8 animate-spin rounded-full border-2 border-[#d11a2a] border-t-transparent" />
      <p className="text-sm text-[#b8b8bf]">Membuka GARAGE WMS (Gudang)…</p>
      <a href="/warehouse" className="text-xs font-semibold text-[#f5a742] underline">
        Klik di sini bila tidak otomatis
      </a>
    </div>
  );
}

// Partner Hub punya halaman sendiri (/partners). Dibuka dari sidebar Garage OS.
export function PartnerHubRedirect() {
  useEffect(() => {
    window.location.replace("/partners?tab=manage");
  }, []);
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
      <span className="size-8 animate-spin rounded-full border-2 border-[#d11a2a] border-t-transparent" />
      <p className="text-sm text-[#b8b8bf]">Membuka Partner Hub (Mitra)…</p>
      <a href="/partners?tab=manage" className="text-xs font-semibold text-[#f5a742] underline">
        Klik di sini bila tidak otomatis
      </a>
    </div>
  );
}
