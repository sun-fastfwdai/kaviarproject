import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { streamText } from "@/lib/ai/client";
import { readCatalog, sheetGlance } from "@/lib/portal/linesheet";
import { xlsxImages } from "@/lib/portal/sheet";
import { saveAsset } from "@/lib/assets/storage";
import { imageSize } from "@/lib/assets/image";
import { saveOnlineRetailLinesheet } from "@/lib/portal/products";
import { blankDropship, withEvent } from "@/lib/portal/dropship";
import { writeDropship } from "@/lib/portal/dropship-data";
import { revalidatePath } from "next/cache";

const MAX_FILE = 4 * 1024 * 1024;

/**
 * Reads a linesheet and saves the products. While the columns are matched, Kaviar's reading is streamed as text
 * so the brand sees the sheet being worked through. One JSON object per line.
 * Lives under /read so it does not share a path with the linesheet page.
 */
export async function POST(req: Request, ctx: RouteContext<"/portal/[slug]/linesheet/read">) {
  const { slug } = await ctx.params;
  const me = await requireMember("/portal/login");
  const brand = await getBrand(slug);
  if (brand.portal?.dropship?.status === "submitted" || brand.portal?.dropship?.status === "approved") return Response.json({ error: "This is in review and can’t be changed" }, { status: 409 });
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File) || !f.size) return Response.json({ error: "Pick a file" }, { status: 400 });
  if (f.size > MAX_FILE) return Response.json({ error: "Files up to 4 MB" }, { status: 413 });
  const buf = Buffer.from(await f.arrayBuffer());
  const name = f.name;
  const mime = f.type || "application/octet-stream";
  const glance = sheetGlance(name, buf);
  const catalogP = readCatalog(name, mime, buf, brand.currency || "USD");

  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (o: object) => controller.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
      send({ t: "text", v: `Opening ${name}. ` });
      const spoken = streamText("kaviar", {
        maxTokens: 280,
        system: `You are Kaviar, reading a brand's linesheet aloud while you map it. Write in short sentences, present tense, as you look. Name the tab, the columns you recognize, and what each one is (product name, SKU, barcode, size, retail price, wholesale, pictures). Skip a notes tab. Do not invent products that are not in the sample. No title, no bullets, no JSON. Stop around 120 words.`,
        messages: [{ role: "user", content: glance }],
      });
      try {
        for await (const piece of spoken) send({ t: "text", v: piece });
      } catch { /* the catalog read still finishes */ }
      try {
        const catalog = await catalogP;
        if ("error" in catalog) { send({ t: "error", v: catalog.error }); return; }
        const items = catalog.items;
        const inFile = [...new Set(items.map((i) => i.image).filter((v): v is string => Boolean(v?.startsWith("xlsx-image:"))))].slice(0, 300);
        if (inFile.length) {
          const pics = xlsxImages(buf, inFile.map((x) => x.slice("xlsx-image:".length)));
          const ids = new Map<string, string>();
          for (const [path, pic] of pics) {
            if (pic.data.length > 8 * 1024 * 1024) continue;
            const [a] = await saveAsset({ brandId: brand.id, kind: "imagery", name: `${name.replace(/\.[^.]+$/, "")} · ${path.split("/").pop()}`.slice(0, 120), mime: pic.mime, size: pic.data.length, data: pic.data, meta: { ...imageSize(pic.data), from: "line sheet" }, createdBy: me.id });
            ids.set(`xlsx-image:${path}`, `/api/assets/${a.id}`);
          }
          for (const i of items) if (i.image?.startsWith("xlsx-image:")) i.image = ids.get(i.image) ?? null;
        }
        await saveAsset({ brandId: brand.id, kind: "linesheet", name: name.slice(0, 120), mime, size: f.size, data: buf, meta: { rows: items.length }, createdBy: me.id });
        const saved = await saveOnlineRetailLinesheet(brand.id, me.id, items, name);
        const drop = brand.portal?.dropship ?? blankDropship(me.name);
        if (drop.status !== "approved") await writeDropship(brand.id, withEvent(drop, me.name, "linesheet"));
        revalidatePath(`/portal/${slug}`, "layout");
        revalidatePath(`/portal/${slug}/online-retail`);
        revalidatePath(`/brands/${slug}/online-retail`);
        send({ t: "done", saved, ...(catalog.note ? { note: catalog.note } : {}) });
      } catch {
        send({ t: "error", v: "Couldn’t read this file" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
