import { partnerDebtAgingForOutlet } from "@/lib/partner-hub-service";
import { partnerRoute } from "@/lib/partner-hub-route";
import { requireOwnerOrManager } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Saldo utang mitra & umurnya (Owner 10 Des 2026, Fase 5). Hanya baca; Owner/Manajer. Tidak mengikuti periode:
// semua baris wajib bayar yang belum disetor + setoran mitra yang belum lunas.
export async function GET() {
  const session = await requireOwnerOrManager();
  if (session.response) return session.response;
  return partnerRoute(() => partnerDebtAgingForOutlet(session.data.profile.outlet.id));
}
