import { getBrand, getConnections } from "@/lib/queries/brands";
import { env } from "@/lib/env";
import { Bar } from "@/components/shell/parts";
import { Icon } from "@/components/icon";

export const metadata = { title: "Amazon Store" };

/** Amazon, beside Shopify and TikTok Shop. The seller approves Kanco Store Manager, and Amazon returns to /api/amazon/callback. */
export default async function AmazonStorePage({ params, searchParams }: PageProps<"/brands/[slug]/amazon">) {
  const { slug } = await params;
  const sp = await searchParams;
  const brand = await getBrand(slug);
  const conn = (await getConnections(brand.id)).amazon;
  const live = conn?.status === "connected";
  const ready = env.amazonConfigured();
  const error = typeof sp.error === "string" ? sp.error : null;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Store", href: `/brands/${slug}` }, { label: "Amazon Store" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 720 }}>
          <div className="col g4">
            <h1 className="h1">Amazon Store</h1>
            <p className="lead">The Amazon seller account for this brand. Orders and products come from the account the seller approves.</p>
          </div>
          {sp.connected === "amazon" && <div className="notice green">Amazon seller account connected</div>}
          {error && <div className="notice red" role="alert">{error === "config" ? "Amazon app keys are not set." : error === "denied" ? "Amazon access was not granted." : "Amazon could not finish the connection. Try again."}</div>}
          <div className="card row g16" style={{ flexDirection: "row", alignItems: "center", padding: "16px 18px" }}>
            <span style={{ width: 40, height: 40, borderRadius: 10, border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="amazon" size={20} /></span>
            <div className="col" style={{ minWidth: 0, flex: 1 }}>
              <span className="t w5 i1">{live ? conn?.displayName ?? "Connected" : "Not connected"}</span>
              <span className="row g6 xs i3"><span className={`dot ${live ? "green" : ""}`} />{live ? "Seller account" : "Seller login"}</span>
            </div>
            {ready
              ? <a className="btn dark sm" href={`/api/amazon/connect?brand=${encodeURIComponent(slug)}&from=admin`}>{live ? "Reconnect" : "Connect Amazon"}</a>
              : <span className="xs i3">App keys not set</span>}
          </div>
        </div>
      </div>
    </>
  );
}
