import { NextResponse, type NextRequest } from "next/server";

import { buildViewerForwardHeaders, INTERNAL_API_BASE } from "@/lib/proxy-headers";
import { verifyViewerCookie, VIEWER_COOKIE_NAME } from "@/lib/viewer-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_COVER_BYTES = 10 * 1024 * 1024;

export async function GET(request: NextRequest) {
  const session = await verifyViewerCookie(request.cookies.get(VIEWER_COOKIE_NAME)?.value);
  if (!session || session.mode !== "user" || !session.backendToken) {
    return NextResponse.json({ success: true, data: { coverUrl: "" } }, { headers: { "cache-control": "no-store" } });
  }
  try {
    const headers = await buildViewerForwardHeaders(request);
    headers["x-viewer-token"] = session.backendToken;
    const upstream = await fetch(`${INTERNAL_API_BASE}/api/v1/auth/cover`, {
      cache: "no-store",
      headers,
    });
    return new NextResponse(await upstream.text(), {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ success: false, code: "UPSTREAM_ERROR" }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}

export async function POST(request: NextRequest) {
  const session = await verifyViewerCookie(request.cookies.get(VIEWER_COOKIE_NAME)?.value);
  if (!session || session.mode !== "user" || !session.backendToken) {
    return NextResponse.json(
      { success: false, code: "AUTH_REQUIRED", message: "Vui lòng đăng nhập để đổi ảnh bìa." },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, code: "INVALID_BODY", message: "Dữ liệu tải lên không hợp lệ." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  const file = formData.get("file");
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json(
      { success: false, code: "INVALID_FILE", message: "Chưa chọn ảnh bìa để tải lên." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  if (file.size > MAX_COVER_BYTES) {
    return NextResponse.json(
      { success: false, code: "FILE_TOO_LARGE", message: "Ảnh bìa không được vượt quá 10 MB." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  try {
    const uploadFile = file.type ? file : file.slice(0, file.size, "application/octet-stream");
    const upstreamForm = new FormData();
    upstreamForm.append("file", uploadFile, file.name || "cover");
    const headers = await buildViewerForwardHeaders(request);
    headers["x-viewer-token"] = session.backendToken;
    const upstream = await fetch(`${INTERNAL_API_BASE}/api/v1/auth/cover`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
      headers,
      body: upstreamForm,
    });
    return new NextResponse(await upstream.text(), {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, code: "UPSTREAM_ERROR", message: "Không kết nối được tới máy chủ." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const session = await verifyViewerCookie(request.cookies.get(VIEWER_COOKIE_NAME)?.value);
  if (!session || session.mode !== "user" || !session.backendToken) {
    return NextResponse.json(
      { success: false, code: "AUTH_REQUIRED", message: "Vui lòng đăng nhập để xoá ảnh bìa." },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }
  try {
    const headers = await buildViewerForwardHeaders(request);
    headers["x-viewer-token"] = session.backendToken;
    const upstream = await fetch(`${INTERNAL_API_BASE}/api/v1/auth/cover`, {
      method: "DELETE",
      cache: "no-store",
      headers,
    });
    return new NextResponse(await upstream.text(), {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, code: "UPSTREAM_ERROR", message: "Không kết nối được tới máy chủ." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
