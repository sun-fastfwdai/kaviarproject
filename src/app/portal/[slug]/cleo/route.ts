import type Anthropic from "@anthropic-ai/sdk";
import type { NextRequest } from "next/server";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { streamText } from "@/lib/ai/client";
import { cleoSystem, fileBlocks, type Turn } from "@/lib/portal/cleo";

const MAX = 4 * 1024 * 1024;
const WAY = /<way>\s*(shopify|sheet|website)\s*<\/way>/i;

/**
 * Cleo's reply, streamed as it's written: one JSON line per piece — {"t":"text","v":"…"} — then {"t":"way","v":…} last.
 * The <way> tag the model ends with is held back from the text, so the brand never sees it.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/portal/[slug]/cleo">) {
  const { slug } = await ctx.params;
  await requireMember("/portal/login");
  const brand = await getBrand(slug); // a brand login reaches its own brand only
  const form = await req.formData();
  let turns: Turn[] = [];
  try { turns = (JSON.parse(String(form.get("turns") ?? "[]")) as Turn[]).slice(-12); } catch { /* empty */ }
  const file = form.get("file");
  const attached = file instanceof File && file.size > 0 ? file : null;
  if (attached && attached.size > MAX) return Response.json({ error: "Files up to 4 MB" }, { status: 413 });

  // Alternate brand and Cleo turns, merging repeats; the file goes with the brand's last message.
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  for (const t of turns) {
    const role = t.who === "you" ? "user" as const : "assistant" as const;
    const text = String(t.text ?? "").slice(0, 800) + (t.file ? `\n[attached ${String(t.file).slice(0, 120)}]` : "");
    const last = messages[messages.length - 1];
    if (last?.role === role) last.content = `${last.content as string}\n${text}`;
    else if (messages.length || role === "user") messages.push({ role, content: text });
  }
  if (!messages.length || messages[messages.length - 1].role !== "user") return Response.json({ error: "Say something first" }, { status: 400 });
  if (attached) {
    const last = messages[messages.length - 1];
    last.content = [...(await fileBlocks(attached)), { type: "text", text: last.content as string }];
  }

  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      const send = (o: object) => c.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
      let full = "", sent = 0;
      for await (const piece of streamText("cleo", { system: cleoSystem(brand.name), messages, maxTokens: 300 })) {
        full += piece;
        // Hold back from the first "<" that could open the <way> tag.
        let upTo = full.length;
        for (let i = full.indexOf("<", sent); i >= 0; i = full.indexOf("<", i + 1)) {
          if ("<way>".startsWith(full.slice(i, i + 5).toLowerCase())) { upTo = i; break; }
        }
        if (upTo > sent) { send({ t: "text", v: full.slice(sent, upTo) }); sent = upTo; }
      }
      const way = full.match(WAY)?.[1]?.toLowerCase() ?? null;
      const rest = full.replace(WAY, "").replace(/\s+$/, "");
      if (rest.length > sent) send({ t: "text", v: rest.slice(sent) });
      if (!full.trim()) send({ t: "text", v: "I couldn’t answer just now. Pick a way above, or try again." });
      send({ t: "way", v: way });
      c.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
