import { NextResponse, type NextRequest } from "next/server";

import { buildViewerForwardHeaders, INTERNAL_API_BASE } from "@/lib/proxy-headers";
import { verifyViewerCookie, VIEWER_COOKIE_NAME } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Chan cung o proxy; han muc thuc te do backend perms.uploadMaxMb() quyet dinh.
const MAX_GIF_BYTES = 50 * 1024 * 1024;
const MAX_GIF_MULTIPART_BYTES = MAX_GIF_BYTES + 64 * 1024;
const SAFE_ROOM_ID = /^[A-Za-z0-9]{1,32}$/;
const UPSTREAM_TIMEOUT_MS = 120_000;

function hasGifMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false;
  // GIF87a (47 49 46 38 37 61) hoac GIF89a (47 49 46 38 39 61)
  return (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  );
}

function hasPngMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function hasJpegMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 3) return false;
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function hasWebpMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  return (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

function hasSupportedChatImageMagicBytes(bytes: Uint8Array): boolean {
  return (
    hasGifMagicBytes(bytes) ||
    hasPngMagicBytes(bytes) ||
    hasJpegMagicBytes(bytes) ||
    hasWebpMagicBytes(bytes)
  );
}

type RouteContext = { params: Promise<{ roomId: string }> };

/**
 * Proxy cung goc cho tai len anh chat trong phong xem chung (GIF/PNG/JPG/WebP).
 * Kiem tra chan cung 50MB va magic bytes truoc khi chuyen tiep cho backend xet han muc vai tro.
 */
export async function POST(request: NextRequest, { params }: RouteContext) {
  const session = await verifyViewerCookie(request.cookies.get(VIEWER_COOKIE_NAME)?.value);
  if (session?.mode !== "user" || !session.backendToken) {
    return NextResponse.json(
      {
        success: false,
        code: "AUTH_REQUIRED",
        message: "Vui lòng đăng nhập tài khoản thành viên để tải ảnh GIF.",
      },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  const { roomId } = await params;
  const cleanRoomId = roomId.trim();
  if (!SAFE_ROOM_ID.test(cleanRoomId)) {
    return NextResponse.json(
      {
        success: false,
        code: "INVALID_ROOM_ID",
        message: "Mã phòng xem chung không hợp lệ.",
      },
      { status: 400, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } },
    );
  }

  const incomingType = request.headers.get("content-type") ?? "";
  if (!incomingType.toLowerCase().includes("multipart/form-data")) {
    return NextResponse.json(
      {
        success: false,
        code: "INVALID_CONTENT_TYPE",
        message: "Yêu cầu tải GIF phải dùng multipart/form-data.",
      },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  // Chan som theo content-length truoc khi doc hoac buffer body de tranh OOM.
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const contentLength = Number(rawContentLength);
    if (Number.isFinite(contentLength) && contentLength > MAX_GIF_MULTIPART_BYTES) {
      return NextResponse.json(
        {
          success: false,
          code: "FILE_TOO_LARGE",
          message: "Ảnh tải lên không được vượt quá 50 MB.",
        },
        { status: 413, headers: { "cache-control": "no-store" } },
      );
    }
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        success: false,
        code: "EMPTY_BODY",
        message: "Không có dữ liệu tệp ảnh tải lên.",
      },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json(
      {
        success: false,
        code: "EMPTY_BODY",
        message: "Không có dữ liệu tệp ảnh tải lên.",
      },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  if (file.size > MAX_GIF_BYTES) {
    return NextResponse.json(
      {
        success: false,
        code: "FILE_TOO_LARGE",
        message: "Ảnh tải lên không được vượt quá 50 MB.",
      },
      { status: 413, headers: { "cache-control": "no-store" } },
    );
  }

  const magicBytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!hasSupportedChatImageMagicBytes(magicBytes)) {
    return NextResponse.json(
      {
        success: false,
        code: "INVALID_FILE_TYPE",
        message: "Tệp tải lên phải là ảnh GIF, PNG, JPG hoặc WebP hợp lệ.",
      },
      { status: 400, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } },
    );
  }

  const roomToken = request.headers.get("x-room-token")?.trim();
  const target = `${INTERNAL_API_BASE}/api/v1/rooms/${encodeURIComponent(cleanRoomId)}/chat/gif`;

  try {
    const upstreamForm = new FormData();
    upstreamForm.append("file", file, file.name || "room-image");

    const headers = await buildViewerForwardHeaders(request, {
      Accept: "application/json",
      ...(roomToken ? { "x-room-token": roomToken } : {}),
    });

    const response = await fetch(target, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers,
      body: upstreamForm,
    });

    return new NextResponse(
      response.status === 204 || response.status === 304 ? null : response.body,
      {
        status: response.status,
        headers: {
          "content-type": response.headers.get("content-type") ?? "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        success: false,
        status: 502,
        code: "UPSTREAM_ERROR",
        message: "Không kết nối được tới máy chủ tải GIF phòng xem chung.",
      },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
