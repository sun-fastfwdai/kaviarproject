import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runCampaignTick } from "@/lib/creators/tick";
import { retryFailedEmails } from "@/lib/creators/email";
import { catchUpMailboxes, drainInboundJobs } from "@/lib/mail/inbound";
import { drainMailQueue } from "@/lib/mail/queue";

/**
 * Every 10 minutes. Reads replies first, so a "stop" that is waiting is heard before anything leaves. Then it sends what a person
 * approved, tries again the portal emails that failed, and lets the agent write drafts. One part failing doesn't stop the others.
 */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  const part = async <T,>(name: string, run: () => Promise<T>): Promise<T | { error: true }> => {
    try { return await run(); } catch (e) { console.error(`[mail cron] ${name}`, (e as Error).message.slice(0, 200)); return { error: true }; }
  };
  const inbound = await part("replies", drainInboundJobs), caughtUp = await part("catch-up", catchUpMailboxes);
  const report = await part("sends", drainMailQueue), portal = await part("portal emails", retryFailedEmails), tick = await part("agent", runCampaignTick);
  return NextResponse.json({ ok: true, ...report, inbound, caughtUp, portal, tick });
}

export const maxDuration = 300;
