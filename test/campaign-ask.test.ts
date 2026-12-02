import { describe, expect, it } from "vitest";
import { autoName, dailyChoices, EMPTY, merge, nextField, readAsk, type AskAudience } from "../src/lib/growth/campaign-ask";

const products = [{ title: "Marine Purian Toner 300ml" }, { title: "Marine Purian Toner 150ml" }, { title: "Avocool-2.6 Sun Screen Serum 40ml" }, { title: "Biotech Ampoule" }];
const audiences: AskAudience[] = [
  { key: "buyers", label: "People who bought before · 1,204", kind: "warm" }, { key: "lapsed", label: "Buyers who have gone quiet · 310", kind: "warm" },
  { key: "lookalike", label: "People like your buyers", kind: "lookalike" }, { key: "seg:oily", label: "Oily-skin young men · 40,000", kind: "cold" }, { key: "new", label: "New people", kind: "cold" },
];
const o = { products, audiences };

describe("reading a new campaign from the chat", () => {
  it("reads every setting from one sentence and keeps the rest as the brief", () => {
    const r = readAsk("Christmas gift ads for @Avocool-2.6 Sun Screen Serum 40ml, $40 a day for two weeks to new people, call it Gift glow", o);
    expect(r.product).toBe("Avocool-2.6 Sun Screen Serum 40ml");
    expect(r.daily).toBe(40);
    expect(r.days).toBe(14);
    expect(r.audience).toBe("new");
    expect(r.name).toBe("Gift glow");
    expect(r.note).toMatch(/^Christmas gift ads/);
    expect(r.note).not.toMatch(/\$40|two weeks|Avocool/);
  });
  it("a total becomes a daily budget once the length is known", () => {
    const r = readAsk("$700 in total over 14 days", o);
    expect(r.total).toBe(700);
    expect(merge({ ...EMPTY }, r)).toMatchObject({ daily: 50, days: 14 });
  });
  it("a plain amount is a day's budget when small and a total when large", () => {
    expect(readAsk("$30", o).daily).toBe(30);
    expect(readAsk("$600 for 28 days", o)).toMatchObject({ total: 600, days: 28 });
  });
  it("a bare number answers the open question", () => {
    expect(readAsk("45", { ...o, asking: "daily" }).daily).toBe(45);
    expect(readAsk("21", { ...o, asking: "days" }).days).toBe(21);
    expect(readAsk("45", { ...o, asking: "daily" }).note).toBe("");
  });
  it("lengths in words, weeks and months; never a one-day run", () => {
    expect(readAsk("run it for a month", o).days).toBe(28);
    expect(readAsk("3 weeks please", o).days).toBe(21);
    expect(readAsk("spend more a day", o).days).toBeUndefined();
  });
  it("audiences by their plain names, only ones the brand has", () => {
    expect(readAsk("win back people who went quiet", o).audience).toBe("lapsed");
    expect(readAsk("my past customers", o).audience).toBe("buyers");
    expect(readAsk("oily-skin young men", o).audience).toBe("seg:oily");
    expect(readAsk("lookalikes", { products, audiences: audiences.filter((a) => a.key !== "lookalike") }).audience).toBeUndefined();
  });
  it("a product by its words; two that fit are asked between", () => {
    expect(readAsk("the sun screen", o).product).toBe("Avocool-2.6 Sun Screen Serum 40ml");
    const r = readAsk("ads for the toner", o);
    expect(r.product).toBeUndefined();
    expect(r.products).toEqual(["Marine Purian Toner 300ml", "Marine Purian Toner 150ml"]);
  });
  it("Remy asks product, audience, budget, length — in that order", () => {
    expect(nextField(EMPTY)).toBe("product");
    expect(nextField({ ...EMPTY, product: "x" })).toBe("audience");
    expect(nextField({ ...EMPTY, product: "x", audience: "new" })).toBe("daily");
    expect(nextField({ ...EMPTY, product: "x", audience: "new", daily: 30 })).toBe("days");
    expect(nextField({ ...EMPTY, product: "x", audience: "new", daily: 30, days: 14 })).toBe("format");
    expect(nextField({ ...EMPTY, product: "x", audience: "new", daily: 30, days: 14, format: "video" })).toBeNull();
  });
  it("budgets to offer and a name when none is given", () => {
    expect(dailyChoices(448)).toEqual([20, 30, 50]);
    expect(autoName({ ...EMPTY, product: "Biotech Ampoule", audience: "lapsed" }, audiences)).toBe("Biotech Ampoule · Buyers who have gone quiet");
  });
});

describe("the brief keeps only what the ads should say", () => {
  it("drops the audience and the dangling words around settings", () => {
    const r = readAsk("Christmas gift ads for the sun screen, $40 a day to new people", o);
    expect(r).toMatchObject({ audience: "new", daily: 40, product: "Avocool-2.6 Sun Screen Serum 40ml" });
    expect(r.note).toBe("Christmas gift ads for the sun screen");
  });
});

describe("small talk is not a brief", () => {
  it("drops greetings, 'I want to create a campaign' and a stray @", () => {
    expect(readAsk("hi i want to create a campaign", o).note).toBe("");
    expect(readAsk("hey, can you make a new campaign @", o).note).toBe("");
    expect(readAsk("hi! I'd like to start a campaign — lead with free shipping", o).note).toMatch(/^lead with free shipping$/i);
  });
});

describe("the kind of ads", () => {
  it("reads video, carousel and static from a sentence and keeps them out of the brief", () => {
    const v = readAsk("video ads for @Biotech Ampoule showing the texture", o);
    expect(v.format).toBe("video");
    expect(v.note).toBe("showing the texture");
    expect(readAsk("make it a carousel", o).format).toBe("carousel");
    expect(readAsk("static ads, $30 a day", o).format).toBe("static");
    expect(readAsk("Christmas gift ads", o).format).toBeUndefined();
  });
  it("takes a bare answer to the question", () => {
    expect(readAsk("image", { ...o, asking: "format" }).format).toBe("static");
    expect(readAsk("Video", { ...o, asking: "format" }).format).toBe("video");
    expect(readAsk("image", o).format).toBeUndefined();
  });
});
