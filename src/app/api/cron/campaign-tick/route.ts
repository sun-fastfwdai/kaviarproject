import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runCampaignTick } from "@/lib/creators/tick";
import { withCronLog } from "@/lib/axiom";

/** Once a day. Cancels chase reminders and schedules content and post checks. It does not send mail. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  return withCronLog("campaign-tick", async () => {
    const report = await runCampaignTick();
    return NextResponse.json({ ok: true, ...report });
  });
}

export const maxDuration = 300;
