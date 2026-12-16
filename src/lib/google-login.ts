import "server-only";
import { and, count, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { sha256 } from "./crypto";
import { createSession, homeOf, SCOPED } from "./auth";
import { teamDoor } from "./door";
import { env } from "./env";
import { startOAuth } from "./oauth-state";

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const SCOPES = "openid email profile";

export type GoogleLoginState = { from: "login" | "signup" | "portal" | "agency"; code?: string };

/** Where a failed Google sign-in returns to, with the reason. A team invite keeps its code: there is no sign-up without one. */
export function googleLoginBack(from: GoogleLoginState["from"], reason: string, code?: string) {
  const q = new URLSearchParams(from === "signup" && code ? { code, oauth_error: reason } : { oauth_error: reason });
  return `${googleLoginPage(from, code)}?${q}`;
}

function googleLoginPage(from: GoogleLoginState["from"], code?: string) {
  if (from === "signup" && code) return "/signup";
  if (from === "portal") return "/portal/login";
  if (from === "agency") return "/agency/login";
  return teamDoor();
}

/** Same path Gmail uses, so the existing Google client accepts it. The host is the one the person is on. */
export function googleLoginRedirect(origin: string) {
  return `${origin.replace(/\/$/, "")}/api/auth/oauth/google/callback`;
}

export async function beginGoogleLogin(origin: string, state: GoogleLoginState) {
  if (!env.googleConfigured()) throw new Error("Google sign-in is not configured");
  const nonce = await startOAuth("kv_google_login", state);
  const q = new URLSearchParams({
    client_id: env.google().clientId,
    redirect_uri: googleLoginRedirect(origin),
    response_type: "code",
    scope: SCOPES,
    prompt: "select_account",
    state: nonce,
  });
  return `${AUTH}?${q}`;
}

type Identity = { sub: string; email: string; name: string; emailVerified: boolean };

export async function exchangeGoogleLogin(code: string, origin: string): Promise<Identity> {
  const { clientId, clientSecret } = env.google();
  const res = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: googleLoginRedirect(origin),
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });
  const body = (await res.json()) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.id_token) throw new Error(body.error_description || body.error || "Google didn’t return an account");
  const payload = JSON.parse(Buffer.from(body.id_token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
    sub?: string; email?: string; name?: string; email_verified?: boolean | string;
  };
  const email = payload.email?.trim().toLowerCase();
  if (!payload.sub || !email) throw new Error("Google didn’t share an email");
  return { sub: payload.sub, email, name: payload.name?.trim() || email.split("@")[0], emailVerified: payload.email_verified === true || payload.email_verified === "true" };
}

/** Sign in an existing teammate, or create one from an invite. The first account on an empty database becomes the owner. */
export async function acceptGoogleLogin(identity: Identity, state: GoogleLoginState) {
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
  if (!member) {
    const [{ n }] = await db.select({ n: count() }).from(schema.members);
    if (n === 0 && state.from === "login" && identity.emailVerified) {
      const [created] = await db.insert(schema.members).values({ email, name: identity.name, role: "owner", googleSub: identity.sub }).returning();
      member = created;
    }
  }
  if (!member) {
    if (!identity.emailVerified) throw new Error("Google hasn’t verified this email.");
    if (!state.code) throw new Error("There’s no Kaviar account for this Google email. Use an invite to create one.");
    const [invite] = await db
      .update(schema.invites)
      .set({ uses: sql`${schema.invites.uses} + 1` })
      .where(and(
        eq(schema.invites.codeHash, sha256(state.code)),
        isNull(schema.invites.revokedAt),
        gt(schema.invites.expiresAt, sql`now()`),
        lt(schema.invites.uses, schema.invites.maxUses),
        sql`${schema.invites.role} <> 'new-brand'`,
      ))
      .returning({ role: schema.invites.role, brandId: schema.invites.brandId });
    if (!invite || invite.brandId || invite.role === "brand") throw new Error("This invite isn’t valid for a team account.");
    const [created] = await db.insert(schema.members).values({
      email, name: identity.name, role: invite.role === "owner" ? "owner" : "operator", googleSub: identity.sub,
    }).returning();
    member = created;
  }
  if (state.from === "portal" && member.role !== "brand") throw new Error(member.role === "agency" ? "This is an agency account. Use the agency sign-in." : "This sign-in is for brands.");
  if (state.from === "agency" && member.role !== "agency") throw new Error(member.role === "brand" ? "This is a brand account. Use the brand sign-in." : "This sign-in is for agencies.");
  // The team's page says nothing about anyone else's account.
  if ((state.from === "login" || state.from === "signup") && SCOPED.includes(member.role)) throw new Error("There’s no Kaviar account for this Google email.");
  await createSession(member.id);
  return homeOf(member);
}
