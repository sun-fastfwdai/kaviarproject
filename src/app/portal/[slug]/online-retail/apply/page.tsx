import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { counts } from "@/lib/portal/setup";
import { blankDropship } from "@/lib/portal/dropship";
import { dropshipProducts, writeDropship } from "@/lib/portal/dropship-data";
import { OnlineRetailOnboarding } from "@/components/dropship/onboarding";

export const metadata = { title: "Apply to retailers" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const me = await requireMember("/portal/login");
  const brand = await getBrand(slug);
  let drop = brand.portal?.dropship ?? null;
  if (drop?.program !== "online-retailer") {
    drop = blankDropship(me.name);
    await writeDropship(brand.id, drop);
  }
  if (drop.status === "submitted" || drop.status === "approved") redirect(`/portal/${slug}/online-retail`);
  const [products, c] = await Promise.all([dropshipProducts(brand.id), counts(brand.id)]);
  return <OnlineRetailOnboarding slug={slug} brand={brand.name} website={brand.website} profile={drop.profile} logos={c.logos} products={products} submitted={false} deskHref={`/portal/${slug}/online-retail`} />;
}

export default function ApplyPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 220 }} /><div className="skel" style={{ height: 280 }} /></div></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
