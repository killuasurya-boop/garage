"use client";

// Dipecah dari pos-view.tsx (Des 2026, tahap 2 — tanpa perubahan perilaku/tampilan): panel ringkasan QR di area
// Pesanan QR — "Meja dan kendala QR" (tab Control) dan "Pelanggan kembali" (tab Follow-up). Hanya merender data
// `QrControlInsights`; tautan WhatsApp sudah dibuat server.

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { statusClass } from "@/components/garage/pos/pos-status";
import { currency } from "@/lib/garage-data";
import type { QrControlInsights } from "@/lib/garage-api-types";

export function PosQrTableInsights({ insights }: { insights: QrControlInsights }) {
  return (
      <div className="rounded-md border border-[#34343c] bg-[#15151b]/84 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-white">Meja dan kendala QR</p>
          <Badge className="garage-mono border-[#4a4a54] bg-white/[0.06] px-2 text-[10px] text-[#d4d4d8]">
            {insights.rangeLabel}
          </Badge>
        </div>
        <div className="mt-2 grid gap-2 md:grid-cols-2">
          <div className="space-y-2">
            {insights.topTables.length ? (
              insights.topTables.map((table) => (
                <div
                  key={table.tableLabel}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-md border border-[#303038] bg-black/12 p-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{table.tableLabel}</p>
                    <p className="garage-mono mt-0.5 text-[10px] text-[#8f8f98]">
                      {table.total} order - {table.paid} paid - {table.rejected} reject
                    </p>
                  </div>
                  <p className="garage-mono text-xs font-semibold text-[#dcfce7]">
                    {currency.format(table.revenue)}
                  </p>
                </div>
              ))
            ) : (
              <p className="rounded-md border border-dashed border-[#4a4a54] p-2 text-xs text-[#b8b8bf]">
                Belum ada meja aktif hari ini.
              </p>
            )}
          </div>
          <div className="space-y-2">
            {insights.rejectedReasons.length ? (
              insights.rejectedReasons.map((item) => (
                <div
                  key={item.reason}
                  className="flex items-center justify-between gap-3 rounded-md border border-[#303038] bg-black/12 p-2"
                >
                  <p className="line-clamp-2 text-xs leading-5 text-[#d6d6dc]">{item.reason}</p>
                  <Badge className={`${statusClass.rejected} shrink-0 px-2 text-[10px]`}>
                    {item.count}
                  </Badge>
                </div>
              ))
            ) : (
              <p className="rounded-md border border-dashed border-[#4a4a54] p-2 text-xs text-[#b8b8bf]">
                Belum ada reject hari ini.
              </p>
            )}
          </div>
        </div>
      </div>
  );
}

export function PosQrFollowUp({ insights }: { insights: QrControlInsights }) {
  return (
      <div className="rounded-md border border-[#34343c] bg-[#15151b]/84 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-white">Pelanggan kembali</p>
            <p className="mt-0.5 text-xs text-[#b8b8bf]">Follow-up WhatsApp manual</p>
          </div>
          <Badge className={`${statusClass[insights.summary.repeatGuests ? "warning" : "info"]} px-2 text-[10px]`}>
            {insights.summary.repeatGuests} tamu kembali
          </Badge>
        </div>
        <div className="mt-2 space-y-1.5">
          {insights.repeatCustomers.length ? (
            insights.repeatCustomers.slice(0, 4).map((customer) => (
              <div
                key={customer.phone}
                className="rounded-md border border-[#303038] bg-black/12 p-2"
              >
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-white">{customer.name}</p>
                    <p className="garage-mono mt-0.5 truncate text-[10px] text-[#8f8f98]">
                      {customer.phone} - {customer.totalOrders} order - {customer.favoriteItem}
                    </p>
                  </div>
                  <Badge className={`${customer.isMember ? statusClass.paid : statusClass.warning} shrink-0 px-2 text-[10px]`}>
                    {customer.label}
                  </Badge>
                </div>
                <p className="mt-2 line-clamp-2 text-xs leading-5 text-[#d6d6dc]">
                  {customer.suggestedAction}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {customer.whatsapp.receiptUrl ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="garage-press h-8 border-[#22c55e]/40 bg-[#22c55e]/10 px-2 text-[11px] text-[#dcfce7]"
                      asChild
                    >
                      <a href={customer.whatsapp.receiptUrl} target="_blank" rel="noreferrer">
                        Receipt
                      </a>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="garage-press h-8 border-[#4a4a54] px-2 text-[11px]"
                    asChild
                  >
                    <a href={customer.whatsapp.promoUrl} target="_blank" rel="noreferrer">
                      Promo
                    </a>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="garage-press h-8 border-[#4a4a54] px-2 text-[11px]"
                    asChild
                  >
                    <a href={customer.whatsapp.reviewUrl} target="_blank" rel="noreferrer">
                      Review
                    </a>
                  </Button>
                  {!customer.isMember ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="garage-press h-8 border-[#f5a742]/45 bg-[#f5a742]/10 px-2 text-[11px] text-[#ffe0ad]"
                      asChild
                    >
                      <a href={customer.whatsapp.memberUrl} target="_blank" rel="noreferrer">
                        Member
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>
            ))
          ) : (
            <p className="rounded-md border border-dashed border-[#4a4a54] p-2 text-xs leading-5 text-[#b8b8bf]">
              Repeat customer muncul setelah ada order QR paid atau nomor yang sama order ulang.
            </p>
          )}
        </div>
      </div>
  );
}
