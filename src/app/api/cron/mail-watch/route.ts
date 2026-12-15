import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { renewDueGmailWatches } from "@/lib/mail/inbound";

/** Once a day. Renews Gmail inbox watches that expire within 24 hours. */
export async function GET(req: NextRequest) {
  const secret = env.cronSecret();
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new NextResponse("unauthorized", { status: 401 });
  const report = await renewDueGmailWatches();
  return NextResponse.json({ ok: true, ...report });
}

export const maxDuration = 300;
