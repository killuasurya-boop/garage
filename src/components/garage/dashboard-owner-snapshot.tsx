"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ChefHat,
  Clock,
  DollarSign,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { GarageConnectedNav } from "@/components/garage/garage-connected-nav";
import { AttendanceTodayWidget } from "@/components/garage/attendance-today-widget";
import type { OwnerReconciliation } from "@/lib/owner-reconciliation";
import type { ModuleId, Role } from "@/lib/garage-data";

// ─── Aggregate snapshot — reuse semua endpoint existing, no new API ───

type FinanceOverview = {
  outletCode?: string;
  reconciliation?: OwnerReconciliation | null;
  partnerBalance?: number | null;
  today: {
    revenue: number;
    expense: number;
    grossProfit: number;
    netProfit: number;
    averageOrderValue: number;
    orderCount: number;
    cashCollected: number;
    nonCashCollected: number;
    grossSales?: number;
    discount?: number;
    refund?: number;
    salesCount?: number;
    netSales: number;
    cogs?: number;
    cogsPartner?: number;
    otherIncome?: number;
    cogsBasis?: "purchase" | "recipe";
    purchases?: { bar: number; dapur: number; umum: number };
    netProfitTargetDaily?: number | null;
    costLines?: Array<{ label: string; amount: number }>;
  };
  // P&L bulan berjalan (month-to-date) — untuk tile omzet bulanan.
  profitLoss?: {
    netRevenue: number;
    netProfit: number;
  };
  financeGuard?: {
    healthScore: number;
    level: string;
    brief: string;
  };
  paymentSettlement?: Array<{ method?: string; status: string }>;
  recentOrders: Array<{
    id: string;
    orderNo: string;
    channel: string;
    total: number;
    tableLabel: string;
    paymentMethod: string;
    createdAt: string;
  }>;
};

type ApprovalStats = {
  pending: number;
  pendingHighRisk: number;
  decidedToday: number;
  avgDecideMinutes: number;
};

type AuditStats = {
  eventsToday: number;
  criticalToday: number;
  warningsToday: number;
};

type InventoryItem = {
  id?: string;
  sku?: string;
  name: string;
  onHand: number;
  min: number;
  status: string;
  unit?: string;
};

type OrderRow = {
  id: string;
  orderNo: string;
  total: number;
  status: string;
  channel: string;
  createdAt?: string;
};

type SnapshotData = {
  finance: FinanceOverview | null;
  financeGuard: { healthScore: number; level: string; brief: string } | null;
  pendingSettlements: number;
  approvals: ApprovalStats | null;
  audit: AuditStats | null;
  inventory: InventoryItem[];
  orders: OrderRow[];
  pendingCustomerOrders: number;
  capital: CapitalSnapshot | null;
  loading: boolean;
  error: string | null;
};

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

const compactCurrency = (value: number) => {
  if (value >= 1_000_000) return `Rp${(value / 1_000_000).toFixed(1)}jt`;
  if (value >= 1_000) return `Rp${Math.round(value / 1_000)}K`;
  return currency.format(value);
};

const time = new Intl.DateTimeFormat("id-ID", { timeStyle: "short" });



export function DashboardOwnerSnapshot({
  role,
  onNavigateModule,
}: {
  role?: Role;
  onNavigateModule?: (module: ModuleId) => void;
} = {}) {
  const [data, setData] = useState<SnapshotData>({
    finance: null,
    financeGuard: null,
    pendingSettlements: 0,
    approvals: null,
    audit: null,
    inventory: [],
    orders: [],
    pendingCustomerOrders: 0,
    capital: null,
    loading: true,
    error: null,
  });

  const active = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const load = useCallback(async function refresh() {
    if (active.current || document.hidden) return;
    window.clearTimeout(timer.current);
    setData(d => ({ ...d, loading: true }));
    const controller = new AbortController();
    active.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    const read = (url: string) => fetch(url, { signal: controller.signal, cache: "no-store" });
    try {
      const [financeRes, approvalsRes, auditRes, inventoryRes, ordersRes, capitalRes] =
        await Promise.allSettled([
          read("/api/finance/overview"),
          read("/api/approvals/stats"),
          read("/api/audit/stats"),
          read("/api/inventory"),
          read("/api/orders"),
          read("/api/finance/capital-recovery?period=today"),
        ]);

      const parse = async <T,>(
        result: PromiseSettledResult<Response>,
      ): Promise<T | null> => {
        if (result.status !== "fulfilled" || !result.value.ok) return null;
        try {
          const json = (await result.value.json()) as { data?: T };
          return json.data ?? null;
        } catch {
          return null;
        }
      };

      const overview = await parse<FinanceOverview>(financeRes);
      const day = overview?.today;
      const finance = day && [day.revenue, day.expense, day.orderCount, day.cashCollected, day.nonCashCollected,
        day.netProfit, day.netSales, day.cogs, day.averageOrderValue].every(Number.isFinite) &&
        Array.isArray(day.costLines) && day.costLines.every(line => Number.isFinite(line?.amount))
        ? overview : null;
      const financeGuard = finance?.financeGuard ?? null;
      const settlements = finance?.paymentSettlement;
      const pendingSettlements = Array.isArray(settlements) ? settlements.filter(row =>
        !/^(cash|tunai)$/i.test(row.method?.trim() ?? "") &&
        !/^(settled|verified)$/i.test(row.status)
      ).length : 0;
      const approvals = await parse<ApprovalStats>(approvalsRes);
      const audit = await parse<AuditStats>(auditRes);
      const inventoryData =
        await parse<InventoryItem[] | { rows: InventoryItem[] }>(inventoryRes);
      const stockRows = Array.isArray(inventoryData) ? inventoryData : inventoryData?.rows;
      const inventory = Array.isArray(stockRows) ? stockRows : [];
      const orderData = await parse<OrderRow[]>(ordersRes);
      const orders = Array.isArray(orderData) ? orderData : [];
      const capital = (await parse<{ capital: CapitalSnapshot }>(capitalRes))?.capital ?? null;

      const pendingCustomerOrders = orders.filter(
        (o) =>
          o.status === "pending_cashier" ||
          o.status === "awaiting_payment",
      ).length;

      if (active.current !== controller) return;
      const missing = [
        !finance && "keuangan", !finance?.profitLoss && "laba bulanan",
        !financeGuard && "indikator keuangan", !Array.isArray(settlements) && "rekonsiliasi",
        !approvals && "persetujuan", !audit && "audit", !Array.isArray(stockRows) && "stok",
        !Array.isArray(orderData) && "pesanan", !capital && "balik modal",
      ].filter(Boolean);
      setData({
        finance,
        financeGuard,
        pendingSettlements,
        approvals,
        audit,
        inventory,
        orders,
        pendingCustomerOrders,
        capital,
        loading: false,
        error: missing.length ? "Data belum tersedia — " + missing.join(", ") + ". Coba muat ulang." : null,
      });
    } catch {
      if (active.current !== controller) return;
      setData(d => ({ ...d, loading: false, finance: null, financeGuard: null, pendingSettlements: 0,
        error: "Pembaruan gagal. Data lain mungkin sudah berubah. Coba muat ulang." }));
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        if (!document.hidden) timer.current = window.setTimeout(refresh, 30_000);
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
    const visibility = () => {
      if (document.hidden) stop();
      else void load();
    };
    timer.current = window.setTimeout(load, 0);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      stop();
    };
  }, [load]);

  // Critical alerts dihitung di client dari hasil agregat
  const alerts = useMemo(() => {
    const list: Array<{ tone: "danger" | "warning"; text: string; href?: string }> = [];

    if (data.audit && data.audit.criticalToday > 0) {
      list.push({
        tone: "danger",
        text: `${data.audit.criticalToday} event CRITICAL di audit log hari ini`,
        href: "#",
      });
    }
    if (data.approvals && data.approvals.pendingHighRisk > 0) {
      list.push({
        tone: "danger",
        text: `${data.approvals.pendingHighRisk} approval HIGH RISK menunggu keputusan`,
      });
    }
    if (data.audit && data.audit.warningsToday > 0) {
      list.push({
        tone: "warning",
        text: `${data.audit.warningsToday} warning di audit hari ini`,
      });
    }
    if (data.pendingCustomerOrders > 0) {
      list.push({
        tone: "warning",
        text: `${data.pendingCustomerOrders} customer order menunggu kasir`,
      });
    }
    if (data.pendingSettlements > 0) {
      list.push({
        tone: "warning",
        text: `${data.pendingSettlements} settlement non-cash belum final`,
      });
    }
    if (data.financeGuard?.level === "critical") {
      list.push({
        tone: "danger",
        text: `Finance guard kritis (score ${data.financeGuard.healthScore})`,
      });
    }

    const lowStock = data.inventory.filter(
      (i) => i.status === "low" || (i.onHand !== undefined && i.min !== undefined && i.onHand < i.min),
    );
    if (lowStock.length > 0) {
      list.push({
        tone: "warning",
        text: `${lowStock.length} item inventory stok rendah`,
      });
    }

    return list;
  }, [data]);

  // Top selling items today — derive dari recent orders (rough estimate)
  // Note: untuk akurat butuh aggregation di backend; ini quick view
  const topPaymentMethod = useMemo(() => {
    if (!data.finance) return null;
    const cash = data.finance.today.cashCollected;
    const nonCash = data.finance.today.nonCashCollected;
    if (cash + nonCash === 0) return null;
    return {
      cashPct: Math.round((cash / (cash + nonCash)) * 100),
      nonCashPct: 100 - Math.round((cash / (cash + nonCash)) * 100),
    };
  }, [data.finance]);

  if (data.loading && !data.finance && !data.error) {
    return (
      <div className="rounded-lg border border-[#34343c] bg-[#111116] p-6 text-center text-sm text-[#8f8f99]">
        <RefreshCw className="mx-auto mb-2 size-5 animate-spin text-[#f5a742]" />
        Memuat live snapshot…
      </div>
    );
  }

  return (
    <section data-testid="owner-live" className="min-w-0 space-y-3">
      {role && onNavigateModule ? (
        <GarageConnectedNav
          role={role}
          preset="dashboard"
          activeModule="dashboard"
          onNavigate={onNavigateModule}
        />
      ) : null}
      <div className="rounded-lg border border-[#f5a742]/35 bg-gradient-to-br from-[#f5a742]/8 to-transparent p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="garage-mono text-[11px] uppercase tracking-[0.14em] text-[#f5a742]">
              Owner Snapshot · Live
            </p>
            <h2 className="mt-1 text-lg font-black text-white sm:text-xl">
              Kondisi Operasional GARAGE Saat Ini
            </h2>
            <p className="mt-1 text-xs text-[#b8b8bf]">
              Diperbarui setiap 30 detik saat tab aktif · Pilih kartu untuk membuka detail.
            </p>
          </div>
          <Button data-testid="snapshot-refresh" aria-label="Muat ulang"
            type="button"
            variant="outline"
            size="sm"
            className="garage-press h-9 border-[#4a4a54] text-white"
            onClick={() => void load()}
            aria-busy={data.loading}
            disabled={data.loading}
          >
            <RefreshCw className={`size-3.5 ${data.loading ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {data.error && <p role="alert" data-testid="snapshot-missing" className="mt-3 rounded-md border border-[#f5a742]/45 p-3 text-sm text-[#ffd79a]">{data.error}</p>}
        {/* Critical alerts strip */}
        {alerts.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {alerts.map((alert, idx) => (
              <div
                key={idx}
                className={`flex items-center gap-2 rounded-md border px-3 py-1.5 ${
                  alert.tone === "danger"
                    ? "border-[#d11a2a]/45 bg-[#d11a2a]/10 text-[#ffc2c8]"
                    : "border-[#f5a742]/45 bg-[#f5a742]/10 text-[#ffd79a]"
                }`}
              >
                {alert.tone === "danger" ? (
                  <ShieldAlert className="size-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="size-3.5 shrink-0" />
                )}
                <p className="flex-1 text-xs">{alert.text}</p>
              </div>
            ))}
          </div>
        )}

        {alerts.length === 0 && !data.error && !data.loading && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-[#638dd9]/40 bg-[#638dd9]/10 px-3 py-1.5 text-[#c4d9ff]">
            <ShieldCheck className="size-3.5" />
            <p className="text-xs">Tidak ada peringatan pada data yang diperiksa.</p>
          </div>
        )}
      </div>

      {/* KPI Grid */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <SnapshotCard
          label="Omzet Bersih Hari Ini"
          value={data.finance ? currency.format(data.finance.today.netSales) : "—"}
          sub={data.finance ? `${data.finance.today.salesCount ?? data.finance.today.orderCount} pesanan lunas` : "Data belum tersedia"}
          icon={<DollarSign className="size-4" />}
          tone={(data.finance?.today.netSales ?? 0) > 0 ? "good" : "muted"}
        />
        <SnapshotCard
          label="Omzet Bersih Bulan Ini"
          value={data.finance?.profitLoss && Number.isFinite(data.finance.profitLoss.netRevenue) ? currency.format(data.finance.profitLoss.netRevenue) : "—"}
          sub={data.finance?.profitLoss ? `Laba bersih ${currency.format(data.finance.profitLoss.netProfit)}` : "Data belum tersedia"}
          icon={<DollarSign className="size-4" />}
          tone={(data.finance?.profitLoss?.netRevenue ?? 0) > 0 ? "good" : "muted"}
        />
        <SnapshotCard
          label="Finance Guard"
          value={String(data.financeGuard?.healthScore ?? data.finance?.financeGuard?.healthScore ?? "—")}
          sub={data.financeGuard?.level ?? data.finance?.financeGuard?.level ?? "—"}
          icon={<ShieldCheck className="size-4" />}
          tone={
            !data.financeGuard ? "muted" : data.financeGuard.level === "critical"
              ? "danger"
              : (data.financeGuard?.level ?? data.finance?.financeGuard?.level) === "watch"
                ? "amber"
                : "good"
          }
        />
        <SnapshotCard
          label="Laba Bersih Hari Ini"
          value={data.finance ? currency.format(data.finance.today.netProfit) : "—"}
          sub={data.finance ? `Total biaya ${currency.format(data.finance.today.expense)}` : "Data belum tersedia"}
          icon={
            !data.finance ? null : data.finance.today.netProfit >= 0 ? (
              <TrendingUp className="size-4" />
            ) : (
              <TrendingDown className="size-4" />
            )
          }
          tone={!data.finance ? "muted" : data.finance.today.netProfit >= 0 ? "good" : "danger"}
        />
        <SnapshotCard
          label="Pending Approval"
          value={String(data.approvals?.pending ?? "—")}
          sub={
            !data.approvals ? "Data belum tersedia" : data.approvals.pendingHighRisk
              ? `${data.approvals.pendingHighRisk} high risk`
              : data.approvals?.avgDecideMinutes
                ? `avg ${data.approvals.avgDecideMinutes}m`
                : "no high risk"
          }
          icon={<ShieldCheck className="size-4" />}
          tone={
            (data.approvals?.pendingHighRisk ?? 0) > 0
              ? "danger"
              : (data.approvals?.pending ?? 0) > 0
                ? "amber"
                : "muted"
          }
        />
        <SnapshotCard
          label="Audit Events"
          value={String(data.audit?.eventsToday ?? "—")}
          sub={data.audit ? `${data.audit.criticalToday} kritis · ${data.audit.warningsToday} peringatan` : "Data belum tersedia"}
          icon={<Activity className="size-4" />}
          tone={
            (data.audit?.criticalToday ?? 0) > 0
              ? "danger"
              : (data.audit?.warningsToday ?? 0) > 0
                ? "amber"
                : "muted"
          }
        />
      </div>

      {data.finance?.today.costLines ? <ProfitBreakdown today={data.finance.today} /> : null}
      {data.finance && <Reconciliation finance={data.finance} />}

      {data.capital && data.capital.initialCapital > 0 ? <CapitalRecoveryStrip capital={data.capital} /> : null}

      {/* Attendance hari ini — tombol cepat ke terminal kiosk */}
      <AttendanceTodayWidget
        onOpenAdminLog={
          onNavigateModule ? () => onNavigateModule("team-management") : undefined
        }
      />

      {/* Payment breakdown + Stock alerts */}
      <div className="grid gap-2 sm:grid-cols-2">
        {topPaymentMethod && (
          <div className="rounded-lg border border-[#34343c] bg-[#111116] p-4">
            <div className="flex items-center justify-between">
              <p className="garage-mono text-[10px] uppercase tracking-wide text-[#8f8f99]">
                Penerimaan hari ini
              </p>
              <Link
                href="/os" onClick={(event) => { if (onNavigateModule) { event.preventDefault(); onNavigateModule("finance"); } }}
                className="text-[10px] text-[#f5a742] underline hover:text-[#ffba5a]"
              >
                Buka Keuangan →
              </Link>
            </div>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full border border-[#34343c] bg-[#17171c]">
              <div
                className="h-full bg-[#638dd9]/70 transition-all"
                style={{ width: `${topPaymentMethod.cashPct}%` }}
                title={`Cash ${topPaymentMethod.cashPct}%`}
              />
              <div
                className="h-full bg-[#f5a742]/70 transition-all"
                style={{ width: `${topPaymentMethod.nonCashPct}%` }}
                title={`Non-Cash ${topPaymentMethod.nonCashPct}%`}
              />
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11px]">
              <span className="flex items-center gap-1 text-[#c4d9ff]">
                <span className="size-2 rounded-full bg-[#638dd9]" />
                Cash{" "}
                <span className="font-mono font-bold">
                  {compactCurrency(data.finance?.today.cashCollected ?? 0)}
                </span>{" "}
                ({topPaymentMethod.cashPct}%)
              </span>
              <span className="flex items-center gap-1 text-[#ffd79a]">
                <span className="size-2 rounded-full bg-[#f5a742]" />
                Non-Cash{" "}
                <span className="font-mono font-bold">
                  {compactCurrency(data.finance?.today.nonCashCollected ?? 0)}
                </span>{" "}
                ({topPaymentMethod.nonCashPct}%)
              </span>
            </div>
          </div>
        )}

        {data.inventory.length > 0 && (
          <div className="rounded-lg border border-[#34343c] bg-[#111116] p-4">
            <div className="flex items-center justify-between">
              <p className="garage-mono text-[10px] uppercase tracking-wide text-[#8f8f99]">
                <Package className="mr-1 inline-block size-3" />
                Stock Watch
              </p>
              <span className="text-[10px] text-[#8f8f99]">
                {data.inventory.filter((i) => i.status === "low").length} low ·{" "}
                {data.inventory.filter((i) => i.status === "watch").length} watch
              </span>
            </div>
            <ul className="mt-2 space-y-1">
              {data.inventory
                .filter((i) => i.status === "low" || i.status === "watch")
                .slice(0, 3)
                .map((item) => (
                  <li
                    key={item.sku ?? item.id ?? item.name}
                    className="flex items-center justify-between text-[11px]"
                  >
                    <span className="truncate text-[#d6d6dc]">{item.name}</span>
                    <span
                      className={`font-mono ${
                        item.status === "low" ? "text-[#ffc2c8]" : "text-[#ffd79a]"
                      }`}
                    >
                      {item.onHand} {item.unit ?? ""}
                    </span>
                  </li>
                ))}
              {data.inventory.filter((i) => i.status === "low" || i.status === "watch")
                .length === 0 && (
                <li className="text-[11px] text-[#c4d9ff]">
                  Semua stok aman ✓
                </li>
              )}
            </ul>
          </div>
        )}
      </div>

      {/* Recent activity strip */}
      {data.finance?.recentOrders && data.finance.recentOrders.length > 0 && (
        <div className="rounded-lg border border-[#34343c] bg-[#111116] p-4">
          <div className="flex items-center justify-between">
            <p className="garage-mono text-[10px] uppercase tracking-wide text-[#8f8f99]">
              <Clock className="mr-1 inline-block size-3" />
              Order Terbaru
            </p>
            <span className="text-[10px] text-[#8f8f99]">
              {data.finance.recentOrders.length} record
            </span>
          </div>
          <div className="garage-scroll mt-2 max-h-44 space-y-1 overflow-y-auto">
            {data.finance.recentOrders.slice(0, 6).map((o) => (
              <div
                key={o.id}
                className="flex items-center justify-between gap-2 rounded-md border border-[#23232a] bg-[#17171c] px-3 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[11px] text-white">{o.orderNo}</p>
                  <p className="font-mono text-[10px] text-[#8f8f99]">
                    {o.tableLabel} · {o.channel} · {o.paymentMethod}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-xs font-bold text-[#ffd79a]">
                    {compactCurrency(o.total)}
                  </p>
                  <p className="font-mono text-[10px] text-[#8f8f99]">
                    {time.format(new Date(o.createdAt))}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick-access buttons */}
      <div className="grid gap-2 sm:grid-cols-4">
        <QuickLink
          icon={<DollarSign className="size-4" />}
          label="Finance"
          sub={data.finance ? compactCurrency(data.finance.today.netSales) : "—"}
          onClick={() => onNavigateModule?.("finance")}
        />
        <QuickLink
          icon={<ShieldCheck className="size-4" />}
          label="Approvals"
          sub={`${data.approvals?.pending ?? 0} pending`}
          onClick={() => onNavigateModule?.("approvals")}
        />
        <QuickLink
          icon={<ChefHat className="size-4" />}
          label="Kitchen"
          sub={`${data.pendingCustomerOrders} antrian`}
          onClick={() => onNavigateModule?.("kitchen")}
        />
        <QuickLink
          icon={<Activity className="size-4" />}
          label="Audit Log"
          sub={`${data.audit?.eventsToday ?? 0} hari ini`}
          onClick={() => onNavigateModule?.("audit")}
        />
      </div>
    </section>
  );
}

function SnapshotCard({
  label,
  value,
  sub,
  icon,
  tone = "muted",
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: React.ReactNode;
  tone?: "good" | "amber" | "danger" | "muted";
}) {
  const toneCls = {
    good: "border-[#638dd9]/45 bg-[#638dd9]/8",
    amber: "border-[#f5a742]/45 bg-[#f5a742]/10",
    danger: "border-[#d11a2a]/45 bg-[#d11a2a]/10",
    muted: "border-[#34343c] bg-[#17171c]",
  }[tone];
  const valueCls = {
    good: "text-[#c4d9ff]",
    amber: "text-[#ffd79a]",
    danger: "text-[#ffc2c8]",
    muted: "text-white",
  }[tone];
  return (
    <div className={`rounded-md border p-3 ${toneCls}`}>
      <div className="flex items-center gap-1.5 text-[#b8b8bf]">
        {icon}
        <p className="garage-mono text-[10px] uppercase tracking-wide">{label}</p>
      </div>
      <p className={`mt-1 break-words garage-display text-lg font-bold ${valueCls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-[#8f8f99]">{sub}</p>}
    </div>
  );
}

/** Rincian profit bersih hari ini: omzet bersih − belanja bahan − biaya tetap & lain. */
function ProfitBreakdown({ today }: { today: FinanceOverview["today"] }) {
  const lines = today.costLines ?? [];
  const netSales = today.netSales ?? 0;
  const cogs = today.cogs ?? 0;
  const purchaseMode = (today.cogsBasis ?? "purchase") === "purchase";
  const purchases = today.purchases ?? { bar: 0, dapur: 0, umum: 0 };
  const totalCost = today.expense;
  const partner = today.cogsPartner ?? 0;
  const other = today.otherIncome ?? 0;
  const materialRows = purchaseMode
    ? [
        { label: "Belanja bahan Bar", amount: purchases.bar },
        { label: "Belanja bahan Dapur", amount: purchases.dapur },
        ...(purchases.umum ? [{ label: "Belanja umum", amount: purchases.umum }] : []),
      ]
    : cogs !== partner
      ? [{ label: "HPP resep dan susut", amount: cogs - partner }]
      : [];
  const rows: Array<{ label: string; amount: number; tone: "plus" | "minus" }> = [
    { label: "Omzet bersih", amount: netSales, tone: "plus" },
    ...(other ? [{ label: "Pendapatan sponsor", amount: other, tone: "plus" as const }] : []),
    ...(partner ? [{ label: "Biaya mitra tercatat", amount: partner, tone: "minus" as const }] : []),
    ...materialRows.map((row) => ({ ...row, tone: "minus" as const })),
    ...lines.map((line) => ({ label: line.label, amount: line.amount, tone: "minus" as const })),
  ];
  const difference = today.netProfit - rows.reduce((sum, row) =>
    sum + (row.tone === "plus" ? row.amount : -row.amount), 0);
  const target = today.netProfitTargetDaily ?? null;
  const gap = target !== null ? today.netProfit - target : null;
  return (
    <section className="rounded-md border border-[#34343c] bg-[#17171c] p-3" aria-label="Rincian profit bersih hari ini">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="garage-mono text-[11px] uppercase tracking-wide text-[#c9c9d1]">
          Laba bersih hari ini = omzet bersih + pendapatan lain − HPP − biaya lainnya
        </p>
        <p className="text-[11px] text-[#a6a6b0]">
          Total biaya hari ini <span className="font-semibold text-[#ffd79a]">{currency.format(totalCost)}</span>
        </p>
      </div>
      {[today.grossSales, today.discount, today.refund].every(Number.isFinite) && (
        <p className="mt-2 text-xs text-[#c9c9d1]">
          Semua outlet · Omzet bruto {currency.format(today.grossSales!)} − diskon {currency.format(today.discount!)} − refund {currency.format(today.refund!)}
        </p>
      )}
      <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3 border-b border-[#26262d] py-1 text-xs">
            <dt className="min-w-0 truncate text-[#c9c9d1]">{row.label}</dt>
            <dd className={`shrink-0 font-mono font-semibold ${row.tone === "plus" ? "text-white" : "text-[#ffc2c8]"}`}>
              {(row.tone === "minus" ? -row.amount : row.amount) < 0 ? "−" : "+"}
              {currency.format(Math.abs(row.amount))}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold text-white">Laba bersih</span>
        <span className={`font-mono font-bold ${today.netProfit < 0 ? "text-[#ffc2c8]" : "text-[#c4d9ff]"}`}>
          {today.netProfit < 0 ? "−" : ""}
          {currency.format(Math.abs(today.netProfit))}
        </span>
      </div>
      {difference !== 0 && <p role="alert" className="mt-2 text-xs text-[#ffd79a]">
        Selisih laba dengan rincian {currency.format(difference)}. Periksa laporan Keuangan sebelum membagikan laba.
      </p>}
      {target !== null && gap !== null ? (
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <span className="text-[#c9c9d1]">Target profit hari ini {currency.format(target)}</span>
          <span className={`font-mono font-semibold ${gap >= 0 ? "text-[#c4d9ff]" : "text-[#ffd79a]"}`}>
            {gap >= 0 ? `Di atas target +${currency.format(gap)}` : `Kurang ${currency.format(-gap)} dari target`}
          </span>
        </div>
      ) : null}
      <p className="mt-1 text-[11px] text-[#a6a6b0]">
        {purchaseMode ? "Belanja bahan mengikuti penerimaan gudang." : "HPP bahan mengikuti resep dan susut."}{" "}
        Upah dapat memakai tarif standar. Setoran bank tidak menambah laba.
      </p>
    </section>
  );
}

function Reconciliation({ finance }: { finance: FinanceOverview }) {
  const { reconciliation: report, partnerBalance } = finance;
  const money = (value?: number | null) =>
    value != null && Number.isSafeInteger(value) ? currency.format(value) : "Belum tersedia";
  const rows = report ? [
    { title: "Tunai saat tutup shift", row: report.cash, labels: ["Seharusnya", "Dihitung"], unit: "shift" },
    { title: "QRIS yang dicocokkan", row: report.qris, labels: ["Sistem", "BNI"], unit: "shift" },
    { title: "Setoran dikonfirmasi", row: report.bank, labels: ["Disetor", "Mutasi bank"], unit: "setoran" },
  ] : [];
  return (
    <section className="rounded-md border border-[#34343c] bg-[#17171c] p-3 text-xs text-[#e3e3eb]" aria-label="Rekonsiliasi outlet">
      <h3 className="text-sm font-semibold text-white">Rekonsiliasi · {finance.outletCode || "Outlet aktif"}</h3>
      {report ? (
        <>
          <p className="mt-1 text-[#c9c9d1]">Hari usaha {report.date} · {report.closed} shift ditutup · Setoran mengikuti tanggal konfirmasi.</p>
          <div className="mt-3 grid gap-2 lg:grid-cols-3">
            {rows.map(({ title, row, labels, unit }) => (
              <div key={title} className="min-w-0 rounded-md border border-[#34343c] p-3">
                <h4 className="font-semibold text-white">{title} · {row.compared} {unit}</h4>
                {row.compared > 0 ? (
                  <dl className="mt-2 space-y-1">
                    {[row.recorded, row.received, row.short, row.over].map((value, index) => (
                      <div key={index} className="flex flex-wrap justify-between gap-x-2">
                        <dt>{[...labels, "Kurang", "Lebih"][index]}</dt>
                        <dd className={index >= 2 && value > 0 ? "font-mono text-[#ffd79a]" : "font-mono"}>{money(value)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : <p className="mt-2 text-[#c9c9d1]">Belum ada pembanding</p>}
              </div>
            ))}
          </div>
          <p className="mt-2 text-[#ffd79a]">QRIS tercatat belum dicocokkan {money(report.qris.unchecked)}</p>
          {(report.cash.missing > 0 || report.qris.missing > 0) && (
            <p className="mt-1 text-[#ffc2c8]">Data shift tidak lengkap · Tunai {report.cash.missing} · QRIS {report.qris.missing}</p>
          )}
        </>
      ) : <p role="status" className="mt-2 text-[#ffd79a]">Rekonsiliasi belum tersedia. Muat ulang untuk mencoba lagi.</p>}
      <div className="mt-3 border-t border-[#34343c] pt-2">
        <h4 className="font-semibold">Semua periode · outlet aktif</h4>
        <p className="mt-1">Setoran bank menunggu konfirmasi <strong>{money(report?.bank.inTransit)}</strong></p>
        <p>Sisa setoran mitra disetujui <strong>{money(partnerBalance)}</strong></p>
        <p className="mt-1 text-[#c9c9d1]">Setoran bank memindahkan uang. Sisa kewajiban mitra tidak dikurangkan lagi dari laba. Angka ini tidak menunjukkan saldo rekening.</p>
      </div>
    </section>
  );
}

function QuickLink({
  icon,
  label,
  sub,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  sub: string;
  onClick?: () => void;
}) {
  return (
    <div 
      onClick={onClick}
      className={`group flex items-center gap-2 rounded-md border border-[#34343c] bg-[#17171c] p-3 transition-colors ${onClick ? "cursor-pointer hover:border-[#f5a742]/45 hover:bg-[#f5a742]/8" : ""}`}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-[#34343c] bg-[#111116] text-[#f5a742]">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-white">{label}</p>
        <p className="font-mono text-[10px] text-[#8f8f99]">{sub}</p>
      </div>
      <ArrowRight className="size-3.5 text-[#8f8f99] transition-transform group-hover:translate-x-0.5 group-hover:text-[#f5a742]" />
    </div>
  );
}

type CapitalSnapshot = {
  methodLabel: string;
  initialCapital: number;
  recovered: number;
  remaining: number;
  recoveryPct: number;
  roiPct: number | null;
  avgMonthlyNetProfit: number | null;
  estimatedPaybackMonths: number | null;
  openingStockPurchases?: number;
  target?: {
    monthly: number;
    daily: number;
    monthToDateTarget: number;
    monthToDateActual: number;
    monthToDateAchievementPct: number | null;
    status: "ABOVE" | "BELOW";
    paybackMonths: number | null;
    paybackDate: string | null;
  } | null;
};

const monthYear = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const paybackLabel = (months: number | null) =>
  months === null ? "Belum bisa diproyeksi" : months === 0 ? "Lunas" : `± ${months.toLocaleString("id-ID")} bulan`;

/** Balik modal dengan patokan target profit bersih (detail & metode di Finance Control). */
function CapitalRecoveryStrip({ capital }: { capital: CapitalSnapshot }) {
  const target = capital.target ?? null;
  const items: Array<{ label: string; value: string; sub?: string; tone?: "danger" | "good" | "amber" }> = [
    target
      ? {
          label: "Target profit bersih",
          value: `${currency.format(target.monthly)}/bln`,
          sub: `≈ ${currency.format(target.daily)}/hari`,
          tone: "amber",
        }
      : { label: "Target profit bersih", value: "Belum diisi", sub: "Isi di Finance → Pengaturan", tone: "amber" },
    target
      ? {
          label: "Bulan ini vs target",
          value: `${currency.format(target.monthToDateActual)}`,
          sub: `target s/d hari ini ${currency.format(target.monthToDateTarget)}${
            target.monthToDateAchievementPct !== null ? ` · ${target.monthToDateAchievementPct.toLocaleString("id-ID")}%` : ""
          }`,
          tone: target.status === "ABOVE" ? "good" : "danger",
        }
      : { label: "Bulan ini vs target", value: "—" },
    target
      ? {
          label: "Balik modal sesuai target",
          value: paybackLabel(target.paybackMonths),
          sub: target.paybackDate ? `perkiraan ${monthYear.format(new Date(`${target.paybackDate}T00:00:00Z`))}` : undefined,
        }
      : { label: "Balik modal sesuai target", value: "—" },
    {
      label: "Laju aktual (30 hari)",
      value: paybackLabel(capital.estimatedPaybackMonths),
      sub:
        capital.avgMonthlyNetProfit === null ? "belum ada data" : `rata-rata ${currency.format(capital.avgMonthlyNetProfit)}/bln`,
      tone: (capital.avgMonthlyNetProfit ?? 0) < 0 ? "danger" : undefined,
    },
    { label: "Modal awal", value: currency.format(capital.initialCapital) },
    {
      label: "Modal kembali",
      value: currency.format(capital.recovered),
      sub: `${capital.recoveryPct.toLocaleString("id-ID")}% · ROI ${capital.roiPct === null ? "—" : `${capital.roiPct.toLocaleString("id-ID")}%`}`,
      tone: capital.recovered < 0 ? "danger" : undefined,
    },
    { label: "Sisa balik modal", value: currency.format(capital.remaining) },
    {
      label: "Stok awal (bagian modal)",
      value: currency.format(capital.openingStockPurchases ?? 0),
      sub: "belanja gudang sebelum mulai usaha",
    },
  ];
  const toneCls = { danger: "text-[#ffc2c8]", good: "text-[#c4d9ff]", amber: "text-[#ffd79a]" } as const;
  return (
    <section className="rounded-lg border border-[#34343c] bg-[#111116] p-4" aria-label="Balik modal">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="garage-mono text-[11px] uppercase tracking-wide text-[#ffd08a]">Balik modal · patokan target profit bersih</p>
        <a href="/control/financial" className="text-xs font-semibold text-[#d6d6dc] underline-offset-2 hover:underline">
          Detail
        </a>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded bg-white/10" aria-hidden>
        <div className="h-full bg-[#f5a742]" style={{ width: `${Math.max(0, Math.min(100, capital.recoveryPct))}%` }} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-[11px] text-[#b8b8bf]">{item.label}</dt>
            <dd className={`garage-mono break-words text-sm font-bold tabular-nums ${item.tone ? toneCls[item.tone] : "text-white"}`}>
              {item.value}
            </dd>
            {item.sub ? <dd className="break-words text-[11px] text-[#a6a6b0]">{item.sub}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}
