import "server-only";
import { randomInt } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { safeEqual, sha256, sign, unsign } from "../crypto";
import { env } from "../env";
import { emailReady, layout, sendMail } from "../mail/resend";

/**
 * Email to creators, and the one-time code they sign in with. Every email is kept on the brief whether or not it could be sent:
 * "held" until email is connected, "sent" once it has left.
 */
const E = schema.creatorEmails, K = schema.creatorCodes, C = schema.creators;
export const portalUrl = () => (process.env.APP_URL ?? "").trim().replace(/\/$/, "") || "https://kaviarproject.vercel.app";
const sampleAddress = (email: string) => /@sample\.kaviar\.ai$|\.test$/i.test(email);

/** The link in a creator's email: opens their sign-in with the email already filled in. It carries who they are, never a password. */
export const signInLink = (creatorId: string) => `${portalUrl()}/creator/login?k=${sign({ c: creatorId }, env.sessionSecret())}`;
export async function emailFromLink(k: string | undefined): Promise<string | null> {
  const id = unsign<{ c?: string }>(k, env.sessionSecret())?.c;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [c] = await db.select({ email: C.email }).from(C).where(and(eq(C.id, id), eq(C.isSample, false))).limit(1);
  return c?.email ?? null;
}

export type Posted = "sent" | "held" | "failed";
/** Keep an email on the brief and send it if email is connected. The button, when there is one, opens the creator's sign-in. */
export async function post(v: { creatorId: string; sendId: string | null; kind: "invite" | "reminder" | "changes" | "approved" | "shipped"; to: string; subject: string; lines: string[]; button?: string }): Promise<Posted> {
  const mail = layout({ lines: v.lines, button: v.button ? { label: v.button, href: signInLink(v.creatorId) } : undefined });
  const [row] = await db.insert(E).values({ creatorId: v.creatorId, sendId: v.sendId, kind: v.kind, toEmail: v.to, subject: v.subject, body: [...v.lines, "", "Kaviar"].join("\n") }).returning({ id: E.id });
  if (!emailReady() || sampleAddress(v.to)) return "held";
  const r = await sendMail({ to: v.to, subject: v.subject, ...mail });
  if (!r || "error" in r) return "failed";
  await db.update(E).set({ status: "sent", events: [{ at: new Date().toISOString(), kind: "sent" }] }).where(eq(E.id, row.id));
  return "sent";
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
  const r = await sendMail({ to: email, subject: `${code} is your Kaviar code`, ...layout({ lines: [`Hi ${c.name.split(" ")[0]},`, "Your sign-in code:"], code, foot: `It works for ${MINUTES} minutes. If you didn’t ask for it, ignore this email.` }) });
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
