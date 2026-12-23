import { Suspense } from "react";
import { loadBrandAssets } from "@/lib/assets/library";
import { AssetsView } from "@/app/(brand)/brands/[slug]/assets/view";
import Link from "next/link";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireMember } from "@/lib/auth";
import { getBrand, getConnections } from "@/lib/queries/brands";
import { counts } from "@/lib/portal/setup";
import { lastSheet, listProducts, missingCosts } from "@/lib/portal/products";
import { voiceOf } from "@/lib/portal/scan";
import { ago, money } from "@/lib/format";
import { Icon, type IconName } from "@/components/icon";
import { OpenButton, RemoveFile } from "../ui";
import { Audience } from "../audience";
import { compact, platformOf, shownHandle } from "@/lib/portal/socials";
import { readInstagram } from "@/lib/meta/instagram";
import "../../portal.css";
import { SocialMark } from "../social-mark";
import { thumbOf } from "@/lib/portal/items";
import { EditProduct } from "../product-edit";
import { shopifyStartFor } from "@/lib/shopify/apps";

export const metadata = { title: "Brand Assets" };
export const instant = false;

const A = schema.brandAssets;
const KIND: Record<string, [string, IconName]> = { logo: ["Logo", "palette"], guidelines: ["Brand book", "file"], deck: ["Deck", "file"], imagery: ["Photo", "image"], video: ["Video", "video"], linesheet: ["Line sheet", "rows"] };

async function Assets({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const t = (await searchParams).tab, tab = t === "files" ? "files" : t === "socials" ? "socials" : "products";
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const conns = await getConnections(brand.id);
  const shopify = conns.shopify?.status === "connected";
  const c = await counts(brand.id);
  const [products, sheet, noCost] = await Promise.all([listProducts(brand.id), lastSheet(brand.id), missingCosts(brand.id, shopify && c.shopVariants > 0)]);
  // The brand's own files: not made by Kaviar's AI, not a finished ad, not a line sheet still being checked.
  const files = await db.select({ id: A.id, kind: A.kind, name: A.name, mime: A.mime, at: A.createdAt, by: schema.members.name })
    .from(A).leftJoin(schema.members, eq(schema.members.id, A.createdBy))
    .where(and(eq(A.brandId, brand.id), inArray(A.kind, ["logo", "guidelines", "deck", "imagery", "video", "linesheet"]),
      sql`coalesce(${A.meta}->>'ai', 'false') <> 'true' and ${A.meta}->>'finished' is null and ${A.meta}->>'source' is null and ${A.meta}->>'pending' is null`))
    .orderBy(desc(A.createdAt)).limit(200);
  const cur = brand.currency || "USD";
  const socials = brand.portal?.socials ?? [];
  const ig = tab === "socials" && conns.meta?.status === "connected" ? await readInstagram(brand.id).catch(() => null) : null;
  const ctx = { slug, brand: brand.name, currency: cur, website: brand.website, goals: brand.portal?.goals ?? null, noCost, socials,
    shopify: { connected: shopify, shop: conns.shopify?.externalId ?? null, products: c.shopProducts, start: shopifyStartFor(slug) },
    files: { logos: c.logos, books: c.books, photos: c.photos, videos: c.videos, logo: c.logo, logoFrom: c.logoFrom, photosFromSite: c.photosFromSite }, scan: brand.portal?.scan ?? null, voice: voiceOf(brand.onboarding?.profile) };
  const base = `/portal/${slug}/assets`;
  const cell = (v: number | null) => (v == null ? <span className="i4">—</span> : money(v, cur, v % 1 !== 0));

  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px" }}>
        <div className="row between top" style={{ gap: 16, flexWrap: "wrap" }}>
          <h1 className="h1">Brand assets</h1>
          <div className="row g8">
            {tab === "products" ? <>
              {(c.shopVariants > 0 || products.length > 0) && <OpenButton {...ctx} what="costs" label={noCost.length ? `Costs · ${noCost.length} open` : "Costs"} />}
              <OpenButton {...ctx} what="products" label="Add products" dark />
            </> : tab === "socials" ? <OpenButton {...ctx} what="socials" label="Add social" dark /> : <OpenButton {...ctx} what="materials" label="Upload" dark />}
          </div>
        </div>

        <div className="tabs">
          <Link href={base} className={`tab${tab === "products" ? " on" : ""}`}>Products<span className="n">{products.length.toLocaleString("en-US")}</span></Link>
          <Link href={`${base}?tab=files`} className={`tab${tab === "files" ? " on" : ""}`}>Files<span className="n">{files.length}</span></Link>
          <Link href={`${base}?tab=socials`} className={`tab${tab === "socials" ? " on" : ""}`}>Socials<span className="n">{socials.length}</span></Link>
        </div>

        {tab === "socials" ? (
          socials.length ? (
            <div className="col g16">
              <div className="row g8" style={{ flexWrap: "wrap" }}>
                {socials.map((s) => { const p = platformOf(s.platform); return (
                  <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="chip"><SocialMark platform={s.platform} size={18} />{shownHandle(s.handle) ?? p.name}
                    <span className="v">{s.status === "reading" ? "reading…" : s.status === "blocked" ? "behind a login" : s.status === "other" ? "not your profile?" : s.read?.followers != null ? `${compact(s.read.followers)} followers` : p.name}</span></a>
                ); })}
              </div>
              <Audience socials={socials} ig={ig} />
            </div>
          ) : (
            <div className="card col g10" style={{ padding: 32, alignItems: "center", textAlign: "center" }}>
              <Icon name="users" size={24} color="var(--ink-3)" />
              <span className="sm w5 i1">No socials yet</span>
              <OpenButton {...ctx} what="socials" label="Add social" dark />
            </div>
          )
        ) : tab === "products" ? (
          <div className="col g14">
            {(shopify || sheet) && (
              <div className="row g10" style={{ flexWrap: "wrap" }}>
                {shopify && <span className="chip"><Icon name="bag" size={14} />Shopify<span className="v">{c.shopProducts} products · {c.shopWithCost} of {c.shopVariants} with a cost</span></span>}
                {sheet && <span className="chip"><Icon name="rows" size={14} />{sheet.file ?? "Line sheet"}<span className="v">{sheet.rows} rows · {ago(new Date(sheet.at))}{sheet.by ? ` · ${sheet.by}` : ""}</span></span>}
              </div>
            )}
            {products.length ? (
              <div className="card" style={{ overflowX: "auto" }}>
                <table className="sm" style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
                  <thead><tr>{["Product", "SKU", "Cost", "Wholesale", "Price", "Stock", "From", ""].map((h, i) => <th key={h} className="xs i3" style={{ textAlign: i > 1 && i < 6 ? "right" : "left", fontWeight: 400, padding: "10px 14px", whiteSpace: "nowrap" }}>{h}</th>)}</tr></thead>
                  <tbody>{products.map((p) => (
                    <tr key={p.key} style={{ borderTop: "1px solid var(--line)" }}>
                      <td style={{ padding: "8px 14px", maxWidth: 380 }}><div className="row g10">
                        <span className="thumb" style={{ width: 36, height: 36, borderRadius: 8, flexShrink: 0, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                          {p.image ? <img src={thumbOf(p.image)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <Icon name="box" size={15} color="var(--ink-4)" />}
                        </span>
                        <div className="col g2" style={{ minWidth: 0 }}><span className="i1 ell">{p.name}</span>{p.variant && <span className="xs i3 ell">{p.variant}</span>}</div>
                      </div></td>
                      <td className="i2 mono" style={{ padding: "10px 14px", fontSize: 12, whiteSpace: "nowrap" }}>{p.sku ?? <span className="i4">—</span>}</td>
                      <td className="tnum i1" style={{ padding: "10px 14px", textAlign: "right" }}>{cell(p.cost)}</td>
                      <td className="tnum i2" style={{ padding: "10px 14px", textAlign: "right" }}>{cell(p.wholesale)}</td>
                      <td className="tnum i2" style={{ padding: "10px 14px", textAlign: "right" }}>{cell(p.retail)}</td>
                      <td className="tnum i2" style={{ padding: "10px 14px", textAlign: "right" }}>{p.stock == null ? <span className="i4">—</span> : p.stock.toLocaleString("en-US")}</td>
                      <td className="xs i3" style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>{p.source}</td>
                      <td style={{ padding: "6px 10px", textAlign: "right" }}><EditProduct slug={slug} currency={ctx.currency} row={p} /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : (
              <div className="card col g10" style={{ padding: 32, alignItems: "center", textAlign: "center" }}>
                <Icon name="box" size={24} color="var(--ink-3)" />
                <span className="sm w5 i1">{shopify ? "Shopify is still syncing" : "No products yet"}</span>
                <OpenButton {...ctx} what="products" label="Add products" dark />
              </div>
            )}
          </div>
        ) : files.length ? (
          <div className="pt-grid">
            {files.map((f) => {
              const [label, icon] = KIND[f.kind] ?? ["File", "file" as IconName];
              const img = f.mime.startsWith("image/");
              return (
                <div key={f.id} className="pt-file">
                  <a className="pic" href={`/api/assets/${f.id}`} target="_blank" rel="noreferrer">
                    {img ? <img src={`/api/assets/${f.id}${f.mime === "image/svg+xml" ? "" : "?w=360"}`} alt={f.name} loading="lazy" style={f.kind === "logo" ? { objectFit: "contain", padding: 16 } : undefined} /> : <Icon name={icon} size={24} />}
                  </a>
                  <div className="col g2" style={{ padding: "8px 10px" }}>
                    <span className="xs w5 i1 ell">{f.name}</span>
                    <span className="xs i3 ell">{label} · {ago(f.at)}</span>
                  </div>
                  <RemoveFile slug={slug} id={f.id} name={f.name} />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="card col g10" style={{ padding: 32, alignItems: "center", textAlign: "center" }}>
            <Icon name="image" size={24} color="var(--ink-3)" />
            <span className="sm w5 i1">No files yet</span>
            <OpenButton {...ctx} what="materials" label="Upload" dark />
          </div>
        )}
      </div>
    </div>
  );
}

export default async function PortalAssets({ params, searchParams }: PageProps<"/portal/[slug]/assets">) {
  const sp = await searchParams;
  const tab = sp.tab;
  if (tab === "products" || tab === "files" || tab === "socials") {
    return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 240 }} /><div className="skel" style={{ height: 320 }} /></div></div>}><Assets params={params} searchParams={searchParams} /></Suspense>;
  }
  const { slug } = await params;
  const loaded = await loadBrandAssets(slug);
  return <AssetsView slug={slug} brand={loaded.name} assets={loaded.assets} moving={loaded.moving} initial={typeof sp.open === "string" ? sp.open : null} insta={loaded.insta} portal />;
}
