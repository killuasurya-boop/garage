# Waiter Siap Antar per Lantai Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lantai · Meja · Nama tampil di setiap titik antar (tiket cetak, papan Bar/Dapur, notifikasi, aplikasi Waiter) + tab Siap Antar per lantai di aplikasi Waiter.

**Architecture:** Satu aturan murni `floorForTable` (lib) dipakai server (papan produksi, `/api/waiter/tickets`, notifikasi) dan klien. Server memuat peta lantai outlet dari `getOutletTables`. Waiter memakai endpoint tiket + claim/deliver yang sudah ada; tidak ada bunyi baru (lonceng `ready_to_deliver` sudah berbunyi).

**Tech Stack:** Next.js App Router, TypeScript, Drizzle (PGlite di tes), vitest, Tailwind v4, lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-07-waiter-siap-antar-lantai-design.md`

## Global Constraints
- Lantai bawaan: Meja 01–25 = Lt 1, 26–50 = Lt 2 (`defaultTableFloor`); konfigurasi `dining_tables.floor` menang.
- Label lantai di layar/kertas: `LT 1`, `LT 2` (huruf besar, tanpa titik).
- Banner tiket cetak: `>>> LT 2 · MEJA 27 <<<`; tanpa meja (takeaway) tetap format lama.
- Judul notifikasi: `LT 2 · Meja 27 · Bar siap diantar`.
- Tidak ada bunyi/getar baru; tidak mengubah aturan serah-terima (`HandoverRequiredError`, `TicketClaimError`).
- Nama, meja, lantai tidak boleh terpotong di 390×844 dan 1366×900; target sentuh ≥ 44 px; `prefers-reduced-motion` dihormati.
- Palet Garage: Lt 1 aksen amber `#f5a742`, Lt 2 aksen chrome `#d4d4d8`, selalu dengan teks label.

## Review Focus
- Meja takeaway / label tanpa nomor ("Takeaway", "Bungkus") → lantai `null`, tidak tampil "LT 1" palsu. (Task 1 test)
- Outlet dengan konfigurasi lantai kustom (mis. Meja 05 di Lt 2) → semua titik memakai Lt 2, bukan bawaan. (Task 2 test)
- Tiket siap yang belum di-ACC helper → tidak ada tombol "Sudah diantar". (Task 4 test pada `siapAntarCardState`)
- Tiket dipanggil untuk waiter lain → tanpa tombol, tampil nama waiter itu. (Task 4 test)
- Daftar kosong / tiket meja tidak aktif → keadaan kosong yang jelas, bukan grup lantai kosong. (Task 4 test pada `groupReadyByFloor`)

---

### Task 1: Aturan lantai murni

**Files:**
- Create: `src/lib/table-floor.ts`
- Test: `src/lib/table-floor.test.ts`

**Interfaces:**
- Produces: `floorForTable(tableLabel: string | null | undefined, floorMap?: ReadonlyMap<string, number> | null): number | null` (kunci map = nomor meja 2 digit, mis. "07"); `floorLabel(floor: number): string` → `"LT 2"`.

- [ ] Step 1: Tes `floorForTable("Meja 07")===1`, `("Meja 27")===2`, `("27")===2`, `("Takeaway")===null`, `(null)===null`, map `{"05"→2}` → `("Meja 05", map)===2`; `floorLabel(2)==="LT 2"`.
- [ ] Step 2: Jalankan `npx vitest run src/lib/table-floor.test.ts` → FAIL (modul tidak ada).
- [ ] Step 3: Implementasi memakai `parseTableNumber` + `defaultTableFloor` dari `@/lib/garage-tables`.
- [ ] Step 4: Tes PASS.
- [ ] Step 5: Commit.

### Task 2: Lantai di data server (papan produksi, tiket waiter, notifikasi)

**Files:**
- Modify: `src/lib/garage-api-types.ts` (`ProductionTicketView.floor: number | null`, `KitchenOrder.floor?: number | null`)
- Modify: `src/lib/garage-production.ts` (`getProductionBoard`: muat `getOutletTables(garage.profile.outlet.id)` sekali → map → `floor` per tiket, di kedua tempat tiket dibentuk)
- Modify: `src/app/api/waiter/tickets/route.ts` (tambah `floor` per tiket dari outlet akun)
- Modify: `src/lib/garage-service.ts` (notifikasi `ready_to_deliver`: judul `${floorLabel} · ${tableLabel} · ${station} siap diantar` bila lantai ada; body diawali nama tamu bila ada)
- Test: `src/lib/waiter-floor.integration.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces: `outletFloorMap(outletId: string): Promise<Map<string, number>>` (export dari `src/lib/table-floor-server.ts`, memakai `getOutletTables`), field `floor` di tiket.

- [ ] Step 1: Tes integrasi (PGlite, `seedGarageBasics`): set `dining_tables` Meja 05 floor 2; `outletFloorMap` → `get("05")===2`, `get("27")===2`, `get("07")===1`.
- [ ] Step 2: FAIL. Step 3: implementasi. Step 4: PASS + jalankan tes produksi yang ada (`npx vitest run src/lib/garage-production*.test.ts src/lib/production*.test.ts`).
- [ ] Step 5: Commit.

### Task 3: Tiket cetak + papan Bar/Dapur

**Files:**
- Modify: `src/lib/thermal-receipt.ts` (`KitchenChitInput.floor?: number | null`; banner `>>> LT n · MEJA nn <<<`, fallback `floorForTable(tableLabel)`)
- Modify: `src/lib/station-print.ts` (`ticketChitContent` meneruskan `ticket.floor`)
- Modify: `src/components/garage/production-hub/order-card.tsx` (badge lantai di samping "MEJA")
- Test: tambah kasus di `src/lib/station-print.test.ts`

- [ ] Step 1: Tes: chit `tableLabel "Meja 27"` tanpa floor → berisi `>>> LT 2 · MEJA 27 <<<`; floor 1 eksplisit untuk Meja 27 → `LT 1`; takeaway → tidak berisi `LT `.
- [ ] Step 2: FAIL. Step 3: implementasi; badge kartu: teks `LT n`, kelas amber (Lt 1) / chrome (Lt 2), `aria-label="Lantai n"`.
- [ ] Step 4: PASS. Step 5: Commit.

### Task 4: Aplikasi Waiter — tab Siap Antar + peta per lantai

**Files:**
- Create: `src/lib/waiter-siap-antar.ts` (aturan murni)
- Create: `src/components/garage/waiter-siap-antar.tsx` (UI tab)
- Modify: `src/components/garage/waiter-view.tsx` (tab ketiga, muat `/api/waiter/tickets` di `loadAll`, filter lantai peta, lantai di kartu prioritas)
- Modify: `src/components/garage/waiter-view-helpers.tsx` (`WaiterBoardTab` tambah `"deliver"`)
- Test: `src/lib/waiter-siap-antar.test.ts`

**Interfaces:**
- Produces:
  - `siapAntarCardState(ticket: { status: string; handoverAt?: string | null; claimedBy?: string | null; claimedByName?: string | null }, meId: string): { kind: "checking" } | { kind: "mine"; forMe: boolean } | { kind: "other"; name: string }`
  - `groupReadyByFloor<T extends { status: string; floor?: number | null; readyAt: string | null; table: string }>(tickets: T[]): Array<{ floor: number | null; tickets: T[] }>` — hanya `status==="ready"` bermeja; grup diurut dari tiket tertua; dalam grup tertua dulu; kosong → `[]`.
- Consumes: `deliver` & `claim` endpoint yang ada (`/api/waiter/tickets/[ticketNo]/deliver`).

- [ ] Step 1: Tes state: belum `handoverAt` → checking; handover + claimedBy null → mine forMe=false; claimedBy=me → mine forMe=true; claimedBy lain → other(name). Tes grup: [] → []; takeaway dibuang; dua lantai diurut menurut readyAt tertua.
- [ ] Step 2: FAIL. Step 3: implementasi aturan + UI (kartu: plat meja besar, `LT n`, nama tamu via `customerOf`, maks 3 item + "+N lainnya", station, umur sejak siap dari waktu sinkron, tombol "Sudah diantar" ≥44 px). Peta: chip `Semua · Lantai 1 · Lantai 2` (hanya lantai yang ada), nama tamu bill aktif di kartu meja bila ada (`row.customerName`).
- [ ] Step 4: PASS + `npx tsc --noEmit`, eslint file yang diubah.
- [ ] Step 5: Cek browser 390×844 & 1366×900 (waiter@garage.id): tab Siap Antar, grup lantai, tidak ada teks terpotong, tanpa error console.
- [ ] Step 6: Commit.

### Task 5: Dokumentasi & verifikasi akhir
- Modify: `.claude/skills/garage-meja-menu/SKILL.md` (aturan lantai di titik antar) .
- [ ] `npm run lint`, build penuh, tes terkait; commit; push ke PR waiter.
