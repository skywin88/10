"use client";

import { usePathname, useSelectedLayoutSegments } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useViewerSession } from "@/components/auth/ViewerSessionProvider";

import {
  matchesPopupTriggerSelector,
  openAdTargetInNewTab,
  sanitizeAdTargetUrl,
} from "@/lib/ad-inflow";
import {
  DEFAULT_ADS_CONFIG,
  DEFAULT_PLAYER_CONFIG,
  DEFAULT_SITE,
  isAdCooldownActive,
  isRoomAdPlacement,
  isWatchRoomPath,
  matchesAdScope,
  matchesIncludePaths,
  readHourlyTimestamps,
  recordHourlyImpression,
  setAdCooldownStamp,
  sortWeightedAds,
  type AdAnchorPosition,
  type AdAnimationPreset,
  type AdClosePosition,
  type AdItem,
  type AdMediaType,
  type AdPlacementType,
  type AdScope,
  type AdsConfig,
  type MovieOverride,
  type PlayerInfraConfig,
  type ServerNodeConfig,
  type SiteConfig,
  type SystemNotice,
} from "@/lib/ad-runtime";
import { isAdminPagePath } from "@/lib/admin-auth";
import { HERO_STANDARD_FADE_LAYOUT_PATCH } from "@/lib/hero-frame";
import {
  resolveThemePreviewSettings,
  type PreviewThemeExtras,
} from "@/lib/movie-preview-cache";
import {
  createDefaultSiteRuntime,
  parseSiteConfigPayload,
  type InitialSiteRuntime,
} from "@/lib/site-config-shared";
import {
  buildCustomSurfaceCssVars,
  CARD_RADIUS_MAP,
  CUSTOM_SURFACE_VAR_KEYS,
  DEFAULT_STUDIO as BASE_DEFAULT_STUDIO,
  resolveThemeBrandColors,
  type CardRadiusPreset,
  type CardStylePreset,
  type CardVariant,
  type FontPreset,
  type HeroDisplayMode,
  type HeroLockAspectRatio,
  type HeroSlideItem,
  type HeroStudioConfig,
  type HomeSectionConfig,
  type HomeSectionPool,
  type HomeSectionType,
  type NavFooterConfig,
  type StudioConfig as BaseStudioConfig,
  type ThemeStylingConfig as BaseThemeStylingConfig,
} from "@/lib/studio-types";

export type ThemeStylingConfig = BaseThemeStylingConfig & PreviewThemeExtras;
export type StudioConfig = Omit<BaseStudioConfig, "theme"> & {
  theme: ThemeStylingConfig;
};

export const DEFAULT_STUDIO: StudioConfig = {
  ...BASE_DEFAULT_STUDIO,
  hero: {
    ...BASE_DEFAULT_STUDIO.hero,
    ...HERO_STANDARD_FADE_LAYOUT_PATCH,
  },
  theme: {
    ...BASE_DEFAULT_STUDIO.theme,
    ...resolveThemePreviewSettings(BASE_DEFAULT_STUDIO.theme),
  },
};

function normalizeRuntimeStudio(raw: BaseStudioConfig): StudioConfig {
  return {
    ...raw,
    theme: {
      ...raw.theme,
      ...resolveThemePreviewSettings(raw.theme),
    },
  };
}

export {
  DEFAULT_ADS_CONFIG,
  DEFAULT_PLAYER_CONFIG,
  DEFAULT_SITE,
  type AdAnchorPosition,
  type AdAnimationPreset,
  type AdClosePosition,
  type AdItem,
  type AdMediaType,
  type AdPlacementType,
  type AdScope,
  type AdsConfig,
  type CardRadiusPreset,
  type CardStylePreset,
  type CardVariant,
  type FontPreset,
  type HeroDisplayMode,
  type HeroLockAspectRatio,
  type HeroSlideItem,
  type HeroStudioConfig,
  type HomeSectionConfig,
  type HomeSectionPool,
  type HomeSectionType,
  type MovieOverride,
  type NavFooterConfig,
  type PlayerInfraConfig,
  type ServerNodeConfig,
  type SiteConfig,
  type SystemNotice,
};

const SYNC_CHANNEL = "rapphim-live-sync";
const SYNC_STORAGE_KEY = "rapphim.live.version";
const THEME_STORAGE_KEY = "rapphim.theme";
const POPUNDER_TS_KEY = "rapphim.pu.ts";

/** Phat tin hieu de moi tab dang mo tu tai lai cau hinh va quang cao ngay lap tuc. */
export function broadcastLiveConfigSync(): void {
  const stamp = String(Date.now());
  try {
    localStorage.setItem(SYNC_STORAGE_KEY, stamp);
  } catch {
    // Bo qua neu trinh duyet chan storage.
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel(SYNC_CHANNEL);
      ch.postMessage(stamp);
      ch.close();
    } catch {
      // Bo qua neu BroadcastChannel khong ho tro.
    }
  }
}

export interface SiteRuntimeValue {
  site: SiteConfig;
  studio: StudioConfig;
  adsConfig: AdsConfig;
  playerConfig: PlayerInfraConfig;
  serverNodes: ServerNodeConfig[];
  placements: AdItem[];
  adsEnabled: boolean;
  isMobile: boolean;
  viewportReady: boolean;
  nowMs: number;
  movieOverrides: Record<string, MovieOverride>;
  movieLogos: Record<string, string>;
  notices: SystemNotice[];
  configVersion: number;
  underAttackMode: boolean;
  antiDevToolsEnabled: boolean;
  gaMeasurementId: string;
  getAds: (placement: AdPlacementType) => AdItem[];
  getAdById: (id: string) => AdItem | undefined;
  dismissAd: (ad: AdItem) => void;
  triggeredPopup: AdItem | null;
  clearTriggeredPopup: () => void;
  triggerAdSlot: (slot: AdPlacementType) => void;
  triggerRoomPopup: (slot: AdPlacementType) => boolean;
  trackTelemetry: (adId: string, event: "impression" | "click") => void;
  refreshNow: () => void;
  syncConfigVersion: (serverVersion: number) => void;
}

const SiteRuntimeContext = createContext<SiteRuntimeValue | null>(null);

export function useSiteRuntime(): SiteRuntimeValue {
  const ctx = useContext(SiteRuntimeContext);
  if (!ctx) {
    throw new Error("useSiteRuntime must be used inside SiteRuntimeProvider");
  }
  return ctx;
}

export function useOptionalSiteRuntime(): SiteRuntimeValue | null {
  return useContext(SiteRuntimeContext);
}

export function SiteRuntimeProvider({
  children,
  initialRuntime,
}: {
  children: ReactNode;
  initialRuntime?: InitialSiteRuntime;
}) {
  const pathname = usePathname() || "/";
  const segments = useSelectedLayoutSegments();
  const isActualAdminRoute = segments[0] === "(admin)" || isAdminPagePath(pathname);
  const isAdminRoute = isActualAdminRoute || pathname === "/login";
  const { mode, user, vipActive, vipThemeEnabled, vipBgUrl, communityRole, gifAllowed, bgCrop } =
    useViewerSession();
  const adAccountKey = mode === "user" && user?.id ? user.id : "guest";
  const isVipThemeActive = mode === "user" && vipActive && vipThemeEnabled && !isAdminRoute;
  const canUsePersonalBg =
    mode === "user" &&
    !isAdminRoute &&
    (isVipThemeActive ||
      ((communityRole === "mod" || gifAllowed) && Boolean(vipBgUrl?.trim())));
  const [failedBgUrl, setFailedBgUrl] = useState<string | null>(null);

  const seed = initialRuntime ?? createDefaultSiteRuntime();
  const [site, setSite] = useState<SiteConfig>(() => seed.site);
  const [studio, setStudio] = useState<StudioConfig>(() => normalizeRuntimeStudio(seed.studio));
  const [adsConfig, setAdsConfig] = useState<AdsConfig>(() => seed.adsConfig);
  const [playerConfig, setPlayerConfig] = useState<PlayerInfraConfig>(() => seed.playerConfig);
  const [serverNodes, setServerNodes] = useState<ServerNodeConfig[]>(() => seed.serverNodes);
  const [placements, setPlacements] = useState<AdItem[]>([]);
  const [adsEnabled, setAdsEnabled] = useState(true);
  const [movieOverrides, setMovieOverrides] = useState<Record<string, MovieOverride>>(
    () => seed.movieOverrides,
  );
  const [movieLogos, setMovieLogos] = useState<Record<string, string>>(() => seed.movieLogos);
  const [notices, setNotices] = useState<SystemNotice[]>(() => seed.notices);
  const [configVersion, setConfigVersion] = useState(() => seed.configVersion);
  const [underAttackMode, setUnderAttackMode] = useState(() => seed.underAttackMode);
  const [antiDevToolsEnabled, setAntiDevToolsEnabled] = useState(() => seed.antiDevToolsEnabled);
  const [gaMeasurementId, setGaMeasurementId] = useState(() => seed.gaMeasurementId);
  const [isMobile, setIsMobile] = useState(false);
  const [isXl, setIsXl] = useState(false);
  const [viewportReady, setViewportReady] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [triggeredPopup, setTriggeredPopup] = useState<AdItem | null>(null);
  const clearTriggeredPopup = useCallback(() => setTriggeredPopup(null), []);
  const [hourlyCounts, setHourlyCounts] = useState<Record<string, number>>({});
  const [selectionSeed, setSelectionSeed] = useState(0.5);
  const [nowMs, setNowMs] = useState(() => seed.serverNowMs);
  const [tick, setTick] = useState(0);

  const trackedImpressions = useRef<Set<string>>(new Set());
  const loadedVersionRef = useRef(seed.configVersion);
  const hasServerSeedRef = useRef(seed.fromBackend);
  const lastFocusRefreshRef = useRef(0);

  const refreshNow = useCallback(() => {
    setTick((n) => n + 1);
  }, []);

  const syncConfigVersion = useCallback(
    (serverVersion: number) => {
      if (
        typeof serverVersion === "number" &&
        Number.isFinite(serverVersion) &&
        serverVersion > loadedVersionRef.current
      ) {
        loadedVersionRef.current = serverVersion;
        refreshNow();
      }
    },
    [refreshNow],
  );

  useEffect(() => {
    let rafId: number | null = null;
    let timerId: number | null = null;
    const checkViewport = () => {
      setIsMobile(window.innerWidth < 768);
      setIsXl(window.innerWidth >= 1280);
      setViewportReady(true);
    };
    checkViewport();
    const onResize = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        timerId = null;
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(checkViewport);
      }, 150);
    };
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.removeEventListener("resize", onResize);
      if (timerId !== null) window.clearTimeout(timerId);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  // Tai lai /api/site-config khi mount thieu SSR seed hoac khi co tin hieu dong bo (tick > 0).
  useEffect(() => {
    if (tick === 0 && hasServerSeedRef.current) return;
    let cancelled = false;

    async function loadSiteConfig() {
      try {
        const siteRes = await fetch("/api/site-config", { cache: "no-store" });
        if (cancelled || !siteRes.ok) return;
        const siteJson = await siteRes.json();
        const parsed = parseSiteConfigPayload(siteJson?.data, Date.now());
        if (cancelled || !parsed.fromBackend) return;

        hasServerSeedRef.current = true;
        setSite(parsed.site);
        setStudio(normalizeRuntimeStudio(parsed.studio));
        setAdsConfig(parsed.adsConfig);
        setPlayerConfig(parsed.playerConfig);
        setServerNodes(parsed.serverNodes);
        setMovieOverrides(parsed.movieOverrides);
        setMovieLogos(parsed.movieLogos);
        setNotices(parsed.notices);
        setUnderAttackMode(parsed.underAttackMode);
        setAntiDevToolsEnabled(parsed.antiDevToolsEnabled);
        setGaMeasurementId(parsed.gaMeasurementId);
        setNowMs(parsed.serverNowMs);

        const nextVersion = Math.max(loadedVersionRef.current, parsed.configVersion);
        if (nextVersion > 0) {
          loadedVersionRef.current = nextVersion;
          setConfigVersion(nextVersion);
        }
      } catch {
        // Giu trang thai an toan khi backend dang khoi dong lai.
      }
    }

    loadSiteConfig();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  // Tai quang cao theo thiet bi va route sau khi da biet kich thuoc viewport that.
  useEffect(() => {
    if (!viewportReady || isAdminRoute) return;
    let cancelled = false;
    const device = isMobile ? "mobile" : "desktop";

    async function loadPlacements() {
      try {
        const adsRes = await fetch(
          `/api/layout/placements?device=${device}&path=${encodeURIComponent(pathname)}`,
          { cache: "no-store" },
        );
        if (cancelled || !adsRes.ok) return;

        const adsJson = await adsRes.json();
        const data = adsJson?.data;
        const list: AdItem[] = Array.isArray(data?.placements) ? data.placements : [];
        const currentTimeMs = Date.now();
        setAdsEnabled(Boolean(data?.enabled));
        setPlacements(list);
        const counts: Record<string, number> = {};
        for (const ad of list) {
          counts[ad.id] = readHourlyTimestamps(ad.id, currentTimeMs).length;
        }
        setHourlyCounts(counts);
        setSelectionSeed(Math.random());
        setNowMs(currentTimeMs);

        if (typeof data?.configVersion === "number" && Number.isFinite(data.configVersion)) {
          const serverVer = data.configVersion;
          if (serverVer > loadedVersionRef.current) {
            loadedVersionRef.current = serverVer;
            setConfigVersion(serverVer);
            // Neu phien ban server moi hon SSR/cache hien tai, keo lai /api/site-config ngay.
            refreshNow();
          }
        }
      } catch {
        // Giu trang thai an toan khi backend dang khoi dong lai.
      }
    }

    loadPlacements();
    return () => {
      cancelled = true;
    };
  }, [viewportReady, pathname, isAdminRoute, isMobile, tick, refreshNow, mode, vipActive, communityRole]);

  // Tach biet anh nen VIP/Mod rieng va anh nen toan Website do Admin cau hinh.
  const trimmedVipBg = canUsePersonalBg ? (vipBgUrl ?? "").trim() : "";
  const trimmedSiteBg =
    !isAdminRoute && studio.theme.siteBackgroundEnabled
      ? (studio.theme.siteBackgroundUrl ?? "").trim()
      : "";
  const hasVipBg = Boolean(trimmedVipBg) && failedBgUrl !== trimmedVipBg;
  const hasSiteBg = !hasVipBg && Boolean(trimmedSiteBg) && failedBgUrl !== trimmedSiteBg;
  const activeBgUrl = hasVipBg ? trimmedVipBg : hasSiteBg ? trimmedSiteBg : "";

  useEffect(() => {
    queueMicrotask(() => {
      setFailedBgUrl((prev) => (prev === null ? prev : null));
    });
  }, [trimmedVipBg, trimmedSiteBg]);

  const activeBgStyle = useMemo<CSSProperties | undefined>(() => {
    if (!hasVipBg) return undefined;
    const x = Number.isFinite(bgCrop.x) ? Math.min(100, Math.max(0, bgCrop.x)) : 50;
    const y = Number.isFinite(bgCrop.y) ? Math.min(100, Math.max(0, bgCrop.y)) : 50;
    const scale = Number.isFinite(bgCrop.scale) ? Math.min(5, Math.max(1, bgCrop.scale)) : 1;
    if (x === 50 && y === 50 && scale === 1) return undefined;
    return {
      objectPosition: `${x}% ${y}%`,
      transform: `scale(${scale})`,
      transformOrigin: `${x}% ${y}%`,
    };
  }, [hasVipBg, bgCrop.x, bgCrop.y, bgCrop.scale]);

  // Ap mau thuong hieu (toi/sang rieng biet hoac vien vang VIP), giao dien skin, bo goc the, font va giao dien mac dinh.
  const isMidnightSkin = studio.theme.uiSkinMode === "midnight_slate";

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("vip-has-bg", hasVipBg);
    root.classList.toggle("site-has-bg", hasSiteBg);
    root.classList.toggle("skin-midnight-slate", isMidnightSkin);
  }, [hasVipBg, hasSiteBg, isMidnightSkin]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("vip-theme", isVipThemeActive);
    window.dispatchEvent(new CustomEvent("rapphim:vip-theme", { detail: isVipThemeActive }));

    const applyBrandVars = () => {
      const isLight = root.classList.contains("light");
      const { darkBrand, lightBrand } = resolveThemeBrandColors(studio.theme, site.brandColor);
      const activeBrand = isLight ? lightBrand : darkBrand;
      root.style.setProperty("--brand", activeBrand);
      root.style.setProperty("--chip-active", activeBrand);

      if (isLight) {
        for (const key of CUSTOM_SURFACE_VAR_KEYS) {
          root.style.removeProperty(key);
        }
        return;
      }
      const customVars = buildCustomSurfaceCssVars(studio.theme, hasSiteBg || hasVipBg);
      for (const key of CUSTOM_SURFACE_VAR_KEYS) {
        const nextVal = customVars[key];
        if (nextVal) {
          root.style.setProperty(key, nextVal);
        } else {
          root.style.removeProperty(key);
        }
      }
    };

    root.style.setProperty(
      "--ux-radius-card",
      CARD_RADIUS_MAP[studio.theme.borderRadiusPreset] ?? CARD_RADIUS_MAP.cinematic,
    );
    root.dataset.font = studio.theme.fontPreset;

    const defaultTheme = studio.theme.defaultTheme || site.defaultTheme;
    window.dispatchEvent(new CustomEvent("rapphim:default-theme", { detail: defaultTheme }));
    try {
      if (window.localStorage.getItem(THEME_STORAGE_KEY) === null) {
        root.classList.toggle("light", defaultTheme === "light");
      }
    } catch {
      // Bo qua neu storage bi chan.
    }

    applyBrandVars();

    // Cap nhat tat ca link icon theo tai khoan VIP (/brand/brand-vip.png) hoac avatar thuong (/icon.png / custom).
    const isVipAccount = mode === "user" && vipActive && !isAdminRoute;
    const customFavicon = (site.faviconUrl || "").trim();
    const iconHref = isVipAccount ? "/brand/brand-vip.png" : customFavicon || "/icon.png";
    const iconType = iconHref.endsWith(".ico")
      ? "image/x-icon"
      : iconHref.endsWith(".svg")
        ? "image/svg+xml"
        : iconHref.endsWith(".jpg") || iconHref.endsWith(".jpeg")
          ? "image/jpeg"
          : "image/png";

    const existingIcons = document.querySelectorAll<HTMLLinkElement>(
      "link[rel='icon'], link[rel='shortcut icon']",
    );
    if (existingIcons.length > 0) {
      existingIcons.forEach((link) => {
        if (link.getAttribute("href") !== iconHref) {
          link.href = iconHref;
        }
        if (link.type !== iconType) {
          link.type = iconType;
        }
        link.removeAttribute("sizes");
      });
    } else {
      const link = document.createElement("link");
      link.rel = "icon";
      link.type = iconType;
      link.href = iconHref;
      document.head.appendChild(link);
    }

    const appleIconHref = isVipAccount ? "/brand/brand-vip.png" : customFavicon || "/apple-icon.png";
    let appleLink = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
    if (!appleLink) {
      appleLink = document.createElement("link");
      appleLink.rel = "apple-touch-icon";
      document.head.appendChild(appleLink);
    }
    if (appleLink.getAttribute("href") !== appleIconHref) {
      appleLink.href = appleIconHref;
    }

    const observer = new MutationObserver(applyBrandVars);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [
    isVipThemeActive,
    isMidnightSkin,
    hasSiteBg,
    hasVipBg,
    mode,
    vipActive,
    isAdminRoute,
    studio.theme,
    site.brandColor,
    site.defaultTheme,
    site.faviconUrl,
    site.logoUrl,
  ]);

  // Lang nghe BroadcastChannel + storage + focus (bo qua refresh khi dang xem phim/TV < 15 phut) + rapphim:config-sync.
  useEffect(() => {
    if (lastFocusRefreshRef.current === 0) {
      lastFocusRefreshRef.current = Date.now();
    }
    const onFocus = () => {
      const currentPath =
        typeof window !== "undefined" ? window.location.pathname : "";
      const isWatchPath =
        currentPath.startsWith("/xem-phim/") ||
        currentPath === "/truyen-hinh" ||
        currentPath.startsWith("/truyen-hinh/");
      const minIntervalMs = isWatchPath ? 15 * 60_000 : 60_000;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < minIntervalMs) return;
      lastFocusRefreshRef.current = now;
      refreshNow();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SYNC_STORAGE_KEY) refreshNow();
    };
    const onConfigSync = (event: Event) => {
      const customEvent = event as CustomEvent<unknown>;
      const detail = customEvent.detail;
      if (typeof detail === "number") {
        syncConfigVersion(detail);
      } else if (
        typeof detail === "object" &&
        detail !== null &&
        typeof (detail as { configVersion?: unknown }).configVersion === "number"
      ) {
        syncConfigVersion((detail as { configVersion: number }).configVersion);
      } else {
        refreshNow();
      }
    };

    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    window.addEventListener("rapphim:config-sync", onConfigSync);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(SYNC_CHANNEL);
        channel.onmessage = () => refreshNow();
      } catch {
        channel = null;
      }
    }

    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("rapphim:config-sync", onConfigSync);
      channel?.close();
    };
  }, [refreshNow, syncConfigVersion]);

  const dismissAd = useCallback((ad: AdItem) => {
    const isRepeatable =
      ad.placement === "player_pause" ||
      ad.placement === "short_pause" ||
      ad.placement === "player_04" ||
      ad.placement === "player_06" ||
      (ad.placement.startsWith("popup_") && ad.placement !== "popup_overlay") ||
      ad.placement.startsWith("room_popup_") ||
      /^short_0[1-7]$/.test(ad.placement);
    // Khi cooldown = 0 cho nut/pause/popup thi khong khoa vinh vien trong phien de moi lan bam/dung deu hien lai.
    if (!(isRepeatable && (ad.cooldownMinutes ?? 0) <= 0)) {
      setDismissedIds((prev) => {
        const next = new Set(prev);
        next.add(ad.id);
        return next;
      });
    }
    setAdCooldownStamp(ad.id, ad.cooldownMinutes, adAccountKey);
  }, [adAccountKey]);

  const trackTelemetry = useCallback(
    (adId: string, event: "impression" | "click") => {
      if (event === "impression") {
        const key = `${pathname}::${adId}`;
        if (trackedImpressions.current.has(key)) return;
        trackedImpressions.current.add(key);
        recordHourlyImpression(adId, Date.now());
        setHourlyCounts((prev) => ({ ...prev, [adId]: (prev[adId] ?? 0) + 1 }));
      }
      fetch("/api/layout/telemetry", {
        method: "POST",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: adId, t: event === "click" ? "c" : "imp" }),
      }).catch(() => undefined);
    },
    [pathname],
  );

  const isAdEligible = useCallback(
    (ad: AdItem): boolean => {
      if (!matchesAdScope(ad.scope, pathname, ad.placement)) return false;
      if (dismissedIds.has(ad.id)) return false;
      if (isAdCooldownActive(ad.id, ad.cooldownMinutes, adAccountKey)) return false;
      if (!matchesIncludePaths(pathname, ad.includePaths)) return false;
      const nowTick = Date.now();
      const startMs = ad.startAt ? Date.parse(ad.startAt) : NaN;
      const endMs = ad.endAt ? Date.parse(ad.endAt) : NaN;
      if (!Number.isNaN(startMs) && nowTick < startMs) return false;
      if (!Number.isNaN(endMs) && nowTick > endMs) return false;
      const cap = ad.maxImpressionsPerHour ?? 0;
      if (cap > 0 && (hourlyCounts[ad.id] ?? 0) >= cap) return false;
      return true;
    },
    [adAccountKey, dismissedIds, pathname, hourlyCounts],
  );

  const getAds = useCallback(
    (placement: AdPlacementType): AdItem[] => {
      if (isAdminRoute || !adsEnabled || !adsConfig.masterEnabled) return [];
      const eligible = placements.filter(
        (ad) => ad.placement === placement && isAdEligible(ad),
      );
      return sortWeightedAds(eligible, selectionSeed);
    },
    [isAdminRoute, adsEnabled, adsConfig.masterEnabled, placements, isAdEligible, selectionSeed],
  );

  const getAdById = useCallback(
    (id: string): AdItem | undefined => {
      if (isAdminRoute || !adsEnabled || !adsConfig.masterEnabled || !id) return undefined;
      return placements.find((ad) => ad.id === id && isAdEligible(ad));
    },
    [isAdminRoute, adsEnabled, adsConfig.masterEnabled, placements, isAdEligible],
  );

  const triggerAdSlot = useCallback(
    (slot: AdPlacementType) => {
      if (isAdminRoute || !adsEnabled || !adsConfig.masterEnabled) return;
      const candidate = getAds(slot)[0];
      if (!candidate) return;
      if (sanitizeAdTargetUrl(candidate.targetUrl) && openAdTargetInNewTab(candidate)) {
        setAdCooldownStamp(candidate.id, candidate.cooldownMinutes, adAccountKey);
        trackTelemetry(candidate.id, "impression");
        trackTelemetry(candidate.id, "click");
        return;
      }
      setTriggeredPopup(candidate);
      trackTelemetry(candidate.id, "impression");
    },
    [adAccountKey, isAdminRoute, adsEnabled, adsConfig.masterEnabled, getAds, trackTelemetry],
  );

  const triggerRoomPopup = useCallback(
    (slot: AdPlacementType): boolean => {
      if (isAdminRoute || !adsEnabled || !adsConfig.masterEnabled || !isRoomAdPlacement(slot)) {
        return false;
      }
      const candidate = getAds(slot)[0];
      if (!candidate) return false;
      if (sanitizeAdTargetUrl(candidate.targetUrl) && openAdTargetInNewTab(candidate)) {
        setAdCooldownStamp(candidate.id, candidate.cooldownMinutes, adAccountKey);
        trackTelemetry(candidate.id, "impression");
        trackTelemetry(candidate.id, "click");
        return true;
      }
      setTriggeredPopup(candidate);
      trackTelemetry(candidate.id, "impression");
      return true;
    },
    [adAccountKey, isAdminRoute, adsEnabled, adsConfig.masterEnabled, getAds, trackTelemetry],
  );

  // Cap nhat bien CSS Safe-Zone khi co catfish hoac skin takeover dang mo.
  const hasCatfish = !isAdminRoute && getAds("catfish_bottom").length > 0;
  const hasSkinTakeover = !isAdminRoute && isXl && getAds("skin_takeover").length > 0;

  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty("--ad-safe-bottom", hasCatfish ? "84px" : "0px");
    style.setProperty("--ad-safe-x", hasSkinTakeover ? "140px" : "0px");
  }, [hasCatfish, hasSkinTakeover]);

  // Kich hoat popup theo hanh dong bam that cua nguoi dung (co cooldown rieng tung tai khoan).
  useEffect(() => {
    if (isAdminRoute || !adsEnabled || !adsConfig.masterEnabled) return;

    const matchPopupTriggerSlot = (el: HTMLElement): AdPlacementType | null => {
      const explicit = el.closest("[data-ad-trigger]")?.getAttribute("data-ad-trigger");
      if (explicit && /^popup_(?:0[1-9]|1[0-9]|20)$/.test(explicit)) {
        return explicit as AdPlacementType;
      }
      const label = (el.getAttribute("aria-label") || el.textContent || "").toLowerCase();
      const href = el.closest("a")?.getAttribute("href") || "";
      if (el.closest("[data-ad-overlay]")) {
        if (label.includes("bỏ qua") || label.includes("skip")) return "popup_02";
        return null;
      }
      if (label.includes("chia sẻ") || label.includes("share")) return "popup_10";
      if (label.includes("lưu") || label.includes("yêu thích") || label.includes("thích")) return "popup_09";
      if (label.includes("bình luận")) return "popup_19";
      if (label.includes("tạm dừng") || label.includes("pause")) return "popup_13";
      if (label.includes("phát") || label.includes("play")) return "popup_01";
      if (href.includes("/xem-phim/") || href.includes("/phim18/xem/")) return "popup_04";
      if (href.includes("/phim/")) return "popup_14";
      if (href.includes("/xem-chung")) return "popup_07";
      if (href.includes("/tim-kiem") || label.includes("tìm kiếm")) return "popup_06";
      if (href.includes("/dang-video")) return "popup_16";
      if (href.includes("/login") || href.includes("/ho-so") || href.includes("/tai-khoan")) return "popup_08";
      if (href.includes("/the-loai/") || href.includes("/duyet")) return "popup_11";
      if (href === "/" || href === "/phimhay" || href === "/phim18") return "popup_20";
      if (label.includes("danh mục")) return "popup_15";
      if (el.closest("article, [data-movie-card]")) return "popup_03";
      if (el.closest("nav[aria-label*='trang' i], [data-pagination]")) return "popup_18";
      return null;
    };

    const onTriggerClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || isWatchRoomPath(pathname)) return;
      const hit = target.closest("button, a, [role='button']") as HTMLElement | null;
      if (!hit || hit.hasAttribute("data-no-popunder") || hit.closest("[data-no-popunder]")) return;

      // Uu tien triggerSelector duoc chon bang thao tac giu chuot ~3s trong LiveResponsivePreview.
      const customPopup = placements.find((ad) => {
        const sel = (ad.triggerSelector ?? "").trim();
        if (!sel || !isAdEligible(ad)) return false;
        const p = (ad.triggerPath ?? "").trim();
        if (p && p !== "/" && !pathname.startsWith(p)) return false;
        return matchesPopupTriggerSelector(hit, sel);
      });

      const candidate = customPopup ?? (() => {
        const slot = matchPopupTriggerSlot(hit);
        return slot ? getAds(slot)[0] : undefined;
      })();
      if (!candidate) return;

      if (sanitizeAdTargetUrl(candidate.targetUrl)) {
        // Mo quang cao o tab moi; giu nguyen tab hien tai de nguoi dung quay lai bam xem phim.
        const opened = openAdTargetInNewTab(candidate);
        setAdCooldownStamp(candidate.id, candidate.cooldownMinutes, adAccountKey);
        trackTelemetry(candidate.id, "impression");
        trackTelemetry(candidate.id, "click");
        if (opened) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      setTriggeredPopup(candidate);
      trackTelemetry(candidate.id, "impression");
    };

    window.addEventListener("click", onTriggerClick, { capture: true });
    return () => window.removeEventListener("click", onTriggerClick, { capture: true });
  }, [adAccountKey, isAdminRoute, adsEnabled, adsConfig.masterEnabled, getAds, isAdEligible, pathname, placements, trackTelemetry]);

  // Kich hoat Popunder khi duoc bat trong Admin (15 diem click ti le cao + fallback click dau tien, chung cooldown chong spam).
  useEffect(() => {
    if (isAdminRoute || !adsEnabled || !adsConfig.popunderEnabled) return;
    const popunderAd = getAds("popunder")[0];
    const safePopunderUrl = sanitizeAdTargetUrl(popunderAd?.targetUrl);
    if (!popunderAd || !safePopunderUrl) return;

    const tryOpenPopunder = () => {
      try {
        const last = Number(localStorage.getItem(POPUNDER_TS_KEY) ?? "0");
        if (Date.now() - last < adsConfig.popunderCooldownSec * 1000) return false;
        localStorage.setItem(POPUNDER_TS_KEY, String(Date.now()));
        trackTelemetry(popunderAd.id, "impression");
        trackTelemetry(popunderAd.id, "click");
        window.open(safePopunderUrl, "_blank", "noopener,noreferrer");
        return true;
      } catch {
        return false;
      }
    };

    const isHighIntentPopunderTarget = (el: HTMLElement): boolean => {
      const hit = el.closest("button, a, [role='button'], input[type='search']") as HTMLElement | null;
      if (!hit) return false;
      const label = (hit.getAttribute("aria-label") || hit.textContent || "").toLowerCase();
      const href = hit.closest("a")?.getAttribute("href") || "";
      if (hit.closest("[data-ad-skip], [data-ad-overlay] button")) return true; // 7. Bo qua / dong QC
      if (hit.closest("[data-ad-slot='sponsor_row'], [data-ad-slot='topic_native'], [data-ad-slot='card_corner']")) return true; // 9. Nha tai tro / Topic native
      if (hit.closest("article, [data-movie-card]")) return true; // 2. The phim
      if (href.includes("/xem-phim/") || href.includes("/phim18/xem/")) return true; // 1. Xem phim Hero / CTA
      if (label.includes("phát") || label.includes("play") || label.includes("tạm dừng") || label.includes("pause")) return true; // 3, 8. Play / Pause
      if (label.includes("tập") || href.includes("/tap-")) return true; // 4. Chuyen tap
      if (label.includes("server") || label.includes("vietsub") || label.includes("thuyết minh") || label.includes("lồng tiếng")) return true; // 5. Server / ban dich
      if (label.includes("toàn màn hình") || label.includes("fullscreen")) return true; // 6. Fullscreen
      if (href.includes("/tim-kiem") || label.includes("tìm kiếm") || hit.getAttribute("type") === "search") return true; // 10. Tim kiem
      if (el.closest("nav[aria-label*='trang' i], [data-pagination]") || label.includes("xem tất cả")) return true; // 11. Xem tat ca / phan trang
      if (label.includes("lưu") || label.includes("yêu thích") || label.includes("thích")) return true; // 12. Luu / Thich
      if (href.includes("/phim-ngan") || href.includes("/phim18/clip-ngan") || label.includes("tiếp theo") || label.includes("clip")) return true; // 13. Phim ngan / Reels
      if (href.includes("/the-loai/") || href.includes("/duyet") || label.includes("phim lẻ") || label.includes("phim bộ") || label.includes("4k")) return true; // 14. The loai / bo loc
      return false;
    };

    const onCaptureClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      // Cho phep nut dong/bo qua QC kich hoat popunder neu duoc danh dau, con lai bo qua vung data-no-popunder.
      const isCloseOrSkip = Boolean(target.closest("[data-ad-skip], [data-ad-overlay] button[aria-label*='Đóng']"));
      if (!isCloseOrSkip && target.closest("[data-no-popunder='true']")) return;
      if (isHighIntentPopunderTarget(target)) {
        tryOpenPopunder();
      }
    };

    const onFallbackClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || target.closest("[data-no-popunder='true']")) return;
      tryOpenPopunder(); // 15. Lan click dau tien bat ky ngoai vung cam
    };

    window.addEventListener("click", onCaptureClick, { capture: true });
    window.addEventListener("click", onFallbackClick);
    return () => {
      window.removeEventListener("click", onCaptureClick, { capture: true });
      window.removeEventListener("click", onFallbackClick);
    };
  }, [isAdminRoute, adsEnabled, adsConfig.popunderEnabled, adsConfig.popunderCooldownSec, getAds, trackTelemetry]);

  const value = useMemo<SiteRuntimeValue>(
    () => ({
      site,
      studio,
      adsConfig,
      playerConfig,
      serverNodes,
      placements,
      adsEnabled,
      isMobile,
      viewportReady,
      nowMs,
      movieOverrides,
      movieLogos,
      notices,
      configVersion,
      underAttackMode,
      antiDevToolsEnabled,
      gaMeasurementId,
      getAds,
      getAdById,
      dismissAd,
      triggeredPopup,
      clearTriggeredPopup,
      triggerAdSlot,
      triggerRoomPopup,
      trackTelemetry,
      refreshNow,
      syncConfigVersion,
    }),
    [
      site,
      studio,
      adsConfig,
      playerConfig,
      serverNodes,
      placements,
      adsEnabled,
      isMobile,
      viewportReady,
      nowMs,
      movieOverrides,
      movieLogos,
      notices,
      configVersion,
      underAttackMode,
      antiDevToolsEnabled,
      gaMeasurementId,
      getAds,
      getAdById,
      dismissAd,
      triggeredPopup,
      clearTriggeredPopup,
      triggerAdSlot,
      triggerRoomPopup,
      trackTelemetry,
      refreshNow,
      syncConfigVersion,
    ],
  );

  return (
    <SiteRuntimeContext.Provider value={value}>
      {activeBgUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-10 h-[100lvh] w-screen overflow-hidden select-none"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={activeBgUrl}
            alt=""
            onError={() => setFailedBgUrl(activeBgUrl)}
            style={activeBgStyle}
            className="size-full object-cover object-center opacity-80 brightness-[1.06] contrast-[1.02]"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(4, 5, 8, 0.20) 0%, rgba(4, 5, 8, 0.30) 55%, rgba(4, 5, 8, 0.48) 100%)",
            }}
          />
        </div>
      )}
      {children}
    </SiteRuntimeContext.Provider>
  );
}
