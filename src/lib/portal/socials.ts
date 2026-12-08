import type { IconName } from "@/components/icon";

/** Social profiles a brand adds in the portal: the platform is known from the link alone, so its icon shows as the brand types. */
export type Platform = "instagram" | "tiktok" | "youtube" | "facebook" | "pinterest" | "x" | "linkedin" | "threads" | "snapchat" | "amazon" | "reddit" | "discord" | "twitch" | "spotify" | "whatsapp" | "other";

export const PLATFORMS: { key: Platform; name: string; icon: IconName; host: RegExp }[] = [
  { key: "instagram", name: "Instagram", icon: "instagram", host: /(^|\.)instagram\.com$|(^|\.)instagr\.am$/ },
  { key: "tiktok", name: "TikTok", icon: "tiktok", host: /(^|\.)tiktok\.com$/ },
  { key: "youtube", name: "YouTube", icon: "youtube", host: /(^|\.)youtube\.com$|(^|\.)youtu\.be$/ },
  { key: "facebook", name: "Facebook", icon: "facebook", host: /(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)fb\.me$/ },
  { key: "pinterest", name: "Pinterest", icon: "pinterest", host: /(^|\.)pinterest\.[a-z.]+$|(^|\.)pin\.it$/ },
  { key: "x", name: "X", icon: "x-logo", host: /(^|\.)x\.com$|(^|\.)twitter\.com$/ },
  { key: "linkedin", name: "LinkedIn", icon: "linkedin", host: /(^|\.)linkedin\.com$/ },
  { key: "threads", name: "Threads", icon: "threads", host: /(^|\.)threads\.(net|com)$/ },
  { key: "snapchat", name: "Snapchat", icon: "snapchat", host: /(^|\.)snapchat\.com$/ },
  { key: "amazon", name: "Amazon", icon: "amazon", host: /(^|\.)amazon\.[a-z.]+$|(^|\.)amzn\.to$/ },
  { key: "reddit", name: "Reddit", icon: "reddit", host: /(^|\.)reddit\.com$/ },
  { key: "discord", name: "Discord", icon: "discord", host: /(^|\.)discord\.(gg|com)$/ },
  { key: "twitch", name: "Twitch", icon: "twitch", host: /(^|\.)twitch\.tv$/ },
  { key: "spotify", name: "Spotify", icon: "spotify", host: /(^|\.)spotify\.com$/ },
  { key: "whatsapp", name: "WhatsApp", icon: "whatsapp", host: /(^|\.)whatsapp\.com$|(^|\.)wa\.me$/ },
];
export const OTHER = { key: "other" as const, name: "Link", icon: "link" as IconName };
export const platformOf = (key: Platform) => PLATFORMS.find((p) => p.key === key) ?? OTHER;

/** What a link points at: the platform, a clean URL and the handle. Null when it isn't a link. */
export function detect(input: string): { platform: Platform; url: string; handle: string | null } | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  if (!/\.[a-z]{2,}$/i.test(u.hostname)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|vm)\./, "");
  const p = PLATFORMS.find((x) => x.host.test(host));
  const seg = u.pathname.split("/").filter(Boolean);
  const skip = /^(channel|c|user|in|company|pages|stores|r|u|user|profile|people|artist|show)$/i;
  const first = seg.find((s) => !skip.test(s)) ?? null;
  // facebook.com/profile.php?id=… and youtube.com/channel/UC… have no readable handle; the id stays in the link.
  const fbId = /facebook/.test(host) && /^\/profile\.php$/i.test(u.pathname) ? u.searchParams.get("id") : null;
  const channel = seg[0]?.toLowerCase() === "channel";
  const handle = p && first && !fbId && !channel && !/\.php$/i.test(first) ? `@${decodeURIComponent(first).replace(/^@/, "")}` : null;
  u.hash = ""; if (p) u.search = fbId ? `?id=${encodeURIComponent(fbId)}` : "";
  return { platform: p?.key ?? "other", url: `https://${host}${u.pathname.replace(/\/$/, "")}${u.search}`, handle };
}

export type SocialRead = {
  name: string | null; followers: number | null; posts: number | null; bio: string | null; themes: string[];
  audience: { who: string; interests: string[] } | null; // Kaviar AI's read of who follows, from the posts — not a measurement
  at: string;
};
export type Social = { platform: Platform; url: string; handle: string | null; at: string; by: string | null; status: "reading" | "read" | "blocked" | "other"; read: SocialRead | null };

export const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** A handle worth showing: a YouTube channel id or Facebook's profile.php isn't a name, so the platform's name shows instead. */
export const shownHandle = (h: string | null) => (h && !/^@(UC[\w-]{20,}|profile\.php)$/i.test(h) ? h : null);
