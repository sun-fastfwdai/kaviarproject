import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { sign, unsign } from "@/lib/crypto";
import { env } from "@/lib/env";
import { layout } from "@/lib/mail/layout";
import { sendMail } from "@/lib/mail/resend";
import { signInLink } from "@/lib/creators/email";

const TO = ["sun@kaviarproject.com", "jlee@kaviarproject.com", "kris@kaviarproject.com"];
const WEEK = 14 * 864e5;

type Kind = "member" | "creator";
type Ticket = { k: Kind; id: string; exp: number };

/** Ask the team, by email, to let a new account in. The account stays closed until someone opens the link. */
export async function askApproval(v: { kind: Kind; id: string; title: string; lines: string[] }) {
  const token = sign({ k: v.kind, id: v.id, exp: Date.now() + WEEK } satisfies Ticket, env.sessionSecret());
  const href = `${env.appUrl()}/api/access/approve?k=${encodeURIComponent(token)}`;
  const sent = await sendMail({
    to: TO,
    subject: v.title,
    ...layout({ art: "hello", lines: v.lines, button: { label: "Approve access", href }, foot: "Kaviar · Access" }),
  });
  if (!sent || "error" in sent) console.error("access request", sent && "error" in sent ? sent.error : "email isn’t connected");
}

const readTicket = (token: string | undefined): Ticket | null => {
  const t = unsign<Ticket>(token, env.sessionSecret());
  return t && (t.k === "member" || t.k === "creator") && t.id && t.exp >= Date.now() ? t : null;
};
/** Who an approval link is about. Reading it changes nothing: mail scanners open every link before a person does. */
export async function askedAccess(token: string | undefined): Promise<{ name: string; email: string; as: string; approved: boolean } | null> {
  const t = readTicket(token);
  if (!t) return null;
  if (t.k === "creator") {
    const [c] = await db.select({ name: schema.creators.name, email: schema.creators.email, at: schema.creators.approvedAt }).from(schema.creators).where(eq(schema.creators.id, t.id)).limit(1);
    return c ? { name: c.name, email: c.email, as: "Creator", approved: Boolean(c.at) } : null;
  }
  const [m] = await db.select({ name: schema.members.name, email: schema.members.email, role: schema.members.role, at: schema.members.approvedAt }).from(schema.members).where(eq(schema.members.id, t.id)).limit(1);
  return m ? { name: m.name, email: m.email, as: m.role === "agency" ? "Agency" : "Brand", approved: Boolean(m.at) } : null;
}

/** Open the account named in a team approval link, once: pressing again doesn't email them again. */
export async function approveAccess(token: string | undefined): Promise<{ ok: boolean; detail: string }> {
  const ticket = readTicket(token);
  if (!ticket) return { ok: false, detail: "This approval link has expired." };
  const was = await askedAccess(token);
  if (was?.approved) return { ok: true, detail: `${was.name} can already sign in.` };
  const now = new Date();
  if (ticket.k === "creator") {
    const [c] = await db.update(schema.creators).set({ approvedAt: now }).where(eq(schema.creators.id, ticket.id)).returning({ email: schema.creators.email, name: schema.creators.name, approvedAt: schema.creators.approvedAt });
    if (!c) return { ok: false, detail: "That creator account is gone." };
    await tell(c.email, c.name, signInLink(ticket.id));
    return { ok: true, detail: `${c.name} can sign in as a creator.` };
  }
  const [m] = await db.update(schema.members).set({ approvedAt: now }).where(eq(schema.members.id, ticket.id)).returning({ email: schema.members.email, name: schema.members.name, role: schema.members.role });
  if (!m) return { ok: false, detail: "That account is gone." };
  const door = m.role === "agency" ? "/agency/login" : m.role === "brand" ? "/portal/login" : "/login";
  await tell(m.email, m.name, `${env.appUrl()}${door}`);
  return { ok: true, detail: `${m.name} can sign in.` };
}

async function tell(email: string, name: string, href: string) {
  const sent = await sendMail({
    to: email,
    subject: "Your Kaviar account is approved",
    ...layout({ art: "in", lines: [`Hi ${name},`, "Your account is approved. You can sign in now."], button: { label: "Sign in", href }, foot: "Kaviar" }),
  });
  if (!sent || "error" in sent) console.error("access granted", sent && "error" in sent ? sent.error : "email isn’t connected");
}
