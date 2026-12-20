import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { finishOAuth } from "@/lib/oauth-state";
import { amazonAdsProfiles, exchangeAmazonAdsCode } from "@/lib/amazon/ads";

/** Ads API return URL. Login with Amazon sends a normal code, and the connection is the advertising profile. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const st = await finishOAuth<{ brandId: string; slug: string; memberId: string; admin?: boolean }>("kv_amazon_ads", q.get("state"));
  const home = (query: string) => NextResponse.redirect(new URL(st ? `${st.admin ? `/brands/${st.slug}/campaigns` : `/portal/${st.slug}`}?${query}` : `/portal?${query}`, req.url));
  if (!st) return home("error=state");
  const code = q.get("code");
  if (q.get("error") || !code) return home("error=denied");
  try {
    const token = await exchangeAmazonAdsCode(code);
    const profiles = await amazonAdsProfiles(token.accessToken);
    const account = profiles[0];
    if (!account) return home("error=profiles");
    const values = {
      status: "connected" as const,
      externalId: account.profileId,
      displayName: profiles.length === 1 ? account.name : `${account.name} · ${profiles.length} accounts`,
      scopes: ["advertising::campaign_management"],
      accessToken: encrypt(token.accessToken),
      refreshToken: encrypt(token.refreshToken),
      accessExpiresAt: token.expiresAt,
      refreshExpiresAt: null,
      details: { profiles },
      lastError: null,
      connectedBy: st.memberId,
      connectedAt: new Date(),
      updatedAt: new Date(),
    };
    await db.insert(schema.connections).values({ brandId: st.brandId, provider: "amazon_ads", ...values }).onConflictDoUpdate({
      target: [schema.connections.brandId, schema.connections.provider],
      set: values,
    });
  } catch (e) {
    console.error("amazon ads connect", e instanceof Error ? e.message : "failed");
    return home("error=token");
  }
  return home("connected=amazon-ads");
}
