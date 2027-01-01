"use client";

import {
  BadgeCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Loader2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { AdultAdGrid } from "@/components/adult/AdultAdGrid";
import { AdultVideoCard } from "@/components/adult/AdultVideoCard";
import {
  listAdultCatalog,
  listAdultRecentSearches,
  loadAdultCategoriesWithFallback,
  type AdultCatalogSort,
  type AdultCategoryDisplayItem,
  type AdultRecentSearchTerm,
} from "@/lib/adult-api";
import type { AdultVideoItem, AdultVideoType } from "@/lib/adult-types";

const PAGE_SIZE = 24;
const RECENT_SEARCH_LIMIT = 24;
const LOCAL_RECENT_KEY = "rapphim:adult-recent-searches";
const LOCAL_RECENT_MAX = 20;

type SearchSortOption =
  | "new"
  | "views_today"
  | "views_week"
  | "views_all"
  | "likes"
  | "duration";

const TYPE_TABS: Array<{ value: AdultVideoType; label: string }> = [
  { value: "MOVIE_18", label: "Phim sex" },
  { value: "HENTAI", label: "Hentai" },
  { value: "REELS", label: "Reels" },
  { value: "SHORT_DRAMA", label: "Phim ngắn" },
];

const VALID_TYPE_SET = new Set<AdultVideoType>(["MOVIE_18", "HENTAI", "REELS", "SHORT_DRAMA"]);

const SORT_OPTIONS: Array<{ value: SearchSortOption; label: string }> = [
  { value: "new", label: "Mới nhất" },
  { value: "views_today", label: "Xem nhiều hôm nay" },
  { value: "views_week", label: "Xem nhiều tuần" },
  { value: "views_all", label: "Xem nhiều nhất" },
  { value: "likes", label: "Nhiều thích" },
  { value: "duration", label: "Thời lượng dài" },
];

function parseTypesParam(raw: string | null): AdultVideoType[] {
  if (!raw) return [];
  const out: AdultVideoType[] = [];
  for (const token of raw.split(",")) {
    const up = token.trim().toUpperCase() as AdultVideoType;
    if (VALID_TYPE_SET.has(up) && !out.includes(up)) {
      out.push(up);
    }
  }
  return out;
}

function parseCategoriesParam(raw: string | null): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const token of raw.split(",")) {
    const low = token.trim().toLowerCase();
    if (low && !out.includes(low)) {
      out.push(low);
    }
  }
  return out;
}

function toggleValue<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function parseSortParam(raw: string | null): SearchSortOption {
  const low = (raw ?? "").trim().toLowerCase();
  if (
    low === "new" ||
    low === "views_today" ||
    low === "views_week" ||
    low === "views_all" ||
    low === "likes" ||
    low === "duration"
  ) {
    return low;
  }
  return "new";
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

function readLocalRecentSearches(): AdultRecentSearchTerm[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: AdultRecentSearchTerm[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && item.trim()) {
        out.push({ term: item.trim(), count: 1, lastSearchedAt: "" });
      } else if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const term = typeof rec.term === "string" ? rec.term.trim() : "";
        if (!term) continue;
        const count = Number(rec.count ?? 1);
        out.push({
          term,
          count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 1,
          lastSearchedAt: typeof rec.lastSearchedAt === "string" ? rec.lastSearchedAt : "",
        });
      }
    }
    return out.slice(0, LOCAL_RECENT_MAX);
  } catch {
    return [];
  }
}

function saveLocalRecentSearch(termRaw: string): AdultRecentSearchTerm[] {
  const term = termRaw.trim();
  if (typeof window === "undefined" || !term) return readLocalRecentSearches();
  const key = term.toLocaleLowerCase("vi-VN");
  const current = readLocalRecentSearches();
  const existing = current.find((entry) => entry.term.toLocaleLowerCase("vi-VN") === key);
  const updated: AdultRecentSearchTerm[] = [
    {
      term,
      count: existing ? existing.count + 1 : 1,
      lastSearchedAt: new Date().toISOString(),
    },
    ...current.filter((entry) => entry.term.toLocaleLowerCase("vi-VN") !== key),
  ].slice(0, LOCAL_RECENT_MAX);
  try {
    window.localStorage.setItem(LOCAL_RECENT_KEY, JSON.stringify(updated));
  } catch {
    // Bo qua neu trinh duyet chan localStorage (che do an danh day dung luong).
  }
  return updated;
}

function mergeRecentSearches(
  serverTerms: AdultRecentSearchTerm[],
  localTerms: AdultRecentSearchTerm[],
): AdultRecentSearchTerm[] {
  const map = new Map<string, AdultRecentSearchTerm>();
  const addEntry = (entry: AdultRecentSearchTerm) => {
    const clean = entry.term.trim();
    if (!clean) return;
    const key = clean.toLocaleLowerCase("vi-VN");
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...entry, term: clean });
      return;
    }
    const nextTime =
      entry.lastSearchedAt && (!prev.lastSearchedAt || entry.lastSearchedAt > prev.lastSearchedAt)
        ? entry.lastSearchedAt
        : prev.lastSearchedAt;
    map.set(key, {
      term: prev.count >= entry.count ? prev.term : clean,
      count: Math.max(prev.count, entry.count),
      lastSearchedAt: nextTime,
    });
  };

  for (const item of serverTerms) addEntry(item);
  for (const item of localTerms) addEntry(item);

  return Array.from(map.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.lastSearchedAt.localeCompare(a.lastSearchedAt);
    })
    .slice(0, RECENT_SEARCH_LIMIT);
}

function getTagCloudToneClass(count: number, minCount: number, maxCount: number): string {
  if (maxCount <= minCount) return "text-xs font-medium text-fg/85";
  const ratio = (count - minCount) / (maxCount - minCount);
  if (ratio >= 0.66) return "text-[13px] font-bold text-fg";
  if (ratio >= 0.33) return "text-xs font-semibold text-fg/90";
  return "text-[11px] font-medium text-muted";
}

interface CategoryFilterListProps {
  categories: AdultCategoryDisplayItem[];
  selectedCategories: string[];
  loading: boolean;
  notice: string | null;
  failed: boolean;
  onSelectCategories: (next: string[]) => void;
  onToggleCategory: (slug: string) => void;
  onRetry: () => void;
}

function CategoryFilterList({
  categories,
  selectedCategories,
  loading,
  notice,
  failed,
  onSelectCategories,
  onToggleCategory,
  onRetry,
}: CategoryFilterListProps) {
  return (
    <div className="space-y-2">
      {notice && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-fg/90">
          <span>{notice}</span>{" "}
          <button
            type="button"
            onClick={onRetry}
            className="font-semibold text-brand hover:underline"
          >
            Thử lại
          </button>
        </div>
      )}

      {loading && categories.length === 0 ? (
        <div className="space-y-1.5" aria-busy="true">
          {Array.from({ length: 8 }, (_, idx) => (
            <div key={idx} className="h-8 animate-pulse rounded-xl bg-canvas/80" />
          ))}
        </div>
      ) : categories.length === 0 && !failed ? (
        <p className="px-2 py-4 text-center text-xs text-muted">
          Chưa có thể loại có video.
        </p>
      ) : (
        <ul className="space-y-1" role="list" aria-label="Danh sách thể loại">
          <li>
            <button
              type="button"
              onClick={() => onSelectCategories([])}
              aria-pressed={selectedCategories.length === 0}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                selectedCategories.length === 0
                  ? "bg-brand/15 text-brand ring-1 ring-inset ring-brand/45"
                  : "text-fg/85 hover:bg-canvas/80 hover:text-fg"
              }`}
            >
              <span className="min-w-0 truncate">Tất cả thể loại</span>
              {selectedCategories.length > 0 && (
                <span className="shrink-0 text-[11px] font-medium text-muted">Bỏ lọc</span>
              )}
            </button>
          </li>
          {categories.map((cat) => {
            const slug = cat.slug.toLowerCase();
            const active = selectedCategories.includes(slug);
            return (
              <li key={cat.slug}>
                <button
                  type="button"
                  onClick={() => onToggleCategory(slug)}
                  aria-pressed={active}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition ${
                    active
                      ? "bg-brand/15 font-bold text-brand ring-1 ring-inset ring-brand/45"
                      : "font-medium text-fg/85 hover:bg-canvas/80 hover:text-fg"
                  }`}
                >
                  <span className="min-w-0 truncate">{cat.name}</span>
                  {cat.count !== undefined && (
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        active ? "font-bold text-brand" : "text-muted"
                      }`}
                    >
                      {cat.count.toLocaleString("vi-VN")}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function AdultSearchContent() {
  const searchParams = useSearchParams();
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const routerQueryStr = searchParams.toString();
  const routerQueryRef = useRef(routerQueryStr);
  const [urlOverride, setUrlOverride] = useState<{ base: string; search: string } | null>(null);
  const activeSearch =
    urlOverride && urlOverride.base === routerQueryStr ? urlOverride.search : routerQueryStr;
  const activeParams = useMemo(() => new URLSearchParams(activeSearch), [activeSearch]);

  const urlQuery = (activeParams.get("q") ?? "").trim();
  const urlTypeRaw = activeParams.get("type");
  const urlCategoryRaw = activeParams.get("category");
  const urlTypes = useMemo(() => parseTypesParam(urlTypeRaw), [urlTypeRaw]);
  const urlCategories = useMemo(() => parseCategoriesParam(urlCategoryRaw), [urlCategoryRaw]);
  const urlTypeParam = urlTypes.join(",");
  const urlCategoryParam = urlCategories.join(",");
  const urlSort = parseSortParam(activeParams.get("sort"));
  const urlPage = Math.max(1, Number.parseInt(activeParams.get("page") ?? "1", 10) || 1);

  useEffect(() => {
    routerQueryRef.current = routerQueryStr;
  }, [routerQueryStr]);

  useEffect(() => {
    const onPopState = () => {
      const nextSearch = window.location.search.startsWith("?")
        ? window.location.search.slice(1)
        : window.location.search;
      setUrlOverride({ base: routerQueryRef.current, search: nextSearch });
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  const [categories, setCategories] = useState<AdultCategoryDisplayItem[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryNotice, setCategoryNotice] = useState<string | null>(null);
  const [categoryLoadFailed, setCategoryLoadFailed] = useState(false);
  const [categoryRetryTick, setCategoryRetryTick] = useState(0);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

  const [serverRecent, setServerRecent] = useState<AdultRecentSearchTerm[]>([]);
  const [localRecent, setLocalRecent] = useState<AdultRecentSearchTerm[]>([]);
  const [recentRefreshTick, setRecentRefreshTick] = useState(0);
  const [searchFocused, setSearchFocused] = useState(false);

  // Dong bo input tu URL ma khong dung setState trong useEffect.
  const [inputState, setInputState] = useState<{ base: string; value: string }>({
    base: urlQuery,
    value: urlQuery,
  });
  const searchInput = inputState.base === urlQuery ? inputState.value : urlQuery;

  const [items, setItems] = useState<AdultVideoItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadAdultCategoriesWithFallback({ bypassCache: categoryRetryTick > 0 }).then((res) => {
      if (cancelled) return;
      setCategories(res.items);
      setCategoryNotice(res.notice);
      setCategoryLoadFailed(res.failed);
      setCategoriesLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [categoryRetryTick]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setLocalRecent(readLocalRecentSearches());
    });
    void listAdultRecentSearches(RECENT_SEARCH_LIMIT, { bypassCache: recentRefreshTick > 0 })
      .then((list) => {
        if (!cancelled) setServerRecent(list);
      })
      .catch(() => {
        // Non-blocking: neu server chua san sang thi van hien thi lich su tim kiem cuc bo.
      });
    return () => {
      cancelled = true;
    };
  }, [recentRefreshTick]);

  useEffect(() => {
    if (!mobileFilterOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileFilterOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileFilterOpen]);

  const handleRetryCategories = useCallback(() => {
    setCategoriesLoading(true);
    setCategoryRetryTick((prev) => prev + 1);
  }, []);

  const scrollToResultsTop = useCallback(() => {
    const el = resultsRef.current;
    if (!el) return;
    if (el.getBoundingClientRect().top < 0) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const updateUrl = useCallback(
    (patch: {
      q?: string;
      types?: AdultVideoType[];
      categories?: string[];
      sort?: SearchSortOption;
      page?: number;
    }) => {
      const nextQ = patch.q !== undefined ? patch.q.trim() : urlQuery;
      const nextTypes = patch.types !== undefined ? patch.types : urlTypes;
      const nextCategories = patch.categories !== undefined ? patch.categories : urlCategories;
      const nextSort = patch.sort ?? urlSort;
      const nextPage = patch.page ?? 1;

      const sp = new URLSearchParams();
      if (nextQ) sp.set("q", nextQ);
      if (nextTypes.length > 0) sp.set("type", nextTypes.join(","));
      if (nextCategories.length > 0) sp.set("category", nextCategories.join(","));
      if (nextSort !== "new") sp.set("sort", nextSort);
      if (nextPage > 1) sp.set("page", String(nextPage));

      const qs = sp.toString();
      if (qs === activeSearch) return;
      const target = qs ? `/phim18/tim-kiem?${qs}` : "/phim18/tim-kiem";
      // Dung pushState thay cho router.push de doi trang/loc tuc thi ma khong cho RSC roundtrip.
      window.history.pushState(window.history.state, "", target);
      setUrlOverride({ base: routerQueryRef.current, search: qs });
    },
    [activeSearch, urlCategories, urlQuery, urlSort, urlTypes],
  );

  const handlePageChange = useCallback(
    (nextPage: number) => {
      if (nextPage === urlPage) return;
      updateUrl({ page: nextPage });
      scrollToResultsTop();
    },
    [scrollToResultsTop, updateUrl, urlPage],
  );

  useEffect(() => {
    const controller = new AbortController();
    async function runSearch() {
      setLoading(true);
      setError(null);
      try {
        const res = await listAdultCatalog(
          {
            q: urlQuery || undefined,
            type: (urlTypeParam || "ALL") as AdultVideoType | "ALL",
            category: urlCategoryParam || undefined,
            sort: urlSort as AdultCatalogSort,
            page: urlPage,
            size: PAGE_SIZE,
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setItems(res.items);
        setTotalItems(res.totalItems);
        setTotalPages(Math.max(1, res.totalPages));
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setItems([]);
        setTotalItems(0);
        setTotalPages(1);
        setError(err instanceof Error ? err.message : "Không thể tìm kiếm video lúc này.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void runSearch();
    return () => {
      controller.abort();
    };
  }, [urlCategoryParam, urlPage, urlQuery, urlSort, urlTypeParam]);

  const applySearchTerm = useCallback(
    (termRaw: string) => {
      const term = termRaw.trim();
      setInputState({ base: term, value: term });
      if (term) {
        setLocalRecent(saveLocalRecentSearch(term));
      }
      updateUrl({ q: term, page: 1 });
      if (term) {
        setRecentRefreshTick((prev) => prev + 1);
      }
    },
    [updateUrl],
  );

  const handleSubmitSearch = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      applySearchTerm(searchInput);
    },
    [applySearchTerm, searchInput],
  );

  const handleSelectCategories = useCallback(
    (next: string[]) => {
      updateUrl({ categories: next, page: 1 });
    },
    [updateUrl],
  );

  const handleToggleCategory = useCallback(
    (slug: string) => {
      updateUrl({ categories: toggleValue(urlCategories, slug), page: 1 });
    },
    [updateUrl, urlCategories],
  );

  const handleOpenSearchModal = useCallback(() => {
    window.dispatchEvent(new Event("rapphim:open-adult-search"));
  }, []);

  const handleClearFilters = useCallback(() => {
    setInputState({ base: "", value: "" });
    if (activeSearch === "") return;
    window.history.pushState(window.history.state, "", "/phim18/tim-kiem");
    setUrlOverride({ base: routerQueryRef.current, search: "" });
  }, [activeSearch]);

  const mergedRecentTerms = useMemo(
    () => mergeRecentSearches(serverRecent, localRecent),
    [localRecent, serverRecent],
  );

  const visibleRecentTerms = useMemo(() => {
    const filter = searchFocused ? searchInput.trim().toLocaleLowerCase("vi-VN") : "";
    if (!filter) return mergedRecentTerms;
    const matched = mergedRecentTerms.filter((entry) =>
      entry.term.toLocaleLowerCase("vi-VN").includes(filter),
    );
    return matched.length > 0 ? matched : mergedRecentTerms;
  }, [mergedRecentTerms, searchFocused, searchInput]);

  const recentCountBounds = useMemo(() => {
    let min = Number.POSITIVE_INFINITY;
    let max = 0;
    for (const item of visibleRecentTerms) {
      if (item.count < min) min = item.count;
      if (item.count > max) max = item.count;
    }
    return { min: Number.isFinite(min) ? min : 1, max };
  }, [visibleRecentTerms]);

  const pageNumbers = useMemo(
    () => buildPageNumbers(urlPage, totalPages),
    [totalPages, urlPage],
  );

  const activeFilterCount =
    urlTypes.length + urlCategories.length + (urlSort !== "new" ? 1 : 0) + (urlQuery ? 1 : 0);
  const hasActiveFilter = activeFilterCount > 0;

  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.slug.toLowerCase(), c.name])),
    [categories],
  );
  const typeLabelMap = useMemo(
    () => new Map(TYPE_TABS.map((tab) => [tab.value, tab.label])),
    [],
  );
  const sortLabelMap = useMemo(
    () => new Map<SearchSortOption, string>(SORT_OPTIONS.map((opt) => [opt.value, opt.label])),
    [],
  );

  const activePills = useMemo<
    Array<{ key: "type" | "category" | "sort" | "q"; label: string; value: string }>
  >(() => {
    const pills: Array<{ key: "type" | "category" | "sort" | "q"; label: string; value: string }> =
      [];
    if (urlTypes.length > 0) {
      pills.push({
        key: "type",
        label: "Loại",
        value: urlTypes.map((t) => typeLabelMap.get(t) ?? t).join(", "),
      });
    }
    if (urlCategories.length > 0) {
      pills.push({
        key: "category",
        label: "Thể loại",
        value: urlCategories.map((slug) => categoryNameMap.get(slug) ?? slug).join(", "),
      });
    }
    if (urlSort !== "new") {
      pills.push({
        key: "sort",
        label: "Sắp xếp",
        value: sortLabelMap.get(urlSort) ?? urlSort,
      });
    }
    if (urlQuery) {
      pills.push({
        key: "q",
        label: "Từ khoá",
        value: urlQuery,
      });
    }
    return pills;
  }, [categoryNameMap, sortLabelMap, typeLabelMap, urlCategories, urlQuery, urlSort, urlTypes]);

  const handleRemovePill = useCallback(
    (key: "type" | "category" | "sort" | "q") => {
      if (key === "type") updateUrl({ types: [], page: 1 });
      else if (key === "category") updateUrl({ categories: [], page: 1 });
      else if (key === "sort") updateUrl({ sort: "new", page: 1 });
      else if (key === "q") updateUrl({ q: "", page: 1 });
    },
    [updateUrl],
  );

  const isOnlyReels = urlTypes.length === 1 && urlTypes[0] === "REELS";
  const isOnlyHentai = urlTypes.length === 1 && urlTypes[0] === "HENTAI";
  const isPortraitGrid = isOnlyReels || isOnlyHentai;
  const gridClassName = isPortraitGrid
    ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4"
    : "grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4";

  // Khi xem Tat ca hoac hon hop nhieu loai, tach Reels 9:16 ra luoi doc rieng de khong bi keo dan card ngang.
  const { landscapeItems, reelItems } = useMemo(() => {
    if (isPortraitGrid) {
      return { landscapeItems: [] as AdultVideoItem[], reelItems: items };
    }
    const landscape: AdultVideoItem[] = [];
    const reels: AdultVideoItem[] = [];
    for (const item of items) {
      if (item.type === "REELS") reels.push(item);
      else landscape.push(item);
    }
    return { landscapeItems: landscape, reelItems: reels };
  }, [isPortraitGrid, items]);

  const matchingCreators = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{
      handle: string;
      name: string;
      avatarUrl: string | null;
      verified: boolean;
      count: number;
    }> = [];
    const indexByHandle = new Map<string, number>();

    for (const item of items) {
      const handle = item.uploaderHandle?.trim();
      if (!handle) continue;
      const key = handle.toLowerCase();
      if (seen.has(key)) {
        const idx = indexByHandle.get(key);
        if (idx !== undefined) out[idx].count += 1;
        continue;
      }
      seen.add(key);
      indexByHandle.set(key, out.length);
      out.push({
        handle,
        name: item.uploaderName?.trim() || `@${handle}`,
        avatarUrl: item.uploaderAvatarUrl?.trim() || null,
        verified: Boolean(
          item.trustedUploader || (item.uploaderNameTier && item.uploaderNameTier !== "normal"),
        ),
        count: 1,
      });
    }
    return out;
  }, [items]);

  return (
    <div className="mx-auto w-full max-w-[1680px] space-y-5 overflow-x-clip pb-8">
      {/* Tieu de, o tim kiem truc tiep, tu khoa tim gan day & tab loai */}
      <section className="motion-fade-up space-y-4 rounded-3xl border border-border bg-surface/85 p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl font-extrabold tracking-tight text-fg sm:text-2xl">
              Tìm kiếm VuaPhimX
            </h1>
            <p className="text-xs text-muted">
              Chọn loại nội dung, thể loại hoặc sắp xếp để lọc kết quả tức thì
            </p>
          </div>
          <form onSubmit={handleSubmitSearch} className="flex w-full items-center gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-72 md:w-80">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                onChange={(e) => setInputState({ base: urlQuery, value: e.target.value })}
                placeholder="Nhập từ khoá (có dấu hoặc không dấu)..."
                aria-label="Từ khoá tìm kiếm video"
                className="h-10 w-full rounded-full border border-border bg-canvas/85 pl-9 pr-9 text-base text-fg placeholder:text-muted outline-none transition focus:border-brand sm:h-9 sm:text-sm"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setInputState({ base: urlQuery, value: "" });
                    if (urlQuery) updateUrl({ q: "", page: 1 });
                  }}
                  aria-label="Xoá nội dung tìm kiếm"
                  className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted transition hover:bg-surface hover:text-fg"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg transition hover:brightness-105 active:scale-[0.98] sm:h-9"
            >
              Tìm
            </button>
          </form>
        </div>

        {/* Dai tu khoa tim kiem gan day / pho bien (tag cloud) */}
        {visibleRecentTerms.length > 0 && (
          <div className="space-y-2 border-t border-border/60 pt-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <Clock className="size-3.5 text-brand" aria-hidden="true" />
              <span>Tìm kiếm gần đây &amp; phổ biến</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {visibleRecentTerms.map((entry) => {
                const isActive =
                  urlQuery.toLocaleLowerCase("vi-VN") ===
                  entry.term.toLocaleLowerCase("vi-VN");
                const toneClass = getTagCloudToneClass(
                  entry.count,
                  recentCountBounds.min,
                  recentCountBounds.max,
                );
                return (
                  <button
                    key={entry.term.toLocaleLowerCase("vi-VN")}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applySearchTerm(entry.term)}
                    className={`max-w-full truncate rounded-full border px-2.5 py-1 transition ${toneClass} ${
                      isActive
                        ? "border-brand/60 bg-brand/15 text-brand"
                        : "border-border/80 bg-canvas/70 hover:border-brand/50 hover:bg-surface-hover hover:text-brand"
                    }`}
                    title={
                      entry.count > 1
                        ? `${entry.term} (${entry.count.toLocaleString("vi-VN")} lượt)`
                        : entry.term
                    }
                  >
                    {entry.term}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab loai video (tu ap dung ngay) + Nut mo bo loc mobile + Sap xep */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/80 pt-3.5">
          <div className="no-scrollbar flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => updateUrl({ types: [], page: 1 })}
              aria-pressed={urlTypes.length === 0}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                urlTypes.length === 0
                  ? "bg-brand text-brand-fg shadow-sm"
                  : "border border-border bg-canvas/75 text-muted hover:border-brand/45 hover:text-fg"
              }`}
            >
              Tất cả
            </button>
            {TYPE_TABS.map((tab) => {
              const active = urlTypes.includes(tab.value);
              return (
                <button
                  key={tab.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateUrl({ types: toggleValue(urlTypes, tab.value), page: 1 })}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? "bg-brand text-brand-fg shadow-sm"
                      : "border border-border bg-canvas/75 text-muted hover:border-brand/45 hover:text-fg"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
            <button
              type="button"
              onClick={() => setMobileFilterOpen(true)}
              aria-expanded={mobileFilterOpen}
              aria-controls="adult-search-category-sheet"
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition lg:hidden ${
                urlCategories.length > 0
                  ? "border-brand/60 bg-brand/15 text-brand"
                  : "border-border bg-canvas text-fg hover:border-brand/45"
              }`}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>
                Bộ lọc thể loại
                {urlCategories.length > 0 ? ` (${urlCategories.length})` : ""}
              </span>
            </button>

            <div className="flex items-center gap-2">
              <SlidersHorizontal className="hidden size-3.5 text-muted sm:block" aria-hidden="true" />
              <div className="relative shrink-0">
                <select
                  aria-label="Sắp xếp kết quả"
                  value={urlSort}
                  onChange={(e) =>
                    updateUrl({ sort: parseSortParam(e.target.value), page: 1 })
                  }
                  className="h-9 cursor-pointer appearance-none rounded-xl border border-border bg-canvas pl-3 pr-8 text-xs! font-semibold text-fg outline-none transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/45 focus:border-brand"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted"
                />
              </div>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-border bg-canvas px-3 text-xs font-semibold text-muted transition hover:border-brand/45 hover:text-fg"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  <span>Bỏ chọn</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Bo cuc 2 cot tren desktop: sidebar the loai doc ben trai + ket qua ben phai */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <aside
          aria-label="Bộ lọc thể loại"
          className="hidden shrink-0 rounded-3xl border border-border bg-surface/85 p-4 shadow-sm lg:sticky lg:top-20 lg:block lg:max-h-[calc(100dvh-6rem)] lg:w-64 lg:overflow-y-auto xl:w-72"
        >
          <div className="mb-3 flex items-center justify-between gap-2 px-1">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-fg">
              Thể loại
            </h2>
            {urlCategories.length > 0 ? (
              <button
                type="button"
                onClick={() => handleSelectCategories([])}
                className="text-[11px] font-semibold text-brand hover:underline"
              >
                Bỏ chọn ({urlCategories.length})
              </button>
            ) : (
              categories.length > 0 && (
                <span className="text-[11px] font-medium tabular-nums text-muted">
                  {categories.length}
                </span>
              )
            )}
          </div>
          <CategoryFilterList
            categories={categories}
            selectedCategories={urlCategories}
            loading={categoriesLoading}
            notice={categoryNotice}
            failed={categoryLoadFailed}
            onSelectCategories={handleSelectCategories}
            onToggleCategory={handleToggleCategory}
            onRetry={handleRetryCategories}
          />
        </aside>

        <div className="min-w-0 flex-1 space-y-5">
          {/* Chip tu khoa dang tim & so luong ket qua */}
          <div
            ref={resultsRef}
            className="scroll-mt-20 flex flex-wrap items-center justify-between gap-2 px-1"
          >
            <div className="flex flex-wrap items-center gap-2">
              {urlQuery && (
                <div className="inline-flex max-w-full items-center gap-1 rounded-full border border-brand/45 bg-brand/12 py-1 pl-3 pr-1.5 text-xs">
                  <button
                    type="button"
                    onClick={handleOpenSearchModal}
                    data-tv-focus="true"
                    className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-fg transition-colors duration-150 hover:text-brand"
                    title="Bấm để đổi từ khoá tìm kiếm"
                  >
                    <Search className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
                    <span className="truncate">
                      Kết quả cho: <span className="font-bold text-brand">{urlQuery}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateUrl({ q: "", page: 1 })}
                    aria-label="Xoá từ khoá"
                    className="grid size-5 shrink-0 place-items-center rounded-full text-muted transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-surface hover:text-fg active:scale-[0.92]"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              )}

              <p className="inline-flex items-center gap-1.5 text-xs text-muted sm:text-sm">
                {loading && items.length === 0 ? (
                  "Đang tìm kiếm..."
                ) : (
                  <>
                    Tìm thấy{" "}
                    <span className="font-bold tabular-nums text-fg">
                      {totalItems.toLocaleString("vi-VN")}
                    </span>{" "}
                    kết quả
                    {loading && (
                      <span
                        role="status"
                        aria-live="polite"
                        className="ml-1 inline-flex items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-2 py-0.5 text-[11px] font-semibold text-brand"
                      >
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                        <span>Đang tải...</span>
                      </span>
                    )}
                  </>
                )}
              </p>
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-[11px] font-semibold text-muted transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-brand/45 hover:text-fg active:scale-[0.96]"
              >
                <X className="size-3" />
                <span>Xoá bộ lọc</span>
                <span className="grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold tabular-nums text-brand-fg">
                  {activeFilterCount}
                </span>
              </button>
            )}
          </div>

          {activePills.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Đang áp dụng:
              </span>
              {activePills.map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  data-tv-focus="true"
                  onClick={() => handleRemovePill(pill.key)}
                  aria-label={`Bỏ lọc ${pill.label}: ${pill.value}`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-brand/45 bg-brand/12 px-3 py-1 text-xs font-medium text-fg transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand hover:bg-brand/20 active:scale-[0.96]"
                >
                  <span className="shrink-0 text-muted">{pill.label}:</span>
                  <span className="truncate font-semibold text-brand">{pill.value}</span>
                  <X className="size-3 shrink-0 text-brand" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-fg">
              {error}
            </div>
          )}

          {/* Chip thanh vien khop tu khoa tu ket qua thuc te */}
          {matchingCreators.length > 0 && (
            <section
              aria-label="Thành viên khớp từ khoá"
              className={`space-y-2.5 rounded-2xl border border-border bg-surface/75 px-4 py-3 transition-opacity duration-150 ${
                loading ? "opacity-60" : "opacity-100"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-fg">
                <Users className="size-3.5 text-brand" aria-hidden="true" />
                <span>Thành viên khớp từ khoá</span>
                <span className="rounded-full bg-chip px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted">
                  {matchingCreators.length}
                </span>
              </div>
              <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
                {matchingCreators.map((creator) => (
                  <Link
                    key={creator.handle}
                    href={`/phim18/kenh/${encodeURIComponent(creator.handle)}`}
                    prefetch={false}
                    data-tv-focus="true"
                    className="inline-flex shrink-0 items-center gap-2 rounded-full border border-border bg-canvas/80 py-1 pl-1.5 pr-3 text-xs font-semibold text-fg transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/55 hover:bg-surface-hover active:scale-[0.96]"
                  >
                    {creator.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={creator.avatarUrl}
                        alt={creator.name}
                        loading="lazy"
                        className="size-6 shrink-0 rounded-full object-cover ring-1 ring-border"
                      />
                    ) : (
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand/15 text-[10px] font-bold uppercase text-brand">
                        {creator.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="max-w-[140px] truncate">{creator.name}</span>
                    {creator.verified && (
                      <BadgeCheck className="size-3.5 shrink-0 text-brand" aria-label="Đã xác thực" />
                    )}
                    <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-muted">
                      {creator.count}
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* Luoi quang cao 2x2 sach se phia tren luoi ket qua */}
          <AdultAdGrid placement="header_banner" />

          {/* Luoi ket qua */}
          {loading && items.length === 0 ? (
            <div className={gridClassName} aria-busy="true">
              {Array.from({ length: isPortraitGrid ? 10 : 8 }, (_, idx) => (
                <div
                  key={idx}
                  className={`animate-pulse rounded-[var(--ux-radius-card,0.3125rem)] bg-surface ${
                    isPortraitGrid ? "aspect-[2/3]" : "aspect-video"
                  }`}
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="motion-fade-up flex flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-border bg-surface/65 px-6 py-14 text-center">
              <span className="grid size-14 place-items-center rounded-2xl bg-brand/12 text-brand">
                <Film className="size-7" />
              </span>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-fg">Không tìm thấy video phù hợp</h2>
                <p className="max-w-md text-xs leading-relaxed text-muted">
                  {urlQuery
                    ? `Không có kết quả nào khớp với "${urlQuery}". Hãy thử rút gọn từ khoá, gõ không dấu hoặc bỏ bớt bộ lọc thể loại.`
                    : "Chưa có video nào khớp bộ lọc hiện tại."}
                </p>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-bold text-brand-fg transition hover:brightness-105"
                  >
                    <X className="size-3.5" />
                    <span>Đặt lại tìm kiếm</span>
                  </button>
                )}
                <Link
                  href="/phim18"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-canvas px-4 text-xs font-semibold text-fg transition hover:border-brand/50 hover:text-brand"
                >
                  <Sparkles className="size-3.5" />
                  <span>Khám phá Trang chủ 18+</span>
                </Link>
              </div>
            </div>
          ) : isPortraitGrid ? (
            <div
              aria-busy={loading}
              className={`${gridClassName} transition-opacity duration-150 ${
                loading ? "pointer-events-none opacity-60" : "opacity-100"
              }`}
            >
              {items.map((video) => (
                <AdultVideoCard
                  key={String(video.id)}
                  video={video}
                  orientation={isOnlyHentai ? "portrait" : "landscape"}
                  aspect="portrait"
                />
              ))}
            </div>
          ) : (
            <div
              aria-busy={loading}
              className={`space-y-6 transition-opacity duration-150 ${
                loading ? "pointer-events-none opacity-60" : "opacity-100"
              }`}
            >
              {landscapeItems.length > 0 && (
                <div className={gridClassName}>
                  {landscapeItems.map((video) => (
                    <AdultVideoCard
                      key={String(video.id)}
                      video={video}
                      orientation="landscape"
                      aspect="landscape"
                    />
                  ))}
                </div>
              )}
              {reelItems.length > 0 && (
                <section className="space-y-3" aria-label="Reels ngắn phù hợp">
                  <div className="flex items-center gap-2 px-1">
                    <h2 className="text-sm font-bold text-fg">Reels ngắn</h2>
                    <span className="rounded-full bg-chip px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted">
                      {reelItems.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {reelItems.map((video) => (
                      <AdultVideoCard
                        key={String(video.id)}
                        video={video}
                        orientation="landscape"
                        aspect="portrait"
                      />
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* Phan trang */}
          {totalPages > 1 && (
            <nav
              aria-label="Phân trang kết quả tìm kiếm"
              className="flex flex-wrap items-center justify-center gap-1.5 pt-2"
            >
              <button
                type="button"
                disabled={urlPage <= 1}
                onClick={() => handlePageChange(Math.max(1, urlPage - 1))}
                aria-label="Trang trước"
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition hover:border-brand/50 hover:bg-surface-hover disabled:opacity-40"
              >
                <ChevronLeft className="size-3.5" />
                <span className="hidden sm:inline">Trước</span>
              </button>

              {pageNumbers.map((entry, idx) =>
                entry === "ellipsis" ? (
                  <span key={`e-${idx}`} className="px-1.5 text-xs text-muted">
                    …
                  </span>
                ) : (
                  <button
                    key={entry}
                    type="button"
                    aria-current={entry === urlPage ? "page" : undefined}
                    onClick={() => handlePageChange(entry)}
                    className={`grid h-9 min-w-9 place-items-center rounded-xl px-2.5 text-xs font-bold tabular-nums transition ${
                      entry === urlPage
                        ? "bg-brand text-brand-fg shadow-sm"
                        : "border border-border bg-surface text-fg/85 hover:border-brand/50 hover:text-brand"
                    }`}
                  >
                    {entry}
                  </button>
                ),
              )}

              <button
                type="button"
                disabled={urlPage >= totalPages}
                onClick={() => handlePageChange(Math.min(totalPages, urlPage + 1))}
                aria-label="Trang sau"
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition hover:border-brand/50 hover:bg-surface-hover disabled:opacity-40"
              >
                <span className="hidden sm:inline">Sau</span>
                <ChevronRight className="size-3.5" />
              </button>

              {loading && items.length > 0 && (
                <span
                  role="status"
                  aria-live="polite"
                  className="ml-1 inline-flex items-center gap-1 text-[11px] font-semibold text-brand"
                >
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  <span>Đang tải...</span>
                </span>
              )}
            </nav>
          )}
        </div>
      </div>

      {/* Bottom sheet loc the loai tren mobile (< lg) */}
      {mobileFilterOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/60 backdrop-blur-[2px] lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Bộ lọc thể loại"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            id="adult-search-category-sheet"
            className="flex max-h-[80dvh] w-full flex-col rounded-t-3xl border-t border-border bg-surface shadow-2xl"
            style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-sm font-extrabold text-fg">Bộ lọc thể loại</h2>
                {urlCategories.length > 0 && (
                  <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold tabular-nums text-brand-fg">
                    {urlCategories.length}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {urlCategories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleSelectCategories([])}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    Bỏ chọn
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen(false)}
                  aria-label="Đóng bộ lọc thể loại"
                  className="grid size-8 place-items-center rounded-full border border-border bg-canvas text-muted transition hover:text-fg"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <CategoryFilterList
                categories={categories}
                selectedCategories={urlCategories}
                loading={categoriesLoading}
                notice={categoryNotice}
                failed={categoryLoadFailed}
                onSelectCategories={handleSelectCategories}
                onToggleCategory={handleToggleCategory}
                onRetry={handleRetryCategories}
              />
            </div>

            <div className="border-t border-border px-4 pt-3">
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="flex h-10 w-full items-center justify-center rounded-xl bg-brand text-xs font-bold text-brand-fg transition hover:brightness-105 active:scale-[0.99]"
              >
                Xem {totalItems.toLocaleString("vi-VN")} kết quả
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdultSearchPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1680px] space-y-5">
          <div className="h-44 animate-pulse rounded-3xl bg-surface" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, idx) => (
              <div key={idx} className="aspect-video animate-pulse rounded-xl bg-surface" />
            ))}
          </div>
        </div>
      }
    >
      <AdultSearchContent />
    </Suspense>
  );
}
