import type { Metadata, Viewport } from "next";
import { Chivo_Mono, Instrument_Sans, Pixelify_Sans } from "next/font/google";
import "./v2.css";

const pixel = Pixelify_Sans({ variable: "--v2-pixel", subsets: ["latin"] });
const sans = Instrument_Sans({ variable: "--v2-sans", subsets: ["latin"] });
const mono = Chivo_Mono({ variable: "--v2-mono", subsets: ["latin"] });

const title = "Kaviar: ads built from your store data", description = "Kaviar plans, makes and runs your Meta ads from your Shopify orders and stock. Nothing is spent until you approve it.";
export const metadata: Metadata = {
  title: { absolute: title }, description, robots: { index: true, follow: true },
  openGraph: { title, description, images: [{ url: "/brand/v2-share.jpg", width: 1200, height: 630 }] }, twitter: { card: "summary_large_image" },
};
export const viewport: Viewport = { themeColor: "#0C0C0C" };

export default function HomeLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${pixel.variable} ${sans.variable} ${mono.variable}`}>{children}</div>;
}
