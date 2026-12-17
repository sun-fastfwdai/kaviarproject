import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "./db";
import type { Identity } from "./google-member";

const C = schema.creators;

/** The creator a Google identity signs in as. Join creates one. Sign-in only opens an account that already exists. */
export async function resolveGoogleCreator(identity: Identity, from: "creator" | "creator-join") {
  if (!identity.emailVerified) throw new Error("Google hasn’t verified this email.");
  const email = identity.email;
  const [bySub] = await db.select().from(C).where(eq(C.googleSub, identity.sub)).limit(1);
  if (bySub?.isSample) throw new Error("That account can’t sign in.");
  if (bySub) {
    await db.update(C).set({ seenAt: new Date(), name: bySub.name || identity.name }).where(eq(C.id, bySub.id));
    return bySub;
  }
  const [byEmail] = await db.select().from(C).where(sql`lower(${C.email}) = ${email}`).limit(1);
  if (byEmail?.isSample) throw new Error("That account can’t sign in.");
  if (byEmail) {
    const [linked] = await db.update(C).set({ googleSub: identity.sub, seenAt: new Date(), name: byEmail.name || identity.name }).where(eq(C.id, byEmail.id)).returning();
    return linked;
  }
  if (from !== "creator-join") throw new Error("There’s no account for this Google email yet. Create one first.");
  const now = new Date();
  const [created] = await db.insert(C).values({ email, name: identity.name, googleSub: identity.sub, appliedAt: now, seenAt: now }).returning();
  return created;
}
