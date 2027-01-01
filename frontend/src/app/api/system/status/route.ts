import { NextResponse, type NextRequest } from "next/server";

import { ADMIN_COOKIE_NAME, verifyAdminCookie } from "@/lib/admin-auth";
import { buildForwardClientHeaders } from "@/lib/proxy-headers";

/**
 * Cau noi cho bang tong quan cua trang quan tri.
 *
 * <p>Chi chuyen tiep thong tin quan tri khi cookie/header admin hop le de khach
 * cong khai khong doc duoc cau hinh noi bo.</p>
 */
export async function GET(request: NextRequest) {
  const base =
    process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

  const headers: Record<string, string> = { ...buildForwardClientHeaders(request) };
  const cookieSession = await verifyAdminCookie(request.cookies.get(ADMIN_COOKIE_NAME)?.value);
  if (cookieSession?.backendToken) {
    headers["x-admin-token"] = cookieSession.backendToken;
  }
  if (cookieSession?.backendSession) {
    headers["x-admin-session"] = cookieSession.backendSession;
  }

  try {
    const response = await fetch(`${base}/api/v1/status`, {
      cache: "no-store",
      headers,
    });
    return new NextResponse(await response.text(), {
      status: response.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: "Không kết nối được tới API." },
      { status: 502 },
    );
  }
}
