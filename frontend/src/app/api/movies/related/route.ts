import { NextResponse, type NextRequest } from "next/server";

import { api, safe } from "@/lib/api";
import { readProvider } from "@/lib/nav";
import { maskPublicPayload } from "@/lib/opaque-url";
import { PROVIDER_PARAM } from "@/lib/provider-alias";
import { toInternalProvider } from "@/lib/provider-server-alias";
import { INTERNAL_API_BASE } from "@/lib/proxy-headers";
import type { MovieDetail, MovieSummary, ProviderCode } from "@/lib/types";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 24;

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(max, parsed);
}

function parseKeywords(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const clean = part.trim();
    if (!clean || clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= 4) break;
  }
  return result;
}

function appendUnique(
  target: MovieSummary[],
  seen: Set<string>,
  items: MovieSummary[] | undefined,
  excludeSlug: string,
) {
  for (const item of items ?? []) {
    if (!item || item.slug === excludeSlug) continue;
    const key = `${item.provider}:${item.slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    target.push(item);
  }
}

/**
 * Proxy cung goc tinh danh sach phim de xuat tuc thi theo the loai phim hien tai
 * ket hop tu khoa/chu de nguoi dung vua xem hoac tim kiem.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const slug = (sp.get("slug") ?? "").trim();
  const provider: ProviderCode = toInternalProvider(
    readProvider((sp.get(PROVIDER_PARAM) ?? sp.get("provider")) ?? undefined),
  );
  const keywords = parseKeywords(sp.get("keywords"));
  const page = parsePositiveInt(sp.get("page"), 1, 50);
  const limit = parsePositiveInt(sp.get("limit"), DEFAULT_LIMIT, MAX_LIMIT);

  // Uu tien goi thang endpoint cham diem da chieu Backend (/api/v1/movies/{slug}/related).
  if (slug) {
    try {
      const qs = new URLSearchParams({
        provider,
        page: String(page),
        limit: String(limit),
      });
      if (keywords.length > 0) {
        qs.set("keywords", keywords.join(","));
      }
      const backendRes = await fetch(
        `${INTERNAL_API_BASE}/api/v1/movies/${encodeURIComponent(slug)}/related?${qs.toString()}`,
        { cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4000) },
      );
      if (backendRes.ok) {
        const json = (await backendRes.json()) as {
          data?: { items?: MovieSummary[]; reason?: string; page?: number; hasMore?: boolean };
        };
        const rawItems = json?.data?.items;
        if (Array.isArray(rawItems) && (rawItems.length > 0 || page > 1)) {
          const filtered = rawItems.filter((item) => item && item.slug !== slug).slice(0, limit);
          const responsePage =
            typeof json.data?.page === "number" && json.data.page >= 1 ? json.data.page : page;
          const hasMore =
            typeof json.data?.hasMore === "boolean"
              ? json.data.hasMore
              : responsePage === page && filtered.length >= limit;
          return NextResponse.json(
            {
              success: true,
              data: maskPublicPayload({
                items: filtered,
                movies: filtered,
                reason: json.data?.reason,
                page: responsePage,
                hasMore,
              }),
            },
            { headers: { "cache-control": "public, max-age=120, stale-while-revalidate=300" } },
          );
        }
      }
    } catch {
      // Roi ve tong hop du phong ben duoi neu backend timeout hoac dang khoi dong.
    }
  }

  const movie: MovieDetail | null = slug
    ? await safe(api.detail(slug, provider), null)
    : null;

  const primaryCat = movie?.categories?.[0] ?? null;
  const secondaryCat = movie?.categories?.[1] ?? null;
  const primaryCountry = movie?.countries?.[0] ?? null;
  const searchKeywords = keywords.slice(0, 2);

  const [catPage1, catPage2, countryPage, ...keywordPages] = await Promise.all([
    primaryCat
      ? safe(api.listByCategory(primaryCat.slug, { page, limit, provider }), null)
      : Promise.resolve(null),
    secondaryCat
      ? safe(api.listByCategory(secondaryCat.slug, { page, limit: 8, provider }), null)
      : Promise.resolve(null),
    primaryCountry
      ? safe(api.listByCountry(primaryCountry.slug, { page, limit: 8, provider }), null)
      : Promise.resolve(null),
    ...searchKeywords.map((kw) =>
      safe(api.search(kw, { page, limit: 8, provider }), null),
    ),
  ]);

  const combined: MovieSummary[] = [];
  const seen = new Set<string>();

  for (const kwPage of keywordPages) {
    appendUnique(combined, seen, kwPage?.items, slug);
  }
  appendUnique(combined, seen, catPage1?.items, slug);
  appendUnique(combined, seen, catPage2?.items, slug);
  appendUnique(combined, seen, countryPage?.items, slug);

  if (combined.length < 6 && page === 1) {
    const latestPage = await safe(api.latest({ page: 1, limit, provider }), null);
    appendUnique(combined, seen, latestPage?.items, slug);
  }

  let reason: string | undefined;
  const hasKeywordMatch = keywordPages.some((p) => (p?.items?.length ?? 0) > 0);
  if (hasKeywordMatch && searchKeywords.length > 0) {
    reason = `gợi ý theo "${searchKeywords[0]}"`;
  } else if (primaryCat && (catPage1?.items?.length ?? 0) > 0) {
    reason = `cùng thể loại ${primaryCat.name}`;
  } else if (primaryCountry && (countryPage?.items?.length ?? 0) > 0) {
    reason = `cùng quốc gia ${primaryCountry.name}`;
  } else if (combined.length > 0) {
    reason = "mới cập nhật";
  }

  const pageItems = combined.slice(0, limit);
  const sources = [catPage1, catPage2, countryPage, ...keywordPages];
  const hasMore =
    pageItems.length > 0 &&
    sources.some((src) => src?.meta && page < src.meta.totalPages);

  return NextResponse.json(
    {
      success: true,
      data: maskPublicPayload({
        items: pageItems,
        movies: pageItems,
        reason,
        page,
        hasMore,
      }),
    },
    { headers: { "cache-control": "public, max-age=120, stale-while-revalidate=300" } },
  );
}
