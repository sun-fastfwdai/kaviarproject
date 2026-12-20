import { NextResponse, type NextRequest } from "next/server";
import { db, schema } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { finishOAuth } from "@/lib/oauth-state";
import { exchangeAmazonCode } from "@/lib/amazon/oauth";

/** Allowed Return URL. Amazon sends the seller here with a one-time code after they approve the app. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const st = await finishOAuth<{ brandId: string; slug: string; memberId: string; admin?: boolean }>("kv_amazon", q.get("state"));
  const home = (query: string) => NextResponse.redirect(new URL(st ? `${st.admin ? `/brands/${st.slug}/amazon` : `/portal/${st.slug}`}?${query}` : `/portal?${query}`, req.url));
  if (!st) return home("error=state");
  const code = q.get("spapi_oauth_code");
  const seller = q.get("selling_partner_id");
  if (q.get("error") || !code || !seller) return home("error=denied");
  try {
    const token = await exchangeAmazonCode(code);
    const values = {
      status: "connected" as const,
      externalId: seller,
      displayName: seller,
      scopes: [] as string[],
      accessToken: encrypt(token.accessToken),
      refreshToken: encrypt(token.refreshToken),
      accessExpiresAt: token.expiresAt,
      refreshExpiresAt: null,
      details: { sellingPartnerId: seller },
      lastError: null,
      connectedBy: st.memberId,
      connectedAt: new Date(),
      updatedAt: new Date(),
    };
    await db.insert(schema.connections).values({ brandId: st.brandId, provider: "amazon", ...values }).onConflictDoUpdate({
      target: [schema.connections.brandId, schema.connections.provider],
      set: values,
    });
  } catch (e) {
    console.error("amazon connect", e instanceof Error ? e.message : "failed");
    return home("error=token");
  }
  return home("connected=amazon");
}
