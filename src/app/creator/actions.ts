"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { createCreatorSession, destroyCreatorSession, requireCreator } from "@/lib/creators/auth";
import { decline, mySend, received, sign, submit } from "@/lib/creators/data";
import { okayCampaign, signSharedAgreement } from "@/lib/creators/agreements";
import { checkCode, sendCode } from "@/lib/creators/email";
import { moveAddress } from "@/lib/creators/parcel";
import { askApproval } from "@/lib/access/request";

const C = schema.creators;
export type CreatorState = { at: number; error?: string; ok?: string; email?: string; step?: "code" } | undefined;

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });
export async function creatorLogin(_: CreatorState, form: FormData): Promise<CreatorState> {
  const p = Login.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your email and password.", email: String(form.get("email") ?? "") };
  const [c] = await db.select({ id: C.id, hash: C.passwordHash, sample: C.isSample, approvedAt: C.approvedAt }).from(C).where(eq(C.email, p.data.email)).limit(1);
  if (!c || c.sample || !c.hash || !(await verifyPassword(p.data.password, c.hash))) return { at: Date.now(), error: c && !c.sample && !c.hash ? "This account signs in with a code we email you." : "That email and password don’t match.", email: p.data.email };
  if (!c.approvedAt) return { at: Date.now(), error: "Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.", email: p.data.email };
  await db.update(C).set({ seenAt: new Date() }).where(eq(C.id, c.id));
  await createCreatorSession(c.id);
  redirect("/creator");
}

export type CreatorJoin = { at: number; error?: string; ok?: boolean; name: string; email: string; instagram: string; tiktok: string; address: string } | undefined;
const Join = z.object({
  name: z.string().trim().min(1, "Add your name").max(80), email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
  instagram: z.string().trim().max(120), tiktok: z.string().trim().max(120),
  address: z.string().trim().min(1, "Add your shipping address").max(400),
});
/** "@name", "name" or the profile's address, as just the name. */
const handleOf = (s: string) => s.replace(/^https?:\/\//i, "").replace(/^(www\.|m\.)?(instagram|tiktok)\.com\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "").toLowerCase();

/** A creator signs up by themselves. Someone the team already has keeps that record and signs in to it instead: a form can't take it over. */
export async function joinCreator(_: CreatorJoin, form: FormData): Promise<CreatorJoin> {
  const raw = (k: string) => String(form.get(k) ?? ""), keep = { at: Date.now(), name: raw("name"), email: raw("email"), instagram: raw("instagram"), tiktok: raw("tiktok"), address: raw("address") };
  if (raw("company_site")) return { ...keep, error: "Check the form." }; // filled only by bots
  const p = Join.safeParse({ ...keep, password: raw("password") });
  if (!p.success) return { ...keep, error: p.error.issues[0]?.message ?? "Check the form." };
  const handles = (["instagram", "tiktok"] as const).map((platform) => ({ platform, handle: handleOf(p.data[platform]), followers: null })).filter((h) => /^[a-z0-9._]{2,40}$/.test(h.handle));
  if (!handles.length) return { ...keep, error: "Add your Instagram or TikTok" };
  const now = new Date();
  const [made] = await db.insert(C).values({ name: p.data.name, email: p.data.email, handles, address: p.data.address, appliedAt: now, seenAt: now, approvedAt: null }).onConflictDoNothing({ target: C.email }).returning({ id: C.id });
  if (!made) return { ...keep, error: "You’re already on our list. Sign in instead." };
  const handlesLine = handles.map((h) => `${h.platform}: @${h.handle}`).join(", ");
  await askApproval({ kind: "creator", id: made.id, title: `Approve creator · ${p.data.name}`, lines: [`${p.data.name} (${p.data.email}) asked to join as a creator.`, handlesLine, `Ships to: ${p.data.address}`] });
  return { ...keep, ok: true };
}

/** Step one of signing in: email a six-digit code. The answer is the same whether or not the address is known. */
const Mail = z.object({ email: z.string().trim().toLowerCase().email() });
export async function requestCode(_: CreatorState, form: FormData): Promise<CreatorState> {
  const p = Mail.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your email.", email: String(form.get("email") ?? "") };
  const r = await sendCode(p.data.email);
  if (r === "off") return { at: Date.now(), error: "Email codes aren’t switched on yet. Use your password.", email: p.data.email };
  if (r === "failed") return { at: Date.now(), error: "The code couldn’t be sent. Try again.", email: p.data.email };
  return { at: Date.now(), step: "code", email: p.data.email };
}

/** Step two: the code signs them in. */
const Code = z.object({ email: z.string().trim().toLowerCase().email(), code: z.string().trim().regex(/^\d{6}$/) });
export async function verifyCode(_: CreatorState, form: FormData): Promise<CreatorState> {
  const email = String(form.get("email") ?? ""), p = Code.safeParse({ email, code: String(form.get("code") ?? "").replace(/\s+/g, "") });
  if (!p.success) return { at: Date.now(), step: "code", error: "Enter the 6-digit code.", email };
  const id = await checkCode(p.data.email, p.data.code);
  if (!id) return { at: Date.now(), step: "code", error: "That code isn’t right, or it has run out.", email: p.data.email };
  const [c] = await db.select({ approvedAt: C.approvedAt }).from(C).where(eq(C.id, id)).limit(1);
  if (!c?.approvedAt) return { at: Date.now(), error: "Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.", email: p.data.email };
  await db.update(C).set({ seenAt: new Date() }).where(eq(C.id, id));
  await createCreatorSession(id);
  redirect("/creator");
}

export async function creatorSignOut() { await destroyCreatorSession(); redirect("/creator/login"); }

/** The creator opened the brief: the first step the team sees after "sent". */
export async function markOpened(sendId: string) { const me = await requireCreator(); await mySend(me.id, sendId, true); }

export async function declineAction(sendId: string): Promise<{ error?: string }> {
  const me = await requireCreator();
  if (!(await decline(me.id, sendId))) return { error: "This brief can’t be answered any more." };
  revalidatePath("/creator", "layout");
  return {};
}

/** Agree to every agreement on a campaign. That is what registers them, and opens the brief and shipping. */
export async function okayCampaignAction(campaignId: string, name: string): Promise<{ error?: string }> {
  const me = await requireCreator();
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return { error: "This campaign isn’t yours." };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 60) || null;
  const r = await okayCampaign(me.id, campaignId, name, ip);
  if (r.error) return r;
  revalidatePath("/creator", "layout");
  return {};
}

/** Sign one agreement shared from a campaign tab. The creator can read it on the campaign. */
export async function signSharedAction(campaignId: string, agreementId: string, name: string): Promise<{ error?: string }> {
  const me = await requireCreator();
  if (!/^[0-9a-f-]{36}$/i.test(campaignId) || !/^[0-9a-f-]{36}$/i.test(agreementId)) return { error: "That agreement isn’t on this campaign." };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 60) || null;
  const r = await signSharedAgreement(me.id, campaignId, agreementId, name, ip);
  if (r.error) return r;
  revalidatePath("/creator", "layout");
  return {};
}

/** Accept a brief by signing its agreement: the creator types their name. */
export async function signAction(sendId: string, name: string): Promise<{ error?: string }> {
  const me = await requireCreator(), typed = name.trim();
  if (typed.length < 2) return { error: "Type your full name to sign." };
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 60) || null;
  if (!(await sign(me.id, sendId, typed, ip))) return { error: "This agreement can’t be signed any more." };
  revalidatePath("/creator", "layout");
  return {};
}

export async function receivedAction(sendId: string): Promise<{ error?: string }> {
  const me = await requireCreator();
  if (!(await received(me.id, sendId))) return { error: "That couldn’t be saved." };
  revalidatePath("/creator", "layout");
  return {};
}

/** The link to the creator's live post on their own account. */
export async function postLinkAction(sendId: string, url: string): Promise<{ error?: string }> {
  const me = await requireCreator();
  const { saveMyPost } = await import("@/lib/creators/my-post");
  const r = await saveMyPost(me.id, sendId, url);
  if ("error" in r) return r;
  revalidatePath("/creator", "layout");
  return {};
}

export async function submitAction(sendId: string, note: string): Promise<{ error?: string }> {
  const me = await requireCreator(), r = await submit(me.id, sendId, note);
  if ("error" in r) return r;
  revalidatePath("/creator", "layout");
  return {};
}

const Profile = z.object({ name: z.string().trim().min(1, "Add your name").max(80), address: z.string().trim().max(400) });
export async function saveProfile(_: CreatorState, form: FormData): Promise<CreatorState> {
  const me = await requireCreator(), p = Profile.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: p.error.issues[0]?.message ?? "Check the form." };
  await db.update(C).set({ name: p.data.name, address: p.data.address || null }).where(eq(C.id, me.id));
  await moveAddress(me.id, p.data.address || null);
  revalidatePath("/creator", "layout");
  return { at: Date.now(), ok: "Saved" };
}

const Pass = z.object({ current: z.string().max(200).default(""), next: z.string().min(10, "Use at least 10 characters").max(200) });
export async function changePassword(_: CreatorState, form: FormData): Promise<CreatorState> {
  const me = await requireCreator(), p = Pass.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: p.error.issues[0]?.message ?? "Check the form." };
  const [c] = await db.select({ hash: C.passwordHash }).from(C).where(eq(C.id, me.id)).limit(1);
  if (c?.hash && !(await verifyPassword(p.data.current, c.hash))) return { at: Date.now(), error: "The current password isn’t right." };
  await db.update(C).set({ passwordHash: await hashPassword(p.data.next) }).where(eq(C.id, me.id));
  revalidatePath("/creator/account");
  return { at: Date.now(), ok: c?.hash ? "Password changed" : "Password set" };
}
