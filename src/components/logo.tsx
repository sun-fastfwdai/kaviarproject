/**
 * Kaviar's logo. The mark — a circle and a half circle whose flat side sits just inside it — is drawn, so it is sharp at any size and
 * takes the colour of the text around it (white in the dark sidebar, ink on light pages). The full logo is the brand's own artwork,
 * used as a mask so its lettering stays exact and it too takes any colour.
 */
export function KaviarMark({ size = 20, color = "currentColor", title }: { size?: number; color?: string; title?: string }) {
  return (
    <svg width={size * 1.47} height={size} viewBox="0 0 294 200" fill={color} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} style={{ flexShrink: 0, display: "block" }}>
      <circle cx="100" cy="100" r="100" />
      <path d="M193.5 0a100 100 0 0 1 0 200z" />
    </svg>
  );
}

const RATIO = 1160 / 219; // public/brand/kaviar-logo.png, cropped to its ink
export function KaviarLogo({ height = 18, color = "currentColor" }: { height?: number; color?: string }) {
  const mask = "url(/brand/kaviar-logo.png) center / contain no-repeat";
  return <span role="img" aria-label="Kaviar" style={{ display: "block", flexShrink: 0, width: Math.round(height * RATIO), height, background: color, WebkitMask: mask, mask }} />;
}
