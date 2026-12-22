import { NextResponse, type NextRequest } from "next/server";
import { getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { gmailAuthorizeUrl } from "@/lib/mail/gmail";
import { startOAuth } from "@/lib/oauth-state";

/** Start Gmail sign-in for a pool mailbox. Team only. */
export async function GET(req: NextRequest) {
  const member = await getMember();
  if (!member) return NextResponse.redirect(new URL("/login?next=/mail", req.url));
  if (member.brands) return NextResponse.redirect(new URL("/portal", req.url));
  if (!env.googleConfigured()) return NextResponse.redirect(new URL("/mail?gmail=unconfigured", req.url));
  const state = await startOAuth("kv_gmail_oauth", { memberId: member.id });
  return NextResponse.redirect(gmailAuthorizeUrl(state, req.nextUrl.origin));
}
