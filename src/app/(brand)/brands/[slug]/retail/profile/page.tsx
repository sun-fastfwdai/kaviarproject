import { ProfileScreen } from "@/components/dropship/screens";

export const metadata = { title: "Brand profile" };

export default async function BrandProfile({ params }: PageProps<"/brands/[slug]/retail/profile">) {
  const { slug } = await params;
  return <ProfileScreen slug={slug} login="/login" />;
}
