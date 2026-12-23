import { describe, expect, it } from "vitest";
import { gmvLevel, parseCsv, planLoad, renderLoadSql, usernameOf } from "./kalodata_load_lib.mjs";

const HEADER = [
  "level",
  "category_query",
  "category_ids",
  "creator_id",
  "handle",
  "nickname",
  "followers",
  "revenue",
  "revenue_growth_rate",
  "content_views",
  "sales_volumn",
  "video_revenue",
  "live_revenue",
  "followers_band",
  "email",
  "bio",
  "bio_link",
  "sec_uid",
  "region",
].join(",");

describe("kalodata load", () => {
  it("keeps a quoted bio that contains a comma", () => {
    const [row] = parseCsv(
      `${HEADER}\n1,beauty,601450,99,@Ada,Ada,10,1.5,2.5,100,3,1.5,0,1000-15000,a@x.com,"OC, LA",https://x.test,sec,us\n`,
    );
    expect(row.bio).toBe("OC, LA");
    expect(row.region).toBe("us");
  });

  it("folds one person in two categories into one account and two stat rows", () => {
    const planned = planLoad(
      parseCsv(
        [
          HEADER,
          "1,beauty,601450,99,@Ada,Ada,10,1.50,-3.25,100,3,1.50,0,1000-15000,,bio one,,sec,",
          "2,skincare,848776,99,@ada,Ada Rose,40,9.00,10,200,4,8.00,1.00,any,ada@x.com,,,sec2,us",
        ].join("\n"),
      ),
    );
    expect(planned.accounts).toEqual([
      {
        username: "ada",
        name: "Ada",
        bio: "bio one",
        email: "ada@x.com",
        followers: 40,
        secUid: "sec",
        bioLink: null,
        region: "US",
      },
    ]);
    expect(planned.stats.map((row) => [row.categoryId, row.revenue, row.salesVolume, row.level])).toEqual([
      ["601450", "1.50", "3", 0],
      ["848776", "9.00", "4", 0],
    ]);
    expect(planned.stats.every((row) => row.dateRange === "last30Day" && row.currency === "USD")).toBe(
      true,
    );
  });

  it("lets the later row win when the same category is repeated", () => {
    const planned = planLoad([
      {
        creator_id: "1",
        handle: "@a",
        category_ids: "601450",
        category_query: "beauty",
        revenue: "1.00",
        followers: "5",
      },
      {
        creator_id: "1",
        handle: "@a",
        category_ids: "601450",
        category_query: "beauty",
        revenue: "2.00",
        followers: "5",
      },
    ]);
    expect(planned.stats).toHaveLength(1);
    expect(planned.stats[0].revenue).toBe("2.00");
  });

  it("skips a row with no handle", () => {
    const planned = planLoad([{ creator_id: "1", handle: "  ", category_ids: "601450" }]);
    expect(planned.accounts).toHaveLength(0);
    expect(planned.skipped).toBe(1);
  });

  it("assigns the level from the row's 30-day revenue", () => {
    expect(gmvLevel("999.99")).toBe(0);
    expect(gmvLevel("1000")).toBe(1);
    expect(gmvLevel("4999.99")).toBe(1);
    expect(gmvLevel("5000")).toBe(2);
    expect(gmvLevel("24999.99")).toBe(2);
    expect(gmvLevel("25000")).toBe(3);
    expect(gmvLevel("59999.99")).toBe(3);
    expect(gmvLevel("60000")).toBe(4);
    expect(gmvLevel("150000")).toBe(5);
    expect(gmvLevel("400000")).toBe(6);
    expect(gmvLevel("1500000")).toBe(7);
    const planned = planLoad([
      { creator_id: "1", handle: "@a", category_ids: "601450", level: "1", revenue: "11214.69" },
      { creator_id: "2", handle: "@b", category_ids: "848776", level: "2", revenue: "60000" },
    ]);
    expect(planned.stats.map((row) => row.level)).toEqual([2, 4]);
  });

  it("strips @ and lowercases the handle", () => {
    expect(usernameOf("  @Ada.Rose ")).toBe("ada.rose");
  });

  it("puts a quoted bio in the load script and keeps the percent out of the account row", () => {
    const planned = planLoad([
      {
        creator_id: "9",
        handle: "@ada",
        category_ids: "601450",
        nickname: "Ada",
        followers: "10",
        revenue: "1.50",
        bio: "it's ada",
        email: "ada@x.com",
      },
    ]);
    const sql = renderLoadSql(planned);
    expect(sql.startsWith("BEGIN;")).toBe(true);
    expect(sql.endsWith("COMMIT;")).toBe(true);
    expect(sql).toContain("'it''s ada'");
    expect(sql).toContain("ON CONFLICT (username) DO UPDATE");
    expect(sql).toContain("ON CONFLICT (creator_id, category_id, date_range) DO UPDATE");
    expect(sql).toContain(", 1.50,");
  });
});
