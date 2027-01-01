"use client";

import { Clock, Flame } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { SaveButton } from "@/components/library/SaveButton";
import { MovieCard } from "@/components/movie/MovieCard";
import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import { Podium3D, type Podium3DItem, type PodiumRank } from "@/components/ui/Podium3D";
import { EmptyState } from "@/components/ui/States";
import {
  badgeLabel,
  formatCount,
  getBestMovieImage,
  getFallbackMovieImage,
  typeLabel,
} from "@/lib/format";
import { animateBxhView, captureBxhFlipState, type BxhFlipState } from "@/lib/gsap-ui";
import { movieInfoHref } from "@/lib/movie-routes";
import { resolveNameTierClass } from "@/lib/name-tier";
import type { TrendingMovieItem } from "@/lib/types";

export type TrendingTypeFilter = "all" | "phim-bo" | "phim-le";
export type TrendingWindowFilter = "all" | "week" | "today";
type TrendingMode = "movies" | "viewers";

interface SiteViewerWatchEntry {
  rank: number;
  tier?: string | null;
  color?: string | null;
  userId: string;
  handle?: string | null;
  displayName: string;
  avatarUrl?: string | null;
  watchSeconds: number;
  watchHours: number;
  vipActive?: boolean;
  communityRole?: string | null;
}

interface TrendingRankViewProps {
  items: TrendingMovieItem[];
  activeType: TrendingTypeFilter;
  activeWindow: TrendingWindowFilter;
}

const TYPE_OPTIONS: Array<{ value: TrendingTypeFilter; label: string }> = [
  { value: "all", label: "Tất cả" },
  { value: "phim-bo", label: "Phim bộ" },
  { value: "phim-le", label: "Phim lẻ" },
];

const WINDOW_OPTIONS: Array<{ value: TrendingWindowFilter; label: string }> = [
  { value: "all", label: "Mọi lúc" },
  { value: "week", label: "Tuần này" },
  { value: "today", label: "Hôm nay" },
];

function trendingHref(type: TrendingTypeFilter, window: TrendingWindowFilter): string {
  const qs = new URLSearchParams();
  if (type !== "all") qs.set("type", type);
  if (window !== "all") qs.set("window", window);
  const query = qs.toString();
  return query ? `/kham-pha?${query}` : "/kham-pha";
}

function movieDetailHref(item: TrendingMovieItem): string {
  const safeSlug = item.movie.slug?.trim();
  return safeSlug ? movieInfoHref(safeSlug, item.movie.provider) : "/phimhay";
}

function itemViewCount(item: TrendingMovieItem, activeWindow: TrendingWindowFilter): number {
  return activeWindow === "all" ? item.views : Math.max(0, item.periodViews ?? 0);
}

function viewsLabel(item: TrendingMovieItem, activeWindow: TrendingWindowFilter): string {
  const count = itemViewCount(item, activeWindow);
  if (count > 0) return `${formatCount(count)} lượt xem`;
  return activeWindow === "all" ? "Đề xuất nổi bật" : "0 lượt xem";
}

function formatWatchDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe >= 3600) {
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    return mins > 0 ? `${hrs}g ${mins}p` : `${hrs} giờ`;
  }
  if (safe >= 60) {
    return `${Math.floor(safe / 60)} phút`;
  }
  return `${safe} giây`;
}

/**
 * Bang xep hang xu huong xem nhieu nhat:
 * - Che do Phim xep hang cao (Top 3 podium 3D bac thang 2-1-3 + luoi tu #4)
 * - Che do Xem nhieu gio nhat (du lieu that tu heartbeat nguoi dung da dang nhap).
 */
export function TrendingRankView({
  items,
  activeType,
  activeWindow,
}: TrendingRankViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const flipStateRef = useRef<BxhFlipState>(null);
  const [mode, setMode] = useState<TrendingMode>("movies");
  const [viewersState, setViewersState] = useState<{
    key: string;
    list: SiteViewerWatchEntry[];
  }>({ key: "", list: [] });

  const viewersQueryKey = activeWindow === "today" ? "day" : activeWindow;
  const viewersLoading = mode === "viewers" && viewersState.key !== viewersQueryKey;
  const viewers = useMemo(
    () => (viewersState.key === viewersQueryKey ? viewersState.list : []),
    [viewersState, viewersQueryKey],
  );

  const podium = useMemo(() => items.slice(0, 3), [items]);
  const rest = useMemo(() => items.slice(3), [items]);
  const totalTopViews = useMemo(
    () => items.reduce((acc, item) => acc + itemViewCount(item, activeWindow), 0),
    [items, activeWindow],
  );

  useEffect(() => {
    if (mode !== "movies") return;
    const prevFlip = flipStateRef.current;
    flipStateRef.current = null;
    return animateBxhView(containerRef.current, prevFlip);
  }, [activeType, activeWindow, items, mode]);

  useEffect(() => {
    if (mode !== "viewers") return;
    let cancelled = false;
    async function loadTopViewers() {
      try {
        const res = await fetch(
          `/api/movies/leaderboard/top-viewers?window=${encodeURIComponent(viewersQueryKey)}&limit=50`,
          { cache: "no-store", credentials: "include" },
        );
        const parsed = res.ok
          ? ((await res.json().catch(() => null)) as { data?: SiteViewerWatchEntry[] } | null)
          : null;
        if (!cancelled) {
          setViewersState({
            key: viewersQueryKey,
            list: Array.isArray(parsed?.data) ? parsed.data : [],
          });
        }
      } catch {
        if (!cancelled) {
          setViewersState({ key: viewersQueryKey, list: [] });
        }
      }
    }
    void loadTopViewers();
    return () => {
      cancelled = true;
    };
  }, [mode, viewersQueryKey]);

  const handleCaptureFlip = useCallback(() => {
    flipStateRef.current = captureBxhFlipState(containerRef.current);
  }, []);

  const handleSelectMode = useCallback((next: TrendingMode) => {
    setMode(next);
  }, []);

  const moviePodiumItems = useMemo<Podium3DItem[]>(() => {
    return podium.map((item, idx) => {
      const rank = Math.min(3, Math.max(1, item.rank > 0 ? item.rank : idx + 1)) as PodiumRank;
      const { movie } = item;
      const href = movieDetailHref(item);
      const imgSrc = getBestMovieImage(movie, "portrait");
      const fallbackSrc = getFallbackMovieImage(movie, "portrait");
      const epBadge = badgeLabel(movie);
      const kindLabel = typeLabel(movie.type);
      const count = itemViewCount(item, activeWindow);

      return {
        id: `${movie.provider}:${movie.slug}`,
        rank,
        title: movie.name,
        subtitle: movie.originName || [movie.year, kindLabel].filter(Boolean).join(" • ") || null,
        metricLabel:
          activeWindow === "all"
            ? "Lượt xem"
            : activeWindow === "week"
              ? "Trong tuần"
              : "Hôm nay",
        metricValue: count > 0 ? formatCount(count) : activeWindow === "all" ? "Đề xuất" : "0",
        posterUrl: imgSrc,
        posterFallbackUrl: fallbackSrc,
        href,
        badge: epBadge || movie.quality || null,
        flipId: `${movie.provider}:${movie.slug}`,
        gsapPodium: true,
        mediaOverlay: <SaveButton movie={movie} className="absolute right-2 top-2 z-10" />,
        metaSlot: (
          <div className="flex flex-wrap items-center justify-center gap-1">
            {movie.year && (
              <span className="rounded-md bg-chip px-1.5 py-0.5 text-[10px] font-medium text-fg/80">
                {movie.year}
              </span>
            )}
            {movie.quality && (
              <span className="rounded-md bg-brand/15 px-1.5 py-0.5 text-[10px] font-semibold text-brand">
                {movie.quality}
              </span>
            )}
          </div>
        ),
      };
    });
  }, [podium, activeWindow]);

  const viewerPodiumItems = useMemo<Podium3DItem[]>(() => {
    return viewers.slice(0, 3).map((viewer, idx) => {
      const rank = Math.min(3, Math.max(1, viewer.rank || idx + 1)) as PodiumRank;
      const tierCls = resolveNameTierClass(
        rank === 1 ? "top1" : rank === 2 ? "top2" : "top3",
      );
      const frameBadge = resolveAvatarBadge({
        vipActive: viewer.vipActive,
        communityRole: viewer.communityRole,
      });
      return {
        id: viewer.userId,
        rank,
        title: viewer.displayName,
        subtitle: viewer.handle ? `@${viewer.handle}` : "Thành viên",
        titleClassName: tierCls || "font-bold text-fg",
        metricLabel: "Thời gian xem",
        metricValue: formatWatchDuration(viewer.watchSeconds),
        avatarNode: (
          <AvatarWithFrame
            src={viewer.avatarUrl || null}
            alt={viewer.displayName}
            fallbackText={viewer.displayName}
            badge={frameBadge}
            containWings
            size={rank === 1 ? 74 : rank === 2 ? 62 : 58}
          />
        ),
        metaSlot: (
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-chip px-2 py-0.5 font-mono text-[10px] font-semibold text-muted tabular-nums">
            <Clock className="size-3 text-brand" />
            {viewer.watchHours.toFixed(2)} giờ
          </span>
        ),
      };
    });
  }, [viewers]);

  const viewerRest = useMemo(() => viewers.slice(3), [viewers]);

  return (
    <div ref={containerRef} className="space-y-8">
      {/* Tieu de BXH + chuyen che do */}
      <div className="motion-fade-up flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-surface/95 px-4 py-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="h-6 w-1 rounded-full bg-gradient-to-b from-sky-400 to-blue-600 shadow-[0_0_10px_rgba(56,189,248,0.6)]"
          />
          <div>
            <h2
              data-gsap-bxh-title=""
              className="text-sm font-extrabold uppercase tracking-wider text-fg sm:text-base"
            >
              Bảng Xếp Hạng Thịnh Hành
            </h2>
            <p className="text-[11px] text-muted">
              {mode === "movies"
                ? "Cập nhật theo lượt xem thực tế"
                : "Theo thời gian xem của thành viên đã đăng nhập"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          {mode === "movies" ? (
            <>
              <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-3 py-1 text-sky-400 tabular-nums">
                <span data-gsap-count={items.length} data-gsap-suffix=" phim">
                  {items.length} phim
                </span>
              </span>
              {totalTopViews > 0 && (
                <span className="rounded-full border border-blue-500/35 bg-blue-600/15 px-3 py-1 text-sky-300 tabular-nums">
                  <span data-gsap-count={totalTopViews} data-gsap-suffix=" lượt xem">
                    {formatCount(totalTopViews)} lượt xem
                  </span>
                </span>
              )}
            </>
          ) : (
            <span className="rounded-full border border-amber-400/35 bg-amber-500/15 px-3 py-1 text-amber-300 tabular-nums">
              {viewers.length} người xem
            </span>
          )}
        </div>
      </div>

      {/* Mode switch + bo loc pill */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Chế độ bảng xếp hạng"
          className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-surface/90 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "movies"}
            onClick={() => handleSelectMode("movies")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              mode === "movies"
                ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md shadow-blue-500/25"
                : "text-muted hover:bg-surface-hover hover:text-fg"
            }`}
          >
            <Flame className="size-3.5" />
            <span>Phim xếp hạng cao</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "viewers"}
            onClick={() => handleSelectMode("viewers")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              mode === "viewers"
                ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-md shadow-amber-500/25"
                : "text-muted hover:bg-surface-hover hover:text-fg"
            }`}
          >
            <Clock className="size-3.5" />
            <span>Xem nhiều giờ nhất</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {mode === "movies" && (
            <div
              role="group"
              aria-label="Lọc theo loại phim"
              className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-surface/90 p-1"
            >
              {TYPE_OPTIONS.map((opt) => {
                const active = activeType === opt.value;
                return (
                  <Link
                    key={opt.value}
                    href={trendingHref(opt.value, activeWindow)}
                    scroll={false}
                    onClick={handleCaptureFlip}
                    aria-current={active ? "page" : undefined}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md shadow-blue-500/25"
                        : "text-muted hover:bg-surface-hover hover:text-fg"
                    }`}
                  >
                    {opt.label}
                  </Link>
                );
              })}
            </div>
          )}

          <div
            role="group"
            aria-label="Lọc theo khoảng thời gian"
            className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-surface/90 p-1"
          >
            {WINDOW_OPTIONS.map((opt) => {
              const active = activeWindow === opt.value;
              return (
                <Link
                  key={opt.value}
                  href={trendingHref(activeType, opt.value)}
                  scroll={false}
                  onClick={handleCaptureFlip}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md shadow-blue-500/25"
                      : "text-muted hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  {opt.label}
                </Link>
              );
            })}
          </div>
        </div>
      </div>

      {mode === "movies" ? (
        items.length === 0 ? (
          <EmptyState
            title="Chưa có dữ liệu xu hướng"
            description="Chưa ghi nhận lượt xem nào cho bộ lọc này. Hãy xem phim hoặc thử khung thời gian khác."
          />
        ) : (
          <>
            <Podium3D
              items={moviePodiumItems}
              variant="poster"
              ariaLabel="Top 3 phim nổi bật nhất"
            />

            {/* Hang #4 tro di */}
            {rest.length > 0 && (
              <section aria-label="Bảng xếp hạng tiếp theo" className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-fg sm:text-lg">Bảng xếp hạng tiếp theo</h2>
                  <span className="text-xs text-muted">Top {items.length}</span>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                  {rest.map((item, idx) => {
                    const rank = item.rank > 0 ? item.rank : idx + 4;
                    return (
                      <MovieCard
                        key={`${item.movie.provider}:${item.movie.slug}:${rank}`}
                        movie={item.movie}
                        variant="portrait"
                        rank={rank}
                        footnote={viewsLabel(item, activeWindow)}
                        priority={idx < 6}
                      />
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )
      ) : viewersLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
            <div className="order-2 h-[220px] animate-pulse rounded-2xl border border-border bg-skeleton sm:order-1" />
            <div className="order-1 h-[260px] animate-pulse rounded-2xl border border-border bg-skeleton sm:order-2" />
            <div className="order-3 h-[200px] animate-pulse rounded-2xl border border-border bg-skeleton" />
          </div>
        </div>
      ) : viewers.length === 0 ? (
        <EmptyState
          title="Chưa có dữ liệu giờ xem"
          description="Chưa có dữ liệu giờ xem trong kỳ này."
        />
      ) : (
        <>
          <Podium3D
            items={viewerPodiumItems}
            variant="avatar"
            ariaLabel="Top 3 thành viên xem nhiều giờ nhất"
          />

          {viewerRest.length > 0 && (
            <section aria-label="Danh sách thành viên xem nhiều giờ" className="space-y-2">
              {viewerRest.map((viewer) => {
                const frameBadge = resolveAvatarBadge({
                  vipActive: viewer.vipActive,
                  communityRole: viewer.communityRole,
                });
                return (
                  <div
                    key={viewer.userId}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-3.5 py-2.5 transition hover:border-brand/45 sm:px-4"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-border bg-canvas font-mono text-xs font-extrabold text-fg">
                        #{viewer.rank}
                      </span>
                      <AvatarWithFrame
                        src={viewer.avatarUrl || null}
                        alt={viewer.displayName}
                        fallbackText={viewer.displayName}
                        badge={frameBadge}
                        containWings
                        size={36}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-fg">{viewer.displayName}</p>
                        <p className="truncate text-[11px] text-muted">
                          {viewer.handle ? `@${viewer.handle}` : "Thành viên"}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-xs font-bold text-amber-400 tabular-nums">
                        <Clock className="size-3.5" />
                        {formatWatchDuration(viewer.watchSeconds)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </>
      )}
    </div>
  );
}
