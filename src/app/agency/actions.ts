"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { hashPassword, sha256, verifyPassword } from "@/lib/crypto";
import { createSession, destroySession, getMember } from "@/lib/auth";
import { toUrl } from "@/lib/ai/site";
import { newBrand } from "@/lib/portal/new-brand";
import { askApproval } from "@/lib/access/request";

export type AgencyState = { error?: string; ok?: boolean; email?: string; name?: string; other?: "brand"; at?: number } | undefined;

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

/** The agencies' own sign-in: agency accounts only. */
export async function agencyLogin(_: AgencyState, form: FormData): Promise<AgencyState> {
  const p = Login.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your email and password.", email: String(form.get("email") ?? "") };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.email, p.data.email)).limit(1);
  if (!m || !m.passwordHash || !(await verifyPassword(p.data.password, m.passwordHash))) return { at: Date.now(), error: m && !m.passwordHash ? "This account signs in with Google." : "That email and password don’t match.", email: p.data.email };
  if (m.role === "brand") return { at: Date.now(), error: "This is a brand account.", email: p.data.email, other: "brand" };
  if (m.role !== "agency") return { at: Date.now(), error: "That email and password don’t match.", email: p.data.email };
  if (!m.approvedAt) return { at: Date.now(), error: "Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.", email: p.data.email };
  await createSession(m.id);
  redirect("/agency");
}

/** Take one use of an agency invite, atomically, and say which brand it brings. Null when the link can't be used. */
async function claim(code: string): Promise<{ brandId: string | null } | null> {
  const I = schema.invites;
  const [invite] = await db.update(I).set({ uses: sql`${I.uses} + 1` })
    .where(and(eq(I.codeHash, sha256(code)), eq(I.role, "agency"), isNull(I.revokedAt), gt(I.expiresAt, sql`now()`), lt(I.uses, I.maxUses)))
    .returning({ brandId: I.brandId });
  return invite ?? null;
}

const Join = z.object({
  code: z.string().trim().optional(),
  name: z.string().trim().min(1, "Add your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(10, "Use at least 10 characters"),
});

/** An agency creates its account. An invite link, when there is one, also brings the brand it was made for. */
export async function joinAgency(_: AgencyState, form: FormData): Promise<AgencyState> {
  const raw = Object.fromEntries(form);
  const keep = { name: String(raw.name ?? ""), email: String(raw.email ?? ""), at: Date.now() };
  if (String(raw.company_site ?? "")) return { ...keep, error: "Check the form." }; // filled only by bots
  const p = Join.safeParse(raw);
  if (!p.success) return { ...keep, error: p.error.issues[0]?.message ?? "Check the form." };
  const [taken] = await db.select({ id: schema.members.id }).from(schema.members).where(eq(schema.members.email, p.data.email)).limit(1);
  if (taken) return { ...keep, error: "There’s already an account with this email. Sign in instead." };
  const invite = p.data.code ? await claim(p.data.code) : null;
  if (p.data.code && !invite) return { ...keep, error: "This invite isn’t valid anymore. Ask Kaviar for a new link." };
  const open = !p.data.code;
  const [m] = await db.insert(schema.members).values({ name: p.data.name, email: p.data.email, role: "agency", passwordHash: await hashPassword(p.data.password), approvedAt: open ? null : new Date() }).returning({ id: schema.members.id });
  if (invite?.brandId) await db.insert(schema.memberBrands).values({ memberId: m.id, brandId: invite.brandId }).onConflictDoNothing();
  if (open) {
    await askApproval({ kind: "member", id: m.id, title: `Approve agency · ${p.data.name}`, lines: [`${p.data.name} (${p.data.email}) asked for an agency account.`] });
    return { ...keep, ok: true };
  }
  await createSession(m.id);
  redirect("/agency");
}

/** An agency that is already signed in opens another invite link: the brand it brings joins the agency's list. */
export async function addInvitedBrand(code: string): Promise<{ error: string } | void> {
  const me = await getMember();
  if (!me || me.role !== "agency") redirect("/agency/login");
  const invite = await claim(code.trim());
  if (!invite?.brandId) return { error: "This invite isn’t valid anymore. Ask Kaviar for a new link." };
  await db.insert(schema.memberBrands).values({ memberId: me.id, brandId: invite.brandId }).onConflictDoNothing();
  revalidatePath("/agency");
  redirect("/agency");
}

const NewClient = z.object({ brand: z.string().trim().min(1, "Add the brand’s name").max(60), website: z.string().trim().max(200).optional() });
/** An agency adds a client itself: a new brand with its website, which is read right away. Only a brand it made this way, or was invited to, is ever on its list. */
export async function addClient(v: { brand: string; website: string }): Promise<{ error: string } | void> {
  const me = await getMember();
  if (!me || me.role !== "agency") redirect("/agency/login");
  const p = NewClient.safeParse(v);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Check the form." };
  const site = p.data.website ? toUrl(p.data.website) : null;
  if (p.data.website && !site) return { error: "Check the website, like brand.com" };
  const [n] = await db.select({ made: sql<number>`count(*)::int` }).from(schema.brands).where(eq(schema.brands.createdBy, me.id));
  if ((n?.made ?? 0) >= 30) return { error: "That’s the most brands one account can add. Ask Kaviar for more." };
  const b = await newBrand({ name: p.data.brand, site: site?.origin ?? null, memberId: me.id, by: me.name, invited: false });
  await db.insert(schema.memberBrands).values({ memberId: me.id, brandId: b.id }).onConflictDoNothing();
  revalidatePath("/agency");
  redirect(`/portal/setup/${b.slug}`);
}

export async function agencySignOut() {
  await destroySession();
  redirect("/agency/login");
}
