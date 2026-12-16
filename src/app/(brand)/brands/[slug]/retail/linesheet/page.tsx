import { redirect } from "next/navigation";

export const metadata = { title: "Linesheet" };
export const instant = false;

export default async function BrandLinesheet({ params }: PageProps<"/brands/[slug]/retail/linesheet">) {
  const { slug } = await params;
  redirect(`/brands/${slug}/retail`);
}
