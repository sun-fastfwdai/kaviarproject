/**
 * A brand with no store and no line sheet still picks campaign products from a sheet it keeps in Docs. A Doc's bytes are in storage,
 * not on its row, so the names must be read from the stored file. Real Postgres (DATABASE_URL_TEST); storage is a stubbed fetch.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";

const DB = process.env.DATABASE_URL_TEST ?? "postgres://localhost:5432/kaviar_test";
process.env.DATABASE_URL = DB;
Object.assign(process.env, { SUPABASE_URL: "https://storage.test", SUPABASE_SERVICE_ROLE_KEY: "test-key" });

/** The smallest workbook the sheet reader opens: stored (uncompressed) zip entries, text typed straight into the cells. */
function workbook(rows: string[][]): Buffer {
  const cell = (v: string, r: number, c: number) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const files: [string, string][] = [
    ["xl/workbook.xml", `<workbook xmlns:r="r"><sheets><sheet name="Products" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/worksheets/sheet1.xml", `<worksheet><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`).join("")}</sheetData></worksheet>`],
  ];
  return Buffer.concat(files.map(([name, body]) => {
    const head = Buffer.alloc(30), data = Buffer.from(body), label = Buffer.from(name);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(label.length, 26);
    return Buffer.concat([head, label, data]);
  }));
}

const tag = randomBytes(4).toString("hex");
const stored = `brand-${tag}/sheet`;
const sheet = workbook([["Brand", "Product Name", "SKU"], ["Oakmoor", "Glow Serum 30ml", "A-1"], ["Oakmoor", "Barrier Cream 50ml", "A-2"]]);
const asked: string[] = [];

beforeAll(() => {
  vi.stubGlobal("fetch", async (url: string | URL) => {
    asked.push(String(url));
    return String(url).endsWith(`/object/authenticated/assets/${stored}`) ? new Response(new Uint8Array(sheet)) : new Response("missing", { status: 404 });
  });
});
afterAll(() => vi.unstubAllGlobals());

describe("campaign products from a sheet in Docs", () => {
  it("reads the product names from the stored file, not from the empty row", async () => {
    const { db, schema } = await import("@/lib/db");
    const { campaignProducts } = await import("@/lib/creators/data");
    const [brand] = await db.insert(schema.brands).values({ slug: `docs-${tag}`, name: "Docs brand" }).returning();
    await db.insert(schema.brandAssets).values({ brandId: brand.id, kind: "doc", name: "Products.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: sheet.length, data: Buffer.alloc(0), meta: { stored } });

    const names = (await campaignProducts(brand.id)).map((p) => p.name);

    expect(names).toEqual(["Glow Serum 30ml", "Barrier Cream 50ml"]);
    expect(asked.some((url) => url.includes(stored))).toBe(true);
  });

  it("a sheet that can't be read is tried again, not remembered as empty", async () => {
    const { db, schema } = await import("@/lib/db");
    const { campaignProducts } = await import("@/lib/creators/data");
    const [brand] = await db.insert(schema.brands).values({ slug: `docs-gone-${tag}`, name: "Docs brand 2" }).returning();
    const [doc] = await db.insert(schema.brandAssets).values({ brandId: brand.id, kind: "doc", name: "Later.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: sheet.length, data: Buffer.alloc(0), meta: { stored: `brand-${tag}/not-there` } }).returning();
    expect(await campaignProducts(brand.id)).toEqual([]);

    const { eq } = await import("drizzle-orm");
    await db.update(schema.brandAssets).set({ meta: { stored } }).where(eq(schema.brandAssets.id, doc.id));

    expect((await campaignProducts(brand.id)).map((p) => p.name)).toEqual(["Glow Serum 30ml", "Barrier Cream 50ml"]);
  });
});
