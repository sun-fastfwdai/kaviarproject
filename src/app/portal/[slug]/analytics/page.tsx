import { Suspense } from "react";
import { AnalyticsDesk } from "@/components/dropship/retail-desk";
import { onlineRetailFigures } from "@/lib/portal/dropship-data";
import { getBrand } from "@/lib/queries/brands";

export const metadata = { title: "Analytics" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  return <AnalyticsDesk figures={await onlineRetailFigures(brand.id)} />;
}

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}><Screen params={params} /></Suspense>;
}
