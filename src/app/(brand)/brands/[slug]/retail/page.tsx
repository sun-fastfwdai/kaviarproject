import { Suspense } from "react";
import OnlineRetailScreen from "@/components/dropship/online-retail";
import { DropshippingHome } from "@/components/dropship/retail-desk";
import { onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "Dropshipping" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (live) return <DropshippingHome figures={await onlineRetailFigures(brand.id)} />;
  return <OnlineRetailScreen slug={slug} login="/login" />;
}

/** Brand view of this same brand. Admin stays on the other side of the switch. */
export default function BrandRetail({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}><Screen params={params} /></Suspense>;
}
