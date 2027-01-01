"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AdultVideoCard } from "@/components/adult/AdultVideoCard";
import {
  listAdultCatalog,
  loadAdultCategoriesWithFallback,
  prefetchAdultCatalog,
  type AdultCategoryDisplayItem,
} from "@/lib/adult-api";
import type { AdultVideoItem, AdultVideoType } from "@/lib/adult-types";

export interface AdultCatalogBrowserProps {
  title: string;
  subtitle: string;
  fixedType?: AdultVideoType | "ALL";
  fixedCategorySlug?: string;
  cardOrientation?: "landscape" | "portrait";
}

type SortOption =
  | "new"
  | "views_today"
  | "views_week"
  | "views_all"
  | "likes"
  | "duration";

const TYPE_OPTIONS: Array<{ value: AdultVideoType; label: string }> = [
  { value: "MOVIE_18", label: "Phim sex" },
  { value: "HENTAI", label: "Hentai" },
  { value: "REELS", label: "Reels" },
  { value: "SHORT_DRAMA", label: "Phim ngắn" },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: "new", label: "Mới nhất" },
  { value: "views_today", label: "Xem nhiều hôm nay" },
  { value: "views_week", label: "Xem nhiều tuần" },
  { value: "views_all", label: "Xem nhiều nhất" },
  { value: "likes", label: "Nhiều thích" },
  { value: "duration", label: "Thời lượng dài" },
];

const VALID_TYPES = new Set<AdultVideoType>(["MOVIE_18", "HENTAI", "REELS", "SHORT_DRAMA"]);
const VALID_SORTS = new Set<SortOption>([
  "new",
  "views_today",
  "views_week",
  "views_all",
  "likes",
  "duration",
]);

function parsePositivePage(raw: string | null): number {
  const n = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function parseTypesParam(raw: string | null): AdultVideoType[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((v) => v.trim().toUpperCase())
        .filter((v): v is AdultVideoType => VALID_TYPES.has(v as AdultVideoType)),
    ),
  );
}

function parseListParam(raw: string | null): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

function parseSortParam(raw: string | null): SortOption {
  if (raw && VALID_SORTS.has(raw as SortOption)) return raw as SortOption;
  return "new";
}

function toggleValue<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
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

export function AdultCatalogBrowser({
  title,
  subtitle,
  fixedType = "ALL",
  fixedCategorySlug,
  cardOrientation = "landscape",
}: AdultCatalogBrowserProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const routerQueryStr = searchParams.toString();
  const routerQueryRef = useRef(routerQueryStr);
  const [urlOverride, setUrlOverride] = useState<{ base: string; search: string } | null>(null);
  const activeSearch =
    urlOverride && urlOverride.base === routerQueryStr ? urlOverride.search : routerQueryStr;
  const activeParams = useMemo(() => new URLSearchParams(activeSearch), [activeSearch]);

  const urlQuery = (activeParams.get("q") ?? "").trim();
  const rawPage = activeParams.get("page");
  const rawType = activeParams.get("type");
  const rawCategory = activeParams.get("category");
  const rawSort = activeParams.get("sort");
  const isTypeLocked = fixedType !== "ALL";
  const normalizedFixedCategory = fixedCategorySlug?.trim().toLowerCase() || undefined;
  const isPortraitGrid = cardOrientation === "portrait";

  useEffect(() => {
    routerQueryRef.current = routerQueryStr;
  }, [routerQueryStr]);

  const [categories, setCategories] = useState<AdultCategoryDisplayItem[]>([]);
  const [categoryNotice, setCategoryNotice] = useState<string | null>(null);
  const [categoryLoadFailed, setCategoryLoadFailed] = useState(false);
  const [categoryRetryTick, setCategoryRetryTick] = useState(0);
  // Doc truc tiep filter va page tu URL de nut Back luon khoi phuc dung trang thai ke ca khi no-store.
  const page = useMemo(() => parsePositivePage(rawPage), [rawPage]);
  const selectedTypes = useMemo<AdultVideoType[]>(
    () => (isTypeLocked ? [fixedType] : parseTypesParam(rawType)),
    [fixedType, isTypeLocked, rawType],
  );
  const selectedCategories = useMemo<string[]>(
    () => (normalizedFixedCategory ? [normalizedFixedCategory] : parseListParam(rawCategory)),
    [normalizedFixedCategory, rawCategory],
  );
  const sort = useMemo<SortOption>(() => parseSortParam(rawSort), [rawSort]);

  const effectiveTypeParam = selectedTypes.length > 0 ? selectedTypes.join(",") : "ALL";
  const effectiveCategoryParam = selectedCategories.join(",");

  const [filterOpen, setFilterOpen] = useState(false);

  const [items, setItems] = useState<AdultVideoItem[]>([]);
  const [totalItems, setTotalItems] = useState<number | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onPopState = () => {
      const nextSearch = window.location.search.startsWith("?")
        ? window.location.search.slice(1)
        : window.location.search;
      setLoading(true);
      setUrlOverride({ base: routerQueryRef.current, search: nextSearch });
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (!isTypeLocked) count += selectedTypes.length;
    if (!normalizedFixedCategory) count += selectedCategories.length;
    if (sort !== "new") count += 1;
    return count;
  }, [isTypeLocked, normalizedFixedCategory, selectedCategories.length, selectedTypes.length, sort]);

  const hasAnyFilterOrSearch = activeFilterCount > 0 || urlQuery.length > 0;

  const pageNumbers = useMemo(() => buildPageNumbers(page, totalPages), [page, totalPages]);

  const gridClassName = isPortraitGrid
    ? "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
    : "grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:gap-4 lg:grid-cols-4";

  useEffect(() => {
    let cancelled = false;
    void loadAdultCategoriesWithFallback({ bypassCache: categoryRetryTick > 0 }).then((res) => {
      if (cancelled) return;
      setCategories(res.items);
      setCategoryNotice(res.notice);
      setCategoryLoadFailed(res.failed);
    });
    return () => {
      cancelled = true;
    };
  }, [categoryRetryTick]);

  const handleRetryCategories = useCallback(() => {
    setCategoryRetryTick((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function init() {
      try {
        const res = await listAdultCatalog(
          {
            type: effectiveTypeParam as AdultVideoType | "ALL",
            category: effectiveCategoryParam || undefined,
            q: urlQuery || undefined,
            sort,
            page,
            size: 24,
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        const nextTotalPages = Math.max(1, res.totalPages);
        setItems(res.items);
        setTotalItems(res.totalItems);
        setTotalPages(nextTotalPages);
        setError(null);

        // Tai truoc trang ke tiep va trang truoc de bam phan trang gan nhu tuc thi.
        if (page < nextTotalPages) {
          prefetchAdultCatalog({
            type: effectiveTypeParam as AdultVideoType | "ALL",
            category: effectiveCategoryParam || undefined,
            q: urlQuery || undefined,
            sort,
            page: page + 1,
            size: 24,
          });
        }
        if (page > 1) {
          prefetchAdultCatalog({
            type: effectiveTypeParam as AdultVideoType | "ALL",
            category: effectiveCategoryParam || undefined,
            q: urlQuery || undefined,
            sort,
            page: page - 1,
            size: 24,
          });
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        setItems([]);
        setTotalItems(null);
        setError(err instanceof Error ? err.message : "Không tải được danh sách video 18+.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void init();
    return () => {
      controller.abort();
    };
  }, [effectiveCategoryParam, effectiveTypeParam, page, sort, urlQuery]);

  const handleToggleFilter = useCallback(() => {
    setFilterOpen((prev) => !prev);
  }, []);

  const handleCloseFilter = useCallback(() => {
    setFilterOpen(false);
  }, []);

  const scrollToCatalogTop = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (el.getBoundingClientRect().top < 0) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const updateQuery = useCallback(
    (
      updates: {
        types?: AdultVideoType[];
        categories?: string[];
        sort?: SortOption;
        page?: number;
        q?: string | null;
      },
      mode: "push" | "replace" = "push",
    ) => {
      const next = new URLSearchParams(activeSearch);
      if (updates.q !== undefined) {
        if (updates.q) next.set("q", updates.q);
        else next.delete("q");
      }
      if (!isTypeLocked && updates.types !== undefined) {
        if (updates.types.length > 0) next.set("type", updates.types.join(","));
        else next.delete("type");
      }
      if (!normalizedFixedCategory && updates.categories !== undefined) {
        if (updates.categories.length > 0) next.set("category", updates.categories.join(","));
        else next.delete("category");
      }
      if (updates.sort !== undefined) {
        if (updates.sort !== "new") next.set("sort", updates.sort);
        else next.delete("sort");
      }
      if (updates.page !== undefined) {
        if (updates.page > 1) next.set("page", String(updates.page));
        else next.delete("page");
      }
      const qs = next.toString();
      if (qs === activeSearch) return;
      const target = qs ? `${pathname}?${qs}` : pathname;
      setLoading(true);
      // Giu history.state cua Next.js va cap nhat state cuc bo ngay lap tuc de khong cho RSC roundtrip.
      if (mode === "replace") window.history.replaceState(window.history.state, "", target);
      else window.history.pushState(window.history.state, "", target);
      setUrlOverride({ base: routerQueryRef.current, search: qs });
    },
    [activeSearch, isTypeLocked, normalizedFixedCategory, pathname],
  );

  const handleSelectTypes = useCallback(
    (nextTypes: AdultVideoType[]) => {
      if (isTypeLocked) return;
      updateQuery({ types: nextTypes, page: 1 }, "push");
    },
    [isTypeLocked, updateQuery],
  );

  const handleSelectCategories = useCallback(
    (nextCategories: string[]) => {
      if (normalizedFixedCategory) return;
      updateQuery({ categories: nextCategories, page: 1 }, "push");
    },
    [normalizedFixedCategory, updateQuery],
  );

  const handleClearQuery = useCallback(() => {
    updateQuery({ q: null, page: 1 }, "replace");
  }, [updateQuery]);

  const handleOpenSearchModal = useCallback(() => {
    window.dispatchEvent(new Event("rapphim:open-adult-search"));
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilterOpen(false);
    updateQuery({ types: [], categories: [], sort: "new", q: null, page: 1 }, "replace");
  }, [updateQuery]);

  const handleQuickSortChange = useCallback(
    (nextSort: SortOption) => {
      updateQuery({ sort: nextSort, page: 1 }, "push");
    },
    [updateQuery],
  );

  const handlePageChange = useCallback(
    (nextPage: number) => {
      if (nextPage === page) return;
      updateQuery({ page: nextPage }, "push");
      scrollToCatalogTop();
    },
    [page, scrollToCatalogTop, updateQuery],
  );

  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.slug.toLowerCase(), c.name])),
    [categories],
  );
  const typeLabelMap = useMemo(
    () => new Map(TYPE_OPTIONS.map((opt) => [opt.value, opt.label])),
    [],
  );
  const sortLabelMap = useMemo(
    () => new Map<SortOption, string>(SORT_OPTIONS.map((opt) => [opt.value, opt.label])),
    [],
  );

  const activeCategoryName = normalizedFixedCategory
    ? categoryNameMap.get(normalizedFixedCategory) || fixedCategorySlug
    : null;

  const lockedTypeLabel = useMemo(
    () => TYPE_OPTIONS.find((opt) => opt.value === fixedType)?.label ?? fixedType,
    [fixedType],
  );

  const buildCategoryLinkHref = useCallback(
    (targetSlug: string) => {
      const next = new URLSearchParams();
      if (!isTypeLocked && selectedTypes.length > 0) next.set("type", selectedTypes.join(","));
      if (sort !== "new") next.set("sort", sort);
      if (urlQuery) next.set("q", urlQuery);
      const qs = next.toString();
      const base = `/phim18/the-loai/${encodeURIComponent(targetSlug)}`;
      return qs ? `${base}?${qs}` : base;
    },
    [isTypeLocked, selectedTypes, sort, urlQuery],
  );

  const activePills = useMemo<
    Array<{ key: "type" | "category" | "sort" | "q"; label: string; value: string }>
  >(() => {
    const pills: Array<{ key: "type" | "category" | "sort" | "q"; label: string; value: string }> =
      [];
    if (!isTypeLocked && selectedTypes.length > 0) {
      pills.push({
        key: "type",
        label: "Loại",
        value: selectedTypes.map((t) => typeLabelMap.get(t) ?? t).join(", "),
      });
    }
    if (!normalizedFixedCategory && selectedCategories.length > 0) {
      pills.push({
        key: "category",
        label: "Thể loại",
        value: selectedCategories.map((slug) => categoryNameMap.get(slug) ?? slug).join(", "),
      });
    }
    if (sort !== "new") {
      pills.push({
        key: "sort",
        label: "Sắp xếp",
        value: sortLabelMap.get(sort) ?? sort,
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
  }, [
    categoryNameMap,
    isTypeLocked,
    normalizedFixedCategory,
    selectedCategories,
    selectedTypes,
    sort,
    sortLabelMap,
    typeLabelMap,
    urlQuery,
  ]);

  const handleRemovePill = useCallback(
    (key: "type" | "category" | "sort" | "q") => {
      if (key === "type") updateQuery({ types: [], page: 1 }, "push");
      else if (key === "category") updateQuery({ categories: [], page: 1 }, "push");
      else if (key === "sort") updateQuery({ sort: "new", page: 1 }, "push");
      else if (key === "q") updateQuery({ q: null, page: 1 }, "replace");
    },
    [updateQuery],
  );

  return (
    <div ref={containerRef} className="w-full scroll-mt-20 space-y-5">
      <div className="space-y-3.5">
        <div>
          <h1 className="text-xl font-extrabold text-fg sm:text-2xl">
            {activeCategoryName ? `${title}: ${activeCategoryName}` : title}
          </h1>
          <p className="mt-1 text-xs text-muted">{subtitle}</p>
        </div>

        {/* Thanh cong cu gon: Nut Bo loc + Chip tu khoa (neu co) + Sap xep */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={filterOpen}
              aria-controls="adult-catalog-filter-panel"
              onClick={handleToggleFilter}
              data-tv-focus="true"
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-[transform,border-color,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                filterOpen || activeFilterCount > 0
                  ? "border-brand/60 bg-brand/15 text-brand"
                  : "border-border bg-surface text-fg hover:border-brand/40 hover:bg-surface-hover"
              }`}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>Bộ lọc</span>
              {activeFilterCount > 0 && (
                <span className="grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold tabular-nums text-brand-fg">
                  {activeFilterCount}
                </span>
              )}
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 transition-transform duration-200 ease-[var(--ease-out)] ${
                  filterOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {totalItems !== null && (
              <span className="hidden text-xs font-medium tabular-nums text-muted sm:inline-block sm:pl-1">
                {totalItems.toLocaleString("vi-VN")} video
              </span>
            )}

            {urlQuery && (
              <div className="inline-flex h-9 max-w-full items-center gap-1 rounded-xl border border-brand/45 bg-brand/12 pl-2.5 pr-1.5 text-xs">
                <button
                  type="button"
                  onClick={handleOpenSearchModal}
                  data-tv-focus="true"
                  className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-fg transition-colors duration-150 hover:text-brand"
                  title="Bấm để đổi từ khoá tìm kiếm"
                >
                  <Search className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
                  <span className="max-w-[140px] truncate sm:max-w-[220px]">{urlQuery}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearQuery}
                  aria-label="Xoá từ khoá tìm kiếm"
                  data-tv-focus="true"
                  className="grid size-6 shrink-0 place-items-center rounded-lg text-muted transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-surface hover:text-fg active:scale-[0.92]"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {loading && items.length > 0 && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand/35 bg-brand/10 px-2.5 text-[11px] font-semibold text-brand"
              >
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                <span>Đang tải...</span>
              </span>
            )}
            <div className="relative shrink-0">
              <select
                aria-label="Sắp xếp video"
                value={sort}
                onChange={(e) => handleQuickSortChange(e.target.value as SortOption)}
                className="h-9 cursor-pointer appearance-none rounded-xl border border-border bg-surface pl-3 pr-8 text-xs! font-semibold text-fg outline-none transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/45 focus:border-brand"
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
          </div>
        </div>

        {totalItems !== null && (
          <p className="text-xs font-medium tabular-nums text-muted sm:hidden">
            {totalItems.toLocaleString("vi-VN")} video
          </p>
        )}

        {/* Bang loc thu gon theo nhom: Loai, The loai (ho tro chon nhieu) */}
        {filterOpen && (
          <section
            id="adult-catalog-filter-panel"
            aria-label="Bảng bộ lọc video"
            className="motion-fade-up max-h-[70dvh] overflow-y-auto rounded-2xl border border-border bg-surface/95 p-4 shadow-xl"
          >
            <div className="space-y-4">
              {/* Nhom Loai */}
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Loại</p>
                <div className="flex flex-wrap gap-1.5">
                  {isTypeLocked ? (
                    <span className="rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-brand-fg">
                      {lockedTypeLabel}
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        data-tv-focus="true"
                        onClick={() => handleSelectTypes([])}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                          selectedTypes.length === 0
                            ? "bg-brand text-brand-fg"
                            : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                        }`}
                      >
                        Tất cả
                      </button>
                      {TYPE_OPTIONS.map((opt) => {
                        const active = selectedTypes.includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            data-tv-focus="true"
                            onClick={() => handleSelectTypes(toggleValue(selectedTypes, opt.value))}
                            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                              active
                                ? "bg-brand text-brand-fg"
                                : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>
              </div>

              {/* Nhom The loai */}
              {(categories.length > 0 || categoryNotice) && (
                <div className="space-y-2 border-t border-border pt-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Thể loại
                    </p>
                    {categoryLoadFailed && (
                      <button
                        type="button"
                        onClick={handleRetryCategories}
                        className="text-[11px] font-semibold text-brand hover:underline"
                      >
                        Thử lại
                      </button>
                    )}
                  </div>
                  {categoryNotice && (
                    <p className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-fg/90">
                      {categoryNotice}
                      {!categoryLoadFailed && (
                        <>
                          {" "}
                          <button
                            type="button"
                            onClick={handleRetryCategories}
                            className="font-semibold text-brand hover:underline"
                          >
                            Thử lại
                          </button>
                        </>
                      )}
                    </p>
                  )}
                  {categories.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {!normalizedFixedCategory ? (
                        <>
                          <button
                            type="button"
                            data-tv-focus="true"
                            onClick={() => handleSelectCategories([])}
                            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                              selectedCategories.length === 0
                                ? "bg-brand text-brand-fg"
                                : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                            }`}
                          >
                            Tất cả
                          </button>
                          {categories.map((cat) => {
                            const catSlug = cat.slug.toLowerCase();
                            const active = selectedCategories.includes(catSlug);
                            return (
                              <button
                                key={cat.slug}
                                type="button"
                                aria-pressed={active}
                                data-tv-focus="true"
                                onClick={() =>
                                  handleSelectCategories(toggleValue(selectedCategories, catSlug))
                                }
                                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                                  active
                                    ? "bg-brand text-brand-fg"
                                    : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                                }`}
                              >
                                <span>{cat.name}</span>
                                {cat.count !== undefined && (
                                  <span
                                    className={`text-[11px] tabular-nums ${
                                      active ? "text-brand-fg/85" : "text-muted/80"
                                    }`}
                                  >
                                    {cat.count.toLocaleString("vi-VN")}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </>
                      ) : (
                        categories.map((cat) => {
                          const active = cat.slug.toLowerCase() === normalizedFixedCategory;
                          return (
                            <Link
                              key={cat.slug}
                              href={buildCategoryLinkHref(cat.slug)}
                              onClick={handleCloseFilter}
                              data-tv-focus="true"
                              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                                active
                                  ? "bg-brand text-brand-fg"
                                  : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                              }`}
                            >
                              <span>{cat.name}</span>
                              {cat.count !== undefined && (
                                <span
                                  className={`text-[11px] tabular-nums ${
                                    active ? "text-brand-fg/85" : "text-muted/80"
                                  }`}
                                >
                                  {cat.count.toLocaleString("vi-VN")}
                                </span>
                              )}
                            </Link>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Thanh nut hanh dong duoi cung */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5">
                <button
                  type="button"
                  data-tv-focus="true"
                  onClick={handleResetFilters}
                  disabled={!hasAnyFilterOrSearch}
                  className="text-xs font-semibold text-muted transition-colors duration-150 hover:text-fg disabled:opacity-40"
                >
                  Đặt lại
                </button>

                <button
                  type="button"
                  data-tv-focus="true"
                  onClick={handleCloseFilter}
                  className="inline-flex h-9 items-center rounded-xl border border-border bg-canvas px-4 text-xs font-semibold text-fg transition-colors duration-150 hover:bg-surface-hover"
                >
                  Đóng
                </button>
              </div>
            </div>
          </section>
        )}

        {activePills.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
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
                className="inline-flex items-center gap-1.5 rounded-full border border-brand/45 bg-brand/12 px-3 py-1 text-xs font-medium text-fg transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand hover:bg-brand/20 active:scale-[0.96]"
              >
                <span className="text-muted">{pill.label}:</span>
                <span className="font-semibold text-brand">{pill.value}</span>
                <X className="size-3 text-brand" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-fg">
          {error}
        </div>
      )}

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
        <div className="rounded-2xl border border-dashed border-border bg-surface/60 p-10 text-center text-xs text-muted">
          <p>Chưa có video nào phù hợp với bộ lọc hiện tại.</p>
          {hasAnyFilterOrSearch && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-3 inline-flex h-8 items-center rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition-colors duration-150 hover:border-brand/50 hover:text-brand"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      ) : (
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
              orientation={cardOrientation}
              aspect={
                isPortraitGrid
                  ? "portrait"
                  : video.type === "REELS"
                    ? "portrait"
                    : "landscape"
              }
            />
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <nav
          aria-label="Phân trang danh sách video"
          className="flex flex-wrap items-center justify-center gap-1.5 pt-2"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => handlePageChange(Math.max(1, page - 1))}
            aria-label="Trang trước"
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition-colors duration-150 hover:border-brand/50 hover:bg-surface-hover disabled:opacity-40"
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
                aria-current={entry === page ? "page" : undefined}
                onClick={() => handlePageChange(entry)}
                className={`grid h-9 min-w-9 place-items-center rounded-xl px-2.5 text-xs font-bold tabular-nums transition-colors duration-150 ${
                  entry === page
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
            disabled={page >= totalPages}
            onClick={() => handlePageChange(Math.min(totalPages, page + 1))}
            aria-label="Trang sau"
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-fg transition-colors duration-150 hover:border-brand/50 hover:bg-surface-hover disabled:opacity-40"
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
  );
}
