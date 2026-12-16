import { Suspense } from "react";
import { RetailersScreen } from "@/components/dropship/screens";
import { RetailerList } from "@/components/dropship/retail-desk";
import { onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "My retailers" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (live) return <RetailerList retailers={(await onlineRetailFigures(brand.id)).retailers} />;
  return <RetailersScreen slug={slug} login="/login" />;
}

export default function BrandRetailers({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
