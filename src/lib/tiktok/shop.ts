import "server-only";
import { createHmac } from "node:crypto";
import { env } from "@/lib/env";

/** TikTok Shop seller consent. The shop cipher is read after the seller approves the app. */

const API = "https://open-api.tiktokglobalshop.com";

export function tiktokShopAuthUrl(region: string, state: string): string {
  const host = region.toUpperCase() === "US" ? "https://services.us.tiktokshop.com" : "https://services.tiktokshop.com";
  const params = new URLSearchParams({ service_id: env.tiktokShop().serviceId, state });
  return `${host}/open/authorize?${params.toString()}`;
}

function sign(path: string, params: Record<string, string>, body: string, secret: string): string {
  const canonical = Object.keys(params).filter((key) => key !== "sign" && key !== "access_token").sort().map((key) => `${key}${params[key]}`).join("");
  return createHmac("sha256", secret).update(`${secret}${path}${canonical}${body}${secret}`).digest("hex");
}

export type TikTokToken = {
  accessToken: string; refreshToken: string; expiresAt: Date; refreshExpiresAt: Date | null; sellerName: string | null; scopes: string[];
};

function expireAt(raw: number | undefined): Date {
  if (!raw || !Number.isFinite(raw) || raw <= 0) throw new Error("TikTok token expiry is missing");
  return new Date(raw > 1_000_000_000 ? raw * 1000 : Date.now() + raw * 1000);
}

async function tokenCall(path: string, params: Record<string, string>): Promise<TikTokToken> {
  const url = new URL(`https://auth.tiktok-shops.com${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15000), redirect: "error" });
  const data = (await res.json().catch(() => ({}))) as { code?: number; data?: { access_token?: string; refresh_token?: string; access_token_expire_in?: number; refresh_token_expire_in?: number; seller_name?: string; user_type?: number; granted_scopes?: string[] } };
  if (!res.ok || data.code !== 0 || !data.data?.access_token || !data.data.refresh_token) throw new Error(`TikTok Shop token exchange failed (HTTP ${res.status}, code ${data.code ?? "unknown"})`);
  if (data.data.user_type !== undefined && data.data.user_type !== 0) throw new Error("TikTok Shop requires a seller token");
  return {
    accessToken: data.data.access_token, refreshToken: data.data.refresh_token, expiresAt: expireAt(data.data.access_token_expire_in),
    refreshExpiresAt: data.data.refresh_token_expire_in ? expireAt(data.data.refresh_token_expire_in) : null,
    sellerName: data.data.seller_name ?? null, scopes: data.data.granted_scopes ?? [],
  };
}

export function exchangeTikTokShopCode(code: string): Promise<TikTokToken> {
  const app = env.tiktokShop();
  return tokenCall("/api/v2/token/get", { app_key: app.appKey, app_secret: app.appSecret, auth_code: code, grant_type: "authorized_code" });
}

export type TikTokShop = { id: string; name: string; region: string; cipher: string };

export async function tiktokAuthorizedShops(token: string): Promise<TikTokShop[]> {
  const app = env.tiktokShop();
  const path = "/authorization/202309/shops";
  const params: Record<string, string> = { app_key: app.appKey, timestamp: String(Math.floor(Date.now() / 1000)) };
  params.sign = sign(path, params, "", app.appSecret);
  const url = new URL(path, API);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const res = await fetch(url, { headers: { accept: "application/json", "x-tts-access-token": token }, signal: AbortSignal.timeout(15000), redirect: "error" });
  const data = (await res.json().catch(() => ({}))) as { code?: number; data?: { shops?: { id?: string; name?: string; region?: string; cipher?: string }[] } };
  if (!res.ok || data.code !== 0) throw new Error(`TikTok Shop API failed (HTTP ${res.status}, code ${data.code ?? "unknown"})`);
  return (data.data?.shops ?? []).filter((shop) => shop.id && shop.cipher).map((shop) => ({ id: shop.id as string, name: shop.name || (shop.id as string), region: shop.region || "", cipher: shop.cipher as string }));
}
