import { NextResponse, type NextRequest } from "next/server";
import { acceptGmailPush } from "@/lib/mail/inbound";

/** Pub/Sub tells us a mailbox changed. This only stores a job; the cron reads the inbox. */
export async function POST(req: NextRequest) {
  const result = await acceptGmailPush({
    body: await req.text(),
    authorization: req.headers.get("authorization"),
    token: req.nextUrl.searchParams.get("token"),
  });
  return NextResponse.json(result.body, { status: result.status });
}
