import type { MetadataRoute } from "next";
import { SITE } from "@/components/site/copy";

/** Search engines may read the public pages. Everything else asks for a sign-in anyway. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/" }, sitemap: `${SITE}/sitemap.xml` };
}
