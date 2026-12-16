import { RetailersScreen } from "@/components/dropship/screens";

export const metadata = { title: "My retailers" };

export default async function RetailersPage({ params }: PageProps<"/portal/[slug]/retailers">) {
  const { slug } = await params;
  return <RetailersScreen slug={slug} login="/portal/login" />;
}
