"use client";
/**
 * The one place agents' progress and their results show: a stack at the bottom right of the screen. The agent dock, a screen's own
 * progress (Working) and short notices all go in it, so they never cover each other or the canvas tools at the bottom centre.
 */
export function dockRoot(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  let el = document.getElementById("kv-dock");
  if (!el) {
    el = document.createElement("div");
    el.id = "kv-dock";
    el.className = "kv-dock";
    document.body.appendChild(el);
  }
  return el;
}
