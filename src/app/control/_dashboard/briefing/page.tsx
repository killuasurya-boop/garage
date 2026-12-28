"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/ceo/layout/PageHeader";
import { Panel } from "@/components/ceo/layout/Panel";
import { Badge } from "@/components/ceo/ui/Badge";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  ChefHat,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";

type Brief = {
  generatedAt: string;
  headline: string;
  revenueToday: number;
  attendance: { present: number; absent: number; lateIn: number; totalStaff: number };
  inventory: {
    lowCount: number;
    lowItems: Array<{ sku: string; name: string; onHand: number; min: number; unit: string }>;
  };
  kitchen: {
    activeTickets: number;
    lateTickets: number;
    lateList: Array<{
      ticketNo: string;
      station: string;
      status: string;
      tableLabel: string;
      elapsed: number;
      overBy: number;
    }>;
  };
  approvals?: { pending?: number; pendingHighRisk?: number } | null;
  audit?: { eventsToday?: number; criticalToday?: number; warningsToday?: number } | null;
  finance?: { guard?: { level?: string; healthScore?: number; brief?: string } } | null;
  recommendedActions: Array<{ label: string; severity: "info" | "warn" | "danger"; href?: string }>;
};

const compact = (n: number) => {
  if (n >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1)} jt`;
  if (n >= 1_000) return `Rp ${Math.round(n / 1_000)} rb`;
  return `Rp ${Math.round(n)}`;
};

const timeFmt = new Intl.DateTimeFormat("id-ID", {
  weekday: "long",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

export default function BriefingPage() {
  const [brief, setBrief] = useState<Brief | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const active = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const blocked = useRef(false);

  const refresh = useCallback(async function load() {
    if (active.current || document.hidden) return;
    window.clearTimeout(timer.current);
    const controller = new AbortController();
    active.current = controller;
    blocked.current = false;
    setLoading(true);
    setError(null);
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch("/api/owner/daily-brief", { cache: "no-store", signal: controller.signal });
      if (active.current !== controller) return;
      if (!res.ok) {
        blocked.current = res.status === 401 || res.status === 403;
        setBrief(null);
        setError(res.status === 401 ? "Sesi berakhir. Masuk kembali untuk melanjutkan."
          : res.status === 403 ? "Akun ini tidak memiliki akses ke ringkasan."
          : "Layanan ringkasan belum tersedia. Coba lagi.");
        return;
      }
      const data: Brief | undefined = (await res.json())?.data;
      if (active.current !== controller) return;
      if (!data || !Number.isFinite(Date.parse(data.generatedAt)) || typeof data.headline !== "string"
        || !Number.isFinite(data.revenueToday) || !data.attendance || !Array.isArray(data.inventory?.lowItems)
        || !Array.isArray(data.kitchen?.lateList) || !Array.isArray(data.recommendedActions)) {
        setBrief(null);
        setError("Data ringkasan tidak lengkap. Coba lagi.");
        return;
      }
      setBrief(data);
    } catch (err) {
      if (active.current !== controller) return;
      setBrief(null);
      setError(controller.signal.aborted ? "Waktu tunggu habis. Coba lagi."
        : err instanceof SyntaxError ? "Data ringkasan tidak lengkap. Coba lagi."
        : "Koneksi terganggu. Periksa jaringan lalu coba lagi.");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
        if (!document.hidden && !blocked.current) timer.current = window.setTimeout(load, 60_000);
      }
    }
  }, []);

  useEffect(() => {
    const stop = () => {
      window.clearTimeout(timer.current);
      const previous = active.current;
      active.current = null;
      previous?.abort();
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else if (!blocked.current) void refresh();
    };
    timer.current = window.setTimeout(refresh, 0);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Daily Owner Briefing"
        title="Ringkasan Harian"
        subtitle={brief ? `Diperbarui ${timeFmt.format(new Date(brief.generatedAt))}` : loading ? "Memuat…" : "Ringkasan belum tersedia"}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/owner/daily-brief/export?format=pdf"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--garage-amber)_45%,transparent)] bg-[color-mix(in_srgb,var(--garage-amber)_12%,transparent)] px-3 py-1.5 text-[11px] font-semibold uppercase text-[#ffd8a8] hover:bg-[color-mix(in_srgb,var(--garage-amber)_20%,transparent)]"
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </a>
            <a
              href="/api/owner/daily-brief/export?format=xlsx"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/10 bg-[var(--garage-bg-2)] px-3 py-1.5 text-[11px] font-semibold uppercase text-zinc-200 hover:bg-[var(--garage-bg-3)]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
            </a>
            <button
              type="button"
              disabled={loading}
              aria-busy={loading}
              aria-label="Segarkan ringkasan"
              onClick={() => void refresh()}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/10 bg-[var(--garage-bg-2)] px-3 py-1.5 text-[11px] font-semibold uppercase text-zinc-200 hover:bg-[var(--garage-bg-3)]"
            >
              <RefreshCw className={loading ? "size-4 motion-safe:animate-spin" : "size-4"} /> {loading ? "Memuat" : error ? "Coba lagi" : "Segarkan"}
            </button>
          </div>
        }
      />

      {error && (
        <div role="alert" className="rounded-lg border border-[color-mix(in_srgb,var(--garage-red)_45%,transparent)] bg-[color-mix(in_srgb,var(--garage-red)_12%,transparent)] p-3 text-xs text-[#ffb1b1]">
          {error}
        </div>
      )}

      {brief && <>
      {/* Headline panel */}
      <div className="rounded-lg border border-[color-mix(in_srgb,var(--garage-amber)_45%,transparent)] bg-gradient-to-br from-[color-mix(in_srgb,var(--garage-amber)_10%,transparent)] to-transparent p-5">
        <div className="flex items-start gap-3">
          <Sparkles className="mt-1 h-5 w-5 shrink-0 text-[#ffd8a8]" />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase text-[#ffd8a8]">Headline</p>
            <p className="mt-1 font-[var(--garage-font-display)] text-base font-semibold leading-relaxed text-zinc-50 sm:text-lg">
              {brief?.headline ?? (loading ? "Menyusun briefing…" : "—")}
            </p>
          </div>
        </div>
      </div>

      {/* Recommended actions */}
      {brief && brief.recommendedActions.length > 0 && (
        <Panel title="Rekomendasi Tindakan" subtitle="Prioritas berdasarkan sinyal hari ini">
          <ul className="space-y-2">
            {brief.recommendedActions.map((a, idx) => {
              const tone =
                a.severity === "danger" ? "red" : a.severity === "warn" ? "amber" : "chrome";
              const Icon =
                a.severity === "danger"
                  ? ShieldAlert
                  : a.severity === "warn"
                    ? AlertTriangle
                    : CheckCircle2;
              const body = (
                <div
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${
                    a.severity === "danger"
                      ? "border-[color-mix(in_srgb,var(--garage-red)_45%,transparent)] bg-[color-mix(in_srgb,var(--garage-red)_10%,transparent)] text-[#ffb1b1]"
                      : a.severity === "warn"
                        ? "border-[color-mix(in_srgb,var(--garage-amber)_45%,transparent)] bg-[color-mix(in_srgb,var(--garage-amber)_10%,transparent)] text-[#ffd8a8]"
                        : "border-white/10 bg-[var(--garage-bg-3)] text-zinc-200"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1 text-xs">{a.label}</span>
                  <Badge tone={tone}>{a.severity}</Badge>
                  {a.href && <ArrowRight className="h-3.5 w-3.5 shrink-0 opacity-70" />}
                </div>
              );
              return (
                <li key={idx}>
                  {a.href ? (
                    <Link href={a.href} className="block">
                      {body}
                    </Link>
                  ) : (
                    body
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      {/* Cards detail */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <DomainCard
          icon={<Wallet className="h-4 w-4" />}
          title="Keuangan"
          href="/control/cashflow"
          rows={
            brief
              ? [
                  ["Revenue hari ini", compact(brief.revenueToday)],
                  brief.finance?.guard?.level
                    ? [
                        "Finance Guard",
                        `${brief.finance.guard.level} (${brief.finance.guard.healthScore ?? "—"})`,
                      ]
                    : null,
                  brief.finance?.guard?.brief ? ["Catatan", brief.finance.guard.brief] : null,
                ].filter(Boolean) as Array<[string, string]>
              : []
          }
        />
        <DomainCard
          icon={<Users className="h-4 w-4" />}
          title="Kehadiran"
          href="/os?module=team-management"
          rows={
            brief
              ? ([
                  ["Hadir", `${brief.attendance.present} / ${brief.attendance.totalStaff}`],
                  brief.attendance.lateIn > 0 ? ["Telat punch in", String(brief.attendance.lateIn)] : null,
                  brief.attendance.absent > 0 ? ["Belum punch", String(brief.attendance.absent)] : null,
                ].filter(Boolean) as Array<[string, string]>)
              : []
          }
        />
        <DomainCard
          icon={<Boxes className="h-4 w-4" />}
          title="Inventory"
          href="/control/inventory-intel"
          rows={
            brief
              ? ([
                  ["Item stok rendah", String(brief.inventory.lowCount)],
                  ...brief.inventory.lowItems
                    .slice(0, 3)
                    .map((i) => [i.name, `${i.onHand} ${i.unit} (min ${i.min})`] as [string, string]),
                ] as Array<[string, string]>)
              : []
          }
          emptyMsg={brief && brief.inventory.lowCount === 0 ? "Semua stok aman ✓" : undefined}
        />
        <DomainCard
          icon={<ChefHat className="h-4 w-4" />}
          title="Dapur & Bar"
          href="/control/kitchen-ops"
          rows={
            brief
              ? ([
                  ["Tiket aktif", String(brief.kitchen.activeTickets)],
                  brief.kitchen.lateTickets > 0
                    ? ["Tiket telat", String(brief.kitchen.lateTickets)]
                    : null,
                  ...brief.kitchen.lateList
                    .slice(0, 3)
                    .map(
                      (t) =>
                        [
                          `${t.ticketNo} · ${t.tableLabel}`,
                          `+${t.overBy}m (${t.station})`,
                        ] as [string, string],
                    ),
                ].filter(Boolean) as Array<[string, string]>)
              : []
          }
          emptyMsg={
            brief && brief.kitchen.activeTickets === 0 ? "Tidak ada tiket aktif" : undefined
          }
        />
      </div>

      </>}
      <Panel title="Tentang Briefing Ini" subtitle="Metodologi">
        <p className="text-xs leading-relaxed text-zinc-400">
          Briefing dihasilkan deterministik dari sinyal operasional hari ini — tidak menggunakan LLM
          untuk menjaga konsistensi & biaya rendah. Data diperbarui setiap 60 detik selama tab aktif. Pilih kartu untuk membuka detail.
        </p>
      </Panel>
    </div>
  );
}

function DomainCard({
  icon,
  title,
  href,
  rows,
  emptyMsg,
}: {
  icon: React.ReactNode;
  title: string;
  href?: string;
  rows: Array<[string, string]>;
  emptyMsg?: string;
}) {
  const body = (
    <div className="rounded-lg border border-[color-mix(in_srgb,var(--garage-line)_78%,transparent)] bg-[var(--garage-bg-2)] p-4 transition hover:border-[color-mix(in_srgb,var(--garage-amber)_45%,transparent)]">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-zinc-400">
          {icon} {title}
        </p>
        {href && <ArrowRight className="h-3.5 w-3.5 text-[var(--gos-text-muted)]" />}
      </div>
      <div className="mt-2 space-y-1">
        {rows.length === 0 && emptyMsg ? (
          <p className="text-xs text-emerald-300">{emptyMsg}</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-[var(--gos-text-muted)]">
            <Clock className="mr-1 inline h-3 w-3" /> Memuat…
          </p>
        ) : (
          rows.map(([k, v], i) => (
            <div
              key={`${k}-${i}`}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <span className="truncate text-zinc-400">{k}</span>
              <span className="min-w-0 max-w-[65%] break-words text-right font-mono font-semibold text-zinc-100">{v}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
