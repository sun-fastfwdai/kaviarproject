import { Suspense } from "react";
import OnlineRetailScreen from "@/components/dropship/online-retail";
import { DropshippingHome } from "@/components/dropship/retail-desk";
import { dropshipProducts, onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailGate } from "@/lib/portal/retail-gate";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "Dropshipping" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (live) {
    const [figures, products] = await Promise.all([onlineRetailFigures(brand.id), dropshipProducts(brand.id)]);
    return <DropshippingHome figures={figures} slug={slug} gate={retailGate(slug, brand.portal?.dropship, products.length, `/brands/${slug}/retail`)} />;
  }
  return <OnlineRetailScreen slug={slug} login="/login" />;
}

/** Brand view of this same brand. Admin stays on the other side of the switch. */
export default function BrandRetail({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}><Screen params={params} /></Suspense>;
}
