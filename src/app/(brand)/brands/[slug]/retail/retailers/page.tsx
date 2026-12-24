import { Suspense } from "react";
import { RetailersScreen } from "@/components/dropship/screens";
import { RetailerList } from "@/components/dropship/retail-desk";
import { dropshipProducts, onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailGate } from "@/lib/portal/retail-gate";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "My retailers" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (live) {
    const [figures, products] = await Promise.all([onlineRetailFigures(brand.id), dropshipProducts(brand.id)]);
    return <RetailerList retailers={figures.retailers} slug={slug} gate={retailGate(slug, brand.portal?.dropship, products.length, `/brands/${slug}/retail`)} />;
  }
  return <RetailersScreen slug={slug} login="/login" />;
}

export default function BrandRetailers({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
