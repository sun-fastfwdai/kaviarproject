"use server";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { gatherReviews, type CustomerReview } from "@/lib/growth/customer-reviews";

/** Read the brand's customer reviews again and store them. */
export async function refreshCustomerReviews(slug: string): Promise<{ reviews: CustomerReview[]; at: string | null; error?: string }> {
  await requireMember();
  const brand = await getBrand(slug);
  try {
    const saved = await gatherReviews(brand.id);
    revalidatePath(`/brands/${slug}/reviews`);
    revalidatePath(`/portal/${slug}/reviews`);
    return { reviews: saved.reviews, at: saved.at };
  } catch (e) {
    return { reviews: [], at: null, error: e instanceof Error ? e.message : "Couldn’t read reviews." };
  }
}
