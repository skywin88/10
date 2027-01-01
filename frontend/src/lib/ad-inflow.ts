import type { AdItem } from "@/lib/ad-runtime";

export interface PopupTriggerDescriptor {
  selector: string;
  label: string;
}

const LAST_ROOM_PATH_KEY = "rapphim.lastRoomPath";

/** Tao selector CSS ngan gon, on dinh de luu lai nut kich hoat popup khi giu chuot 3 giay. */
export function buildPopupTriggerDescriptor(rawEl: HTMLElement | null): PopupTriggerDescriptor | null {
  if (!rawEl) return null;
  const el = (rawEl.closest("button, a, [role='button'], [data-ad-trigger]") as HTMLElement | null) ?? rawEl;
  const tag = el.tagName.toLowerCase();
  const explicit = el.getAttribute("data-ad-trigger")?.trim();
  const id = el.id?.trim();
  const aria = el.getAttribute("aria-label")?.trim();
  const href = el.getAttribute("href")?.trim();
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48);

  let selector = "";
  if (explicit) {
    selector = `[data-ad-trigger="${CSS.escape(explicit)}"]`;
  } else if (id && !/^\d/.test(id)) {
    selector = `#${CSS.escape(id)}`;
  } else if (href && href.startsWith("/") && href.length <= 120) {
    selector = `${tag}[href^="${CSS.escape(href.split("?")[0])}"]`;
  } else if (aria) {
    selector = `${tag}[aria-label="${CSS.escape(aria)}"]`;
  } else if (text) {
    selector = `${tag}[data-ad-label="${CSS.escape(text.toLowerCase())}"]`;
  } else {
    selector = tag;
  }

  const label = aria || text || (href ? `Liên kết ${href}` : tag.toUpperCase());
  return { selector, label };
}

/** Kiem tra phan tu vua bam co khop voi triggerSelector da luu trong Admin khong. */
export function matchesPopupTriggerSelector(el: HTMLElement, rawSelector: string): boolean {
  const selector = rawSelector.trim();
  if (!selector) return false;
  if (selector.includes("data-ad-label=")) {
    const match = selector.match(/^([a-z0-9]+)\[data-ad-label="(.+)"\]$/i);
    if (!match) return false;
    const expectedTag = match[1].toLowerCase();
    const expectedText = match[2].replace(/\\(.)/g, "$1").toLowerCase();
    const hit = el.closest(expectedTag) as HTMLElement | null;
    if (!hit) return false;
    const actual = (hit.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    return actual.includes(expectedText);
  }
  try {
    return Boolean(el.closest(selector));
  } catch {
    return false;
  }
}

export function sanitizeAdTargetUrl(raw: string | null | undefined): string | null {
  const val = (raw ?? "").trim();
  if (!val) return null;
  if (val.startsWith("/") && !val.startsWith("//")) return val;
  try {
    const parsed = new URL(val);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Mo dich quang cao trong tab moi de nguoi dung khong bao gio mat trang phim / phong xem chung. */
export function openAdTargetInNewTab(ad: AdItem): boolean {
  const safeUrl = sanitizeAdTargetUrl(ad.targetUrl);
  if (!safeUrl || typeof window === "undefined") return false;
  const opened = window.open(safeUrl, "_blank", "noopener,noreferrer");
  return Boolean(opened);
}

export function rememberLastWatchRoom(path: string): void {
  try {
    sessionStorage.setItem(LAST_ROOM_PATH_KEY, path);
  } catch {
    // Bo qua neu sessionStorage bi chan.
  }
}
