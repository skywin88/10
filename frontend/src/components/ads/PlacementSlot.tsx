"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import {
  AdBox,
  floatingAnchorStyle,
  ModalAdOverlay,
  SkinTakeoverPair,
} from "@/components/ads/AdOverlayChrome";
import { CreativeRenderer } from "@/components/ads/CreativeRenderer";
import {
  useSiteRuntime,
  type AdItem,
  type AdPlacementType,
} from "@/components/ads/SiteRuntimeProvider";
import { CloseIcon } from "@/components/ui/icons";
import { isAdminPagePath } from "@/lib/admin-auth";

export type SlotPlacementType = AdPlacementType;

// Theo doi quyen so huu banner catfish co dinh de tranh render trung lap giua GlobalLayoutChrome va PlacementSlot.
let globalCatfishOwners = 0;
const catfishOwnerListeners = new Set<() => void>();

function notifyCatfishOwners() {
  catfishOwnerListeners.forEach((listener) => listener());
}

function subscribeCatfishOwner(listener: () => void): () => void {
  catfishOwnerListeners.add(listener);
  return () => {
    catfishOwnerListeners.delete(listener);
  };
}

function getCatfishOwnedSnapshot(): boolean {
  return globalCatfishOwners > 0;
}

function getCatfishServerSnapshot(): boolean {
  return false;
}

type AdItemLayoutExtras = {
  positionMode?: "slot" | "free" | null;
  xPct?: number | null;
  yPct?: number | null;
  objectFit?: "cover" | "contain" | "fill" | null;
};

function isFreePositionAd(ad: AdItem): boolean {
  return (ad as AdItem & AdItemLayoutExtras).positionMode === "free";
}

function clampPct(value: number | null | undefined, fallback = 50): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, value));
}

function getExplicitSizeFlags(
  ad: AdItem,
  isMobile: boolean,
): { hasWidth: boolean; hasHeight: boolean } {
  const rawWidth = isMobile && ad.mobileWidthPx ? ad.mobileWidthPx : ad.widthPx;
  const rawHeight = isMobile && ad.mobileHeightPx ? ad.mobileHeightPx : ad.heightPx;
  return {
    hasWidth: typeof rawWidth === "number" && Number.isFinite(rawWidth) && rawWidth > 0,
    hasHeight: typeof rawHeight === "number" && Number.isFinite(rawHeight) && rawHeight > 0,
  };
}

// Truyen 100% cho CreativeRenderer khi khung ngoai da ap kich thuoc de tranh nhan doi don vi %.
function fillParentAd(ad: AdItem, hasWidth: boolean, hasHeight: boolean): AdItem {
  return {
    ...ad,
    widthPx: hasWidth ? 100 : null,
    widthUnit: hasWidth ? "%" : null,
    mobileWidthPx: hasWidth ? 100 : null,
    mobileWidthUnit: hasWidth ? "%" : null,
    heightPx: hasHeight ? 100 : null,
    heightUnit: hasHeight ? "%" : null,
    mobileHeightPx: hasHeight ? 100 : null,
    mobileHeightUnit: hasHeight ? "%" : null,
  };
}

function resolveOverrideStyle(
  ad: AdItem,
  isMobile: boolean,
  fallbackStyle?: CSSProperties,
): CSSProperties | undefined {
  const rawWidth = isMobile && ad.mobileWidthPx ? ad.mobileWidthPx : ad.widthPx;
  const rawHeight = isMobile && ad.mobileHeightPx ? ad.mobileHeightPx : ad.heightPx;
  const widthUnit = (isMobile ? ad.mobileWidthUnit : ad.widthUnit) ?? "px";
  const heightUnit = (isMobile ? ad.mobileHeightUnit : ad.heightUnit) ?? "px";

  const next: CSSProperties = { ...(fallbackStyle ?? {}) };
  if (typeof rawWidth === "number" && Number.isFinite(rawWidth) && rawWidth > 0) {
    next.width = widthUnit === "%" ? `${Math.min(100, rawWidth)}%` : `${rawWidth}px`;
    next.maxWidth = "100%";
  }
  if (typeof rawHeight === "number" && Number.isFinite(rawHeight) && rawHeight > 0) {
    next.height = heightUnit === "%" ? `${Math.min(100, rawHeight)}%` : `${rawHeight}px`;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function CatfishStickyBanner({
  ad,
  isMobile,
  onDismiss,
  onTrack,
}: {
  ad: AdItem;
  isMobile: boolean;
  onDismiss: (ad: AdItem) => void;
  onTrack: (adId: string, evt: "impression" | "click") => void;
}) {
  const handleClose = useCallback(() => {
    onDismiss(ad);
  }, [ad, onDismiss]);

  const handleTrack = useCallback(
    (evt: "impression" | "click") => onTrack(ad.id, evt),
    [ad.id, onTrack],
  );

  const { hasWidth, hasHeight } = getExplicitSizeFlags(ad, isMobile);
  const boxStyle = resolveOverrideStyle(ad, isMobile, {
    width: "min(100%, 728px)",
    maxWidth: "100%",
  });
  const innerAd = fillParentAd(ad, hasWidth, hasHeight);

  return (
    <div
      data-no-popunder="true"
      data-catfish-slot="true"
      style={{
        zIndex: ad.zIndex ?? 45,
        paddingBottom: "max(6px, env(safe-area-inset-bottom))",
      }}
      className="pointer-events-none fixed inset-x-0 bottom-0 flex justify-center px-2 md:left-[72px]"
    >
      <div
        style={boxStyle}
        className={`pointer-events-auto relative mx-auto flex max-h-[75vh] max-w-full items-center justify-center overflow-hidden rounded-t-xl border border-b-0 border-border/70 bg-surface/95 shadow-2xl backdrop-blur-md ${
          hasWidth ? "[&>*]:w-full" : ""
        } ${hasHeight ? "[&>*]:h-full" : ""}`}
      >
        <CreativeRenderer
          ad={innerAd}
          isMobile={isMobile}
          compact
          onClick={() => handleTrack("click")}
        />
        <button
          type="button"
          onClick={handleClose}
          aria-label="Đóng quảng cáo"
          title="Đóng quảng cáo"
          className="absolute right-1.5 top-1.5 z-20 grid size-6 place-items-center rounded-full bg-red-600 text-white shadow-md ring-1 ring-white/30 transition hover:bg-red-500"
        >
          <CloseIcon width={12} height={12} />
        </button>
      </div>
    </div>
  );
}

/** Hien thi quang cao cho mot vi tri cu the (bao gom cac preset kieu VuaPhim). */
export function PlacementSlot({
  placement,
  className = "",
}: {
  placement: SlotPlacementType;
  className?: string;
}) {
  const { getAds, isMobile, dismissAd, trackTelemetry } = useSiteRuntime();
  const catfishOwnedGlobally = useSyncExternalStore(
    subscribeCatfishOwner,
    getCatfishOwnedSnapshot,
    getCatfishServerSnapshot,
  );

  // An toan voi cac preset VuaPhim chua duoc mo rong trong union goc ad-runtime.ts.
  const maxItems =
    placement === "sponsor_row"
      ? 5
      : placement === "mid_double" || placement === "bottom_double"
        ? 2
        : placement === "mid_leaderboard" ||
            placement === "catfish_bottom" ||
            placement === "card_corner" ||
            placement === "topic_native" ||
            placement === "hero_native" ||
            /^(?:banner|watch|player|short)_(?:0[1-9]|1[0-9]|20)$/.test(placement)
          ? 1
          : 3;
  const ads = getAds(placement as AdPlacementType)
    .filter((ad) => !isFreePositionAd(ad))
    .slice(0, maxItems);
  if (ads.length === 0) return null;

  if (placement === "catfish_bottom") {
    if (catfishOwnedGlobally) return null;
    return (
      <CatfishStickyBanner
        key={ads[0].id}
        ad={ads[0]}
        isMobile={isMobile}
        onDismiss={dismissAd}
        onTrack={trackTelemetry}
      />
    );
  }

  if (placement === "sponsor_row") {
    return (
      <section
        aria-label="Đối tác tài trợ"
        data-ad-slot="sponsor_row"
        className={`flex w-full max-w-full flex-wrap items-center justify-center gap-3 sm:gap-4 ${className}`}
      >
        {ads.map((ad) => {
          const tileStyle = resolveOverrideStyle(ad, isMobile, {
            width: isMobile ? "72px" : "108px",
            height: isMobile ? "72px" : "108px",
          });
          return (
            <div
              key={ad.id}
              style={tileStyle}
              className="relative shrink-0 overflow-hidden rounded-2xl border border-border/70 bg-surface/80 shadow-sm [&>div]:size-full [&_img]:size-full [&_img]:object-cover"
            >
              <AdBox
                ad={{ ...ad, widthPx: null, heightPx: null, mobileWidthPx: null, mobileHeightPx: null, allowClose: false }}
                isMobile={isMobile}
                compact
                onClose={() => dismissAd(ad)}
                onTrack={(evt) => trackTelemetry(ad.id, evt)}
              />
            </div>
          );
        })}
      </section>
    );
  }

  if (placement === "mid_leaderboard") {
    const ad = ads[0];
    const leaderStyle = resolveOverrideStyle(ad, isMobile, {
      width: "min(100%, 1000px)",
      maxWidth: "100%",
    });
    return (
      <div className={`flex w-full max-w-full justify-center overflow-hidden ${className}`}>
        <div style={leaderStyle} className="min-w-0 overflow-hidden rounded-xl">
          <AdBox
            key={ad.id}
            ad={ad}
            isMobile={isMobile}
            compact
            onClose={() => dismissAd(ad)}
            onTrack={(evt) => trackTelemetry(ad.id, evt)}
          />
        </div>
      </div>
    );
  }

  if (placement === "mid_double" || placement === "bottom_double") {
    const hasSquare = ads.some((ad) => {
      const { hasWidth, hasHeight } = getExplicitSizeFlags(ad, isMobile);
      return ad.bannerLayout === "square" && !(hasWidth && hasHeight);
    });
    return (
      <div
        className={`grid w-full max-w-full gap-3 lg:gap-4 ${
          hasSquare ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4" : "grid-cols-1 md:grid-cols-2"
        } ${className}`}
      >
        {ads.map((ad) => {
          const { hasWidth, hasHeight } = getExplicitSizeFlags(ad, isMobile);
          const isSquareTile = ad.bannerLayout === "square" && !(hasWidth && hasHeight);
          const itemStyle = resolveOverrideStyle(ad, isMobile, {
            maxWidth: "100%",
          });
          return (
            <div
              key={ad.id}
              style={itemStyle}
              className={`flex min-w-0 max-w-full justify-center overflow-hidden rounded-xl ${
                hasWidth ? "" : "w-full"
              } ${isSquareTile ? "aspect-square" : ""} [&>div]:w-full [&>div]:max-w-full [&_img]:w-full [&_img]:max-w-full ${
                hasHeight ? "[&>div]:h-full" : ""
              }`}
            >
              <AdBox
                ad={fillParentAd(ad, hasWidth, hasHeight)}
                isMobile={isMobile}
                compact
                onClose={() => dismissAd(ad)}
                onTrack={(evt) => trackTelemetry(ad.id, evt)}
              />
            </div>
          );
        })}
      </div>
    );
  }

  if (placement === "card_corner") {
    const ad = ads[0];
    const badgeStyle = resolveOverrideStyle(ad, isMobile, {
      width: isMobile ? "72px" : "84px",
      height: isMobile ? "28px" : "34px",
    });
    return (
      <div
        data-ad-slot="card_corner"
        style={badgeStyle}
        className={`max-w-full overflow-hidden rounded-md shadow-md [&_img]:size-full [&_img]:object-cover ${className}`}
      >
        <CreativeRenderer
          ad={{ ...ad, widthPx: null, heightPx: null, mobileWidthPx: null, mobileHeightPx: null, ctaText: "" }}
          isMobile={isMobile}
          compact
          onClick={() => trackTelemetry(ad.id, "click")}
        />
      </div>
    );
  }

  if (placement === "topic_native") {
    const ad = ads[0];
    const topicStyle = resolveOverrideStyle(ad, isMobile, {
      width: "min(100%, 300px)",
      maxWidth: "100%",
    });
    return (
      <div data-ad-slot="topic_native" style={topicStyle} className={`overflow-hidden rounded-xl ${className}`}>
        <AdBox
          key={ad.id}
          ad={ad}
          isMobile={isMobile}
          compact
          onClose={() => dismissAd(ad)}
          onTrack={(evt) => trackTelemetry(ad.id, evt)}
        />
      </div>
    );
  }

  if (placement === "hero_native") {
    const ad = ads[0];
    const heroStyle = resolveOverrideStyle(ad, isMobile, {
      width: "100%",
      maxWidth: "100%",
      aspectRatio: isMobile ? "390 / 210" : "2160 / 1050",
    });
    return (
      <div style={heroStyle} className={`relative w-full overflow-hidden rounded-2xl ${className}`}>
        <AdBox
          key={ad.id}
          ad={{ ...ad, widthPx: null, heightPx: null, mobileWidthPx: null, mobileHeightPx: null }}
          isMobile={isMobile}
          onClose={() => dismissAd(ad)}
          onTrack={(evt) => trackTelemetry(ad.id, evt)}
        />
      </div>
    );
  }

  const hasSquareLayout = ads.some((ad) => {
    const { hasWidth, hasHeight } = getExplicitSizeFlags(ad, isMobile);
    return ad.bannerLayout === "square" && !(hasWidth && hasHeight);
  });
  const hasWideLayout = ads.some((ad) => {
    const { hasWidth, hasHeight } = getExplicitSizeFlags(ad, isMobile);
    return ad.bannerLayout === "wide" && !(hasWidth && hasHeight);
  });
  const containerClass = hasSquareLayout
    ? `grid w-full max-w-full grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 ${className}`
    : hasWideLayout
      ? `grid w-full max-w-full grid-cols-1 gap-3 md:grid-cols-2 ${className}`
      : `w-full max-w-full space-y-3 ${className}`;

  return (
    <div className={containerClass}>
      {ads.map((ad) => (
        <AdBox
          key={ad.id}
          ad={ad}
          isMobile={isMobile}
          onClose={() => dismissAd(ad)}
          onTrack={(evt) => trackTelemetry(ad.id, evt)}
        />
      ))}
    </div>
  );
}

/** Chen banner in-flow truoc/sau section da chon trong LivePreview de tu day noi dung xuong thay vi de chu. */
export function InFlowAnchoredAds({
  anchorId,
  side = "after",
  className = "",
}: {
  anchorId: string;
  side?: "before" | "after";
  className?: string;
}) {
  const { placements, getAdById, isMobile, dismissAd, trackTelemetry } = useSiteRuntime();
  const matched = useMemo(() => {
    const out: AdItem[] = [];
    for (const item of placements) {
      if ((item.anchorId ?? "").trim() !== anchorId) continue;
      const itemSide = item.anchorSide === "before" ? "before" : "after";
      if (itemSide !== side) continue;
      const eligible = getAdById(item.id);
      if (eligible) out.push(eligible);
    }
    return out;
  }, [anchorId, getAdById, placements, side]);

  if (matched.length === 0) return null;

  return (
    <div data-inflow-ad-anchor={`${anchorId}:${side}`} className={`w-full max-w-full space-y-2.5 ${className}`}>
      {matched.map((ad) => (
        <div key={ad.id} className="flex w-full justify-center overflow-hidden rounded-xl">
          <AdBox
            ad={ad}
            isMobile={isMobile}
            compact
            onClose={() => dismissAd(ad)}
            onTrack={(evt) => trackTelemetry(ad.id, evt)}
          />
        </div>
      ))}
    </div>
  );
}

/** Hang quang cao xen ke giua cac section tren trang chu, chi dinh theo adId hoac fallback inline_section. */
export function InlineAdRow({ adId }: { adId?: string }) {
  const { adsEnabled, adsConfig, getAdById, getAds, isMobile, dismissAd, trackTelemetry } =
    useSiteRuntime();

  if (!adsEnabled || !adsConfig.masterEnabled) return null;
  const candidate = adId
    ? getAdById(adId)
    : getAds("inline_section").find((item) => !isFreePositionAd(item));
  const ad = candidate && !isFreePositionAd(candidate) ? candidate : undefined;
  if (!ad) return null;

  return (
    <section aria-label={ad.title || "Nội dung tài trợ"} className="py-1">
      <AdBox
        key={ad.id}
        ad={ad}
        isMobile={isMobile}
        onClose={() => dismissAd(ad)}
        onTrack={(evt) => trackTelemetry(ad.id, evt)}
      />
    </section>
  );
}

function FreePositionedAd({
  ad,
  isMobile,
  onDismiss,
  onTrack,
}: {
  ad: AdItem;
  isMobile: boolean;
  onDismiss: (ad: AdItem) => void;
  onTrack: (adId: string, evt: "impression" | "click") => void;
}) {
  const layout = ad as AdItem & AdItemLayoutExtras;
  const xPct = clampPct(layout.xPct, 50);
  const yPct = clampPct(layout.yPct, 50);
  const { hasWidth, hasHeight } = getExplicitSizeFlags(ad, isMobile);
  const resolved = resolveOverrideStyle(ad, isMobile);
  const boxStyle: CSSProperties = {
    ...(resolved ?? {}),
    left: `${xPct}%`,
    top: `${yPct}%`,
    transform: "translate(-50%, -50%)",
    zIndex: ad.zIndex ?? 60,
    maxWidth: "96vw",
    maxHeight: "94vh",
  };

  const innerAd = useMemo(
    () => fillParentAd(ad, hasWidth, hasHeight),
    [ad, hasWidth, hasHeight],
  );
  const handleClose = useCallback(() => onDismiss(ad), [ad, onDismiss]);
  const handleTrack = useCallback(
    (evt: "impression" | "click") => onTrack(ad.id, evt),
    [ad.id, onTrack],
  );

  return (
    <div
      data-no-popunder="true"
      data-free-ad-id={ad.id}
      style={boxStyle}
      className={`fixed max-h-[94vh] max-w-[96vw] overflow-hidden rounded-xl shadow-2xl ${
        hasWidth ? "[&>div]:w-full" : "w-fit"
      } ${hasHeight ? "[&>div]:h-full" : ""}`}
    >
      <AdBox
        ad={innerAd}
        isMobile={isMobile}
        compact={false}
        onClose={handleClose}
        onTrack={handleTrack}
      />
    </div>
  );
}

/** Thanh thong bao dau trang & lop phu quang cao toan cuc (catfish, floating, popup, interstitial, skin, bao tri). */
export function GlobalLayoutChrome() {
  const pathname = usePathname() || "/";
  const isAdminRoute = isAdminPagePath(pathname);
  const {
    site,
    adsEnabled,
    adsConfig,
    placements,
    getAds,
    getAdById,
    isMobile,
    dismissAd,
    triggeredPopup,
    clearTriggeredPopup,
    trackTelemetry,
  } = useSiteRuntime();
  const [noticeHidden, setNoticeHidden] = useState(false);
  const [interstitialPath, setInterstitialPath] = useState<string | null>(null);
  const initialPathRef = useRef(pathname);

  useEffect(() => {
    if (isAdminRoute) return;
    globalCatfishOwners += 1;
    notifyCatfishOwners();
    return () => {
      globalCatfishOwners = Math.max(0, globalCatfishOwners - 1);
      notifyCatfishOwners();
    };
  }, [isAdminRoute]);

  useEffect(() => {
    if (pathname === initialPathRef.current) return;
    const timer = window.setTimeout(() => {
      setInterstitialPath(pathname);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  const isSlotMode = (ad: AdItem) => !isFreePositionAd(ad);
  const isWatchRoute =
    pathname.startsWith("/xem-phim/") ||
    pathname.startsWith("/phim18/xem/") ||
    pathname.startsWith("/xem-chung") ||
    pathname.startsWith("/phim18/xem-chung");
  const catfish = getAds("catfish_bottom").find(isSlotMode);
  const floatingSlots: Array<{
    ad: AdItem | undefined;
    posClass: string;
    defaultWidth?: boolean;
  }> = [
    { ad: getAds("floating_corner").find(isSlotMode), posClass: "", defaultWidth: true },
    { ad: isWatchRoute ? getAds("watch_15").find(isSlotMode) : undefined, posClass: "left-3 top-1/2 -translate-y-1/2 z-[44] hidden xl:block w-[160px]" },
    { ad: isWatchRoute ? getAds("watch_16").find(isSlotMode) : undefined, posClass: "right-3 top-1/2 -translate-y-1/2 z-[44] hidden xl:block w-[160px]" },
    { ad: getAds("banner_14").find(isSlotMode), posClass: "left-3 top-20 z-[44] w-[220px] sm:w-[260px]" },
    { ad: getAds("banner_15").find(isSlotMode), posClass: "right-3 top-20 z-[44] w-[220px] sm:w-[260px]" },
    { ad: getAds("banner_16").find(isSlotMode), posClass: "left-3 bottom-24 z-[44] w-[220px] sm:w-[260px]" },
    { ad: getAds("banner_17").find(isSlotMode), posClass: "right-3 bottom-24 z-[44] w-[220px] sm:w-[260px]" },
    { ad: getAds("banner_20").find(isSlotMode), posClass: "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[46] w-[280px] sm:w-[340px]" },
  ];
  // Gioi han toi da 1 banner noi/goc cung luc de tranh che noi dung trang web.
  const activeFloatingEntry = floatingSlots.find((entry) => Boolean(entry.ad));
  const floating = activeFloatingEntry?.ad;
  const floatingHasWidth = floating ? getExplicitSizeFlags(floating, isMobile).hasWidth : false;
  const skinAds = getAds("skin_takeover").filter(isSlotMode);
  const leftRailAd = skinAds.length === 0 ? getAds("banner_18").find(isSlotMode) : undefined;
  const rightRailAd = skinAds.length === 0 ? getAds("banner_19").find(isSlotMode) : undefined;
  const popup = getAds("popup_overlay").find(isSlotMode);
  const interstitial =
    interstitialPath === pathname ? getAds("interstitial").find(isSlotMode) : undefined;

  const freeAds = useMemo(() => {
    if (isAdminRoute || !adsEnabled || !adsConfig.masterEnabled) return [];
    const seen = new Set<string>();
    const out: AdItem[] = [];
    for (const item of placements) {
      if (!item?.id || seen.has(item.id) || !isFreePositionAd(item)) continue;
      // Quang cao da gan anchorId duoc chen in-flow day noi dung xuong, khong render de fixed.
      if ((item.anchorId ?? "").trim()) continue;
      const eligible = getAdById(item.id);
      if (!eligible) continue;
      seen.add(item.id);
      out.push(eligible);
    }
    return out;
  }, [isAdminRoute, adsEnabled, adsConfig.masterEnabled, placements, getAdById]);

  const trackPopup = useCallback(
    (evt: "impression" | "click") => {
      if (popup) trackTelemetry(popup.id, evt);
    },
    [popup, trackTelemetry],
  );

  const trackInterstitial = useCallback(
    (evt: "impression" | "click") => {
      if (interstitial) trackTelemetry(interstitial.id, evt);
    },
    [interstitial, trackTelemetry],
  );

  if (isAdminRoute) return null;

  return (
    <>
      {site.maintenanceMode && (
        <div className="fixed inset-0 z-[150] grid place-items-center bg-canvas/95 px-6 text-center backdrop-blur-xl">
          <div className="max-w-md rounded-2xl border border-brand/35 bg-surface p-6 shadow-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-brand">{site.siteName}</p>
            <h2 className="mt-2 text-xl font-bold text-fg">Hệ thống đang bảo trì</h2>
            <p className="mt-2 text-sm text-muted">{site.maintenanceMessage}</p>
          </div>
        </div>
      )}

      {site.headerAnnouncementEnabled && site.headerAnnouncementText && !noticeHidden && (
        <div className="fixed left-1/2 top-3 z-30 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-full border border-brand/40 bg-surface/90 px-4 py-1.5 text-xs text-fg shadow-xl backdrop-blur-xl md:left-[calc(50%+36px)]">
          {site.headerAnnouncementLink ? (
            <Link href={site.headerAnnouncementLink} className="truncate font-medium hover:text-brand">
              {site.headerAnnouncementText}
            </Link>
          ) : (
            <span className="truncate font-medium">{site.headerAnnouncementText}</span>
          )}
          <button
            type="button"
            onClick={() => setNoticeHidden(true)}
            aria-label="Ẩn thông báo"
            className="text-muted hover:text-fg"
          >
            <CloseIcon width={13} height={13} />
          </button>
        </div>
      )}

      <SkinTakeoverPair
        ads={skinAds}
        isMobile={isMobile}
        onClose={dismissAd}
        onTrack={trackTelemetry}
      />

      {triggeredPopup && (
        <ModalAdOverlay
          key={`trigger-popup-${triggeredPopup.id}`}
          ad={triggeredPopup}
          isMobile={isMobile}
          defaultZIndex={140}
          onClose={() => {
            dismissAd(triggeredPopup);
            clearTriggeredPopup();
          }}
          onTrack={(evt) => trackTelemetry(triggeredPopup.id, evt)}
        />
      )}

      {popup && !triggeredPopup && (
        <ModalAdOverlay
          key={`popup-${popup.id}`}
          ad={popup}
          isMobile={isMobile}
          defaultZIndex={120}
          onClose={() => dismissAd(popup)}
          onTrack={trackPopup}
        />
      )}

      {interstitial && !popup && !triggeredPopup && (
        <ModalAdOverlay
          key={`interstitial-${interstitial.id}-${pathname}`}
          ad={interstitial}
          isMobile={isMobile}
          defaultZIndex={130}
          onClose={() => {
            dismissAd(interstitial);
            setInterstitialPath(null);
          }}
          onTrack={trackInterstitial}
        />
      )}

      {leftRailAd && (
        <div
          data-no-popunder="true"
          className="fixed left-2 top-1/2 z-[42] hidden w-[128px] -translate-y-1/2 xl:block"
        >
          <AdBox
            key={leftRailAd.id}
            ad={leftRailAd}
            isMobile={isMobile}
            compact
            onClose={() => dismissAd(leftRailAd)}
            onTrack={(evt) => trackTelemetry(leftRailAd.id, evt)}
          />
        </div>
      )}

      {rightRailAd && (
        <div
          data-no-popunder="true"
          className="fixed right-2 top-1/2 z-[42] hidden w-[128px] -translate-y-1/2 xl:block"
        >
          <AdBox
            key={rightRailAd.id}
            ad={rightRailAd}
            isMobile={isMobile}
            compact
            onClose={() => dismissAd(rightRailAd)}
            onTrack={(evt) => trackTelemetry(rightRailAd.id, evt)}
          />
        </div>
      )}

      {floating && activeFloatingEntry && (
        <div
          data-no-popunder="true"
          style={activeFloatingEntry.defaultWidth ? floatingAnchorStyle(floating, isMobile) : undefined}
          className={`fixed max-w-[96vw] ${
            activeFloatingEntry.defaultWidth
              ? floatingHasWidth
                ? ""
                : "w-[220px] sm:w-[280px]"
              : activeFloatingEntry.posClass
          }`}
        >
          <AdBox
            key={floating.id}
            ad={floating}
            isMobile={isMobile}
            compact
            onClose={() => dismissAd(floating)}
            onTrack={(evt) => trackTelemetry(floating.id, evt)}
          />
        </div>
      )}

      {freeAds.map((freeAd) => (
        <FreePositionedAd
          key={`free-${freeAd.id}`}
          ad={freeAd}
          isMobile={isMobile}
          onDismiss={dismissAd}
          onTrack={trackTelemetry}
        />
      ))}

      {catfish && (
        <CatfishStickyBanner
          key={catfish.id}
          ad={catfish}
          isMobile={isMobile}
          onDismiss={dismissAd}
          onTrack={trackTelemetry}
        />
      )}
    </>
  );
}
