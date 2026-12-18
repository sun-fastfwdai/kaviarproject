import { getBrand } from "@/lib/queries/brands";
import { Bar } from "@/components/shell/parts";
import { Icon } from "@/components/icon";

export const metadata = { title: "Amazon Store" };

/** Amazon, beside Shopify and TikTok Shop. Connecting a seller account comes later. */
export default async function AmazonStorePage({ params }: PageProps<"/brands/[slug]/amazon">) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Store", href: `/brands/${slug}` }, { label: "Amazon Store" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 720 }}>
          <div className="col g4">
            <h1 className="h1">Amazon Store</h1>
            <p className="lead">The Amazon seller account for this brand. Orders and products will come from the account the seller approves.</p>
          </div>
          <div className="card row g16" style={{ flexDirection: "row", alignItems: "center", padding: "16px 18px" }}>
            <span style={{ width: 40, height: 40, borderRadius: 10, border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="amazon" size={20} /></span>
            <div className="col" style={{ minWidth: 0, flex: 1 }}>
              <span className="t w5 i1">Not connected</span>
              <span className="row g6 xs i3"><span className="dot" />Seller login</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
