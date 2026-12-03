import { requireMemberAuth } from "@/lib/member-auth";
import { getMemberProfile } from "@/lib/member-service";
import { memberRedeemEnabled } from "@/lib/garage-service";
import { errorJson } from "@/lib/member-types";
import { generateMembershipCardImage } from "@/lib/membership-card-image";

export const runtime = "nodejs";

function parseSide(value: string | null): "front" | "back" {
  return value === "back" ? "back" : "front";
}

export async function GET(request: Request) {
  const session = await requireMemberAuth(request);
  if (session.response) return session.response;

  const redeemEnabled = await memberRedeemEnabled();
  const member = await getMemberProfile(session.data.customer.id, { redeemEnabled });
  if (!member) return errorJson(404, "Member tidak ditemukan.");

  const url = new URL(request.url);
  const side = parseSide(url.searchParams.get("side"));

  const image = await generateMembershipCardImage(
    {
      name: member.name,
      phone: member.phone,
      tier: member.cardTier ?? member.level,
      memberCode: member.memberCode,
      address: member.address ?? null,
      membershipSince: member.membershipSince,
      expiresAt: member.expiresAt ?? null,
      points: member.totalPoints,
      redeemEnabled,
    },
    { format: "jpeg", side },
  );

  return new Response(new Uint8Array(image), {
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Disposition": `inline; filename="garage-member-${member.memberCode ?? member.phone}-${side}.jpg"`,
      "Cache-Control": "no-store",
    },
  });
}
