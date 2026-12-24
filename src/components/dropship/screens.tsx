import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { counts } from "@/lib/portal/setup";
import { blankDropship } from "@/lib/portal/dropship";
import { dropshipProducts, writeDropship } from "@/lib/portal/dropship-data";
import { retailGate } from "@/lib/portal/retail-gate";
import { ProfileStep } from "@/app/portal/setup/[slug]/retailer";
import { LinesheetScreen } from "@/app/portal/[slug]/linesheet/screen";
import { ApplyToRetailers } from "./apply-gate";

const lanes = [
  ["Live", "Retailers selling your products"],
  ["In review", "Applications Kaviar is sending"],
  ["Available", "Retailers you can ask for next"],
] as const;

async function opened(slug: string, login: string) {
  const me = await requireMember(login);
  const brand = await getBrand(slug);
  let drop = brand.portal?.dropship ?? null;
  if (drop?.program !== "online-retailer") {
    drop = blankDropship(me.name);
    await writeDropship(brand.id, drop);
  }
  return { brand, drop };
}

export async function ProfileScreen({ slug, login }: { slug: string; login: string }) {
  const { brand, drop } = await opened(slug, login);
  const c = await counts(brand.id);
  return (
    <div className="scroll">
      <div className="col" style={{ padding: "32px 32px 48px", maxWidth: 880 }}>
        <ProfileStep slug={slug} brand={brand.name} website={brand.website} profile={drop.profile} logos={c.logos} onDone={() => {}} showSubmit />
      </div>
    </div>
  );
}

export async function LinesheetScreenPage({ slug, login }: { slug: string; login: string }) {
  const { brand } = await opened(slug, login);
  const products = await dropshipProducts(brand.id);
  return (
    <div className="scroll">
      <div style={{ padding: "32px 32px 48px", maxWidth: 880 }}>
        <LinesheetScreen slug={slug} currency={brand.currency || "USD"} total={products.length} />
      </div>
    </div>
  );
}

export async function RetailersScreen({ slug, login }: { slug: string; login: string }) {
  const { brand, drop } = await opened(slug, login);
  const products = await dropshipProducts(brand.id);
  const gate = retailGate(slug, drop, products.length);
  const approved = drop.status === "approved";
  const submitted = drop.status === "submitted";
  return (
    <div className="scroll">
      <div className="col g20" style={{ padding: "32px 32px 48px", maxWidth: 880 }}>
        <div className="row between" style={{ alignItems: "flex-start", gap: 16 }}>
          <div className="col g6">
            <span className="eyebrow">My brand</span>
            <h1 className="h1">My retailers</h1>
            <p className="lead">{approved ? "Retailer applications show up here as Kaviar sends them." : submitted ? "Kaviar is reviewing this brand. Retailer applications show up here after approval." : "Look at the lanes now. Apply when you want Kaviar to send this brand to retailers."}</p>
          </div>
          {gate.apply && <ApplyToRetailers slug={slug} mode={gate.apply} applyHref={gate.applyHref} />}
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
