import { sql } from "drizzle-orm";
import { getBrand } from "@/lib/queries/brands";
import { rows } from "@/lib/queries/common";
import { Bar } from "@/components/shell/parts";
import { Icon } from "@/components/icon";

export const metadata = { title: "TikTok Shop" };

/** TikTok Shop, beside Shopify: the seller account for this brand. */
export default async function TikTokShopPage({ params, searchParams }: PageProps<"/brands/[slug]/tiktok">) {
  const { slug } = await params;
  const sp = await searchParams;
  const brand = await getBrand(slug);
  const [c] = await rows<{ name: string | null; status: string; externalId: string | null }>(sql`
    select display_name as name, status, external_id as "externalId" from connections
    where brand_id = ${brand.id} and provider = 'tiktok' limit 1`);
  const live = Boolean(c && ["connected", "sample"].includes(c.status));
  const err = typeof sp.error === "string" ? sp.error : null;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Store", href: `/brands/${slug}` }, { label: "TikTok Shop" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 720 }}>
          <div className="col g4">
            <h1 className="h1">TikTok Shop</h1>
            <p className="lead">The seller account for this brand. Orders and products come from the shop the seller approves.</p>
          </div>
          {sp.connected === "tiktok" && <div className="notice green">TikTok Shop connected</div>}
          {err && <div className="notice red" role="alert"><Icon name="warning-circle" size={14} /><span>{err}</span></div>}
          <div className="card row g16" style={{ flexDirection: "row", alignItems: "center", padding: "16px 18px" }}>
            <span style={{ width: 40, height: 40, borderRadius: 10, border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="tiktok" size={20} /></span>
            <div className="col" style={{ minWidth: 0, flex: 1 }}>
              <span className="t w5 i1 ell">{live ? c?.name || c?.externalId || "TikTok Shop" : "Not connected"}</span>
              <span className={`row g6 xs ${live ? "c-green" : "i3"}`}><span className={`dot ${live ? "green" : ""}`} />{c?.status === "sample" ? "Sample data" : live ? "Connected" : "Seller login"}</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
