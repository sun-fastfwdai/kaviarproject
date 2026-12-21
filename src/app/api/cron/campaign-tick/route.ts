import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { enqueueScheduleTicks, drainAgentTicks } from "@/lib/creators/hermes-tick";
import { runCampaignTick } from "@/lib/creators/tick";
import { withCronLog } from "@/lib/axiom";

/** Once a day. Schedules content and post checks, then asks Kaya to take the day's pass. It does not send mail. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  return withCronLog("campaign-tick", async () => {
    const report = await runCampaignTick();
    const queued = await enqueueScheduleTicks();
    const ticks = await drainAgentTicks(2);
    return NextResponse.json({ ok: true, ...report, queued, ticks });
  });
}

export const maxDuration = 300;
