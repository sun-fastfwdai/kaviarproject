import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db";
import { putFile, readAssets, signedLink, storageOn } from "../assets/storage";
import { hfUpload } from "./higgsfield";

/**
 * Creatomate (creatomate.com): renders an ad in other shapes and as a short video, and lends its editor for the brand's final touch.
 * The API key stays on the server; the editor's public token may be shown in the browser (it can show, never render). Renders are
 * asynchronous: start one, then ask for it until it has succeeded or failed.
 */
const pick = (names: string[]) => names.map((n) => process.env[n]?.trim()).find((v) => v) ?? null;
export const ctKey = () => pick(["CREATOMATE_API_KEY", "CREATOMATE_KEY", "CREATOMATE_API", "CREATOMATE_API_TOKEN", "CREATOMATE_SECRET_KEY"]);
export const ctToken = () => pick(["CREATOMATE_PUBLIC_TOKEN", "NEXT_PUBLIC_CREATOMATE_PUBLIC_TOKEN", "CREATOMATE_PUBLIC_KEY", "CREATOMATE_PUBLIC", "CREATOMATE_TOKEN"]);
export const ctReady = () => Boolean(ctKey());

const API = "https://api.creatomate.com/v2";
export type CtRender = { id: string; status: string; url?: string | null; snapshot_url?: string | null; error_message?: string | null; width?: number; height?: number; duration?: number };

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const key = ctKey();
  if (!key) throw new Error("Creatomate isn’t connected.");
  return fetch(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
}
const said = async (r: Response) => { const t = await r.text().catch(() => ""); try { const j = JSON.parse(t) as { message?: string; hint?: string }; return j.message ?? j.hint ?? t.slice(0, 200); } catch { return t.slice(0, 200) || `Creatomate said ${r.status}`; } };

/** Start a render from RenderScript. Creatomate takes the script as the body; a script from its editor is also accepted wrapped in `source`. */
export async function ctRender(script: Record<string, unknown>, metadata?: Record<string, unknown>): Promise<{ render?: CtRender; error?: string }> {
  const meta = metadata ? { metadata: JSON.stringify(metadata).slice(0, 1000) } : {};
  let r = await call("/renders", { method: "POST", body: JSON.stringify({ ...script, ...meta }) });
  if (r.status === 400 || r.status === 422) r = await call("/renders", { method: "POST", body: JSON.stringify({ source: script, ...meta }) });
  if (!r.ok) return { error: `Creatomate: ${await said(r)}` };
  const j = (await r.json()) as CtRender | CtRender[];
  const render = Array.isArray(j) ? j[0] : j;
  return render?.id ? { render } : { error: "Creatomate didn’t start the render." };
}
export async function ctGet(id: string): Promise<CtRender | { error: string }> {
  if (!/^[0-9a-f-]{20,}$/i.test(id)) return { error: "Unknown render." };
  const r = await call(`/renders/${id}`);
  return r.ok ? ((await r.json()) as CtRender) : { error: `Creatomate: ${await said(r)}` };
}

/**
 * A link Creatomate (its servers, and its editor in the brand's browser) can open for a picture an ad uses. A stored file is shared as a
 * signed link that lasts an hour; nothing is made public for longer.
 */
export async function publicPicture(brandId: string, src: string | null): Promise<string | null> {
  if (!src) return null;
  if (/^https:\/\//.test(src)) return src;
  const id = /^\/api\/assets\/([0-9a-f-]{36})/.exec(src)?.[1];
  if (!id) return null;
  const [row] = await db.select({ meta: schema.brandAssets.meta }).from(schema.brandAssets).where(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brandId))).limit(1);
  if (!row) return null;
  if (row.meta.stored && storageOn()) return signedLink(row.meta.stored).catch(() => null);
  const [a] = await readAssets(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brandId)), 1);
  if (!a) return null;
  if (storageOn()) { const path = `${brandId}/share-${id}`; await putFile(path, a.mime, a.data); return signedLink(path).catch(() => null); }
  return hfUpload(a.data, a.mime).catch(() => null);
}
