import { Suspense } from "react";
import { RetailersScreen } from "@/components/dropship/screens";

export const metadata = { title: "My retailers" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <RetailersScreen slug={slug} login="/portal/login" />;
}

export default function RetailersPage({ params }: PageProps<"/portal/[slug]/retailers">) {
  return (
    <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
