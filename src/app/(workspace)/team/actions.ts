"use server";
import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { requireMember, SESSION_COOKIE } from "@/lib/auth";
import { teamDoor } from "@/lib/door";
import { hashPassword, randomToken, sha256, verifyPassword } from "@/lib/crypto";
import { usernameOf } from "@/lib/username";
import { cookies } from "next/headers";

export type TeamState = { error?: string; created?: { name: string; email: string; password: string; signIn?: string }; ok?: string; at?: number } | undefined;

const tempPassword = () => randomToken(12).replace(/[-_]/g, "x").slice(0, 14);

async function requireOwner() {
  const m = await requireMember();
  if (m.role !== "owner") throw new Error("Only owners can manage the team.");
  return m;
}

/** Where a new login signs in: the page to send them, shown once with their password. */
const signInOf = (role: string) => {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}${role === "agency" ? "/agency/login" : role === "brand" ? "/portal/login" : teamDoor()}`;
};

const Add = z.object({
  name: z.string().trim().min(1, "Add their name").max(80),
  email: z.string().trim().toLowerCase().min(1).max(80),
  role: z.enum(["operator", "owner", "brand", "agency"]),
  brand: z.string().uuid().optional().or(z.literal("")),
});
/** The brand a brand login is for, or the first brand an agency looks after — it must exist, or the request is refused. */
async function brandFor(role: string, id: string | undefined | null): Promise<{ id: string } | null | "missing"> {
  if (role !== "brand" && role !== "agency") return null;
  if (!id) return "missing";
  const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.id, id)).limit(1);
  return b ?? "missing";
}

export async function addMember(_: TeamState, form: FormData): Promise<TeamState> {
  await requireOwner();
  const p = Add.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message, at: Date.now() };
  const login = p.data.role === "brand" ? usernameOf(p.data.email) : z.string().email().safeParse(p.data.email).data ?? null;
  if (!login) return { error: p.data.role === "brand" ? (p.data.email.includes("@") ? "Use a username, not an email." : "Use a username: letters, numbers, dots or dashes.") : "Enter a valid email", at: Date.now() };
  const [exists] = await db.select({ id: schema.members.id }).from(schema.members).where(eq(schema.members.email, login)).limit(1);
  if (exists) return { error: p.data.role === "brand" ? "That username is already used." : "Someone with that email is already on the team.", at: Date.now() };
  const brand = await brandFor(p.data.role, p.data.brand);
  if (brand === "missing") return { error: "Pick the brand this login is for.", at: Date.now() };
  const password = tempPassword();
  // Invite teammate is the owner's yes: the account can sign in immediately. Self-serve signup stays closed until Kaviar approves it.
  const [m] = await db.insert(schema.members).values({ name: p.data.name, email: login, role: p.data.role, passwordHash: await hashPassword(password), approvedAt: new Date() }).returning({ id: schema.members.id });
  if (brand) await db.insert(schema.memberBrands).values({ memberId: m.id, brandId: brand.id });
  revalidatePath("/team");
  return { created: { name: p.data.name, email: login, password, signIn: signInOf(p.data.role) }, at: Date.now() };
}

/** New one-time password for a teammate; signs them out everywhere. */
export async function resetPassword(memberId: string): Promise<TeamState> {
  const me = await requireOwner();
  if (memberId === me.id) return { error: "Use “Change your password” for your own account.", at: Date.now() };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.id, memberId)).limit(1);
  if (!m) return { error: "That teammate no longer exists.", at: Date.now() };
  const password = tempPassword();
  await db.update(schema.members).set({ passwordHash: await hashPassword(password) }).where(eq(schema.members.id, memberId));
  await db.delete(schema.sessions).where(eq(schema.sessions.memberId, memberId));
  return { created: { name: m.name, email: m.email, password, signIn: signInOf(m.role) }, at: Date.now() };
}

export async function removeMember(memberId: string) {
  const me = await requireOwner();
  if (memberId === me.id) return;
  await db.delete(schema.members).where(and(eq(schema.members.id, memberId), ne(schema.members.id, me.id)));
  revalidatePath("/team");
}

const Change = z.object({ current: z.string().min(1, "Enter your current password"), next: z.string().min(10, "Use at least 10 characters") });

export async function changePassword(_: TeamState, form: FormData): Promise<TeamState> {
  const me = await requireMember();
  const p = Change.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: p.error.issues[0]?.message, at: Date.now() };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.id, me.id)).limit(1);
  if (!m || !m.passwordHash || !(await verifyPassword(p.data.current, m.passwordHash))) return { error: m && !m.passwordHash ? "This account signs in with Google." : "Your current password doesn’t match.", at: Date.now() };
  await db.update(schema.members).set({ passwordHash: await hashPassword(p.data.next) }).where(eq(schema.members.id, me.id));
  // Sign out every other session; keep this one.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  await db.delete(schema.sessions).where(and(eq(schema.sessions.memberId, me.id), ne(schema.sessions.id, token ? sha256(token) : "")));
  return { ok: "Password changed. Other devices were signed out.", at: Date.now() };
}

// ---------------------------------------------------------------- Invite links
const INVITE_DAYS = 7;
const INVITE_USES = 10;

export type InviteState = { error?: string; url?: string; uses?: number; at?: number } | undefined;

export async function createInvite(_: InviteState, form: FormData): Promise<InviteState> {
  const me = await requireOwner();
  const asked = form.get("role"), role = asked === "owner" ? "owner" : asked === "brand" ? "brand" : asked === "agency" ? "agency" : asked === "new-brand" ? "new-brand" : "operator";
  const brand = await brandFor(role, String(form.get("brand") ?? ""));
  if (brand === "missing") return { error: "Pick the brand this link is for.", at: Date.now() };
  const code = randomToken(18);
  // A link into the team is for one person. A brand's or an agency's link can bring several colleagues.
  const uses = role === "owner" || role === "operator" ? 1 : INVITE_USES;
  await db.insert(schema.invites).values({
    codeHash: sha256(code), hint: code.slice(-4), role, brandId: brand?.id ?? null, maxUses: uses,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5), createdBy: me.id,
  });
  revalidatePath("/team");
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  // Brands join through the brand portal; a "new brand" link lets them set up their own brand there.
  return { url: role === "agency" ? `${base}/agency/join?code=${code}` : role === "brand" || role === "new-brand" ? `${base}/portal/join?code=${code}` : `${base}/signup?code=${code}`, uses, at: Date.now() };
}

export async function revokeInvite(id: string) {
  await requireOwner();
  await db.update(schema.invites).set({ revokedAt: new Date() }).where(eq(schema.invites.id, id));
  revalidatePath("/team");
}
