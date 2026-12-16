import { redirect } from "next/navigation";

export const metadata = { title: "Linesheet" };
export const instant = false;

/** The linesheet is a step inside Online Retail onboarding, not its own page. */
export default async function LinesheetPage({ params }: PageProps<"/portal/[slug]/linesheet">) {
  const { slug } = await params;
  redirect(`/portal/${slug}/online-retail`);
}
