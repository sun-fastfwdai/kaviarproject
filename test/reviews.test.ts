import { describe, expect, it } from "vitest";
import { channelOf, parseReviews, sourceName } from "../src/lib/growth/reviews-rules";

describe("parseReviews", () => {
  it("reads schema.org reviews and names the app", () => {
    const html = `<script src="https://cdn.judge.me/widget.js"></script><script type="application/ld+json">{"@type":"Product","review":[{"@type":"Review","reviewBody":"My skin calmed down in a week &amp; no sting.","reviewRating":{"ratingValue":5}},{"@type":"Review","reviewBody":"ok"}]}</script>`;
    expect(parseReviews(html)).toEqual({ app: "Judge.me", reviews: [{ text: "My skin calmed down in a week & no sting.", source: "Your store · Judge.me", stars: 5, quotable: true }] });
  });
  it("falls back to the review app's markup", () => {
    const html = `<div class="jdgm-rev__body"><p>Cleared my jawline breakouts without drying me out.</p></div>`;
    expect(parseReviews(html).reviews.map((r) => r.text)).toEqual(["Cleared my jawline breakouts without drying me out."]);
  });
  it("finds nothing on a page without reviews", () => {
    expect(parseReviews("<html><body>No reviews</body></html>")).toEqual({ reviews: [], app: null });
  });
});

describe("channelOf", () => {
  it("sorts a review by where it was said", () => {
    expect(channelOf("Your store · Judge.me")).toBe("store");
    expect(channelOf("Amazon", "https://www.amazon.com/dp/abc")).toBe("amazon");
    expect(channelOf("TikTok", "https://www.tiktok.com/@a/video/1")).toBe("tiktok");
    expect(channelOf("Instagram", "https://www.instagram.com/p/abc")).toBe("social");
    expect(channelOf("Trustpilot", "https://www.trustpilot.com/review/brand.com")).toBe("web");
    expect(sourceName("https://www.amazon.com/gp/customer-reviews/x")).toBe("Amazon");
  });
});
