import { NextResponse } from "next/server";
import { localInfraEnabled } from "@/lib/localInfra";
import { retryFailedEmails } from "@/lib/creators/email";
import { runCampaignTick } from "@/lib/creators/tick";
import { catchUpMailboxes, drainInboundJobs, recoverStalePushes } from "@/lib/mail/inbound";
import { drainMailQueue } from "@/lib/mail/queue";
import { withMailRun } from "@/lib/mail/events";
import { publishMailStatus } from "@/lib/mail/axiom";
import { mailStatus } from "@/lib/mail/status";

/** Local stand-in for Vercel Cron. Closed unless LOCAL_INFRA is on. */
export async function POST() {
  if (!localInfraEnabled()) return new NextResponse(null, { status: 404 });
  const result = await withMailRun("mail", "local", async () => {
    const inbound = await drainInboundJobs();
    const caughtUp = await catchUpMailboxes();
    const lookback = await recoverStalePushes();
    const report = await drainMailQueue();
    const portal = await retryFailedEmails();
    const tick = await runCampaignTick();
    return { report, inbound, caughtUp, lookback, portal, tick };
  }, (result) => ({
    sent: result.report.firstTouch.sent + result.report.reply.sent,
    failed: result.report.firstTouch.failed + result.report.reply.failed,
    inbound: result.inbound.done,
    lookback: result.lookback,
    drafted: result.tick.drafted,
  }));
  await publishMailStatus(await mailStatus()).catch(() => undefined);
  return NextResponse.json({ ok: true, ...result.report, inbound: result.inbound, caughtUp: result.caughtUp, lookback: result.lookback, portal: result.portal, tick: result.tick });
}
