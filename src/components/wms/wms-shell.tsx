"use client";

import { announceStaffChange } from "@/lib/staff-context";
import { previousStaffEntry } from "@/lib/staff-history";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Bell,
  BookOpen,
  ChefHat,
  ChevronDown,
  ClipboardCheck,
  Clock,
  Coffee,
  Command,
  FileBarChart,
  FileText,
  Factory,
  Fingerprint,
  Layers,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Package,
  PanelLeft,
  ScanLine,
  Settings,
  ShoppingCart,
  Sliders,
  Sparkles,
  Tags,
  Thermometer,
  Trash2,
  TrendingUp,
  Truck,
  Wallet,
} from "lucide-react";

import type { WmsNotification, WmsWarehouse, WmsWarehouseSummary } from "@/lib/wms-types";
import type { Role } from "@/lib/garage-data";
import { canAccessModule } from "@/lib/role-access";
import { authClient } from "@/lib/auth-client";
import { releasePushSubscriptionOnSignOut } from "@/lib/push-client";
import { garageApi } from "@/lib/api-client";
import { WmsCommandPalette, useWmsCommandPalette } from "@/components/wms/wms-command-palette";
import { WmsNotificationsDrawer } from "@/components/wms/wms-notifications-drawer";

// Shell desain GARAGE WMS (README §5/§8). Tema light di-scope di sini; tidak
// memakai token gelap Garage OS. Sidebar graphite collapsible, header 60px.

type NavItem = { label: string; href?: string; icon: typeof Package; soon?: boolean; managementOnly?: boolean };
type NavGroup = { title: string; items: NavItem[] };

const NAV: NavGroup[] = [
  {
    title: "Main",
    items: [
      { label: "Dashboard", href: "/warehouse", icon: LayoutDashboard },
      { label: "Closing Stock", href: "/warehouse/closing", icon: ClipboardCheck },
      { label: "Permintaan Bahan", href: "/warehouse/requests", icon: ListChecks },
      { label: "Permintaan Bar/Dapur", href: "/warehouse/material-requests", icon: Truck },
      { label: "Persiapan Besok", href: "/warehouse/preparation", icon: Layers },
      { label: "Pembelian", href: "/warehouse/purchasing", icon: ShoppingCart },
      { label: "Purchase Order", href: "/warehouse/purchase-orders", icon: FileText, managementOnly: true },
      { label: "Inventory", href: "/warehouse/inventory", icon: Package },
      { label: "Scan Barcode", href: "/warehouse/scan", icon: ScanLine },
      { label: "Receiving", href: "/warehouse/receiving", icon: Truck, managementOnly: true },
      { label: "Transfer Stok", href: "/warehouse/transfer", icon: ArrowLeftRight, managementOnly: true },
    ],
  },
  {
    title: "Operations",
    items: [
      { label: "Internal Order", href: "/warehouse/internal-order", icon: ShoppingCart },
      { label: "Kitchen", href: "/warehouse/kitchen", icon: ChefHat },
      { label: "Bar", href: "/warehouse/bar", icon: Coffee },
      { label: "Recipe", href: "/warehouse/recipe", icon: BookOpen },
      { label: "Production", href: "/warehouse/production", icon: Factory, managementOnly: true },
    ],
  },
  {
    title: "Control",
    items: [
      { label: "Stock Opname", href: "/warehouse/opname", icon: ClipboardCheck },
      { label: "Checklist", href: "/warehouse/checklist", icon: ListChecks },
      { label: "Waste", href: "/warehouse/waste", icon: Trash2 },
      { label: "Adjustment", href: "/warehouse/adjustment", icon: Sliders, managementOnly: true },
      { label: "Riwayat", href: "/warehouse/activity-log", icon: Clock },
      { label: "Laporan", href: "/warehouse/reports", icon: FileBarChart },
      { label: "Keuangan & HPP", href: "/warehouse/keuangan", icon: Wallet, managementOnly: true },
    ],
  },
  {
    title: "Smart 2026",
    items: [
      { label: "Smart Reorder", href: "/warehouse/reorder", icon: Sparkles, managementOnly: true },
      { label: "Cold Chain", href: "/warehouse/cold-chain", icon: Thermometer },
      { label: "Owner Analytics", href: "/warehouse/analytics", icon: TrendingUp, managementOnly: true },
    ],
  },
  {
    title: "System",
    items: [
      { label: "Master Data", href: "/warehouse/master", icon: Tags, managementOnly: true },
      { label: "Settings", href: "/warehouse/settings", icon: Settings, managementOnly: true },
    ],
  },
];

export function WmsShell({
  user,
  warehouses,
  children,
}: {
  user: { name: string; role: string };
  warehouses: WmsWarehouse[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const mobileExpanded = isMobile && !collapsed;
  const palette = useWmsCommandPalette();
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifCount, setNotifCount] = useState(0);
  const [summary, setSummary] = useState<Record<string, WmsWarehouseSummary>>({});
  const [signingOut, setSigningOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  // Absen kelas satu juga di shell WMS (NAV_ACTION_AUDIT §1.3) untuk role staff gudang.
  const canAbsen = canAccessModule(user.role as Role, "absensi-v2");
  // Kasir/Barista/Koki: menu yang hanya bisa dipakai Owner/Manajer disembunyikan
  // (dulu tampil lalu 403).
  const isManagement = user.role === "Owner" || user.role === "Manajer";
  const visibleNav = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => isManagement || !item.managementOnly),
  })).filter((group) => group.items.length > 0);

  async function handleSignOut() {
    if (signingOut) return;
    setLogoutFailed(false);
    setSigningOut(true);
    try {
      // V2: lepas push perangkat ini selagi sesi masih sah (perangkat bersama).
      await releasePushSubscriptionOnSignOut();
      const result = await authClient.signOut();
      if (result.error) throw new Error("Logout failed");
      announceStaffChange();
      window.location.replace("/login");
    } catch {
      setSigningOut(false);
      setLogoutFailed(true);
    }
  }

  // Collapse on mobile navigation and when a desktop window enters mobile.
  // Expanding manually on mobile opens an overlay, never squeezes the content.
  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const collapseOnMobile = () => {
      setIsMobile(media.matches);
      if (media.matches) setCollapsed(true);
    };
    collapseOnMobile();
    media.addEventListener("change", collapseOnMobile);
    return () => media.removeEventListener("change", collapseOnMobile);
  }, [pathname]);

  useEffect(() => {
    if (!mobileExpanded) return;
    const sidebar = sidebarRef.current;
    const toggle = toggleRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const controls = () => Array.from(sidebar?.querySelectorAll<HTMLElement>('a[href],button:not([disabled])') ?? []);
    controls()[0]?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setCollapsed(true); }
      if (event.key !== "Tab") return;
      const elements = controls();
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      toggle?.focus();
    };
  }, [mobileExpanded]);

  useEffect(() => {
    let alive = true;
    void garageApi.get<WmsNotification[]>("/api/wms/notifications").then((d) => {
      if (alive) setNotifCount(d.length);
    }).catch(() => {});
    void garageApi.get<WmsWarehouseSummary[]>("/api/wms/warehouses/summary").then((rows) => {
      if (alive) setSummary(Object.fromEntries(rows.map((r) => [r.warehouseId, r])));
    }).catch(() => {});
    return () => { alive = false; };
  }, [pathname]);
  // Gudang aktif dari URL (?wh=), fallback ke gudang utama. Dibagikan ke halaman
  // lewat URL param supaya stok yang ditampilkan ikut gudang terpilih.
  const defaultWh = warehouses.find((w) => w.isPrimary)?.id ?? warehouses[0]?.id ?? "";
  const activeWh = searchParams.get("wh") ?? defaultWh;
  const isAll = activeWh === "all";
  const [whOpen, setWhOpen] = useState(false);
  const wh = warehouses.find((w) => w.id === activeWh);
  const totalAll = Object.values(summary).reduce(
    (a, s) => ({ items: a.items + s.items, low: a.low + s.low, empty: a.empty + s.empty }),
    { items: 0, low: 0, empty: 0 },
  );

  function selectWarehouse(id: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("wh", id);
    router.push(`${pathname}?${params.toString()}`);
    setWhOpen(false);
  }

  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div
      style={{ fontFamily: "var(--font-wms-sans), Inter, system-ui, sans-serif" }}
      className="gos-warehouse flex h-dvh min-h-0 w-full min-w-0 bg-[#F8F9FB] text-[#111111]"
    >
      {!collapsed && (
        <button type="button" onClick={() => setCollapsed(true)}
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          aria-label="Tutup navigasi gudang" />
      )}
      {/* Sidebar */}
      <aside id="wms-navigation" ref={sidebarRef}
        role={mobileExpanded ? "dialog" : undefined}
        aria-modal={mobileExpanded || undefined}
        aria-label="Navigasi gudang"
        className={`${collapsed ? "relative" : "fixed inset-y-0 left-0 z-40 md:relative md:inset-auto md:z-auto"} ${isMobile && collapsed ? "hidden" : "flex"} h-dvh shrink-0 flex-col bg-[#2F3136] text-white transition-[width] duration-300 motion-reduce:transition-none`}
        style={{ width: collapsed ? 64 : 240, transitionTimingFunction: "cubic-bezier(.22,1,.36,1)" }}
      >
        <div className="absolute inset-x-0 top-0 h-1 bg-[#C8102E]" />
        {/* Logo */}
        <div className="flex h-[60px] items-center gap-2 px-4">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-[#C8102E] text-sm font-extrabold">
            G
          </span>
          {!collapsed && (
            <span className="leading-tight">
              <span className="block text-sm font-extrabold tracking-wide">GARAGE</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-white/55">
                WMS · Back Office
              </span>
            </span>
          )}
        </div>

        {mobileExpanded && <button type="button" onClick={() => setCollapsed(true)}
          className="mx-2 mb-2 flex min-h-11 items-center gap-2 rounded-md px-3 text-sm text-white hover:bg-white/10">
          <ArrowLeft className="size-4" /> Tutup navigasi
        </button>}
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [scrollbar-width:thin]">
          {visibleNav.map((group) => (
            <div key={group.title} className="mb-3">
              {!collapsed && (
                <p className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-white/35">
                  {group.title}
                </p>
              )}
              {group.items.map((item) => {
                const active = item.href && pathname === item.href;
                const Icon = item.icon;
                const inner = (
                  <span
                    className={`group relative flex items-center gap-3 rounded-md px-2.5 py-2 text-[13px] font-medium transition ${
                      active
                        ? "bg-[rgba(200,16,46,0.14)] text-white"
                        : item.soon
                          ? "text-white/35"
                          : "text-white/75 hover:bg-white/5 hover:text-white"
                    }`}
                    title={collapsed ? item.label : item.soon ? "Fase berikutnya" : undefined}
                  >
                    {active && <span className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-[#C8102E]" />}
                    <Icon className="size-[18px] shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && item.soon && (
                      <span className="ml-auto rounded-full bg-white/10 px-1.5 py-px text-[9px] font-semibold text-[var(--gos-text-muted)]">
                        soon
                      </span>
                    )}
                  </span>
                );
                return item.href ? (
                  <Link key={item.label} href={item.href} aria-label={item.label} aria-current={active ? "page" : undefined}>
                    {inner}
                  </Link>
                ) : (
                  <div key={item.label} className="cursor-not-allowed">
                    {inner}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Profil bawah */}
        <div className="border-t border-white/10 p-2">
          <div className="flex items-center gap-2 rounded-md px-2 py-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#C8102E] text-xs font-bold">
              {initials || "U"}
            </span>
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{user.name}</span>
                <span className="block truncate text-[10px] text-white/45">{user.role}</span>
              </span>
            )}
          </div>
        </div>
      </aside>

      {/* Kanan: header + content */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={mobileExpanded}>
        <header className="flex min-h-[60px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E8E8E8] bg-white px-2 py-2 shadow-sm sm:h-[60px] sm:flex-nowrap sm:gap-3 sm:px-4 sm:py-0">
          <div className="flex min-w-0 basis-full items-center gap-2 sm:basis-auto sm:flex-1 sm:gap-3">
            <button
              type="button"
              ref={toggleRef}
              onClick={() => setCollapsed((v) => !v)}
              className="grid size-11 shrink-0 place-items-center rounded-md text-[#6B7280] hover:bg-[#F8F9FB]"
              aria-label="Toggle sidebar"
              aria-controls="wms-navigation"
              aria-expanded={!collapsed}
            >
              {collapsed ? <Menu className="size-5" /> : <PanelLeft className="size-5" />}
            </button>
            <div className="min-w-0">
              <p className="truncate text-[11px] text-[#6B7280]">WMS · {isAll ? "Semua ruang" : wh?.name ?? "Gudang"}</p>
              <p className="truncate text-[15px] font-bold leading-tight text-[#111111]">
                {pageTitle(pathname)}
              </p>
            </div>
          </div>

          <div className="relative flex w-full min-w-0 items-center gap-1 sm:w-auto sm:gap-2">
            {/* Kembali ke Garage OS (keluar dari sub-app WMS) */}
            <Link
              href="/os"
              onClick={(event) => {
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                if (previousStaffEntry()) {
                  event.preventDefault();
                  window.history.back();
                }
              }}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#E8E8E8] bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#111111] hover:bg-[#F8F9FB]"
              title="Kembali ke Garage OS"
              aria-label="Kembali ke Garage OS"
            >
              <ArrowLeft className="size-3.5 text-[#C8102E]" />
              <span className="hidden xl:inline">Garage OS</span>
            </Link>
            {/* Absen kelas satu (staff gudang) */}
            {canAbsen && (
              <Link
                href="/absen"
                className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#FEF3C7] px-2.5 py-1.5 text-[12px] font-semibold text-[#B45309] hover:bg-[#FDE68A]"
                title="Absen kehadiran"
                aria-label="Absen kehadiran"
              >
                <Fingerprint className="size-3.5" />
                <span className="hidden xl:inline">Absen</span>
              </Link>
            )}
            {/* Warehouse selector */}
            <div className="static min-w-0 flex-1 sm:relative sm:max-w-[18rem] sm:flex-initial">
              <button
                type="button"
                aria-label="Pilih gudang"
                aria-expanded={whOpen}
                onClick={() => setWhOpen((v) => !v)}
                className="flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-full border border-[#E8E8E8] bg-white px-2 py-1.5 text-[12px] font-semibold text-[#111111] hover:bg-[#F8F9FB] sm:px-3"
              >
                <span className="size-2 rounded-full bg-[#C8102E]" />
                <span className="truncate">{isAll ? "Semua ruang" : wh ? `${wh.code} · ${wh.name}` : "Pilih gudang"}</span>
                <ChevronDown className="size-3.5 text-[#6B7280]" />
              </button>
              {whOpen && (
                <div className="absolute right-0 top-full z-20 mt-1 w-72 max-w-[calc(100vw-5rem)] rounded-lg border border-[#E8E8E8] bg-white py-1 shadow-lg">
                  {/* Agregat semua ruang */}
                  <button
                    type="button"
                    onClick={() => selectWarehouse("all")}
                    className={`flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F8F9FB] ${
                      isAll ? "bg-[#FDF1F3]" : ""
                    }`}
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-[#111111] text-white">
                      <Layers className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[12.5px] font-bold ${isAll ? "text-[#C8102E]" : "text-[#111111]"}`}>
                        Semua ruang
                      </span>
                      <span className="block text-[10.5px] text-[#6B7280]">Total stok gabungan seluruh gudang</span>
                    </span>
                    <StockBadge low={totalAll.low} empty={totalAll.empty} items={totalAll.items} />
                  </button>
                  <div className="my-1 h-px bg-[#F0F1F4]" />
                  {(["main", "outlet"] as const).map((grp) => {
                    const list = warehouses.filter((w) => (grp === "main" ? w.type === "main" : w.type !== "main"));
                    if (list.length === 0) return null;
                    return (
                      <div key={grp}>
                        <p className="px-3 pb-0.5 pt-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#9CA3AF]">
                          {grp === "main" ? "Gudang Utama" : "Outlet Jual"}
                        </p>
                        {list.map((w) => {
                          const s = summary[w.id];
                          const AreaIcon = w.area === "dapur" ? ChefHat : w.area === "bar" ? Coffee : Package;
                          const active = !isAll && w.id === activeWh;
                          return (
                            <button
                              key={w.id}
                              type="button"
                              onClick={() => selectWarehouse(w.id)}
                              className={`flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F8F9FB] ${
                                active ? "bg-[#FDF1F3]" : ""
                              }`}
                            >
                              <span
                                className={`grid size-7 shrink-0 place-items-center rounded-md ${
                                  w.area === "dapur"
                                    ? "bg-[#FEF3C7] text-[#B45309]"
                                    : w.area === "bar"
                                      ? "bg-[#FEE2E2] text-[#C8102E]"
                                      : "bg-[#F0F1F4] text-[#6B7280]"
                                }`}
                              >
                                <AreaIcon className="size-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className={`block truncate text-[12.5px] font-semibold ${active ? "text-[#C8102E]" : "text-[#111111]"}`}>
                                  {w.name}
                                </span>
                                <span className="block text-[10.5px] text-[#6B7280]">
                                  <span className="font-mono">{w.code}</span> · {w.area === "dapur" ? "Dapur" : w.area === "bar" ? "Bar" : "Umum"}
                                </span>
                              </span>
                              <StockBadge low={s?.low ?? 0} empty={s?.empty ?? 0} items={s?.items ?? 0} />
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => palette.setOpen(true)}
              className="hidden items-center gap-1.5 rounded-md border border-[#E8E8E8] px-2.5 py-1.5 text-[11px] text-[#6B7280] hover:bg-[#F8F9FB] sm:flex"
              title="Command palette"
            >
              <Command className="size-3.5" /> ⌘K
            </button>
            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative grid size-11 shrink-0 place-items-center rounded-md text-[#6B7280] hover:bg-[#F8F9FB]"
              aria-label="Notifikasi"
            >
              <Bell className="size-5" />
              {notifCount > 0 && (
                <span className="absolute right-1 top-1 grid min-w-[16px] place-items-center rounded-full bg-[#C8102E] px-1 text-[9px] font-bold text-white">
                  {notifCount > 9 ? "9+" : notifCount}
                </span>
              )}
            </button>
            {/* Keluar = logout tunggal juga di shell WMS (NAV_ACTION_AUDIT §1.1) */}
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[#C8102E]/40 bg-[#FDECEC] px-2.5 py-1.5 text-[12px] font-semibold text-[#C8102E] hover:bg-[#FBDADA] disabled:opacity-60"
              aria-label="Keluar"
            >
              <LogOut className="size-3.5" />
              <span className="hidden xl:inline">{signingOut ? "Keluar…" : "Keluar"}</span>
            </button>
          </div>
        </header>

        {logoutFailed && (
          <p role="alert" className="bg-[#FDECEC] px-4 py-2 text-sm text-[#991B1B]">
            Keluar belum terkonfirmasi. Periksa koneksi dan coba lagi sebelum menyerahkan perangkat.
          </p>
        )}

        {/* Content — wms-scope: scrollbar modern 2026 (light) untuk seluruh area konten */}
        <div className="wms-scope relative min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="absolute inset-x-0 top-0 h-1 bg-[#C8102E]" />
          <main className="mx-auto w-full min-w-0 max-w-[1680px] p-4 sm:p-6 xl:p-8">{children}</main>
        </div>
      </div>
      <WmsCommandPalette open={palette.open} onClose={() => palette.setOpen(false)} />
      <WmsNotificationsDrawer open={notifOpen} onClose={() => setNotifOpen(false)} />
    </div>
  );
}

/** Badge status stok ringkas untuk tiap ruang di pemilih gudang. */
function StockBadge({ items, low, empty }: { items: number; low: number; empty: number }) {
  if (low > 0) {
    return (
      <span className="shrink-0 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#B45309]">
        {low} low
      </span>
    );
  }
  if (items > 0) {
    return (
      <span className="shrink-0 rounded-full bg-[#DBEAFE] px-2 py-0.5 text-xs font-bold text-[#174D96]">
        {items} item
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-[#F0F1F4] px-2 py-0.5 text-[10px] font-bold text-[#9CA3AF]">
      {empty > 0 ? "kosong" : "0"}
    </span>
  );
}

function pageTitle(pathname: string) {
  if (pathname === "/warehouse") return "Dashboard";
  if (pathname.startsWith("/warehouse/scan")) return "Scan Barcode";
  if (pathname.startsWith("/warehouse/inventory")) return "Inventory";
  if (pathname.startsWith("/warehouse/receiving")) return "Receiving";
  if (pathname.startsWith("/warehouse/transfer")) return "Transfer Antar-Gudang";
  if (pathname.startsWith("/warehouse/kitchen")) return "Kitchen · Stok Dapur";
  if (pathname.startsWith("/warehouse/bar")) return "Bar · Stok Bar";
  if (pathname.startsWith("/warehouse/production")) return "Production";
  if (pathname.startsWith("/warehouse/master")) return "Kelola Master";
  if (pathname.startsWith("/warehouse/recipe")) return "Recipe / BOM";
  if (pathname.startsWith("/warehouse/keuangan")) return "Keuangan & HPP";
  if (pathname.startsWith("/warehouse/reports")) return "Reports";
  if (pathname.startsWith("/warehouse/opname")) return "Stock Opname";
  if (pathname.startsWith("/warehouse/checklist")) return "Checklist Gudang";
  if (pathname.startsWith("/warehouse/adjustment")) return "Adjustment";
  if (pathname.startsWith("/warehouse/waste")) return "Waste · Bahan Terbuang";
  if (pathname.startsWith("/warehouse/material-requests")) return "Permintaan Bar & Dapur";
  if (pathname.startsWith("/warehouse/purchase-orders")) return "Purchase Order";
  if (pathname.startsWith("/warehouse/reorder")) return "Smart Reorder";
  if (pathname.startsWith("/warehouse/cold-chain")) return "Cold Chain";
  if (pathname.startsWith("/warehouse/analytics")) return "Owner Analytics";
  if (pathname.startsWith("/warehouse/settings")) return "Settings";
  return "Warehouse";
}
