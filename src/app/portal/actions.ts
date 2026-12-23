"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { hashPassword, sha256, verifyPassword } from "@/lib/crypto";
import { createSession, destroySession, getMember } from "@/lib/auth";
import { toUrl } from "@/lib/ai/site";
import { newBrand } from "@/lib/portal/new-brand";
import { usernameOf } from "@/lib/username";
import { askApproval } from "@/lib/access/request";
import { attachHeldStore } from "@/lib/shopify/held";
import { registerWebhooks } from "@/lib/shopify/webhooks";
import { runBrandSync } from "@/lib/sync/run";

export type PortalState = { error?: string; ok?: boolean; email?: string; name?: string; brand?: string; website?: string; other?: "agency"; at?: number } | undefined;

const Login = z.object({ email: z.string().trim().toLowerCase().min(1).max(80), password: z.string().min(1) });

/** The brand portal's own sign-in: brand accounts only. The field is a username; older accounts can still type the email they were given. */
export async function portalLogin(_: PortalState, form: FormData): Promise<PortalState> {
  const p = Login.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your username and password.", email: String(form.get("email") ?? "") };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.email, p.data.email)).limit(1);
  if (!m || !m.passwordHash || !(await verifyPassword(p.data.password, m.passwordHash))) return { at: Date.now(), error: m && !m.passwordHash ? "This account signs in with Google." : "That username and password don’t match.", email: p.data.email };
  if (m.role === "agency") return { at: Date.now(), error: "This is an agency account.", email: p.data.email, other: "agency" };
  if (m.role !== "brand") return { at: Date.now(), error: "That username and password don’t match.", email: p.data.email };
  if (!m.approvedAt) return { at: Date.now(), error: "Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.", email: p.data.email };
  await createSession(m.id);
  redirect("/portal");
}

const Join = z.object({
  code: z.string().trim().optional(),
  brand: z.string().trim().max(60).optional(),
  website: z.string().trim().max(200).optional(),
  name: z.string().trim().min(1, "Add your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(10, "Use at least 10 characters"),
});

/**
 * Creates a brand account. Without a code a new brand signs itself up; with one it joins the brand the invite was made for
 * (or, for a "new brand" invite, creates it). A new brand with a website gets its social profiles found and read right away.
 */
export async function joinPortal(_: PortalState, form: FormData): Promise<PortalState> {
  const raw = Object.fromEntries(form);
  const keep = { name: String(raw.name ?? ""), email: String(raw.email ?? ""), brand: String(raw.brand ?? ""), website: String(raw.website ?? ""), at: Date.now() };
  if (String(raw.company_site ?? "")) return { ...keep, error: "Check the form." }; // filled only by bots
  const p = Join.safeParse(raw);
  if (!p.success) return { ...keep, error: p.error.issues[0]?.message ?? "Check the form." };
  const [taken] = await db.select({ id: schema.members.id }).from(schema.members).where(eq(schema.members.email, p.data.email)).limit(1);
  if (taken) return { ...keep, error: "There’s already an account with this email. Sign in instead." };

  const I = schema.invites, code = p.data.code || null;
  let brandId: string | null = null, setup: string | null = null;
  if (code) {
    // Claim one use of the invite atomically, so a link can’t be used more times than allowed.
    const [invite] = await db.update(I).set({ uses: sql`${I.uses} + 1` })
      .where(and(eq(I.codeHash, sha256(code)), isNull(I.revokedAt), gt(I.expiresAt, sql`now()`), lt(I.uses, I.maxUses), sql`(${I.brandId} is not null or ${I.role} = 'new-brand')`, sql`${I.role} <> 'agency'`)) // an agency's link is used at /agency/join
      .returning({ brandId: I.brandId });
    if (!invite) return { ...keep, error: "This invite isn’t valid anymore. Create an account instead." };
    brandId = invite.brandId;
  }
  const site = !brandId && p.data.website ? toUrl(p.data.website) : null;
  if (!brandId) {
    if (!p.data.brand) return { ...keep, error: "Add your brand’s name" };
    if (p.data.website && !site) return { ...keep, error: "Check the website, like brand.com" };
  }

  const open = !code;
  const [m] = await db.insert(schema.members).values({ name: p.data.name, email: p.data.email, role: "brand", passwordHash: await hashPassword(p.data.password), approvedAt: open ? null : new Date() }).returning({ id: schema.members.id });
  if (!brandId) {
    const b = await newBrand({ name: p.data.brand!, site: site?.origin ?? null, memberId: m.id, by: p.data.name, invited: Boolean(code) });
    brandId = b.id; setup = b.slug;
  }
  await db.insert(schema.memberBrands).values({ memberId: m.id, brandId });
  // A store this browser approved on Shopify before the account existed joins the brand now, approved or still waiting.
  const store = await attachHeldStore({ id: m.id, name: p.data.name, email: p.data.email, role: "brand", brands: [brandId] });
  if (store) after(async () => {
    const hooks = await registerWebhooks(store.connectionId);
    if (hooks.errors.length) console.warn("webhook registration", hooks.errors);
    await runBrandSync(store.brandId, "connect", ["shopify"]);
  });
  if (open) {
    await askApproval({ kind: "member", id: m.id, title: `Approve brand · ${p.data.brand}`, lines: [`${p.data.name} (${p.data.email}) asked for a brand account.`, `Brand: ${p.data.brand}`, site ? `Website: ${site.origin}` : ""].filter(Boolean) });
    return { ...keep, ok: true };
  }
  await createSession(m.id);
  redirect(setup ? `/portal/setup/${setup}` : "/portal"); // an invited brand starts on its setup steps
}

const BrandLogin = z.object({
  slug: z.string().trim().min(1),
  username: z.string().trim().min(1, "Add a username").max(80),
  password: z.string().min(10, "Use at least 10 characters"),
});

/** The team sets the username and password this brand uses on the brand portal. The username is what they type to sign in. */
export async function setBrandLogin(_: PortalState, form: FormData): Promise<PortalState> {
  const me = await getMember();
  if (!me || me.brands) return { at: Date.now(), error: "Only the Kaviar team can set a brand login." };
  const p = BrandLogin.safeParse(Object.fromEntries(form));
  const typed = String(form.get("username") ?? "").trim().toLowerCase();
  if (!p.success) return { at: Date.now(), error: p.error.issues[0]?.message ?? "Check the form.", email: typed };
  const [brand] = await db.select({ id: schema.brands.id, name: schema.brands.name }).from(schema.brands).where(eq(schema.brands.slug, p.data.slug)).limit(1);
  if (!brand) return { at: Date.now(), error: "That brand is gone.", email: typed };
  const [current] = await db.select({ id: schema.members.id, email: schema.members.email }).from(schema.memberBrands)
    .innerJoin(schema.members, eq(schema.members.id, schema.memberBrands.memberId))
    .where(and(eq(schema.memberBrands.brandId, brand.id), eq(schema.members.role, "brand"))).limit(1);
  const username = usernameOf(typed);
  const keep = current && typed === current.email.toLowerCase();
  if (!username && !keep) return { at: Date.now(), error: typed.includes("@") ? "Use a username, not an email." : "Use a username: letters, numbers, dots or dashes.", email: typed };
  const login = username ?? current!.email;
  const passwordHash = await hashPassword(p.data.password);
  const [taken] = await db.select({ id: schema.members.id, role: schema.members.role }).from(schema.members).where(eq(schema.members.email, login)).limit(1);
  if (taken && (!current || taken.id !== current.id)) return { at: Date.now(), error: "That username is already used.", email: typed };
  const memberId = taken
    ? taken.id
    : current
      ? current.id
      : (await db.insert(schema.members).values({ email: login, name: brand.name, role: "brand", passwordHash, approvedAt: new Date() }).returning({ id: schema.members.id }))[0].id;
  if (taken || current) await db.update(schema.members).set({ email: login, passwordHash, approvedAt: new Date() }).where(eq(schema.members.id, memberId));
  await db.insert(schema.memberBrands).values({ memberId, brandId: brand.id }).onConflictDoNothing();
  return { at: Date.now(), ok: true, email: login };
}

export async function portalSignOut() {
  const me = await getMember();
  await destroySession();
  redirect(me?.role === "agency" ? "/agency/login" : "/portal/login"); // each back to their own sign-in
}
