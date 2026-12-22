import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { drainAgentTicks, enqueueWaitingReplyTicks } from "@/lib/creators/hermes-tick";
import { withCronLog } from "@/lib/axiom";

/** A few of Kaya's waiting turns. A tick is a model call, so this stays off the mail cron. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  return withCronLog("agent-tick", async () => {
    const waiting = await enqueueWaitingReplyTicks();
    return NextResponse.json({ ok: true, waiting, ...(await drainAgentTicks(2)) });
  });
}

export const maxDuration = 300;
