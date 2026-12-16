import { requireTeam } from "@/lib/auth";
import { CreateBrandForm } from "./create-form";

export const metadata = { title: "New brand" };
export const instant = false;

export default async function NewBrandPage() {
  await requireTeam();
  return <CreateBrandForm />;
}
