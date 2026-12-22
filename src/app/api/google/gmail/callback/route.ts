import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";
import { GMAIL_SCOPE, GMAIL_SEND_SCOPE, gmailAddress, gmailExchangeCode } from "@/lib/mail/gmail";
import { finishOAuth } from "@/lib/oauth-state";

const back = (req: NextRequest, qs: string) => NextResponse.redirect(new URL(`/mail${qs}`, req.url));

/** Back from Google: store the mailbox in the shared pool. Tokens stay encrypted. `redirectUri` must be the one the code was issued for. */
export async function finishGmailCallback(req: NextRequest, redirectUri: string) {
  const q = req.nextUrl.searchParams;
  const st = await finishOAuth<{ memberId: string }>("kv_gmail_oauth", q.get("state"));
  if (!st) return back(req, "");
  if (q.get("error") || !q.get("code")) return back(req, "?gmail=denied");

  let token, email: string | null;
  try {
    token = await gmailExchangeCode(q.get("code")!, redirectUri);
    email = await gmailAddress(token.access_token);
  } catch (e) {
    console.error("gmail oauth", e);
    return back(req, "?gmail=error");
  }
  if (!email) return back(req, "?gmail=error");
  const granted = new Set((token.scope ?? "").split(" ").filter(Boolean));
  if (!granted.has(GMAIL_SEND_SCOPE)) return back(req, "?gmail=denied");

  const [was] = await db.select({ refresh: schema.emailConnections.refreshToken }).from(schema.emailConnections).where(eq(schema.emailConnections.email, email)).limit(1);
  const values = {
    provider: "google" as const,
    status: "connected",
    accessToken: encrypt(token.access_token),
    refreshToken: token.refresh_token ? encrypt(token.refresh_token) : was?.refresh ?? null,
    expiresAt: new Date(Date.now() + (token.expires_in ?? 3600) * 1000),
    scope: token.scope ?? GMAIL_SCOPE,
    oauthClientId: env.google().clientId,
    connectedBy: st.memberId,
    updatedAt: new Date(),
  };
  await db.insert(schema.emailConnections).values({ email, ...values }).onConflictDoUpdate({ target: schema.emailConnections.email, set: values });
  return back(req, "?gmail=connected");
}

export async function GET(req: NextRequest) {
  return finishGmailCallback(req, `${req.nextUrl.origin}/api/google/gmail/callback`);
}
