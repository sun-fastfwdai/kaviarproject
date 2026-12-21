import "server-only";
import { createHmac } from "node:crypto";
import { safeEqual } from "../crypto";
import { noteDelivery } from "../creators/email";
import { stopMail } from "./optout";

/** What our email service tells us about an email after it left: it arrived, was opened, was pressed, bounced, or was called spam. */
const SKEW_S = 5 * 60;

/** The service signs `id.time.body`; an old or unsigned message is nobody's. */
export function signedByResend(secret: string, h: { id: string | null; at: string | null; sig: string | null }, body: string, now = Date.now()): boolean {
  if (!h.id || !h.at || !h.sig || Math.abs(now / 1000 - Number(h.at)) > SKEW_S || !Number.isFinite(Number(h.at))) return false;
  const want = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${h.id}.${h.at}.${body}`).digest("base64");
  return h.sig.split(" ").some((part) => { const [v, got] = part.split(",", 2); return v === "v1" && Boolean(got) && safeEqual(got, want); });
}

type Event = { type?: string; created_at?: string; data?: { email_id?: string; to?: string[] | string; bounce?: { type?: string } } };
const KINDS = { "email.delivered": "delivered", "email.opened": "opened", "email.clicked": "clicked", "email.bounced": "bounced" } as const;

export async function takeResendEvent(e: Event): Promise<boolean> {
  const id = e.data?.email_id, at = e.created_at && !Number.isNaN(Date.parse(e.created_at)) ? new Date(e.created_at).toISOString() : new Date().toISOString();
  if (e.type === "email.complained") {
    const to = Array.isArray(e.data?.to) ? e.data.to : e.data?.to ? [e.data.to] : [];
    for (const address of to) await stopMail(address, "complained", "provider");
    return to.length > 0;
  }
  const kind = KINDS[e.type as keyof typeof KINDS];
  return kind && id ? noteDelivery(id, kind, at, e.data?.bounce?.type === "Permanent") : false;
}
