"use client";
import { VideoLibrary, type CampaignChoice, type LivePost } from "@/app/(brand)/brands/[slug]/creators/campaigns/[id]/posts";
import { addPortalVideo, refreshPortalPosts, removePortalVideo } from "../actions";

/** The brand's creator videos, with the current counts, a campaign to look at, and a way to add a video by its link. */
export function BrandLibrary({ slug, posts, campaigns }: { slug: string; posts: LivePost[]; campaigns: CampaignChoice[] }) {
  return <VideoLibrary posts={posts} campaigns={campaigns} showCampaign anonymous onRefresh={(ids) => refreshPortalPosts(slug, ids)} onAdd={(campaignId, url) => addPortalVideo(slug, campaignId, url)} onDelete={(postId) => removePortalVideo(slug, postId)} />;
}
