import { safeReturnTo } from "@/lib/staff-return";
import type { Metadata } from "next";

import { TwoFactorChallenge } from "@/components/garage/admin/two-factor-challenge";

export const metadata: Metadata = {
  title: "Verifikasi 2FA · Garage OS",
  description: "Verifikasi 2FA untuk lanjut login ke Garage OS.",
};

type Props = {
  searchParams: Promise<{ next?: string | string[] }>;
};

export default async function TwoFactorChallengePage({ searchParams }: Props) {
  const params = await searchParams;
  const next = safeReturnTo(params.next);

  return <TwoFactorChallenge next={next} />;
}
