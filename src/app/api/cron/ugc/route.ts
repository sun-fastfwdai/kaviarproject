import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { resumeStuck } from "@/lib/creators/variants";
import { withCronLog } from "@/lib/axiom";

/** Every 10 minutes. Carries on a set of ads whose server ended before it was finished, so nobody has to open the page for it. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret(), auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  return withCronLog("ugc", async () => NextResponse.json({ ok: true, resumed: await resumeStuck() }));
}

export const maxDuration = 300;
