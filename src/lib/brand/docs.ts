import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";

const A = schema.brandAssets;

export type BrandDoc = { id: string; name: string; mime: string; size: number; at: Date; note: string | null };

/** A file the browser already put in storage. The row points at it and keeps no bytes. */
export async function saveStoredDoc(v: { id: string; brandId: string; name: string; mime: string; size: number; stored: string; createdBy: string }): Promise<void> {
  await db.insert(A).values({
    id: v.id, brandId: v.brandId, kind: "doc", name: v.name, mime: v.mime, size: v.size,
    data: Buffer.alloc(0), meta: { stored: v.stored }, createdBy: v.createdBy,
  });
}

/** Files saved under Brand · Docs. The bytes stay in storage; this list is only the names. */
export async function listDocs(brandId: string): Promise<BrandDoc[]> {
  return db.select({
    id: A.id, name: A.name, mime: A.mime, size: A.size, at: A.createdAt,
    note: sql<string | null>`${A.meta}->>'note'`,
  }).from(A).where(and(eq(A.brandId, brandId), eq(A.kind, "doc"))).orderBy(desc(A.createdAt));
}
