import "server-only";
import { createSession, homeOf } from "./auth";
import { createCreatorSession } from "./creators/auth";
import { resolveGoogleCreator } from "./google-creator";
import { resolveGoogleMember, type GoogleLoginState, type Identity } from "./google-member";
import { teamDoor } from "./door";
import { env } from "./env";
import { startOAuth } from "./oauth-state";
import { askApproval } from "./access/request";

const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const SCOPES = "openid email profile";

export type { GoogleLoginState };

/** Where a failed Google sign-in returns to, with the reason. A team invite keeps its code: there is no sign-up without one. */
export function googleLoginBack(from: GoogleLoginState["from"], reason: string, code?: string) {
  const q = new URLSearchParams(from === "signup" && code ? { code, oauth_error: reason } : { oauth_error: reason });
  return `${googleLoginPage(from, code)}?${q}`;
}

function googleLoginPage(from: GoogleLoginState["from"], code?: string) {
  if (from === "signup" && code) return "/signup";
  if (from === "portal") return "/portal/login";
  if (from === "agency") return "/agency/login";
  if (from === "creator") return "/creator/login";
  if (from === "creator-join") return "/creator/join";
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

export async function acceptGoogleLogin(identity: Identity, state: GoogleLoginState) {
  if (state.from === "creator" || state.from === "creator-join") {
    const creator = await resolveGoogleCreator(identity, state.from);
    if (!creator.approvedAt) {
      if (state.from === "creator-join") {
        await askApproval({ kind: "creator", id: creator.id, title: `Approve creator · ${identity.name}`, lines: [`${identity.name} (${identity.email}) asked to join as a creator with Google.`] });
        return "/creator/join?wait=1";
      }
      throw new Error("Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.");
    }
    await createCreatorSession(creator.id);
    return "/creator";
  }
  const member = await resolveGoogleMember(identity, state);
  await createSession(member.id);
  return homeOf(member);
}
