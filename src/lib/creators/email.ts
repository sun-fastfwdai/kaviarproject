import "server-only";
import { randomInt } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { safeEqual, sha256, sign, unsign } from "../crypto";
import { env } from "../env";
import type { CreatorEmailKind, CreatorEmailStatus } from "../db/schema";
import { layout, type Art } from "../mail/layout";
import { emailReady, sendMail } from "../mail/resend";
import { optedOut, stopMail } from "../mail/optout";
import { recordCreator, recordSend } from "./events";

/**
 * Email to creators, and the one-time code they sign in with. Every email is kept on the brief whether or not it could be sent:
 * "held" until email is connected, "sent" once it has left.
 */
const E = schema.creatorEmails, K = schema.creatorCodes, C = schema.creators;
export const portalUrl = () => (process.env.APP_URL ?? "").trim().replace(/\/$/, "") || "https://kaviarproject.vercel.app";
const sampleAddress = (email: string) => /@sample\.kaviar\.ai$|\.test$/i.test(email);

/** Whether a new account may sign in straight away: the team put them on something, so nobody has to approve them again. */
export async function letIn(creatorIds: string[]): Promise<void> {
  if (creatorIds.length) await db.update(C).set({ approvedAt: new Date() }).where(and(inArray(C.id, creatorIds), isNull(C.approvedAt)));
}

/** The link in a creator's email: opens their sign-in with the email already filled in. It carries who they are, never a password. */
export const signInLink = (creatorId: string) => `${portalUrl()}/creator/login?k=${sign({ c: creatorId }, env.sessionSecret())}`;
export async function emailFromLink(k: string | undefined): Promise<string | null> {
  const id = unsign<{ c?: string }>(k, env.sessionSecret())?.c;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [c] = await db.select({ email: C.email }).from(C).where(and(eq(C.id, id), eq(C.isSample, false))).limit(1);
  return c?.email ?? null;
}

export type Posted = "sent" | "held" | "failed";
type Letter = { creatorId: string; sendId: string | null; kind: CreatorEmailKind; to: string; subject: string; lines: string[]; button?: string };
type Row = { id: string; creatorId: string; kind: CreatorEmailKind; to: string; subject: string; body: string; button: string | null; events: { at: string; kind: CreatorEmailStatus }[] };

const PICTURE: Record<CreatorEmailKind, Art | undefined> = { invite: "brief", reminder: "due", changes: "take", approved: "yes", shipped: "way", joined: "in", applied: "got", updated: undefined };
/** Hand one kept email to the email service, and write down how that went. */
async function deliver(r: Row): Promise<Posted> {
  const lines = r.body.split("\n").slice(0, -2); // the stored text ends with a blank line and "Kaviar"; the layout adds its own
  const sent = await sendMail({ to: r.to, subject: r.subject, key: r.id, ...layout({ art: PICTURE[r.kind], lines, button: r.button ? { label: r.button, href: signInLink(r.creatorId) } : undefined }) });
  const at = new Date().toISOString();
  if (sent && "id" in sent) { await db.update(E).set({ status: "sent", providerId: sent.id, events: [...r.events, { at, kind: "sent" }] }).where(eq(E.id, r.id)); return "sent"; }
  await db.update(E).set({ status: "failed", events: [...r.events, { at, kind: "failed" }] }).where(eq(E.id, r.id));
  return "failed";
}

/** Keep an email on the brief and send it if email is connected. The button, when there is one, opens the creator's sign-in. */
export async function postLetter(v: Letter): Promise<{ id: string; status: Posted }> {
  const [row] = await db.insert(E).values({ creatorId: v.creatorId, sendId: v.sendId, kind: v.kind, toEmail: v.to, subject: v.subject, body: [...v.lines, "", "Kaviar"].join("\n"), button: v.button ?? null }).returning({ id: E.id, body: E.body });
  // An invite is us writing first: someone who asked us to stop doesn't get one. Mail about work they agreed to still goes.
  if (!emailReady() || sampleAddress(v.to) || (v.kind === "invite" && await optedOut(v.to))) return { id: row.id, status: "held" };
  return { id: row.id, status: await deliver({ id: row.id, creatorId: v.creatorId, kind: v.kind, to: v.to, subject: v.subject, body: row.body, button: v.button ?? null, events: [] }) };
}
export const post = async (v: Letter): Promise<Posted> => (await postLetter(v)).status;

const TRIES_MAIL = 5;
/**
 * Try the emails that didn't go again: five times over two days, then they stay marked as failed for the team to see. Only ones the
 * email service refused or missed. "Held" is different: those waited on purpose and are never sent late.
 */
export async function retryFailedEmails(): Promise<{ sent: number; failed: number }> {
  if (!emailReady()) return { sent: 0, failed: 0 };
  const rows = await db.select({ id: E.id, creatorId: E.creatorId, kind: E.kind, to: E.toEmail, subject: E.subject, body: E.body, button: E.button, events: E.events }).from(E)
    .where(and(eq(E.status, "failed"), gt(E.createdAt, sql`now() - interval '2 days'`), sql`jsonb_array_length(${E.events}) < ${TRIES_MAIL}`)).orderBy(E.createdAt).limit(20);
  let sent = 0, failed = 0;
  for (const r of rows) {
    const last = Date.parse(r.events.at(-1)?.at ?? ""), wait = 10 * 60_000 * 3 ** (r.events.length - 1); // 10 minutes, 30, 90, then 4.5 hours
    if (last && Date.now() - last < wait) continue;
    if (sampleAddress(r.to)) continue;
    if ((await deliver(r)) === "sent") sent += 1; else failed += 1;
  }
  return { sent, failed };
}

const RANK: Record<CreatorEmailStatus, number> = { held: 0, failed: 0, sent: 1, delivered: 2, opened: 3, clicked: 4, bounced: 5 };
/** Delivery news about one email. It only moves forward: an "opened" that arrives after "clicked" is kept in the history, not on the label. */
export async function noteDelivery(providerId: string, kind: "delivered" | "opened" | "clicked" | "bounced", at: string, hard: boolean): Promise<boolean> {
  const [r] = await db.select({ id: E.id, creatorId: E.creatorId, sendId: E.sendId, to: E.toEmail, status: E.status, events: E.events }).from(E).where(eq(E.providerId, providerId)).limit(1);
  if (!r) return false;
  if (!r.events.some((e) => e.kind === kind)) await db.update(E).set({ events: sql`${E.events} || ${JSON.stringify([{ at, kind }])}::jsonb`, ...(RANK[kind] > RANK[r.status] ? { status: kind } : {}) }).where(eq(E.id, r.id));
  if (r.sendId) await recordSend(r.sendId, kind, { email: r.id }); else await recordCreator(r.creatorId, kind, r.id, { email: r.id });
  if (kind === "bounced" && hard) await stopMail(r.to, "bounced", "provider");
  return true;
}

// ------------------------------------------------------------------ sign-in codes
const MINUTES = 10, TRIES = 5;
const seal = (creatorId: string, code: string) => sha256(`${creatorId}:${code}`);

/**
 * Email a six-digit code to a creator. Says nothing about whether the address is known: an unknown email gets the same answer and no
 * email. At most one code a minute and five an hour for one person.
 */
export async function sendCode(email: string): Promise<"sent" | "off" | "failed"> {
  if (!emailReady()) return "off";
  const [c] = await db.select({ id: C.id, name: C.name }).from(C).where(and(eq(C.email, email), eq(C.isSample, false))).limit(1);
  if (!c) return "sent";
  const [n] = await db.select({ hour: sql<number>`count(*)::int`, minute: sql<number>`count(*) filter (where ${K.createdAt} > now() - interval '1 minute')::int` }).from(K).where(and(eq(K.creatorId, c.id), gt(K.createdAt, sql`now() - interval '1 hour'`)));
  if ((n?.minute ?? 0) > 0 || (n?.hour ?? 0) >= 5) return "sent"; // the code already in their inbox still works
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.insert(K).values({ creatorId: c.id, codeHash: seal(c.id, code), expiresAt: new Date(Date.now() + MINUTES * 60_000) });
  const r = await sendMail({ to: email, subject: `${code} is your Kaviar code`, ...layout({ art: "code", lines: [`Hi ${c.name.split(" ")[0]},`, "Your sign-in code:"], code, foot: `It works for ${MINUTES} minutes. If you didn’t ask for it, ignore this email.` }) });
  return r && "id" in r ? "sent" : "failed";
}

/** The creator this code signs in, or null. A code works once, for ten minutes, and gives up after five wrong tries. */
export async function checkCode(email: string, code: string): Promise<string | null> {
  const [c] = await db.select({ id: C.id }).from(C).where(and(eq(C.email, email), eq(C.isSample, false))).limit(1);
  if (!c) return null;
  const [k] = await db.select({ id: K.id, hash: K.codeHash, tries: K.tries }).from(K).where(and(eq(K.creatorId, c.id), isNull(K.usedAt), gt(K.expiresAt, sql`now()`))).orderBy(desc(K.createdAt)).limit(1);
  if (!k || k.tries >= TRIES) return null;
  if (!safeEqual(k.hash, seal(c.id, code))) { await db.update(K).set({ tries: k.tries + 1 }).where(eq(K.id, k.id)); return null; }
  await db.update(K).set({ usedAt: new Date() }).where(eq(K.id, k.id));
  return c.id;
}
