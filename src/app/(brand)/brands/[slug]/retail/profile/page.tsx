import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ProfileScreen } from "@/components/dropship/screens";
import { Desk } from "@/components/dropship/retail-desk";
import { retailLive } from "@/lib/portal/retail-live";

export const metadata = { title: "Brand profile" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { brand, live } = await retailLive(slug);
  if (!live) {
    const drop = brand.portal?.dropship;
    if (drop?.status !== "approved") redirect(`/portal/${slug}/online-retail`);
    return <ProfileScreen slug={slug} login="/login" />;
  }
  const profile = brand.portal?.dropship?.profile;
  const rows: [string, string][] = [
    ["Brand", brand.name],
    ["Legal name", profile?.legalName ?? ""],
    ["Website", brand.website ?? ""],
    ["Headquarters", profile?.headquarters ?? ""],
    ["Contact", profile?.contactName ?? ""],
    ["Email", profile?.contactEmail ?? ""],
    ["Phone", profile?.contactPhone ?? ""],
    ["Categories", profile?.categories.join(", ") ?? ""],
  ];
  return (
    <Desk kicker="Kaviar / My brand" title="Brand Profile" lede="The profile sent with the retail submission.">
      <div className="card col g16" style={{ padding: 18 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "14px 20px" }}>
          {rows.map(([label, value]) => (
            <div key={label} className="col g2">
              <span className="xs i3">{label}</span>
              <span className="sm">{value || "—"}</span>
            </div>
          ))}
        </div>
        <div className="col g2">
          <span className="xs i3">Description</span>
          <span className="sm" style={{ whiteSpace: "pre-wrap" }}>{profile?.description || "—"}</span>
        </div>
      </div>
    </Desk>
  );
}

export default function BrandProfile({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
