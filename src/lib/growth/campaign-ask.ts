/**
 * What a brand says when it starts a campaign in the chat, read into the campaign's settings — the same ones an ad platform asks for:
 * the product, who sees it, a daily budget, how long it runs, the kind of ads and a name. Read on the spot, without a model, so a reply is instant and
 * nothing is guessed: a setting is taken only when the words say it plainly. Whatever is left is the brief — what the ads should say.
 */
export type AskProduct = { title: string };
export type AskAudience = { key: string; label: string; kind: "cold" | "lookalike" | "warm" };
export type AdKind = "static" | "carousel" | "video";
export type Field = "product" | "audience" | "daily" | "days" | "format" | "person";
// person (video ads): a character's id, "new" for one made like the people in the winning ads, or "none"
export type Draft = { product: string | null; audience: string | null; daily: number | null; days: number | null; format: AdKind | null; person: string | null; name: string; note: string };
export type Read = Partial<Omit<Draft, "note">> & { note: string; total?: number; products?: string[]; intent?: "ad" | "campaign" | "question" | "other"; campaign?: string; reply?: string }; // products: a word fits more than one; intent: asked for an ad, not a campaign

export const EMPTY: Draft = { product: null, audience: null, daily: null, days: null, format: null, person: null, name: "", note: "" };
export const RUNS = [7, 14, 28] as const;
export const MIN_TOTAL = 50;

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fourteen: 14, thirty: 30 };
const num = (v: string) => (/^\d/.test(v) ? Number(v.replace(/,/g, "")) : WORDS[v.toLowerCase()] ?? NaN);
const STOP = new Set(["with", "from", "your", "this", "that", "ads", "ad", "for", "and", "the", "set", "kit", "pack", "new", "mini", "size"]);
const sig = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d/.test(w));

/** The audience a sentence names, among the ones this brand can pick. */
function audienceIn(t: string, audiences: AskAudience[]): { key: string; at: string } | null {
  const has = (k: string) => audiences.some((a) => a.key === k);
  const rules: [RegExp, string][] = [
    [/\b(lapsed|gone quiet|went quiet|win ?back|haven'?t (bought|ordered)|stopped buying|inactive)\b/i, "lapsed"],
    [/\b(look-?alikes?|people like (my|our) (buyers|customers)|similar (people|to (my|our) buyers))\b/i, "lookalike"],
    [/\b(past|existing|previous|my|our|old|repeat|loyal) (buyers|customers|shoppers)\b|\b(bought before|retarget(ing)?|re-?engage)\b/i, "buyers"],
    [/\b(new (people|customers|buyers|audience|shoppers)|cold (audience|traffic)|prospect(ing|s)?|strangers|broad|everyone|anyone)\b/i, "new"],
  ];
  for (const [re, k] of rules) { const m = re.exec(t); if (m && has(k)) return { key: k, at: m[0] }; }
  // A buyer group from market research, named by its own words ("busy mums", "oily skin").
  for (const a of audiences.filter((x) => x.key.startsWith("seg:"))) {
    const name = a.label.split(" · ")[0].toLowerCase();
    const i = t.toLowerCase().indexOf(name);
    if (name.length >= 4 && i >= 0) return { key: a.key, at: t.slice(i, i + name.length) };
  }
  return null;
}

/** The product a sentence names: its whole title, or words that fit only one product. Several fits are returned to ask between. */
function productIn(t: string, products: AskProduct[]): { one: string | null; some: string[] } {
  const low = t.toLowerCase();
  const whole = products.filter((p) => low.includes(p.title.toLowerCase())).sort((a, b) => b.title.length - a.title.length);
  if (whole.length) return { one: whole[0].title, some: [] };
  const words = new Set(sig(t));
  if (!words.size) return { one: null, some: [] };
  const scored = products.map((p) => ({ p, n: sig(p.title).filter((w) => words.has(w)).length })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  if (!scored.length) return { one: null, some: [] };
  const top = scored.filter((x) => x.n === scored[0].n);
  return top.length === 1 ? { one: top[0].p.title, some: [] } : { one: null, some: top.slice(0, 6).map((x) => x.p.title) };
}

/**
 * Read one message. `asking` is the question Remy left open, so a bare answer ("40", "two weeks") fills it. @names the composer put in
 * (`@Title`) are the product; they are not part of the brief.
 */
export function readAsk(text: string, o: { products: AskProduct[]; audiences: AskAudience[]; asking?: Field | null }): Read {
  let t = ` ${text.replace(/\s+/g, " ").trim()} `;
  const out: Read = { note: "" };
  // "I want to create an ad for it", "make a video ad", "an ad showing the texture" — an ad, not a campaign. An ad lives in a campaign,
  // so the chat asks which one; a message that also sets who sees it or a budget is plainly a new campaign.
  const AD = String.raw`(?:ads?|adverts?|creatives?)`;
  const wantsAd = !/\bcampaigns?\b/i.test(text) && (new RegExp(String.raw`\b(?:create|make|do|build|design|want|need|get)\b[^.?!]{0,40}?\b${AD}\b`, "i").test(text) || new RegExp(String.raw`\b(?:an?|one|some|new|more)\s+(?:\w+\s+){0,2}${AD}\b`, "i").test(text));

  // @Title — the longest title first, so "@Serum 40ml" isn't read as "@Serum".
  for (const p of [...o.products].sort((a, b) => b.title.length - a.title.length)) {
    const at = `@${p.title}`;
    if (t.includes(at)) { out.product ??= p.title; t = t.split(at).join(" "); }
  }
  // A name: "call it Christmas glow", "named “Gift guide”".
  const nm = /\b(?:call it|name it|named|called|name:)\s*["“']?([^"”\n.,;!?]{2,60}?)["”']?(?=$|[.,;!?]| (?:for|with|at|and|on|to) |\s{2}| $)/i.exec(t);
  if (nm) { out.name = nm[1].trim(); t = t.replace(nm[0], " "); }

  // Money. "$40 a day", "40 dollars per day", "daily budget 40" is the daily budget; "$600 in total", "total budget 500" is a total.
  // A plain "$40" is read as a day's budget under 150 and as a total from 150 — the card shows both, so a wrong read is plain to see.
  const N = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k)?`, CUR = String.raw`(?:dollars|usd|bucks|eur|euros|gbp|pounds)`;
  const pick = (m: RegExpExecArray | null) => {
    if (!m) return null;
    for (let k = 1; k < m.length; k += 2) if (m[k]) { const v = Number(m[k].replace(/,/g, "")) * (m[k + 1] ? 1000 : 1); if (Number.isFinite(v) && v > 0) return { v: Math.round(v), at: m[0] }; }
    return null;
  };
  const daily = pick(new RegExp(String.raw`(?:[$€£]\s*${N}|${N}\s*${CUR}?)\s*(?:a|per|\/|each|every)\s*day\b|\b(?:daily(?: budget)?|per day|a day)\s*(?:of|is|:|at)?\s*[$€£]?\s*${N}`, "i").exec(t));
  if (daily) { out.daily = daily.v; t = t.replace(daily.at, " "); }
  else {
    const total = pick(new RegExp(String.raw`(?:[$€£]\s*${N}|${N}\s*${CUR})\s*(?:in total|total|in all|overall|all in)\b|\b(?:total|overall)(?: budget)?\s*(?:of|is|:)?\s*[$€£]?\s*${N}`, "i").exec(t));
    const plain = total ? null : pick(new RegExp(String.raw`[$€£]\s*${N}|${N}\s*${CUR}\b|\bbudget\s*(?:of|is|:)?\s*${N}`, "i").exec(t));
    if (total) { out.total = total.v; t = t.replace(total.at, " "); }
    else if (plain) { if (plain.v < 150) out.daily = plain.v; else out.total = plain.v; t = t.replace(plain.at, " "); }
  }
  // Days: "14 days", "two weeks", "a month", "10d". A campaign runs three days at least, so "a day" is never a length.
  const dy = /\b(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen|thirty)\s*(?:-\s*)?(days?|d|weeks?|wks?|months?)\b/i.exec(t) ?? /\b(fortnight)\b/i.exec(t);
  if (dy) {
    const unit = (dy[2] ?? dy[1]).toLowerCase(), n = dy[2] ? num(dy[1]) : 1;
    const v = unit.startsWith("fortnight") ? 14 : unit.startsWith("w") ? n * 7 : unit.startsWith("m") ? n * 28 : n;
    if (Number.isFinite(v) && v >= 3 && v <= 90) { out.days = Math.round(v); t = t.replace(dy[0], " "); }
  }
  // A bare answer to the open question.
  const bare = /^\s*[$€£]?\s*(\d[\d,]*(?:\.\d+)?)\s*$/.exec(t);
  if (bare && o.asking === "daily" && out.daily == null) { out.daily = Math.round(Number(bare[1].replace(/,/g, ""))); t = " "; }
  else if (bare && o.asking === "days" && out.days == null) { const v = Math.round(Number(bare[1])); if (v >= 1 && v <= 90) { out.days = v; t = " "; } }

  // The kind of ads: "video ads", "a carousel", "static ads" — or a bare "image" when that was the question.
  const kind: [RegExp, AdKind][] = [
    [/\b(?:as\s+)?(?:an?\s+)?(?:carousels?|swipe(?:able)?(?:\s+cards?)?|slides?)(?:\s+ads?)?\b/i, "carousel"],
    [/\b(?:as\s+)?(?:an?\s+)?(?:videos?|reels?|clips?|ugc|motion)(?:\s+ads?)?\b/i, "video"],
    [/\b(?:as\s+)?(?:an?\s+)?(?:static|still|single[- ]image|image|photo|picture)\s+ads?\b/i, "static"],
  ];
  for (const [re, k] of kind) { const m = re.exec(t); if (m) { out.format = k; t = t.replace(m[0], " "); break; } }
  if (!out.format && o.asking === "format" && /^\s*(?:an?\s+)?(?:images?|static|stills?|photos?|pictures?|single)\s*$/i.test(t)) { out.format = "static"; t = " "; }

  if (wantsAd) t = t.replace(/\b(?:create|make|build|design|get)\b/gi, " ").replace(/\bfor\s+(?:it|this|that|them)\b/gi, " ").replace(new RegExp(String.raw`\b(?:(?:an?|one|some|new|more)\s+)?${AD}\b`, "gi"), " ");

  // The audience is a setting, so its words leave the brief ("…, to new people").
  const aud = audienceIn(t, o.audiences);
  if (aud) { out.audience = aud.key; t = t.replace(aud.at, " "); }
  if (!out.product) {
    const p = productIn(t, o.products);
    if (p.one) out.product = p.one; else if (p.some.length) out.products = p.some;
  }
  // The rest is the brief, unless it only answered the question (a bare "yes", "ok", an audience or product picked by its name).
  // Greetings and "I want to create a campaign" say nothing the ads can use; a stray "@" from the product menu neither.
  t = t.replace(/(^|\s)@(?=\s|$)/g, " ")
    .replace(/\b(?:hi|hello|hey|hiya|please|pls|thanks|thank you)\b[\s,!.]*/gi, " ")
    .replace(/\b(?:i|we)\s*(?:'d| would)? ?(?:want|wanna|need|like|would like) to\b|\b(?:can|could) you\b|\blet'?s\b/gi, " ")
    .replace(/\b(?:create|start|make|set up|setup|run|launch|build)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+|new\s+|one\s+)*(?:ad\s+)?campaigns?\b/gi, " ")
    .replace(/\b(?:a\s+)?new campaign\b/gi, " ");
  let rest = t.replace(/\s+/g, " ").trim();
  for (let k = 0; k < 4; k++) rest = rest.replace(/^[\s,.;:–—-]+|[\s,.;:–—-]+$/g, "").replace(/(?:^|[\s,])(?:for|to|with|and|at|on|over|in|of)$/i, "").replace(/^(?:and|to|for|with)\s/i, "").trim();
  const filler = /^(?:(?:ok|okay|yes|yep|sure|fine|great|perfect|thanks|thank you|please|go|go ahead|do it|for|to|and|with|run it|let'?s go|sounds good)\b[\s,.!]*)+$/i;
  const onlyPick = (out.audience || out.product) && rest.split(/\s+/).length <= 4 && !/\b(ad|ads|say\w*|show\w*|lead\w*|angle|hook|gift|offer|sale|launch|feature\w*|highlight\w*|focus\w*)\b/i.test(rest);
  out.note = !rest || filler.test(rest) || onlyPick ? "" : rest.slice(0, 600);
  if (wantsAd && !out.audience && out.daily == null && out.days == null && out.total == null) out.intent = "ad";
  return out;
}

/** The read merged into what the chat already has. A total becomes a daily budget once the length is known. */
export function merge(d: Draft, r: Read): Draft {
  const days = r.days ?? d.days;
  const daily = r.daily ?? (r.total && days ? Math.max(1, Math.round(r.total / days)) : d.daily);
  return { product: r.product ?? d.product, audience: r.audience ?? d.audience, daily, days, format: r.format ?? d.format, person: r.person ?? (r.format && r.format !== "video" ? null : d.person), name: r.name ?? d.name, note: [d.note, r.note].filter(Boolean).join(" · ").slice(-600) };
}

/** What Remy asks next — product first, then who sees it, then money and time, then the kind of ads. Null: everything is there. */
export function nextField(d: Draft): Field | null {
  if (!d.product) return "product";
  if (!d.audience) return "audience";
  if (!d.daily) return "daily";
  if (!d.days) return "days";
  if (!d.format) return "format";
  if (d.format === "video" && !d.person) return "person";
  return null;
}

/** Daily budgets to offer: the brand's usual minimum to learn spread over two weeks, with one lower and one higher. */
export function dailyChoices(minBudget: number): number[] {
  const mid = Math.max(5, Math.round(minBudget / 14));
  const round = (v: number) => (v >= 100 ? Math.round(v / 10) * 10 : v >= 10 ? Math.round(v / 5) * 5 : Math.round(v));
  return [...new Set([Math.max(4, round(mid * 0.6)), round(mid), round(mid * 1.6)])];
}

/** The name a campaign gets when the brand gives none: what it sells and who sees it. */
export function autoName(d: Draft, audiences: AskAudience[]): string {
  const who = audiences.find((a) => a.key === d.audience)?.label.split(" · ")[0];
  return [d.product, who].filter(Boolean).join(" · ").slice(0, 80);
}

// ---------------------------------------------------------------- what Claude read, checked
/** What the chat may take from Claude: only values from the brand's own lists, numbers in range, short plain text. */
export type AskCtx = { products: string[]; audiences: string[]; characters: string[]; campaigns: string[] };
export type Asked = Field | "none";
const FIELDS: Asked[] = ["product", "audience", "daily", "days", "format", "person", "none"];
const plain = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[*_`#>\[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, n) : "");
const amount = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v) : undefined);

export function cleanAI(raw: unknown, ctx: AskCtx): { read: Read; asks: Asked | null } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const one = (v: unknown, list: string[]) => (typeof v === "string" ? list.find((x) => x.toLowerCase() === v.trim().toLowerCase()) : undefined);
  const intent = o.intent === "ad" || o.intent === "question" || o.intent === "other" ? o.intent : "campaign";
  const read: Read = { note: plain(o.note, 600), intent };
  const product = one(o.product, ctx.products);
  if (product) read.product = product;
  else if (Array.isArray(o.products)) { const some = [...new Set(o.products.map((x) => one(x, ctx.products)).filter((x): x is string => Boolean(x)))].slice(0, 6); if (some.length > 1) read.products = some; else if (some.length === 1) read.product = some[0]; }
  const audience = one(o.audience, ctx.audiences);
  if (audience) read.audience = audience;
  const daily = amount(o.daily, 100_000), total = amount(o.total, 10_000_000), days = amount(o.days, 90);
  if (daily) read.daily = daily; else if (total) read.total = total;
  if (days && days >= 3) read.days = days;
  if (o.format === "static" || o.format === "carousel" || o.format === "video") read.format = o.format;
  const person = o.person === "new" || o.person === "none" ? o.person : one(o.person, ctx.characters);
  if (person) read.person = person;
  const name = plain(o.name, 80);
  if (name) read.name = name;
  const campaign = one(o.campaign, ctx.campaigns);
  if (campaign) read.campaign = campaign;
  // An ad asked for alongside who sees it or a budget is plainly a new campaign.
  if (intent === "ad" && (read.audience || read.daily || read.total || read.days)) read.intent = "campaign";
  const reply = plain(o.reply, 320);
  if (reply) read.reply = reply;
  return { read, asks: FIELDS.includes(o.asks as Asked) ? (o.asks as Asked) : null };
}
