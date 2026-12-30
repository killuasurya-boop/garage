"use client";

// Garage OS — Partner Hub (staf). Tab per peran: Pesanan Mitra & Ambil dari Mitra (waiter/kasir),
// Keuangan Mitra (kasir/Owner/Manajer), Kelola Mitra (Owner/Manajer). Tanpa blur berat (DEC-17).

import { useEffect, useRef, useState } from "react";
import { useStaffPageContext } from "../use-staff-detail";
import { previousStaffEntry } from "@/lib/staff-history";
import { ArrowLeft } from "lucide-react";

import { GarageBrandLogo } from "@/components/garage/member-auth/garage-brand-logo";

import { DeskApplications } from "./desk-applications";
import { DeskFinance } from "./desk-finance";
import { DeskManage } from "./desk-manage";
import { DeskOrders } from "./desk-orders";

type TabId = "orders" | "pickup" | "finance" | "manage" | "applications";

export function PartnerHubDesk({
  role,
  initialTab,
  userId,
  userName,
  hubEnabled,
  sla,
  canHandleMoney = false,
}: {
  role: string;
  initialTab?: string;
  userId: string;
  userName: string;
  hubEnabled: boolean;
  sla: { accept: number; ready: number };
  /** Pemegang uang (kasir/Owner/Manajer): menyerahkan take away & menyelesaikan bill item ditolak. */
  canHandleMoney?: boolean;
}) {
  useStaffPageContext("/partners");
  const viewer = { userId, canHandleMoney, isManager: role === "Owner" || role === "Manajer" };
  const tabs: Array<{ id: TabId; label: string }> = [
    { id: "orders", label: "Pesanan Mitra" },
    { id: "pickup", label: "Ambil dari Mitra" },
    ...(role !== "Waiter" ? [{ id: "finance" as const, label: "Keuangan Mitra" }] : []),
    ...(role === "Owner" || role === "Manajer" ? [{ id: "manage" as const, label: "Kelola Mitra" }, { id: "applications" as const, label: "Pendaftar Mitra" }] : []),
  ];
  const [tab, setTab] = useState<TabId>(() =>
    tabs.find(item => item.id === initialTab)?.id ?? (role === "Waiter" ? "pickup" : "orders"));
  const tabList = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = tabList.current;
    const active = nav?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (nav && active) {
      const box = active.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (box.left < bounds.left) nav.scrollLeft += box.left - bounds.left;
      if (box.right > bounds.right) nav.scrollLeft += box.right - bounds.right;
    }
  }, [tab]);
  function choose(next: TabId) {
    if (next === tab) return;
    setTab(next);
    window.history.replaceState({}, "", "/partners?tab=" + next);
  }

  return (
    <main className="gos-partners min-h-dvh bg-[#0b0b0d] pb-12 text-[#f4f4f5]">
      <header className="border-b border-[#2a2a30] bg-[#111114] px-4 py-3">
        <div className="mx-auto flex max-w-7xl items-center gap-2 sm:gap-4">
          <a href={role === "Kasir" ? "/pos" : "/os"} onClick={(event) => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            if (previousStaffEntry()) {
              event.preventDefault();
              window.history.back();
            }
          }} className="inline-flex shrink-0 min-h-11 items-center gap-2 rounded-lg border border-[#3a3a42] px-3 text-sm text-[#e4e4e8] hover:bg-white/5">
            <ArrowLeft className="size-4" /> Kembali
          </a>
          <div className="w-20 shrink-0 sm:w-28">
            <GarageBrandLogo sizes="112px" />
          </div>
          <p className="ml-auto min-w-0 break-words text-right text-xs text-[#b8b8bf]">
            {userName}
            <br />
            {role}
          </p>
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-4 px-3 pt-4 sm:px-5 sm:pt-6">
        <section>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#ff5a66]">Garage OS</p>
          <h1 className="text-2xl font-black text-white sm:text-3xl">Partner Hub</h1>
          <p className="text-sm text-[#b8b8bf]">{role === "Waiter" ? "Pantau pesanan siap dan ambil dari mitra untuk diantar." : "Pantau pesanan, pengantaran, setoran dan laporan mitra."}</p>
        </section>
        {!hubEnabled ? (
          <p role="status" className="rounded-lg border border-[#f5a742]/50 bg-[#3a2a10] px-3 py-2 text-sm text-[#fde68a]">
            Partner Hub belum aktif di outlet ini. {viewer.isManager ? "Siapkan data mitra dan aktifkan lewat Pengaturan → Partner Hub." : "Hubungi Owner atau Manajer untuk mengaktifkannya."}
          </p>
        ) : null}
        <nav ref={tabList} className="garage-scroll flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain pb-1" role="tablist" aria-label="Menu Partner Hub">
          {tabs.map((t, index) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={"partner-tab-" + t.id}
              aria-selected={tab === t.id}
              aria-controls="partner-content"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => choose(t.id)}
              onKeyDown={(event) => {
                const target = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
                  : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
                  : event.key === "ArrowRight" ? (index + 1) % tabs.length : -1;
                if (target < 0) return;
                event.preventDefault();
                const next = tabs[target].id;
                choose(next);
                document.getElementById("partner-tab-" + next)?.focus({ preventScroll: true });
              }}
              className={`focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white min-h-11 shrink-0 rounded-lg border px-4 text-sm font-bold transition-colors ${tab === t.id ? "border-[var(--gos-brand-primary)] bg-[var(--gos-brand-primary)] text-white" : "border-[#3a3a42] bg-white/[0.04] text-[#e4e4e8] hover:bg-white/10"}`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0" id="partner-content" role="tabpanel" aria-labelledby={"partner-tab-" + tab}>
          {tab === "orders" ? <DeskOrders mode="monitor" slaWarnMinutes={sla.accept} readyWarnMinutes={sla.ready} viewer={viewer} /> : null}
          {tab === "pickup" ? <DeskOrders mode="pickup" slaWarnMinutes={sla.accept} readyWarnMinutes={sla.ready} viewer={viewer} /> : null}
          {tab === "finance" ? <DeskFinance role={role} userId={userId} /> : null}
          {tab === "manage" ? <DeskManage role={role} /> : null}
          {tab === "applications" ? <DeskApplications role={role} /> : null}
        </div>
      </div>
    </main>
  );
}
