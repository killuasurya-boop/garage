"use client";

// Tab "Siap Antar" Waiter (Des 2026): pesanan siap di meja saji, dikelompokkan per LANTAI supaya waiter tidak salah
// naik/turun. Kartu: LT + nomor meja besar, nama tamu, item, stasiun, umur sejak siap. Tanpa bunyi baru (lonceng
// `ready_to_deliver` sudah berbunyi). Izin antar tetap divalidasi server.
import { Check, Loader2, PackageCheck } from "lucide-react";

import type { KitchenOrder } from "@/lib/garage-api-types";
import { floorLabel } from "@/lib/table-floor";
import { groupReadyByFloor, siapAntarCardState, siapAntarGuest } from "@/lib/waiter-siap-antar";
import { FloorBadge } from "@/components/garage/floor-badge";
import { TablePlate } from "@/components/garage/table-plate";
import { parseTableNumber } from "@/lib/garage-tables";
import { EmptyState, stationTone } from "./waiter-view-helpers";

const MAX_ITEMS = 3;

function stationName(station: string) {
  return station?.toLowerCase().includes("bar") ? "Bar" : "Dapur";
}

function minutesSince(value: string | null, now: Date | null) {
  if (!value || !now) return null;
  return Math.max(0, Math.floor((now.getTime() - new Date(value).getTime()) / 60_000));
}

/** Jumlah tiket yang sudah dipanggil & boleh diantar akun ini (badge tab). */
export function siapAntarCount(tickets: KitchenOrder[], meId: string) {
  return groupReadyByFloor(tickets)
    .flatMap((group) => group.tickets)
    .filter((ticket) => siapAntarCardState(ticket, meId).kind === "mine").length;
}

type Props = {
  tickets: KitchenOrder[];
  meId: string;
  now: Date | null;
  deliveringTicket: string | null;
  onDeliver: (ticket: KitchenOrder) => void;
};

export function WaiterSiapAntar({ tickets, meId, now, deliveringTicket, onDeliver }: Props) {
  const groups = groupReadyByFloor(tickets);

  return (
    <section className="min-w-0 space-y-3" aria-label="Siap antar">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-[13px] font-bold uppercase tracking-[0.14em] text-white">Siap antar</h2>
        <p className="text-[12px] text-garage-dim">Ambil di meja saji · cocokkan lantai, meja & nama</p>
      </div>

      {groups.length === 0 ? (
        <EmptyState title="Belum ada pesanan siap antar" body="Pesanan muncul di sini saat Bar/Dapur memanggil waiter." />
      ) : (
        groups.map((group) => (
          <div key={group.floor ?? "none"} className="space-y-2" data-testid="siap-antar-floor" data-floor={group.floor ?? ""}>
            <h3 className="flex items-center gap-2 text-[13px] font-black text-white">
              <FloorBadge floor={group.floor} size="lg" />
              <span>{group.floor ? `Lantai ${group.floor}` : "Lantai belum diatur"}</span>
              <span className="font-mono text-[12px] font-semibold text-garage-dim">{group.tickets.length} pesanan</span>
            </h3>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {group.tickets.map((ticket) => {
                const state = siapAntarCardState(ticket, meId);
                const tableNumber = parseTableNumber(ticket.table) ?? ticket.table;
                const age = minutesSince(ticket.readyAt, now);
                const extra = ticket.items.length - MAX_ITEMS;
                const busy = deliveringTicket === ticket.id;
                const guest = siapAntarGuest(ticket);
                return (
                  <li
                    key={ticket.id}
                    className={`flex min-w-0 flex-col gap-2 rounded-lg border bg-garage-bg-2 p-3 ${
                      state.kind === "mine" && state.forMe ? "border-[#f5a742]/70" : "border-garage-line"
                    }`}
                    data-testid="siap-antar-card"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <TablePlate number={tableNumber} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-1.5">
                          <FloorBadge floor={ticket.floor} />
                          <span className={`text-[12px] font-bold ${stationTone(ticket.station)}`}>{stationName(ticket.station)}</span>
                          {state.kind === "mine" && state.forMe ? (
                            <span className="rounded-sm bg-[#f5a742] px-1 py-0.5 text-[11px] font-black leading-none text-[#1a1000]">Untuk Anda</span>
                          ) : null}
                        </p>
                        <p className="mt-1 break-words text-[16px] font-black leading-tight text-white">
                          {guest || <span className="text-[13px] font-semibold text-garage-dim">Nama tamu tidak dicatat</span>}
                        </p>
                        <p className="mt-0.5 font-mono text-[12px] text-garage-dim">
                          {ticket.orderNo ?? ""}
                          {age !== null ? ` · siap ${age < 1 ? "baru saja" : `${age} mnt`}` : ""}
                        </p>
                      </div>
                    </div>

                    <ul className="space-y-0.5 text-[13px] leading-snug text-[#e5e7eb]">
                      {ticket.items.slice(0, MAX_ITEMS).map((item, index) => (
                        <li key={`${item}-${index}`} className="break-words">{item}</li>
                      ))}
                      {extra > 0 ? <li className="text-[12px] font-semibold text-garage-dim">+{extra} lainnya</li> : null}
                    </ul>

                    {state.kind === "checking" ? (
                      <p className="rounded-md bg-white/[0.05] px-2 py-2 text-[13px] font-semibold text-garage-dim">
                        Dicek {stationName(ticket.station)} — tunggu dipanggil
                      </p>
                    ) : state.kind === "other" ? (
                      <p className="rounded-md bg-white/[0.05] px-2 py-2 text-[13px] font-semibold text-garage-dim">
                        Diantar oleh {state.name}
                      </p>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onDeliver(ticket)}
                        className="garage-press inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-[#d11a2a] px-3 text-[14px] font-black text-white transition hover:bg-[#ff2a3a] disabled:opacity-70"
                        aria-label={`Sudah diantar ke ${group.floor ? `${floorLabel(group.floor)} ` : ""}Meja ${tableNumber}${guest ? `, ${guest}` : ""}`}
                      >
                        {busy ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check size={16} aria-hidden />}
                        Sudah diantar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
      <p className="flex items-center gap-1.5 text-[12px] text-garage-dim">
        <PackageCheck size={14} aria-hidden /> Helper Bar/Dapur juga bisa menandai &quot;Diambil&quot; atas nama Anda.
      </p>
    </section>
  );
}
