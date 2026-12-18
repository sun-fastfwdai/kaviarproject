import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { savedReviews } from "@/lib/growth/customer-reviews";
import { Bar } from "@/components/shell/parts";
import { ReviewsView } from "@/app/(brand)/brands/[slug]/reviews/view";

export const metadata = { title: "Customer Reviews" };
export const maxDuration = 120;
export const instant = false;

/** The same customer reviews the team sees, opened inside the brand portal. */
export default async function PortalReviewsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const saved = await savedReviews(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/portal/${slug}` }, { label: "Brand", href: `/portal/${slug}/brand` }, { label: "Customer Reviews" }]} />
      <ReviewsView slug={slug} reviews={saved?.reviews ?? []} at={saved?.at ?? null} look={!saved} />
    </>
  );
}
