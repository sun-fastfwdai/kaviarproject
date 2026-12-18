import { Suspense } from "react";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { Bar } from "@/components/shell/parts";
import { eventLabel, imageList, missingRetail, profileGaps, retailValue, RETAIL_FIELDS, type DropshipProduct } from "@/lib/portal/dropship";
import { thumbOf } from "@/lib/portal/items";
import { dropshipProducts } from "@/lib/portal/dropship-data";
import { Approve, Progress, SetupChecklist } from "./approve";

export const metadata = { title: "Online Retail" };
export const instant = false;

const when = (at: string) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const LONG = new Set(["description", "keyIngredients", "ingredients", "howTo", "images"]);

function ProductDetail({ product }: { product: DropshipProduct }) {
  const fields = RETAIL_FIELDS.filter((f) => f.key !== "name");
  const short = fields.filter((f) => !LONG.has(f.key));
  const long = fields.filter((f) => LONG.has(f.key) && retailValue(product, f.key));
  return (
    <div className="card col g14" style={{ padding: 16 }}>
      <div className="row g12" style={{ alignItems: "center" }}>
        {product.image ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={product.image} alt="" width={56} height={56} style={{ borderRadius: 8, objectFit: "cover", border: "1px solid var(--line)" }} /> : <span style={{ width: 56, height: 56, borderRadius: 8, background: "var(--tray)", flexShrink: 0 }} />}
        <div className="col" style={{ minWidth: 0 }}>
          <span className="sm w5">{product.name}</span>
          <span className="xs i3">{product.sku || "No SKU"}{product.barcode ? ` · ${product.barcode}` : ""}</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: "12px 16px" }}>
        {short.map((f) => {
          const value = retailValue(product, f.key);
          return (
            <div key={f.key} className="col g2">
              <span className="xs i3">{f.label}</span>
              <span className="sm" style={{ color: value ? "var(--ink)" : "var(--ink-4)" }}>{value || "—"}</span>
            </div>
          );
        })}
      </div>
      {long.map((f) => f.key === "images" ? (
        <div key={f.key} className="col g6">
          <span className="xs i3">{f.label}</span>
          <div className="row g8" style={{ flexWrap: "wrap" }}>
            {imageList(retailValue(product, f.key)).map((src) => (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img key={src} src={thumbOf(src, 96)} alt="" width={56} height={56} style={{ borderRadius: 8, objectFit: "cover", border: "1px solid var(--line)" }} />
            ))}
          </div>
        </div>
      ) : (
        <div key={f.key} className="col g2">
          <span className="xs i3">{f.label}</span>
          <span className="sm" style={{ whiteSpace: "pre-wrap" }}>{retailValue(product, f.key)}</span>
        </div>
      ))}
    </div>
  );
}

/** What this brand has done on Online Retail, what is still missing, and approval. */
async function OnlineRetailAdmin({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const drop = brand.portal?.dropship ?? null;
  const products = drop ? await dropshipProducts(brand.id) : [];
  const gaps = drop ? profileGaps(brand, drop.profile) : [];
  const rows = products.map((p) => ({ p, need: missingRetail(p).map((f) => f.label) })).filter((r) => r.need.length);
  const status = !drop ? "Not started" : drop.status === "draft" ? "In progress" : drop.status === "submitted" ? "Submitted" : "Approved";

  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Online Retail" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px 48px", maxWidth: 1080 }}>
          <div className="row between" style={{ alignItems: "flex-end", gap: 16 }}>
            <div className="col g6">
              <span className="eyebrow">Online Retail</span>
              <div className="row g10"><h1 className="h1">{brand.name}</h1><span className={`pill${drop?.status === "approved" ? " green" : drop?.status === "submitted" ? " blue" : ""}`}>{status}</span></div>
              <p className="lead">{drop ? "The profile and products submitted for review." : "This brand has not chosen Online Retail."}</p>
            </div>
            {drop?.status === "approved" && <span className="xs i2">Approved by {drop.approvedBy}{drop.approvedAt ? ` · ${when(drop.approvedAt)}` : ""}</span>}
          </div>

          {drop?.profile && (
            <div className="card col g12" style={{ padding: 16 }}>
              <span className="sm w5">Brand profile</span>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "12px 16px" }}>
                {([
                  ["Brand", brand.name],
                  ["Legal name", drop.profile.legalName],
                  ["Website", brand.website ?? ""],
                  ["Headquarters", drop.profile.headquarters],
                  ["Contact", drop.profile.contactName],
                  ["Email", drop.profile.contactEmail],
                  ["Phone", drop.profile.contactPhone],
                  ["Categories", drop.profile.categories.join(", ")],
                ] as [string, string][]).map(([label, value]) => (
                  <div key={label} className="col g2">
                    <span className="xs i3">{label}</span>
                    <span className="sm" style={{ color: value ? "var(--ink)" : "var(--ink-4)" }}>{value || "—"}</span>
                  </div>
                ))}
              </div>
              <div className="col g2">
                <span className="xs i3">Description</span>
                <span className="sm" style={{ whiteSpace: "pre-wrap", color: drop.profile.description ? "var(--ink)" : "var(--ink-4)" }}>{drop.profile.description || "—"}</span>
              </div>
              {gaps.length > 0 && <span className="xs i3">Profile still missing: {gaps.join(", ")}</span>}
            </div>
          )}

          {drop && (
            <div className="col g12">
              <div className="row between">
                <span className="sm w5">{products.length} products</span>
                <span className="xs i3">{rows.length ? `${rows.length} still missing a field` : "Every field is filled in"}</span>
              </div>
              {products.map((p) => <ProductDetail key={p.id} product={p} />)}
              {!products.length && <span className="xs i3">No products yet.</span>}
              {drop.status === "submitted" && <>
                <SetupChecklist slug={slug} checks={drop.checks} />
                {drop.checks?.email?.done && drop.checks.email.address?.trim() && drop.checks.pbpAccount && drop.checks.pbpRegistered && drop.checks.pbpStatus?.trim() ? <Approve slug={slug} ready /> : null}
              </>}
            </div>
          )}

          {drop?.status === "approved" && <Progress slug={slug} stage={drop.stage ?? "approved"} />}

          {drop && drop.events.length > 0 && (
            <div className="card col" style={{ padding: "8px 0" }}>
              <span className="sm w5" style={{ padding: "8px 16px" }}>What they did</span>
              {[...drop.events].reverse().map((e, i) => (
                <div key={`${e.at}${i}`} className="row between" style={{ padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
                  <span className="sm i1">{e.note ?? eventLabel(e.kind)}</span>
                  <span className="xs i3">{e.by} · {when(e.at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 240 }} /></div>}><OnlineRetailAdmin params={params} /></Suspense>;
}
