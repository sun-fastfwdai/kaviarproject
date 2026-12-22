import "server-only";
import { asc, eq, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "../db";

/** Cold mail one address may send in a day, every brand counted together. Not editable. */
export const MAILBOX_DAILY_CAP = 50;

export const DAILY_MIN = 1;
export const DAILY_MAX = 1_000_000;
export const EVERY_MIN = 1;
export const EVERY_MAX = 60;
export const BURST_MIN = 1;
export const BURST_MAX = 50;

const B = schema.brands;
const C = schema.emailConnections;
const P = schema.brandOutreachMailboxes;

export type MailBrand = {
  id: string; slug: string; name: string; timezone: string;
  dailySendLimit: number; sendEveryMinutes: number; sendsPerBurst: number;
  connected: number;
};

export type PoolBox = {
  id: string; email: string; status: string; brands: { slug: string; name: string }[];
};

export function paceLabel(burst: number, minutes: number): string {
  return `${burst} every ${minutes} min`;
}

export function whole(n: unknown, min: number, max: number): number | null {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isInteger(v) || v < min || v > max) return null;
  return v;
}

export async function listMailBrands(): Promise<MailBrand[]> {
  const rows = await db.select({
    id: B.id, slug: B.slug, name: B.name, timezone: B.timezone,
    dailySendLimit: B.dailySendLimit, sendEveryMinutes: B.sendEveryMinutes, sendsPerBurst: B.sendsPerBurst,
    connected: sql<number>`(select count(*)::int from brand_outreach_mailboxes p join email_connections e on e.id = p.email_connection_id where p.brand_id = ${B.id} and e.status = 'connected')`,
  }).from(B).where(isNull(B.deletedAt)).orderBy(asc(B.name));
  return rows;
}

export async function getMailBrand(slug: string): Promise<(MailBrand & { assigned: PoolBox[]; available: PoolBox[] }) | null> {
  const [brand] = await listMailBrands().then((rows) => rows.filter((r) => r.slug === slug));
  if (!brand) return null;
  const pool = await listPool();
  const assignedIds = new Set(pool.filter((b) => b.brands.some((x) => x.slug === slug)).map((b) => b.id));
  return {
    ...brand,
    assigned: pool.filter((b) => assignedIds.has(b.id)),
    available: pool.filter((b) => b.status === "connected" && !assignedIds.has(b.id)),
  };
}

export async function listPool(): Promise<PoolBox[]> {
  const boxes = await db.select({ id: C.id, email: C.email, status: C.status }).from(C).where(ne(C.status, "revoked")).orderBy(asc(C.email));
  if (!boxes.length) return [];
  const pins = await db.select({ id: P.emailConnectionId, slug: B.slug, name: B.name }).from(P).innerJoin(B, eq(B.id, P.brandId)).where(isNull(B.deletedAt));
  return boxes.map((b) => ({ ...b, brands: pins.filter((p) => p.id === b.id).map((p) => ({ slug: p.slug, name: p.name })) }));
}
