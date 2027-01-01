import { NextResponse, type NextRequest } from "next/server";

import { maskPublicPayload } from "@/lib/opaque-url";

export const dynamic = "force-dynamic";

const BASE =
  process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

const ALLOWED_WINDOWS = new Set(["day", "week", "month", "all"]);

/**
 * Proxy cung goc lay bang xep hang nguoi xem nhieu gio nhat tren site chinh.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const rawWindow = (sp.get("window") ?? "all").trim().toLowerCase();
  const win = ALLOWED_WINDOWS.has(rawWindow) ? rawWindow : "all";
  const parsedLimit = Number.parseInt(sp.get("limit") ?? "50", 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(100, parsedLimit) : 50;

  try {
    const upstream = await fetch(
      `${BASE}/api/v1/movies/leaderboard/top-viewers?window=${encodeURIComponent(win)}&limit=${limit}`,
      { cache: "no-store" },
    );
    if (!upstream.ok) {
      return NextResponse.json(
        { success: false, data: [] },
        { status: upstream.status, headers: { "cache-control": "no-store" } },
      );
    }
    const payload = await upstream.json();
    return NextResponse.json(maskPublicPayload(payload), {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { success: false, data: [], code: "UPSTREAM_UNREACHABLE" },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
