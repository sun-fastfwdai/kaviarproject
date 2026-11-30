import { describe, expect, it } from "vitest";
import { bestPosts, igScore, splitOf, type IgPost } from "@/lib/meta/instagram-rules";

const post = (id: string, o: Partial<IgPost>): IgPost => ({ id, caption: "", kind: "photo", video: false, url: null, thumb: null, permalink: "", at: `2026-11-${id.padStart(2, "0")}`, likes: null, comments: null, boost: null, reach: null, saves: null, shares: null, views: null, rate: null, times: null, ...o });

describe("Instagram — which posts did well against the account's usual", () => {
  it("uses likes and comments (a comment worth three likes) against the median when there is no reach", () => {
    const s = igScore([post("1", { likes: 10, comments: 0 }), post("2", { likes: 20, comments: 0 }), post("3", { likes: 30, comments: 10 })]);
    expect(s.map((p) => p.times)).toEqual([0.5, 1, 3]);
  });
  it("judges by engagement rate when Instagram shared reach, so a post shown to few people isn't penalised", () => {
    const s = igScore([post("1", { likes: 100, rate: 0.02 }), post("2", { likes: 5, rate: 0.08 }), post("3", { likes: 50, rate: 0.04 })]);
    expect(s.map((p) => p.times)).toEqual([0.5, 2, 1]);
  });
  it("says nothing with fewer than three posts to compare", () => {
    expect(igScore([post("1", { likes: 9 }), post("2", { likes: 3 })]).every((p) => p.times == null)).toBe(true);
  });
  it("picks the best posts: 1.5× the usual or more, best first", () => {
    const b = bestPosts([post("1", { times: 1.2 }), post("2", { times: 3 }), post("3", { times: 1.6 }), post("4", { times: null })]);
    expect(b.map((p) => p.id)).toEqual(["2", "3"]);
  });
  it("turns Instagram's breakdowns into the biggest groups as shares", () => {
    expect(splitOf([{ dimension_values: ["F"], value: 60 }, { dimension_values: ["M"], value: 30 }, { dimension_values: ["U"], value: 10 }, { dimension_values: [], value: 5 }]))
      .toEqual([{ key: "F", share: 0.6 }, { key: "M", share: 0.3 }, { key: "U", share: 0.1 }]);
  });
});
