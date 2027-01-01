"use client";

import { useEffect, useState, type CSSProperties } from "react";

/**
 * Dong bo chieu cao khung chat di dong theo visualViewport (ban phim ao iOS/Android)
 * va gan class html.mobile-chat-open de an thanh dieu huong duoi khi mo chat (<1024px).
 */
export function useMobileChatViewport(active: boolean): CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = document.documentElement;
    const vv = window.visualViewport;

    const sync = () => {
      const isMobile = window.innerWidth < 1024;
      const locked = active && isMobile;
      root.classList.toggle("mobile-chat-open", locked);
      if (!locked || !vv) {
        setBox(null);
        return;
      }
      setBox({
        top: Math.max(0, Math.round(vv.offsetTop)),
        height: Math.max(240, Math.round(vv.height)),
      });
    };

    sync();
    window.addEventListener("resize", sync);
    vv?.addEventListener("resize", sync);
    vv?.addEventListener("scroll", sync);
    return () => {
      root.classList.remove("mobile-chat-open");
      window.removeEventListener("resize", sync);
      vv?.removeEventListener("resize", sync);
      vv?.removeEventListener("scroll", sync);
    };
  }, [active]);

  if (!active || !box) return undefined;
  return {
    "--tg-vv-top": `${box.top}px`,
    "--tg-vv-height": `${box.height}px`,
  } as CSSProperties;
}
