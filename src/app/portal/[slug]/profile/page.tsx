import { ProfileScreen } from "@/components/dropship/screens";

export const metadata = { title: "Brand profile" };

export default async function ProfilePage({ params }: PageProps<"/portal/[slug]/profile">) {
  const { slug } = await params;
  return <ProfileScreen slug={slug} login="/portal/login" />;
}
