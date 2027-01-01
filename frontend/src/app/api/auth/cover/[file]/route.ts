import { NextResponse, type NextRequest } from "next/server";

import { INTERNAL_API_BASE } from "@/lib/proxy-headers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ file: string }> },
) {
  const { file } = await context.params;
  if (!file || file.includes("/") || file.includes("..")) {
    return new NextResponse("Not found", { status: 404 });
  }
  try {
    const upstream = await fetch(`${INTERNAL_API_BASE}/api/v1/auth/cover/${encodeURIComponent(file)}`, {
      cache: "force-cache",
    });
    if (!upstream.ok) {
      return new NextResponse("Not found", { status: upstream.status });
    }
    return new NextResponse(await upstream.arrayBuffer(), {
      status: 200,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "image/jpeg",
        "cache-control": "public, max-age=2592000",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new NextResponse("Upstream error", { status: 502 });
  }
}
