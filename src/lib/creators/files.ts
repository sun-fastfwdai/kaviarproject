import "server-only";

/**
 * Creator uploads are videos — far bigger than a request to Kaviar may be. The browser sends the file straight to storage with a
 * one-time upload link made here; Kaviar keeps only where it is. Without storage keys (local development) the bytes go in the row.
 */
const BUCKET = "assets";
const storage = () => {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, ""), key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
};
export const uploadsDirect = () => Boolean(storage());

async function sb(path: string, init: RequestInit = {}) {
  const s = storage();
  if (!s) throw new Error("Storage isn’t configured.");
  const headers = new Headers(init.headers);
  headers.set("apikey", s.key);
  if (!s.key.startsWith("sb_")) headers.set("Authorization", `Bearer ${s.key}`);
  return fetch(`${s.url}/storage/v1/${path}`, { ...init, headers, cache: "no-store" });
}

/** A link the browser can PUT one file to, good for two hours. */
export async function uploadLink(path: string): Promise<string> {
  const s = storage()!;
  const r = await sb(`object/upload/sign/${BUCKET}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  if (!r.ok) throw new Error(`upload link ${r.status}: ${(await r.text()).slice(0, 120)}`);
  const { url } = (await r.json()) as { url: string };
  return `${s.url}/storage/v1${url}`;
}

/** How big the stored file is, or null when it never arrived. */
export async function storedSize(path: string): Promise<number | null> {
  const r = await sb(`object/authenticated/${BUCKET}/${path}`, { method: "HEAD" });
  if (!r.ok) return null;
  const n = Number(r.headers.get("content-length"));
  return Number.isFinite(n) ? n : null;
}

/** A link that plays the stored file for an hour. */
export async function viewLink(path: string): Promise<string> {
  const s = storage()!;
  const r = await sb(`object/sign/${BUCKET}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 }) });
  if (!r.ok) throw new Error(`sign ${r.status}`);
  const { signedURL } = (await r.json()) as { signedURL: string };
  return `${s.url}/storage/v1${signedURL}`;
}

/** Take a stored file away. */
export async function removeStored(path: string): Promise<void> {
  if (!storage()) return;
  await sb(`object/${BUCKET}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: [path] }) }).catch(() => undefined);
}

/** A second copy of a stored file, at another path. */
export async function copyStored(from: string, to: string): Promise<boolean> {
  const r = await sb("object/copy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bucketId: BUCKET, sourceKey: from, destinationKey: to }) });
  return r.ok;
}
