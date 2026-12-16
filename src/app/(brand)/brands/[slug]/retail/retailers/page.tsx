import { RetailersScreen } from "@/components/dropship/screens";

export const metadata = { title: "My retailers" };

export default async function BrandRetailers({ params }: PageProps<"/brands/[slug]/retail/retailers">) {
  const { slug } = await params;
  return <RetailersScreen slug={slug} login="/login" />;
}