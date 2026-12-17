import { redirect } from "next/navigation";
import { requireTeam } from "@/lib/auth";

export const metadata = { title: "New creator campaign" };

/** The setup form is on the campaign. This address only sends people back to the list, where New creates one. */
export default async function NewCampaignPage({ params }: PageProps<"/brands/[slug]/creators/campaigns/new">) {
  const { slug } = await params;
  await requireTeam();
  redirect(`/brands/${slug}/creators/campaigns`);
}
