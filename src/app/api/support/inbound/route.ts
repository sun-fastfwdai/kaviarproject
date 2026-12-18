import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { receiveCustomerMail } from "@/lib/support/inbox";

/** A customer email for one brand. AI replies when Customer Service is set to answer. */
export async function POST(req: Request) {
  const secret = (process.env.SUPPORT_INBOUND_SECRET ?? "").trim();
  if (!secret || req.headers.get("x-kaviar-support") !== secret) return Response.json({ error: "Not allowed" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { slug?: string; email?: string; name?: string; subject?: string; text?: string } | null;
  const slug = String(body?.slug ?? "").trim();
  const [brand] = slug ? await db.select({ id: schema.brands.id }).from(schema.brands).where(eq(schema.brands.slug, slug)).limit(1) : [];
  if (!brand) return Response.json({ error: "Unknown brand" }, { status: 404 });
  const result = await receiveCustomerMail(brand.id, { email: String(body?.email ?? ""), name: body?.name, subject: body?.subject, body: String(body?.text ?? "") });
  if (result.error && !result.thread.id) return Response.json({ error: result.error }, { status: 400 });
  return Response.json({ id: result.thread.id, status: result.thread.status, sent: result.sent, ...(result.error ? { error: result.error } : {}) });
}
