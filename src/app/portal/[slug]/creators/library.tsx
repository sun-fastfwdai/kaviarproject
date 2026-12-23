"use client";
import { VideoLibrary, type CampaignChoice, type LivePost } from "@/app/(brand)/brands/[slug]/creators/campaigns/[id]/posts";
import { refreshPortalPosts } from "../actions";

/** The brand's creator videos, with the current counts and a way to read them again. */
export function BrandLibrary({ slug, posts, campaigns }: { slug: string; posts: LivePost[]; campaigns: CampaignChoice[] }) {
  return <VideoLibrary posts={posts} campaigns={campaigns} showCampaign anonymous onRefresh={(ids) => refreshPortalPosts(slug, ids)} />;
}
