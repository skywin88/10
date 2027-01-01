"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, useTransition } from "react";

import { ChevronDownIcon, CloseIcon, SlidersIcon } from "@/components/ui/icons";
import { formatCount } from "@/lib/format";
import { PROVIDER_PARAM } from "@/lib/provider-alias";
import type { ListTypeOption, Taxonomy } from "@/lib/types";

export type BrowseSortField = "modified.time" | "most_viewed" | "year" | "tmdb";

interface BrowseFilterBarProps {
  type: string;
  category: string;
  country: string;
  year?: number | string;
  sortField: BrowseSortField;
  sortType?: "asc" | "desc";
  provider?: string;
  hasExplicitProvider?: boolean;
  categories: Taxonomy[];
  countries: Taxonomy[];
  years: number[];
  listTypes: ListTypeOption[];
  totalItems?: number;
  page?: number;
  totalPages?: number;
}

const MAX_MULTI_SELECT = 3;

function splitCsv(raw: string | number | undefined): string[] {
  if (raw === undefined || raw === null) return [];
  const out: string[] = [];
  for (const part of String(raw).split(",")) {
    const clean = part.trim();
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}

type CapGroup = "categories" | "countries" | "years";

function toggleCapped(list: string[], value: string): { next: string[]; hitCap: boolean } {
  if (list.includes(value)) return { next: list.filter((item) => item !== value), hitCap: false };
  if (list.length >= MAX_MULTI_SELECT) return { next: list, hitCap: true };
  return { next: [...list, value], hitCap: false };
}

const SORT_OPTIONS: ReadonlyArray<{ value: BrowseSortField; label: string }> = [
  { value: "modified.time", label: "Mới nhất" },
  { value: "most_viewed", label: "Nhiều lượt xem" },
  { value: "year", label: "Năm phát hành" },
  { value: "tmdb", label: "Đánh giá TMDB" },
];

interface ActiveFilterPill {
  key: "type" | "category" | "country" | "year" | "sortField";
  label: string;
  value: string;
}

function buildBrowseUrl(params: {
  type?: string;
  category?: string;
  country?: string;
  year?: string;
  sortField?: string;
  sortType?: string;
  provider?: string;
}): string {
  const search = new URLSearchParams();
  if (params.provider) search.set(PROVIDER_PARAM, params.provider);
  if (params.type && params.type !== "all" && params.type !== "latest") {
    search.set("type", params.type);
  }
  if (params.category) search.set("category", params.category);
  if (params.country) search.set("country", params.country);
  if (params.year) search.set("year", params.year);
  if (params.sortField && params.sortField !== "modified.time") {
    search.set("sortField", params.sortField);
  }
  if (params.sortType && params.sortType !== "desc") {
    search.set("sortType", params.sortType);
  }
  const qs = search.toString();
  return qs ? `/duyet?${qs}` : "/duyet";
}

/**
 * Thanh loc gon dang nut Bo loc thu gon mo muot bang CSS grid-row transition:
 * loai phim, the loai, quoc gia, nam, sap xep + nut chon nhanh sap xep.
 */
export function BrowseFilterBar({
  type,
  category,
  country,
  year,
  sortField,
  sortType = "desc",
  provider,
  hasExplicitProvider = false,
  categories,
  countries,
  years,
  listTypes,
  totalItems,
  page = 1,
  totalPages = 1,
}: BrowseFilterBarProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [filterOpen, setFilterOpen] = useState(false);
  const [capNoticeGroup, setCapNoticeGroup] = useState<CapGroup | null>(null);

  const preservedProvider = hasExplicitProvider ? provider : undefined;
  const normalizedType = type === "latest" ? "all" : type;
  const committedYear = year !== undefined && year !== "" ? String(year) : "";
  const committedCategories = useMemo(() => splitCsv(category), [category]);
  const committedCountries = useMemo(() => splitCsv(country), [country]);
  const committedYears = useMemo(() => splitCsv(committedYear), [committedYear]);

  // Dong bo trang thai draft tu props ma khong remount component, giup panel mobile khong tu dong dong khi chon nhieu chip.
  const propsKey = `${preservedProvider ?? ""}|${normalizedType}|${category}|${country}|${committedYear}|${sortField}|${sortType}`;
  const [draftState, setDraftState] = useState<{
    key: string;
    type: string;
    categories: string[];
    countries: string[];
    years: string[];
  }>({
    key: propsKey,
    type: normalizedType,
    categories: committedCategories,
    countries: committedCountries,
    years: committedYears,
  });

  const activeDraft = useMemo(
    () =>
      draftState.key === propsKey
        ? draftState
        : {
            key: propsKey,
            type: normalizedType,
            categories: committedCategories,
            countries: committedCountries,
            years: committedYears,
          },
    [draftState, propsKey, normalizedType, committedCategories, committedCountries, committedYears],
  );

  const navigateWith = useCallback(
    (patch: {
      type?: string;
      category?: string;
      country?: string;
      year?: string;
      sortField?: string;
      sortType?: string;
    }) => {
      const target = buildBrowseUrl({
        provider: preservedProvider,
        type: patch.type !== undefined ? patch.type : normalizedType,
        category: patch.category !== undefined ? patch.category : category,
        country: patch.country !== undefined ? patch.country : country,
        year: patch.year !== undefined ? patch.year : committedYear,
        sortField: patch.sortField !== undefined ? patch.sortField : sortField,
        sortType: patch.sortType !== undefined ? patch.sortType : sortType,
      });
      startTransition(() => {
        router.push(target);
      });
    },
    [router, preservedProvider, normalizedType, category, country, committedYear, sortField, sortType],
  );

  const handleTogglePanel = useCallback(() => {
    setCapNoticeGroup(null);
    setFilterOpen((prev) => {
      const next = !prev;
      if (next) {
        setDraftState({
          key: propsKey,
          type: normalizedType,
          categories: committedCategories,
          countries: committedCountries,
          years: committedYears,
        });
      }
      return next;
    });
  }, [propsKey, normalizedType, committedCategories, committedCountries, committedYears]);

  const handleApplyDraft = useCallback(() => {
    setCapNoticeGroup(null);
    navigateWith({
      type: activeDraft.type,
      category: activeDraft.categories.join(","),
      country: activeDraft.countries.join(","),
      year: activeDraft.years.join(","),
    });
    setFilterOpen(false);
  }, [activeDraft, navigateWith]);

  const handleReset = useCallback(() => {
    setCapNoticeGroup(null);
    setDraftState({
      key: propsKey,
      type: "all",
      categories: [],
      countries: [],
      years: [],
    });
    setFilterOpen(false);
    startTransition(() => {
      router.push(buildBrowseUrl({ provider: preservedProvider }));
    });
  }, [router, preservedProvider, propsKey]);

  const handleToggleCappedGroup = useCallback(
    (group: CapGroup, value: string) => {
      const { next, hitCap } = toggleCapped(activeDraft[group], value);
      if (hitCap) {
        setCapNoticeGroup(group);
        return;
      }
      setCapNoticeGroup((prev) => (prev === group ? null : prev));
      setDraftState({ ...activeDraft, [group]: next });
    },
    [activeDraft],
  );

  const activeCount = useMemo(
    () =>
      (normalizedType !== "all" ? 1 : 0) +
      committedCategories.length +
      committedCountries.length +
      committedYears.length +
      (sortField !== "modified.time" ? 1 : 0) +
      (sortType !== "desc" ? 1 : 0),
    [
      normalizedType,
      committedCategories.length,
      committedCountries.length,
      committedYears.length,
      sortField,
      sortType,
    ],
  );

  const hasAnyFilter = activeCount > 0;

  const categoryNameMap = useMemo(
    () => new Map(categories.map((item) => [item.slug, item.name])),
    [categories],
  );
  const countryNameMap = useMemo(
    () => new Map(countries.map((item) => [item.slug, item.name])),
    [countries],
  );
  const typeLabelMap = useMemo(
    () => new Map(listTypes.map((item) => [item.slug, item.label])),
    [listTypes],
  );
  const sortLabelMap = useMemo(
    () => new Map<string, string>(SORT_OPTIONS.map((item) => [item.value, item.label])),
    [],
  );

  // Thu tu active pill khop thu tu nhom trong panel: type -> category -> country -> year -> sortField.
  const activePills = useMemo<ActiveFilterPill[]>(() => {
    const pills: ActiveFilterPill[] = [];
    if (normalizedType !== "all") {
      pills.push({
        key: "type",
        label: "Loại phim",
        value: typeLabelMap.get(normalizedType) ?? normalizedType,
      });
    }
    if (committedCategories.length > 0) {
      pills.push({
        key: "category",
        label: "Thể loại",
        value: committedCategories.map((slug) => categoryNameMap.get(slug) ?? slug).join(", "),
      });
    }
    if (committedCountries.length > 0) {
      pills.push({
        key: "country",
        label: "Quốc gia",
        value: committedCountries.map((slug) => countryNameMap.get(slug) ?? slug).join(", "),
      });
    }
    if (committedYears.length > 0) {
      pills.push({
        key: "year",
        label: "Năm",
        value: committedYears.join(", "),
      });
    }
    if (sortField !== "modified.time" || sortType !== "desc") {
      const fieldLabel = sortLabelMap.get(sortField) ?? sortField;
      pills.push({
        key: "sortField",
        label: "Sắp xếp",
        value: sortType === "asc" ? `${fieldLabel} (Cũ/Thấp nhất)` : fieldLabel,
      });
    }
    return pills;
  }, [
    normalizedType,
    committedCategories,
    committedCountries,
    committedYears,
    sortField,
    sortType,
    categoryNameMap,
    countryNameMap,
    typeLabelMap,
    sortLabelMap,
  ]);

  const handleRemovePill = useCallback(
    (key: ActiveFilterPill["key"]) => {
      if (key === "type") navigateWith({ type: "all" });
      else if (key === "category") navigateWith({ category: "" });
      else if (key === "country") navigateWith({ country: "" });
      else if (key === "year") navigateWith({ year: "" });
      else if (key === "sortField") navigateWith({ sortField: "modified.time", sortType: "desc" });
    },
    [navigateWith],
  );

  const countText =
    totalItems !== undefined
      ? `Tìm thấy ${formatCount(totalItems)} phim · Trang ${page}/${formatCount(Math.max(1, totalPages))}`
      : null;

  const pillTabIndex = filterOpen ? undefined : -1;

  return (
    <section
      className="mb-8 space-y-3"
      aria-label="Bộ lọc kho phim"
      aria-busy={isPending}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2.5 transition-opacity duration-150 ${
          isPending ? "opacity-70" : "opacity-100"
        }`}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePanel}
            aria-expanded={filterOpen}
            aria-controls="browse-filter-panel"
            data-tv-focus="true"
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-[transform,border-color,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
              filterOpen || activeCount > 0
                ? "border-brand/60 bg-brand/15 text-brand"
                : "border-border bg-surface text-fg hover:border-brand/45 hover:bg-surface-hover"
            }`}
          >
            <SlidersIcon width={14} height={14} className="shrink-0" />
            <span>Bộ lọc</span>
            {activeCount > 0 && (
              <span className="inline-grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold tabular-nums text-brand-fg">
                {activeCount}
              </span>
            )}
            <ChevronDownIcon
              width={14}
              height={14}
              className={`shrink-0 transition-transform duration-200 ease-[var(--ease-out)] ${
                filterOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {hasAnyFilter && (
            <button
              type="button"
              onClick={handleReset}
              data-tv-focus="true"
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-canvas/80 px-3 text-xs font-semibold text-muted transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-brand/50 hover:text-fg active:scale-[0.96]"
            >
              <CloseIcon width={13} height={13} className="text-brand" />
              <span>Xoá lọc</span>
            </button>
          )}

          {countText && (
            <p className="hidden text-xs font-medium text-muted sm:inline-block sm:pl-1">
              {countText}
            </p>
          )}
          {isPending && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand"
            >
              <span
                className="size-3 animate-spin rounded-full border-2 border-brand/30 border-t-brand"
                aria-hidden="true"
              />
              <span>Đang tải...</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="relative shrink-0">
            <select
              aria-label="Sắp xếp kết quả"
              value={sortField}
              onChange={(e) => navigateWith({ sortField: e.target.value as BrowseSortField })}
              className="h-9 cursor-pointer appearance-none rounded-full border border-border bg-surface pl-3.5 pr-8 text-xs! font-semibold text-fg outline-none transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/45 focus:border-brand"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDownIcon
              width={14}
              height={14}
              aria-hidden="true"
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted"
            />
          </div>
          <button
            type="button"
            data-tv-focus="true"
            aria-pressed={sortType === "asc"}
            aria-label={
              sortType === "asc"
                ? "Đang sắp xếp cũ/thấp nhất — bấm để đổi sang mới/cao nhất"
                : "Đang sắp xếp mới/cao nhất — bấm để đổi sang cũ/thấp nhất"
            }
            onClick={() => navigateWith({ sortType: sortType === "asc" ? "desc" : "asc" })}
            className={`inline-flex h-9 shrink-0 items-center rounded-full border px-3 text-xs font-semibold transition-[transform,border-color,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
              sortType === "asc"
                ? "border-brand/60 bg-brand/15 text-brand"
                : "border-border bg-surface text-fg hover:border-brand/45 hover:bg-surface-hover"
            }`}
          >
            {sortType === "asc" ? "Cũ/Thấp nhất" : "Mới/Cao nhất"}
          </button>
        </div>
      </div>

      {countText && (
        <p className="text-xs font-medium text-muted sm:hidden">{countText}</p>
      )}

      {/* Bang loc pill mo rong muot bang CSS grid-row transition */}
      <div
        id="browse-filter-panel"
        aria-hidden={!filterOpen}
        className={`grid transition-[grid-template-rows,opacity] duration-250 ease-[var(--ease-out)] ${
          filterOpen ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          <div className="max-h-[70dvh] space-y-4 overflow-y-auto rounded-2xl border border-border bg-surface/95 p-4 shadow-xl backdrop-blur-xl">
            {/* Loai phim */}
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                Loại phim
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  tabIndex={pillTabIndex}
                  data-tv-focus="true"
                  onClick={() => setDraftState({ ...activeDraft, type: "all" })}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                    activeDraft.type === "all"
                      ? "bg-brand text-brand-fg"
                      : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  Tất cả
                </button>
                {listTypes.map((item) => {
                  const active = activeDraft.type === item.slug;
                  return (
                    <button
                      key={item.slug}
                      type="button"
                      tabIndex={pillTabIndex}
                      data-tv-focus="true"
                      onClick={() => setDraftState({ ...activeDraft, type: item.slug })}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                        active
                          ? "bg-brand text-brand-fg"
                          : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* The loai (chon nhieu, toi da 3) */}
            {categories.length > 0 && (
              <div className="space-y-2 border-t border-border/70 pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Thể loại
                  </p>
                  <span
                    role={capNoticeGroup === "categories" ? "status" : undefined}
                    aria-live={capNoticeGroup === "categories" ? "polite" : undefined}
                    className={`text-[10px] ${
                      capNoticeGroup === "categories" ? "font-semibold text-brand" : "text-muted"
                    }`}
                  >
                    {capNoticeGroup === "categories"
                      ? `Tối đa ${MAX_MULTI_SELECT} lựa chọn mỗi nhóm — hãy bỏ bớt 1 mục`
                      : `Chọn tối đa ${MAX_MULTI_SELECT}`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    tabIndex={pillTabIndex}
                    data-tv-focus="true"
                    onClick={() => {
                      setCapNoticeGroup((prev) => (prev === "categories" ? null : prev));
                      setDraftState({ ...activeDraft, categories: [] });
                    }}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                      activeDraft.categories.length === 0
                        ? "bg-brand text-brand-fg"
                        : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                    }`}
                  >
                    Tất cả
                  </button>
                  {categories.map((item) => {
                    const active = activeDraft.categories.includes(item.slug);
                    return (
                      <button
                        key={item.slug}
                        type="button"
                        tabIndex={pillTabIndex}
                        aria-pressed={active}
                        data-tv-focus="true"
                        onClick={() => handleToggleCappedGroup("categories", item.slug)}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                          active
                            ? "bg-brand text-brand-fg"
                            : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                        }`}
                      >
                        {item.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quoc gia (chon nhieu, toi da 3) */}
            {countries.length > 0 && (
              <div className="space-y-2 border-t border-border/70 pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Quốc gia
                  </p>
                  <span
                    role={capNoticeGroup === "countries" ? "status" : undefined}
                    aria-live={capNoticeGroup === "countries" ? "polite" : undefined}
                    className={`text-[10px] ${
                      capNoticeGroup === "countries" ? "font-semibold text-brand" : "text-muted"
                    }`}
                  >
                    {capNoticeGroup === "countries"
                      ? `Tối đa ${MAX_MULTI_SELECT} lựa chọn mỗi nhóm — hãy bỏ bớt 1 mục`
                      : `Chọn tối đa ${MAX_MULTI_SELECT}`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    tabIndex={pillTabIndex}
                    data-tv-focus="true"
                    onClick={() => {
                      setCapNoticeGroup((prev) => (prev === "countries" ? null : prev));
                      setDraftState({ ...activeDraft, countries: [] });
                    }}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                      activeDraft.countries.length === 0
                        ? "bg-brand text-brand-fg"
                        : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                    }`}
                  >
                    Tất cả
                  </button>
                  {countries.map((item) => {
                    const active = activeDraft.countries.includes(item.slug);
                    return (
                      <button
                        key={item.slug}
                        type="button"
                        tabIndex={pillTabIndex}
                        aria-pressed={active}
                        data-tv-focus="true"
                        onClick={() => handleToggleCappedGroup("countries", item.slug)}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                          active
                            ? "bg-brand text-brand-fg"
                            : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                        }`}
                      >
                        {item.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Nam (chon nhieu, toi da 3) */}
            <div className="space-y-2 border-t border-border/70 pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Năm</p>
                <span
                  role={capNoticeGroup === "years" ? "status" : undefined}
                  aria-live={capNoticeGroup === "years" ? "polite" : undefined}
                  className={`text-[10px] ${
                    capNoticeGroup === "years" ? "font-semibold text-brand" : "text-muted"
                  }`}
                >
                  {capNoticeGroup === "years"
                    ? `Tối đa ${MAX_MULTI_SELECT} lựa chọn mỗi nhóm — hãy bỏ bớt 1 mục`
                    : `Chọn tối đa ${MAX_MULTI_SELECT}`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  tabIndex={pillTabIndex}
                  data-tv-focus="true"
                  onClick={() => {
                    setCapNoticeGroup((prev) => (prev === "years" ? null : prev));
                    setDraftState({ ...activeDraft, years: [] });
                  }}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                    activeDraft.years.length === 0
                      ? "bg-brand text-brand-fg"
                      : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  Tất cả
                </button>
                {years.map((item) => {
                  const yearStr = String(item);
                  const active = activeDraft.years.includes(yearStr);
                  return (
                    <button
                      key={item}
                      type="button"
                      tabIndex={pillTabIndex}
                      aria-pressed={active}
                      data-tv-focus="true"
                      onClick={() => handleToggleCappedGroup("years", yearStr)}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                        active
                          ? "bg-brand text-brand-fg"
                          : "border border-border bg-canvas/70 text-muted hover:border-brand/40 hover:bg-surface-hover hover:text-fg"
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
              <button
                type="button"
                tabIndex={pillTabIndex}
                onClick={handleReset}
                disabled={
                  !hasAnyFilter &&
                  activeDraft.type === "all" &&
                  activeDraft.categories.length === 0 &&
                  activeDraft.countries.length === 0 &&
                  activeDraft.years.length === 0
                }
                className="text-xs font-semibold text-muted transition-colors duration-150 hover:text-fg disabled:opacity-40"
              >
                Đặt lại
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  tabIndex={pillTabIndex}
                  onClick={() => setFilterOpen(false)}
                  className="inline-flex h-8 items-center rounded-full border border-border bg-canvas px-3.5 text-xs font-semibold text-fg transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-surface-hover active:scale-[0.96]"
                >
                  Thu gọn
                </button>
                <button
                  type="button"
                  tabIndex={pillTabIndex}
                  onClick={handleApplyDraft}
                  className="inline-flex h-8 items-center rounded-full bg-brand px-4 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-105 active:scale-[0.96]"
                >
                  Áp dụng
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {activePills.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Đang áp dụng:
          </span>
          {activePills.map((pill) => (
            <button
              key={pill.key}
              type="button"
              onClick={() => handleRemovePill(pill.key)}
              aria-label={`Bỏ lọc ${pill.label}: ${pill.value}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-brand/45 bg-brand/12 px-3 py-1 text-xs font-medium text-fg transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand hover:bg-brand/20 active:scale-[0.96]"
            >
              <span className="text-muted">{pill.label}:</span>
              <span className="font-semibold text-brand">{pill.value}</span>
              <CloseIcon width={13} height={13} className="text-brand" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
