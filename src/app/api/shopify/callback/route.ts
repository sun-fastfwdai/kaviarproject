import { after, NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { unsign } from "@/lib/crypto";
import { env } from "@/lib/env";
import { exchangeCode, missingScopes, normalizeShop } from "@/lib/shopify/oauth";
import { shopifyAppFor, verifyShopifyQueryHmac } from "@/lib/shopify/apps";
import { SHOP_INFO } from "@/lib/shopify/queries";
import { registerWebhooks } from "@/lib/shopify/webhooks";
import { runBrandSync } from "@/lib/sync/run";
import { finishOAuth } from "@/lib/oauth-state";
import { getMember } from "@/lib/auth";
import { brandForStore, brandWithStore, connectStore, type StoreInfo } from "@/lib/shopify/connect";
import { holdStore } from "@/lib/shopify/held";

type ShopInfo = { shop: { name: string; myshopifyDomain: string; currencyCode: string; ianaTimezone: string; primaryDomain: { host: string } } };

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  // An install nobody was signed in for must come back to the browser that started it: its store is handed to whoever signs in here.
  const here = unsign<{ state?: string }>((await cookies()).get("kv_shopify_oauth")?.value, env.sessionSecret())?.state === q.get("state");
  const st = await finishOAuth<{ brandId: string | null; shop: string; memberId: string | null; portal?: boolean; setup?: boolean }>("kv_shopify_oauth", q.get("state"));
  const portalPath = async (id: string) => {
    const [b] = await db.select({ slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, id));
    return b ? `/portal/${st?.setup ? "setup/" : ""}${b.slug}` : "/portal";
  };
  const brandPath = async (id: string | null) => {
    if (!id) return "/brands";
    const [b] = await db.select({ slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, id));
    return b ? `/brands/${b.slug}` : "/brands";
  };
  const fail = async (error: string) => {
    if (st && !st.memberId) return NextResponse.redirect(new URL("/portal/login?store=failed", req.url));
    if (st?.portal && st.brandId) return NextResponse.redirect(new URL(`${await portalPath(st.brandId)}?error=${error}`, req.url));
    const path = await brandPath(st?.brandId ?? null);
    if (st?.brandId) {
      const [d] = await db.select({ step: schema.brands.onboardingStep }).from(schema.brands).where(eq(schema.brands.id, st.brandId));
      if (d?.step != null) return NextResponse.redirect(new URL(`/brands/new/${st.brandId}/source?pick=shopify&error=${error}`, req.url));
    }
    return NextResponse.redirect(new URL(path === "/brands" ? `/brands?error=${error}` : `${path}/integrations?error=${error}`, req.url));
  };

  const shop = normalizeShop(q.get("shop"));
  if (!st || (!st.memberId && !here)) return fail("state");
  if (!shop || shop !== st.shop) return fail("shop");
  const [brand] = st.brandId ? await db.select({ slug: schema.brands.slug }).from(schema.brands).where(eq(schema.brands.id, st.brandId)).limit(1) : [];
  if (!verifyShopifyQueryHmac(q, { shop, slug: brand?.slug })) return fail("hmac");
  const code = q.get("code");
  if (!code) return fail("denied");

  const app = shopifyAppFor({ shop, slug: brand?.slug });
  let tokens;
  try {
    tokens = await exchangeCode(shop, code, app);
  } catch (e) {
    console.error("shopify token exchange", e);
    return fail("token");
  }
  if (missingScopes(tokens.scopes, app.scopes).length) return fail("scopes");

  // Read the shop before saving, with the fresh token.
  const res = await fetch(`https://${shop}/admin/api/${app.apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": tokens.accessToken },
    body: JSON.stringify({ query: SHOP_INFO }),
    cache: "no-store",
  });
  const info = ((await res.json()) as { data?: ShopInfo }).data?.shop;
  if (!info) return fail("token");

  const store: StoreInfo = { name: info.name, host: info.primaryDomain.host, currency: info.currencyCode, timezone: info.ianaTimezone };
  const start = (brandId: string, connectionId: string) => after(async () => {
    const hooks = await registerWebhooks(connectionId);
    if (hooks.errors.length) console.warn("webhook registration", hooks.errors);
    await runBrandSync(brandId, "connect", ["shopify"]);
  });

  if (!st.memberId) {
    // Approved on Shopify with nobody signed in. A store Kaviar already has gets its new tokens; a new one waits for a sign-in.
    const known = await brandWithStore(shop);
    if (known) {
      const done = await connectStore({ brandId: known, member: null, memberId: null, shop, tokens, info: store, app });
      start(done.brandId, done.connectionId);
      return NextResponse.redirect(new URL("/portal/login", req.url));
    }
    await holdStore({ shop, info: store, tokens });
    return NextResponse.redirect(new URL("/portal/login?store=1", req.url));
  }

  let brandId = st.brandId;
  const me = brandId ? null : await getMember();
  const mine = me?.id === st.memberId ? me : null;
  // The install began on Shopify's side, so it named no brand: the store joins the brand it belongs to, or a new one.
  if (!brandId) brandId = await brandForStore(mine, store, shop);
  const done = await connectStore({ brandId, member: mine, memberId: st.memberId, shop, tokens, info: store, app });
  brandId = done.brandId;
  start(done.brandId, done.connectionId);
  if (st.portal) return NextResponse.redirect(new URL(`${await portalPath(brandId)}?connected=shopify`, req.url));
  // A brand still in onboarding goes back to its Source step, now showing the connected store.
  const [draft] = await db.select({ step: schema.brands.onboardingStep }).from(schema.brands).where(eq(schema.brands.id, brandId));
  if (draft?.step != null) return NextResponse.redirect(new URL(`/brands/new/${brandId}/source?connected=shopify`, req.url));
  return NextResponse.redirect(new URL(`${await brandPath(brandId)}/sync?connected=shopify`, req.url));
}
