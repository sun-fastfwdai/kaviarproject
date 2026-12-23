import { Suspense } from "react";
import { SettingsDesk } from "@/components/dropship/retail-desk";
import { onlineRetailFigures } from "@/lib/portal/dropship-data";
import { getBrand } from "@/lib/queries/brands";

export const metadata = { title: "Settings" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  const figures = await onlineRetailFigures(brand.id);
  return <SettingsDesk name={brand.name} products={figures.products} retailers={figures.retailers.length} />;
}

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}><Screen params={params} /></Suspense>;
}
