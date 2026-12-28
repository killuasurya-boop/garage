"use client";

import { useEffect } from "react";
import { Sheet, SheetContent, SheetTitle, SheetClose } from "@/components/ui/sheet";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import {
  HandCoins,
  Activity,
  Bot,
  TerminalSquare,
  Banknote,
  Boxes,
  Briefcase,
  Building2,
  ChefHat,
  ChevronLeft,
  ClipboardCheck,
  Gavel,
  LayoutDashboard,
  Rocket,
  Lock,
  PiggyBank,
  ReceiptText,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Mic2,
  Calculator,
  Users,
  UserCheck,
  Users2,
  Wrench,
  X,
} from "lucide-react";
import { useDashboard } from "../store/dashboardStore";
import { GlowDot } from "../ui/GlowDot";

/** Menu Control Center (dipakai sidebar & pencarian topbar). */
export const controlNav = [
  { href: "/control", label: "Ringkasan", icon: LayoutDashboard },
  { href: "/control/decision", label: "Decision Center", icon: Gavel },
  { href: "/control/aya-solver", label: "AYA Solver", icon: Sparkles },
  { href: "/control/intelligence", label: "Living Intelligence", icon: Activity },
  { href: "/control/ai-governance", label: "AI Governance", icon: ShieldCheck },
  { href: "/control/onboarding", label: "Onboarding", icon: Rocket },
  { href: "/control/briefing", label: "Briefing", icon: Sparkles },
  { href: "/control/financial", label: "Keuangan", icon: PiggyBank },
  { href: "/control/profitmax", label: "ProfitMax", icon: ReceiptText },
  { href: "/control/cashflow", label: "Cash Flow", icon: Banknote },
  { href: "/control/cash-closing", label: "Cash Closing", icon: Lock },
  { href: "/control/sponsors", label: "Sponsor Event", icon: HandCoins },
  { href: "/control/lineup", label: "Lineup & Panitia", icon: Mic2 },
  { href: "/control/event-finance", label: "Keuangan Event", icon: Calculator },
  { href: "/control/sales", label: "Penjualan", icon: TrendingUp },
  { href: "/control/menu-engineering", label: "Menu Eng.", icon: ChefHat },
  { href: "/control/kitchen-ops", label: "Kitchen Ops", icon: ChefHat },
  { href: "/control/inventory-intel", label: "Inventory", icon: Boxes },
  { href: "/control/branches", label: "Cabang", icon: Building2 },
  { href: "/control/operations", label: "Operasional", icon: Wrench },
  { href: "/control/hr", label: "Tim", icon: Users2 },
  { href: "/control/access-approval", label: "Akses Staf", icon: UserCheck },
  { href: "/control/customers", label: "Pelanggan", icon: Users },
  { href: "/control/risk", label: "Risiko", icon: ShieldAlert },
  { href: "/control/ai-connect", label: "AI Connect", icon: Bot },
  { href: "/control/ai-command", label: "AI Command", icon: TerminalSquare },
  { href: "/control/compliance", label: "Compliance", icon: ClipboardCheck },
];

export function Sidebar() {
  const { sidebarCollapsed, toggleSidebar, mobileNavOpen, setMobileNavOpen } = useDashboard();
  const pathname = usePathname();

  useEffect(() => {
    if (!mobileNavOpen) return;
    const desktop = window.matchMedia("(min-width: 48rem)");
    const closeOnDesktop = () => {
      if (desktop.matches) setMobileNavOpen(false);
    };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [mobileNavOpen, setMobileNavOpen]);

  const links = (compact: boolean) => (
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {controlNav.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href || (item.href !== "/control" && pathname.startsWith(`${item.href}/`));
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              onClick={() => setMobileNavOpen(false)}
              title={compact ? item.label : undefined}
              className={`group relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-xs font-semibold uppercase transition ${
                active
                  ? "bg-[color-mix(in_srgb,var(--garage-red)_18%,transparent)] text-zinc-50"
                  : "text-zinc-400 hover:bg-white/5 hover:text-zinc-100"
              } ${compact ? "justify-center" : ""}`}
            >
              {active ? (
                <span className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--garage-red-bright)] shadow-[0_0_12px_color-mix(in_srgb,var(--garage-red-bright)_70%,transparent)]" />
              ) : null}
              <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#ffb1b1]" : ""}`} />
              {!compact && <span className="truncate">{item.label}</span>}
            </Link>
          );
        })}
      </nav>
  );

  return (
    <>
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent
          side="left"
          showCloseButton={false}
          aria-describedby={undefined}
          className="gap-0 bg-[var(--garage-bg-1)] text-zinc-100"
          onCloseAutoFocus={event => {
            event.preventDefault();
            document.getElementById("control-menu-trigger")?.focus();
          }}
        >
          <div className="flex items-center justify-between border-b border-white/10 p-3">
            <SheetTitle className="text-sm text-zinc-100">Menu Control Center</SheetTitle>
            <SheetClose aria-label="Tutup menu" className="grid size-11 place-items-center rounded-md hover:bg-white/10">
              <X className="size-5" />
            </SheetClose>
          </div>
          {links(false)}
        </SheetContent>
      </Sheet>
      <motion.aside
        animate={{ width: sidebarCollapsed ? 72 : 244 }}
        transition={{ type: "spring", stiffness: 240, damping: 26 }}
        className="sticky top-0 z-30 hidden h-dvh shrink-0 flex-col border-r border-white/10 bg-[var(--garage-bg-1)] md:flex"
      >
      <div className={`flex items-center gap-3 border-b border-white/10 px-4 py-4 ${sidebarCollapsed ? "justify-center px-2" : ""}`}>
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--garage-red)_22%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--garage-red)_55%,transparent)]">
          <Briefcase className="h-5 w-5 text-[#ffb1b1]" />
        </div>
        {!sidebarCollapsed && (
          <div className="min-w-0 flex-1">
            <p className="font-[var(--garage-font-display)] text-sm font-black uppercase text-zinc-50">
              GARAGE Control
            </p>
            <p className="flex items-center gap-1.5 text-[10px] uppercase text-zinc-400">
              <GlowDot tone="success" /> Live
            </p>
          </div>
        )}
      </div>
      {links(sidebarCollapsed)}
      <div className="border-t border-white/10 p-2">
        <button
          type="button"
          aria-label={sidebarCollapsed ? "Perluas navigasi" : "Ringkas navigasi"}
          onClick={toggleSidebar}
          className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-white/5 ${sidebarCollapsed ? "justify-center" : ""}`}
        >
          <ChevronLeft className={`size-4 transition ${sidebarCollapsed ? "rotate-180" : ""}`} />
          {!sidebarCollapsed && "Ringkas navigasi"}
        </button>
      </div>
      </motion.aside>
    </>
  );
}
