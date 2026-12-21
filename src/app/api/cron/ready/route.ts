import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { withCronLog } from "@/lib/axiom";
import { publishReady } from "@/lib/ready";

/** Every 10 minutes. Records whether the database, mail, Gmail, Resend, and cron secrets are ready. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  const report = await withCronLog("ready", () => publishReady());
  return NextResponse.json({ ok: report.ok, missing: report.checks.filter((check) => !check.ok).map((check) => check.key), checks: report.checks });
}

export const maxDuration = 60;
