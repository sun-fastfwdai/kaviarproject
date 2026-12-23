import "server-only";
import { env } from "../env";
import { hmacBase64, safeEqual } from "../crypto";
import { verifyQueryHmac } from "./oauth";

export type ShopifyAppId = "default" | "theraume" | "kaviar";

export type ShopifyAppCreds = {
  id: ShopifyAppId;
  apiKey: string;
  apiSecret: string;
  apiVersion: string;
  scopes: string[];
  backfillDays: number;
};

/** The Raume store. Admin handle is the-raume; the live myshopify domain is mq3fup-zp. */
const THERAUME_SHOPS = new Set(["mq3fup-zp.myshopify.com", "the-raume.myshopify.com"]);
const THERAUME_SLUGS = new Set(["raume"]);

function defaultApp(): ShopifyAppCreds | null {
  if (!process.env.SHOPIFY_API_KEY?.trim() || !process.env.SHOPIFY_API_SECRET?.trim()) return null;
  return { id: "default", ...env.shopify() };
}

/** Percent Science's store, connected through the first app (SHOPIFY_API_KEY). It stays on it. */
const FIRST_APP_SHOPS = new Set(["v1161i-gc.myshopify.com"]);
const FIRST_APP_SLUGS = new Set(["ps"]);

function kaviarApp(): ShopifyAppCreds | null {
  const k = env.shopifyKaviar();
  return k ? { id: "kaviar", ...k } : null;
}

function theraumeApp(): ShopifyAppCreds | null {
  const t = env.shopifyTheraume();
  return t ? { id: "theraume", ...t } : null;
}

export function shopifyApps(): ShopifyAppCreds[] {
  return [defaultApp(), theraumeApp(), kaviarApp()].filter((a): a is ShopifyAppCreds => Boolean(a));
}

function wantsTheraume(opts: { shop?: string | null; slug?: string | null; apiKey?: string | null; appId?: string | null }): boolean {
  if (opts.appId === "theraume") return true;
  if (opts.slug && THERAUME_SLUGS.has(opts.slug)) return true;
  if (opts.shop && THERAUME_SHOPS.has(opts.shop.toLowerCase())) return true;
  const theraume = theraumeApp();
  return Boolean(opts.apiKey && theraume && opts.apiKey === theraume.apiKey);
}

/** A store keeps the app it connected with. One with no record yet uses the public Kaviar app, except Percent Science's. */
function wantsKaviar(opts: { shop?: string | null; slug?: string | null; apiKey?: string | null; appId?: string | null }, kaviar: ShopifyAppCreds): boolean {
  if (opts.appId) return opts.appId === "kaviar";
  if (opts.apiKey) return opts.apiKey === kaviar.apiKey;
  if (opts.slug && FIRST_APP_SLUGS.has(opts.slug)) return false;
  if (opts.shop && FIRST_APP_SHOPS.has(opts.shop.toLowerCase())) return false;
  return true;
}

/**
 * Pick the Shopify app for this brand or store. Raume uses Kaviar - Theraume when those keys are set; Percent Science stays on the
 * first app; every other store uses the public Kaviar app once its keys are set, and the first app until then.
 */
export function shopifyAppFor(opts: { shop?: string | null; slug?: string | null; apiKey?: string | null; appId?: string | null } = {}): ShopifyAppCreds {
  if (wantsTheraume(opts)) {
    const theraume = theraumeApp();
    if (!theraume) throw new Error("Missing environment variable SHOPIFY_THERAUME_API_KEY. See .env.example.");
    return theraume;
  }
  const kaviar = kaviarApp(), fallback = defaultApp();
  if (kaviar && (wantsKaviar(opts, kaviar) || !fallback)) return kaviar;
  if (fallback) return fallback;
  throw new Error("Missing environment variable SHOPIFY_API_KEY. See .env.example.");
}

export type ShopifyStart = { typed: boolean; listing: string | null };

/**
 * How a brand starts connecting Shopify from its own portal. An App Store app must be installed from Shopify and may never ask for a
 * store's address (App Store requirement 2.3.1), so a brand on the public Kaviar app is sent to Kaviar's App Store page instead.
 * That page has no address until Shopify approves the app (SHOPIFY_KAVIAR_LISTING_URL); until then the portal says it is in review.
 * The stores on their own private apps still give their address, and so does the team's workspace.
 */
export function shopifyStartFor(slug: string): ShopifyStart {
  try {
    if (shopifyAppFor({ slug }).id !== "kaviar") return { typed: true, listing: null };
  } catch {
    return { typed: true, listing: null };
  }
  const url = process.env.SHOPIFY_KAVIAR_LISTING_URL?.trim() ?? "";
  return { typed: false, listing: /^https:\/\/apps\.shopify\.com\/[a-z0-9-]+/.test(url) ? url : null };
}

export function shopifyReadyFor(opts: { shop?: string | null; slug?: string | null } = {}): boolean {
  try {
    shopifyAppFor(opts);
    return true;
  } catch {
    return false;
  }
}

/** Keep extra reconnect scopes only when this app actually has them. */
export function scopesAllowed(app: ShopifyAppCreds, extra: Iterable<string>): string[] {
  const have = new Set(app.scopes);
  return [...extra].filter((s) => have.has(s) || (s.startsWith("read_") && have.has(`write_${s.slice(5)}`)));
}

export function verifyShopifyQueryHmac(params: URLSearchParams, opts: { shop?: string | null; slug?: string | null } = {}): boolean {
  try {
    return verifyQueryHmac(params, shopifyAppFor(opts).apiSecret);
  } catch {
    return false;
  }
}

export function verifyShopifyWebhook(rawBody: string, hmacHeader: string | null, shop?: string | null): boolean {
  if (!hmacHeader) return false;
  try {
    return safeEqual(hmacBase64(shopifyAppFor({ shop }).apiSecret, rawBody), hmacHeader);
  } catch {
    return false;
  }
}
