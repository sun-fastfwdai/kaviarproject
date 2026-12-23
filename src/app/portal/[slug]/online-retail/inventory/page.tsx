import { permanentRedirect } from "next/navigation";

export const instant = false;

/** Inventory lives on the top-level portal nav. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  permanentRedirect(`/portal/${slug}/inventory`);
}
