"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { createCreatorSession, destroyCreatorSession, requireCreator } from "@/lib/creators/auth";
import { mySend, respond, submit } from "@/lib/creators/data";

const C = schema.creators;
export type CreatorState = { at: number; error?: string; ok?: string; email?: string } | undefined;

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });
export async function creatorLogin(_: CreatorState, form: FormData): Promise<CreatorState> {
  const p = Login.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your email and password.", email: String(form.get("email") ?? "") };
  const [c] = await db.select({ id: C.id, hash: C.passwordHash, sample: C.isSample }).from(C).where(eq(C.email, p.data.email)).limit(1);
  if (!c || c.sample || !c.hash || !(await verifyPassword(p.data.password, c.hash))) return { at: Date.now(), error: "That email and password don’t match.", email: p.data.email };
  await db.update(C).set({ seenAt: new Date() }).where(eq(C.id, c.id));
  await createCreatorSession(c.id);
  redirect("/creator");
}

export async function creatorSignOut() { await destroyCreatorSession(); redirect("/creator/login"); }

/** The creator opened the brief: the first step the team sees after "sent". */
export async function markOpened(sendId: string) { const me = await requireCreator(); await mySend(me.id, sendId, true); }

export async function respondAction(sendId: string, accept: boolean): Promise<{ error?: string }> {
  const me = await requireCreator();
  if (!(await respond(me.id, sendId, accept))) return { error: "This brief can’t be answered any more." };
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
  revalidatePath("/creator", "layout");
  return { at: Date.now(), ok: "Saved" };
}

const Pass = z.object({ current: z.string().min(1, "Enter your current password"), next: z.string().min(10, "Use at least 10 characters").max(200) });
export async function changePassword(_: CreatorState, form: FormData): Promise<CreatorState> {
  const me = await requireCreator(), p = Pass.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: p.error.issues[0]?.message ?? "Check the form." };
  const [c] = await db.select({ hash: C.passwordHash }).from(C).where(eq(C.id, me.id)).limit(1);
  if (!c?.hash || !(await verifyPassword(p.data.current, c.hash))) return { at: Date.now(), error: "The current password isn’t right." };
  await db.update(C).set({ passwordHash: await hashPassword(p.data.next) }).where(eq(C.id, me.id));
  return { at: Date.now(), ok: "Password changed" };
}
