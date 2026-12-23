import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { encrypt } from "../crypto";
import { slugify } from "../format";
import type { Member } from "../auth";
import type { TokenSet } from "./oauth";
import type { ShopifyAppCreds } from "./apps";
import { brandOfStore } from "./store-brand";

export type StoreInfo = { name: string; host: string; currency: string; timezone: string };

/** The brand that has this store connected already, if any. */
export async function brandWithStore(shop: string): Promise<string | null> {
  const C = schema.connections;
  const [c] = await db.select({ brandId: C.brandId }).from(C).where(and(eq(C.provider, "shopify"), eq(C.externalId, shop))).limit(1);
  return c?.brandId ?? null;
}

/**
 * The brand a store joins when the install named none: the brand that has its website, or, for a brand login with one brand and no
 * store on it yet, that brand. Null: make a new brand.
 */
export async function brandForStore(member: Member | null, info: StoreInfo, shop: string): Promise<string | null> {
  if (!member) return null;
  const byWebsite = await brandOfStore(member, info.host, shop);
  if (byWebsite || member.brands?.length !== 1) return byWebsite;
  const C = schema.connections, only = member.brands[0];
  const [has] = await db.select({ id: C.id }).from(C).where(and(eq(C.brandId, only), eq(C.provider, "shopify"), eq(C.status, "connected"))).limit(1);
  return has ? null : only;
}

/**
 * Saves a store's connection on a brand, making the brand when there is none. A brand login that makes a brand this way is put on
 * it, or it could not open it. The caller starts the webhooks and the first sync.
 */
export async function connectStore(v: { brandId: string | null; member: Member | null; memberId: string | null; shop: string; tokens: TokenSet; info: StoreInfo; app: ShopifyAppCreds }): Promise<{ brandId: string; connectionId: string }> {
  const { shop, tokens, info, app } = v;
  let brandId = v.brandId;
  if (!brandId) {
    let slug = slugify(info.name) || shop.split(".")[0];
    const [taken] = await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug));
    if (taken) slug = `${slug}-${shop.split(".")[0]}`.slice(0, 60);
    const [b] = await db.insert(schema.brands).values({ slug, name: info.name, currency: info.currency, timezone: info.timezone, createdBy: v.memberId }).returning();
    brandId = b.id;
    if (v.member?.brands) await db.insert(schema.memberBrands).values({ memberId: v.member.id, brandId }).onConflictDoNothing();
  } else {
    // A draft named "New brand" takes the store's own name.
    await db.update(schema.brands).set({ currency: info.currency, timezone: info.timezone, name: sql`case when ${schema.brands.name} = 'New brand' then ${info.name} else ${schema.brands.name} end` }).where(eq(schema.brands.id, brandId));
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
    details: { primaryHost: info.host, currency: info.currency, timezone: info.timezone, apiVersion: app.apiVersion, shopifyApp: app.id, apiKey: app.apiKey },
    lastError: null,
    connectedBy: v.memberId,
    connectedAt: new Date(),
    updatedAt: new Date(),
  };
  const [conn] = await db
    .insert(schema.connections)
    .values({ brandId, provider: "shopify", ...values })
    .onConflictDoUpdate({ target: [schema.connections.brandId, schema.connections.provider], set: values })
    .returning({ id: schema.connections.id });
  return { brandId, connectionId: conn.id };
}
