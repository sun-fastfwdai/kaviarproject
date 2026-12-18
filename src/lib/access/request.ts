import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { sign, unsign } from "@/lib/crypto";
import { env } from "@/lib/env";
import { layout, sendMail } from "@/lib/mail/resend";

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
    ...layout({ lines: v.lines, button: { label: "Approve access", href }, foot: "Kaviar · Access" }),
  });
  if (!sent || "error" in sent) console.error("access request", sent && "error" in sent ? sent.error : "email isn’t connected");
}

/** Open the account named in a team approval link. */
export async function approveAccess(token: string | undefined): Promise<{ ok: boolean; detail: string }> {
  const ticket = unsign<Ticket>(token, env.sessionSecret());
  if (!ticket || (ticket.k !== "member" && ticket.k !== "creator") || !ticket.id || ticket.exp < Date.now()) return { ok: false, detail: "This approval link has expired." };
  const now = new Date();
  if (ticket.k === "creator") {
    const [c] = await db.update(schema.creators).set({ approvedAt: now }).where(eq(schema.creators.id, ticket.id)).returning({ email: schema.creators.email, name: schema.creators.name, approvedAt: schema.creators.approvedAt });
    if (!c) return { ok: false, detail: "That creator account is gone." };
    await tell(c.email, c.name, `${env.appUrl()}/creator/login`);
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
    ...layout({ lines: [`Hi ${name},`, "Your account is approved. You can sign in now."], button: { label: "Sign in", href }, foot: "Kaviar" }),
  });
  if (!sent || "error" in sent) console.error("access granted", sent && "error" in sent ? sent.error : "email isn’t connected");
}
