/**
 * Read every live post on RAUME X Kay&co that has no picture yet, and store the snapshot.
 * Logs counts only. npx tsx --conditions=react-server scripts/refresh-live-posts.ts
 */
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../src/lib/db";
import { refreshPosts } from "../src/lib/creators/performance";
import { snapshotOf } from "../src/lib/tikhub/read-post";

const Camp = schema.kayCampaigns;
const Post = schema.contentPosts;
const Person = schema.campaignInfluencers;

async function main() {
  const camps = await db.select({ id: Camp.id, brandId: Camp.brandId }).from(Camp).where(eq(Camp.name, "RAUME X Kay&co"));
  if (!camps.length) {
    console.error("No RAUME X Kay&co campaign.");
    process.exit(1);
  }

  let read = 0, playable = 0, covered = 0, unavailable = 0, skipped = 0;
  for (const camp of camps) {
    const posts = await db.select({ id: Post.id, snapshot: Post.engagementSnapshot }).from(Post)
      .innerJoin(Person, eq(Person.id, Post.campaignInfluencerId))
      .where(and(eq(Person.campaignId, camp.id), sql`${Post.postUrl} is not null`));
    const need = posts.filter((p) => { const s = snapshotOf(p.snapshot); return !s?.video && !s?.cover; });
    skipped += posts.length - need.length;
    for (let i = 0; i < need.length; i += 4) {
      const stats = await refreshPosts(camp.brandId, camp.id, need.slice(i, i + 4).map((p) => p.id));
      for (const snap of Object.values(stats)) {
        read += 1;
        if (snap.video) playable += 1;
        else if (snap.cover) covered += 1;
        else unavailable += 1;
      }
    }
  }
  console.log(JSON.stringify({ campaigns: camps.length, read, playable, covered, unavailable, skipped }));
}

main().catch((e) => {
  const message = e instanceof Error ? e.message : "failed";
  console.error(/postgres|password|bearer|tikhub\.io/i.test(message) ? "Refresh failed." : message.slice(0, 180));
  process.exit(1);
});
