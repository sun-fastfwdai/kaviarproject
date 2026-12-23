import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { RetailersView } from "./view";

export const metadata = { title: "Retailers" };
export const instant = false;

/** Team discovery of US beauty retailers. Brand logins never reach this page. */
export default async function RetailersPage() {
  await requireTeam();
  return (
    <>
      <Bar crumbs={[{ label: "Workspace" }, { label: "Retailers" }]} />
      <RetailersView />
    </>
  );
}
