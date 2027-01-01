"use client";

import { Play, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ThinSearchIcon } from "@/components/ui/icons";
import {
  listAdultCatalog,
  loadAdultCategoriesWithFallback,
  type AdultCategoryDisplayItem,
} from "@/lib/adult-api";
import type { AdultVideoItem, AdultVideoType } from "@/lib/adult-types";

type AdultSortOption = "latest" | "views_today" | "views" | "likes";
type AdultDurationOption = "" | "short" | "medium" | "long";

const TYPE_FILTERS: Array<{ value: AdultVideoType | "ALL"; label: string }> = [
  { value: "ALL", label: "Tất cả" },
  { value: "MOVIE_18", label: "Phim sex" },
  { value: "HENTAI", label: "Hentai" },
  { value: "REELS", label: "Reels" },
  { value: "SHORT_DRAMA", label: "Phim ngắn" },
];

const SORT_OPTIONS: Array<{ value: AdultSortOption; label: string }> = [
  { value: "latest", label: "Mới nhất" },
  { value: "views_today", label: "Xem hôm nay" },
  { value: "views", label: "Xem nhiều" },
  { value: "likes", label: "Thích nhiều" },
];

const DURATION_OPTIONS: Array<{ value: AdultDurationOption; label: string }> = [
  { value: "", label: "Mọi thời lượng" },
  { value: "short", label: "Dưới 5 phút" },
  { value: "medium", label: "5 – 20 phút" },
  { value: "long", label: "Trên 20 phút" },
];

const PAGE_SIZE = 20;

export interface AdultRoomVideoPickerProps {
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  enabled?: boolean;
  selectedSlug?: string | null;
  currentSlug?: string | null;
  busy?: boolean;
  compact?: boolean;
  actionLabel?: string;
  selectedLabel?: string;
  onSelect: (video: AdultVideoItem) => void;
  onFirstItemLoaded?: (video: AdultVideoItem | null) => void;
  beforeGridSlot?: React.ReactNode;
}

/**
 * Bo loc + tim kiem + luoi video 18+ cuon vo han dung chung cho sanh /phim18/xem-chung
 * va modal Doi video trong phong xem chung 18+.
 */
export function AdultRoomVideoPicker({
  scrollContainerRef,
  enabled = true,
  selectedSlug = null,
  currentSlug = null,
  busy = false,
  compact = false,
  actionLabel = "Tạo phòng",
  selectedLabel = "Đã chọn",
  onSelect,
  onFirstItemLoaded,
  beforeGridSlot,
}: AdultRoomVideoPickerProps) {
  const [keyword, setKeyword] = useState("");
  const [debouncedKeyword, setDebouncedKeyword] = useState("");
  const [typeFilter, setTypeFilter] = useState<AdultVideoType | "ALL">("ALL");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<AdultSortOption>("latest");
  const [duration, setDuration] = useState<AdultDurationOption>("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [categories, setCategories] = useState<AdultCategoryDisplayItem[]>([]);
  const [items, setItems] = useState<AdultVideoItem[]>([]);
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
    void loadAdultCategoriesWithFallback().then((res) => {
      if (!cancelled) setCategories(res.items);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const activeFilterCount =
    (category ? 1 : 0) + (sort !== "latest" ? 1 : 0) + (duration ? 1 : 0);

  const loadFirstPage = useCallback(() => {
    if (!enabled) return;
    const seq = ++requestSeqRef.current;
    loadingMoreRef.current = false;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setPage(1);

    void listAdultCatalog({
      type: typeFilter,
      category: category || undefined,
      q: debouncedKeyword || undefined,
      sort,
      duration: duration || undefined,
      page: 1,
      size: PAGE_SIZE,
    })
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setItems(res.items);
        setHasMore(res.page < res.totalPages);
        setTotalItems(res.totalItems);
        if (onFirstItemLoaded && !debouncedKeyword && !category && !duration) {
          onFirstItemLoaded(res.items[0] ?? null);
        }
      })
      .catch((err: unknown) => {
        if (seq !== requestSeqRef.current) return;
        setItems([]);
        setHasMore(false);
        setTotalItems(0);
        setError(err instanceof Error ? err.message : "Không tải được danh sách video.");
      })
      .finally(() => {
        if (seq === requestSeqRef.current) setLoading(false);
      });
  }, [category, debouncedKeyword, duration, enabled, onFirstItemLoaded, sort, typeFilter]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) loadFirstPage();
    });
    return () => {
      cancelled = true;
      requestSeqRef.current += 1;
    };
  }, [enabled, loadFirstPage]);

  const loadNextPage = useCallback(() => {
    if (!enabled || loading || loadingMoreRef.current || !hasMore) return;
    const nextPage = page + 1;
    const seq = requestSeqRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);

    void listAdultCatalog({
      type: typeFilter,
      category: category || undefined,
      q: debouncedKeyword || undefined,
      sort,
      duration: duration || undefined,
      page: nextPage,
      size: PAGE_SIZE,
    })
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setItems((prev) => {
          const seen = new Set(prev.map((x) => String(x.id)));
          return [...prev, ...res.items.filter((x) => !seen.has(String(x.id)))];
        });
        setPage(nextPage);
        setHasMore(nextPage < res.totalPages && res.items.length > 0);
        setTotalItems(res.totalItems);
      })
      .catch((err: unknown) => {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "Không tải thêm được video.");
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [category, debouncedKeyword, duration, enabled, hasMore, loading, page, sort, typeFilter]);

  useEffect(() => {
    if (!enabled || !hasMore || loading) return;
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
  }, [enabled, hasMore, items.length, loadNextPage, loading, scrollContainerRef]);

  const gridClass = compact
    ? "grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4"
    : "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4";

  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-3 rounded-2xl border border-border bg-surface/85 p-3 backdrop-blur-md sm:p-4">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {TYPE_FILTERS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setTypeFilter(tab.value)}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                typeFilter === tab.value
                  ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-sm"
                  : "border border-border bg-canvas/70 text-muted hover:border-sky-400/40 hover:text-fg"
              }`}
            >
              {tab.label}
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
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Tìm video 18+ để xem chung..."
              className="h-10 w-full rounded-xl border border-border bg-canvas/80 pl-10 pr-8 text-sm text-fg outline-none transition focus:border-sky-400"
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

          <button
            type="button"
            onClick={() => setFiltersOpen((prev) => !prev)}
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
              filtersOpen || activeFilterCount > 0
                ? "border-sky-400/55 bg-sky-500/15 text-sky-300"
                : "border-border bg-canvas/80 text-fg hover:border-sky-400/40"
            }`}
          >
            <SlidersHorizontal className="size-3.5" />
            <span>Bộ lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}</span>
          </button>
        </div>

        {filtersOpen && (
          <div className="space-y-2 border-t border-border/70 pt-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Lọc thể loại"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-sky-400"
              >
                <option value="">Tất cả thể loại</option>
                {categories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.name}{typeof cat.count === "number" ? ` (${cat.count.toLocaleString("vi-VN")})` : ""}
                  </option>
                ))}
              </select>

              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as AdultSortOption)}
                aria-label="Sắp xếp"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-sky-400"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={duration}
                onChange={(e) => setDuration(e.target.value as AdultDurationOption)}
                aria-label="Lọc thời lượng"
                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/90 px-2.5 text-xs text-fg outline-none focus:border-sky-400"
              >
                {DURATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {activeFilterCount > 0 && (
              <div className="flex justify-end text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setCategory("");
                    setSort("latest");
                    setDuration("");
                  }}
                  className="font-semibold text-sky-400 hover:underline"
                >
                  Đặt lại bộ lọc
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {beforeGridSlot}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-fg sm:text-base">
            {debouncedKeyword ? `Kết quả cho "${debouncedKeyword}"` : "Chọn video mở phòng"}
          </h2>
          <span className="text-xs tabular-nums text-muted">
            {loading
              ? "Đang tải..."
              : totalItems !== null && totalItems > 0
                ? `${items.length.toLocaleString("vi-VN")} / ${totalItems.toLocaleString("vi-VN")} video`
                : `${items.length.toLocaleString("vi-VN")} video`}
          </span>
        </div>

        {loading ? (
          <div className={gridClass}>
            {Array.from({ length: compact ? 8 : 8 }).map((_, idx) => (
              <div key={idx} className="space-y-2 rounded-xl border border-border bg-surface/70 p-2">
                <div className="skeleton aspect-video w-full rounded-lg" />
                <div className="skeleton h-3 w-4/5 rounded" />
                <div className="skeleton h-2.5 w-1/2 rounded" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface/60 px-4 py-10 text-center text-xs text-muted">
            {error ? (
              <>
                <p className="text-rose-300">{error}</p>
                <button
                  type="button"
                  onClick={loadFirstPage}
                  className="mt-3 rounded-full border border-border bg-chip px-4 py-1.5 font-semibold text-fg hover:border-sky-400/50"
                >
                  Thử lại
                </button>
              </>
            ) : (
              <p>Không tìm thấy video 18+ phù hợp.</p>
            )}
          </div>
        ) : (
          <>
            <div className={gridClass}>
              {items.map((item) => {
                const isSelected = Boolean(selectedSlug && item.slug === selectedSlug);
                const isCurrent = Boolean(currentSlug && item.slug === currentSlug);
                const poster = item.thumbUrl || item.posterUrl || "";
                return (
                  <button
                    key={String(item.id)}
                    type="button"
                    disabled={busy || isCurrent}
                    onClick={() => onSelect(item)}
                    className={`group flex min-w-0 flex-col overflow-hidden rounded-xl border p-2 text-left transition disabled:opacity-60 ${
                      isSelected
                        ? "border-sky-400 bg-sky-500/15"
                        : "border-border bg-surface/80 hover:border-sky-400/50 hover:bg-surface-hover"
                    }`}
                  >
                    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black/70">
                      {poster ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={poster}
                          alt={item.title}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div className="grid h-full w-full place-items-center text-muted">
                          <Play className="size-4" />
                        </div>
                      )}
                      <span
                        className={`absolute bottom-1.5 right-1.5 rounded-full px-2 py-0.5 text-[10px] font-bold shadow ${
                          isCurrent
                            ? "bg-emerald-500 text-white"
                            : isSelected
                              ? "bg-sky-500 text-white"
                              : "bg-black/75 text-white opacity-90 group-hover:bg-sky-500"
                        }`}
                      >
                        {isCurrent ? "Đang phát" : isSelected ? selectedLabel : actionLabel}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs font-bold leading-snug text-fg group-hover:text-sky-300">
                      {item.title}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] text-muted">
                      {item.type === "HENTAI"
                        ? "Hentai"
                        : item.type === "REELS"
                          ? "Reels"
                          : item.type === "SHORT_DRAMA"
                            ? "Phim ngắn"
                            : "Video 18+"}{" "}
                      · {(item.viewCount ?? 0).toLocaleString("vi-VN")} xem
                    </p>
                  </button>
                );
              })}
            </div>

            {error && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <span className="min-w-0 truncate">{error}</span>
                <button
                  type="button"
                  onClick={loadNextPage}
                  className="shrink-0 rounded-full border border-rose-400/50 px-3 py-1 font-semibold hover:bg-rose-500/20"
                >
                  Thử lại
                </button>
              </div>
            )}

            {loadingMore && (
              <div className={gridClass}>
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={`more-${idx}`} className="space-y-2 rounded-xl border border-border bg-surface/60 p-2">
                    <div className="skeleton aspect-video w-full rounded-lg" />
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
    </div>
  );
}
