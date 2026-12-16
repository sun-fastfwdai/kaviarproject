import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { counts } from "@/lib/portal/setup";
import { blankDropship, STAGES } from "@/lib/portal/dropship";
import { dropshipProducts, writeDropship } from "@/lib/portal/dropship-data";
import { OnlineRetailOnboarding } from "./onboarding";

const lanes = [
  ["Live", "Retailers selling your products"],
  ["In review", "Applications Kaviar is sending"],
  ["Available", "Retailers you can ask for next"],
] as const;

/** Online Retail for this brand. Onboarding until the team approves, then the status the team set. */
export default async function OnlineRetailScreen({ slug, login }: { slug: string; login: string }) {
  const me = await requireMember(login);
  const brand = await getBrand(slug);
  let drop = brand.portal?.dropship ?? null;
  if (drop?.program !== "online-retailer") {
    drop = blankDropship(me.name);
    await writeDropship(brand.id, drop);
  }
  const products = await dropshipProducts(brand.id);
  const stage = STAGES.find((s) => s.id === (drop.stage ?? "approved")) ?? STAGES[0];
  if (drop.status !== "approved") {
    const c = await counts(brand.id);
    return <OnlineRetailOnboarding slug={slug} brand={brand.name} website={brand.website} profile={drop.profile} logos={c.logos} products={products} submitted={drop.status === "submitted"} submittedAt={drop.submittedAt} />;
  }
  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px", maxWidth: 880 }}>
        <div className="col g6">
          <span className="eyebrow">Online retail syndication</span>
          <div className="row g10"><h1 className="h1">Online Retail</h1><span className="pill green">{stage.label}</span></div>
          <p className="lead">{stage.hint} {products.length ? `${products.length} products are in the catalog.` : ""}</p>
        </div>
        <div className="row g12 stretch" style={{ flexWrap: "wrap" }}>
          {lanes.map(([title, hint]) => (
            <div key={title} className="card col g6 fill" style={{ padding: 16, minWidth: 180 }}>
              <span className="sm w5">{title}</span>
              <span className="h2">0</span>
              <span className="xs i3">{hint}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
