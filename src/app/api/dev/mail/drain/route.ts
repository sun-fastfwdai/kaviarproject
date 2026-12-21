import { NextResponse } from "next/server";
import { localInfraEnabled } from "@/lib/localInfra";
import { runCampaignTick } from "@/lib/creators/tick";
import { drainInboundJobs, recoverStalePushes } from "@/lib/mail/inbound";
import { drainMailQueue } from "@/lib/mail/queue";
import { withMailRun } from "@/lib/mail/events";

/** Local stand-in for Vercel Cron. Closed unless LOCAL_INFRA is on. */
export async function POST() {
  if (!localInfraEnabled()) return new NextResponse(null, { status: 404 });
  const result = await withMailRun("mail", "local", async () => {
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
