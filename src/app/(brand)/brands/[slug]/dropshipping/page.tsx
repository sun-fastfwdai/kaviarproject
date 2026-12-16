import { redirect } from "next/navigation";

export const instant = false;

export default async function OldAdminRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/brands/${slug}/online-retail`);
}
