import { type NextRequest } from "next/server";
import { gmailRedirectUri } from "@/lib/mail/gmail";
import { finishGmailCallback } from "../../../../google/gmail/callback/route";

/** Google returns here. This is the redirect already registered on the local OAuth client. */
export async function GET(req: NextRequest) {
  return finishGmailCallback(req, gmailRedirectUri());
}
