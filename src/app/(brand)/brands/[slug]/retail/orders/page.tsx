import { Suspense } from "react";
import { OrderList } from "@/components/dropship/retail-desk";
import { onlineRetailFigures } from "@/lib/portal/dropship-data";
import { requireRetailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "Orders" };
export const instant = false;

const fallback = <div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const brand = await requireRetailLive(slug);
  return <OrderList figures={await onlineRetailFigures(brand.id)} />;
}

export default function OrdersPage({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={fallback}><Screen params={params} /></Suspense>;
}
