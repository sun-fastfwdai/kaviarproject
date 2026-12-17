import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireCreator } from "@/lib/creators/auth";
import { campaignOfSend } from "@/lib/creators/assigned";
import { mySend } from "@/lib/creators/data";
import { BriefScreen } from "./view";

export const metadata = { title: "Brief" };

async function Brief({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireCreator();
  const campaignId = await campaignOfSend(me.id, id);
  if (campaignId) redirect(`/creator/campaigns/${campaignId}`);
  const send = await mySend(me.id, id);
  if (!send) notFound();
  const due = send.terms.due;
  const left = due ? Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 864e5) : null;
  return <BriefScreen daysLeft={left} send={{ ...send, uploads: send.uploads.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })) }} />;
}

/** One brief, as the creator sees it: the idea and the shots on the left; the fee, the dates and the next step on the right. */
export default function CreatorBriefPage({ params }: PageProps<"/creator/briefs/[id]">) {
  return (
    <Suspense fallback={<><div className="skel" style={{ height: 44, width: 280 }} /><div className="cr-grid"><div className="skel" style={{ height: 420, borderRadius: 16 }} /><div className="skel" style={{ height: 320, borderRadius: 16 }} /></div></>}>
      <Brief params={params} />
    </Suspense>
  );
}
