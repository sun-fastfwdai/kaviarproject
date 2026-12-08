import { Icon } from "@/components/icon";
import { platformOf, type Platform } from "@/lib/portal/socials";

// Each network's own colour, so a profile reads at a glance; the mark itself is white (dark on Snapchat's yellow).
const BG: Partial<Record<Platform, string>> = {
  instagram: "radial-gradient(circle at 30% 107%, #FDF497 0%, #FD5949 45%, #D6249F 60%, #285AEB 90%)",
  facebook: "#1877F2", youtube: "#FF0000", tiktok: "#111111", pinterest: "#E60023", x: "#111111", linkedin: "#0A66C2",
  threads: "#111111", snapchat: "#FFFC00", amazon: "#232F3E", reddit: "#FF4500",
};

/** A social network's logo in its own colour, on a rounded tile. */
export function SocialMark({ platform, size = 28 }: { platform: Platform; size?: number }) {
  const p = platformOf(platform);
  return (
    <span aria-label={p.name} style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), background: BG[platform] ?? "var(--ink)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <Icon name={p.icon} size={Math.round(size * 0.6)} weight="fill" color={platform === "snapchat" ? "#111" : "#fff"} />
    </span>
  );
}
