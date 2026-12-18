import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { finishOAuth } from "@/lib/oauth-state";
import { exchangeTikTokShopCode, tiktokAuthorizedShops } from "@/lib/tiktok/shop";

/** TikTok sends the seller back here with an auth code. The shop is stored on the brand. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const st = await finishOAuth<{ brandId: string; memberId: string; region: string; setup?: boolean; admin?: boolean; backTo?: "tiktok" }>("kv_tiktok_shop", q.get("state"));
  const home = async (q: string) => {
    if (!st) return NextResponse.redirect(new URL(`/portal?${q}`, req.url));
    const [b] = await db.select({ slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, st.brandId));
    const path = st.admin ? (b ? `/brands/${b.slug}${st.backTo === "tiktok" ? "/tiktok" : ""}` : "/brands") : b ? `/portal/${st.setup ? "setup/" : ""}${b.slug}` : "/portal";
    return NextResponse.redirect(new URL(`${path}?${q}`, req.url));
  };
  const back = (error: string) => home(`error=${error}`);
  if (!st) return back("state");
  const code = q.get("auth_code") || q.get("code");
  if (!code) return back("denied");
  try {
    const tokens = await exchangeTikTokShopCode(code);
    const shops = await tiktokAuthorizedShops(tokens.accessToken);
    const shop = shops[0];
    if (!shop) return back("no_shop");
    const values = {
      status: "connected" as const,
      externalId: shop.id,
      displayName: shop.name,
      scopes: tokens.scopes,
      accessToken: encrypt(tokens.accessToken),
      refreshToken: encrypt(tokens.refreshToken),
      accessExpiresAt: tokens.expiresAt,
      refreshExpiresAt: tokens.refreshExpiresAt,
      details: { region: shop.region || st.region, cipher: shop.cipher, sellerName: tokens.sellerName, shops: shops.map((s) => ({ id: s.id, name: s.name, region: s.region })) },
      lastError: null,
      connectedBy: st.memberId,
      connectedAt: new Date(),
      updatedAt: new Date(),
    };
    await db.insert(schema.connections).values({ brandId: st.brandId, provider: "tiktok", ...values }).onConflictDoUpdate({ target: [schema.connections.brandId, schema.connections.provider], set: values });
  } catch (e) {
    console.error("tiktok shop connect", e instanceof Error ? e.message : "failed");
    return back("token");
  }
  return home(st.setup ? "step=2&connected=tiktok" : "connected=tiktok");
}
