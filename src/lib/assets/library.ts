import "server-only";
import { after } from "next/server";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getBrand } from "@/lib/queries/brands";
import { moveToStorage, storageOn } from "@/lib/assets/storage";
import { storeImages } from "@/lib/shopify/media";
import { read } from "@/lib/seo/run";
import { IG_KEY, readInstagram, type IgFeed } from "@/lib/meta/instagram";
import type { AssetRow, Insta } from "@/app/(brand)/brands/[slug]/assets/view";

/** The files, store pictures and Instagram posts shown on Brand Assets. */
export async function loadBrandAssets(slug: string): Promise<{ name: string; assets: AssetRow[]; moving: number; insta: Insta | null }> {
  const brand = await getBrand(slug);
  const A = schema.brandAssets;
  const rows = await db.select({ id: A.id, kind: A.kind, name: A.name, mime: A.mime, size: A.size, meta: A.meta, createdAt: A.createdAt, by: schema.members.name })
    .from(A).leftJoin(schema.members, eq(schema.members.id, A.createdBy))
    .where(and(eq(A.brandId, brand.id), ne(A.kind, "competitor"), sql`not jsonb_exists(${A.meta}, 'ugc')`)).orderBy(desc(A.createdAt)).limit(400);
  const pending = storageOn() ? (await db.select({ n: sql<number>`count(*)::int` }).from(A).where(and(eq(A.brandId, brand.id), sql`octet_length(${A.data}) > 0`)))[0].n : 0;
  if (pending) after(() => moveToStorage(brand.id, 240_000).catch((e) => console.error("move to storage", e)));
  const assets: AssetRow[] = rows.map((r) => ({
    id: r.id, kind: r.kind, name: r.name, mime: r.mime, size: r.size, at: r.createdAt.toISOString(), by: r.by ?? null,
    ai: Boolean(r.meta.ai), engine: r.meta.engine ?? null, prompt: r.meta.prompt ?? null, product: r.meta.product ?? null, seconds: r.meta.seconds ?? null,
    cost: r.meta.cost ?? null, edit: r.meta.edit ?? null, width: r.meta.width ?? null, height: r.meta.height ?? null, url: null,
  }));
  const fromStore: AssetRow[] = (await storeImages(brand.id).catch(() => [])).map((m) => ({
    id: `shopify:${m.id}`, kind: "shopify", name: m.alt?.trim() || m.product, mime: "image/jpeg", size: 0, at: m.at ?? "", by: null, ai: false, engine: "Shopify", prompt: null, product: m.product,
    seconds: null, cost: null, edit: null, width: m.width, height: m.height, url: m.url,
  }));
  assets.push(...fromStore);
  const saved = await read<IgFeed>(brand.id, IG_KEY);
  const ig = saved?.at ? saved : await readInstagram(brand.id).catch(() => null);
  if (saved?.at) after(() => readInstagram(brand.id).then(() => undefined).catch((e) => console.error("instagram", (e as Error).message)));
  const kept = new Map(rows.filter((r) => r.meta.ig?.id).map((r) => [r.meta.ig!.id, r.id]));
  assets.push(...(ig?.posts ?? []).filter((p) => p.thumb).map((p): AssetRow => ({
    id: `ig:${p.id}`, kind: "instagram", name: p.caption.split("\n")[0]?.trim().slice(0, 80) || `Instagram ${p.kind}`, mime: "image/jpeg", size: 0, at: p.at, by: null, ai: false,
    engine: "Instagram", prompt: p.caption || null, product: null, seconds: null, cost: null, edit: null, width: null, height: null, url: p.thumb, ig: { ...p, kept: kept.get(p.id) ?? null },
  })));
  return {
    name: brand.name, assets, moving: pending,
    insta: ig ? { username: ig.account?.username ?? null, followers: ig.account?.followers ?? null, picture: ig.account?.picture ?? null, problem: ig.problem ?? null, insights: ig.insights, audience: ig.audience, at: ig.at } : null,
  };
}
