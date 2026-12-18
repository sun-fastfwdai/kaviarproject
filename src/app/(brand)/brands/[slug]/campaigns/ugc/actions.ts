"use server";
import { revalidatePath } from "next/cache";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { setUgcStatus } from "@/lib/creators/variants";

/** Keep an ad cut from a creator video, take it back to review, or remove it. */
export async function ugcStatusAction(slug: string, id: string, status: "approved" | "rejected" | "review"): Promise<void> {
  await requireTeam();
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["approved", "rejected", "review"].includes(status)) return;
  const brand = await getBrand(slug);
  await setUgcStatus(brand.id, id, status);
  revalidatePath(`/brands/${slug}/campaigns`, "layout");
}
