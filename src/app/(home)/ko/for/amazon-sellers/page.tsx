import type { Metadata } from "next";
import { AmazonSellersPage } from "@/components/site/pages";
import { SITE } from "@/components/site/copy";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { absolute: "Kaviar for Amazon sellers" },
  description: "Kanco Store Manager connects an Amazon seller account to Kaviar. Built and operated by Fast Fwd AI, Inc.",
  robots: { index: true, follow: true },
  alternates: { canonical: "/ko/for/amazon-sellers", languages: { en: "/for/amazon-sellers", ko: "/ko/for/amazon-sellers", "x-default": "/for/amazon-sellers" } },
};

export default function AmazonSellersKo() {
  return <AmazonSellersPage lang="ko" />;
}
