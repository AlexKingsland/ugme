/**
 * Entry point for the storefront bundle (window.UgmeCanvas).
 *
 *   UgmeCanvas.mount(el, options?) → unmount()
 *
 * Options default to the element's data attributes, which the theme block sets:
 *   data-endpoint="/apps/social-wall/canvas"  data-wall="<wall campaign id>"  data-product="123"
 *   data-share-url="…"  data-show-products="true"  data-font-source="default" | "theme"
 *   data-background="#ffffff"  data-design-mode="true"  data-density="7"  data-min-posts="5"
 * (Older blocks may still carry data-share / data-share-label / data-show-hint / data-below-min;
 *  they're still honored, but the block no longer offers them.)
 */
import { createRoot } from "react-dom/client";
import { UgmeCanvasApp } from "./app";
import { injectStyles } from "./styles";
import type { CanvasOptions } from "./types";

export type { CanvasOptions, MediaItem } from "./types";

function optionsFromDataset(el: HTMLElement): CanvasOptions {
  const d = el.dataset;
  return {
    endpoint: d.endpoint || "/apps/social-wall/canvas",
    campaigns: (d.campaigns || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    wall: d.wall || undefined,
    product: d.product || undefined,
    share: d.share !== "false" && !!d.shareUrl,
    // "Share yours" was the old default label; blocks that still carry it get the new one
    shareLabel: d.shareLabel && d.shareLabel !== "Share yours" ? d.shareLabel : "Get featured",
    shareUrl: d.shareUrl || undefined,
    showProducts: d.showProducts !== "false",
    background: d.background || undefined,
    showHint: d.showHint !== "false",
    designMode: d.designMode === "true",
    density: d.density ? Number(d.density) : undefined,
    minPosts: d.minPosts ? Math.max(0, Number(d.minPosts) || 0) : 0,
    belowMin: d.belowMin === "hide" ? "hide" : "banner",
    bannerText: d.bannerText || undefined,
    productTitle: d.productTitle || undefined,
    centerHeading: d.centerHeading || undefined,
    centerSubtext: d.centerSubtext || undefined,
    centerColor: d.centerColor || undefined,
    centerBackdrop: d.centerBackdrop !== "false",
    fontSource: d.fontSource === "theme" ? "theme" : "default",
  };
}

const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

function themeFont(el: HTMLElement): string {
  try {
    const f = getComputedStyle(el.parentElement || document.body).fontFamily;
    return f && f.trim() ? f : SYSTEM_FONT;
  } catch {
    return SYSTEM_FONT;
  }
}

const mounted = new WeakMap<HTMLElement, () => void>();

export function mount(el: HTMLElement, options: CanvasOptions = {}): () => void {
  mounted.get(el)?.();
  injectStyles();
  const opts = { ...optionsFromDataset(el), ...options };
  el.classList.add("ugme-canvas");
  if (!el.hasAttribute("tabindex")) el.tabIndex = 0;
  // The wall's font: "Default" = the device's system font; "Match my theme" = whatever font the
  // theme gives the block's surroundings (read from the parent — .ugme-canvas sets its own).
  // Set explicitly either way: the post viewer renders under <body>, so it can't inherit it.
  if (!opts.font) opts.font = opts.fontSource === "theme" ? themeFont(el) : SYSTEM_FONT;
  el.style.setProperty("--ugme-font", opts.font);
  if (opts.background) el.style.setProperty("--ugme-canvas-bg", opts.background);
  const root = createRoot(el);
  root.render(<UgmeCanvasApp options={opts} root={el} />);
  const unmount = () => {
    mounted.delete(el);
    root.unmount();
    el.classList.remove("ugme-canvas", "ugme-canvas--full");
  };
  mounted.set(el, unmount);
  return unmount;
}
