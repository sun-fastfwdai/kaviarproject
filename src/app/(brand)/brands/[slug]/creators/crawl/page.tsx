import { redirect } from "next/navigation";
import { requireTeam } from "@/lib/auth";

export const metadata = { title: "Creators" };
export const instant = false;

/** The crawl job lives under Workspace, below Mail. Old brand UGC links land there. */
export default async function BrandCrawlPage() {
  await requireTeam();
  redirect("/crawl");
}
