import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Desk } from "@/components/dropship/retail-desk";
import { dropshipProducts } from "@/lib/portal/dropship-data";
import { retailValue } from "@/lib/portal/dropship";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "Linesheet" };
export const instant = false;

const usd = (n: number | null) => (n == null ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const head = { fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase" as const, color: "var(--ink-3)", fontWeight: 500 };
const cols = "36px 2fr 1fr 1.2fr 0.8fr 0.8fr 0.8fr";

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (!live) redirect(`/portal/${slug}/online-retail`);
  const products = await dropshipProducts(brand.id);
  return (
    <Desk kicker="My brand" title="Linesheet Upload" lede={`${products.length} products from the linesheet that was submitted.`}>
      <div className="card col" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ display: "grid", gridTemplateColumns: cols, gap: 8, padding: "10px 16px" }}>
          {["", "Product", "SKU", "Barcode", "Size", "MSRP", "Wholesale"].map((h) => <span key={h || "img"} style={head}>{h}</span>)}
        </div>
        {products.map((p) => (
          <div key={p.id} style={{ display: "grid", gridTemplateColumns: cols, gap: 8, padding: "12px 16px", borderTop: "1px solid var(--line)", alignItems: "center" }}>
            {p.image ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={p.image} alt="" width={36} height={36} style={{ borderRadius: 8, objectFit: "cover", border: "1px solid var(--line)" }} /> : <span style={{ width: 36, height: 36, borderRadius: 8, background: "var(--tray)" }} />}
            <span className="sm w5 ell">{p.name}</span>
            <span className="xs i3">{p.sku || "—"}</span>
            <span className="xs">{p.barcode || "—"}</span>
            <span className="xs">{retailValue(p, "size") || "—"}</span>
            <span className="xs">{usd(p.retail)}</span>
            <span className="xs">{usd(p.wholesale)}</span>
          </div>
        ))}
        {products.length === 0 && <span className="sm i3" style={{ padding: 16 }}>No products on the linesheet yet.</span>}
      </div>
    </Desk>
  );
}

export default function LinesheetPage({ params }: PageProps<"/portal/[slug]/linesheet">) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}><Screen params={params} /></Suspense>;
}
