import "server-only";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { sha256 } from "./crypto";
import { env } from "./env";
import { SCOPED } from "./roles";

export type GoogleLoginState = { from: "login" | "signup" | "portal" | "agency" | "creator" | "creator-join"; code?: string };
export type Identity = { sub: string; email: string; name: string; emailVerified: boolean };

/**
 * The account a Google identity signs in as: an existing one, a named owner (OWNER_EMAILS), or a new teammate from an invite link.
 * Nobody else gets an account: an empty database stays empty until a named owner signs in.
 */
export async function resolveGoogleMember(identity: Identity, state: GoogleLoginState) {
  const email = identity.email;
  const [bySub] = await db.select().from(schema.members).where(eq(schema.members.googleSub, identity.sub)).limit(1);
  let member = bySub;
  if (!member) {
    const [byEmail] = await db.select().from(schema.members).where(eq(schema.members.email, email)).limit(1);
    // An existing account is only joined to a Google identity whose email Google has verified: otherwise anyone could claim it.
    if (byEmail && !identity.emailVerified) throw new Error("Google hasn’t verified this email.");
    if (byEmail) {
      const [linked] = await db.update(schema.members).set({ googleSub: identity.sub, name: byEmail.name || identity.name }).where(eq(schema.members.id, byEmail.id)).returning();
      member = linked;
    }
  }
  // Named owners, on the team's own page only.
  const named = identity.emailVerified && (state.from === "login" || state.from === "signup") && env.ownerEmails().includes(email);
  if (named && !member) {
    const [created] = await db.insert(schema.members).values({ email, name: identity.name, role: "owner", googleSub: identity.sub, approvedAt: new Date() }).returning();
    member = created;
  } else if (named && member.role === "operator") {
    const [raised] = await db.update(schema.members).set({ role: "owner" }).where(eq(schema.members.id, member.id)).returning();
    member = raised;
  }
  if (!member) {
    if (!identity.emailVerified) throw new Error("Google hasn’t verified this email.");
    if (!state.code && (state.from === "portal" || state.from === "agency")) throw new Error("There’s no account for this Google email yet. Create one first.");
    if (!state.code) throw new Error("There’s no Kaviar account for this Google email. Use an invite to create one.");
    const [invite] = await db
      .update(schema.invites)
      .set({ uses: sql`${schema.invites.uses} + 1` })
      .where(and(
        eq(schema.invites.codeHash, sha256(state.code)),
        isNull(schema.invites.revokedAt),
        gt(schema.invites.expiresAt, sql`now()`),
        lt(schema.invites.uses, schema.invites.maxUses),
        isNull(schema.invites.brandId),
        sql`${schema.invites.role} in ('owner', 'operator')`, // a brand's or an agency's link is left unused for its own page
      ))
      .returning({ role: schema.invites.role, brandId: schema.invites.brandId });
    if (!invite || invite.brandId || invite.role === "brand") throw new Error("This invite isn’t valid anymore. Ask an owner for a new link.");
    const [created] = await db.insert(schema.members).values({
      email, name: identity.name, role: invite.role === "owner" ? "owner" : "operator", googleSub: identity.sub, approvedAt: new Date(),
    }).returning();
    member = created;
  }
  if (state.from === "portal" && member.role !== "brand") throw new Error(member.role === "agency" ? "This is an agency account. Use the agency sign-in." : "This sign-in is for brands.");
  if (state.from === "agency" && member.role !== "agency") throw new Error(member.role === "brand" ? "This is a brand account. Use the brand sign-in." : "This sign-in is for agencies.");
  // The team's page says nothing about anyone else's account.
  if ((state.from === "login" || state.from === "signup") && SCOPED.includes(member.role)) throw new Error("There’s no Kaviar account for this Google email.");
  if (!member.approvedAt) throw new Error("Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.");
  return member;
}
