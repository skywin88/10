"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MovieCard } from "@/components/movie/MovieCard";
import { useHydrated } from "@/lib/browser-store";
import { useRecentSearches, useRecentTopics } from "@/lib/library";
import { PROVIDER_PARAM } from "@/lib/provider-alias";
import type { MovieSummary } from "@/lib/types";

interface RelatedMoviesProps {
  movies: MovieSummary[];
  /** Nhan mo ta nguon goi y, vi du "cung the loai Hanh Dong". */
  reason?: string;
  /** Hien thi so thu tu xep hang 1, 2, 3... cho cot de xuat ben phai. */
  numbered?: boolean;
  /** Slug & provider phim hien tai de tu dong lam moi goi y theo tu khoa gan day. */
  slug?: string;
  provider?: string;
  /** Tu khoa/the loai cua phim dang xem de phoi hop voi lich su tim/xem. */
  movieKeywords?: string[];
}

interface RelatedApiPayload {
  data?: {
    items?: MovieSummary[];
    movies?: MovieSummary[];
    reason?: string;
    page?: number;
    hasMore?: boolean;
  };
}

interface FeedState {
  key: string;
  movies: MovieSummary[];
  reason?: string;
  page: number;
  hasMore: boolean;
}

const PAGE_LIMIT = 12;

function movieKey(movie: MovieSummary): string {
  return `${(movie.provider ?? "meophim.com").toLowerCase()}:${movie.slug}`;
}

function isCurrentMovie(movie: MovieSummary, slug?: string, provider?: string): boolean {
  if (!slug || movie.slug !== slug) return false;
  if (!provider || !movie.provider) return true;
  return movie.provider.toLowerCase() === provider.toLowerCase();
}

function dedupeMovies(
  list: MovieSummary[],
  slug?: string,
  provider?: string,
  existingKeys?: Set<string>,
): MovieSummary[] {
  const seen = existingKeys ? new Set(existingKeys) : new Set<string>();
  const result: MovieSummary[] = [];
  for (const movie of list) {
    if (!movie?.slug || isCurrentMovie(movie, slug, provider)) continue;
    const key = movieKey(movie);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(movie);
  }
  return result;
}

function buildRelatedUrl(
  slug: string,
  provider: string | undefined,
  keywords: string[],
  page: number,
): string {
  const qs = new URLSearchParams({
    slug,
    page: String(page),
    limit: String(PAGE_LIMIT),
  });
  if (provider) qs.set(PROVIDER_PARAM, provider);
  if (keywords.length > 0) qs.set("keywords", keywords.join(","));
  return `/api/movies/related?${qs.toString()}`;
}

function extractItems(json: RelatedApiPayload | null): MovieSummary[] {
  const data = json?.data;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.movies)) return data.movies;
  return [];
}

/**
 * Hang phim goi y nam ngang ben duoi khu vuc noi dung chinh trang thong tin / xem phim,
 * tu dong cap nhat theo tu khoa/chu de nguoi dung vua xem hoac tim kiem va tai them lien tuc khi cuon.
 */
export function RelatedMovies({
  movies,
  reason,
  numbered = false,
  slug,
  provider,
  movieKeywords,
}: RelatedMoviesProps) {
  const hydrated = useHydrated();
  const { topics } = useRecentTopics();
  const { searches } = useRecentSearches();

  const movieKeywordsKey = (movieKeywords ?? []).join("\0");
  const keywords = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (raw: string | undefined) => {
      const clean = raw?.trim();
      if (!clean || clean.length < 2) return;
      const lower = clean.toLowerCase();
      if (seen.has(lower)) return;
      seen.add(lower);
      list.push(clean);
    };
    for (const s of searches.slice(0, 2)) add(s.keyword);
    for (const t of topics.slice(0, 2)) add(t.topic);
    for (const mk of (movieKeywordsKey ? movieKeywordsKey.split("\0") : []).slice(0, 2)) add(mk);
    return list.slice(0, 4);
  }, [searches, topics, movieKeywordsKey]);

  const initialMovies = useMemo(
    () => dedupeMovies(movies, slug, provider),
    [movies, slug, provider],
  );
  const requestKey = `${provider ?? ""}:${slug ?? ""}:${keywords.join(",")}`;
  const [feedState, setFeedState] = useState<FeedState | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [loadErrorKey, setLoadErrorKey] = useState<string | null>(null);

  const activeFeed = feedState && feedState.key === requestKey ? feedState : null;
  const activeMovies = activeFeed ? activeFeed.movies : initialMovies;
  const activeReason = activeFeed?.reason ?? reason;
  const activePage = activeFeed?.page ?? 1;
  const hasMore = Boolean(slug) && (activeFeed ? activeFeed.hasMore : initialMovies.length > 0);
  const isLoadingMore = loadingKey === requestKey;
  const hasLoadError = loadErrorKey === requestKey;

  const sentinelRef = useRef<HTMLDivElement>(null);
  const activeKeyRef = useRef(requestKey);
  const activeMoviesRef = useRef(activeMovies);
  const activePageRef = useRef(activePage);
  const hasMoreRef = useRef(hasMore);
  const loadingRef = useRef(false);
  const loadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    activeKeyRef.current = requestKey;
    activeMoviesRef.current = activeMovies;
    activePageRef.current = activePage;
    hasMoreRef.current = hasMore;
  }, [requestKey, activeMovies, activePage, hasMore]);

  useEffect(() => {
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [requestKey]);

  useEffect(() => {
    if (!hydrated || !slug) return;
    if (topics.length === 0 && searches.length === 0) return;

    const controller = new AbortController();
    const currentKey = requestKey;
    loadingRef.current = true;
    fetch(buildRelatedUrl(slug, provider, keywords, 1), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<RelatedApiPayload>) : null))
      .then((json) => {
        if (controller.signal.aborted || activeKeyRef.current !== currentKey) return;
        const incoming = extractItems(json);
        const deduped = dedupeMovies(incoming, slug, provider);
        if (deduped.length > 0) {
          const nextHasMore =
            typeof json?.data?.hasMore === "boolean"
              ? json.data.hasMore
              : incoming.length >= PAGE_LIMIT;
          setFeedState({
            key: currentKey,
            movies: deduped,
            reason: json?.data?.reason,
            page: json?.data?.page ?? 1,
            hasMore: nextHasMore,
          });
        }
      })
      .catch(() => {
        // Giu nguyen danh sach SSR neu mang tam ngat.
      })
      .finally(() => {
        if (activeKeyRef.current === currentKey && !controller.signal.aborted) {
          loadingRef.current = false;
        }
      });

    return () => {
      controller.abort();
      if (activeKeyRef.current === currentKey) {
        loadingRef.current = false;
      }
    };
  }, [hydrated, slug, provider, keywords, requestKey, topics.length, searches.length]);

  const loadNextPage = useCallback(() => {
    if (!slug || !hasMoreRef.current || loadingRef.current) return;
    const currentKey = activeKeyRef.current;
    const nextPage = activePageRef.current + 1;
    const controller = new AbortController();
    loadAbortRef.current?.abort();
    loadAbortRef.current = controller;
    loadingRef.current = true;
    setLoadingKey(currentKey);
    setLoadErrorKey((prev) => (prev === currentKey ? null : prev));

    fetch(buildRelatedUrl(slug, provider, keywords, nextPage), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP_${res.status}`);
        return res.json() as Promise<RelatedApiPayload>;
      })
      .then((json) => {
        if (controller.signal.aborted || activeKeyRef.current !== currentKey) return;
        const incoming = extractItems(json);
        const existingKeys = new Set(activeMoviesRef.current.map(movieKey));
        const uniqueNew = dedupeMovies(incoming, slug, provider, existingKeys);
        const nextHasMore =
          incoming.length > 0 &&
          uniqueNew.length > 0 &&
          (typeof json?.data?.hasMore === "boolean"
            ? json.data.hasMore
            : incoming.length >= PAGE_LIMIT);

        setFeedState({
          key: currentKey,
          movies: [...activeMoviesRef.current, ...uniqueNew],
          reason: json?.data?.reason ?? activeReason,
          page: nextPage,
          hasMore: nextHasMore,
        });
      })
      .catch(() => {
        if (controller.signal.aborted || activeKeyRef.current !== currentKey) return;
        // Giu hasMore=true khi loi tam thoi de nguoi dung co the thu lai.
        setFeedState((prev) => ({
          key: currentKey,
          movies: prev && prev.key === currentKey ? prev.movies : activeMoviesRef.current,
          reason: prev && prev.key === currentKey ? prev.reason : activeReason,
          page: activePageRef.current,
          hasMore: true,
        }));
        setLoadErrorKey(currentKey);
      })
      .finally(() => {
        if (loadAbortRef.current === controller) {
          loadAbortRef.current = null;
        }
        if (activeKeyRef.current === currentKey) {
          loadingRef.current = false;
          setLoadingKey((prev) => (prev === currentKey ? null : prev));
        }
      });
  }, [slug, provider, keywords, activeReason]);

  useEffect(() => {
    if (!hydrated || !slug || !hasMore || hasLoadError) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadNextPage();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hydrated, slug, hasMore, hasLoadError, requestKey, loadNextPage]);

  if (activeMovies.length === 0) {
    return null;
  }

  return (
    <section className="rounded-xl border border-border bg-surface/55 p-4 sm:p-5">
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg sm:text-base">Phim đề xuất</h2>
        {activeReason && <span className="text-xs text-muted">{activeReason}</span>}
      </div>

      <div className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 lg:grid lg:grid-cols-6 lg:gap-3.5 lg:overflow-visible lg:pb-0 xl:grid-cols-8">
        {activeMovies.map((movie, index) => (
          <div
            key={movieKey(movie)}
            className="w-[136px] shrink-0 snap-start sm:w-[152px] lg:w-auto [&_.seasonal-movie-card]:!rounded-lg"
          >
            <MovieCard
              movie={movie}
              provider={movie.provider}
              variant="portrait"
              rank={numbered ? index + 1 : undefined}
            />
          </div>
        ))}
      </div>

      {isLoadingMore && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex items-center justify-center gap-2 py-2 text-xs text-muted"
        >
          <span
            aria-hidden="true"
            className="size-3.5 animate-spin rounded-full border-2 border-muted/40 border-t-brand"
          />
          <span>Đang tải thêm phim đề xuất…</span>
        </div>
      )}

      {hasLoadError && !isLoadingMore && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-center gap-2.5 rounded-lg border border-border bg-canvas/60 px-3 py-2 text-xs text-muted"
        >
          <span>Không tải được thêm phim đề xuất.</span>
          <button
            type="button"
            onClick={loadNextPage}
            className="cursor-pointer rounded-full border border-brand/50 bg-brand/15 px-3 py-1 font-semibold text-brand transition hover:bg-brand/25"
          >
            Tải lại đề xuất
          </button>
        </div>
      )}

      {slug && hasMore && !hasLoadError && (
        <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
      )}
    </section>
  );
}
