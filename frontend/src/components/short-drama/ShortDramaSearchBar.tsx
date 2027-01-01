"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { PlacementSlot } from "@/components/ads/PlacementSlot";
import { Thumb } from "@/components/movie/Thumb";
import { ChevronRightIcon, CloseIcon, SearchIcon } from "@/components/ui/icons";
import { ScrambleLabel } from "@/components/ui/ScrambleLabel";
import { formatCount } from "@/lib/format";
import { animateSearchBarFocusOrMount, animateSearchDropdown } from "@/lib/gsap-ui";
import { movieInfoHref } from "@/lib/movie-routes";
import { PUBLIC_SHORT_PROVIDER } from "@/lib/provider-alias";
import type { MovieSummary } from "@/lib/types";

const DEBOUNCE_MS = 250;
const MAX_SUGGESTED = 8;
const SEARCH_LIMIT = 10;

interface ShortDramaSearchBarProps {
  suggestedMovies: MovieSummary[];
  totalCount?: number;
  activeCategory?: string;
}

interface SearchState {
  query: string;
  status: "idle" | "loading" | "done" | "error";
  movies: MovieSummary[];
  total: number;
}

const INITIAL_SEARCH_STATE: SearchState = {
  query: "",
  status: "idle",
  movies: [],
  total: 0,
};

function extractSearchResults(payload: unknown): { movies: MovieSummary[]; total: number } {
  if (!payload || typeof payload !== "object") return { movies: [], total: 0 };
  const root = payload as Record<string, unknown>;
  const data =
    root.data && typeof root.data === "object" && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const list = Array.isArray(root.movies)
    ? root.movies
    : Array.isArray(data.items)
      ? data.items
      : Array.isArray(data.movies)
        ? data.movies
        : Array.isArray(root.data)
          ? root.data
          : Array.isArray(root.items)
            ? root.items
            : [];

  const movies = list.filter(
    (item): item is MovieSummary =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as Partial<MovieSummary>).slug === "string" &&
      typeof (item as Partial<MovieSummary>).name === "string",
  );

  const meta =
    data.meta && typeof data.meta === "object" ? (data.meta as Record<string, unknown>) : null;
  const totalRaw =
    typeof root.totalMovies === "number"
      ? root.totalMovies
      : typeof data.totalMovies === "number"
        ? data.totalMovies
        : typeof data.total === "number"
          ? data.total
          : typeof meta?.totalItems === "number"
            ? meta.totalItems
            : movies.length;

  return { movies, total: Math.max(movies.length, totalRaw) };
}

/**
 * Thanh tim kiem nhanh danh rieng cho kho Phim Ngan:
 * - Dung mau sac dong bo website (--brand, --surface, --border) + hieu ung GSAP trang chu.
 * - Goi /api/short-dramas/search khi go >= 2 ky tu va mo /phim/[slug]?sv=... khi chon ket qua.
 */
export function ShortDramaSearchBar({
  suggestedMovies,
  totalCount = 0,
  activeCategory,
}: ShortDramaSearchBarProps) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusAnimCleanupRef = useRef<(() => void) | null>(null);
  const dotPatternId = useId();

  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterCountry, setFilterCountry] = useState("");
  const [filterYear, setFilterYear] = useState("");
  const [filterLang, setFilterLang] = useState("");
  const [filterSort, setFilterSort] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchState, setSearchState] = useState<SearchState>(INITIAL_SEARCH_STATE);

  const hasFilters = Boolean(filterCountry || filterYear || filterLang || filterSort);
  const query = value.trim();
  const isLiveMode = query.length >= 2 || hasFilters;

  useEffect(() => {
    return animateSearchBarFocusOrMount(barRef.current);
  }, []);

  useEffect(() => {
    return () => {
      focusAnimCleanupRef.current?.();
      focusAnimCleanupRef.current = null;
    };
  }, []);

  const dedupedSuggested = useMemo<MovieSummary[]>(() => {
    const seen = new Set<string>();
    const list: MovieSummary[] = [];
    for (const movie of suggestedMovies) {
      if (!movie?.slug) continue;
      const key = `${(movie.provider || PUBLIC_SHORT_PROVIDER).toLowerCase()}:${movie.slug}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(movie);
      if (list.length >= MAX_SUGGESTED) break;
    }
    return list;
  }, [suggestedMovies]);

  useEffect(() => {
    if (!open || !isLiveMode) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearchState((prev) => ({
        query,
        status: "loading",
        movies: prev.query === query ? prev.movies : [],
        total: prev.query === query ? prev.total : 0,
      }));

      const sp = new URLSearchParams({
        limit: String(SEARCH_LIMIT),
      });
      if (query) sp.set("q", query);
      if (activeCategory) sp.set("category", activeCategory);
      if (filterCountry) sp.set("country", filterCountry);
      if (filterYear) sp.set("year", filterYear);
      if (filterLang) sp.set("lang", filterLang);
      if (filterSort) sp.set("sort", filterSort);

      fetch(`/api/short-dramas/search?${sp.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (res) => {
          const json = (await res.json().catch(() => null)) as unknown;
          if (!res.ok) throw new Error("SEARCH_FAILED");
          return extractSearchResults(json);
        })
        .then(({ movies, total }) => {
          if (controller.signal.aborted) return;
          setSearchState({ query, status: "done", movies, total });
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setSearchState({ query, status: "error", movies: [], total: 0 });
        });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeCategory, filterCountry, filterLang, filterSort, filterYear, isLiveMode, open, query]);

  const activeItems = useMemo(
    () => (isLiveMode ? (searchState.query === query ? searchState.movies : []) : dedupedSuggested),
    [dedupedSuggested, isLiveMode, query, searchState.movies, searchState.query],
  );

  const isLoading = isLiveMode && (searchState.query !== query || searchState.status === "loading");
  const isError = isLiveMode && searchState.query === query && searchState.status === "error";
  const showEmptySearch =
    isLiveMode &&
    !isLoading &&
    !isError &&
    searchState.query === query &&
    searchState.status === "done" &&
    activeItems.length === 0;

  const showDropdown = open && (isLiveMode ? true : dedupedSuggested.length > 0);

  useEffect(() => {
    if (!showDropdown) return;
    return animateSearchDropdown(dropdownRef.current);
  }, [showDropdown, isLiveMode, activeItems.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const container = containerRef.current;
      if (container && !container.contains(event.target as Node | null)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const handleClear = useCallback(() => {
    setValue("");
    setActiveIndex(-1);
    setSearchState(INITIAL_SEARCH_STATE);
    inputRef.current?.focus();
    setOpen(true);
  }, []);

  const handleOpenMovie = useCallback(
    (movie: MovieSummary) => {
      setOpen(false);
      router.push(movieInfoHref(movie.slug, movie.provider || PUBLIC_SHORT_PROVIDER));
    },
    [router],
  );

  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (activeIndex >= 0 && activeIndex < activeItems.length) {
        handleOpenMovie(activeItems[activeIndex]);
        return;
      }
      setOpen(true);
    },
    [activeIndex, activeItems, handleOpenMovie],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key === "ArrowDown" && activeItems.length > 0) {
        event.preventDefault();
        setOpen(true);
        setActiveIndex((prev) => (prev + 1) % activeItems.length);
      } else if (event.key === "ArrowUp" && activeItems.length > 0) {
        event.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? activeItems.length - 1 : prev - 1));
      }
    },
    [activeItems.length],
  );

  const placeholder =
    totalCount > 0
      ? `Tìm nhanh trong ${formatCount(totalCount)} Phim Ngắn & Hoạt Hình AI...`
      : "Tìm kiếm phim ngắn...";

  return (
    <div ref={containerRef} className="relative z-30 mx-auto mb-6 w-full max-w-2xl sm:mb-8">
      <PlacementSlot placement="short_19" className="mb-3" />
      <form onSubmit={handleSubmit} role="search" aria-label="Tìm kiếm Phim Ngắn">
        <div
          ref={barRef}
          className="seasonal-frost-panel flex h-11 items-center gap-2.5 rounded-full border border-border bg-surface/90 px-4 shadow-lg backdrop-blur-md transition focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/25 sm:h-12"
        >
          <span data-search-icon="" className="grid shrink-0 place-items-center text-brand">
            <SearchIcon width={18} height={18} />
          </span>
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setActiveIndex(-1);
              setOpen(true);
            }}
            onFocus={() => {
              setOpen(true);
              focusAnimCleanupRef.current?.();
              focusAnimCleanupRef.current = animateSearchBarFocusOrMount(barRef.current, { focused: true });
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Tìm kiếm Phim Ngắn"
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-muted sm:text-[15px]"
          />
          <button
            type="button"
            onClick={() => {
              setFilterOpen((prev) => !prev);
              setOpen(true);
            }}
            aria-expanded={filterOpen}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
              hasFilters || filterOpen
                ? "border-brand bg-brand/15 text-brand"
                : "border-border bg-chip text-muted hover:text-fg"
            }`}
          >
            Bộ lọc{hasFilters ? " •" : ""}
          </button>
          {value.length > 0 ? (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Xoá từ khoá tìm kiếm"
              className="grid size-7 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-hover hover:text-fg"
            >
              <CloseIcon width={15} height={15} />
            </button>
          ) : (
            <kbd
              aria-hidden="true"
              className="hidden h-7 shrink-0 place-items-center rounded-lg border border-border bg-chip px-2 text-[11px] font-semibold text-muted sm:grid"
            >
              Short
            </kbd>
          )}
        </div>
        {filterOpen && (
          <div className="mt-2 grid grid-cols-2 gap-2 rounded-2xl border border-border bg-surface/95 p-3 shadow-xl backdrop-blur-md sm:grid-cols-4">
            <select
              value={filterCountry}
              onChange={(e) => {
                setFilterCountry(e.target.value);
                setOpen(true);
              }}
              aria-label="Lọc theo quốc gia"
              className="rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-brand"
            >
              <option value="">Tất cả quốc gia</option>
              <option value="trung-quoc">Trung Quốc</option>
              <option value="han-quoc">Hàn Quốc</option>
              <option value="nhat-ban">Nhật Bản</option>
              <option value="viet-nam">Việt Nam</option>
            </select>
            <select
              value={filterYear}
              onChange={(e) => {
                setFilterYear(e.target.value);
                setOpen(true);
              }}
              aria-label="Lọc theo năm"
              className="rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-brand"
            >
              <option value="">Tất cả năm</option>
              <option value="2026">2026</option>
              <option value="2025">2025</option>
              <option value="2024">2024</option>
              <option value="2023">2023</option>
            </select>
            <select
              value={filterLang}
              onChange={(e) => {
                setFilterLang(e.target.value);
                setOpen(true);
              }}
              aria-label="Lọc theo ngôn ngữ"
              className="rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-brand"
            >
              <option value="">Tất cả ngôn ngữ</option>
              <option value="vs">Vietsub (VS)</option>
              <option value="tm">Thuyết minh (TM)</option>
              <option value="lt">Lồng tiếng (LT)</option>
            </select>
            <select
              value={filterSort}
              onChange={(e) => {
                setFilterSort(e.target.value);
                setOpen(true);
              }}
              aria-label="Sắp xếp"
              className="rounded-xl border border-border bg-canvas px-2.5 py-1.5 text-xs text-fg outline-none focus:border-brand"
            >
              <option value="">Mới nhất</option>
              <option value="most_viewed">Xem nhiều nhất</option>
              <option value="year_desc">Năm mới nhất</option>
            </select>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilterCountry("");
                  setFilterYear("");
                  setFilterLang("");
                  setFilterSort("");
                }}
                className="col-span-2 justify-self-end rounded-full border border-border bg-chip px-3 py-1 text-[11px] font-semibold text-muted hover:text-fg sm:col-span-4"
              >
                Xoá bộ lọc
              </button>
            )}
          </div>
        )}
      </form>

      {showDropdown && (
        <div
          ref={dropdownRef}
          className="seasonal-frost-panel absolute inset-x-0 top-[calc(100%+0.5rem)] z-40 overflow-hidden rounded-2xl border border-border bg-surface/95 shadow-2xl backdrop-blur-xl"
        >
          {/* Hoa tiet vong cung dong tam o goc tren phai theo mau brand */}
          <svg
            aria-hidden="true"
            viewBox="0 0 180 180"
            className="pointer-events-none absolute -right-4 -top-4 size-44 text-brand/20"
            fill="none"
          >
            <circle cx="140" cy="40" r="28" stroke="currentColor" strokeWidth="1" />
            <circle cx="140" cy="40" r="48" stroke="currentColor" strokeWidth="1" />
            <circle cx="140" cy="40" r="68" stroke="currentColor" strokeWidth="1" />
            <circle cx="140" cy="40" r="88" stroke="currentColor" strokeWidth="1" />
          </svg>
          {/* Hoa tiet luoi cham tinh te o goc duoi trai theo mau brand */}
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2 left-2 h-16 w-20 text-brand/15"
            fill="currentColor"
          >
            <defs>
              <pattern id={dotPatternId} x="0" y="0" width="12" height="12" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="1.25" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${dotPatternId})`} />
          </svg>
          <div className="relative z-10 flex items-center justify-between border-b border-border px-4 py-2.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-brand">
              {isLiveMode ? (
                "Kết quả Phim Ngắn"
              ) : (
                <ScrambleLabel text="ĐỀ XUẤT NỔI BẬT" active={showDropdown && !isLiveMode} />
              )}
            </span>
            {isLiveMode && !isLoading && searchState.total > 0 && (
              <span className="text-[11px] font-medium text-muted">
                {formatCount(searchState.total)} kết quả
              </span>
            )}
          </div>

          <div className="relative z-10 max-h-[min(60vh,420px)] overflow-y-auto p-1.5">
            {isLoading && activeItems.length === 0 ? (
              <div className="flex items-center gap-2.5 px-3 py-5 text-sm text-muted">
                <span className="size-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
                <span>Đang tìm Phim Ngắn...</span>
              </div>
            ) : isError ? (
              <p className="px-3 py-5 text-center text-sm text-muted">
                Không thể tìm kiếm Phim Ngắn lúc này. Vui lòng thử lại.
              </p>
            ) : showEmptySearch ? (
              <p className="px-3 py-5 text-center text-sm text-muted">
                Không tìm thấy Phim Ngắn phù hợp cho &ldquo;{query}&rdquo;.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {activeItems.map((movie, index) => {
                  const active = index === activeIndex;
                  const meta = [movie.year, movie.episodeCurrent, movie.quality, movie.lang]
                    .filter(Boolean)
                    .join(" · ");
                  const href = movieInfoHref(
                    movie.slug,
                    movie.provider || PUBLIC_SHORT_PROVIDER,
                  );

                  return (
                    <li
                      key={`${movie.provider || PUBLIC_SHORT_PROVIDER}-${movie.slug}`}
                      className="search-stagger-item"
                    >
                      <Link
                        href={href}
                        onClick={() => setOpen(false)}
                        onMouseEnter={() => setActiveIndex(index)}
                        className={`group flex items-center gap-3 rounded-xl px-2.5 py-2 transition ${
                          active ? "bg-brand/15" : "hover:bg-surface-hover"
                        }`}
                      >
                        <div className="relative h-14 w-11 shrink-0 overflow-hidden rounded-lg border border-border bg-canvas">
                          <Thumb
                            src={movie.posterUrl || movie.thumbUrl}
                            fallbackSrc={movie.thumbUrl || movie.posterUrl}
                            alt={movie.name}
                            sizes="48px"
                            className="size-full object-cover"
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-fg transition-colors group-hover:text-brand">
                            {movie.name}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-muted">
                            {meta || movie.originName || "Phim Ngắn"}
                          </p>
                        </div>

                        <ChevronRightIcon
                          width={16}
                          height={16}
                          className="shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-brand"
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
