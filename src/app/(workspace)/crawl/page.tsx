import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { CrawlView } from "./view";

export const metadata = { title: "Creators" };
export const instant = false;

/** Team control for the TikTok following crawl. Brand logins never reach this page. */
export default async function CrawlPage() {
  await requireTeam();
  return (
    <>
      <Bar crumbs={[{ label: "Workspace" }, { label: "Creators" }]} />
      <CrawlView />
    </>
  );
}
