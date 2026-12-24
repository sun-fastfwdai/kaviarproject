import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { blankDropship, STAGES } from "@/lib/portal/dropship";
import { dropshipProducts, writeDropship } from "@/lib/portal/dropship-data";
import { retailGate } from "@/lib/portal/retail-gate";
import { ApplyToRetailers } from "./apply-gate";
import { ReviewStatus } from "./onboarding";

const lanes = [
  ["Live", "Retailers selling your products"],
  ["In review", "Applications Kaviar is sending"],
  ["Available", "Retailers you can ask for next"],
] as const;

/** Online Retail before live: the approved status screen, open to explore, with apply when they want retailers. */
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
  const gate = retailGate(slug, drop, products.length);
  const approved = drop.status === "approved";
  const submitted = drop.status === "submitted";
  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px", maxWidth: 880 }}>
        <div className="row between" style={{ alignItems: "flex-start", gap: 16 }}>
          <div className="col g6">
            <span className="eyebrow">Online retail syndication</span>
            <div className="row g10">
              <h1 className="h1">Online Retail</h1>
              {approved && <span className="pill green">{stage.label}</span>}
              {submitted && <span className="pill amber">In review</span>}
            </div>
            <p className="lead">
              {approved ? `${stage.hint} ` : submitted ? "Kaviar is reviewing this brand. " : "Look around, then apply when you want retailers to carry the brand. "}
              {products.length ? `${products.length} products are in the catalog.` : ""}
            </p>
          </div>
          {gate.apply && <ApplyToRetailers slug={slug} mode={gate.apply} applyHref={gate.applyHref} />}
        </div>
        {submitted && <ReviewStatus count={products.length} submittedAt={drop.submittedAt} />}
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
