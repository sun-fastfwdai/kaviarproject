import { NextResponse } from "next/server";
import { getMember } from "@/lib/auth";
import { retailCsvChunks } from "@/lib/retail/data";

export const maxDuration = 300;

export async function GET(req: Request) {
  const member = await getMember();
  if (!member) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (member.brands) return NextResponse.json({ error: "Team only." }, { status: 403 });
  const brandId = new URL(req.url).searchParams.get("brand");
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of retailCsvChunks(brandId)) controller.enqueue(encoder.encode(chunk));
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
  return new NextResponse(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="retailers.csv"',
      "cache-control": "no-store",
    },
  });
}
