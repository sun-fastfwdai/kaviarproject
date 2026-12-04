import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { hfPresets, hfPrices, hfReady } from "./higgsfield";
import { totalOf } from "./rubric";

/** The static ad styles (Higgsfield's finished-ad presets), with how often this brand made each and Otto's best score for it. */
export async function adStylesFor(brandId: string): Promise<{ styles: { id: string; name: string; group: string; ratio: string | null; cover: string | null; made: number; best: number | null }[]; price: number | null }> {
  if (!hfReady()) return { styles: [], price: null };
  const A = schema.brandAssets;
  const [list, prices, rows] = await Promise.all([
    hfPresets().catch(() => []), hfPrices().catch(() => null),
    db.select({ meta: A.meta }).from(A).where(and(eq(A.brandId, brandId), sql`(${A.meta}->'preset') is not null`)).orderBy(desc(A.createdAt)).limit(500),
  ]);
  const made = new Map<string, { n: number; best: number | null }>();
  for (const r of rows) {
    const id = r.meta.preset?.id;
    if (!id) continue;
    const m = made.get(id) ?? { n: 0, best: null }, score = r.meta.check?.scores ? totalOf(r.meta.check.scores) : null;
    made.set(id, { n: m.n + 1, best: score != null && (m.best == null || score > m.best) ? score : m.best });
  }
  return { styles: list.map((x) => ({ id: x.id, name: x.name, group: x.group, ratio: x.ratio, cover: x.cover, made: made.get(x.id)?.n ?? 0, best: made.get(x.id)?.best ?? null })),
    price: prices?.photos.ads ?? prices?.photos.sunburst ?? prices?.photo ?? null }; // Ads Studio redraws the style (see recreate.ts)
}
