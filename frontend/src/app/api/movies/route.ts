import { NextResponse, type NextRequest } from "next/server";

import { api, ApiRequestError, errorMessage } from "@/lib/api";
import { maskPublicPayload } from "@/lib/opaque-url";
import { PUBLIC_DEFAULT_PROVIDER } from "@/lib/provider-alias";
import { toInternalProvider } from "@/lib/provider-server-alias";

export const dynamic = "force-dynamic";

const ALLOWED_TYPES = new Set(["all", "latest", "phim-bo", "phim-le", "hoat-hinh", "tv-shows"]);
const ALLOWED_SORTS = new Set(["modified.time", "_id", "year", "most_viewed", "tmdb"]);

/**
 * Proxy cung goc cho danh sach & bo loc phim (/api/v1/movies) va taxonomy bo loc (?meta=taxonomy).
 * Dung chung cho sanh Xem chung va modal Doi phim trong phong.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const meta = (sp.get("meta") ?? "").trim().toLowerCase();
  const provider = toInternalProvider(sp.get("provider") ?? PUBLIC_DEFAULT_PROVIDER);

  if (meta === "taxonomy") {
    const [categoriesRes, countriesRes, shortGenresRes] = await Promise.allSettled([
      api.categories(provider),
      api.countries(provider),
      api.shortDramaGenres(),
    ]);
    return NextResponse.json(
      {
        success: true,
        data: {
          categories: categoriesRes.status === "fulfilled" ? categoriesRes.value : [],
          countries: countriesRes.status === "fulfilled" ? countriesRes.value : [],
          shortGenres: shortGenresRes.status === "fulfilled" ? shortGenresRes.value : [],
        },
      },
      { headers: { "cache-control": "public, max-age=300, stale-while-revalidate=600" } },
    );
  }

  const rawType = (sp.get("type") ?? "all").trim().toLowerCase();
  const type = ALLOWED_TYPES.has(rawType) ? rawType : "all";
  const category = (sp.get("category") ?? "").trim() || undefined;
  const country = (sp.get("country") ?? "").trim() || undefined;
  const rawYear = (sp.get("year") ?? "").trim();
  const year = /^\d{4}$/.test(rawYear) ? Number.parseInt(rawYear, 10) : undefined;
  const rawSort = (sp.get("sortField") ?? "modified.time").trim();
  const sortField = ALLOWED_SORTS.has(rawSort) ? rawSort : "modified.time";
  const sortType = sp.get("sortType") === "asc" ? "asc" : "desc";
  const page = Math.max(1, Number.parseInt(sp.get("page") ?? "1", 10) || 1);
  const limit = Math.min(48, Math.max(1, Number.parseInt(sp.get("limit") ?? "24", 10) || 24));

  try {
    const result = await api.listByType(type, {
      page,
      limit,
      category,
      country,
      year,
      sortField,
      sortType,
      provider,
    });
    return NextResponse.json(
      { success: true, data: maskPublicPayload(result) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    const status = error instanceof ApiRequestError ? error.status : 502;
    return NextResponse.json(
      { success: false, message: errorMessage(error), data: { items: [], meta: { page, limit, totalItems: 0, totalPages: 0 } } },
      { status, headers: { "cache-control": "no-store" } },
    );
  }
}
