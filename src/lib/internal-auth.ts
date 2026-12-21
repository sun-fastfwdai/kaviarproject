import "server-only";
import { NextResponse } from "next/server";
import { safeEqual } from "./crypto";
import { env } from "./env";

/**
 * The Hermes process calls these routes with x-kay-internal-token.
 * A missing token in production is a 404, so the paths do not advertise themselves.
 */
export function rejectInternal(req: Request): NextResponse | null {
  const expected = env.kayInternalToken();
  if (!expected) {
    if (process.env.NODE_ENV === "production") return new NextResponse(null, { status: 404 });
    return NextResponse.json({ error: "KAY_INTERNAL_TOKEN is not set" }, { status: 503 });
  }
  const got = req.headers.get("x-kay-internal-token") ?? "";
  if (!safeEqual(got, expected)) return new NextResponse(null, { status: 404 });
  return null;
}
