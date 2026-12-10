"use client";

import { ClipboardList } from "lucide-react";

import { HANDOVER_NOTE_MIN } from "@/lib/shift-handover";

/**
 * Fase 2 (Owner 10 Des 2026): muncul setelah server menolak buka shift karena modal yang dihitung beda dari sisa laci
 * shift sebelumnya. Kasir menghitung ulang, atau menulis penyebabnya (tercatat & tampil di Kontrol Kas Owner).
 */
export function OpeningHandoverNote({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const short = value.trim().length < HANDOVER_NOTE_MIN;
  return (
    <div className="space-y-2 rounded-lg border border-[#f5a742]/55 bg-[#f5a742]/10 p-3" data-testid="opening-handover-note">
      <label htmlFor="opening-handover-note-input" className="flex items-center gap-1.5 text-sm font-bold text-[#ffd08a]">
        <ClipboardList className="size-4" /> Modal beda dari sisa laci kemarin
      </label>
      <p className="text-xs leading-5 text-[#e4e4e7]">
        Hitung ulang uang di laci dulu. Bila memang beda, tulis penyebabnya (mis. &quot;Rp2.000 dipakai beli es batu&quot;) lalu
        tekan Mulai Shift lagi. Catatan ini dibaca Owner.
      </p>
      <textarea
        id="opening-handover-note-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={2}
        maxLength={500}
        className="w-full rounded-md border border-[#4a4a54] bg-black/30 px-3 py-2 text-sm text-white placeholder:text-[#9a9aa3] focus:border-[#f5a742] focus:outline-none"
        placeholder="Penyebab modal berbeda"
      />
      {short ? <p className="text-xs text-[#ffd08a]">Minimal {HANDOVER_NOTE_MIN} huruf.</p> : null}
    </div>
  );
}
