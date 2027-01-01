"use client";

import { RotateCw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { useOptionalSiteRuntime } from "@/components/ads/SiteRuntimeProvider";
import { useViewerSession } from "@/components/auth/ViewerSessionProvider";

const DETECT_DELAY_MS = 400;

/**
 * Kiem tra trinh chan quang cao kieu fail-open bang phan tu moi (bait).
 * Khong chan khi tab an, mang cham, tai khoan mien quang cao hoac xay ra loi runtime.
 */
export function AdblockNotice() {
  const runtime = useOptionalSiteRuntime();
  const viewer = useViewerSession();
  const [blocked, setBlocked] = useState(false);

  const isExemptUser =
    viewer.mode === "user" && (viewer.vipActive || viewer.communityRole === "mod");
  const shouldDetect = Boolean(
    runtime && runtime.adsEnabled && runtime.adsConfig.masterEnabled && !isExemptUser,
  );

  useEffect(() => {
    if (!shouldDetect || typeof window === "undefined" || typeof document === "undefined") return;

    const bait = document.createElement("div");
    bait.className = "adsbox ad-banner pub_300x250";
    bait.setAttribute("aria-hidden", "true");
    bait.style.position = "fixed";
    bait.style.left = "-9999px";
    bait.style.top = "-9999px";
    bait.style.width = "1px";
    bait.style.height = "1px";
    bait.style.pointerEvents = "none";
    document.body.appendChild(bait);

    const timer = window.setTimeout(() => {
      try {
        if (document.visibilityState === "visible") {
          const style = window.getComputedStyle(bait);
          const hidden =
            !bait.isConnected ||
            bait.offsetHeight === 0 ||
            style.display === "none" ||
            style.visibility === "hidden" ||
            style.opacity === "0";
          if (hidden) {
            setBlocked(true);
          }
        }
      } catch {
        // Fail-open neu khong doc duoc computed style.
      } finally {
        bait.remove();
      }
    }, DETECT_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      bait.remove();
    };
  }, [shouldDetect]);

  if (!shouldDetect || !blocked) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="adblock-notice-title"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-surface p-6 text-center shadow-2xl">
        <span className="mx-auto grid size-12 place-items-center rounded-2xl border border-amber-500/40 bg-amber-500/15 text-amber-400">
          <ShieldAlert className="size-6" aria-hidden="true" />
        </span>
        <p id="adblock-notice-title" className="text-sm leading-relaxed font-medium text-fg">
          Phát hiện trình chặn quảng cáo. Vui lòng tắt chặn quảng cáo và tải lại trang để tiếp tục xem.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-full bg-brand px-5 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-110 active:scale-[0.96] motion-reduce:transition-none"
        >
          <RotateCw className="size-3.5" aria-hidden="true" />
          <span>Tải lại trang</span>
        </button>
      </div>
    </div>
  );
}
