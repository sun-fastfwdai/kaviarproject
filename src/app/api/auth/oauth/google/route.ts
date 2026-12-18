import { NextResponse, type NextRequest } from "next/server";
import { beginGoogleLogin, googleLoginBack, type GoogleLoginState } from "@/lib/google-login";
import { env } from "@/lib/env";

/** Start Sign in with Google. `from=signup` carries the invite code for a new account. */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const asked = url.searchParams.get("from");
  const from = asked === "signup" || asked === "portal" || asked === "agency" || asked === "creator" || asked === "creator-join" ? asked : "login";
  const code = url.searchParams.get("code")?.trim() || undefined;
  // The team has no sign-up: a new account starts from an invite link, or not at all.
  if (from === "signup" && !code) return NextResponse.redirect(new URL("/login", url.origin));
  if (!env.googleConfigured()) {
    return NextResponse.redirect(new URL(googleLoginBack(from, "Google sign-in is not configured", code), url.origin));
  }
  const state: GoogleLoginState = { from, code };
  try {
    return NextResponse.redirect(await beginGoogleLogin(url.origin, state));
  } catch (e) {
    const message = e instanceof Error ? e.message : "Google sign-in didn’t start";
    return NextResponse.redirect(new URL(googleLoginBack(from, message, code), url.origin));
  }
}
