/**
 * Create one gifted seeding campaign from a shipping tracker, then assign every creator on it.
 * A live post URL is saved only when the sheet has an https link. Nobody is emailed.
 *
 * npx tsx --env-file-if-exists=.env.local --conditions=react-server scripts/import-seeding-sheet.ts <file.xlsx>
 */
import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../src/lib/db";
import { placeOnCampaign, saveKaySetup, startKayCampaign } from "../src/lib/creators/kay";
import { savePostUrl } from "../src/lib/creators/workflow";
import type { Handle } from "../src/lib/creators/types";

const file = process.argv[2];
if (!file) {
  console.error("Give the spreadsheet path.");
  process.exit(1);
}

type Row = { handle: string; name: string; platform: string; product: string; urls: string[] };

function unzip(buf: Buffer) {
  const files = new Map<string, Buffer>();
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("That file is not a spreadsheet.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("That spreadsheet could not be read.");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const localNameLen = buf.readUInt16LE(localOff + 26);
    const localExtra = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + localNameLen + localExtra;
    const comp = buf.subarray(start, start + compSize);
    files.set(name, method === 0 ? comp : inflateRawSync(comp));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function textsOf(xml: string) {
  const out: string[] = [];
  for (const si of xml.matchAll(/<si\b[\s\S]*?<\/si>/g)) {
    out.push([...si[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))).join(""));
  }
  return out;
}

function grid(xml: string, shared: string[]) {
  const rows = new Map<number, Map<string, string>>();
  for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const ref = /r="([A-Z]+)(\d+)"/.exec(c[1]);
    if (!ref) continue;
    const body = c[2] ?? "";
    const kind = /t="([^"]+)"/.exec(c[1])?.[1] ?? "";
    const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
    const inline = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join("");
    const value = kind === "s" ? shared[Number(raw)] ?? "" : inline || raw;
    const row = rows.get(Number(ref[2])) ?? new Map<string, string>();
    row.set(ref[1], value);
    rows.set(Number(ref[2]), row);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => cells);
}

function sheetRows(filePath: string): { headers: string[]; rows: Map<string, string>[] } {
  const packed = unzip(readFileSync(filePath));
  const shared = textsOf(packed.get("xl/sharedStrings.xml")?.toString("utf8") ?? "");
  const book = packed.get("xl/workbook.xml")?.toString("utf8") ?? "";
  const rels = packed.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  const first = /<sheet\b[^>]*r:id="([^"]+)"/.exec(book)?.[1];
  const target = first ? new RegExp(`Id="${first}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] : "";
  const name = target ? (target.startsWith("xl/") ? target : `xl/${target.replace(/^\//, "")}`) : "";
  const sheet = name ? packed.get(name) : [...packed.entries()].find(([k]) => /xl\/worksheets\/sheet\d+\.xml$/.test(k))?.[1];
  if (!sheet) throw new Error("The spreadsheet has no sheet.");
  const table = grid(sheet.toString("utf8"), shared);
  const header = table[0];
  if (!header) throw new Error("The spreadsheet is empty.");
  const headers = [...header.entries()].map(([col, label]) => `${col}:${label}`);
  return { headers, rows: table.slice(1) };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function column(header: Map<string, string>, ...needles: string[]) {
  for (const [col, label] of header) if (needles.some((n) => norm(label).includes(n))) return col;
  return "";
}

function handleOf(raw: string) {
  return raw.trim().replace(/^@/, "").split(/[\s/]/)[0]?.trim() ?? "";
}

function httpsOf(raw: string) {
  const found = raw.match(/https:\/\/[^\s]+/gi) ?? [];
  return [...new Set(found.map((u) => u.replace(/[),.;]+$/, "")))];
}

/** The post itself, ignoring tracking query strings so the same video is not saved twice. */
function postKey(url: string) {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return url;
  }
}

function platformOf(header: string, url: string) {
  if (/instagram\.com/i.test(url)) return "instagram";
  if (/tiktok/i.test(header) || /tiktok\.com/i.test(url)) return "tiktok";
  if (/instagram/i.test(header)) return "instagram";
  return "tiktok";
}

function readSheet(filePath: string): { rows: Row[]; product: string; gifted: boolean } {
  const parsed = sheetRows(filePath);
  const headerRow = new Map(parsed.headers.map((h) => { const i = h.indexOf(":"); return [h.slice(0, i), h.slice(i + 1)] as const; }));
  const handleCol = column(headerRow, "tiktok handle", "handle", "username");
  const nameCol = column(headerRow, "name");
  const productCol = column(headerRow, "products");
  const typeCol = column(headerRow, "type");
  const urlCols = [...headerRow.entries()].filter(([, label]) => /url|link|video|post/.test(norm(label)) && !/no video/.test(norm(label))).map(([col]) => col);
  if (!handleCol) throw new Error(`No handle column. Headers: ${[...headerRow.values()].join(", ")}`);
  const people = new Map<string, Row>();
  const products: string[] = [];
  const types: string[] = [];
  for (const cells of parsed.rows) {
    const handle = handleOf(cells.get(handleCol) ?? "");
    if (!handle) continue;
    const key = handle.toLowerCase();
    const name = (cells.get(nameCol) ?? "").trim();
    const product = productCol ? [...headerRow.keys()].filter((col) => norm(headerRow.get(col) ?? "") === "products" || norm(headerRow.get(col) ?? "").startsWith("product")).map((col) => (cells.get(col) ?? "").trim()).find((v) => v && !/^a combination\b/i.test(v)) ?? "" : "";
    if (product && !products.includes(product)) products.push(product);
    const kind = (cells.get(typeCol) ?? "").trim();
    if (kind) types.push(kind);
    const urls = urlCols.flatMap((col) => httpsOf(cells.get(col) ?? ""));
    const have = people.get(key) ?? { handle, name, platform: platformOf(headerRow.get(handleCol) ?? "", urls[0] ?? ""), product, urls: [] };
    if (name && !have.name) have.name = name;
    if (product && !have.product) have.product = product;
    for (const url of urls) if (!have.urls.includes(url)) have.urls.push(url);
    people.set(key, have);
  }
  const gifted = types.length === 0 || types.every((t) => /gift/i.test(t));
  return { rows: [...people.values()], product: products.join(" · ").slice(0, 120), gifted };
}

function campaignName(filePath: string) {
  const base = path.basename(filePath, path.extname(filePath)).replace(/\s+\(\d+\)$/, "").trim();
  return (base.replace(/^shipping status tracker[_\s-]*/i, "").trim() || base).slice(0, 80);
}

const C = schema.kayCampaigns;
const I = schema.influencers;
const P = schema.campaignInfluencers;
const Post = schema.contentPosts;
const CR = schema.creators;
const Brand = schema.brands;
const Member = schema.members;

/** The brand named in the sheet. If that database does not have the brand yet, open one the same way a new brand is created. */
async function brandForSheet(campaign: string) {
  const name = campaign.split(/\s+x\s+/i)[0]?.trim() || campaign;
  const needle = name.toLowerCase();
  const rows = await db.select({ id: Brand.id, name: Brand.name, slug: Brand.slug }).from(Brand).where(sql`${Brand.deletedAt} is null and (${Brand.name} ilike ${"%" + needle + "%"} or ${Brand.slug} ilike ${"%" + needle + "%"})`);
  if (rows.length > 1) throw new Error(`More than one brand matches ${name}: ${rows.map((r) => r.slug).join(", ")}`);
  if (rows.length === 1) return rows[0];
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "brand";
  const [made] = await db.insert(Brand).values({ name, slug }).onConflictDoNothing({ target: Brand.slug }).returning({ id: Brand.id, name: Brand.name, slug: Brand.slug });
  if (made) return made;
  const [have] = await db.select({ id: Brand.id, name: Brand.name, slug: Brand.slug }).from(Brand).where(eq(Brand.slug, slug)).limit(1);
  if (!have) throw new Error(`The brand ${name} could not be created.`);
  return have;
}

async function memberId() {
  const [team] = await db.select({ id: Member.id }).from(Member).where(sql`${Member.role} in ('owner', 'operator')`).limit(1);
  if (team) return team.id;
  const [any] = await db.select({ id: Member.id }).from(Member).limit(1);
  return any?.id ?? null;
}

async function campaignFor(brand: string, owner: string, name: string, product: string, gifted: boolean) {
  const [have] = await db.select({ id: C.id }).from(C).where(and(eq(C.brandId, brand), eq(C.name, name))).limit(1);
  const id = have?.id ?? await startKayCampaign(brand, owner, name);
  if (!gifted) throw new Error("The sheet is not a gifted seeding.");
  const saved = await saveKaySetup(brand, id, { name, product, goal: "videos", budget: null, weeks: 4, offer: "gifted", fee: null });
  if (!saved) throw new Error("The campaign could not be saved.");
  return { id, created: !have };
}

async function creatorMatch(handle: string, platform: string) {
  const [row] = await db.select({ id: CR.id, handles: CR.handles }).from(CR).where(sql`exists (select 1 from jsonb_array_elements(${CR.handles}) h where lower(h->>'handle') = ${handle.toLowerCase()} and (h->>'platform' = ${platform} or coalesce(h->>'platform', '') = ''))`).limit(1);
  if (!row) return null;
  const first = (row.handles as Handle[]).find((h) => h.handle.trim());
  if (!first || handleOf(first.handle).toLowerCase() !== handle.toLowerCase()) return null;
  return row.id;
}

async function assign(brand: string, campaign: string, row: Row) {
  const matched = await creatorMatch(row.handle, row.platform);
  if (matched) {
    const placed = await placeOnCampaign(brand, campaign, matched);
    if ("error" in placed) return placed;
  }
  const [have] = await db.select({ id: I.id }).from(I).where(and(eq(I.platform, row.platform), eq(I.handle, row.handle))).limit(1);
  let influencerId = have?.id;
  if (!influencerId) {
    const [made] = await db.insert(I).values({ handle: row.handle, platform: row.platform, name: row.name || row.handle, followers: 0 }).onConflictDoNothing({ target: [I.platform, I.handle] }).returning({ id: I.id });
    influencerId = made?.id ?? (await db.select({ id: I.id }).from(I).where(and(eq(I.platform, row.platform), eq(I.handle, row.handle))).limit(1))[0]?.id;
  } else if (row.name) await db.update(I).set({ name: row.name, updatedAt: new Date() }).where(eq(I.id, influencerId));
  if (!influencerId) return { error: "no influencer" };
  await db.insert(P).values({ campaignId: campaign, influencerId, approvalStatus: "approved" }).onConflictDoNothing({ target: [P.campaignId, P.influencerId] });
  await db.update(P).set({ approvalStatus: "approved", updatedAt: new Date() }).where(and(eq(P.campaignId, campaign), eq(P.influencerId, influencerId)));
  const [ci] = await db.select({ id: P.id }).from(P).where(and(eq(P.campaignId, campaign), eq(P.influencerId, influencerId))).limit(1);
  if (!ci) return { error: "no assignment" };
  return { id: ci.id };
}

async function keepUrls(brand: string, person: string, urls: string[]) {
  let saved = 0;
  const existing = await db.select({ url: Post.postUrl }).from(Post).where(eq(Post.campaignInfluencerId, person));
  const have = new Set(existing.map((row) => postKey(row.url ?? "")));
  for (const url of urls) {
    const platform = /instagram\.com/i.test(url) ? "instagram" : "tiktok";
    const key = postKey(url);
    if (have.has(key)) continue;
    const [any] = await db.select({ id: Post.id }).from(Post).where(eq(Post.campaignInfluencerId, person)).limit(1);
    if (!any) {
      const wrote = await savePostUrl(brand, person, url);
      if ("error" in wrote) throw new Error(wrote.error);
      if (platform !== "tiktok") await db.update(Post).set({ platform }).where(and(eq(Post.campaignInfluencerId, person), eq(Post.postUrl, url)));
    } else {
      await db.insert(Post).values({ campaignInfluencerId: person, platform, postUrl: url, status: "posted" });
    }
    have.add(key);
    saved += 1;
  }
  return saved;
}

async function main() {
  const { rows, product, gifted } = readSheet(file);
  if (!rows.length) throw new Error("The sheet has no creators.");
  const name = campaignName(file);
  const brand = await brandForSheet(name);
  const owner = await memberId();
  const campaign = await campaignFor(brand.id, owner, name, product, gifted);
  console.log(`${campaign.created ? "created" : "reused"} campaign ${name} on ${brand.name} (${brand.slug})`);
  let assigned = 0, posted = 0;
  const skipped: string[] = [];
  for (const row of rows) {
    const person = await assign(brand.id, campaign.id, row);
    if ("error" in person) { skipped.push(`${row.handle}: ${person.error}`); continue; }
    assigned += 1;
    posted += await keepUrls(brand.id, person.id, row.urls);
  }
  console.log(`assigned ${assigned}, new post links ${posted}, skipped ${skipped.length}`);
  for (const line of skipped) console.log(`skip ${line}`);
  await db.$client.end();
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await db.$client.end().catch(() => {});
  process.exit(1);
});
