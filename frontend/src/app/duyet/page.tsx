import { InFlowAnchoredAds, PlacementSlot } from "@/components/ads/PlacementSlot";
import { BrowseFilterBar, type BrowseSortField } from "@/components/movie/BrowseFilterBar";
import { MovieGrid } from "@/components/movie/MovieGrid";
import { Pagination } from "@/components/movie/Pagination";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { api, errorMessage, isUnreachable, safe } from "@/lib/api";
import { serverCategories, serverCountries } from "@/lib/api-server";
import { formatCount } from "@/lib/format";
import { LIST_TYPES, readPage, readProvider } from "@/lib/nav";
import { PROVIDER_PARAM } from "@/lib/provider-alias";
import { fetchServerSiteRuntime } from "@/lib/site-config-server";
import type { MovieSummary, PageResponse, Taxonomy } from "@/lib/types";

export const metadata = {
  title: "Kho phim - Lọc & khám phá phim",
  description:
    "Lọc phim theo thể loại, quốc gia, năm và bản phát Vietsub, Thuyết minh, Lồng tiếng.",
};

const SLUG_RE = /^[a-z0-9-]+$/i;
const MAX_MULTI_PER_DIM = 3;
const MAX_MULTI_COMBOS = 9;
const VALID_SORT_FIELDS = new Set<BrowseSortField>([
  "modified.time",
  "most_viewed",
  "year",
  "tmdb",
]);

function readParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

function readMultiTokens(value: string | string[] | undefined): string[] {
  if (!value) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const entry of rawList) {
    for (const part of entry.split(",")) {
      const clean = part.trim();
      if (clean && !out.includes(clean)) {
        out.push(clean);
      }
    }
  }
  return out;
}

function readSlugList(value: string | string[] | undefined): string[] {
  return readMultiTokens(value)
    .filter((token) => SLUG_RE.test(token))
    .slice(0, MAX_MULTI_PER_DIM);
}

function readYearList(value: string | string[] | undefined): number[] {
  const out: number[] = [];
  for (const token of readMultiTokens(value)) {
    const num = Number.parseInt(token, 10);
    if (Number.isFinite(num) && num >= 1900 && num <= 2100 && !out.includes(num)) {
      out.push(num);
      if (out.length >= MAX_MULTI_PER_DIM) break;
    }
  }
  return out;
}

function readSortField(value: string | string[] | undefined): BrowseSortField {
  const raw = readParam(value) as BrowseSortField;
  return VALID_SORT_FIELDS.has(raw) ? raw : "modified.time";
}

function readSortType(value: string | string[] | undefined): "asc" | "desc" {
  return readParam(value) === "asc" ? "asc" : "desc";
}

const PAGE_LIMIT = 24;

function compareMergedMovies(
  a: { movie: MovieSummary; bestRank: number },
  b: { movie: MovieSummary; bestRank: number },
  sortField: BrowseSortField,
  sortType: "asc" | "desc",
): number {
  const dir = sortType === "asc" ? 1 : -1;
  let diff = 0;
  if (sortField === "year") {
    diff = ((a.movie.year ?? 0) - (b.movie.year ?? 0)) * dir;
  } else if (sortField === "tmdb") {
    diff = ((a.movie.tmdb?.voteAverage ?? 0) - (b.movie.tmdb?.voteAverage ?? 0)) * dir;
  } else if (sortField === "modified.time") {
    const aMs = a.movie.modifiedAt ? Date.parse(a.movie.modifiedAt) : 0;
    const bMs = b.movie.modifiedAt ? Date.parse(b.movie.modifiedAt) : 0;
    diff = ((Number.isFinite(aMs) ? aMs : 0) - (Number.isFinite(bMs) ? bMs : 0)) * dir;
  }
  // MovieSummary khong co truong viewCount nen most_viewed giu thu tu hang tot nhat tu upstream
  if (diff !== 0) return diff;
  return a.bestRank - b.bestRank;
}

async function fetchBrowseResults(params: {
  type: string;
  categoriesList: string[];
  countriesList: string[];
  yearsList: number[];
  sortField: BrowseSortField;
  sortType: "asc" | "desc";
  page: number;
  provider: string;
}): Promise<{ data: PageResponse<MovieSummary> | null; error: unknown }> {
  const targetType = params.type === "latest" ? "all" : params.type;
  const catChoices: Array<string | undefined> =
    params.categoriesList.length > 0 ? params.categoriesList : [undefined];
  const countryChoices: Array<string | undefined> =
    params.countriesList.length > 0 ? params.countriesList : [undefined];
  const yearChoices: Array<number | undefined> =
    params.yearsList.length > 0 ? params.yearsList : [undefined];

  const isSingle = catChoices.length === 1 && countryChoices.length === 1 && yearChoices.length === 1;
  if (isSingle) {
    return api
      .listByType(targetType, {
        page: params.page,
        limit: PAGE_LIMIT,
        category: catChoices[0],
        country: countryChoices[0],
        year: yearChoices[0],
        sortField: params.sortField,
        sortType: params.sortType,
        provider: params.provider,
      })
      .then((data) => ({ data, error: null as unknown }))
      .catch((error: unknown) => ({ data: null, error }));
  }

  const combos: Array<{ category?: string; country?: string; year?: number }> = [];
  for (const cat of catChoices) {
    for (const ctry of countryChoices) {
      for (const yr of yearChoices) {
        combos.push({ category: cat, country: ctry, year: yr });
        if (combos.length >= MAX_MULTI_COMBOS) break;
      }
      if (combos.length >= MAX_MULTI_COMBOS) break;
    }
    if (combos.length >= MAX_MULTI_COMBOS) break;
  }

  const settled = await Promise.allSettled(
    combos.map((combo) =>
      api.listByType(targetType, {
        page: params.page,
        limit: PAGE_LIMIT,
        category: combo.category,
        country: combo.country,
        year: combo.year,
        sortField: params.sortField,
        sortType: params.sortType,
        provider: params.provider,
      }),
    ),
  );

  const bySlug = new Map<string, { movie: MovieSummary; bestRank: number }>();
  let maxTotalPages = 1;
  let maxSingleComboTotal = 0;
  let firstSuccess: PageResponse<MovieSummary> | null = null;
  let firstError: unknown = null;

  for (const entry of settled) {
    if (entry.status === "fulfilled") {
      const res = entry.value;
      if (!firstSuccess) firstSuccess = res;
      maxTotalPages = Math.max(maxTotalPages, res.meta.totalPages);
      maxSingleComboTotal = Math.max(maxSingleComboTotal, res.meta.totalItems);
      res.items.forEach((movie, rank) => {
        const existing = bySlug.get(movie.slug);
        if (!existing) {
          bySlug.set(movie.slug, { movie, bestRank: rank });
        } else if (rank < existing.bestRank) {
          bySlug.set(movie.slug, { movie: existing.movie, bestRank: rank });
        }
      });
    } else if (!firstError) {
      firstError = entry.reason;
    }
  }

  if (!firstSuccess) {
    return { data: null, error: firstError };
  }

  const mergedSorted = Array.from(bySlug.values())
    .sort((a, b) => compareMergedMovies(a, b, params.sortField, params.sortType))
    .map((entry) => entry.movie);
  // Uoc luong bao toan theo to hop lon nhat de tranh cong trung phim giao nhau giua cac to hop
  const conservativeTotal = Math.max(mergedSorted.length, maxSingleComboTotal);
  const pagedItems = mergedSorted.slice(0, PAGE_LIMIT);

  return {
    data: {
      items: pagedItems,
      provider: firstSuccess.provider,
      meta: {
        page: params.page,
        limit: PAGE_LIMIT,
        totalItems: conservativeTotal,
        totalPages: maxTotalPages,
      },
    },
    error: null,
  };
}

export default async function BrowsePage({ searchParams }: PageProps<"/duyet">) {
  const [params, runtime] = await Promise.all([searchParams, fetchServerSiteRuntime()]);
  const defaultProvider = readProvider(runtime.site.defaultBrowseProvider);
  const rawProvider = readParam(params.sv ?? params.provider);
  const hasExplicitProvider = Boolean(rawProvider);
  const provider = hasExplicitProvider ? readProvider(rawProvider) : defaultProvider;

  const rawType = readParam(params.type);
  const type =
    rawType === "all" || rawType === "latest" || !rawType
      ? "all"
      : LIST_TYPES.some((item) => item.slug === rawType)
        ? rawType
        : "all";

  const categoriesList = readSlugList(params.category);
  const countriesList = readSlugList(params.country);
  const yearsList = readYearList(params.year);
  const category = categoriesList.join(",");
  const country = countriesList.join(",");
  const yearParam = yearsList.join(",");
  const sortField = readSortField(params.sortField);
  const sortType = readSortType(params.sortType);
  const page = readPage(params.page);

  let result: PageResponse<MovieSummary> | null = null;
  let failure: string | null = null;
  let unreachable = false;

  const [categories, countries, listOutcome] = await Promise.all([
    safe(serverCategories(provider), [] as Taxonomy[]),
    safe(serverCountries(provider), [] as Taxonomy[]),
    fetchBrowseResults({
      type,
      categoriesList,
      countriesList,
      yearsList,
      sortField,
      sortType,
      page,
      provider,
    }),
  ]);

  if (listOutcome.data) {
    result = listOutcome.data;
  } else if (listOutcome.error) {
    failure = errorMessage(listOutcome.error);
    unreachable = isUnreachable(listOutcome.error);
  }

  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 24 }, (_, idx) => currentYear - idx);

  const paginationQuery: Record<string, string | undefined> = {
    [PROVIDER_PARAM]: hasExplicitProvider ? provider : undefined,
    type: type === "all" ? undefined : type,
    category: category || undefined,
    country: country || undefined,
    year: yearParam || undefined,
    sortField: sortField === "modified.time" ? undefined : sortField,
    sortType: sortType === "desc" ? undefined : sortType,
  };

  return (
    <div className="px-5 pb-14 pt-6 sm:px-8 md:pt-8 lg:px-12">
      <div data-ad-anchor="duyet-top" data-ad-anchor-label="Đầu trang Duyệt phim">
        <InFlowAnchoredAds anchorId="duyet-top" side="before" className="mb-4" />
        <PlacementSlot placement="header_banner" className="mb-6" />
        <InFlowAnchoredAds anchorId="duyet-top" side="after" className="mb-4" />
      </div>

      <section className="mb-6 rounded-2xl border border-border bg-surface/85 px-5 py-5 sm:px-7 sm:py-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-md">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-brand">
              Kho phim trực tuyến
            </p>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-fg sm:text-3xl">
              Kho phim
            </h1>
            <p className="mt-1 text-xs text-muted sm:text-sm">
              Lọc nhanh theo thể loại, quốc gia, năm và bản phát yêu thích.
            </p>
          </div>
          {result && result.meta.totalItems > 0 && (
            <span className="inline-flex items-center rounded-full border border-border bg-canvas/70 px-3 py-1 text-xs font-semibold tabular-nums text-fg">
              {formatCount(result.meta.totalItems)} phim
            </span>
          )}
        </div>
      </section>

      <BrowseFilterBar
        type={type}
        category={category}
        country={country}
        year={yearParam || undefined}
        sortField={sortField}
        sortType={sortType}
        provider={provider}
        hasExplicitProvider={hasExplicitProvider}
        categories={categories}
        countries={countries}
        years={years}
        listTypes={LIST_TYPES}
        totalItems={result?.meta.totalItems}
        page={result?.meta.page}
        totalPages={result?.meta.totalPages}
      />

      {!result ? (
        <ErrorState
          message={failure ?? "Không tải được danh sách phim."}
          unreachable={unreachable}
        />
      ) : result.items.length === 0 ? (
        <EmptyState description="Không có phim khớp bộ lọc này. Hãy thử nới lỏng hoặc xoá bớt tiêu chí lọc." />
      ) : (
        <>
          <MovieGrid movies={result.items} provider={result.provider} />
          <Pagination
            page={result.meta.page}
            totalPages={result.meta.totalPages}
            basePath="/duyet"
            query={paginationQuery}
          />
        </>
      )}
    </div>
  );
}
