import "server-only";
import { env } from "@/lib/env";

/** Seller Central hosts Amazon may send a seller back through. Anything else is refused, so the login step cannot be pointed off Amazon. */
export function amazonCallbackUri(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (!/^sellercentral(-europe)?\.amazon\.[a-z.]+$/.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Where a draft or sandbox app sends the seller. A published app drops version=beta. */
export function amazonConsentUrl(state: string): string {
  const app = env.amazon();
  const q = new URLSearchParams({ application_id: app.appId, state });
  if (app.draft) q.set("version", "beta");
  return `https://sellercentral.amazon.com/apps/authorize/consent?${q}`;
}

export type AmazonToken = { accessToken: string; refreshToken: string; expiresAt: Date };

/** Exchange the one-time code Amazon put on the callback. The redirect URI must be the one registered as the Allowed Return URL. */
export async function exchangeAmazonCode(code: string): Promise<AmazonToken> {
  const app = env.amazon();
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: app.redirectUri,
    client_id: app.clientId,
    client_secret: app.clientSecret,
  });
  const res = await fetch("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!res.ok || !data.access_token || !data.refresh_token) throw new Error(`Amazon token exchange failed (HTTP ${res.status})`);
  const seconds = data.expires_in && data.expires_in > 0 ? data.expires_in : 3600;
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: new Date(Date.now() + seconds * 1000) };
}
