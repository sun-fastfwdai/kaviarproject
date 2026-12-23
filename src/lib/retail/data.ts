import "server-only";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { cachedRead, timedPoolQuery } from "../db/short-query";
import { rows } from "../queries/common";
import { getIdentity } from "../brand/identity";
import { scoreBrandMatch, type BrandFit, type RetailerFit } from "./match";

export type RetailCounts = {
  places: number; websites: number; emails: number; kbeauty: number; highMatch: number; crawled: number; pending: number;
  beauty: number; maternity: number;
};

export type RetailRow = {
  id: string;
  name: string;
  city: string | null;
  region: string | null;
  website: string | null;
  domain: string | null;
  emails: string[];
  buyerEmails: string[];
  instagram: string | null;
  brands: string[];
  categoryLabels: string[];
  productCategories: string[];
  segment: string;
  crawlStatus: string;
  crawlError: string | null;
  carriesKbeauty: boolean | null;
  acceptsNewBrands: boolean | null;
  matchScore: number | null;
  brandScore: number | null;
  why: string | null;
  priceMin: number | null;
  priceMax: number | null;
  address: string | null;
  postcode: string | null;
  phone: string | null;
  pagesCrawled: number | null;
};

export const RETAIL_PAGE = 40;

export async function retailCounts(): Promise<RetailCounts> {
  return cachedRead("retail-counts", 20_000, async () => {
    const result = await timedPoolQuery<RetailCounts>(`
      select
        count(*)::int as places,
        count(*) filter (where has_website)::int as websites,
        count(*) filter (where cardinality(emails) > 0 or fsq_email is not null)::int as emails,
        count(*) filter (where carries_kbeauty is true)::int as kbeauty,
        count(*) filter (where match_score >= 70)::int as "highMatch",
        count(*) filter (where crawl_status = 'crawled')::int as crawled,
        count(*) filter (where crawl_status = 'pending' and has_website)::int as pending,
        count(*) filter (where segment = 'beauty')::int as beauty,
        count(*) filter (where segment = 'maternity')::int as maternity
      from retailer_places
      where fsq_place_id not ilike 'test-%'`);
    return result.rows[0] ?? { places: 0, websites: 0, emails: 0, kbeauty: 0, highMatch: 0, crawled: 0, pending: 0, beauty: 0, maternity: 0 };
  });
}

export async function listRetailers(input: {
  q?: string; email?: boolean; kbeauty?: boolean; status?: string; segment?: string; brandId?: string | null; page?: number;
}): Promise<{ rows: RetailRow[]; total: number; page: number; pages: number; pageSize: number }> {
  const page = Math.max(1, input.page ?? 1);
  const q = (input.q ?? "").trim();
  const status = input.status && input.status !== "all" ? input.status : null;
  const segment = input.segment === "beauty" || input.segment === "maternity" ? input.segment : null;
  const brandId = input.brandId || null;
  const like = "%" + q + "%";
  const filters = sql`
    where (${q} = '' or p.name ilike ${like} or coalesce(p.city, '') ilike ${like} or coalesce(p.domain, '') ilike ${like})
      and (${input.email ? sql`(cardinality(p.emails) > 0 or p.fsq_email is not null)` : sql`true`})
      and (${input.kbeauty ? sql`p.carries_kbeauty is true` : sql`true`})
      and (${status}::text is null or p.crawl_status = ${status})
      and (${segment}::text is null or p.segment = ${segment})
      and p.fsq_place_id not ilike 'test-%'`;
  const [{ n }] = await rows<{ n: number }>(sql`select count(*)::int as n from retailer_places p ${filters}`);
  const list = await rows<RetailRow>(sql`
    select p.id, p.name, p.address, p.city, p.region, p.postcode, p.phone, p.website, p.domain,
           case
             when cardinality(p.emails) > 0 then p.emails
             when p.fsq_email is not null and p.fsq_email <> '' then array[lower(p.fsq_email)]
             else '{}'::text[]
           end as emails,
           p.buyer_emails as "buyerEmails",
           coalesce(p.instagram, p.fsq_instagram) as instagram, p.brands, p.category_labels as "categoryLabels",
           p.product_categories as "productCategories",
           p.segment, p.crawl_status as "crawlStatus", p.crawl_error as "crawlError", p.pages_crawled as "pagesCrawled",
           p.carries_kbeauty as "carriesKbeauty", p.accepts_new_brands as "acceptsNewBrands",
           p.match_score as "matchScore", m.score as "brandScore", m.why,
           p.price_min::float8 as "priceMin", p.price_max::float8 as "priceMax"
      from retailer_places p
      left join retailer_brand_matches m on m.place_id = p.id and m.brand_id = ${brandId}::uuid
      ${filters}
     order by coalesce(m.score, p.match_score, 0) desc, p.priority,
              (cardinality(p.emails) > 0 or p.fsq_email is not null) desc,
              p.has_website desc, p.name
     limit ${RETAIL_PAGE} offset ${(page - 1) * RETAIL_PAGE}`);
  const total = n ?? 0;
  return { rows: list, total, page, pages: Math.max(1, Math.ceil(total / RETAIL_PAGE)), pageSize: RETAIL_PAGE };
}

async function brandFit(brandId: string): Promise<BrandFit | null> {
  const [brand] = await rows<{ name: string; category: string | null }>(sql`select name, category from brands where id = ${brandId}::uuid and deleted_at is null`);
  if (!brand) return null;
  const identity = await getIdentity(brandId).catch(() => null);
  const prices = await rows<{ lo: number | null; hi: number | null }>(sql`
    select min(price)::float8 as lo, max(price)::float8 as hi from (
      select price_min as price from shop_products where brand_id = ${brandId}::uuid and price_min is not null
      union all
      select retail as price from brand_products where brand_id = ${brandId}::uuid and retail is not null
    ) p`);
  return {
    name: brand.name,
    category: brand.category,
    identityCategory: identity?.category ?? null,
    priceMin: prices[0]?.lo ?? null,
    priceMax: prices[0]?.hi ?? null,
  };
}

export async function recomputeBrandMatches(brandId: string): Promise<number> {
  const brand = await brandFit(brandId);
  if (!brand) return 0;
  const places = await rows<RetailerFit & { id: string }>(sql`
    select id, name, category_labels as "categoryLabels", product_categories as "productCategories",
           carries_kbeauty as "carriesKbeauty", accepts_new_brands as "acceptsNewBrands",
           price_min::float8 as "priceMin", price_max::float8 as "priceMax",
           emails, fsq_email as "fsqEmail", coalesce(instagram, fsq_instagram) as instagram
      from retailer_places
     where fsq_place_id not ilike 'test-%'`);
  if (!places.length) return 0;
  const scored = places.map((place) => {
    const fit = scoreBrandMatch(brand, {
      ...place,
      categoryLabels: place.categoryLabels ?? [],
      productCategories: place.productCategories ?? [],
      emails: place.emails ?? [],
    });
    return { id: place.id, score: fit.score, why: fit.why };
  });
  for (let i = 0; i < scored.length; i += 500) {
    const chunk = scored.slice(i, i + 500);
    await db.execute(sql`
      insert into retailer_brand_matches (brand_id, place_id, score, why)
      select ${brandId}::uuid, x.id, x.score, x.why
        from (values ${sql.join(chunk.map((row) => sql`(${row.id}::uuid, ${row.score}::int, ${row.why})`), sql`, `)}) as x(id, score, why)
      on conflict (brand_id, place_id) do update set score = excluded.score, why = excluded.why, updated_at = now()`);
  }
  return places.length;
}

const CSV_HEADER = ["name", "segment", "address", "city", "region", "postcode", "phone", "website", "emails", "buyer_emails", "instagram", "brands", "categories", "products", "kbeauty", "accepts_new_brands", "price_min", "price_max", "score", "why", "crawl_status", "crawl_error"];
const CSV_PAGE = 2_000;

export async function retailCsv(brandId?: string | null): Promise<string> {
  const parts: string[] = [];
  for await (const chunk of retailCsvChunks(brandId)) parts.push(chunk);
  return parts.join("");
}

export async function* retailCsvChunks(brandId?: string | null): AsyncGenerator<string> {
  yield CSV_HEADER.join(",") + "\n";
  for (let offset = 0; ; offset += CSV_PAGE) {
    const list = await rows<RetailRow & { fsqEmail: string | null }>(sql`
      select p.name, p.city, p.region, p.postcode, p.address, p.phone, p.website, p.domain,
             p.emails, p.buyer_emails as "buyerEmails", p.fsq_email as "fsqEmail",
             coalesce(p.instagram, p.fsq_instagram) as instagram, p.brands,
             p.category_labels as "categoryLabels", p.product_categories as "productCategories",
             p.segment, p.crawl_status as "crawlStatus", p.crawl_error as "crawlError",
             p.carries_kbeauty as "carriesKbeauty", p.accepts_new_brands as "acceptsNewBrands",
             coalesce(m.score, p.match_score) as "brandScore", m.why,
             p.price_min::float8 as "priceMin", p.price_max::float8 as "priceMax",
             p.match_score as "matchScore", p.id
      from retailer_places p
      left join retailer_brand_matches m on m.place_id = p.id and m.brand_id = ${brandId ?? null}::uuid
     where p.fsq_place_id not ilike 'test-%'
     order by coalesce(m.score, p.match_score, 0) desc, p.name, p.id
       limit ${CSV_PAGE} offset ${offset}`);
    if (!list.length) return;
    yield list.map(csvLine).join("\n") + "\n";
    if (list.length < CSV_PAGE) return;
  }
}

function csvLine(row: RetailRow & { fsqEmail: string | null }): string {
  const emails = [...(row.emails ?? []), row.fsqEmail].filter(Boolean).join(" ");
  return [
    row.name, row.segment, row.address, row.city, row.region, row.postcode, row.phone, row.website, emails,
    (row.buyerEmails ?? []).join(" "), row.instagram, (row.brands ?? []).join(" "),
    (row.categoryLabels ?? []).join(" "), (row.productCategories ?? []).join(" "), row.carriesKbeauty ? "yes" : "",
    row.acceptsNewBrands ? "yes" : "", row.priceMin, row.priceMax, row.brandScore ?? row.matchScore, row.why, row.crawlStatus, row.crawlError,
  ].map(csvCell).join(",");
}

function csvCell(value: unknown): string {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
