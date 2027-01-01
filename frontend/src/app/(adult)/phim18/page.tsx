"use client";

import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  Flame,
  Loader2,
  Radio,
  Sparkles,
  Trophy,
  Upload,
  Users,
  Video,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { InlineAdRow } from "@/components/ads/PlacementSlot";
import {
  DEFAULT_STUDIO,
  useOptionalSiteRuntime,
  type HeroSlideItem,
  type HeroStudioConfig,
} from "@/components/ads/SiteRuntimeProvider";
import { InFlowAnchoredAds } from "@/components/ads/PlacementSlot";
import { AdultAdGrid } from "@/components/adult/AdultAdGrid";
import { AdultVideoCard, formatDurationClock } from "@/components/adult/AdultVideoCard";
import { GifSplashFrame } from "@/components/layout/BootSplash";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import { HeroBanner, type HeroSlide } from "@/components/movie/HeroBanner";
import { PosterMarqueeBackdrop } from "@/components/movie/PosterMarqueeBackdrop";
import { ScrambleLabel } from "@/components/ui/ScrambleLabel";
import {
  AdultApiError,
  getAdultHub,
  listAdultCatalog,
  normalizeAdultVideoItem,
} from "@/lib/adult-api";
import type { AdultHubData, AdultVideoItem } from "@/lib/adult-types";
import { usePublicAdultConfig } from "@/lib/use-adult-public-config";

const CATALOG_PAGE_SIZE = 12;
const CATALOG_CACHE_TTL_MS = 30_000;
const RECOMMENDED_PAGE_SIZE = 8;
const SSE_RECONNECT_INITIAL_MS = 2000;
const SSE_RECONNECT_MAX_MS = 30000;

interface CatalogCacheEntry {
  items: AdultVideoItem[];
  total: number;
  totalPages: number;
  ts: number;
}

type RawSseVideo = Parameters<typeof normalizeAdultVideoItem>[0] & {
  viewsToday?: unknown;
  todayViews?: unknown;
};

function normalizeRawVideoList(raw: unknown): AdultVideoItem[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((item) => normalizeAdultVideoItem(item as RawSseVideo));
}

function normalizePositiveTodayList(raw: unknown): AdultVideoItem[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((item) => {
      const rec = item as RawSseVideo | null | undefined;
      const count = Number(rec?.viewsToday ?? rec?.todayViews ?? 0);
      return Number.isFinite(count) && count > 0;
    })
    .map((item) => normalizeAdultVideoItem(item as RawSseVideo));
}

function resolveAdultVideoHref(video: AdultVideoItem): string {
  return video.type === "REELS"
    ? `/phim18/clip-ngan?slug=${encodeURIComponent(video.slug)}`
    : `/phim18/xem/${encodeURIComponent(video.slug)}`;
}

function resolveQualityTag(video: AdultVideoItem): string {
  if (video.height >= 2160) return "4K";
  if (video.height >= 1080) return "FHD";
  if (video.height >= 720) return "HD";
  return "18+";
}

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push("ellipsis");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

function mapVideoToHeroSlide(video: AdultVideoItem): HeroSlide {
  const poster = video.thumbUrl || video.posterUrl || null;
  const durationLabel = video.durationSec > 0 ? formatDurationClock(video.durationSec) : null;
  const typeLabel =
    video.type === "HENTAI" ? "Hentai" : video.type === "REELS" ? "Reels" : "Video 18+";

  return {
    id: String(video.id),
    slug: video.slug,
    name: video.title,
    originName: video.uploaderHandle
      ? `@${video.uploaderHandle}`
      : video.uploaderName || "VuaPhimX",
    posterUrl: video.posterUrl || poster,
    thumbUrl: poster,
    year: video.publishedAt ? new Date(video.publishedAt).getFullYear() : null,
    type: video.type,
    quality: resolveQualityTag(video),
    lang: typeLabel,
    time: durationLabel,
    episodeCurrent: durationLabel,
    categories: [],
    countries: [],
    tmdb: null,
    imdb: null,
    provider: "vuaphimx",
    modifiedAt: video.updatedAt || video.publishedAt || null,
    content: video.description || null,
  };
}

function mapVideoToStudioSlide(video: AdultVideoItem, idx: number): HeroSlideItem {
  const href = resolveAdultVideoHref(video);
  const desktopMedia = video.thumbUrl || video.posterUrl || "";
  const mobileMedia = video.posterUrl || video.thumbUrl || "";
  const durationLabel = video.durationSec > 0 ? formatDurationClock(video.durationSec) : "";
  const typeLabel =
    video.type === "HENTAI" ? "Hentai" : video.type === "REELS" ? "Reels" : "18+";

  return {
    id: `vuaphimx-${video.id}`,
    title: video.title,
    subtitle: video.uploaderHandle
      ? `@${video.uploaderHandle}`
      : video.uploaderName || "VuaPhimX Tuyển Chọn",
    originName: video.uploaderHandle
      ? `@${video.uploaderHandle}`
      : video.uploaderName || "VuaPhimX",
    description: video.description || "",
    provider: "vuaphimx",
    // De trong slug tren HeroSlideItem tranh goi API logo TMDB cong khai va tranh SaveButton luu nham ra thu vien chinh.
    slug: "",
    desktopMediaUrl: desktopMedia,
    mobileMediaUrl: mobileMedia,
    desktopThumb: desktopMedia,
    mobileThumb: mobileMedia,
    videoUrl: video.previewUrl || "",
    mobileVideoUrl: video.previewUrl || "",
    mobileVideoAspect: video.type === "REELS" ? "9:16" : "auto",
    titleLogoUrl: "",
    watchUrl: href,
    detailUrl: href,
    badgeText: idx === 0 ? "Tuyển chọn VuaPhimX" : `Nổi bật #${idx + 1}`,
    quality: resolveQualityTag(video),
    lang: typeLabel,
    year: video.publishedAt ? new Date(video.publishedAt).getFullYear() : null,
    episodeCurrent: durationLabel || undefined,
    focalX: 50,
    focalY: 45,
    mediaScale: 100,
    enabled: true,
    startAt: null,
    endAt: null,
    order: idx,
  };
}

export default function AdultHomePage() {
  const searchParams = useSearchParams();
  // Doc truc tiep ?page= tu URL de nut Back khoi phuc dung trang catalog.
  const catalogPage = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);

  const publicConfig = usePublicAdultConfig();
  const runtime = useOptionalSiteRuntime();
  const configVersion = runtime?.configVersion ?? 0;
  const [hub, setHub] = useState<AdultHubData | null>(null);
  const [recommended, setRecommended] = useState<AdultVideoItem[]>([]);
  const [recPage, setRecPage] = useState(1);
  const [recTotalPages, setRecTotalPages] = useState(1);
  const [recLoadingMore, setRecLoadingMore] = useState(false);
  const [liveWatching, setLiveWatching] = useState<AdultVideoItem[] | null>(null);
  const [liveTopToday, setLiveTopToday] = useState<AdultVideoItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [hubError, setHubError] = useState<{ code: string; message: string } | null>(null);

  const [catalogItems, setCatalogItems] = useState<AdultVideoItem[]>([]);
  const [catalogTotalPages, setCatalogTotalPages] = useState(1);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const catalogCacheRef = useRef(new Map<number, CatalogCacheEntry>());
  const catalogPrefetchingRef = useRef(new Set<number>());
  const catalogConfigVersionRef = useRef(configVersion);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [data, recRes] = await Promise.all([
          getAdultHub(),
          listAdultCatalog({
            sort: "likes",
            page: 1,
            size: RECOMMENDED_PAGE_SIZE,
          }).catch(() => null),
        ]);
        if (!cancelled) {
          setHubError(null);
          setHub(data);
          if (recRes) {
            setRecommended(recRes.items);
            setRecPage(1);
            setRecTotalPages(Math.max(1, recRes.totalPages));
          } else {
            setRecommended([]);
            setRecTotalPages(1);
          }
          // getAdultHub da normalize truong viewsToday cho topToday.
          const realTop = data.topToday.filter(
            (item) => Number.isFinite(item.viewsToday) && (item.viewsToday ?? 0) > 0,
          );
          setLiveTopToday(realTop);
        }
      } catch (err) {
        if (!cancelled) {
          const code = err instanceof AdultApiError ? err.code : "ERROR";
          const message =
            err instanceof AdultApiError
              ? err.message
              : "Không tải được dữ liệu kho phim 18+. Vui lòng thử lại.";
          setHubError({ code, message });
          // Giu du lieu cu khi tai lai truc tiep bi loi tam thoi.
          setHub(
            (prev) =>
              prev ?? {
                featured: [],
                nowWatching: [],
                topToday: [],
                reels: [],
                movies: [],
                hentai: [],
                latest: [],
                categories: [],
              },
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [configVersion]);

  const prefetchCatalogPage = useCallback((page: number, totalPages: number, version: number) => {
    if (page < 1 || page > totalPages) return;
    const cached = catalogCacheRef.current.get(page);
    if (cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) return;
    if (catalogPrefetchingRef.current.has(page)) return;
    catalogPrefetchingRef.current.add(page);
    void listAdultCatalog({
      sort: "latest",
      page,
      size: CATALOG_PAGE_SIZE,
    })
      .then((res) => {
        if (catalogConfigVersionRef.current !== version) return;
        catalogCacheRef.current.set(page, {
          items: res.items,
          total: res.totalItems,
          totalPages: Math.max(1, res.totalPages),
          ts: Date.now(),
        });
      })
      .catch(() => {
        // Bo qua loi prefetch de khong anh huong trang hien tai.
      })
      .finally(() => {
        catalogPrefetchingRef.current.delete(page);
      });
  }, []);

  useEffect(() => {
    if (catalogConfigVersionRef.current !== configVersion) {
      catalogConfigVersionRef.current = configVersion;
      catalogCacheRef.current.clear();
      catalogPrefetchingRef.current.clear();
    }
    let cancelled = false;
    async function loadCatalog() {
      const cached = catalogCacheRef.current.get(catalogPage);
      if (cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
        if (cancelled) return;
        setCatalogItems(cached.items);
        setCatalogTotalPages(cached.totalPages);
        setCatalogLoading(false);
        prefetchCatalogPage(catalogPage + 1, cached.totalPages, configVersion);
        prefetchCatalogPage(catalogPage - 1, cached.totalPages, configVersion);
        return;
      }
      try {
        const res = await listAdultCatalog({
          sort: "latest",
          page: catalogPage,
          size: CATALOG_PAGE_SIZE,
        });
        if (cancelled) return;
        const nextTotalPages = Math.max(1, res.totalPages);
        catalogCacheRef.current.set(catalogPage, {
          items: res.items,
          total: res.totalItems,
          totalPages: nextTotalPages,
          ts: Date.now(),
        });
        setCatalogItems(res.items);
        setCatalogTotalPages(nextTotalPages);
        prefetchCatalogPage(catalogPage + 1, nextTotalPages, configVersion);
        prefetchCatalogPage(catalogPage - 1, nextTotalPages, configVersion);
      } catch {
        if (!cancelled) setCatalogItems((prev) => prev);
      } finally {
        if (!cancelled) setCatalogLoading(false);
      }
    }
    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [catalogPage, configVersion, prefetchCatalogPage]);

  const handleCatalogPageChange = useCallback(
    (nextPage: number) => {
      if (nextPage === catalogPage) return;
      const cached = catalogCacheRef.current.get(nextPage);
      if (cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
        setCatalogItems(cached.items);
        setCatalogTotalPages(cached.totalPages);
        setCatalogLoading(false);
      } else {
        setCatalogLoading(true);
      }
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (nextPage <= 1) url.searchParams.delete("page");
        else url.searchParams.set("page", String(nextPage));
        // Giu nguyen window.history.state de khong mat state noi bo cua Next.js.
        window.history.replaceState(window.history.state, "", url.toString());
        document.getElementById("kham-pha-tat-ca")?.scrollIntoView({ behavior: "auto", block: "start" });
      }
    },
    [catalogPage],
  );

  const handleLoadMoreRecommended = useCallback(async () => {
    if (recLoadingMore || recPage >= recTotalPages) return;
    const nextPage = recPage + 1;
    setRecLoadingMore(true);
    try {
      const res = await listAdultCatalog({
        sort: "likes",
        page: nextPage,
        size: RECOMMENDED_PAGE_SIZE,
      });
      setRecommended((prev) => {
        const seen = new Set(prev.map((v) => String(v.id)));
        const appended = res.items.filter((v) => !seen.has(String(v.id)));
        return [...prev, ...appended];
      });
      setRecPage(nextPage);
      setRecTotalPages(Math.max(1, res.totalPages));
    } catch {
      // Giu nguyen danh sach dang co khi tai them bi loi.
    } finally {
      setRecLoadingMore(false);
    }
  }, [recLoadingMore, recPage, recTotalPages]);

  const flags = useMemo(() => {
    return {
      reelsEnabled: hub?.flags?.reelsEnabled ?? publicConfig.reelsEnabled ?? true,
      moviesEnabled: hub?.flags?.moviesEnabled ?? publicConfig.moviesEnabled ?? true,
      hentaiEnabled: hub?.flags?.hentaiEnabled ?? publicConfig.hentaiEnabled ?? true,
      roomsEnabled: hub?.flags?.roomsEnabled ?? publicConfig.roomsEnabled ?? true,
      communityEnabled: hub?.flags?.communityEnabled ?? publicConfig.communityEnabled ?? true,
      leaderboardEnabled: hub?.flags?.leaderboardEnabled ?? publicConfig.leaderboardEnabled ?? true,
      nowWatchingEnabled: hub?.flags?.nowWatchingEnabled ?? publicConfig.nowWatchingEnabled ?? true,
      topTodayEnabled: hub?.flags?.topTodayEnabled ?? publicConfig.topTodayEnabled ?? true,
    };
  }, [hub?.flags, publicConfig]);

  // Ket noi SSE thoi gian thuc cho "Dang duoc xem" va "Xem nhieu nhat hom nay" kem reconnect backoff.
  useEffect(() => {
    if (
      (!flags.nowWatchingEnabled && !flags.topTodayEnabled) ||
      typeof EventSource === "undefined"
    ) {
      return;
    }
    let disposed = false;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelayMs = SSE_RECONNECT_INITIAL_MS;

    const cleanupCurrent = () => {
      if (es) {
        es.onopen = null;
        es.onmessage = null;
        es.onerror = null;
        es.close();
        es = null;
      }
    };

    const onSnapshot = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as { nowWatching?: unknown; topToday?: unknown };
        const watching = normalizeRawVideoList(parsed?.nowWatching);
        if (watching) setLiveWatching(watching);
        const top = normalizePositiveTodayList(parsed?.topToday);
        if (top) setLiveTopToday(top);
      } catch {
        // Bo qua goi SSE sai dinh dang.
      }
    };
    const onNowWatching = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as { items?: unknown } | unknown[];
        const rawList = Array.isArray(parsed) ? parsed : parsed?.items;
        const items = normalizeRawVideoList(rawList);
        if (items) setLiveWatching(items);
      } catch {
        // Bo qua goi SSE sai dinh dang.
      }
    };
    const onTopToday = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as { items?: unknown } | unknown[];
        const rawList = Array.isArray(parsed) ? parsed : parsed?.items;
        const items = normalizePositiveTodayList(rawList);
        if (items) setLiveTopToday(items);
      } catch {
        // Bo qua goi SSE sai dinh dang.
      }
    };

    const connect = () => {
      if (disposed) return;
      cleanupCurrent();
      const source = new EventSource("/api/adult/events");
      es = source;
      source.onopen = () => {
        retryDelayMs = SSE_RECONNECT_INITIAL_MS;
      };
      source.addEventListener("snapshot", onSnapshot as EventListener);
      source.addEventListener("now-watching", onNowWatching as EventListener);
      source.addEventListener("now_watching", onNowWatching as EventListener);
      source.addEventListener("top-today", onTopToday as EventListener);
      source.addEventListener("top_today", onTopToday as EventListener);
      source.onmessage = onNowWatching;
      source.onerror = () => {
        cleanupCurrent();
        if (disposed) return;
        const delay = retryDelayMs;
        retryDelayMs = Math.min(SSE_RECONNECT_MAX_MS, retryDelayMs * 2);
        retryTimer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      cleanupCurrent();
    };
  }, [flags.nowWatchingEnabled, flags.topTodayEnabled]);

  const featuredList = useMemo(
    () => (hub?.featured?.length ? hub.featured : hub?.latest?.slice(0, 6) ?? []),
    [hub],
  );

  const heroSlides = useMemo<HeroSlide[]>(
    () => featuredList.map(mapVideoToHeroSlide),
    [featuredList],
  );

  const baseHeroConfig = runtime?.studio.adultHero ?? runtime?.studio.hero ?? DEFAULT_STUDIO.hero;
  const heroStudioOverride = useMemo<HeroStudioConfig>(() => {
    const fallbackSlides = featuredList.map((video, idx) => mapVideoToStudioSlide(video, idx));
    return {
      ...baseHeroConfig,
      slides: baseHeroConfig.slides.length > 0 ? baseHeroConfig.slides : fallbackSlides,
    };
  }, [baseHeroConfig, featuredList]);

  const nowWatchingItems = liveWatching ?? hub?.nowWatching ?? [];
  const topTodayItems = liveTopToday ?? [];

  const recommendedPosters = useMemo(
    () =>
      recommended
        .map((item) => item.posterUrl || item.thumbUrl || "")
        .filter((url): url is string => Boolean(url)),
    [recommended],
  );

  const primaryQuickJumpTabs = useMemo(() => {
    const items: Array<{
      id: string;
      title: string;
      hint: string;
      icon: typeof Film;
    }> = [];
    if (flags.moviesEnabled) {
      items.push({
        id: "section-phim-sex",
        title: "Phim sex",
        hint: "Video chọn lọc",
        icon: Film,
      });
    }
    if (flags.hentaiEnabled) {
      items.push({
        id: "section-hentai",
        title: "Hentai",
        hint: "Anime 18+",
        icon: Sparkles,
      });
    }
    if (flags.reelsEnabled) {
      items.push({
        id: "section-reels",
        title: "Reels",
        hint: "Clip dọc 9:16",
        icon: Clapperboard,
      });
    }
    return items;
  }, [flags.hentaiEnabled, flags.moviesEnabled, flags.reelsEnabled]);

  const handleQuickJump = useCallback((targetId: string) => {
    if (typeof document === "undefined") return;
    document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const quickEntries = useMemo(() => {
    const items: Array<{ href: string; title: string; icon: typeof Clapperboard }> = [];
    if (flags.reelsEnabled) {
      items.push({ href: "/phim18/clip-ngan", title: "Reels", icon: Clapperboard });
    }
    if (flags.moviesEnabled) {
      items.push({ href: "/phim18/video", title: "Phim sex", icon: Film });
    }
    if (flags.hentaiEnabled) {
      items.push({ href: "/phim18/hentai", title: "Hentai", icon: Sparkles });
    }
    items.push({ href: "/phim18/moi", title: "Mới cập nhật", icon: Flame });
    if (flags.roomsEnabled) {
      items.push({ href: "/phim18/xem-chung", title: "Xem chung", icon: Video });
    }
    items.push({ href: "/phim18/ban-be", title: "Bạn bè", icon: Users });
    if (flags.leaderboardEnabled) {
      items.push({ href: "/phim18/bang-xep-hang", title: "BXH", icon: Trophy });
    }
    return items;
  }, [flags]);

  const pageNumbers = useMemo(
    () => buildPageNumbers(catalogPage, catalogTotalPages),
    [catalogPage, catalogTotalPages],
  );

  if (loading && !hub) {
    return <GifSplashFrame siteName="VuaPhimX" siteSlogan="Đang tải không gian 18+..." />;
  }

  return (
    <div className="w-full pb-12">
      {/* Hero Banner chuan VuaPhim voi hieu ung GSAP + Image->Video shift */}
      {heroSlides.length > 0 ? (
        <div className="motion-fade-up">
          <HeroBanner slides={heroSlides} studioOverride={heroStudioOverride} />
        </div>
      ) : (
        <section className="motion-fade-up relative flex min-h-[440px] w-full items-end overflow-hidden border-b border-border bg-gradient-to-br from-surface via-canvas to-brand/10 px-4 pb-12 pt-24 sm:px-8 md:pl-20 md:pr-8 lg:pl-[calc(5.25rem+var(--ad-safe-x,0px))] lg:pr-[calc(5.25rem+var(--ad-safe-x,0px))]">
          <div className="relative z-10 max-w-2xl space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-brand/35 bg-brand/12 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-brand">
              Không gian riêng tư 18+
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight text-fg sm:text-4xl">
              <BrandWordmark variant="adult" /> — Rạp chiếu riêng tư
            </h1>
            <p className="text-sm leading-relaxed text-muted">
              {hubError
                ? hubError.message
                : "Kho video chưa có mục nổi bật. Bạn có thể tải lên video đầu tiên hoặc quét đồng bộ từ Cloudflare R2 trong trang quản trị."}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {hubError?.code === "UNAUTHORIZED" ? (
                <Link
                  href="/login?next=%2Fphim18"
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-xs font-bold text-brand-fg shadow-lg transition hover:brightness-105"
                >
                  <span>Đăng nhập để xem Phim 18+</span>
                </Link>
              ) : hubError ? (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-xs font-bold text-brand-fg shadow-lg transition hover:brightness-105"
                >
                  <span>Xác nhận lại &amp; tải lại</span>
                </button>
              ) : (
                <Link
                  href="/phim18/dang-video"
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-xs font-bold text-brand-fg shadow-lg transition hover:brightness-105"
                >
                  <Upload className="size-4" />
                  <span>Đăng video ngay</span>
                </Link>
              )}
              <Link
                href="/phim18/tai-khoan"
                className="inline-flex h-11 items-center gap-2 rounded-full border border-border bg-surface/90 px-5 text-xs font-semibold text-fg transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:border-brand/50 hover:bg-surface-hover active:scale-[0.96]"
              >
                <Sparkles className="size-4 text-brand" />
                <span>Hồ sơ &amp; Đăng ký Uploader</span>
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Cac dai noi dung ben duoi HeroBanner */}
      <div className="mx-auto w-full max-w-[1680px] space-y-9 px-4 pt-6 sm:px-8 md:pl-20 md:pr-8 lg:pl-[calc(5.25rem+var(--ad-safe-x,0px))] lg:pr-[calc(5.25rem+var(--ad-safe-x,0px))]">
        {/* Thanh chuyen nhanh 3 muc chinh (Phim sex | Hentai | Reels) */}
        {primaryQuickJumpTabs.length > 0 && (
          <nav
            aria-label="Chuyển nhanh 3 mục chính"
            className="motion-fade-up rounded-2xl border border-border bg-surface/90 p-1.5 shadow-sm backdrop-blur-sm"
          >
            <div
              className={`grid gap-1.5 ${
                primaryQuickJumpTabs.length === 3
                  ? "grid-cols-3"
                  : primaryQuickJumpTabs.length === 2
                    ? "grid-cols-2"
                    : "grid-cols-1"
              }`}
            >
              {primaryQuickJumpTabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <a
                    key={tab.id}
                    href={`#${tab.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      handleQuickJump(tab.id);
                    }}
                    className="group flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-transparent bg-canvas/65 px-1.5 py-2 text-center transition-[transform,border-color,background-color] duration-150 hover:border-brand/45 hover:bg-brand/10 active:scale-[0.98] sm:flex-row sm:justify-start sm:gap-2 sm:px-4 sm:py-3 sm:text-left"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand/12 text-brand transition-colors group-hover:bg-brand group-hover:text-brand-fg sm:size-9">
                      <Icon className="size-3.5 sm:size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block whitespace-nowrap text-xs font-bold leading-tight text-fg group-hover:text-brand sm:truncate sm:text-sm">
                        {tab.title}
                      </span>
                      <span className="hidden truncate text-[11px] text-muted sm:block">
                        {tab.hint}
                      </span>
                    </span>
                  </a>
                );
              })}
            </div>
          </nav>
        )}

        {/* Thanh pill truy cap nhanh 1 hang ngang gon gang cho mobile-first */}
        <nav
          aria-label="Hạng mục VuaPhimX"
          className="motion-fade-up no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 overscroll-x-contain"
        >
          {quickEntries.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="group inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-border bg-surface/85 px-3.5 text-xs font-semibold text-fg transition-[transform,border-color,background-color] duration-150 hover:border-brand/50 hover:bg-surface-hover active:scale-[0.97]"
              >
                <Icon className="size-3.5 shrink-0 text-brand" />
                <span className="whitespace-nowrap">{item.title}</span>
              </Link>
            );
          })}
          <Link
            href="/phim18/dang-video"
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg shadow-sm transition-transform duration-150 hover:brightness-105 active:scale-[0.97]"
          >
            <Upload className="size-3.5 shrink-0" />
            <span className="whitespace-nowrap">Đăng video</span>
          </Link>
        </nav>

        {loading && (
          <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 sm:gap-4 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, idx) => (
              <div
                key={idx}
                className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface"
              >
                <div className="aspect-video w-full animate-pulse bg-surface-strong/60" />
                <div className="space-y-2 p-2.5 sm:p-3">
                  <div className="h-3.5 w-4/5 animate-pulse rounded bg-surface-strong/70" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-surface-strong/50" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 3 muc noi dung chinh tach bach ro rang ngay duoi thanh chuyen nhanh */}
        {/* Phim sex */}
        {flags.moviesEnabled && (hub?.movies?.length ?? 0) > 0 && (
          <div data-ad-anchor="adult-movies" data-ad-anchor-label="Phim sex (18+)">
            <InFlowAnchoredAds anchorId="adult-movies" side="before" className="mb-3" />
            <AdultAdGrid placement="banner_07" />
            <VideoStripSection
              id="section-phim-sex"
              title="Phim sex"
              subtitle="Chất lượng cao FHD / 4K chọn lọc"
              href="/phim18/video"
              videos={hub?.movies ?? []}
            />
            <InFlowAnchoredAds anchorId="adult-movies" side="after" className="mt-3" />
          </div>
        )}

        {/* Hentai */}
        {flags.hentaiEnabled && (hub?.hentai?.length ?? 0) > 0 && (
          <div data-ad-anchor="adult-hentai" data-ad-anchor-label="Hentai (18+)">
            <InFlowAnchoredAds anchorId="adult-hentai" side="before" className="mb-3" />
            <AdultAdGrid placement="banner_08" />
            <VideoStripSection
              id="section-hentai"
              dividerTop
              pillLabel="Anime 18+"
              title="Hentai"
              subtitle="Tuyển tập anime 18+ phụ đề sắc nét"
              href="/phim18/hentai"
              videos={hub?.hentai ?? []}
            />
            <InFlowAnchoredAds anchorId="adult-hentai" side="after" className="mt-3" />
          </div>
        )}

        {/* Reels 9:16 */}
        {flags.reelsEnabled && (hub?.reels?.length ?? 0) > 0 && (
          <div data-ad-anchor="adult-reels" data-ad-anchor-label="Reels (18+)">
            <InFlowAnchoredAds anchorId="adult-reels" side="before" className="mb-3" />
            <AdultAdGrid placement="banner_09" />
            <VideoStripSection
              id="section-reels"
              dividerTop
              pillLabel="Clip dọc 9:16"
              title="Reels"
              subtitle="Clip ngắn dọc 9:16 lướt mượt"
              href="/phim18/clip-ngan"
              videos={hub?.reels ?? []}
              aspect="portrait"
            />
            <InFlowAnchoredAds anchorId="adult-reels" side="after" className="mt-3" />
          </div>
        )}

        <AdultAdGrid showNotice placement="header_banner" />

        {/* Dang duoc xem (SSE realtime) */}
        {flags.nowWatchingEnabled && nowWatchingItems.length > 0 && (
          <VideoStripSection
            dividerTop
            title="Đang được xem"
            subtitle="Phát trực tiếp"
            badge={
              <span className="inline-flex items-center gap-1 rounded-full border border-brand/35 bg-brand/12 px-2.5 py-0.5 text-[10px] font-bold text-brand">
                <Radio className="size-3 animate-pulse" />
                <span>Trực tiếp</span>
              </span>
            }
            href="/phim18/moi"
            videos={nowWatchingItems}
          />
        )}

        {/* Xem nhieu nhat hom nay (chi hien video co luot xem that hom nay > 0) */}
        {flags.topTodayEnabled && topTodayItems.length > 0 && (
          <VideoStripSection
            title="Xem nhiều nhất hôm nay"
            subtitle="Top video thu hút lượt xem cao nhất trong ngày"
            href="/phim18/bang-xep-hang"
            videos={topTodayItems}
          />
        )}

        <InlineAdRow />

        {/* De xuat cho ban co phan trang Xem them tu catalog that */}
        {recommended.length > 0 && (
          <section
            aria-label="Đề xuất cho bạn"
            className="motion-fade-up relative overflow-hidden rounded-3xl border border-border bg-surface/85 p-4 sm:p-5"
          >
            <PosterMarqueeBackdrop
              images={recommendedPosters}
              durationSec={46}
              opacityClassName="opacity-[0.52]"
            />
            <div className="relative z-10 space-y-3.5">
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="border-0 text-lg font-bold tracking-tight text-fg sm:text-xl">
                    Đề xuất cho bạn
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Những video được yêu thích nhất trên VuaPhimX
                  </p>
                </div>
                {recPage < recTotalPages && (
                  <button
                    type="button"
                    disabled={recLoadingMore}
                    onClick={() => void handleLoadMoreRecommended()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-3.5 py-1.5 text-xs font-semibold text-brand transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/60 hover:bg-brand/18 active:scale-[0.96] disabled:opacity-50"
                  >
                    <span>{recLoadingMore ? "Đang tải..." : "Xem thêm"}</span>
                    <ChevronRight className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 sm:gap-3 lg:grid-cols-4">
                {recommended.map((video) => {
                  const thumb = video.thumbUrl || video.posterUrl || "";
                  return (
                    <Link
                      key={`rec-${video.id}`}
                      href={resolveAdultVideoHref(video)}
                      prefetch={false}
                      data-tv-focus="true"
                      className="group relative flex min-w-0 items-center gap-2.5 rounded-2xl border border-border bg-canvas/85 p-2 transition-[transform,border-color] duration-150 ease-[var(--ease-out)] hover:border-brand/50 active:scale-[0.97]"
                    >
                      <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-xl bg-surface">
                        {thumb && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={thumb}
                            alt={video.title}
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-xs font-bold leading-snug text-fg transition-colors group-hover:text-brand">
                          {video.title}
                        </p>
                        <p className="mt-1 truncate text-[10px] text-muted">
                          {video.durationSec > 0 ? `${formatDurationClock(video.durationSec)} · ` : ""}
                          {(video.viewCount ?? 0).toLocaleString("vi-VN")} xem
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* The loai dang bat */}
        {(hub?.categories?.length ?? 0) > 0 && (
          <section className="motion-fade-up space-y-3.5">
            <h2 className="border-0 text-lg font-bold tracking-tight text-fg sm:text-xl">
              <ScrambleLabel text="Thể loại VuaPhimX" triggerOnView />
            </h2>
            <div className="flex flex-wrap gap-2">
              {(hub?.categories ?? [])
                .filter((c) => c.enabled)
                .map((cat) => (
                  <Link
                    key={cat.slug}
                    href={`/phim18/the-loai/${encodeURIComponent(cat.slug)}`}
                    className="inline-flex min-h-[38px] items-center rounded-full border border-border bg-surface/80 px-3.5 py-1.5 text-xs font-semibold text-fg/85 transition hover:border-brand/50 hover:text-brand"
                  >
                    {cat.name}
                  </Link>
                ))}
            </div>
          </section>
        )}

        {/* Kham pha tat ca co phan trang 1, 2, 3... */}
        <section id="kham-pha-tat-ca" className="motion-fade-up scroll-mt-20 space-y-4">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h2 className="border-0 text-lg font-bold tracking-tight text-fg sm:text-xl">
                <ScrambleLabel text="Khám phá tất cả" triggerOnView />
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Duyệt toàn bộ kho video mới nhất theo từng trang
              </p>
            </div>
            <Link
              href="/phim18/tim-kiem"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-3.5 py-1.5 text-xs font-semibold text-brand transition hover:border-brand/60 hover:bg-brand/18"
            >
              <span>Bộ lọc nâng cao</span>
              <ChevronRight className="size-3.5" />
            </Link>
          </div>

          {catalogLoading && catalogItems.length === 0 ? (
            <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 sm:gap-4 lg:grid-cols-4">
              {Array.from({ length: 8 }, (_, idx) => (
                <div
                  key={idx}
                  className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface"
                >
                  <div className="aspect-video w-full animate-pulse bg-surface-strong/60" />
                  <div className="space-y-2 p-2.5 sm:p-3">
                    <div className="h-3.5 w-4/5 animate-pulse rounded bg-surface-strong/70" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-surface-strong/50" />
                  </div>
                </div>
              ))}
            </div>
          ) : catalogItems.length > 0 ? (
            <div className="relative min-h-[320px]">
              {catalogLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-none absolute right-2 top-2 z-20 inline-flex items-center gap-1.5 rounded-full border border-brand/35 bg-canvas/90 px-3 py-1 text-[11px] font-semibold text-brand shadow-md backdrop-blur-sm"
                >
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>Đang tải trang {catalogPage}...</span>
                </div>
              )}
              <div
                className={`grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2 sm:gap-4 lg:grid-cols-4 transition-opacity duration-150 ${
                  catalogLoading ? "pointer-events-none opacity-60" : "opacity-100"
                }`}
              >
                {catalogItems.map((video) => (
                  <AdultVideoCard
                    key={`all-${video.id}`}
                    video={video}
                    aspect={video.type === "REELS" ? "portrait" : "landscape"}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-border bg-surface/60 p-8 text-center text-xs text-muted">
              Chưa có video nào ở trang này.
            </div>
          )}

          {catalogTotalPages > 1 && (
            <nav
              aria-label="Phân trang kho video VuaPhimX"
              className="flex flex-wrap items-center justify-center gap-1.5 pt-2"
            >
              <button
                type="button"
                disabled={catalogPage <= 1}
                onClick={() => handleCatalogPageChange(Math.max(1, catalogPage - 1))}
                aria-label="Trang trước"
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition hover:border-brand/50 hover:bg-surface-hover disabled:opacity-40"
              >
                <ChevronLeft className="size-3.5" />
                <span className="hidden sm:inline">Trước</span>
              </button>

              {pageNumbers.map((item, idx) =>
                item === "ellipsis" ? (
                  <span key={`e-${idx}`} className="px-1.5 text-xs text-muted">
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    aria-current={item === catalogPage ? "page" : undefined}
                    onClick={() => handleCatalogPageChange(item)}
                    className={`grid h-9 min-w-9 place-items-center rounded-xl px-2.5 text-xs font-bold tabular-nums transition ${
                      item === catalogPage
                        ? "bg-brand text-brand-fg shadow-sm"
                        : "border border-border bg-surface text-fg/85 hover:border-brand/50 hover:text-brand"
                    }`}
                  >
                    {item}
                  </button>
                ),
              )}

              <button
                type="button"
                disabled={catalogPage >= catalogTotalPages}
                onClick={() => handleCatalogPageChange(Math.min(catalogTotalPages, catalogPage + 1))}
                aria-label="Trang sau"
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition hover:border-brand/50 hover:bg-surface-hover disabled:opacity-40"
              >
                <span className="hidden sm:inline">Sau</span>
                <ChevronRight className="size-3.5" />
              </button>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}

function VideoStripSection({
  id,
  pillLabel,
  dividerTop = false,
  title,
  subtitle,
  href,
  videos,
  badge,
  aspect = "landscape",
}: {
  id?: string;
  pillLabel?: string;
  dividerTop?: boolean;
  title: string;
  subtitle?: string;
  href: string;
  videos: AdultVideoItem[];
  badge?: ReactNode;
  aspect?: "landscape" | "portrait";
}) {
  return (
    <section
      id={id}
      className={`motion-fade-up space-y-4 ${id ? "scroll-mt-20" : ""} ${
        dividerTop ? "border-t border-border/70 pt-8" : ""
      }`}
    >
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          {pillLabel && (
            <span className="mb-1.5 inline-flex items-center rounded-full border border-brand/30 bg-brand/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand">
              {pillLabel}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="border-0 text-lg font-bold tracking-tight text-fg sm:text-xl">
              <ScrambleLabel text={title} triggerOnView />
            </h2>
            {badge}
          </div>
          {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
        </div>
        <Link
          href={href}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-3.5 py-1.5 text-xs font-semibold text-brand transition hover:border-brand/60 hover:bg-brand/18"
        >
          <span>Xem tất cả</span>
          <ChevronRight className="size-3.5" />
        </Link>
      </div>

      <div
        className={`grid gap-2.5 sm:gap-4 ${
          aspect === "portrait"
            ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"
            : "grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4"
        }`}
      >
        {videos.map((video) => (
          <AdultVideoCard key={String(video.id)} video={video} aspect={aspect} />
        ))}
      </div>
    </section>
  );
}
