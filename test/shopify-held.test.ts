/**
 * A store approved on Shopify before anyone was signed in (an App Store install): held for the browser that approved it, then
 * attached to the brand of whoever signs in there. Real Postgres (DATABASE_URL_TEST); cookies are a jar.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";

const DB = process.env.DATABASE_URL_TEST ?? "postgres://localhost:5432/kaviar_test";
process.env.DATABASE_URL = DB;
process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
Object.assign(process.env, { SESSION_SECRET: randomBytes(32).toString("hex"), SHOPIFY_API_KEY: "key", SHOPIFY_API_SECRET: "secret", SHOPIFY_API_VERSION: "2026-10" });

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) }) }));

type Mods = { db: typeof import("@/lib/db"); crypto: typeof import("@/lib/crypto"); held: typeof import("@/lib/shopify/held") };
let m: Mods;
const tag = randomBytes(4).toString("hex");
let n = 0;

beforeAll(async () => {
  m = { db: await import("@/lib/db"), crypto: await import("@/lib/crypto"), held: await import("@/lib/shopify/held") };
});
beforeEach(() => jar.clear());

async function brandLogin(website: string | null = null) {
  const { db, schema } = m.db, i = ++n;
  const [b] = await db.insert(schema.brands).values({ slug: `held-${tag}-${i}`, name: `Held ${i}`, website }).returning();
  const [who] = await db.insert(schema.members).values({ name: "Owner", email: `held-${tag}-${i}@example.test`, role: "brand" }).returning();
  await db.insert(schema.memberBrands).values({ memberId: who.id, brandId: b.id });
  return { brand: b, member: { id: who.id, name: who.name, email: who.email, role: "brand", brands: [b.id] } };
}
const store = (shop: string, host = `${shop.split(".")[0]}.example`) => ({
  shop, info: { name: "Held Store", host, currency: "USD", timezone: "America/New_York" },
  tokens: { accessToken: `shpat_${shop}`, refreshToken: null, scopes: ["read_orders", "read_products"], accessExpiresAt: null, refreshExpiresAt: null },
});
const connection = async (brandId: string) => {
  const { db, schema } = m.db;
  const [c] = await db.select().from(schema.connections).where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "shopify")));
  return c;
};

describe("a store approved on Shopify before sign-in", () => {
  it("is held sealed, and joins the one brand of the person who signs in", async () => {
    const { brand, member } = await brandLogin();
    const shop = `held-a-${tag}.myshopify.com`;
    await m.held.holdStore(store(shop));
    expect(await m.held.hasHeldStore()).toBe(true);
    const [row] = await m.db.db.select().from(m.db.schema.oauthStates).where(eq(m.db.schema.oauthStates.name, "kv_shopify_held"));
    expect(JSON.stringify(row.payload)).not.toContain(`shpat_${shop}`); // the token is never stored in the clear

    const done = await m.held.attachHeldStore(member);
    expect(done?.brandId).toBe(brand.id);
    const c = await connection(brand.id);
    expect(c.externalId).toBe(shop);
    expect(c.status).toBe("connected");
    expect(m.crypto.decrypt(c.accessToken!)).toBe(`shpat_${shop}`);
    expect(c.connectedBy).toBe(member.id);

    // Once only: the ticket is gone.
    expect(await m.held.hasHeldStore()).toBe(false);
    expect(await m.held.attachHeldStore(member)).toBeNull();
  });

  it("makes a new brand, and puts the person on it, when their brand already has another store", async () => {
    const { brand, member } = await brandLogin();
    await m.held.holdStore(store(`held-b1-${tag}.myshopify.com`));
    await m.held.attachHeldStore(member);

    const second = `held-b2-${tag}.myshopify.com`;
    await m.held.holdStore(store(second));
    const done = await m.held.attachHeldStore(member);
    expect(done?.brandId).not.toBe(brand.id);
    expect((await connection(brand.id)).externalId).toBe(`held-b1-${tag}.myshopify.com`); // the first store is untouched
    const { db, schema } = m.db;
    const on = await db.select().from(schema.memberBrands).where(and(eq(schema.memberBrands.memberId, member.id), eq(schema.memberBrands.brandId, done!.brandId)));
    expect(on).toHaveLength(1);
  });

  it("leaves a store alone when it is on a brand this person cannot open", async () => {
    const owner = await brandLogin(), other = await brandLogin();
    const shop = `held-c-${tag}.myshopify.com`;
    await m.held.holdStore(store(shop));
    await m.held.attachHeldStore(owner.member);

    await m.held.holdStore({ ...store(shop), tokens: { ...store(shop).tokens, accessToken: "shpat_stolen" } });
    expect(await m.held.attachHeldStore(other.member)).toBeNull();
    expect(m.crypto.decrypt((await connection(owner.brand.id)).accessToken!)).toBe(`shpat_${shop}`);
    expect(await connection(other.brand.id)).toBeUndefined();
  });

  it("does nothing for a forged or missing ticket", async () => {
    const { member } = await brandLogin();
    expect(await m.held.attachHeldStore(member)).toBeNull();
    jar.set(m.held.HELD_COOKIE, "forged.value");
    expect(await m.held.hasHeldStore()).toBe(false);
    expect(await m.held.attachHeldStore(member)).toBeNull();
  });
});
