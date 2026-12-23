import { Suspense } from "react";
import { DropshippingHome } from "@/components/dropship/retail-desk";
import { dropshipProducts, onlineRetailFigures } from "@/lib/portal/dropship-data";
import { retailGate } from "@/lib/portal/retail-gate";
import { getBrand } from "@/lib/queries/brands";

export const metadata = { title: "Dropshipping" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  const drop = brand.portal?.dropship;
  const live = drop?.status === "approved" && drop.stage === "live";
  const [figures, products] = await Promise.all([onlineRetailFigures(brand.id), dropshipProducts(brand.id)]);
  const gate = retailGate(slug, drop, products.length);
  const activate = live ? null : gate.apply
    ? { href: gate.apply === "continue" ? gate.applyHref : `/portal/${slug}/online-retail`, title: gate.apply === "continue" ? "Continue application" : "Activate dropshipping", hint: gate.apply === "continue" ? "Finish the brand profile and linesheet." : "Apply when you want retailers to carry the brand." }
    : drop?.status === "submitted" ? { href: `/portal/${slug}/online-retail`, title: "In review by Kaviar team", hint: "Retailer applications open after approval." }
    : drop?.status === "approved" ? { href: `/portal/${slug}/online-retail`, title: "Approved", hint: "Catalog accepted. Not with retailers yet." }
    : null;
  return <DropshippingHome figures={figures} activate={activate} slug={slug} gate={gate} />;
}

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 220 }} /><div className="skel" style={{ height: 280 }} /></div></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
