import { Suspense } from "react";
import OnlineRetailScreen from "@/components/dropship/online-retail";

export const metadata = { title: "Online Retail" };
export const instant = false;

async function Screen({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <OnlineRetailScreen slug={slug} login="/portal/login" />;
}

export default function OnlineRetailPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 220 }} /><div className="skel" style={{ height: 280 }} /></div></div>}>
      <Screen params={params} />
    </Suspense>
  );
}
