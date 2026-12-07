import { describe, expect, it } from "vitest";
import { groupReadyByFloor, siapAntarCardState, siapAntarGuest } from "./waiter-siap-antar";

const base = { status: "ready", handoverAt: "2026-12-07T10:00:00Z", claimedBy: null, claimedByName: null };

describe("siapAntarCardState", () => {
  it("belum di-ACC helper → masih dicek, tanpa tombol", () => {
    expect(siapAntarCardState({ ...base, handoverAt: null }, "me")).toEqual({ kind: "checking" });
  });
  it("dipanggil untuk semua → boleh diantar siapa saja", () => {
    expect(siapAntarCardState(base, "me")).toEqual({ kind: "mine", forMe: false });
  });
  it("dipanggil untuk saya → Untuk Anda", () => {
    expect(siapAntarCardState({ ...base, claimedBy: "me", claimedByName: "Andi" }, "me")).toEqual({ kind: "mine", forMe: true });
  });
  it("dipanggil untuk waiter lain → nama waiter itu, tanpa tombol", () => {
    expect(siapAntarCardState({ ...base, claimedBy: "x", claimedByName: "Budi" }, "me")).toEqual({ kind: "other", name: "Budi" });
  });
});

describe("groupReadyByFloor", () => {
  const t = (table: string, floor: number | null, readyAt: string, status = "ready") => ({ table, floor, readyAt, status });
  it("kosong → []", () => {
    expect(groupReadyByFloor([])).toEqual([]);
  });
  it("hanya tiket siap bermeja; takeaway & yang belum siap dibuang", () => {
    expect(groupReadyByFloor([t("Take Away", null, "2026-12-07T10:00:00Z"), t("Meja 03", 1, "2026-12-07T10:00:00Z", "cooking")])).toEqual([]);
  });
  it("lantai dengan tiket tertua di atas; dalam lantai tertua dulu", () => {
    const groups = groupReadyByFloor([
      t("Meja 03", 1, "2026-12-07T10:05:00Z"),
      t("Meja 27", 2, "2026-12-07T10:01:00Z"),
      t("Meja 08", 1, "2026-12-07T10:02:00Z"),
    ]);
    expect(groups.map((g) => g.floor)).toEqual([2, 1]);
    expect(groups[1].tickets.map((x) => x.table)).toEqual(["Meja 08", "Meja 03"]);
  });
});

describe("siapAntarGuest", () => {
  it("ambil nama tamu dari identitas order waiter, bukan meja/nama waiter", () => {
    expect(siapAntarGuest({ customerName: "Meja 07 · Rina Putri · Owner Garage", table: "Meja 07" })).toBe("Rina Putri");
    expect(siapAntarGuest({ customerName: "Meja 07 · Owner Garage", table: "Meja 07" })).toBeNull();
    expect(siapAntarGuest({ customerName: null, table: "Meja 07" })).toBeNull();
  });
});
