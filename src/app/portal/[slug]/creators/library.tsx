"use client";
import { VideoLibrary, type LivePost } from "@/app/(brand)/brands/[slug]/creators/campaigns/[id]/posts";
import { refreshPortalPosts } from "../actions";

/** The brand's creator videos, with the current counts and a way to read them again. */
export function BrandLibrary({ slug, posts }: { slug: string; posts: LivePost[] }) {
  return <VideoLibrary posts={posts} showCampaign anonymous onRefresh={(ids) => refreshPortalPosts(slug, ids)} />;
}
