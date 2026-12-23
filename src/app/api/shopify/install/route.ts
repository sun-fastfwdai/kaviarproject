import { NextResponse, type NextRequest } from "next/server";
import { eq, and } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { canSee, getMember } from "@/lib/auth";
import { env } from "@/lib/env";
import { authorizeUrl, normalizeShop } from "@/lib/shopify/oauth";
import { scopesAllowed, shopifyAppFor, shopifyReadyFor, verifyShopifyQueryHmac } from "@/lib/shopify/apps";
import { resolveShopDomain } from "@/lib/shopify/resolve";
import { startOAuth } from "@/lib/oauth-state";
import { WRITE_SCOPE } from "@/lib/seo/apply";
import { STOCK_SCOPE } from "@/lib/store/stock";
import { REPORTS_SCOPE } from "@/lib/shopify/reports";

/**
 * Starts the Shopify install. Two entry points:
 *  - from Kaviar's Integrations page: ?brand=<slug>&shop=<domain>
 *  - from Shopify (app URL / install link): ?shop=&hmac=&timestamp= — we match the store to a brand on callback. Signed in or not.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const member = await getMember();
  // Started from the brand portal, or on Shopify by someone signed in as a brand: come back to the portal.
  const portal = q.get("portal") === "1" || q.get("portal") === "setup" || (q.has("hmac") && member?.role === "brand");
  const setup = q.get("portal") === "setup"; // …to the brand's setup steps
  if (!member) {
    // Shopify's own install request (the App Store, an install link): straight to Shopify's approval screen, as Shopify requires.
    // Nobody is signed in yet, so the store is held until they sign in or create an account (lib/shopify/held).
    const from = q.has("hmac") ? normalizeShop(q.get("shop")) : null;
    if (from && shopifyReadyFor({ shop: from }) && verifyShopifyQueryHmac(q, { shop: from })) {
      const app = shopifyAppFor({ shop: from });
      const state = await startOAuth("kv_shopify_oauth", { brandId: null, shop: from, memberId: null, portal: true, setup: false });
      return NextResponse.redirect(authorizeUrl(from, state, scopesAllowed(app, []), app));
    }
    return NextResponse.redirect(new URL(`${portal ? "/portal/login" : "/login"}?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`, req.url));
  }
  if (!env.shopifyConfigured()) return NextResponse.json({ error: "Shopify app keys are not configured" }, { status: 500 });

  const slug = q.get("brand");
  const back = (error: string) => NextResponse.redirect(new URL(slug ? (portal ? `/portal/${setup ? "setup/" : ""}${slug}?error=${error}` : `/brands/${slug}/integrations?error=${error}`) : `/brands?error=${error}`, req.url));
  // Shopify's own install requests always send x.myshopify.com; people may type the store's real domain.
  const shop = q.has("hmac") ? normalizeShop(q.get("shop")) : await resolveShopDomain(q.get("shop"));
  if (!shop) return back(q.get("shop")?.includes(".") && !q.get("shop")?.includes("myshopify") ? "shop_lookup" : "shop");
  if (!shopifyReadyFor({ shop, slug })) return NextResponse.json({ error: "Shopify app keys are not configured" }, { status: 500 });
  if (q.has("hmac") && !verifyShopifyQueryHmac(q, { shop, slug })) return back("hmac");

  let brandId: string | null = null;
  if (slug) {
    const [b] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1);
    if (!b || !canSee(member, b.id)) return back("shop");
    brandId = b.id;
  } else {
    const [c] = await db.select({ brandId: schema.connections.brandId }).from(schema.connections)
      .where(and(eq(schema.connections.provider, "shopify"), eq(schema.connections.externalId, shop))).limit(1);
    brandId = c?.brandId ?? null;
  }
  // Editing products is asked for only when the brand chooses "Let Kaviar fix the store", changing stock only when it chooses to
  // restock from Kaviar, and Shopify's reports only when it allows them for real profit and the page funnel — each is kept on later
  // reconnects once granted.
  const extra = new Set<string>([...(q.get("write") === "1" ? [WRITE_SCOPE] : []), ...(q.get("stock") === "1" ? [STOCK_SCOPE] : []), ...(q.get("reports") === "1" ? [REPORTS_SCOPE] : [])]);
  if (brandId) {
    const [had] = await db.select({ scopes: schema.connections.scopes }).from(schema.connections).where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "shopify"))).limit(1);
    for (const sc of [WRITE_SCOPE, STOCK_SCOPE, REPORTS_SCOPE]) if (had?.scopes.includes(sc)) extra.add(sc);
  }
  const app = shopifyAppFor({ shop, slug });
  const state = await startOAuth("kv_shopify_oauth", { brandId, shop, memberId: member.id, portal, setup });
  return NextResponse.redirect(authorizeUrl(shop, state, scopesAllowed(app, extra), app));
}
