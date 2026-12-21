import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runCampaignTick } from "@/lib/creators/tick";
import { retryFailedEmails } from "@/lib/creators/email";
import { catchUpMailboxes, drainInboundJobs, recoverStalePushes } from "@/lib/mail/inbound";
import { drainMailQueue } from "@/lib/mail/queue";
import { withMailRun } from "@/lib/mail/events";
import { ingestAxiom } from "@/lib/axiom";
import { publishMailStatus } from "@/lib/mail/axiom";
import { mailStatus } from "@/lib/mail/status";

/**
 * Every 10 minutes. Reads replies first, so a "stop" that is waiting is heard before anything leaves. Then it sends what a person
 * approved, tries again the portal emails that failed, and lets the agent write drafts. One part failing doesn't stop the others.
 */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  const result = await withMailRun("mail", "cron", async () => {
    const part = async <T,>(name: string, run: () => Promise<T>): Promise<T | { error: true }> => {
      try {
        const value = await run();
        await ingestAxiom([{ kind: "part", name, ok: true }]);
        return value;
      } catch (e) {
        const message = (e as Error).message.slice(0, 200);
        console.error(`[mail cron] ${name}`, message);
        await ingestAxiom([{ kind: "part", name, ok: false, detail: message }]);
        return { error: true };
      }
    };
    const inbound = await part("replies", drainInboundJobs), caughtUp = await part("catch-up", catchUpMailboxes);
    const lookback = await part("lookback", recoverStalePushes);
    const report = await part("sends", drainMailQueue), portal = await part("portal emails", retryFailedEmails), tick = await part("agent", runCampaignTick);
    return { inbound, caughtUp, lookback, report, portal, tick };
  }, (result) => ({
    inbound: "done" in result.inbound ? result.inbound.done : 0,
    lookback: typeof result.lookback === "number" ? result.lookback : 0,
    sent: result.report && "firstTouch" in result.report ? result.report.firstTouch.sent + result.report.reply.sent : 0,
    failed: result.report && "firstTouch" in result.report ? result.report.firstTouch.failed + result.report.reply.failed : 0,
    drafted: result.tick && "drafted" in result.tick ? result.tick.drafted : 0,
  }));
  const report = result.report && !("error" in result.report) ? result.report : {};
  await publishMailStatus(await mailStatus()).catch(() => undefined);
  return NextResponse.json({ ok: true, ...report, inbound: result.inbound, caughtUp: result.caughtUp, lookback: result.lookback, portal: result.portal, tick: result.tick });
}

export const maxDuration = 300;
