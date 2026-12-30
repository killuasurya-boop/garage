"use client";

// Portal Mitra (Smart Partner Hub, papan 03). Mobile-first; hanya data mitra yang login (partner_id dari sesi).
// Mitra: Buka/Jeda/Tutup, Tersedia/Habis & foto per produk, Terima → Proses → Siap Antar, keuangan & PDF miliknya.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellOff, BellRing, Check, CheckCircle2, ChefHat, CircleX, FileText, Loader2, LogOut, Package, PackageCheck, Store, Sun, Timer, UserRound, Wallet } from "lucide-react";

import { partnerFacingPayoutStatus, settlementPayoutState } from "@/lib/partner-hub-rules";

import "@/components/crystal/crystal.css";
import "./partner-login.css";

import { GarageBrandLogo } from "@/components/garage/member-auth/garage-brand-logo";

import { usePartnerAlerts } from "./partner-portal-alerts";
import { PartnerPerformancePanel, PartnerPricePanel } from "./partner-portal-growth";
import { PartnerProductsPanel, type PortalProduct } from "./partner-portal-products";
import { PartnerEarnings, PartnerInfo, PartnerPayouts, PartnerPinChange, RejectPanel, type PartnerPayout, type PartnerProfile } from "./partner-portal-extras";

type Ticket = {
  ticketNo: string;
  orderNo: string;
  tableLabel: string | null;
  customerName: string | null;
  status: string;
  createdAt: string;
  acceptedAt?: string | null;
  readyAt: string | null;
  issueReason?: string | null;
  notes: Record<string, string>;
  items: Array<{ name: string; variant: string; qty: number }>;
};
type Overview = {
  partner: { id: string; name: string; code: string; status: string; operationalStatus: string };
  products: PortalProduct[];
  mustChangePin?: boolean;
  activeTickets: Ticket[];
  cancelledTickets?: Array<Ticket & { cancelledAt: string | null }>;
  today: { qty: number; gross: number; liability: number; orders: number };
  unpaid: number;
  settlements: Array<{ id: string; settlementNo: string; status: string; liabilityTotal: number; paidAmount: number; periodFrom: string; periodTo: string; pendingAmount?: number }>;
  slaWarnMinutes?: number;
  /** "17.00–00.00" (null = tanpa batas jam) · di dalam jam sekarang · jam buka berikutnya. */
  serviceHours?: string | null;
  serviceOpenNow?: boolean;
  serviceOpensAt?: string | null;
  profile?: PartnerProfile | null;
  payouts?: PartnerPayout[];
};

const OP_STYLE: Record<string, string> = {
  buka: "border-[var(--garage-success)] bg-[#15803d] text-white",
  jeda: "border-[#f59e0b] bg-[#b45309] text-white",
  tutup: "border-[#ff5a66] bg-[#b91c1c] text-white",
};

const rp = (n: number) => `Rp ${new Intl.NumberFormat("id-ID").format(Math.round(n))}`;
const time = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const STATUS_LABEL: Record<string, string> = { queue: "Pesanan baru", accepted: "Diterima", cooking: "Diproses", ready: "Siap Antar" };
type PortalTab = "orders" | "products" | "finance" | "account";
const PORTAL_TABS: Array<{ key: PortalTab; label: string; icon: typeof ChefHat }> = [
  { key: "orders", label: "Pesanan", icon: ChefHat },
  { key: "products", label: "Produk", icon: Package },
  { key: "finance", label: "Keuangan", icon: Wallet },
  { key: "account", label: "Akun", icon: UserRound },
];
const TAB_STORAGE_KEY = "garage-partner-portal-tab";

const SETTLEMENT_LABEL: Record<string, string> = { draft: "Draft", submitted: "Diajukan", approved: "Disetujui", partially_paid: "Dibayar sebagian", paid: "Lunas", disputed: "Sengketa" };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json" }, ...init });
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { message?: string } } | null;
  if (!res.ok) throw Object.assign(new Error(json?.error?.message ?? "Permintaan gagal."), { status: res.status });
  return json?.data as T;
}

function useNow(intervalMs = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function PartnerPortal() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "ok"; text: string } | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [tab, setTabState] = useState<PortalTab>("orders");
  const now = useNow();
  useEffect(() => {
    // Ingat tab terakhir per perangkat (kenyamanan saja; gagal baca = tetap "Pesanan").
    try {
      const saved = window.sessionStorage.getItem(TAB_STORAGE_KEY) as PortalTab | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved && PORTAL_TABS.some((t) => t.key === saved)) setTabState(saved);
    } catch {
      /* storage diblokir */
    }
  }, []);
  const setTab = (next: PortalTab) => {
    setTabState(next);
    setMessage(null);
    try {
      window.sessionStorage.setItem(TAB_STORAGE_KEY, next);
    } catch {
      /* storage diblokir */
    }
    window.scrollTo({ top: 0 });
  };
  const queueNos = useMemo(() => (overview ? overview.activeTickets.filter((t) => t.status === "queue").map((t) => t.ticketNo) : null), [overview]);
  const alerts = usePartnerAlerts(queueNos);
  // Ringkasan yang harus dibuat (belum Siap Antar), dijumlah per produk — enak untuk membuat sekaligus.
  const toMake = useMemo(() => {
    const totals = new Map<string, number>();
    for (const ticket of overview?.activeTickets ?? []) {
      if (ticket.status === "ready") continue;
      for (const item of ticket.items) {
        const key = item.variant && item.variant !== "Regular" ? `${item.name} (${item.variant})` : item.name;
        totals.set(key, (totals.get(key) ?? 0) + item.qty);
      }
    }
    return [...totals.entries()];
  }, [overview]);

  const load = useCallback(async () => {
    try {
      const data = await api<Overview>("/api/partner/me");
      setOverview(data);
      setNeedLogin(false);
    } catch (error) {
      if ((error as { status?: number }).status === 401) setNeedLogin(true);
      else setMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Ambil data saat tampil (pola repo: fetch-on-mount).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    // Fallback polling (realtime utama = notifikasi; status selalu dicek ulang server saat aksi).
    const id = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(id);
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      if (ok) setMessage({ tone: "ok", text: ok });
      await load();
    } catch (error) {
      setMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return (
      <main className="grid min-h-dvh place-items-center bg-[#0b0b0d] text-[#e4e4e8]">
        <Loader2 className="size-6 animate-spin" aria-label="Memuat" />
      </main>
    );
  }
  if (needLogin || !overview) return <PartnerLogin onDone={() => void load()} />;
  if (overview.mustChangePin) {
    // PIN buatan staf: portal baru bisa dipakai setelah mitra membuat PIN sendiri (server juga menolak aksi lain).
    return (
      <main className="grid min-h-dvh place-items-center bg-[#0b0b0d] px-4 py-8 text-[#e4e4e8]">
        <div className="w-full max-w-md">
          <p className="mb-3 text-lg font-bold text-white">Halo, {overview.partner.name}</p>
          <PartnerPinChange forced onDone={() => void load()} />
        </div>
      </main>
    );
  }

  const p = overview.partner;
  const op = p.operationalStatus;

  return (
    <main className="gos-partners min-h-dvh bg-[#0b0b0d] pb-10 text-[#f4f4f5]">
      <header className="border-b border-[#2a2a30] bg-[#111114]/95 px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <div className="w-32 shrink-0">
            <GarageBrandLogo sizes="128px" />
          </div>
          <button
            type="button"
            onClick={() => void run("logout", () => alerts.releasePush().then(() => api("/api/partner/auth/logout", { method: "POST" })).then(() => setNeedLogin(true)))}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#3a3a42] px-3 text-sm text-[#d4d4d8] hover:bg-white/5"
          >
            <LogOut className="size-4" aria-hidden /> Keluar
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-4 pt-4">
        <section>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#ff5a66]">Garage OS · Portal Mitra</p>
          <h1 className="mt-1 text-2xl font-black text-white">{p.name}</h1>
          <p className="text-sm text-[#b8b8bf]">Kelola produk, pesanan, dan setoran milik usaha Anda.</p>
        </section>
      </div>

      <nav aria-label="Menu Portal Mitra" className="sticky top-0 z-20 mt-3 border-y border-[#2a2a30] bg-[#0b0b0d]/95 supports-backdrop-filter:backdrop-blur-sm">
        <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1 px-2 py-1.5" role="tablist">
          {PORTAL_TABS.map(({ key, label, icon: Icon }) => {
            const selected = tab === key;
            const badge = key === "orders" ? overview.activeTickets.filter((t) => t.status === "queue").length : key === "products" ? overview.products.filter((x) => !x.active && x.submissionStatus === "revision").length : 0;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                id={`partner-tab-${key}`}
                aria-selected={selected}
                aria-controls={`partner-panel-${key}`}
                onClick={() => setTab(key)}
                className={`relative flex min-h-14 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5a66] motion-reduce:transition-none ${selected ? "bg-[#3a1015] text-white" : "text-[#c8c8cf] hover:bg-white/5"}`}
              >
                <Icon className={`size-5 ${selected ? "text-[#ff5a66]" : ""}`} aria-hidden />
                {label}
                {badge ? (
                  <span className="absolute top-1 right-[calc(50%-1.6rem)] grid min-w-5 place-items-center rounded-full bg-[#d11a2a] px-1 text-[11px] leading-5 text-white" aria-label={`${badge} perlu perhatian`}>
                    {badge}
                  </span>
                ) : null}
                {selected ? <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-[#ff5a66]" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      </nav>

      <div className="mx-auto grid max-w-3xl gap-4 px-4 pt-4">
        {message ? (
          <p role={message.tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${message.tone === "error" ? "border-[#ff5a66]/50 bg-[#3a1015] text-[#ffd0d4]" : "border-[var(--garage-success)]/40 bg-[#10243d] text-[var(--gos-status-success)]"}`}>
            {message.text}
          </p>
        ) : null}

        {tab === "orders" ? (
        <div role="tabpanel" id="partner-panel-orders" aria-labelledby="partner-tab-orders" className="grid gap-4">
        <section className="rounded-xl border border-[#34343c] bg-[#17171c] p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-white">
              <Store className="size-4 text-[#ff5a66]" /> Status layanan
            </p>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${op === "buka" ? "bg-[#17345a] text-[var(--gos-status-success)]" : op === "jeda" ? "bg-[#78350f] text-[#fde68a]" : "bg-[#3f1d22] text-[#fecdd3]"}`}>
              {op === "buka" ? "BUKA" : op === "jeda" ? "JEDA" : "TUTUP"}
            </span>
          </div>
          {overview.serviceHours ? (
            <p
              role={overview.serviceOpenNow ? undefined : "status"}
              data-testid="partner-service-hours"
              className={`mt-2 rounded-lg border px-3 py-2 text-sm font-semibold ${overview.serviceOpenNow ? "border-[#34343c] bg-white/[0.04] text-[#e4e4e8]" : "border-[#f59e0b]/60 bg-[#3a2a10] text-[#fde68a]"}`}
            >
              {overview.serviceOpenNow
                ? `Jam layanan Garage: ${overview.serviceHours} WIB. Pesanan baru tidak masuk setelah jam tutup.`
                : `Di luar jam layanan (${overview.serviceHours} WIB). Pesanan baru belum masuk sampai pukul ${overview.serviceOpensAt}. Pesanan yang masih berjalan tetap diselesaikan.`}
            </p>
          ) : null}
          <p className="mt-2 text-sm text-[#d4d4d8]">
            {op === "buka"
              ? "Anda buka. Pesanan baru masuk di bawah — terima atau tolak."
              : `Status ${op === "jeda" ? "Jeda" : "Tutup"} hanya keterangan untuk kasir dan pelanggan. Pesanan produk yang masih Tersedia tetap bisa masuk — Anda yang memutuskan terima atau tolak. Supaya tidak dipesan, tandai produknya Habis.`}
          </p>
          {p.status !== "aktif" ? <p className="mt-2 text-sm text-[#fde68a]">Mitra sedang dihentikan sementara oleh Owner. Tiket lama tetap bisa diselesaikan.</p> : null}
          <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Status layanan">
            {(["buka", "jeda", "tutup"] as const).map((status) => {
              const selected = op === status;
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={selected}
                  disabled={busy !== null || (status === "buka" && p.status !== "aktif")}
                  onClick={() => {
                    if (selected) return;
                    void run(`op-${status}`, () => api("/api/partner/status", { method: "POST", body: JSON.stringify({ status }) }), `Status layanan: ${status.toUpperCase()}`);
                  }}
                  className={`inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg border text-sm font-bold transition-colors disabled:opacity-50 ${selected ? OP_STYLE[status] : "border-[#3a3a42] bg-white/[0.04] text-[#e4e4e8] hover:bg-white/10"}`}
                >
                  {selected ? <Check className="size-4" aria-hidden /> : null}
                  {status === "buka" ? "Buka" : status === "jeda" ? "Jeda" : "Tutup"}
                </button>
              );
            })}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={alerts.soundOn}
              onClick={alerts.toggleSound}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-2 text-sm font-semibold ${alerts.soundOn ? "border-[var(--garage-success)]/60 bg-[#10243d] text-[var(--gos-status-success)]" : "border-[#ffd08a]/50 bg-[#2a1d0a] text-[#ffe2b0]"}`}
            >
              {alerts.soundOn ? <Bell className="size-4" aria-hidden /> : <BellOff className="size-4" aria-hidden />}
              {alerts.soundOn ? "Bunyi pesanan: nyala" : alerts.soundPending ? "Ketuk untuk aktifkan bunyi" : "Nyalakan bunyi pesanan"}
            </button>
            {alerts.awakeSupported ? (
              <button
                type="button"
                aria-pressed={alerts.awakeOn}
                onClick={alerts.toggleAwake}
                className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-2 text-sm font-semibold ${alerts.awakeOn ? "border-[var(--garage-success)]/60 bg-[#10243d] text-[var(--gos-status-success)]" : "border-[#3a3a42] bg-white/[0.04] text-[#e4e4e8]"}`}
              >
                <Sun className="size-4" aria-hidden />
                {alerts.awakeOn ? "Layar tetap nyala" : "Jaga layar menyala"}
              </button>
            ) : (
              <p className="self-center text-xs text-[#b8b8bf]">Atur layar HP agar tidak cepat mati saat jualan.</p>
            )}
            {alerts.pushState === "on" ? (
              <p className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[var(--garage-success)]/60 bg-[#10243d] px-2 text-sm font-semibold text-[var(--gos-status-success)]">
                <BellRing className="size-4" aria-hidden /> Notifikasi HP aktif (juga saat layar terkunci)
              </p>
            ) : alerts.pushState === "off" ? (
              <button
                type="button"
                onClick={() => void alerts.enablePush()}
                className="col-span-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#ffd08a]/50 bg-[#2a1d0a] px-2 text-sm font-semibold text-[#ffe2b0]"
              >
                <BellRing className="size-4" aria-hidden /> Aktifkan notifikasi saat layar terkunci
              </button>
            ) : (
              <p className="col-span-2 text-xs text-[#b8b8bf]">
                {alerts.pushState === "ios-needs-install"
                  ? "iPhone: buka menu Bagikan → \"Tambahkan ke Layar Utama\", lalu buka Portal Mitra dari ikon itu untuk mengaktifkan notifikasi."
                  : alerts.pushState === "denied"
                    ? "Notifikasi diblokir di browser ini. Izinkan notifikasi untuk situs ini di pengaturan browser."
                    : "Browser ini tidak mendukung notifikasi saat layar terkunci — biarkan Portal Mitra terbuka."}
              </p>
            )}
          </div>
        </section>

        <section className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-[#34343c] bg-[#17171c] p-4">
            <p className="text-xs text-[#b8b8bf]">Hak mitra hari ini</p>
            <p className="mt-1 text-xl font-black tabular-nums text-white">{rp(overview.today.liability)}</p>
            <p className="text-xs text-[#b8b8bf]">{overview.today.qty} item siap · {overview.today.orders} order</p>
          </div>
          <div className="rounded-xl border border-[#34343c] bg-[#17171c] p-4">
            <p className="text-xs text-[#b8b8bf]">Belum dibayar Garage</p>
            <p className="mt-1 text-xl font-black text-[#ffd08a]">{rp(overview.unpaid)}</p>
            <p className="text-xs text-[#b8b8bf]">dari settlement disetujui</p>
          </div>
        </section>

        <section className="rounded-xl border border-[#34343c] bg-[#17171c] p-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <ChefHat className="size-4 text-[#ff5a66]" /> Pesanan masuk
            <span className="ml-auto rounded-full bg-[#d11a2a] px-2 py-0.5 text-xs">{overview.activeTickets.length}</span>
          </h2>
          {toMake.length ? (
            <p className="mt-2 rounded-lg bg-white/[0.06] px-3 py-2 text-sm text-[#f4f4f5]">
              <span className="font-semibold text-[#ffd08a]">Perlu dibuat:</span> {toMake.map(([name, qty]) => `${qty}× ${name}`).join(" · ")}
            </p>
          ) : null}
          {overview.cancelledTickets?.length ? (
            <ul className="mt-3 grid gap-2" aria-label="Pesanan dibatalkan Garage">
              {overview.cancelledTickets.map((ticket) => (
                <li key={ticket.ticketNo} role="alert" className="rounded-lg border border-[#ff5a66] bg-[#3a1015] p-3">
                  <p className="flex flex-wrap items-center gap-2 font-bold text-white">
                    <CircleX className="size-4 shrink-0 text-[#ff8a94]" aria-hidden /> Dibatalkan Garage — jangan dibuat
                  </p>
                  <p className="mt-1 text-sm text-[#ffd0d4]">
                    {ticket.orderNo} · {ticket.tableLabel ?? "Take away"}
                    {ticket.cancelledAt ? ` · batal ${time(ticket.cancelledAt)}` : ""}
                  </p>
                  <p className="mt-1 text-sm text-[#f4f4f5]">{ticket.items.map((item) => `${item.qty}× ${item.name}`).join(" · ")}</p>
                  {ticket.issueReason ? <p className="mt-1 text-xs text-[#ffd0d4]">Alasan: {ticket.issueReason}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {overview.activeTickets.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-[#3a3a42] p-4 text-center text-sm text-[#b8b8bf]">Belum ada pesanan aktif.</p>
          ) : (
            <ul className="mt-3 grid gap-3">
              {overview.activeTickets.map((ticket) => {
                const waitMin = Math.max(0, Math.floor((now - new Date(ticket.createdAt).getTime()) / 60_000));
                // Setelah diterima: hitung lama proses sejak diterima (target = jam masuk + SLA tidak berlaku lagi).
                const sinceAccept = ticket.acceptedAt ? Math.max(0, Math.floor((now - new Date(ticket.acceptedAt).getTime()) / 60_000)) : null;
                return (
                  <li key={ticket.ticketNo} className={`rounded-lg border bg-black/20 p-3 ${ticket.status === "queue" ? "border-[#ff5a66]/60" : "border-[#3a3a42]"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-white">
                        {ticket.orderNo} <span className="ml-1 rounded border border-[#4a4a54] px-1.5 py-0.5 text-xs text-[#e4e4e8]">{ticket.tableLabel ?? "Take away"}</span>
                      </p>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${waitMin >= (overview.slaWarnMinutes ?? 2) && ticket.status === "queue" ? "bg-[#7f1d1d] text-[#fecaca]" : "bg-white/10 text-[#e4e4e8]"}`}>
                        <Timer className="size-3" aria-hidden /> {STATUS_LABEL[ticket.status] ?? ticket.status} · {sinceAccept !== null && ticket.status !== "queue" ? `diproses ${sinceAccept} mnt` : `${waitMin} mnt`}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#b8b8bf]">{ticket.customerName ?? "Tanpa nama"} · masuk {time(ticket.createdAt)}</p>
                    <ul className="mt-2 grid gap-1 text-sm text-[#f4f4f5]">
                      {ticket.items.map((item, index) => (
                        <li key={index}>
                          <b>{item.qty}×</b> {item.name}
                          {item.variant && item.variant !== "Regular" ? ` (${item.variant})` : ""}
                        </li>
                      ))}
                    </ul>
                    {Object.keys(ticket.notes ?? {}).length ? (
                      <ul className="mt-2 grid gap-1 rounded-lg border border-[#ffd08a]/40 bg-[#2a1d0a]/60 px-3 py-2 text-sm text-[#ffe2b0]" aria-label="Catatan pelanggan">
                        {Object.entries(ticket.notes).map(([item, note]) => (
                          <li key={item} className="break-words">
                            <b>Catatan {item}:</b> {note}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {ticket.status === "queue" ? (
                        <>
                          <ActionButton busy={busy === `${ticket.ticketNo}-accept`} onClick={() => void run(`${ticket.ticketNo}-accept`, () => api(`/api/partner/tickets/${ticket.ticketNo}/action`, { method: "POST", body: JSON.stringify({ action: "accept" }) }))} primary>
                            <CheckCircle2 className="size-4" /> Terima
                          </ActionButton>
                          <ActionButton busy={false} onClick={() => setRejecting(rejecting === ticket.ticketNo ? null : ticket.ticketNo)}>
                            <CircleX className="size-4" /> Tolak
                          </ActionButton>
                        </>
                      ) : null}
                      {ticket.status === "accepted" ? (
                        <ActionButton busy={busy === `${ticket.ticketNo}-start`} onClick={() => void run(`${ticket.ticketNo}-start`, () => api(`/api/partner/tickets/${ticket.ticketNo}/action`, { method: "POST", body: JSON.stringify({ action: "start" }) }))} primary>
                          <ChefHat className="size-4" /> Mulai Proses
                        </ActionButton>
                      ) : null}
                      {ticket.status === "accepted" || ticket.status === "cooking" ? (
                        <ActionButton busy={busy === `${ticket.ticketNo}-ready`} onClick={() => void run(`${ticket.ticketNo}-ready`, () => api(`/api/partner/tickets/${ticket.ticketNo}/action`, { method: "POST", body: JSON.stringify({ action: "ready" }) }), "Siap Antar — waiter diberi tahu.")} primary={ticket.status === "cooking"}>
                          <PackageCheck className="size-4" /> Siap Antar
                        </ActionButton>
                      ) : null}
                      {ticket.status === "ready" ? <p className="text-sm text-[var(--gos-status-success)]">Menunggu waiter mengambil.</p> : null}
                    </div>
                    {rejecting === ticket.ticketNo && ticket.status === "queue" ? (
                      <RejectPanel
                        busy={busy === `${ticket.ticketNo}-reject`}
                        onCancel={() => setRejecting(null)}
                        onConfirm={(reason) =>
                          void run(`${ticket.ticketNo}-reject`, () => api(`/api/partner/tickets/${ticket.ticketNo}/action`, { method: "POST", body: JSON.stringify({ action: "reject", reason }) }), "Pesanan ditolak, kasir diberi tahu.").then(() => setRejecting(null))
                        }
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        </div>
        ) : null}

        {tab === "products" ? (
          <div role="tabpanel" id="partner-panel-products" aria-labelledby="partner-tab-products" className="grid gap-4">
            <PartnerProductsPanel products={overview.products} onChanged={load} />
            <PartnerPricePanel products={overview.products} refreshKey={overview.products.map((p) => p.variants.map((v) => `${v.variantId}:${v.unitCost}`).join(",")).join("|")} />
          </div>
        ) : null}

        {tab === "finance" ? (
          <div role="tabpanel" id="partner-panel-finance" aria-labelledby="partner-tab-finance" className="grid gap-4">
            <PartnerEarnings refreshKey={overview.activeTickets.map((t) => `${t.ticketNo}:${t.status}`).join("|") + `#${overview.today.liability}`} />
            <PartnerPerformancePanel />
            <PartnerFinance settlements={overview.settlements} now={now} />
            <PartnerPayouts payouts={overview.payouts ?? []} />
          </div>
        ) : null}

        {tab === "account" ? (
          <div role="tabpanel" id="partner-panel-account" aria-labelledby="partner-tab-account" className="grid gap-4">
            <PartnerInfo profile={overview.profile ?? null} />
            <PartnerPinChange />
          </div>
        ) : null}
      </div>
    </main>
  );
}

function ActionButton({ children, onClick, busy, primary }: { children: React.ReactNode; onClick: () => void; busy?: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-60 ${primary ? "bg-[#d11a2a] text-white hover:bg-[#e3263a]" : "border border-[#3a3a42] text-[#e4e4e8] hover:bg-white/10"}`}
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
}

function PartnerFinance({ settlements, now }: { settlements: Overview["settlements"]; now: number }) {
  const dateFmt = useMemo(() => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short" }), []);
  // A7: status setoran dengan batas X+1 12.00 WIB; transfer yang sedang dicocokkan Garage tidak dihitung terlambat.
  const states = new Map(settlements.map((s) => [s.id, settlementPayoutState({ status: s.status, periodFrom: s.periodFrom, liabilityTotal: s.liabilityTotal, paidAmount: s.paidAmount, pendingAmount: s.pendingAmount ?? 0 }, new Date(now))]));
  const lateCount = [...states.values()].filter((state) => state.key === "late").length;
  return (
    <>
      <section className="rounded-xl border border-[#34343c] bg-[#17171c] p-4">
        <h2 className="flex items-center gap-2 text-base font-bold text-white">
          <FileText className="size-4 text-[#ff5a66]" /> Setoran & laporan
        </h2>
        {lateCount ? (
          <p role="alert" data-testid="partner-settlement-late" className="mt-3 rounded-lg border border-[#ff5a66]/60 bg-[#7f1d1d]/40 p-3 text-sm font-semibold text-[#fecaca]">
            {lateCount} setoran terlambat dari batas 12.00 WIB. Garage sudah diberi tahu dan sedang menindaklanjuti.
          </p>
        ) : null}
        {settlements.length === 0 ? (
          <p className="mt-3 text-sm text-[#b8b8bf]">Belum ada settlement. Rekap dibuat Garage setelah tutup operasional.</p>
        ) : (
          <ul className="mt-3 grid gap-2">
            {settlements.map((s) => {
              const final = ["approved", "partially_paid", "paid"].includes(s.status);
              return (
                <li key={s.id} className="rounded-lg border border-[#3a3a42] bg-black/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-white">{s.settlementNo}</p>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-[#e4e4e8]">{SETTLEMENT_LABEL[s.status] ?? s.status}</span>
                  </div>
                  {(() => {
                    const state = states.get(s.id);
                    if (!state || state.key === "cancelled") return null;
                    return (
                      <p className={`mt-1 text-xs font-semibold ${state.key === "late" ? "text-[#ff8a94]" : state.key === "paid" ? "text-[var(--gos-status-success)]" : "text-[#ffd08a]"}`} data-testid="partner-settlement-status">
                        {partnerFacingPayoutStatus(state)}
                      </p>
                    );
                  })()}
                  <p className="mt-1 text-xs text-[#b8b8bf]">
                    {dateFmt.format(new Date(s.periodFrom))} – {dateFmt.format(new Date(new Date(s.periodTo).getTime() - 1))} · Setoran {rp(s.liabilityTotal)} · Dibayar {rp(s.paidAmount)} · Sisa {rp(s.liabilityTotal - s.paidAmount)}
                  </p>
                  {final ? (
                    <a href={`/api/partner/settlements/${s.id}/pdf`} target="_blank" rel="noopener" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-[#3a3a42] px-3 text-sm font-semibold text-[#e4e4e8] hover:bg-white/10">
                      <FileText className="size-4" /> Lihat PDF resmi
                    </a>
                  ) : (
                    <p className="mt-2 text-xs text-[#ffd08a]">PDF resmi tersedia setelah disetujui Owner.</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

const LOGIN_PERKS = [
  { icon: Bell, title: "Pesanan masuk real-time", text: "Bunyi & notifikasi HP setiap ada pesanan dari kasir atau waiter Garage." },
  { icon: PackageCheck, title: "Terima → Proses → Siap Antar", text: "Satu tombol per langkah. Waiter otomatis diberi tahu saat pesanan siap." },
  { icon: FileText, title: "Setoran transparan", text: "Penghasilan per hari/bulan, transfer, dan laporan PDF resmi bisa dicek kapan saja." },
];

function PartnerLogin({ onDone }: { onDone: () => void }) {
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/partner/auth/login", { method: "POST", body: JSON.stringify({ phone, pin }) });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="gc-root pl-root min-h-dvh text-[var(--gc-text)]">
      <div className="pl-glow pl-glow-a" aria-hidden />
      <div className="pl-glow pl-glow-b" aria-hidden />
      <div className="relative z-[1] mx-auto grid min-h-dvh max-w-6xl items-center gap-8 px-4 py-8 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:py-12">
        {/* Kiri: cerita & manfaat (di HP tampil di bawah form) */}
        <section className="order-2 lg:order-1" aria-labelledby="pl-hero-title">
          <Link href="/" className="hidden w-44 lg:block" aria-label="Garage Coffee — beranda">
            <GarageBrandLogo sizes="176px" />
          </Link>
          <p className="gc-eyebrow mt-6 hidden lg:flex">Portal Mitra Resmi</p>
          <h2 id="pl-hero-title" className="gc-display mt-3 text-3xl leading-[1.08] sm:text-5xl">
            Jualan bareng <span className="text-[var(--gc-laser-bright)]">Garage Coffee</span>, kendali di tangan Anda.
          </h2>
          <ul className="mt-6 grid gap-3">
            {LOGIN_PERKS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="pl-perk">
                <span className="pl-perk-icon" aria-hidden>
                  <Icon className="size-5" />
                </span>
                <span>
                  <span className="block font-bold text-white">{title}</span>
                  <span className="block text-sm leading-relaxed text-[var(--gc-text-2)]">{text}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-sm text-[var(--gc-text-2)]">
            Belum jadi mitra?{" "}
            <a href="/mitra" className="font-semibold text-[var(--gc-amber)] underline underline-offset-4">
              Daftar di halaman Jadi Mitra
            </a>
          </p>
        </section>

        {/* Kanan: kartu login */}
        <section className="order-1 lg:order-2">
          <form onSubmit={submit} className="pl-card" aria-labelledby="pl-title">
            <span className="pl-card-laser" aria-hidden />
            <div className="mx-auto w-44 lg:hidden">
              <GarageBrandLogo sizes="176px" />
            </div>
            <div className="mt-4 flex justify-center lg:mt-0">
              <span className="pl-badge">
                <Store className="size-3.5" aria-hidden /> Khusus mitra resmi
              </span>
            </div>
            <h1 id="pl-title" className="gc-display mt-3 text-center text-2xl text-white">
              Masuk Portal Mitra
            </h1>
            <p className="mt-1 text-center text-sm text-[var(--gc-text-2)]">Gunakan nomor HP & PIN dari Garage Coffee.</p>
            <label className="mt-6 block text-sm font-semibold text-[#e4e4e8]" htmlFor="partner-phone">
              Nomor HP
            </label>
            <input
              id="partner-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="0812xxxxxxx"
              required
              className="pl-input mt-1"
            />
            <label className="mt-4 block text-sm font-semibold text-[#e4e4e8]" htmlFor="partner-pin">
              PIN (6 angka)
            </label>
            <div className="relative mt-1">
              <input
                id="partner-pin"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                type={showPin ? "text" : "password"}
                autoComplete="current-password"
                required
                className="pl-input pr-24 tracking-[0.4em]"
              />
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                className="absolute right-1.5 top-1/2 min-h-10 -translate-y-1/2 rounded-lg px-3 text-xs font-semibold text-[var(--gc-text-2)] hover:text-white"
                aria-pressed={showPin}
              >
                {showPin ? "Sembunyikan" : "Lihat"}
              </button>
            </div>
            <div className="mt-2 flex justify-center gap-1.5" aria-hidden>
              {Array.from({ length: 6 }).map((_, i) => (
                <span key={i} className={`pl-dot ${i < pin.length ? "is-on" : ""}`} />
              ))}
            </div>
            {error ? (
              <p role="alert" className="mt-4 rounded-lg border border-[#ff5a66]/50 bg-[#3a1015] px-3 py-2 text-sm text-[#ffd0d4]">
                {error}
              </p>
            ) : null}
            <button type="submit" disabled={busy || pin.length !== 6} className="gc-btn gc-btn-primary mt-5 h-12 w-full text-base">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Masuk
            </button>
            <p className="mt-4 text-center text-xs leading-relaxed text-[var(--gc-text-2)]">
              Lupa PIN? Hubungi Owner/Manajer Garage Coffee untuk reset. Setelah masuk, ganti PIN di menu Ganti PIN.
            </p>
          </form>
        </section>
      </div>
    </main>
  );
}
