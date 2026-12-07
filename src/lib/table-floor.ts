// Lantai meja untuk titik antar (tiket cetak, papan Bar/Dapur, notifikasi, Waiter). Murni, aman untuk klien.
// Konfigurasi `dining_tables.floor` (lewat floorMap, kunci "07") menang; tanpa itu → defaultTableFloor.
import { defaultTableFloor, parseTableNumber } from "@/lib/garage-tables";

export function floorForTable(
  tableLabel: string | null | undefined,
  floorMap?: ReadonlyMap<string, number> | null,
): number | null {
  const tableNumber = parseTableNumber(tableLabel ?? null);
  if (!tableNumber) return null;
  const configured = floorMap?.get(tableNumber);
  return configured && configured > 0 ? configured : defaultTableFloor(tableNumber);
}

/** Label pendek di layar & kertas: "LT 2". */
export function floorLabel(floor: number): string {
  return `LT ${floor}`;
}
