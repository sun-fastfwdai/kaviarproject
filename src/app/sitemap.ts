import type { MetadataRoute } from "next";
import { DOORS, SITE, TOPIC, WHO, topicHref } from "@/components/site/copy";

/** Every public page, once, with its address in both languages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["", TOPIC.ugc, TOPIC.retail, ...WHO.map((w) => DOORS[w].page), "/for/amazon-sellers"];
  return [...pages.map((p) => ({ url: SITE + (p || "/"), alternates: { languages: { en: SITE + (p || "/"), ko: SITE + topicHref(p, "ko") } } })), { url: `${SITE}/privacy` }];
}
