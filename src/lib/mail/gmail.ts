import "server-only";
import { env } from "../env";

/** Send mail, read the inbox the reply comes back to, and read the address that signed in. */
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_SCOPE = `${GMAIL_SEND_SCOPE} ${GMAIL_READ_SCOPE} https://www.googleapis.com/auth/userinfo.email`;

/** True when this mailbox's stored grant can read INBOX. Send-only tokens cannot. */
export function gmailCanRead(scope: string | null | undefined): boolean {
  if (!scope) return false;
  return scope.includes("gmail.readonly") || scope.includes("gmail.modify") || scope.includes("https://mail.google.com/");
}
/** The redirect registered on the local Google client (the same one Kay uses). */
export const gmailRedirectUri = () => `${env.appUrl()}/api/auth/oauth/google/callback`;
const redirectUri = gmailRedirectUri;

export function gmailAuthorizeUrl(state: string): string {
  const q = new URLSearchParams({
    client_id: env.google().clientId,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

type Token = { access_token: string; expires_in?: number; refresh_token?: string; scope?: string };

export async function gmailExchangeCode(code: string, redirect = redirectUri()): Promise<Token> {
  const { clientId, clientSecret } = env.google();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code", code, redirect_uri: redirect }),
    cache: "no-store",
  });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(`Gmail sign-in failed: ${body.error_description ?? body.error ?? res.status}`);
  return body as Token;
}

/** The mailbox address Google just authorized. */
export async function gmailAddress(accessToken: string): Promise<string | null> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
  if (!res.ok) return null;
  const body = (await res.json()) as { email?: string };
  const email = body.email?.trim().toLowerCase();
  return email && email.includes("@") ? email : null;
}
