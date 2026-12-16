"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { hashPassword, sha256, verifyPassword } from "@/lib/crypto";
import { createSession, destroySession, getMember } from "@/lib/auth";
import { slugify } from "@/lib/format";
import { toUrl } from "@/lib/ai/site";
import { freshScan, runScan } from "@/lib/portal/scan";
import type { BrandPortal } from "@/lib/db/schema";

export type PortalState = { error?: string; email?: string; name?: string; brand?: string; website?: string; other?: "agency"; at?: number } | undefined;

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

/** The brand portal's own sign-in: brand accounts only. */
export async function portalLogin(_: PortalState, form: FormData): Promise<PortalState> {
  const p = Login.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your email and password.", email: String(form.get("email") ?? "") };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.email, p.data.email)).limit(1);
  if (!m || !m.passwordHash || !(await verifyPassword(p.data.password, m.passwordHash))) return { at: Date.now(), error: m && !m.passwordHash ? "This account signs in with Google." : "That email and password don’t match.", email: p.data.email };
  if (m.role === "agency") return { at: Date.now(), error: "This is an agency account.", email: p.data.email, other: "agency" };
  if (m.role !== "brand") return { at: Date.now(), error: "That email and password don’t match.", email: p.data.email };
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

async function freeSlug(name: string) {
  const base0 = slugify(name).slice(0, 40) || "brand";
  // Words the portal uses as pages can't be a brand's address.
  const base = ["login", "join", "setup", "start", "api"].includes(base0) ? `${base0}-brand` : base0;
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [hit] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
    if (!hit) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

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

  const [m] = await db.insert(schema.members).values({ name: p.data.name, email: p.data.email, role: "brand", passwordHash: await hashPassword(p.data.password) }).returning({ id: schema.members.id });
  if (!brandId) {
    const portal: BrandPortal = { signup: { at: new Date().toISOString(), by: p.data.name, invited: Boolean(code) }, ...(site ? { scan: freshScan(site.origin) } : {}) };
    const [b] = await db.insert(schema.brands).values({ slug: await freeSlug(p.data.brand!), name: p.data.brand!, website: site?.origin ?? null, createdBy: m.id, portal }).returning({ id: schema.brands.id, slug: schema.brands.slug });
    brandId = b.id; setup = b.slug;
    // After the account is made, Cleo checks the website: what the brand is, its products (Shopify or not), photos, voice and socials.
    if (site) { const id = b.id, name = p.data.brand!, origin = site.origin; after(() => runScan(id, name, origin, { setCurrency: true }).catch((e) => console.error("scan", (e as Error).message))); }
  }
  await db.insert(schema.memberBrands).values({ memberId: m.id, brandId });
  await createSession(m.id);
  redirect(setup ? `/portal/setup/${setup}` : "/portal"); // a new brand starts on its setup steps
}

export async function portalSignOut() {
  const me = await getMember();
  await destroySession();
  redirect(me?.role === "agency" ? "/agency/login" : "/portal/login"); // each back to their own sign-in
}
