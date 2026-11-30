/**
 * Which of a brand's Instagram posts did well, against its own usual. Pure (tested). Engagement is likes plus comments, a comment
 * counting as three likes — it takes more to write one. "Usual" is the median of the account's recent posts, so one viral post doesn't
 * move the bar; `times` is how many times the usual a post got, from three posts up.
 */
export type IgPost = {
  id: string; caption: string; kind: "photo" | "video" | "reel" | "carousel"; video: boolean;
  url: string | null; thumb: string | null; permalink: string; at: string; likes: number | null; comments: number | null;
  boost: { ok: boolean; why: string | null } | null; // whether Meta lets it run as an ad, when Meta says
  // Instagram's insights, when the brand allowed them: people reached, saves, shares, views (video), and interactions ÷ reach.
  reach: number | null; saves: number | null; shares: number | null; views: number | null; rate: number | null;
  times: number | null;
};

/** Who follows the brand, and who engaged this month: the biggest groups by age, gender, country and city (shares of the total). */
export type Split = { key: string; share: number }[];
export type IgAudience = { followers: Partial<Record<"age" | "gender" | "country" | "city", Split>>; engaged: Partial<Record<"age" | "gender" | "country" | "city", Split>> };

/** Instagram's breakdown rows → the top groups as shares of the whole. */
export function splitOf(rows: { dimension_values?: string[]; value?: number }[], top = 6): Split {
  const list = rows.map((r) => ({ key: (r.dimension_values ?? []).join(" · "), v: Number(r.value) || 0 })).filter((r) => r.key && r.v > 0);
  const sum = list.reduce((a, r) => a + r.v, 0);
  return sum ? list.sort((a, b) => b.v - a.v).slice(0, top).map((r) => ({ key: r.key, share: Math.round((r.v / sum) * 1000) / 1000 })) : [];
}

export const engagement = (p: Pick<IgPost, "likes" | "comments">) => (p.likes == null && p.comments == null ? null : (p.likes ?? 0) + 3 * (p.comments ?? 0));

const median = (xs: number[]) => { const e = [...xs].sort((a, b) => a - b); return e.length ? (e.length % 2 ? e[(e.length - 1) / 2] : (e[e.length / 2 - 1] + e[e.length / 2]) / 2) : 0; };

/**
 * `times` for each post. With reach for three posts or more, a post is judged by its engagement rate (interactions ÷ people reached) —
 * fair to posts shown to fewer people; otherwise by its likes and comments against the account's usual.
 */
export function igScore(posts: IgPost[]): IgPost[] {
  const rates = posts.map((p) => p.rate).filter((x): x is number => x != null && x > 0);
  if (rates.length >= 3) {
    const m = median(rates);
    return posts.map((p) => ({ ...p, times: m > 0 && p.rate != null ? Math.round((p.rate / m) * 10) / 10 : null }));
  }
  const e = posts.map(engagement).filter((x): x is number => x != null), m = median(e);
  return posts.map((p) => { const v = engagement(p); return { ...p, times: e.length >= 3 && m > 0 && v != null ? Math.round((v / m) * 10) / 10 : null }; });
}

/** The posts worth running as ads: well above the usual, newest first among equals. */
export const bestPosts = (posts: IgPost[], n = 6) =>
  posts.filter((p) => (p.times ?? 0) >= 1.5).sort((a, b) => (b.times ?? 0) - (a.times ?? 0) || b.at.localeCompare(a.at)).slice(0, n);
