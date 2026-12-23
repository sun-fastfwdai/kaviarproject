import "server-only";
import { cookies } from "next/headers";
import { and, eq, lt } from "drizzle-orm";
import { db, schema } from "../db";
import { decrypt, encrypt, randomToken, sign, unsign } from "../crypto";
import { env } from "../env";
import { canSee, type Member } from "../auth";
import type { TokenSet } from "./oauth";
import { shopifyAppFor } from "./apps";
import { brandForStore, brandWithStore, connectStore, type StoreInfo } from "./connect";

/**
 * A store approved on Shopify before anyone was signed in to Kaviar (an install from the Shopify App Store). Its tokens wait here,
 * sealed, for an hour; the browser that approved it holds the ticket. Signing in or creating an account in that browser attaches it.
 */
export const HELD_COOKIE = "kv_shopify_held";
const NAME = "kv_shopify_held";
const TTL_MS = 60 * 60_000;
type Ticket = { id: string; exp: number };
type Row = { shop: string; info: StoreInfo; scopes: string[]; access: string; refresh: string | null; accessExpiresAt: string | null; refreshExpiresAt: string | null };
export type HeldStore = { shop: string; info: StoreInfo; tokens: TokenSet };

export async function holdStore(v: HeldStore): Promise<void> {
  const id = randomToken(18), exp = Date.now() + TTL_MS;
  const row: Row = {
    shop: v.shop, info: v.info, scopes: v.tokens.scopes,
    access: encrypt(v.tokens.accessToken), refresh: v.tokens.refreshToken ? encrypt(v.tokens.refreshToken) : null,
    accessExpiresAt: v.tokens.accessExpiresAt?.toISOString() ?? null, refreshExpiresAt: v.tokens.refreshExpiresAt?.toISOString() ?? null,
  };
  await db.delete(schema.oauthStates).where(lt(schema.oauthStates.expiresAt, new Date()));
  await db.insert(schema.oauthStates).values({ id, name: NAME, payload: row, expiresAt: new Date(exp) });
  (await cookies()).set(HELD_COOKIE, sign({ id, exp } satisfies Ticket, env.sessionSecret()), {
    httpOnly: true, secure: env.appUrl().startsWith("https://"), sameSite: "lax", path: "/", maxAge: TTL_MS / 1000,
  });
}

async function ticket(): Promise<Ticket | null> {
  const t = unsign<Ticket>((await cookies()).get(HELD_COOKIE)?.value, env.sessionSecret());
  return t?.id && t.exp >= Date.now() ? t : null;
}

/** Whether this browser is holding a store. Safe to ask from a page. */
export const hasHeldStore = async (): Promise<boolean> => Boolean(await ticket());

/** Takes the held store, once. Only where cookies may be changed: a route or an action. */
export async function takeHeldStore(): Promise<HeldStore | null> {
  const t = await ticket();
  (await cookies()).delete(HELD_COOKIE);
  if (!t) return null;
  const [hit] = await db.delete(schema.oauthStates).where(and(eq(schema.oauthStates.id, t.id), eq(schema.oauthStates.name, NAME))).returning();
  if (!hit || hit.expiresAt.getTime() < Date.now()) return null;
  const r = hit.payload as unknown as Row;
  return {
    shop: r.shop, info: r.info,
    tokens: {
      accessToken: decrypt(r.access), refreshToken: r.refresh ? decrypt(r.refresh) : null, scopes: r.scopes,
      accessExpiresAt: r.accessExpiresAt ? new Date(r.accessExpiresAt) : null, refreshExpiresAt: r.refreshExpiresAt ? new Date(r.refreshExpiresAt) : null,
    },
  };
}

/**
 * Attaches the held store for the person now signed in (or just signed up). A store already on a brand they cannot open is left
 * alone. Returns what was connected, for the caller to start the webhooks and the first sync.
 */
export async function attachHeldStore(member: Member): Promise<{ brandId: string; connectionId: string } | null> {
  const held = await takeHeldStore();
  if (!held) return null;
  const existing = await brandWithStore(held.shop);
  if (existing && !canSee(member, existing)) return null;
  const brandId = existing ?? (await brandForStore(member, held.info, held.shop));
  return connectStore({ brandId, member, memberId: member.id, shop: held.shop, tokens: held.tokens, info: held.info, app: shopifyAppFor({ shop: held.shop }) });
}
