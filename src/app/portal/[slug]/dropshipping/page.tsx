import { redirect } from "next/navigation";

export const instant = false;

/** Old address. The service is Online Retail. */
export default async function OldDropshipping({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/portal/${slug}/online-retail`);
}
