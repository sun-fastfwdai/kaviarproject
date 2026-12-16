import { Suspense } from "react";
import { ProfileScreen } from "@/components/dropship/screens";

export const metadata = { title: "Brand profile" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <ProfileScreen slug={slug} login="/login" />;
}

export default function BrandProfile({ params }: PageProps<"/brands/[slug]/retail/profile">) {
  return (
    <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 280 }} /></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
