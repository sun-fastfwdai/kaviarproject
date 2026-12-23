import "server-only";
import { pool } from "@/lib/db";
import { followerFee } from "./fee";
import type { ForecastRosterCreator } from "./optimize";

export type ShortlistRow = {
  username: string;
  name: string;
  source: "affiliate" | "crawl";
  followers: number | null;
  fee: number;
  medianPlays: number | null;
  why: string;
};

type Profile = {
  creator_id: string;
  username: string | null;
  median_plays: number;
  std_plays: number;
  videos_seen: number;
  ai_labeled: number;
  account_kind: string;
  category: string;
  caption_topics: string[] | null;
};

const TOPIC_WORDS: Record<string, string[]> = {
  beauty: ["beauty", "skin", "serum", "makeup", "glow"],
  skincare: ["skin", "serum", "cream", "spf"],
  makeup: ["makeup", "lip", "mascara"],
  apparel: ["shirt", "dress", "wear", "apparel"],
  home: ["home", "kitchen", "blanket"],
};

function productTopics(product: string) {
  const text = product.toLowerCase();
  return Object.entries(TOPIC_WORDS).filter(([, words]) => words.some((word) => text.includes(word))).map(([topic]) => topic);
}

function steady(profile: Profile | undefined) {
  if (!profile || profile.videos_seen < 3 || profile.median_plays <= 0) return 1;
  return 1 / (1 + profile.std_plays / profile.median_plays);
}

function risky(profile: Profile | undefined) {
  if (!profile) return false;
  if (profile.account_kind === "synthetic") return true;
  return profile.videos_seen > 0 && profile.ai_labeled * 2 >= profile.videos_seen;
}

function matches(profile: Profile | undefined, topics: string[]) {
  if (!profile || !topics.length) return false;
  const have = new Set([profile.category, ...(profile.caption_topics ?? [])]);
  return topics.some((topic) => have.has(topic));
}

/** Turn the budget walk into a list a person can read, using the recent-video enrich when it exists. */
export async function shortlistForBudget(input: {
  roster: ForecastRosterCreator[];
  budget: number;
  gifted: boolean;
  product: string;
}): Promise<{ rows: ShortlistRow[]; skippedAi: number; crawlAdded: number }> {
  const ids = input.roster.map((row) => row.creatorId);
  const profiles = ids.length
    ? await pool.query<Profile>(
      `SELECT p.creator_id, c.username, p.median_plays, p.std_plays, p.videos_seen, p.ai_labeled, p.account_kind, p.category, p.caption_topics
       FROM creator_page_profiles p
       LEFT JOIN tiktok_kalodata_creators c ON c.creator_id = p.creator_id
       WHERE p.creator_id = ANY($1)`,
      [ids],
    )
    : { rows: [] as Profile[] };
  const byId = new Map(profiles.rows.map((row) => [row.creator_id, row]));
  const topics = productTopics(input.product);
  const rows: ShortlistRow[] = [];
  let spent = 0;
  let skippedAi = 0;

  const ranked = [...input.roster].sort((a, b) => {
    const left = byId.get(a.creatorId);
    const right = byId.get(b.creatorId);
    const ls = (a.expectedViews || a.views30d) * steady(left) * (matches(left, topics) ? 1.2 : 1);
    const rs = (b.expectedViews || b.views30d) * steady(right) * (matches(right, topics) ? 1.2 : 1);
    return rs - ls;
  });

  for (const person of ranked) {
    const profile = byId.get(person.creatorId);
    if (risky(profile)) {
      skippedAi += 1;
      continue;
    }
    const fee = input.gifted ? 0 : person.fee;
    if (input.budget > 0 && spent + fee > input.budget) continue;
    spent += fee;
    const why = [
      profile?.median_plays ? `median ${Math.round(profile.median_plays).toLocaleString("en-US")} plays` : "directory views",
      profile && steady(profile) > 0.55 ? "steady recent videos" : null,
      matches(profile, topics) ? "caption matches the product" : null,
      input.gifted ? "gifted" : `$${Math.round(fee)} fee`,
    ].filter(Boolean).join(" · ");
    rows.push({
      username: person.username,
      name: person.nickname || person.username,
      source: "affiliate",
      followers: person.followers,
      fee,
      medianPlays: profile?.median_plays ?? null,
      why,
    });
  }

  const crawl = await pool.query<Profile & { followers: number | null; name: string }>(
    `WITH labeled AS MATERIALIZED (
       SELECT creator_id, median_plays, std_plays, videos_seen, ai_labeled, account_kind, category, caption_topics
       FROM creator_page_profiles
       WHERE labeled_at IS NOT NULL AND videos_seen >= 3
     )
     SELECT a.username AS creator_id, a.username, a.name, a.followers,
            p.median_plays, p.std_plays, p.videos_seen, p.ai_labeled, p.account_kind, p.category, p.caption_topics
     FROM labeled p
     JOIN tiktok_accounts a ON a.username = p.creator_id
     WHERE a.email IS NOT NULL AND btrim(a.email) <> ''
       AND NOT EXISTS (
         SELECT 1 FROM tiktok_kalodata_creators c WHERE lower(c.username) = a.username
       )
     ORDER BY p.median_plays DESC
     LIMIT 80`,
  );
  let crawlAdded = 0;
  for (const person of crawl.rows) {
    if (crawlAdded >= 8) break;
    if (risky(person)) {
      skippedAi += 1;
      continue;
    }
    const fee = input.gifted ? 0 : Math.round(followerFee(person.followers));
    if (input.budget > 0 && spent + fee > input.budget) continue;
    spent += fee;
    crawlAdded += 1;
    rows.push({
      username: person.username || person.creator_id,
      name: person.name || person.username || person.creator_id,
      source: "crawl",
      followers: person.followers,
      fee,
      medianPlays: person.median_plays,
      why: [
        `median ${Math.round(person.median_plays).toLocaleString("en-US")} plays`,
        "crawl, no GMV yet",
        matches(person, topics) ? "caption matches the product" : null,
        input.gifted ? "gifted" : `$${fee} fee`,
      ].filter(Boolean).join(" · "),
    });
  }

  return { rows, skippedAi, crawlAdded };
}
