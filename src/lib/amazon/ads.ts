import "server-only";
import { env } from "@/lib/env";

const PROFILE_HOSTS = [
  "https://advertising-api.amazon.com",
  "https://advertising-api-eu.amazon.com",
  "https://advertising-api-fe.amazon.com",
] as const;

export type AdsProfile = { profileId: string; name: string; country: string | null; region: "na" | "eu" | "fe" };

/** Standard Login with Amazon consent. Amazon returns to the Ads callback with a normal code. */
export function amazonAdsConsentUrl(state: string): string {
  const app = env.amazonAds();
  const q = new URLSearchParams({
    client_id: app.clientId,
    scope: "advertising::campaign_management",
    response_type: "code",
    redirect_uri: app.redirectUri,
    state,
  });
  return `https://www.amazon.com/ap/oa?${q}`;
}

export type AdsToken = { accessToken: string; refreshToken: string; expiresAt: Date };

/** Exchange the Login with Amazon code. The redirect URI must match the Allowed Return URL. */
export async function exchangeAmazonAdsCode(code: string): Promise<AdsToken> {
  const app = env.amazonAds();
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
  if (!res.ok || !data.access_token || !data.refresh_token) throw new Error(`Amazon Ads token exchange failed (HTTP ${res.status})`);
  const seconds = data.expires_in && data.expires_in > 0 ? data.expires_in : 3600;
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: new Date(Date.now() + seconds * 1000) };
}

/** Advertising profiles for this login. Each profile is one ad account in one marketplace. */
export async function amazonAdsProfiles(accessToken: string): Promise<AdsProfile[]> {
  const clientId = env.amazonAds().clientId;
  const found: AdsProfile[] = [];
  for (const [i, host] of PROFILE_HOSTS.entries()) {
    const res = await fetch(`${host}/v2/profiles`, {
      headers: { authorization: `Bearer ${accessToken}`, "Amazon-Advertising-API-ClientId": clientId, accept: "application/json" },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (!res.ok) continue;
    const rows = (await res.json().catch(() => [])) as { profileId?: number | string; countryCode?: string; accountInfo?: { name?: string; id?: string } }[];
    if (!Array.isArray(rows)) continue;
    const region = (["na", "eu", "fe"] as const)[i];
    for (const row of rows) {
      if (row.profileId == null) continue;
      found.push({
        profileId: String(row.profileId),
        name: row.accountInfo?.name?.trim() || row.accountInfo?.id || String(row.profileId),
        country: row.countryCode ?? null,
        region,
      });
    }
  }
  return found;
}
