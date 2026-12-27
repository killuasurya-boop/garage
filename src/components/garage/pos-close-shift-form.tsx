"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  CheckCircle2,
  KeyRound,
  Landmark,
  Loader2,
  QrCode,
  RotateCcw,
  Vault,
} from "lucide-react";

import { PaymentMethodCorrectionDialog } from "@/components/garage/pos-payment-method-correction";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CashDenominationGrid, denominationTotals } from "@/components/garage/cash-denomination-grid";
import { denominationLabel, denominationMismatches, denominationValue } from "@/lib/cash-denominations";
import { DEPOSIT_ACCOUNT_LABEL, DEPOSIT_ACCOUNTS, type DepositAccount } from "@/lib/cash-drawer";
import { freshClosingChecklist } from "@/lib/cash-closing";
import { ShiftCloseCheckPanel } from "@/components/garage/shift-close-check-panel";
import { blindQrisCheck, parseQrisInput, qrisBlindAuditLabel, systemQrisTotal } from "@/lib/qris-reconcile";
import { parseTransferInput, suggestedTransfer } from "@/lib/shift-handover";
import type { ShiftCloseCheckData } from "@/lib/shift-close-check";

export type CloseShiftPayload = {
  actualCash: number;
  denominations: Record<string, number>;
  checklist: Array<{ label: string; done: boolean }>;
  closingNote: string;
  resetTableMode: "none" | "completed" | "all";
  managerPin?: string;
  managerSignOff?: boolean;
  qrisCounted?: number;
  /** Format lama (Manajer/Owner): uang yang ditinggal di laci. */
  floatLeft?: number;
  /** Fase 2 (Owner 10 Des 2026): nominal yang ditransfer (Kasir, wajib); modal besok = dihitung − ini. */
  depositAmount?: number;
  /** Rekening tujuan setoran (wajib bila ada yang disetor) — owner 29 Okt 2026. */
  depositAccount?: DepositAccount;
  /** B4: hitung ulang #2 (form kosong, blind). */
  recountDenominations?: Record<string, number>;
  /** B4: hitungan #3 bila #1 ≠ #2 per pecahan — menjadi hitungan sah. */
  thirdCountDenominations?: Record<string, number>;
};

type Stage = "form" | "recount" | "third" | "confirm";

const rupiah = (value: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

const FLOAT_PRESETS = [0, 50_000, 100_000, 150_000, 200_000, 300_000];

/** Pilih rekening tujuan setoran — wajib bila ada uang yang disetor. */
function DepositAccountPicker({ value, onChange }: { value: DepositAccount | null; onChange: (value: DepositAccount) => void }) {
  return (
    <div className="space-y-1.5" role="radiogroup" aria-label="Rekening tujuan setoran">
      <p className="text-xs font-semibold text-[#ffd08a]">Setor ke rekening (wajib)</p>
      <div className="grid grid-cols-2 gap-2">
        {DEPOSIT_ACCOUNTS.map((account) => (
          <button
            key={account}
            type="button"
            role="radio"
            aria-checked={value === account}
            onClick={() => onChange(account)}
            className={`garage-press min-h-11 rounded-md border px-2 text-sm font-bold transition ${
              value === account ? "border-[#f5a742] bg-[#f5a742] text-[#111116]" : "border-[#4a4a54] bg-white/[0.055] text-[#f4f4f5] hover:border-[#f5a742]/70"
            }`}
          >
            {DEPOSIT_ACCOUNT_LABEL[account]}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-5 text-[#b8b8bf]">
        Tercatat otomatis sebagai Setoran (dalam perjalanan) saat shift ditutup. Owner/Manajer lain mengonfirmasi dengan bukti setor bank.
      </p>
    </div>
  );
}

function SectionTitle({ step, title, hint }: { step: number; title: string; hint?: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#d11a2a] text-[11px] font-black text-white">
        {step}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-bold text-white">{title}</p>
        {hint ? <p className="text-xs leading-5 text-[#b8b8bf]">{hint}</p> : null}
      </div>
    </div>
  );
}

/**
 * Form tutup shift kasir: hitung laci per pecahan (subtotal per baris), non-tunai
 * (koreksi metode bayar + QRIS BNI), serah terima (ditinggal vs disetor),
 * checklist, lalu layar konfirmasi sebelum ditutup. Kas seharusnya tetap tidak
 * ditampilkan sebelum tutup (blind count).
 */
export function CloseShiftForm({
  sessionCode,
  cashSessionId,
  openingCash,
  isKasir,
  isSupervisor = false,
  activeTableCount,
  pendingQrCount,
  canResetAllTables,
  signOffRequired,
  requireDoubleCount = true,
  pending,
  error,
  onSubmit,
  onCorrected,
}: {
  sessionCode: string;
  cashSessionId: string | null;
  openingCash: number;
  isKasir: boolean;
  /** Owner/Manajer menyetujui selisih atas nama sendiri (tanpa PIN). */
  isSupervisor?: boolean;
  activeTableCount: number;
  pendingQrCount: number;
  canResetAllTables: boolean;
  signOffRequired: boolean;
  /** Pengaturan shiftRequireDoubleCount (default aktif). */
  requireDoubleCount?: boolean;
  pending: boolean;
  error: string | null;
  onSubmit: (payload: CloseShiftPayload) => Promise<void> | void;
  onCorrected?: () => void;
}) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [checklist, setChecklist] = useState(freshClosingChecklist);
  const [note, setNote] = useState("");
  const [resetMode, setResetMode] = useState<CloseShiftPayload["resetTableMode"]>("completed");
  const [qrisCounted, setQrisCounted] = useState("");
  const [qrisAck, setQrisAck] = useState(false);
  // Cek buta (Fase 1.4): angka sistem baru tampil setelah "Cocokkan"; angka BNI pertama dicatat untuk audit.
  const [qrisRevealed, setQrisRevealed] = useState(false);
  const [qrisFirstEntry, setQrisFirstEntry] = useState<number | null>(null);
  const [checkData, setCheckData] = useState<ShiftCloseCheckData | null>(null);
  const [checkRefresh, setCheckRefresh] = useState(0);
  const [floatChoice, setFloatChoice] = useState<number | "custom" | null>(null);
  const [floatCustom, setFloatCustom] = useState("");
  const [depositAccount, setDepositAccount] = useState<DepositAccount | null>(null);
  // Fase 2: Kasir mengisi nominal yang ditransfer (uang bulat); sisanya modal besok.
  const [transferInput, setTransferInput] = useState("");
  const [managerPin, setManagerPin] = useState("");
  const [selfSignOff, setSelfSignOff] = useState(false);
  const pinNeeded = signOffRequired && !isSupervisor;
  const signOffReady = !signOffRequired || (isSupervisor ? selfSignOff : /^\d{4,8}$/.test(managerPin));
  const [localError, setLocalError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("form");
  const [correctionOpen, setCorrectionOpen] = useState(false);
  // B4: hitungan #2/#3 selalu mulai dari form kosong (blind — tidak disalin dari #1).
  const [recountCounts, setRecountCounts] = useState<Record<string, string>>({});
  const [thirdCounts, setThirdCounts] = useState<Record<string, string>>({});
  const [mismatchLabels, setMismatchLabels] = useState<string[]>([]);
  // Hitungan #1 yang menjadi dasar #2/#3. Kembali ke form hanya untuk ubah serah terima
  // tidak menghapus #2/#3; #1 berubah → #2/#3 wajib diulang.
  const [recountFor, setRecountFor] = useState<string | null>(null);

  const { parsed: parsedCounts, total, pieces, anyCounted } = useMemo(() => denominationTotals(counts), [counts]);
  const recount = useMemo(() => denominationTotals(recountCounts), [recountCounts]);
  const third = useMemo(() => denominationTotals(thirdCounts), [thirdCounts]);
  // Hitungan sah kasir: #1 bila #1 = #2 (atau hitung ulang dimatikan), #3 bila berbeda.
  const usesThird = mismatchLabels.length > 0;
  const accepted = usesThird ? third : { parsed: parsedCounts, total, pieces };

  // Fase 2 (Owner 10 Des 2026): Kasir mengisi nominal yang BENAR-BENAR ditransfer (uang bulat), modal besok = dihitung − transfer.
  // Manajer/Owner tetap memilih nominal ditinggal (default = modal awal bila cukup).
  const transferAmount = parseTransferInput(transferInput);
  const customFloat = parseTransferInput(floatCustom);
  const qrisAmount = parseQrisInput(qrisCounted);
  const invalidQris = qrisCounted.trim() !== "" && qrisAmount === null;
  const invalidFloat = !isKasir && floatChoice === "custom" && customFloat === null;
  const invalidTransfer = isKasir && transferInput.trim() !== "" && transferAmount === null;
  const suggestion = suggestedTransfer(accepted.parsed);
  const effectiveFloat = isKasir
    ? Math.max(0, accepted.total - (transferAmount ?? 0))
    : floatChoice === "custom"
      ? customFloat ?? 0
      : floatChoice ?? (accepted.total >= openingCash ? openingCash : 0);
  const deposit = isKasir ? transferAmount ?? 0 : Math.max(0, accepted.total - effectiveFloat);
  const needsDepositAccount = deposit > 0;
  const checklistDone = checklist.every((item) => item.done);
  // Cocokkan QRIS (non-tunai, sudah terlihat kasir) — kas seharusnya tetap tidak ditampilkan.
  const qrisCheck = useMemo(
    () => (checkData ? blindQrisCheck(systemQrisTotal(checkData.nonCash), parseQrisInput(qrisCounted), qrisRevealed) : null),
    [checkData, qrisCounted, qrisRevealed],
  );
  const qrisTypedNotChecked = parseQrisInput(qrisCounted) !== null && !qrisRevealed;
  // Ringkasan sistem belum/gagal dimuat padahal kasir mengisi QRIS BNI → tidak bisa dicocokkan: perlakukan seperti selisih
  // (wajib centang + catatan), jangan diam-diam dilewati (review Codex #298).
  const qrisUnavailable = !checkData && qrisRevealed && parseQrisInput(qrisCounted) !== null;
  const qrisMismatch = qrisUnavailable || qrisCheck?.status === "bni_more" || qrisCheck?.status === "system_more";

  function validate() {
    if (invalidQris) return "QRIS harus berupa angka tanpa pemisah, maksimal Rp1.000.000.000.";
    if (invalidFloat) return "Isi nominal yang ditinggal di laci, maksimal Rp100.000.000. Isi 0 bila tidak ada.";
    if (invalidTransfer) return "Periksa nominal transfer. Gunakan angka seperti 5000 atau 5.000, maksimal Rp100.000.000.";
    if (!anyCounted) return "Isi jumlah lembar/keping uang di laci (isi 0 bila laci kosong).";
    if (isKasir && transferAmount === null) return "Isi jumlah uang yang ditransfer ke rekening (isi 0 bila tidak ada transfer).";
    if (isKasir && deposit > accepted.total) return "Jumlah ditransfer lebih besar dari uang yang dihitung di laci.";
    if (effectiveFloat > accepted.total) return "Uang yang ditinggal di laci lebih besar dari uang yang dihitung.";
    if (needsDepositAccount && !depositAccount) return "Pilih rekening tujuan setoran (Rekening Jago / BNI).";
    if (qrisTypedNotChecked) return "Tekan Cocokkan untuk membandingkan total QRIS BNI dengan sistem.";
    if (qrisMismatch && !qrisAck) {
      return "QRIS belum cocok dengan aplikasi BNI. Koreksi transaksi yang salah metode, atau centang bahwa sudah dicek & tulis penjelasan di catatan.";
    }
    if (qrisMismatch && note.trim().length < 5) return "Tulis penjelasan selisih QRIS di catatan tutup shift.";
    if (!checklistDone) return "Centang semua checklist tutup shift.";
    if (pinNeeded && !/^\d{4,8}$/.test(managerPin)) return "PIN Manajer/Owner wajib 4–8 digit angka.";
    return null;
  }

  function goConfirm(event: FormEvent) {
    event.preventDefault();
    const problem = validate();
    if (problem) {
      setLocalError(problem);
      return;
    }
    setLocalError(null);
    if (!requireDoubleCount) {
      setStage("confirm");
      return;
    }
    const countKey = JSON.stringify(parsedCounts);
    if (recountFor === countKey && recount.anyCounted) {
      // #1 tidak berubah: pakai #2/#3 yang sudah ada (mis. kembali hanya untuk ubah serah terima).
      setStage(usesThird && !third.anyCounted ? "third" : "confirm");
      return;
    }
    setRecountFor(countKey);
    setRecountCounts({});
    setThirdCounts({});
    setMismatchLabels([]);
    setStage("recount");
  }

  function afterRecount() {
    if (!recount.anyCounted) {
      setLocalError("Isi hitungan ulang (#2) — isi 0 bila laci kosong.");
      return;
    }
    setLocalError(null);
    const mismatches = denominationMismatches(parsedCounts, recount.parsed);
    setMismatchLabels(mismatches.map((item) => item.label));
    setThirdCounts({});
    setStage(mismatches.length ? "third" : "confirm");
  }

  function afterThird() {
    if (!third.anyCounted) {
      setLocalError("Isi hitungan #3 — isi 0 bila laci kosong.");
      return;
    }
    if (isKasir && deposit > third.total) {
      setLocalError("Jumlah ditransfer lebih besar dari hitungan #3. Kembali dan ubah jumlah ditransfer — hitungan #2 & #3 tetap tersimpan.");
      return;
    }
    if (!isKasir && effectiveFloat > third.total) {
      setLocalError("Uang yang ditinggal di laci lebih besar dari hitungan #3. Kembali dan ubah serah terima — hitungan #2 & #3 tetap tersimpan.");
      return;
    }
    setLocalError(null);
    setStage("confirm");
  }

  async function submit() {
    if (needsDepositAccount && !depositAccount) {
      setLocalError("Pilih rekening tujuan setoran (Rekening Jago / BNI).");
      return;
    }
    await onSubmit({
      actualCash: accepted.total,
      denominations: parsedCounts,
      ...(requireDoubleCount ? { recountDenominations: recount.parsed } : {}),
      ...(usesThird ? { thirdCountDenominations: third.parsed } : {}),
      checklist:
        qrisRevealed && qrisFirstEntry != null && parseQrisInput(qrisCounted) != null
          ? [...checklist, { label: qrisBlindAuditLabel(qrisFirstEntry, parseQrisInput(qrisCounted)!), done: true }]
          : checklist,
      closingNote: note,
      resetTableMode: resetMode,
      ...(isKasir ? { depositAmount: deposit } : { floatLeft: effectiveFloat }),
      ...(needsDepositAccount && depositAccount ? { depositAccount } : {}),
      ...(pinNeeded && managerPin ? { managerPin } : {}),
      ...(signOffRequired && isSupervisor && selfSignOff ? { managerSignOff: true } : {}),
      ...(qrisAmount !== null ? { qrisCounted: qrisAmount } : {}),
    });
  }

  const shownError = localError ?? error;

  if (stage === "recount" || stage === "third") {
    const isThird = stage === "third";
    const current = isThird ? third : recount;
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-[#4a4a54] bg-white/[0.05] p-4">
          <p className="garage-mono text-[10px] uppercase tracking-[0.14em] text-[#b8b8bf]">
            {isThird ? "Hitungan #3" : "Hitung ulang #2"} · {sessionCode}
          </p>
          <p className="mt-2 text-sm leading-6 text-[#e4e4e7]">
            {isThird
              ? "Hitungan #1 dan #2 berbeda. Keluarkan semua uang lalu hitung sekali lagi dengan teliti — hasil ini yang dipakai."
              : "Keluarkan semua uang di laci dan hitung lagi dari awal. Jangan melihat hasil hitungan pertama."}
          </p>
        </div>
        {isThird ? (
          <Alert className="border-[#f5a742]/45 bg-[#f5a742]/12 text-[#ffe0ad]">
            <AlertTriangle className="size-4" />
            <AlertTitle>Pecahan yang tidak cocok</AlertTitle>
            <AlertDescription>{mismatchLabels.join(", ")}</AlertDescription>
          </Alert>
        ) : null}
        <CashDenominationGrid
          counts={isThird ? thirdCounts : recountCounts}
          onChange={(next) => {
            (isThird ? setThirdCounts : setRecountCounts)(next);
            setLocalError(null);
          }}
          testIdPrefix={isThird ? "close-denom-3" : "close-denom-2"}
        />
        <div className="flex items-center justify-between rounded-lg border border-[#f5a742]/55 bg-[#f5a742]/10 px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-[#ffd08a]">Total {isThird ? "hitungan #3" : "hitung ulang #2"}</p>
            <p className="text-[11px] text-[#d6d6dc]">{current.pieces} lembar/keping</p>
          </div>
          <p className="text-2xl font-black tracking-tight text-white">{rupiah(current.total)}</p>
        </div>
        {shownError ? (
          <Alert className="border-[#d11a2a]/45 bg-[#d11a2a]/12 text-[#f4f4f5]">
            <AlertTriangle className="size-4" />
            <AlertTitle>Belum bisa lanjut</AlertTitle>
            <AlertDescription>{shownError}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-12 flex-1 gap-2"
            onClick={() => {
              setLocalError(null);
              setStage("form");
            }}
            disabled={pending}
          >
            <ArrowLeft className="size-4" /> Kembali
          </Button>
          <Button
            type="button"
            className="garage-press h-12 flex-[1.4] gap-2"
            disabled={pending}
            onClick={isThird ? afterThird : afterRecount}
          >
            <CheckCircle2 className="size-4" /> Lanjut
          </Button>
        </div>
      </div>
    );
  }

  if (stage === "confirm") {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-[#4a4a54] bg-white/[0.05] p-4">
          <p className="garage-mono text-[10px] uppercase tracking-[0.14em] text-[#b8b8bf]">
            Konfirmasi tutup shift · {sessionCode}
          </p>
          <p className="mt-2 text-3xl font-black tracking-tight text-white">{rupiah(accepted.total)}</p>
          <p className="text-xs text-[#b8b8bf]">Uang tunai dihitung di laci · {accepted.pieces} lembar/keping{usesThird ? " · hitungan #3" : ""}</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-md border border-[#34343c] bg-black/25 p-3">
              <dt className="flex items-center gap-1.5 text-xs text-[#b8b8bf]">
                <Vault className="size-3.5" /> Ditinggal di laci
              </dt>
              <dd className="mt-1 font-bold text-white" data-testid="confirm-float-left">{rupiah(effectiveFloat)}</dd>
              {isKasir ? <dd className="text-xs text-[#b8b8bf]">Modal besok</dd> : null}
            </div>
            <div className="rounded-md border border-[#f5a742]/50 bg-[#f5a742]/10 p-3">
              <dt className="flex items-center gap-1.5 text-xs text-[#ffd08a]">
                <Landmark className="size-3.5" /> {isKasir ? "Ditransfer ke rekening" : "Untuk disetor ke rekening"}
              </dt>
              <dd className="mt-1 font-bold text-white" data-testid="confirm-deposit">{rupiah(deposit)}</dd>
              {needsDepositAccount && depositAccount ? <dd className="text-xs text-[#ffd08a]">→ {DEPOSIT_ACCOUNT_LABEL[depositAccount]}</dd> : null}
            </div>
            <div className="col-span-2 rounded-md border border-[#34343c] bg-black/25 p-3">
              <dt className="flex items-center gap-1.5 text-xs text-[#b8b8bf]">
                <QrCode className="size-3.5" /> QRIS di aplikasi BNI
              </dt>
              <dd className="mt-1 font-bold text-white">
                {qrisAmount === null ? "Tidak diisi — dicocokkan Owner nanti" : rupiah(qrisAmount)}
              </dd>
            </div>
          </dl>
          {needsDepositAccount && !depositAccount ? (
            <div className="mt-3">
              <DepositAccountPicker value={depositAccount} onChange={setDepositAccount} />
            </div>
          ) : null}
          <ul className="mt-3 space-y-1 text-xs text-[#d6d6dc]">
            {Object.entries(accepted.parsed)
              .filter(([, qty]) => qty > 0)
              .sort((a, b) => denominationValue(b[0]) - denominationValue(a[0]))
              .map(([key, qty]) => (
                <li key={key} className="flex justify-between gap-3 border-b border-white/5 py-1 last:border-0">
                  <span>
                    {denominationLabel(key)} × {qty}
                  </span>
                  <span className="font-semibold text-white">{rupiah(denominationValue(key) * qty)}</span>
                </li>
              ))}
          </ul>
        </div>
        <p className="text-xs leading-5 text-[#d6d6dc]">
          Setelah ditutup, hitungan tidak bisa diubah. Kas seharusnya &amp; selisih tampil setelah ini.
        </p>
        {shownError ? (
          <Alert className="border-[#d11a2a]/45 bg-[#d11a2a]/12 text-[#f4f4f5]">
            <AlertTriangle className="size-4" />
            <AlertTitle>Tutup shift gagal</AlertTitle>
            <AlertDescription>{shownError}</AlertDescription>
          </Alert>
        ) : null}
        {pinNeeded ? <ManagerPinField value={managerPin} onChange={setManagerPin} /> : null}
        {signOffRequired && isSupervisor ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[#f5a742]/55 bg-[#f5a742]/10 px-3 py-2 text-sm text-white">
            <input
              type="checkbox"
              checked={selfSignOff}
              onChange={(event) => setSelfSignOff(event.target.checked)}
              className="size-5 accent-[#d11a2a]"
            />
            Saya (Manajer/Owner) menyetujui selisih kas ini — tercatat atas nama saya.
          </label>
        ) : null}
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="h-12 flex-1 gap-2" onClick={() => setStage("form")} disabled={pending}>
            <ArrowLeft className="size-4" /> Kembali
          </Button>
          <Button
            type="button"
            className="garage-press h-12 flex-[1.4] gap-2"
            disabled={pending || !signOffReady}
            onClick={() => void submit()}
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
            {signOffRequired ? "Sign-off & Tutup Shift" : "Ya, tutup shift"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={goConfirm} className="space-y-5">
      <div className="grid grid-cols-2 gap-2 rounded-lg border border-[#34343c] bg-white/[0.04] p-3 text-xs">
        <div>
          <p className="text-[#b8b8bf]">Shift</p>
          <p className="garage-mono font-semibold text-white">{sessionCode}</p>
        </div>
        <div className="text-right">
          <p className="text-[#b8b8bf]">Modal awal</p>
          <p className="font-semibold text-white">{isKasir ? "Tercatat saat buka" : rupiah(openingCash)}</p>
        </div>
        <p className="col-span-2 border-t border-white/5 pt-2 leading-5 text-[#d6d6dc]">
          Hitung <strong className="text-white">semua uang tunai di laci, termasuk modal awal</strong>. Kas seharusnya
          &amp; selisih ditampilkan setelah shift ditutup.
        </p>
      </div>

      {/* V2 Tahap 1.7: semua pengecualian di satu panel (tanpa kas tunai untuk Kasir). */}
      <ShiftCloseCheckPanel
        cashSessionId={cashSessionId}
        activeTableCount={activeTableCount}
        pendingQrCount={pendingQrCount}
        refreshKey={checkRefresh}
        onData={setCheckData}
      />

      {/* 1. Non-tunai dulu (Owner 6 Des 2026): QRIS dicocokkan dengan aplikasi BNI SEBELUM laci dihitung —
          salah tekan Tunai/QRIS adalah sumber selisih laci paling sering. */}
      <section className="space-y-3" data-testid="close-qris-step">
        <SectionTitle
          step={1}
          title="Cocokkan QRIS dulu"
          hint="Buka aplikasi BNI Merchant, lihat total QRIS shift ini. Beda dengan sistem? Biasanya ada transaksi yang salah tekan Tunai/QRIS — koreksi sebelum hitung laci."
        />
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-[#d6d6dc]">Total QRIS di aplikasi / notifikasi BNI</span>
          <Input
            type="text"
            inputMode="numeric"
            aria-invalid={invalidQris}
            value={qrisCounted}
            onChange={(event) => {
              setQrisCounted(event.target.value);
              setQrisAck(false);
            }}
            readOnly={qrisRevealed}
            placeholder="Kosongkan bila tidak pegang aplikasi BNI"
            className="h-11 border-[#34343c] bg-white/[0.06]"
            data-testid="close-qris-input"
          />
          {invalidQris && <span role="alert" className="block text-sm text-[#ffd08a]">Gunakan angka tanpa titik atau koma, maksimal Rp1.000.000.000.</span>}
        </label>
        {qrisRevealed ? (
          <Button
            type="button"
            variant="outline"
            className="h-10 w-full border-[#34343c] text-sm"
            onClick={() => {
              setQrisRevealed(false);
              setQrisAck(false);
            }}
            data-testid="close-qris-retype"
          >
            Salah ketik? Ketik ulang angka BNI
          </Button>
        ) : (
          <Button
            type="button"
            className="h-11 w-full gap-2 text-sm"
            disabled={parseQrisInput(qrisCounted) === null}
            onClick={() => {
              const value = parseQrisInput(qrisCounted);
              if (value === null) return;
              setQrisFirstEntry((first) => first ?? value);
              setQrisRevealed(true);
              setLocalError(null);
            }}
            data-testid="close-qris-check"
          >
            <QrCode className="size-4" aria-hidden /> Cocokkan dengan sistem
          </Button>
        )}
        {qrisUnavailable ? (
          <div
            role="status"
            data-testid="close-qris-unavailable"
            className="flex items-start gap-2 rounded-lg border border-[#f5a742]/60 bg-[#f5a742]/12 p-3 text-xs leading-5"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#ffd08a]" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-white">QRIS tercatat belum termuat</span>
              <span className="block text-[#d6d6dc]">
                Belum bisa dicocokkan dengan aplikasi BNI. Tekan Muat ulang; bila tetap gagal, cocokkan manual lewat Koreksi metode bayar.
              </span>
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-9 shrink-0 px-2.5 text-xs"
              onClick={() => setCheckRefresh((value) => value + 1)}
            >
              Muat ulang
            </Button>
          </div>
        ) : null}
        {qrisCheck ? (
          <div
            role="status"
            data-testid="close-qris-status"
            data-status={qrisCheck.status}
            className={`flex items-start gap-2 rounded-lg border p-3 text-xs leading-5 ${
              qrisMismatch ? "border-[#f5a742]/60 bg-[#f5a742]/12" : "border-[#34343c] bg-white/[0.04]"
            }`}
          >
            {qrisMismatch ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#ffd08a]" aria-hidden />
            ) : qrisCheck.status === "match" ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#e7e9ee]" aria-hidden />
            ) : (
              <QrCode className="mt-0.5 size-4 shrink-0 text-[#b8b8bf]" aria-hidden />
            )}
            <span className="min-w-0">
              <span className="block text-sm font-bold text-white">{qrisCheck.title}</span>
              <span className="block text-[#d6d6dc]">{qrisCheck.detail}</span>
            </span>
          </div>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="garage-press h-11 w-full gap-2 border-[#f5a742]/55 bg-[#f5a742]/10 text-[#ffd08a] hover:bg-[#f5a742]/18"
          onClick={() => setCorrectionOpen(true)}
          data-testid="close-open-correction"
        >
          <ArrowRightLeft className="size-4" />
          {qrisMismatch ? "Cari & koreksi transaksi yang salah metode" : "Koreksi metode bayar"}
        </Button>
        {qrisMismatch ? (
          <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-[#4a4a54] bg-white/[0.05] px-3 py-2 text-sm text-white">
            <input
              type="checkbox"
              checked={qrisAck}
              onChange={(event) => setQrisAck(event.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-[#d11a2a]"
              data-testid="close-qris-ack"
            />
            <span>
              Sudah saya cek satu per satu dengan mutasi BNI, selisih QRIS tetap ada. Saya tulis penjelasannya di catatan
              tutup shift.
            </span>
          </label>
        ) : null}
      </section>

      {/* 2. Hitung laci — setelah QRIS cocok */}
      <section className="space-y-3">
        <SectionTitle step={2} title="Hitung uang di laci" hint="Isi jumlah lembar/keping per pecahan. Kosong = 0." />
        <CashDenominationGrid counts={counts} onChange={(next) => { setCounts(next); setLocalError(null); }} testIdPrefix="close-denom" />
        <div className="flex items-center justify-between rounded-lg border border-[#f5a742]/55 bg-[#f5a742]/10 px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-[#ffd08a]">Total uang di laci</p>
            <p className="text-[11px] text-[#d6d6dc]">{pieces} lembar/keping</p>
          </div>
          <div className="flex items-center gap-2">
            <p className="text-2xl font-black tracking-tight text-white">{rupiah(total)}</p>
            {anyCounted ? (
              <button
                type="button"
                onClick={() => setCounts({})}
                className="grid size-9 place-items-center rounded-md text-[#d6d6dc] hover:bg-white/10"
                aria-label="Kosongkan hitungan"
              >
                <RotateCcw className="size-4" />
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* 3. Serah terima */}
      <section className="space-y-3">
        <SectionTitle
          step={3}
          title="Serah terima uang"
          hint={
            isKasir
              ? "Transfer uang bulat ke rekening usaha, lalu isi nominal yang BENAR-BENAR ditransfer. Sisa uang di laci jadi modal besok."
              : "Berapa yang ditinggal di laci untuk modal shift berikutnya? Sisanya disetor — pilih rekeningnya, setoran tercatat otomatis saat shift ditutup."
          }
        />
        {isKasir ? (
          <div className="space-y-2" data-testid="close-transfer">
            <label htmlFor="close-transfer-amount" className="text-xs font-semibold text-[#d6d6dc]">
              Jumlah ditransfer ke rekening
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="close-transfer-amount"
                data-testid="close-transfer-amount"
                type="text"
                inputMode="numeric"
                value={transferInput}
                aria-invalid={invalidTransfer}
                onChange={(event) => setTransferInput(event.target.value)}
                placeholder="mis. 1080000 · isi 0 bila tidak transfer"
                className="h-11 min-w-0 flex-1 border-[#34343c] bg-white/[0.06]"
              />
              {suggestion > 0 && suggestion <= accepted.total ? (
                <button
                  type="button"
                  data-testid="close-transfer-suggest"
                  onClick={() => setTransferInput(String(suggestion))}
                  className="garage-press min-h-11 shrink-0 rounded-md border border-[#f5a742]/70 px-3 text-xs font-bold text-[#ffd08a] hover:bg-[#f5a742]/12"
                >
                  Saran {rupiah(suggestion)} (lembar 100rb & 50rb)
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setTransferInput("0")}
                className="garage-press min-h-11 shrink-0 rounded-md border border-[#4a4a54] px-3 text-xs font-bold text-[#d6d6dc]"
              >
                Tidak transfer
              </button>
            </div>
            <p className="text-xs leading-5 text-[#b8b8bf]">
              Isi sesuai bukti transfer, bukan perkiraan. Setoran tercatat = nominal ini, supaya sama dengan mutasi bank.
            </p>
          </div>
        ) : (
        <>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {FLOAT_PRESETS.map((amount) => {
            const active = floatChoice === amount || (floatChoice === null && amount === effectiveFloat);
            return (
              <button
                key={amount}
                type="button"
                onClick={() => setFloatChoice(amount)}
                disabled={amount > total}
                className={`garage-press min-h-11 rounded-md border px-1 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-35 ${
                  active
                    ? "border-[#f5a742] bg-[#f5a742] text-[#111116]"
                    : "border-[#4a4a54] bg-white/[0.055] text-[#f4f4f5] hover:border-[#f5a742]/70"
                }`}
              >
                {amount === 0 ? "Setor semua" : rupiah(amount)}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFloatChoice("custom")}
            className={`shrink-0 rounded-md border px-3 py-2.5 text-xs font-bold ${
              floatChoice === "custom" ? "border-[#f5a742] bg-[#f5a742]/18 text-white" : "border-[#4a4a54] text-[#d6d6dc]"
            }`}
          >
            Nominal lain
          </button>
          {floatChoice === "custom" ? (
            <Input
              type="text"
              inputMode="numeric"
              aria-invalid={invalidFloat}
              value={floatCustom}
              onChange={(event) => setFloatCustom(event.target.value)}
              placeholder="mis. 125000"
              className="h-11 flex-1 border-[#34343c] bg-white/[0.06]"
              aria-label="Nominal ditinggal di laci"
              autoFocus
            />
          ) : null}
        </div>
        </>
        )}
        {invalidTransfer && <p role="alert" className="text-sm text-[#ffd08a]">Contoh nominal yang sah 5000 atau 5.000. Maksimal Rp100.000.000.</p>}
        {invalidFloat && <p role="alert" className="text-sm text-[#ffd08a]">Isi modal laci sampai Rp100.000.000 atau masukkan 0.</p>}
        {invalidFloat || (isKasir && transferAmount === null) ? null : (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-[#34343c] bg-white/[0.04] p-3">
            <p className="flex items-center gap-1.5 text-xs text-[#b8b8bf]">
              <Vault className="size-3.5" /> {isKasir ? "Modal besok (sisa di laci)" : "Ditinggal di laci"}
            </p>
            <p className="mt-1 text-lg font-black text-white" data-testid="close-float-left">{rupiah(effectiveFloat)}</p>
          </div>
          <div className="rounded-lg border border-[#f5a742]/50 bg-[#f5a742]/10 p-3">
            <p className="flex items-center gap-1.5 text-xs text-[#ffd08a]">
              <Landmark className="size-3.5" /> {isKasir ? "Ditransfer ke rekening" : "Untuk disetor ke rekening"}
            </p>
            <p className="mt-1 text-lg font-black text-white">{rupiah(deposit)}</p>
          </div>
        </div>
        )}
        {needsDepositAccount && !invalidFloat ? <DepositAccountPicker value={depositAccount} onChange={setDepositAccount} /> : null}
      </section>

      {/* 4. Checklist & catatan */}
      <section className="space-y-3">
        <SectionTitle step={4} title="Checklist tutup shift" hint="Wajib dicentang semua." />
        <div className="space-y-2">
          {checklist.map((item, index) => (
            <label
              key={item.label}
              className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition ${
                item.done ? "border-[#f5a742]/55 bg-[#f5a742]/10 text-white" : "border-[#34343c] bg-white/[0.04] text-[#e4e4e7]"
              }`}
            >
              <input
                type="checkbox"
                checked={item.done}
                onChange={(event) =>
                  setChecklist((current) =>
                    current.map((entry, i) => (i === index ? { ...entry, done: event.target.checked } : entry)),
                  )
                }
                className="size-5 accent-[#d11a2a]"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>
        <Textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={500}
          placeholder="Catatan (opsional), mis. kembalian kurang Rp 5.000 karena pembulatan."
          className="min-h-20 border-[#34343c] bg-white/[0.06]"
        />
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-[#d6d6dc]">Reset status meja</p>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { mode: "none", label: "Tidak" },
                { mode: "completed", label: "Yang selesai" },
                { mode: "all", label: "Semua" },
              ] as const
            ).map((option) => {
              const disabled = option.mode === "all" && !canResetAllTables;
              const active = resetMode === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  disabled={disabled}
                  onClick={() => setResetMode(option.mode)}
                  className={`garage-press min-h-10 rounded-md border px-2 text-xs font-semibold transition ${
                    active ? "border-[#f5a742] bg-[#f5a742]/18 text-[#fff0cf]" : "border-[#34343c] bg-black/15 text-[#d6d6dc]"
                  } ${disabled ? "cursor-not-allowed opacity-45" : "hover:border-[#f5a742]/70"}`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {pinNeeded ? <ManagerPinField value={managerPin} onChange={setManagerPin} /> : null}

      {shownError ? (
        <Alert className="border-[#d11a2a]/45 bg-[#d11a2a]/12 text-[#f4f4f5]">
          <AlertTriangle className="size-4" />
          <AlertTitle>Belum bisa tutup shift</AlertTitle>
          <AlertDescription>{shownError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="sticky bottom-0 -mx-1 border-t border-[#34343c] bg-[#111116]/95 px-1 pb-1 pt-3 backdrop-blur">
        <Button type="submit" className="garage-press h-12 w-full justify-between px-4" disabled={pending}>
          <span>Periksa & tutup shift</span>
          <span className="font-black">{rupiah(total)}</span>
        </Button>
      </div>

      <PaymentMethodCorrectionDialog
        open={correctionOpen}
        onOpenChange={setCorrectionOpen}
        cashSessionId={cashSessionId}
        requiresPin={isKasir}
        qrisHint={qrisMismatch && qrisCheck ? qrisCheck : null}
        onCorrected={() => {
          setCheckRefresh((value) => value + 1);
          setQrisAck(false);
          onCorrected?.();
        }}
      />
    </form>
  );
}

function ManagerPinField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-[#f5a742]/45 bg-[#f5a742]/8 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-white">
        <KeyRound className="size-4 text-[#f5a742]" /> PIN Manajer / Owner
      </p>
      <p className="text-xs text-[#d6d6dc]">
        Selisih kas melewati batas. Serahkan tablet ke Manajer/Owner — sign-off tercatat atas nama pemilik PIN.
      </p>
      <Input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={8}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 8))}
        placeholder="4–8 digit"
        className="h-11 border-[#34343c] bg-white/[0.06] font-mono tracking-[0.3em]"
      />
    </div>
  );
}
