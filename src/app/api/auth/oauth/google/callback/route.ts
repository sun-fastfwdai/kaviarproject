import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { unsign } from "@/lib/crypto";
import { env } from "@/lib/env";
import { acceptGoogleLogin, exchangeGoogleLogin, type GoogleLoginState } from "@/lib/google-login";
import { gmailRedirectUri } from "@/lib/mail/gmail";
import { finishGmailCallback } from "../../../../google/gmail/callback/route";

/** Google returns here for both team sign-in and Gmail connect. The state cookie says which. */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const login = unsign<GoogleLoginState & { state: string; exp: number }>(jar.get("kv_google_login")?.value, env.sessionSecret());
  if (login && state && login.state === state && login.exp >= Date.now()) {
    jar.delete({ name: "kv_google_login", path: "/api" });
    const back = login.from === "signup" ? "/signup" : "/login";
    const fail = (reason: string) => NextResponse.redirect(new URL(`${back}?oauth_error=${encodeURIComponent(reason)}`, url.origin));
    const error = url.searchParams.get("error");
    if (error) return fail(error === "access_denied" ? "Google sign-in was cancelled" : error);
    const code = url.searchParams.get("code");
    if (!code) return fail("Google didn’t return a sign-in code");
    try {
      const identity = await exchangeGoogleLogin(code, url.origin);
      const next = await acceptGoogleLogin(identity, { from: login.from, code: login.code });
      return NextResponse.redirect(new URL(next, url.origin));
    } catch (e) {
      return fail(e instanceof Error ? e.message : "Google sign-in failed");
    }
  }
  return finishGmailCallback(req, gmailRedirectUri());
}
