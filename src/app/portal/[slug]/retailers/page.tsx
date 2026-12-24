import { Suspense } from "react";
import { RetailerList } from "@/components/dropship/retail-desk";
import { dropshipProducts, onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailGate } from "@/lib/portal/retail-gate";
import { getBrand } from "@/lib/queries/brands";

export const metadata = { title: "My retailers" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  const [figures, products] = await Promise.all([onlineRetailFigures(brand.id), dropshipProducts(brand.id)]);
  return <RetailerList retailers={figures.retailers} slug={slug} gate={retailGate(slug, brand.portal?.dropship, products.length)} />;
}

export default function RetailersPage({ params }: PageProps<"/portal/[slug]/retailers">) {
  return (
    <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
