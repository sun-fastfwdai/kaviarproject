import { after, NextResponse, type NextRequest } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { slugify } from "@/lib/format";
import { exchangeCode, missingScopes, normalizeShop } from "@/lib/shopify/oauth";
import { shopifyAppFor, verifyShopifyQueryHmac } from "@/lib/shopify/apps";
import { SHOP_INFO } from "@/lib/shopify/queries";
import { registerWebhooks } from "@/lib/shopify/webhooks";
import { runBrandSync } from "@/lib/sync/run";
import { finishOAuth } from "@/lib/oauth-state";
import { getMember } from "@/lib/auth";
import { brandOfStore } from "@/lib/shopify/store-brand";

type ShopInfo = { shop: { name: string; myshopifyDomain: string; currencyCode: string; ianaTimezone: string; primaryDomain: { host: string } } };

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const st = await finishOAuth<{ brandId: string | null; shop: string; memberId: string; portal?: boolean; setup?: boolean }>("kv_shopify_oauth", q.get("state"));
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
    if (st?.portal && st.brandId) return NextResponse.redirect(new URL(`${await portalPath(st.brandId)}?error=${error}`, req.url));
    const path = await brandPath(st?.brandId ?? null);
    if (st?.brandId) {
      const [d] = await db.select({ step: schema.brands.onboardingStep }).from(schema.brands).where(eq(schema.brands.id, st.brandId));
      if (d?.step != null) return NextResponse.redirect(new URL(`/brands/new/${st.brandId}/source?pick=shopify&error=${error}`, req.url));
    }
    return NextResponse.redirect(new URL(path === "/brands" ? `/brands?error=${error}` : `${path}/integrations?error=${error}`, req.url));
  };

  const shop = normalizeShop(q.get("shop"));
  if (!st) return fail("state");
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

  let brandId = st.brandId;
  if (!brandId) {
    // The install began on Shopify's side, so it named no brand: the store joins the brand that already has its website.
    const me = await getMember();
    brandId = await brandOfStore(me?.id === st.memberId ? me : null, info.primaryDomain.host, shop);
  }
  if (!brandId) {
    let slug = slugify(info.name) || shop.split(".")[0];
    const [taken] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug));
    if (taken) slug = `${slug}-${shop.split(".")[0]}`.slice(0, 60);
    const [b] = await db.insert(schema.brands).values({ slug, name: info.name, currency: info.currencyCode, timezone: info.ianaTimezone, createdBy: st.memberId }).returning();
    brandId = b.id;
  } else {
    // A draft named "New brand" takes the store's own name.
    await db.update(schema.brands).set({ currency: info.currencyCode, timezone: info.ianaTimezone, name: sql`case when ${schema.brands.name} = 'New brand' then ${info.name} else ${schema.brands.name} end` }).where(eq(schema.brands.id, brandId));
  }

  const values = {
    status: "connected" as const,
    externalId: shop,
    displayName: info.name,
    scopes: tokens.scopes,
    accessToken: encrypt(tokens.accessToken),
    refreshToken: tokens.refreshToken ? encrypt(tokens.refreshToken) : null,
    accessExpiresAt: tokens.accessExpiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt,
    details: { primaryHost: info.primaryDomain.host, currency: info.currencyCode, timezone: info.ianaTimezone, apiVersion: app.apiVersion, shopifyApp: app.id, apiKey: app.apiKey },
    lastError: null,
    connectedBy: st.memberId,
    connectedAt: new Date(),
    updatedAt: new Date(),
  };
  const [conn] = await db
    .insert(schema.connections)
    .values({ brandId, provider: "shopify", ...values })
    .onConflictDoUpdate({ target: [schema.connections.brandId, schema.connections.provider], set: values })
    .returning({ id: schema.connections.id });

  const id = brandId;
  after(async () => {
    const hooks = await registerWebhooks(conn.id);
    if (hooks.errors.length) console.warn("webhook registration", hooks.errors);
    await runBrandSync(id, "connect", ["shopify"]);
  });
  if (st.portal) return NextResponse.redirect(new URL(`${await portalPath(brandId)}?connected=shopify`, req.url));
  // A brand still in onboarding goes back to its Source step, now showing the connected store.
  const [draft] = await db.select({ step: schema.brands.onboardingStep }).from(schema.brands).where(eq(schema.brands.id, brandId));
  if (draft?.step != null) return NextResponse.redirect(new URL(`/brands/new/${brandId}/source?connected=shopify`, req.url));
  return NextResponse.redirect(new URL(`${await brandPath(brandId)}/sync?connected=shopify`, req.url));
}
