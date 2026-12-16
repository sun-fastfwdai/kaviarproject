import type { Viewport } from "next";
import { siteFonts } from "@/components/site/fonts";
import "@/components/site/site.css";

export const viewport: Viewport = { themeColor: "#0C0C0C" };

/** The public pages: home, one for each kind of visitor, and the same in Korean under /ko. */
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <div className={siteFonts}>{children}</div>;
}
