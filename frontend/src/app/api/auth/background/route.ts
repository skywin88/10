import { NextResponse, type NextRequest } from "next/server";

import { buildViewerForwardHeaders, INTERNAL_API_BASE } from "@/lib/proxy-headers";
import { verifyViewerCookie, VIEWER_COOKIE_NAME } from "@/lib/viewer-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Chan cung o proxy; han muc thuc te do backend perms.uploadMaxMb() quyet dinh.
const MAX_BACKGROUND_BYTES = 50 * 1024 * 1024;
const BACKGROUND_UPSTREAM_TIMEOUT_MS = 120_000;

export async function POST(request: NextRequest) {
  const session = await verifyViewerCookie(request.cookies.get(VIEWER_COOKIE_NAME)?.value);
  if (!session || session.mode !== "user" || !session.backendToken) {
    return NextResponse.json(
      {
        success: false,
        code: "AUTH_REQUIRED",
        message: "Chỉ tài khoản thành viên mới tải được hình nền VIP.",
      },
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
      { success: false, code: "INVALID_FILE", message: "Chưa chọn ảnh nền để tải lên." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  if (file.size > MAX_BACKGROUND_BYTES) {
    return NextResponse.json(
      {
        success: false,
        code: "FILE_TOO_LARGE",
        message: "Hình nền không được vượt quá 50 MB.",
      },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const uploadFile = file.type ? file : file.slice(0, file.size, "application/octet-stream");
    const upstreamForm = new FormData();
    upstreamForm.append("file", uploadFile, file.name || "background");
    for (const cropKey of ["cropX", "cropY", "cropScale"] as const) {
      const cropVal = formData.get(cropKey);
      if (typeof cropVal === "string" && cropVal.trim()) {
        upstreamForm.append(cropKey, cropVal.trim());
      }
    }

    const headers = await buildViewerForwardHeaders(request);
    headers["x-viewer-token"] = session.backendToken;

    const upstream = await fetch(`${INTERNAL_API_BASE}/api/v1/auth/background`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(BACKGROUND_UPSTREAM_TIMEOUT_MS),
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
  const headers = await buildViewerForwardHeaders(request);
  if (!headers["x-viewer-token"]) {
    return NextResponse.json(
      {
        success: false,
        code: "AUTH_REQUIRED",
        message: "Chỉ tài khoản thành viên mới xoá được hình nền VIP.",
      },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const upstream = await fetch(`${INTERNAL_API_BASE}/api/v1/auth/background`, {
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
