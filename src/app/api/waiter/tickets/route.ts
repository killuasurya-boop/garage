import { getKitchenData, outletFloorMap } from "@/lib/garage-service";
import { floorForTable } from "@/lib/table-floor";
import { okWithEtag } from "@/lib/http-etag";
import { requirePermission } from "@/lib/server-auth";

export const runtime = "nodejs";

// Waiter butuh lihat ticket lintas station (Bar + Food) tanpa filter role,
// supaya satu waiter bisa antar item dari kedua station. Permission
// "orders:read" sudah dimiliki Waiter/2 (lihat role-access.ts).
export async function GET(request: Request) {
  const session = await requirePermission("orders:read");
  if (session.response) {
    return session.response;
  }

  // Tidak pakai viewerRole supaya tidak ke-clamp ke 1 station saja
  // (Koki→Food, Barista→Bar). Waiter selalu lihat semua station.
  // ?status=ready (tab Siap Antar, dipoll tiap 6 dtk): hanya tiket SIAP — query lebih ringan.
  const onlyReady = new URL(request.url).searchParams.get("status") === "ready";
  const tickets = await getKitchenData(onlyReady ? { status: "ready" } : {});
  // Hanya yang relevan untuk antar: queue/cooking utk awareness, ready utk action.
  const floorMap = await outletFloorMap(session.data.profile.outlet.id);
  const relevant = tickets
    .filter((t) => t.status === "queue" || t.status === "cooking" || t.status === "ready")
    // Lantai untuk tab Siap Antar (konfigurasi outlet akun menang atas bawaan).
    .map((t) => ({ ...t, floor: floorForTable(t.table, floorMap) }));
  return okWithEtag(request, relevant);
}
