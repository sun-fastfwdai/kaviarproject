import { Suspense } from "react";
import OnlineRetailScreen from "@/components/dropship/online-retail";
import { DropshippingHome } from "@/components/dropship/retail-desk";
import { onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "Online Retail" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (live) return <DropshippingHome figures={await onlineRetailFigures(brand.id)} />;
  return <OnlineRetailScreen slug={slug} login="/portal/login" />;
}

export default function OnlineRetailPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 220 }} /><div className="skel" style={{ height: 280 }} /></div></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
