import { NextResponse, type NextRequest } from "next/server";
import { teamDoor } from "@/lib/door";

const PUBLIC = [/^\/$/, /^\/v2$/, /^\/login/, /^\/signup/, /^\/portal\/(login|join)(\/|$)/, /^\/agency\/(login|join)(\/|$)/, /^\/creator\/login(\/|$)/, /^\/privacy$/, /^\/f\/c\//, /^\/api\/f\/c\//, /^\/api\/shopify\/webhooks/, /^\/api\/cron\//, /^\/api\/mail\/gmail-push$/, /^\/api\/auth\/oauth\/google(\/|$)/];

/** Optimistic gate only: real checks happen next to the data (requireMember). */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname)) || pathname === teamDoor()) return NextResponse.next();
  // The creator portal has its own sign-in: a creator's cookie opens only /creator, and never anything else.
  if (/^\/creator(\/|$)/.test(pathname)) return req.cookies.has("kv_creator") ? NextResponse.next() : NextResponse.redirect(new URL("/creator/login", req.url));
  // Creators' files: the creator who sent them, or the team reviewing them.
  if (/^\/api\/creator\//.test(pathname)) return req.cookies.has("kv_creator") || req.cookies.has("kv_session") ? NextResponse.next() : new NextResponse(null, { status: 401 });
  if (!req.cookies.has("kv_session")) {
    // Signed out: a brand's or an agency's pages lead to their own sign-in, everything else to the public one (which never shows the team's).
    const url = new URL(pathname.startsWith("/portal") ? "/portal/login" : /^\/agency(\/|$)/.test(pathname) ? "/agency/login" : "/login", req.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)"],
};
