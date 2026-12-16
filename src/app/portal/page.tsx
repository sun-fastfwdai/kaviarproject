import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { listBrands } from "@/lib/queries/brands";

async function Go(): Promise<React.ReactNode> {
  const me = await requireMember("/portal/login");
  if (!me.brands) redirect("/brands"); // the Kaviar team opens a brand's portal from the brand itself
  if (me.role === "agency") redirect("/agency"); // an agency picks the brand from its own list
  const [b] = await listBrands();
  if (!b) redirect("/portal/login");
  redirect(`/portal/${b.slug}`);
}

export default function PortalHome() {
  return <Suspense fallback={null}><Go /></Suspense>;
}
