import { NextResponse, type NextRequest } from "next/server";
import { teamDoor } from "@/lib/door";
import { localInfraEnabled } from "@/lib/localInfra";

const PUBLIC = [/^\/$/, /^\/ko(\/|$)/, /^\/for\//, /^\/(ugc|online-retail|robots\.txt|sitemap\.xml)$/, /^\/login/, /^\/signup/, /^\/portal\/(login|join)(\/|$)/, /^\/agency\/(login|join)(\/|$)/, /^\/creator\/(login|join)(\/|$)/, /^\/privacy$/, /^\/f\/c\//, /^\/api\/f\/c\//, /^\/api\/shopify\/webhooks/, /^\/api\/shopify\/(install|callback)$/, /^\/api\/cron\//, /^\/api\/internal\//, /^\/api\/mail\/gmail-push$/, /^\/api\/auth\/oauth\/google(\/|$)/, /^\/api\/access\/approve$/, /^\/api\/amazon\/(callback|login|connect)$/, /^\/api\/amazon\/ads\/(callback|connect)$/, /^\/api\/tiktok\/shop\/callback$/, /^\/api\/integrations\/commerce\/tiktok-shop\/callback$/, /^\/u\//, /^\/api\/u\//, /^\/api\/mail\/resend$/];

/**
 * Optimistic gate only: real checks happen next to the data (requireMember). Shopify's install and its return are open because an
 * install from the Shopify App Store reaches them before anyone is signed in; each route checks Shopify's signature itself.
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  // A first visit from a browser set to Korean opens the Korean home page. After that the visitor's own choice (the language switch) holds.
  if (pathname === "/" && !req.cookies.has("kv_lang") && /^ko\b/i.test(req.headers.get("accept-language") ?? "")) return NextResponse.redirect(new URL("/ko", req.url));
  // Brand view is the brand portal. The old /brands/…/retail addresses open that same screen.
  const retail = pathname.match(/^\/brands\/([^/]+)\/retail(\/.*)?$/);
  if (retail) {
    const rest = retail[2] ?? "";
    const moved: Record<string, string> = { "": "/online-retail", "/profile": "/profile", "/linesheet": "/linesheet", "/inventory": "/inventory", "/billing": "/billing", "/analytics": "/analytics" };
    return NextResponse.redirect(new URL(`/portal/${retail[1]}${moved[rest] ?? `/online-retail${rest}`}${search}`, req.url));
  }
  if (PUBLIC.some((r) => r.test(pathname)) || pathname === teamDoor()) return NextResponse.next();
  if (localInfraEnabled() && /^\/api\/dev\/mail\/(reply|drain)$/.test(pathname)) return NextResponse.next();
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
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)"],
};
