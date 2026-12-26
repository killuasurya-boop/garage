"use client";

import { useStaffDetail } from "./use-staff-detail";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GARAGE_TAGS } from "@/lib/garage-cache";
import { useGarageQuery } from "@/lib/use-garage-query";
import {
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Download,
  FileText,
  Loader2,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

import {
  CHANNEL_GROUP_LABEL,
  CHANNEL_GROUPS,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUSES,
  paymentStatusOf,
  type ChannelGroup,
  type PaymentStatus,
} from "@/lib/payment-status";
import { OrderAdminActions, type OrderAdminTarget } from "@/components/garage/order-admin-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { GarageApiError, garageApi } from "@/lib/api-client";
import { printThermal } from "@/lib/print-client";
import { claimReprint } from "@/lib/reprint-guard";
import { CashierRulesPanel } from "@/components/garage/cashier-rules-panel";
import {
  GarageEmpty,
  GarageError,
  GarageLoadingRows,
} from "@/components/garage/garage-state-display";

const fmtRp = (n: number | null | undefined) =>
  n == null ? "—" : `Rp ${new Intl.NumberFormat("id-ID").format(Math.round(n))}`;

const fmtDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("id-ID", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Jakarta",
      })
    : "—";

const STATUS_LABELS: Record<string, string> = {
  paid: "Lunas",
  pending_cashier: "Menunggu Kasir",
  awaiting_payment: "Menunggu Bayar",
  accepted: "Diproses",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
  refunded: "Direfund",
  void: "Void",
  voided: "Dibatalkan (void)",
};

const PAYMENT_LABELS: Record<string, string> = {
  cash: "Tunai",
  qris: "QRIS",
  transfer: "Transfer Bank",
  card: "Kartu",
  ewallet: "E-Wallet",
};

const labelForMethod = (method: string | null | undefined) =>
  !method ? "—" : PAYMENT_LABELS[method.toLowerCase()] ?? method.toUpperCase();

/** Status pembayaran (Pending/Lunas/Gagal) + status order bila berbeda. */
function statusBadge(status: string, paymentStatus?: PaymentStatus) {
  const label = STATUS_LABELS[status] ?? status;
  const payment = paymentStatus ?? paymentStatusOf({ status });
  const tone =
    payment === "paid"
      ? "border-emerald-600/40 bg-emerald-600/15 text-emerald-300"
      : payment === "cancelled" || payment === "refund"
        ? "border-rose-600/40 bg-rose-600/15 text-rose-300"
        : "border-[#f5a742]/50 bg-[#f5a742]/15 text-[#ffd08a]";
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Badge className={tone}>{PAYMENT_STATUS_LABEL[payment]}</Badge>
      {label !== PAYMENT_STATUS_LABEL[payment] ? (
        <span className="text-[11px] text-zinc-300">{label}</span>
      ) : null}
    </div>
  );
}

type SalesRow = {
  id: string;
  orderNo: string;
  invoiceNo: string;
  invoiceTrackingToken: string | null;
  invoiceWebUrl: string | null;
  whatsappInvoiceUrl: string | null;
  createdAt: string;
  customer: {
    name: string;
    phone: string | null;
    isMember: boolean;
    memberLevel: string | null;
  };
  channel: string;
  channelGroup: ChannelGroup;
  tableLabel: string;
  status: string;
  paymentStatus: PaymentStatus;
  archived: boolean;
  payment: { method: string | null; status: string | null; amount: number | null };
  total: number;
};

type ListResponse = {
  rows: SalesRow[];
  total: number;
  hasMore: boolean;
};

function adminTargetFor(data: OrderReceiptData): OrderAdminTarget {
  const captured = data.payments.find((p) => p.status === "captured") ?? data.payments[0];
  return {
    id: data.order.id,
    orderNo: data.order.orderNo,
    status: data.order.status,
    paymentStatus: data.order.paymentStatus,
    paymentMethod: captured?.method ?? null,
    archived: data.order.archived,
    total: data.order.total,
    tableLabel: data.order.tableLabel,
    customerName: data.order.customerName,
    customerPhone: data.order.customerPhone,
    customerNote: data.order.customerNote,
  };
}

type OrderReceiptData = {
  order: {
    id: string;
    orderNo: string;
    invoiceNo: string;
    invoiceTrackingToken: string | null;
    invoiceWebUrl: string | null;
    status: string;
    channel: string;
    tableLabel: string;
    customerName: string | null;
    customerPhone: string | null;
    customerNote: string | null;
    subtotal: number;
    service: number;
    tax: number;
    discount: number;
    total: number;
    createdAt: string;
    paymentStatus: PaymentStatus;
    paidAmount: number;
    balanceDue: number;
    paidAt: string | null;
    archived: boolean;
    archiveReason: string | null;
    channelGroup: ChannelGroup;
  };
  outlet: { code: string | null; name: string | null } | null;
  cashier: { id: string | null; name: string | null } | null;
  items: Array<{
    itemName: string;
    variantLabel: string;
    unitPrice: number;
    qty: number;
    lineTotal: number;
  }>;
  payments: Array<{
    method: string;
    amount: number;
    status: string;
    createdAt: string;
    metadata: Record<string, unknown>;
  }>;
};

export function SalesHistoryView({ canDeleteInvoice = false }: { canDeleteInvoice?: boolean } = {}) {
  // canDeleteInvoice = Owner/Manajer → semua aksi administratif order/invoice.
  const isAdmin = canDeleteInvoice;
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const waitingForSearch = search.trim() !== appliedSearch;
  useEffect(() => {
    if (!waitingForSearch) return;
    const timer = window.setTimeout(() => setAppliedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search, waitingForSearch]);
  const [status, setStatus] = useState<string>("all");
  const [method, setMethod] = useState<string>("all");
  const [orderStatus, setOrderStatus] = useState<string>("all");
  const [channelGroup, setChannelGroup] = useState<string>("all");
  const [archived, setArchived] = useState<"exclude" | "only">("exclude");
  const [notice, setNotice] = useState<string | null>(null);
  // Tanggal hari ini menurut WIB (toISOString = UTC → 00:00–07:00 WIB jadi "kemarin").
  const today = useMemo(
    () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()),
    [],
  );
  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Query string dari filter aktif. Dipakai juga sebagai `key` agar useGarageQuery
  // refetch saat filter berubah.
  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    if (appliedSearch) params.set("search", appliedSearch);
    if (status !== "all") params.set("paymentStatus", status);
    if (method !== "all") params.set("paymentMethod", method);
    if (orderStatus !== "all") params.set("status", orderStatus);
    if (channelGroup !== "all") params.set("channelGroup", channelGroup);
    if (archived === "only") params.set("archived", "only");
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    params.set("limit", "100");
    return params.toString();
  }, [appliedSearch, status, method, orderStatus, channelGroup, archived, dateFrom, dateTo]);

  // Membaca via cache-aware hook. Auto-refetch saat tag `orders` di-invalidate
  // (mis. setelah void order / order baru di modul lain). `load` = refetch.
  const {
    data,
    error,
    loading: requesting,
    refetch,
  } = useGarageQuery<{ key: string; result: ListResponse }>(
    async () => ({ key: queryString, result: await garageApi.get<ListResponse>(`/api/orders/history?${queryString}`) }),
    { tags: GARAGE_TAGS.orders, key: queryString },
  );
  const loading = requesting || waitingForSearch;
  const result = !waitingForSearch && data?.key === queryString && !error ? data.result : null;
  const rows = result?.rows ?? [];
  const total = result?.total ?? 0;
  const load = () => {
    if (waitingForSearch) setAppliedSearch(search.trim());
    else refetch();
  };

  const focusOrder = useRef<string | null>(null);
  const detail = useStaffDetail("/sales-history", setSelectedId);
  if (selectedId) {
    return (
      <OrderDetailView
        key={selectedId}
        orderId={selectedId}
        isAdmin={isAdmin}
        onBack={detail.close}
      />
    );
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--gos-status-danger)]">
            Penjualan
          </p>
          <h1 className="text-2xl font-bold text-white">Riwayat Penjualan</h1>
          <p className="text-sm text-zinc-400">
            Cari order lama, cetak struk ulang, kirim invoice ke customer.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={requesting && !waitingForSearch}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </header>

      <CashierRulesPanel />

      {/* Filter bar */}
      <Card className="border-zinc-700 bg-zinc-900/40">
        <CardContent className="grid gap-3 p-4 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="mb-1 block text-xs uppercase tracking-wide text-[var(--gos-text-muted)]">
              Cari
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--gos-text-muted)]" />
              <Input aria-label="Cari penjualan"
                className="pl-9"
                placeholder="No invoice/order, nama, HP, atau meja…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) load();
                }}
              />
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs uppercase tracking-wide text-zinc-400">
              Status bayar
            </label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger data-testid="history-filter-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua status</SelectItem>
                {PAYMENT_STATUSES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {PAYMENT_STATUS_LABEL[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs uppercase tracking-wide text-zinc-400">
              Metode
            </label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger data-testid="history-filter-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua metode</SelectItem>
                <SelectItem value="Cash">Tunai (Cash)</SelectItem>
                <SelectItem value="QRIS">QRIS</SelectItem>
                <SelectItem value="Transfer">Transfer</SelectItem>
                <SelectItem value="E-Wallet">E-Wallet</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs uppercase tracking-wide text-zinc-400">
              Status order
            </label>
            <Select value={orderStatus} onValueChange={setOrderStatus}>
              <SelectTrigger data-testid="history-filter-order-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua order</SelectItem>
                <SelectItem value="pending_cashier">Menunggu kasir</SelectItem>
                <SelectItem value="accepted">Diproses</SelectItem>
                <SelectItem value="awaiting_payment">Menunggu bayar</SelectItem>
                <SelectItem value="paid">Selesai (lunas)</SelectItem>
                <SelectItem value="voided">Dibatalkan</SelectItem>
                <SelectItem value="rejected">Ditolak</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs uppercase tracking-wide text-zinc-400">
              Jenis pesanan
            </label>
            <Select value={channelGroup} onValueChange={setChannelGroup}>
              <SelectTrigger data-testid="history-filter-channel">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua jenis</SelectItem>
                {CHANNEL_GROUPS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {CHANNEL_GROUP_LABEL[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs uppercase tracking-wide text-[var(--gos-text-muted)]">
              Dari
            </label>
            <Input aria-label="Dari"
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs uppercase tracking-wide text-[var(--gos-text-muted)]">
              Sampai
            </label>
            <Input aria-label="Sampai"
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
          {isAdmin ? (
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs uppercase tracking-wide text-zinc-400">
                Arsip
              </label>
              <Select value={archived} onValueChange={(value) => setArchived(value as "exclude" | "only")}>
                <SelectTrigger data-testid="history-filter-archived">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="exclude">Invoice aktif</SelectItem>
                  <SelectItem value="only">Arsip / dihapus</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <div className="flex items-end md:col-span-2">
            <Button
              className="w-full bg-[#d11a2a] hover:bg-[#b8131f]"
              onClick={() => void load()}
              disabled={requesting && !waitingForSearch}
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
              Cari
            </Button>
          </div>
        </CardContent>
      </Card>

      {notice ? (
        <Card className="border-emerald-600/40 bg-emerald-950/20 text-emerald-200">
          <CardContent className="flex items-center justify-between gap-2 p-3 text-sm" role="status">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Tutup" className="text-xs opacity-70 hover:opacity-100">
              <X className="h-4 w-4" />
            </button>
          </CardContent>
        </Card>
      ) : null}

      {error && !waitingForSearch && (
        <GarageError
          title="Gagal memuat riwayat penjualan"
          message={error}
          onRetry={load}
        />
      )}

      {/* Results */}
      <Card className="border-zinc-700 bg-zinc-900/40">
        <CardContent className="p-0">
          <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
            <p className="text-sm font-semibold text-white">
              {loading ? "Memuat penjualan…" : error ? "Data belum tersedia" : total + " hasil ditemukan"}
            </p>
            {loading && (
              <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
            )}
          </div>

          {loading && rows.length === 0 ? (
            <div className="p-4">
              <GarageLoadingRows count={5} showHeader={false} />
            </div>
          ) : error ? null : rows.length === 0 ? (
            <div className="p-4">
              <GarageEmpty
                icon={Receipt}
                title="Tidak ada order pada filter ini"
                description="Ubah rentang tanggal, status, atau metode pembayaran untuk lihat hasil lain."
              />
            </div>
          ) : (
            <div data-sales-scroll className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="bg-zinc-950/40 text-xs uppercase text-[var(--gos-text-muted)]">
                  <tr>
                    <th className="px-4 py-2 text-left">Waktu</th>
                    <th className="px-4 py-2 text-left">Invoice</th>
                    <th className="px-4 py-2 text-left">Customer</th>
                    <th className="px-4 py-2 text-left">Meja</th>
                    <th className="px-4 py-2 text-left">Jenis</th>
                    <th className="px-4 py-2 text-left">Bayar</th>
                    <th className="px-4 py-2 text-left">Status</th>
                    <th className="px-4 py-2 text-right">Total</th>
                    <th className="px-4 py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className="text-zinc-200 hover:bg-zinc-900/60"
                    >
                      <td className="px-4 py-2 text-xs">
                        <div className="font-mono">{fmtDateTime(r.createdAt)}</div>
                      </td>
                      <td className="px-4 py-2">
                        <div className="font-mono text-xs font-semibold text-white">
                          {r.invoiceNo}
                        </div>
                        <div className="text-[10px] text-[var(--gos-text-muted)]">
                          {r.orderNo}
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <div className="text-sm">{r.customer.name}</div>
                        {r.customer.phone && (
                          <div className="text-[10px] text-[var(--gos-text-muted)]">
                            {r.customer.phone}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2">{r.tableLabel}</td>
                      <td className="px-4 py-2 text-zinc-300">
                        {CHANNEL_GROUP_LABEL[r.channelGroup] ?? r.channel}
                        {r.archived ? (
                          <span className="ml-1 rounded border border-zinc-600 px-1 text-[10px] text-zinc-300">Arsip</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-xs">
                        {labelForMethod(r.payment.method)}
                      </td>
                      <td className="px-4 py-2">{statusBadge(r.status, r.paymentStatus)}</td>
                      <td className="px-4 py-2 text-right font-bold">
                        {fmtRp(r.total)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            ref={(button) => {
                              if (button && focusOrder.current === r.id) {
                                focusOrder.current = null;
                                button.focus({ preventScroll: true });
                              }
                            }}
                            onClick={() => {
                              focusOrder.current = r.id;
                              detail.open(r.id);
                            }}
                          >
                            <FileText className="h-3 w-3" />
                            Detail
                          </Button>
                          {isAdmin ? (
                            <OrderAdminActions
                              variant="menu"
                              target={{
                                id: r.id,
                                orderNo: r.orderNo,
                                status: r.status,
                                paymentStatus: r.paymentStatus,
                                paymentMethod: r.payment.method,
                                archived: r.archived,
                                total: r.total,
                                tableLabel: r.tableLabel,
                                // "Guest Customer" = placeholder daftar, bukan nama tersimpan.
                                customerName: r.customer.name === "Guest Customer" ? null : r.customer.name,
                                customerPhone: r.customer.phone,
                              }}
                              onChanged={(message) => {
                                setNotice(message);
                                void load();
                              }}
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function OrderDetailView({
  orderId,
  isAdmin,
  onBack,
}: {
  orderId: string;
  isAdmin: boolean;
  onBack: () => void;
}) {
  const [data, setData] = useState<OrderReceiptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printResult, setPrintResult] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const pending = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const timeout = window.setTimeout(() => request.abort(), 30000);
    setData(null);
    setLoading(true);
    setError(null);
    try {
      const res = await garageApi.get<OrderReceiptData>(
        `/api/orders/${orderId}/receipt`,
        { signal: request.signal, cache: "no-store" },
      );
      if (pending.current !== request) return;
      if (res?.order?.id !== orderId) throw new Error("Detail tidak sesuai dengan penjualan yang dipilih. Coba lagi.");
      setData(res);
    } catch (err) {
      if (pending.current !== request) return;
      if (request.signal.aborted) {
        setError("Waktu memuat detail habis. Periksa koneksi dan coba lagi.");
        return;
      }
      setError(
        err instanceof GarageApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Gagal memuat detail order.",
      );
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === request) {
        pending.current = null;
        setLoading(false);
      }
    }
  }, [orderId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch detail on mount
    void load();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [load]);

  const pdfUrl = useMemo(
    () => `/api/orders/${orderId}/invoice`,
    [orderId],
  );

  async function reprintThermal() {
    if (!data) return;
    setPrinting(true);
    setPrintResult(null);
    const claim = await claimReprint(data.order.id);
    if (!claim.ok) {
      setPrintResult(claim.message);
      setPrinting(false);
      return;
    }
    try {
      const payment = data.payments[0];
      const cashReceivedMeta =
        (payment?.metadata as { cashReceived?: number })?.cashReceived ?? null;
      const changeMeta =
        (payment?.metadata as { change?: number })?.change ?? null;

      const receipt = {
        invoiceNo: data.order.invoiceNo,
        orderNo: data.order.orderNo,
        createdAt: data.order.createdAt,
        outlet: data.outlet
          ? { name: data.outlet.name, code: data.outlet.code }
          : null,
        cashier: data.cashier ? { name: data.cashier.name } : null,
        payment: payment
          ? {
              method: payment.method,
              provider:
                (payment.metadata as { provider?: string })?.provider ?? null,
              reference:
                (payment.metadata as { reference?: string })?.reference ?? null,
              cashReceived: cashReceivedMeta,
              change: changeMeta,
            }
          : null,
        items: data.items.map((it) => ({
          itemName: it.itemName,
          variantLabel: it.variantLabel,
          qty: it.qty,
          unitPrice: it.unitPrice,
          lineTotal: it.lineTotal,
        })),
        subtotal: data.order.subtotal,
        service: data.order.service,
        tax: data.order.tax,
        discount: data.order.discount,
        total: data.order.total,
        invoiceWebUrl: data.order.invoiceWebUrl,
        tableLabel: data.order.tableLabel,
        customer: { name: data.order.customerName },
        paymentStatus: data.order.paymentStatus,
        paidAmount: data.order.paidAmount,
        isReprint: true,
        reprintAt: new Date().toISOString(),
      };

      const response = await printThermal({ receipt });
      const res = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        printer?: string;
        error?: { message?: string };
      };
      setPrintResult(
        response.ok && res.success
          ? `Tercetak${res.printer ? ` ke ${res.printer}` : ""}.`
          : res.error?.message || "Print gagal — cek thermal printer / agen cetak lokal.",
      );
    } catch (err) {
      setPrintResult(
        err instanceof Error ? `Gagal: ${err.message}` : "Print gagal.",
      );
    } finally {
      setPrinting(false);
    }
  }

  async function copyInvoiceLink() {
    if (!data?.order.invoiceWebUrl) return;
    try {
      const url = new URL(data.order.invoiceWebUrl, window.location.origin)
        .toString();
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setPrintResult("Gagal menyalin tautan invoice. Periksa izin papan klip browser.");
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" size="sm" data-pos-back onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          Kembali
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={loading || !data}
            onClick={() => void reprintThermal()}
          >
            {printing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Printer className="h-4 w-4" />
            )}
            Cetak Struk Ulang
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={loading || !data?.order.invoiceWebUrl}
            onClick={() => void copyInvoiceLink()}
          >
            {copied ? (
              <Check className="h-4 w-4 text-emerald-400" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
            {copied ? "Tersalin" : "Salin Link Invoice"}
          </Button>
          <Button
            size="sm"
            className="bg-[#d11a2a] hover:bg-[#b8131f]"
            disabled={loading || !data}
            onClick={() => window.open(pdfUrl, "_blank")}
          >
            <Download className="h-4 w-4" />
            Download PDF
          </Button>
        </div>
      </header>
      {isAdmin && data ? (
        <Card className="border-zinc-700 bg-zinc-900/40">
          <CardContent className="space-y-2 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Kelola transaksi (Owner/Manajer)</p>
            <OrderAdminActions
              target={adminTargetFor(data)}
              onChanged={(message) => {
                setPrintResult(message);
                void load();
              }}
            />
          </CardContent>
        </Card>
      ) : null}

      {printResult && (
        <Card
          className={`${
            printResult.startsWith("Gagal")
              ? "border-rose-600/40 bg-rose-950/20 text-rose-200"
              : "border-emerald-600/40 bg-emerald-950/20 text-emerald-200"
          }`}
        >
          <CardContent className="flex items-center justify-between gap-2 p-3 text-sm">
            <span>{printResult}</span>
            <button aria-label="Tutup pesan"
              type="button"
              onClick={() => setPrintResult(null)}
              className="text-xs opacity-60 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </CardContent>
        </Card>
      )}

      {error && (
        <Card className="border-rose-600/40 bg-rose-950/20">
          <CardContent role="alert" className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-rose-200">
            <span>{error}</span>
            <Button type="button" variant="outline" onClick={() => void load()} disabled={loading}>Coba lagi</Button>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <Card className="border-zinc-700 bg-zinc-900/40">
          <CardContent className="flex items-center gap-2 p-6 text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Memuat detail order…
          </CardContent>
        </Card>
      ) : !data || error ? null : (
        <>
          <Card className="border-zinc-700 bg-zinc-900/40">
            <CardContent className="grid gap-4 p-4 md:grid-cols-2">
              <div>
                <p className="text-xs uppercase text-[var(--gos-text-muted)]">Invoice</p>
                <p className="font-mono text-lg font-bold text-white">
                  {data.order.invoiceNo}
                </p>
                <p className="text-xs text-[var(--gos-text-muted)]">{data.order.orderNo}</p>
              </div>
              <div className="md:text-right">
                <p className="text-xs uppercase text-[var(--gos-text-muted)]">Total</p>
                <p className="text-xl font-bold text-[var(--gos-status-danger)]">
                  {fmtRp(data.order.total)}
                </p>
                <div className="mt-1 inline-block">
                  {statusBadge(data.order.status, data.order.paymentStatus)}
                </div>
                {data.order.archived ? (
                  <p className="mt-1 text-xs text-zinc-300">Diarsip{data.order.archiveReason ? ` · ${data.order.archiveReason}` : ""}</p>
                ) : null}
              </div>

              <div>
                <p className="text-xs uppercase text-[var(--gos-text-muted)]">Customer</p>
                <p className="text-white">
                  {data.order.customerName ?? "Guest"}
                </p>
                {data.order.customerPhone && (
                  <p className="text-xs text-zinc-400">
                    {data.order.customerPhone}
                  </p>
                )}
              </div>
              <div className="md:text-right">
                <p className="text-xs uppercase text-[var(--gos-text-muted)]">Kasir</p>
                <p className="text-white">{data.cashier?.name ?? "—"}</p>
                <p className="text-xs text-zinc-300">
                  <Calendar className="mr-1 inline h-3 w-3" />
                  Order {fmtDateTime(data.order.createdAt)}
                </p>
                <p className="text-xs text-zinc-300">
                  Bayar {data.order.paidAt ? fmtDateTime(data.order.paidAt) : "—"}
                </p>
              </div>

              <div>
                <p className="text-xs uppercase text-[var(--gos-text-muted)]">Meja</p>
                <p className="text-white">{data.order.tableLabel}</p>
                <p className="text-xs text-zinc-300">{CHANNEL_GROUP_LABEL[data.order.channelGroup] ?? data.order.channel}</p>
              </div>
              {data.outlet && (
                <div className="md:text-right">
                  <p className="text-xs uppercase text-[var(--gos-text-muted)]">Outlet</p>
                  <p className="text-white">{data.outlet.name}</p>
                  <p className="text-xs text-zinc-400">{data.outlet.code}</p>
                </div>
              )}

              {data.order.customerNote && (
                <div className="md:col-span-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-200">
                  Catatan: {data.order.customerNote}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-zinc-700 bg-zinc-900/40">
            <CardContent className="p-0">
              <div className="border-b border-zinc-800 px-4 py-2 text-sm font-semibold">
                Rincian Pesanan ({data.items.length} item)
              </div>
              <table className="w-full text-sm">
                <thead className="text-xs uppercase text-[var(--gos-text-muted)]">
                  <tr>
                    <th className="px-4 py-2 text-left">Item</th>
                    <th className="px-4 py-2 text-right">Qty</th>
                    <th className="px-4 py-2 text-right">Harga</th>
                    <th className="px-4 py-2 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {data.items.map((it, i) => (
                    <tr key={i} className="text-zinc-200">
                      <td className="px-4 py-2">
                        {it.itemName}
                        {it.variantLabel &&
                          it.variantLabel.toLowerCase() !== "regular" && (
                            <span className="text-[var(--gos-text-muted)]">
                              {" — "}
                              {it.variantLabel}
                            </span>
                          )}
                      </td>
                      <td className="px-4 py-2 text-right">{it.qty}</td>
                      <td className="px-4 py-2 text-right">
                        {fmtRp(it.unitPrice)}
                      </td>
                      <td className="px-4 py-2 text-right font-semibold">
                        {fmtRp(it.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-zinc-800 text-sm">
                  <tr>
                    <td className="px-4 py-1 text-right text-zinc-400" colSpan={3}>
                      Subtotal
                    </td>
                    <td className="px-4 py-1 text-right">
                      {fmtRp(data.order.subtotal)}
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-1 text-right text-zinc-400" colSpan={3}>
                      Service
                    </td>
                    <td className="px-4 py-1 text-right">
                      {fmtRp(data.order.service)}
                    </td>
                  </tr>
                  {data.order.tax > 0 && (
                    <tr>
                      <td
                        className="px-4 py-1 text-right text-zinc-400"
                        colSpan={3}
                      >
                        Pajak
                      </td>
                      <td className="px-4 py-1 text-right">
                        {fmtRp(data.order.tax)}
                      </td>
                    </tr>
                  )}
                  {data.order.discount > 0 && (
                    <tr>
                      <td
                        className="px-4 py-1 text-right text-zinc-400"
                        colSpan={3}
                      >
                        Diskon / Promo
                      </td>
                      <td className="px-4 py-1 text-right">
                        - {fmtRp(data.order.discount)}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td
                      className="px-4 py-2 text-right text-base font-bold"
                      colSpan={3}
                    >
                      TOTAL
                    </td>
                    <td className="px-4 py-2 text-right text-base font-bold text-[var(--gos-status-danger)]">
                      {fmtRp(data.order.total)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </CardContent>
          </Card>

          {data.payments.length > 0 && (
            <Card className="border-zinc-700 bg-zinc-900/40">
              <CardContent className="p-4">
                <p className="mb-2 text-sm font-semibold">Pembayaran</p>
                <div className="space-y-1 text-sm">
                  {data.payments.map((p, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between border-b border-zinc-800/60 pb-1 last:border-0"
                    >
                      <div>
                        <span className="text-white">
                          {labelForMethod(p.method)}
                        </span>
                        <span className="ml-2 text-xs text-[var(--gos-text-muted)]">
                          {fmtDateTime(p.createdAt)} · {p.status}
                        </span>
                      </div>
                      <span className="font-semibold">{fmtRp(p.amount)}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
