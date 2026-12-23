import "server-only";
import { env } from "../env";
import { hmacBase64, safeEqual } from "../crypto";
import { verifyQueryHmac } from "./oauth";

export type ShopifyAppId = "default" | "theraume";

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

function theraumeApp(): ShopifyAppCreds | null {
  const t = env.shopifyTheraume();
  return t ? { id: "theraume", ...t } : null;
}

export function shopifyApps(): ShopifyAppCreds[] {
  return [defaultApp(), theraumeApp()].filter((a): a is ShopifyAppCreds => Boolean(a));
}

function wantsTheraume(opts: { shop?: string | null; slug?: string | null; apiKey?: string | null; appId?: string | null }): boolean {
  if (opts.appId === "theraume") return true;
  if (opts.slug && THERAUME_SLUGS.has(opts.slug)) return true;
  if (opts.shop && THERAUME_SHOPS.has(opts.shop.toLowerCase())) return true;
  const theraume = theraumeApp();
  return Boolean(opts.apiKey && theraume && opts.apiKey === theraume.apiKey);
}

/** Pick the Shopify app for this brand or store. Raume uses Kaviar - Theraume when those keys are set. */
export function shopifyAppFor(opts: { shop?: string | null; slug?: string | null; apiKey?: string | null; appId?: string | null } = {}): ShopifyAppCreds {
  if (wantsTheraume(opts)) {
    const theraume = theraumeApp();
    if (!theraume) throw new Error("Missing environment variable SHOPIFY_THERAUME_API_KEY. See .env.example.");
    return theraume;
  }
  const fallback = defaultApp();
  if (fallback) return fallback;
  throw new Error("Missing environment variable SHOPIFY_API_KEY. See .env.example.");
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
