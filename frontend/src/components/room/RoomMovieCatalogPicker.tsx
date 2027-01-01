"use client";

import { Play, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { RoomTvChannelList, tvChannelToSearchMovie } from "@/components/room/RoomMovieSearchModal";
import type { RoomSearchMovie } from "@/components/room/useRoomMovieSearch";
import { Thumb } from "@/components/movie/Thumb";
import { ThinSearchIcon } from "@/components/ui/icons";
import { getBestMovieImage, getFallbackMovieImage } from "@/lib/format";
import { PUBLIC_DEFAULT_PROVIDER } from "@/lib/provider-alias";
import type { MovieSummary, Taxonomy, TvChannel } from "@/lib/types";

export type CatalogTabKey = "all" | "phim-le" | "phim-bo" | "anime" | "short" | "tv";

type SortKey = "modified.time" | "most_viewed" | "tmdb";

const TABS: Array<{ key: CatalogTabKey; label: string }> = [
  { key: "all", label: "Tất cả" },
  { key: "phim-le", label: "Phim lẻ" },
  { key: "phim-bo", label: "Phim bộ" },
  { key: "anime", label: "Anime" },
  { key: "short", label: "Phim ngắn" },
  { key: "tv", label: "Truyền hình" },
];

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "modified.time", label: "Mới cập nhật" },
  { value: "most_viewed", label: "Xem nhiều" },
  { value: "tmdb", label: "Điểm TMDB" },
];

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: Math.max(1, CURRENT_YEAR - 1989) }, (_, i) => String(CURRENT_YEAR - i));
const PAGE_SIZE = 24;

interface ShortGenreOption {
  slug: string;
  name: string;
  total: number;
}

interface TaxonomyCache {
  categories: Taxonomy[];
  countries: Taxonomy[];
  shortGenres: ShortGenreOption[];
}

let cachedTaxonomy: TaxonomyCache | null = null;
let taxonomyPromise: Promise<TaxonomyCache> | null = null;

function loadTaxonomyOnce(): Promise<TaxonomyCache> {
  if (cachedTaxonomy) return Promise.resolve(cachedTaxonomy);
  if (taxonomyPromise) return taxonomyPromise;
  taxonomyPromise = fetch("/api/movies?meta=taxonomy", { cache: "force-cache" })
    .then(async (res) => {
      if (!res.ok) return null;
      return (await res.json().catch(() => null)) as { data?: Partial<TaxonomyCache> } | null;
    })
    .then((json) => {
      const data: TaxonomyCache = {
        categories: Array.isArray(json?.data?.categories) ? json.data.categories : [],
        countries: Array.isArray(json?.data?.countries) ? json.data.countries : [],
        shortGenres: Array.isArray(json?.data?.shortGenres) ? json.data.shortGenres : [],
      };
      // Chi cache khi phan hoi hop le de khong ghim loi mang tam thoi suot phien.
      if (json?.data) {
        cachedTaxonomy = data;
      }
      return data;
    })
    .catch(() => ({ categories: [], countries: [], shortGenres: [] }))
    .finally(() => {
      taxonomyPromise = null;
    });
  return taxonomyPromise;
}

function normalizeSearchMovie(raw: Record<string, unknown>): RoomSearchMovie | null {
  const slug = typeof raw.slug === "string" ? raw.slug.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!slug || !name) return null;
  const provider =
    typeof raw.provider === "string" && raw.provider.trim()
      ? raw.provider.trim()
      : PUBLIC_DEFAULT_PROVIDER;
  return {
    slug,
    name,
    originName: typeof raw.originName === "string" ? raw.originName : null,
    year: typeof raw.year === "number" ? raw.year : null,
    quality: typeof raw.quality === "string" ? raw.quality : null,
    episodeCurrent: typeof raw.episodeCurrent === "string" ? raw.episodeCurrent : null,
    thumbUrl: typeof raw.thumbUrl === "string" ? raw.thumbUrl : null,
    posterUrl: typeof raw.posterUrl === "string" ? raw.posterUrl : null,
    provider,
  };
}

function matchTabType(rawType: unknown, tab: CatalogTabKey): boolean {
  if (tab === "all" || tab === "anime" || tab === "short" || tab === "tv") return true;
  const low = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
  if (!low) return true;
  if (tab === "phim-le") return low === "single" || low === "phim-le" || low === "movie";
  if (tab === "phim-bo") return low === "series" || low === "phim-bo" || low === "tvshows";
  return true;
}

function movieKey(item: RoomSearchMovie): string {
  return `${item.provider}:${item.slug}`;
}

export interface RoomMovieCatalogPickerProps {
  /** Neu o trong modal thi truyen ref cua khung cuon overflow-y-auto de IntersectionObserver theo doi dung. */
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  enabled?: boolean;
  switchingKey?: string | null;
  disabled?: boolean;
  actionLabel?: string;
  compact?: boolean;
  onSelect: (movie: RoomSearchMovie) => void;
  /** Dung o sanh Xem chung de dua slot dau tien len Spotlight Hero. */
  onSpotlightCandidate?: (movie: RoomSearchMovie | null) => void;
  /** Hien thi o giua thanh tim kiem va luoi phim (vi du Spotlight Hero o sanh). */
  beforeGridSlot?: React.ReactNode;
}

/**
 * Bo loc + tim kiem + luoi phim cuon vo han dung chung cho sanh /xem-chung
 * va modal Doi phim trong phong xem chung.
 */
export function RoomMovieCatalogPicker({
  scrollContainerRef,
  enabled = true,
  switchingKey = null,
  disabled = false,
  actionLabel = "Tạo phòng",
  compact = false,
  onSelect,
  onSpotlightCandidate,
  beforeGridSlot,
}: RoomMovieCatalogPickerProps) {
  const [tab, setTab] = useState<CatalogTabKey>("all");
  const [keyword, setKeyword] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");
  const [category, setCategory] = useState("");
  const [country, setCountry] = useState("");
  const [year, setYear] = useState("");
  const [sortField, setSortField] = useState<SortKey>("modified.time");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [taxonomy, setTaxonomy] = useState<TaxonomyCache>(
    () => cachedTaxonomy ?? { categories: [], countries: [], shortGenres: [] },
  );
  const [items, setItems] = useState<RoomSearchMovie[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalItems, setTotalItems] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadTaxonomyOnce().then((data) => {
      if (!cancelled) setTaxonomy(data);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 260);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const activeFilterCount =
    (category ? 1 : 0) + (country ? 1 : 0) + (year ? 1 : 0) + (sortField !== "modified.time" ? 1 : 0);

  const multiFilterWarning =
    tab === "all" &&
    debouncedKeyword.length < 2 &&
    [category, country, year].filter(Boolean).length > 1;

  const fetchCatalogPage = useCallback(
    async (
      targetPage: number,
      targetTab: CatalogTabKey,
      q: string,
      cat: string,
      ctry: string,
      yr: string,
      sort: SortKey,
    ): Promise<{ rows: RoomSearchMovie[]; hasMore: boolean; total: number | null; rawCount: number }> => {
      if (targetTab === "tv") {
        return { rows: [], hasMore: false, total: null, rawCount: 0 };
      }

      if (targetTab === "short") {
        const sp = new URLSearchParams({
          page: String(targetPage),
          limit: String(PAGE_SIZE),
          sort: sort === "most_viewed" ? "most_viewed" : "latest",
        });
        if (q) sp.set("q", q);
        if (cat) sp.set("category", cat);
        if (ctry) sp.set("country", ctry);
        if (yr) sp.set("year", yr);
        const res = await fetch(`/api/short-dramas/search?${sp.toString()}`, { cache: "no-store" });
        const json = (await res.json().catch(() => null)) as {
          data?: { items?: Record<string, unknown>[]; meta?: { totalItems?: number; totalPages?: number } };
          movies?: Record<string, unknown>[];
          totalMovies?: number;
          message?: string;
        } | null;
        if (!res.ok) throw new Error(json?.message ?? "Không tải được danh sách Phim ngắn.");
        const rawList = Array.isArray(json?.data?.items)
          ? json.data.items
          : Array.isArray(json?.movies)
            ? json.movies
            : [];
        const rows = rawList.map(normalizeSearchMovie).filter((x): x is RoomSearchMovie => x !== null);
        const total =
          typeof json?.data?.meta?.totalItems === "number"
            ? json.data.meta.totalItems
            : typeof json?.totalMovies === "number"
              ? json.totalMovies
              : null;
        const totalPages = json?.data?.meta?.totalPages;
        const more =
          typeof totalPages === "number"
            ? targetPage < totalPages
            : rawList.length >= PAGE_SIZE;
        return { rows, hasMore: more, total, rawCount: rawList.length };
      }

      if (targetTab === "anime" && q.length >= 2) {
        const res = await fetch(
          `/api/anime/search?keyword=${encodeURIComponent(q)}&limit=${PAGE_SIZE}`,
          { cache: "no-store" },
        );
        const json = (await res.json().catch(() => null)) as {
          movies?: Record<string, unknown>[];
          totalMovies?: number;
          message?: string;
        } | null;
        if (!res.ok) throw new Error(json?.message ?? "Không tìm được Anime lúc này.");
        const rawList = Array.isArray(json?.movies) ? json.movies : [];
        const rows = rawList.map(normalizeSearchMovie).filter((x): x is RoomSearchMovie => x !== null);
        return {
          rows,
          hasMore: false,
          total: typeof json?.totalMovies === "number" ? json.totalMovies : rows.length,
          rawCount: rawList.length,
        };
      }

      if (q.length >= 2) {
        const res = await fetch(
          `/api/suggest?keyword=${encodeURIComponent(q)}&page=${targetPage}&limit=${PAGE_SIZE}`,
          { cache: "no-store" },
        );
        const json = (await res.json().catch(() => null)) as {
          movies?: Record<string, unknown>[];
          totalMovies?: number;
          hasMore?: boolean;
          message?: string;
        } | null;
        if (!res.ok) throw new Error(json?.message ?? "Không tìm được phim lúc này.");
        const rawList = Array.isArray(json?.movies) ? json.movies : [];
        const rows = rawList
          .filter((raw) => matchTabType(raw.type, targetTab))
          .map(normalizeSearchMovie)
          .filter((x): x is RoomSearchMovie => x !== null);
        return {
          rows,
          hasMore: Boolean(json?.hasMore),
          total: targetTab === "all" && typeof json?.totalMovies === "number" ? json.totalMovies : null,
          rawCount: rawList.length,
        };
      }

      const apiType = targetTab === "anime" ? "hoat-hinh" : targetTab;
      const sp = new URLSearchParams({
        type: apiType,
        page: String(targetPage),
        limit: String(PAGE_SIZE),
        sortField: sort,
        sortType: "desc",
      });
      if (cat) sp.set("category", cat);
      if (ctry) sp.set("country", ctry);
      if (yr) sp.set("year", yr);

      const res = await fetch(`/api/movies?${sp.toString()}`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        data?: { items?: MovieSummary[]; meta?: { totalItems?: number; totalPages?: number } };
        message?: string;
      } | null;
      if (!res.ok) throw new Error(json?.message ?? "Không tải được danh sách phim lúc này.");
      const rawItems = Array.isArray(json?.data?.items) ? json.data.items : [];
      const rows = rawItems.map((m) => ({
        slug: m.slug,
        name: m.name,
        originName: m.originName,
        year: m.year,
        quality: m.quality,
        episodeCurrent: m.episodeCurrent,
        thumbUrl: m.thumbUrl,
        posterUrl: m.posterUrl,
        provider: m.provider || PUBLIC_DEFAULT_PROVIDER,
      }));
      const total =
        typeof json?.data?.meta?.totalItems === "number" ? json.data.meta.totalItems : null;
      const totalPages = json?.data?.meta?.totalPages;
      const more =
        typeof totalPages === "number"
          ? targetPage < totalPages
          : rawItems.length >= PAGE_SIZE;
      return { rows, hasMore: more, total, rawCount: rawItems.length };
    },
    [],
  );

  const loadFirstPage = useCallback(() => {
    if (!enabled || tab === "tv") return;
    const seq = ++requestSeqRef.current;
    loadingMoreRef.current = false;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setPage(1);

    void fetchCatalogPage(1, tab, debouncedKeyword, category, country, year, sortField)
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setItems(res.rows);
        setHasMore(res.hasMore);
        setTotalItems(res.total);
        if (onSpotlightCandidate && !debouncedKeyword && !category && !country && !year) {
          onSpotlightCandidate(res.rows[0] ?? null);
        }
      })
      .catch((err: unknown) => {
        if (seq !== requestSeqRef.current) return;
        setItems([]);
        setHasMore(false);
        setTotalItems(0);
        setError(err instanceof Error ? err.message : "Không tải được danh sách phim.");
      })
      .finally(() => {
        if (seq === requestSeqRef.current) setLoading(false);
      });
  }, [category, country, debouncedKeyword, enabled, fetchCatalogPage, onSpotlightCandidate, sortField, tab, year]);

  useEffect(() => {
    if (!enabled || tab === "tv") return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) loadFirstPage();
    });
    return () => {
      cancelled = true;
      requestSeqRef.current += 1;
    };
  }, [enabled, loadFirstPage, tab]);

  const loadNextPage = useCallback(() => {
    if (!enabled || tab === "tv" || loading || loadingMoreRef.current || !hasMore) return;
    const nextPage = page + 1;
    const seq = requestSeqRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);

    void fetchCatalogPage(nextPage, tab, debouncedKeyword, category, country, year, sortField)
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setItems((prev) => {
          const seen = new Set(prev.map(movieKey));
          const merged = [...prev];
          for (const row of res.rows) {
            const key = movieKey(row);
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(row);
            }
          }
          return merged;
        });
        setPage(nextPage);
        setHasMore(res.hasMore && res.rawCount > 0);
        if (res.total !== null) setTotalItems(res.total);
      })
      .catch((err: unknown) => {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "Không tải thêm được phim.");
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [category, country, debouncedKeyword, enabled, fetchCatalogPage, hasMore, loading, page, sortField, tab, year]);

  useEffect(() => {
    if (!enabled || tab === "tv" || !hasMore || loading) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          loadNextPage();
        }
      },
      {
        root: scrollContainerRef?.current ?? null,
        rootMargin: "300px",
      },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, hasMore, items.length, loadNextPage, loading, scrollContainerRef, tab]);

  const handleSelectTab = (next: CatalogTabKey) => {
    if (next === tab) return;
    setTab(next);
    setCategory("");
    setCountry("");
    setYear("");
    setSortField("modified.time");
  };

  const resetFilters = () => {
    setCategory("");
    setCountry("");
    setYear("");
    setSortField("modified.time");
  };

  const categoryOptions = useMemo(
    () =>
      tab === "short"
        ? taxonomy.shortGenres.map((g) => ({ slug: g.slug, name: `${g.name} (${g.total})` }))
        : taxonomy.categories.map((c) => ({ slug: c.slug, name: c.name })),
    [tab, taxonomy.categories, taxonomy.shortGenres],
  );

  const isKeywordMode = tab !== "tv" && tab !== "short" && debouncedKeyword.length >= 2;
  const gridClass = compact
    ? "grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4"
    : "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";

  return (
    <div className="min-w-0 space-y-4">
      {/* Thanh tab + tim kiem + nut bo loc */}
      <div className="space-y-3 rounded-2xl border border-border bg-surface/85 p-3 backdrop-blur-md sm:p-4">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              disabled={disabled}
              onClick={() => handleSelectTab(t.key)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === t.key
                  ? "bg-brand text-brand-fg shadow-sm"
                  : "border border-border bg-canvas/75 text-muted hover:border-brand/40 hover:text-fg"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-52">
            <ThinSearchIcon
              width={16}
              height={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="search"
              value={keyword}
              disabled={disabled}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={
                tab === "tv"
                  ? "Lọc tên kênh truyền hình (VTV, HTV...)..."
                  : tab === "short"
                    ? "Tìm Phim ngắn để mở phòng..."
                    : tab === "anime"
                      ? "Tìm Anime để mở phòng..."
                      : "Tìm phim bất kỳ để tạo phòng xem chung..."
              }
              className="h-10 w-full rounded-xl border border-border bg-canvas/80 pl-10 pr-8 text-sm text-fg outline-none transition focus:border-brand disabled:opacity-60"
            />
            {keyword && (
              <button
                type="button"
                aria-label="Xoá từ khoá"
                onClick={() => setKeyword("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-fg"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>

          {tab !== "tv" && (
            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                filtersOpen || activeFilterCount > 0
                  ? "border-brand/55 bg-brand/15 text-brand"
                  : "border-border bg-canvas/80 text-fg hover:border-brand/40"
              }`}
            >
              <SlidersHorizontal className="size-3.5" />
              <span>Bộ lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}</span>
            </button>
          )}
        </div>

        {tab !== "tv" && filtersOpen && (
          <div className="space-y-2 border-t border-border/70 pt-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={category}
                disabled={isKeywordMode}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Lọc thể loại"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-brand disabled:opacity-50"
              >
                <option value="">Tất cả thể loại</option>
                {categoryOptions.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                value={country}
                disabled={isKeywordMode}
                onChange={(e) => setCountry(e.target.value)}
                aria-label="Lọc quốc gia"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-brand disabled:opacity-50"
              >
                <option value="">Tất cả quốc gia</option>
                {taxonomy.countries.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                value={year}
                disabled={isKeywordMode}
                onChange={(e) => setYear(e.target.value)}
                aria-label="Lọc năm phát hành"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-brand disabled:opacity-50"
              >
                <option value="">Tất cả năm</option>
                {YEAR_OPTIONS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              <select
                value={sortField}
                disabled={isKeywordMode}
                onChange={(e) => setSortField(e.target.value as SortKey)}
                aria-label="Sắp xếp"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-brand disabled:opacity-50"
              >
                {SORT_OPTIONS.filter((opt) => !(tab === "short" && opt.value === "tmdb")).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-muted">
                {isKeywordMode
                  ? "Đang tìm theo từ khoá (bỏ từ khoá để lọc sâu theo thể loại/quốc gia/năm)."
                  : multiFilterWarning
                    ? "Mẹo: chọn cụ thể Phim lẻ, Phim bộ hoặc Anime để kết hợp nhiều bộ lọc cùng lúc."
                    : "Chọn lọc là áp dụng ngay."}
              </span>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="font-semibold text-brand hover:underline"
                >
                  Đặt lại bộ lọc
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {beforeGridSlot && tab === "all" && !debouncedKeyword && activeFilterCount === 0 && beforeGridSlot}

      {tab === "tv" ? (
        <RoomTvChannelList
          enabled={enabled && tab === "tv"}
          keyword={keyword}
          switchingKey={switchingKey}
          disabled={disabled}
          actionLabel={actionLabel}
          onSelect={(ch: TvChannel) => onSelect(tvChannelToSearchMovie(ch))}
        />
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg sm:text-base">
              {debouncedKeyword
                ? `Kết quả cho "${debouncedKeyword}"`
                : `${TABS.find((t) => t.key === tab)?.label ?? "Phim"} — Chọn mở phòng nhanh`}
            </h2>
            <span className="text-xs tabular-nums text-muted">
              {loading
                ? "Đang tải..."
                : totalItems !== null && totalItems > 0
                  ? `${items.length.toLocaleString("vi-VN")} / ${totalItems.toLocaleString("vi-VN")} phim`
                  : `${items.length.toLocaleString("vi-VN")} phim`}
            </span>
          </div>

          {loading ? (
            <div className={gridClass}>
              {Array.from({ length: compact ? 8 : 10 }).map((_, idx) => (
                <div key={idx} className="space-y-2 rounded-xl border border-border bg-surface/70 p-2">
                  <div className="skeleton aspect-[2/3] w-full rounded-lg" />
                  <div className="skeleton h-3 w-4/5 rounded" />
                  <div className="skeleton h-2.5 w-1/2 rounded" />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface/60 px-4 py-10 text-center text-xs text-muted">
              {error ? (
                <>
                  <p className="text-red-400">{error}</p>
                  <button
                    type="button"
                    onClick={loadFirstPage}
                    className="mt-3 rounded-full border border-border bg-chip px-4 py-1.5 font-semibold text-fg hover:border-brand/50"
                  >
                    Thử lại
                  </button>
                </>
              ) : hasMore ? (
                <>
                  <p>Trang này chưa có phim khớp loại đang chọn.</p>
                  <button
                    type="button"
                    onClick={loadNextPage}
                    disabled={loadingMore}
                    className="mt-3 rounded-full border border-border bg-chip px-4 py-1.5 font-semibold text-fg hover:border-brand/50 disabled:opacity-60"
                  >
                    {loadingMore ? "Đang tải..." : "Tìm tiếp ở trang sau"}
                  </button>
                </>
              ) : (
                <p>Không tìm thấy phim phù hợp bộ lọc hiện tại.</p>
              )}
            </div>
          ) : (
            <>
              <div className={gridClass}>
                {items.map((item) => {
                  const key = movieKey(item);
                  const isBusy = switchingKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={disabled || isBusy}
                      onClick={() => onSelect(item)}
                      className="group flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface/80 p-2 text-left transition hover:border-brand/55 hover:bg-surface-hover disabled:opacity-60"
                    >
                      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-canvas">
                        <Thumb
                          src={getBestMovieImage(item as unknown as MovieSummary, "portrait")}
                          fallbackSrc={getFallbackMovieImage(item as unknown as MovieSummary, "portrait")}
                          alt={item.name}
                          sizes={compact ? "(max-width: 640px) 45vw, 180px" : "(max-width: 640px) 45vw, 220px"}
                          objectPosition="top"
                          expectedAspect="portrait"
                          className="transition-transform duration-300 group-hover:scale-[1.04]"
                        />
                        {item.quality && (
                          <span className="absolute right-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            {item.quality}
                          </span>
                        )}
                        <span className="absolute inset-x-2 bottom-2 flex items-center justify-center gap-1 rounded-full bg-brand/95 py-1.5 text-[11px] font-bold text-brand-fg opacity-0 shadow-md transition group-hover:opacity-100">
                          <Play className="size-3 fill-current" />
                          <span>{isBusy ? "Đang đổi..." : actionLabel}</span>
                        </span>
                      </div>
                      <p className="mt-2 truncate text-xs font-bold text-fg group-hover:text-brand">
                        {item.name}
                      </p>
                      <p className="truncate text-[10px] text-muted">
                        {[item.year ? `${item.year}` : null, item.episodeCurrent]
                          .filter(Boolean)
                          .join(" · ") || "Mới cập nhật"}
                      </p>
                    </button>
                  );
                })}
              </div>

              {error && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  <span className="min-w-0 truncate">{error}</span>
                  <button
                    type="button"
                    onClick={loadNextPage}
                    className="shrink-0 rounded-full border border-red-400/50 px-3 py-1 font-semibold hover:bg-red-500/20"
                  >
                    Thử lại
                  </button>
                </div>
              )}

              {loadingMore && (
                <div className={gridClass}>
                  {Array.from({ length: compact ? 4 : 5 }).map((_, idx) => (
                    <div key={`more-${idx}`} className="space-y-2 rounded-xl border border-border bg-surface/60 p-2">
                      <div className="skeleton aspect-[2/3] w-full rounded-lg" />
                      <div className="skeleton h-3 w-3/4 rounded" />
                    </div>
                  ))}
                </div>
              )}

              {hasMore && <div ref={sentinelRef} aria-hidden="true" className="h-4 w-full" />}
              {!hasMore && items.length > 0 && (
                <p className="pt-1 text-center text-[11px] text-muted">Đã hiển thị hết kết quả.</p>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
