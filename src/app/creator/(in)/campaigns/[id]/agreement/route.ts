import { NextResponse } from "next/server";
import { getCreator } from "@/lib/creators/auth";
import { mySignedAgreement } from "@/lib/creators/agreements";
import { myCampaign } from "@/lib/creators/assigned";
import { mySend } from "@/lib/creators/data";
import { textPdf, type PdfBlock } from "@/lib/pdf/text";

const stamp = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" });

/** The signed agreement for one campaign, as a PDF the creator keeps. Only the creator who signed it can download it. */
export async function GET(_req: Request, ctx: RouteContext<"/creator/campaigns/[id]/agreement">) {
  const { id } = await ctx.params;
  const me = await getCreator();
  if (!me) return new NextResponse(null, { status: 401 });
  const [signed, campaign] = await Promise.all([mySignedAgreement(me.id, id), myCampaign(me.id, id)]);
  if (!signed || !campaign) return new NextResponse(null, { status: 404 });
  const send = campaign.brief?.sendId ? await mySend(me.id, campaign.brief.sendId) : null;
  const blocks: PdfBlock[] = [
    { text: "Agreement", size: 22, bold: true },
    { text: `${campaign.title} with ${campaign.brand}`, size: 12, grey: true, gap: 4 },
    ...signed.items.flatMap((item, i): PdfBlock[] => [
      { text: `${i + 1}. ${item.title}`, size: 12, bold: true, gap: 18 },
      { text: `Accepted ${stamp(item.at)}`, size: 9, grey: true, gap: 2 },
      ...item.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).flatMap((p): PdfBlock[] => {
        const m = /^([A-Z][A-Za-z' ]{1,30}):\s+([\s\S]+)$/.exec(p);
        return m ? [{ text: m[1], size: 10, bold: true, gap: 10 }, { text: m[2], gap: 2 }] : [{ text: p, gap: 10 }];
      }),
    ]),
    ...(send?.agreement?.lines.length ? [{ text: "Brief terms", size: 12, bold: true, gap: 18 } as PdfBlock, ...send.agreement.lines.map((line, i): PdfBlock => ({ text: `${i + 1}. ${line}`, gap: 4 }))] : []),
    { text: "Signed by", size: 10, grey: true, gap: 28 },
    { text: signed.name, size: 14, bold: true },
    { text: `${me.email} · ${stamp(signed.at)}`, size: 10, grey: true, gap: 2 },
    { text: `Signature ${signed.id}`, size: 9, grey: true, gap: 2 },
  ];
  const file = `${campaign.title} agreement.pdf`.replace(/[^\w .-]+/g, "").trim() || "agreement.pdf";
  return new NextResponse(new Uint8Array(textPdf(blocks)), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${file}"`, "cache-control": "private, no-store" },
  });
}
