// Badge lantai di titik antar (papan Bar/Dapur, Waiter). Selalu teks "LT n"; warna hanya pembeda tambahan:
// Lt 1 amber pekat, lantai lain chrome pekat (teks gelap, kontras AA). Tanpa lantai (takeaway) → tidak dirender.
import { floorLabel } from "@/lib/table-floor";

export function FloorBadge({ floor, size = "md" }: { floor: number | null | undefined; size?: "md" | "lg" }) {
  if (!floor) return null;
  const tone =
    floor === 1
      ? "border-[#f5a742] bg-[#f5a742] text-[#1a1000]"
      : "border-[#d4d4d8] bg-[#d4d4d8] text-[#111113]";
  const box = size === "lg" ? "h-7 px-2 text-[14px]" : "h-6 px-1.5 text-[12px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-[6px] border font-black tracking-[0.08em] ${box} ${tone}`}
      aria-label={`Lantai ${floor}`}
      title={`Lantai ${floor}`}
    >
      {floorLabel(floor)}
    </span>
  );
}
