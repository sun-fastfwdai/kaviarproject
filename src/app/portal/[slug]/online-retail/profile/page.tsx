import { redirect } from "next/navigation";

export const instant = false;

export default async function Page({ params }: PageProps<"/portal/[slug]/online-retail/profile">) {
  const { slug } = await params;
  redirect(`/portal/${slug}/profile`);
}
