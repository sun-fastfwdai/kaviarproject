import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runCampaignTick } from "@/lib/creators/tick";
import { drainInboundJobs } from "@/lib/mail/inbound";
import { drainMailQueue } from "@/lib/mail/queue";

/** Every 10 minutes. Sends due mail, then reads any Gmail pushes waiting in the queue. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  const report = await drainMailQueue();
  const inbound = await drainInboundJobs();
  const tick = await runCampaignTick();
  return NextResponse.json({ ok: true, ...report, inbound, tick });
}

export const maxDuration = 60;
