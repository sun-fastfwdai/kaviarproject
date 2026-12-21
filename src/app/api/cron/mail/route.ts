import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runCampaignTick } from "@/lib/creators/tick";
import { drainInboundJobs, recoverStalePushes } from "@/lib/mail/inbound";
import { drainMailQueue } from "@/lib/mail/queue";
import { withMailRun } from "@/lib/mail/events";

/** Every 10 minutes. Sends due mail, then reads any Gmail pushes waiting in the queue. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  const result = await withMailRun("mail", "cron", async () => {
    const report = await drainMailQueue();
    const inbound = await drainInboundJobs();
    const lookback = await recoverStalePushes();
    const tick = await runCampaignTick();
    return { report, inbound, lookback, tick };
  }, (result) => ({
    sent: result.report.firstTouch.sent + result.report.reply.sent,
    failed: result.report.firstTouch.failed + result.report.reply.failed,
    inbound: result.inbound.done,
    lookback: result.lookback,
    drafted: result.tick.drafted,
  }));
  return NextResponse.json({ ok: true, ...result.report, inbound: result.inbound, lookback: result.lookback, tick: result.tick });
}

export const maxDuration = 60;
