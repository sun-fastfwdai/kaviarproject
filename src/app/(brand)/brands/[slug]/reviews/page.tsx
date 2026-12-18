import { getBrand } from "@/lib/queries/brands";
import { savedReviews } from "@/lib/growth/customer-reviews";
import { Bar } from "@/components/shell/parts";
import { ReviewsView } from "./view";

export const metadata = { title: "Customer Reviews" };
export const maxDuration = 120;

/** Brand · Customer Reviews: what customers have said on the store, Amazon, TikTok, and social, in one list. */
export default async function CustomerReviewsPage({ params }: PageProps<"/brands/[slug]/reviews">) {
  const { slug } = await params;
  const brand = await getBrand(slug);
  const saved = await savedReviews(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Shopify", href: `/brands/${slug}/brand` }, { label: "Customer Reviews" }]} />
      <ReviewsView slug={slug} reviews={saved?.reviews ?? []} at={saved?.at ?? null} look={!saved} />
    </>
  );
}
