import { after } from "next/server";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getBrand } from "@/lib/queries/brands";
import { Bar } from "@/components/shell/parts";
import { moveToStorage, storageOn } from "@/lib/assets/storage";
import { storeImages } from "@/lib/shopify/media";
import { AssetsView, type AssetRow } from "./view";
import { read } from "@/lib/seo/run";
import { IG_KEY, readInstagram, type IgFeed } from "@/lib/meta/instagram";

export const metadata = { title: "Brand Assets" };
export const maxDuration = 300;

/** Board 07a · every file the brand has: uploads, AI photos from Shoots, ad cards, store photos, clips and full ads. */
export default async function AssetsPage({ params, searchParams }: PageProps<"/brands/[slug]/assets">) {
  const { slug } = await params;
  const sp = await searchParams;
  const brand = await getBrand(slug);
  const A = schema.brandAssets;
  const rows = await db.select({ id: A.id, kind: A.kind, name: A.name, mime: A.mime, size: A.size, meta: A.meta, createdAt: A.createdAt, by: schema.members.name })
    .from(A).leftJoin(schema.members, eq(schema.members.id, A.createdBy))
    .where(and(eq(A.brandId, brand.id), ne(A.kind, "competitor"), sql`not jsonb_exists(${A.meta}, 'ugc')`)).orderBy(desc(A.createdAt)).limit(400);
  // Files saved before storage was switched on are moved over in the background, one at a time.
  const pending = storageOn() ? (await db.select({ n: sql<number>`count(*)::int` }).from(A).where(and(eq(A.brandId, brand.id), sql`octet_length(${A.data}) > 0`)))[0].n : 0;
  if (pending) after(() => moveToStorage(brand.id, 240_000).catch((e) => console.error("move to storage", e)));
  const assets: AssetRow[] = rows.map((r) => ({
    id: r.id, kind: r.kind, name: r.name, mime: r.mime, size: r.size, at: r.createdAt.toISOString(), by: r.by ?? null,
    ai: Boolean(r.meta.ai), engine: r.meta.engine ?? null, prompt: r.meta.prompt ?? null, product: r.meta.product ?? null, seconds: r.meta.seconds ?? null,
    cost: r.meta.cost ?? null, edit: r.meta.edit ?? null, width: r.meta.width ?? null, height: r.meta.height ?? null, url: null,
  }));
  // The store's own product pictures, straight from Shopify — shown beside Kaviar's files, not copied.
  const fromStore: AssetRow[] = (await storeImages(brand.id).catch(() => [])).map((m) => ({
    id: `shopify:${m.id}`, kind: "shopify", name: m.alt?.trim() || m.product, mime: "image/jpeg", size: 0, at: m.at ?? "", by: null, ai: false, engine: "Shopify", prompt: null, product: m.product,
    seconds: null, cost: null, edit: null, width: m.width, height: m.height, url: m.url,
  }));
  assets.push(...fromStore);
  // The brand's own Instagram, shown from Instagram (read at most every 6 hours; the first visit reads it now).
  const saved = await read<IgFeed>(brand.id, IG_KEY);
  const ig = saved?.at ? saved : await readInstagram(brand.id).catch(() => null);
  // A saved read older than 6 hours is refreshed after the page is sent (readInstagram skips a fresh one).
  if (saved?.at) after(() => readInstagram(brand.id).then(() => undefined).catch((e) => console.error("instagram", (e as Error).message)));
  const kept = new Map(rows.filter((r) => r.meta.ig?.id).map((r) => [r.meta.ig!.id, r.id]));
  assets.push(...(ig?.posts ?? []).filter((p) => p.thumb).map((p): AssetRow => ({
    id: `ig:${p.id}`, kind: "instagram", name: p.caption.split("\n")[0]?.trim().slice(0, 80) || `Instagram ${p.kind}`, mime: "image/jpeg", size: 0, at: p.at, by: null, ai: false,
    engine: "Instagram", prompt: p.caption || null, product: null, seconds: null, cost: null, edit: null, width: null, height: null, url: p.thumb, ig: { ...p, kept: kept.get(p.id) ?? null },
  })));
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Shopify", href: `/brands/${slug}/brand` }, { label: "Brand Assets" }]} />
      <AssetsView slug={slug} brand={brand.name} assets={assets} moving={pending} initial={typeof sp.open === "string" ? sp.open : null}
        insta={ig ? { username: ig.account?.username ?? null, followers: ig.account?.followers ?? null, picture: ig.account?.picture ?? null, problem: ig.problem ?? null, insights: ig.insights, audience: ig.audience, at: ig.at } : null} />
    </>
  );
}
