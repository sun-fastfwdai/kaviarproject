import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { signedByResend, takeResendEvent } from "@/lib/mail/resend-events";
import { ingestAxiom } from "@/lib/axiom";

/** Delivery news from our email service. Only messages it signed are read. */
export async function POST(req: NextRequest) {
  const secret = env.resendWebhookSecret(), body = await req.text();
  if (!secret || !signedByResend(secret, { id: req.headers.get("svix-id"), at: req.headers.get("svix-timestamp"), sig: req.headers.get("svix-signature") }, body)) return new NextResponse("unauthorized", { status: 401 });
  let event: unknown = null;
  try { event = JSON.parse(body); } catch { /* not ours */ }
  if (!event || typeof event !== "object") return NextResponse.json({ error: "empty" }, { status: 400 });
  const known = await takeResendEvent(event);
  const type = "type" in event && typeof event.type === "string" ? event.type : "unknown";
  await ingestAxiom([{ kind: "resend_event", ok: known, step: type }]);
  return NextResponse.json({ ok: true, known });
}
