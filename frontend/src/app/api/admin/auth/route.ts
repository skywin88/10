import { NextResponse, type NextRequest } from "next/server";

import {
  ADMIN_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
  signAdminCookie,
  verifyAdminCookie,
  type AdminPermissions,
  type AdminRole,
} from "@/lib/admin-auth";
import { isHttpsRequest, resolveClientAddress } from "@/lib/proxy-headers";

const BASE =
  process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";
const UPSTREAM_TIMEOUT_MS = 15_000;
const NO_STORE_HEADERS = { "cache-control": "no-store" };

interface BackendAuthStatus {
  needsSetup: boolean;
  tokenConfigured: boolean;
  hasStaffAccounts: boolean;
  writable: boolean;
  adminSlug: string;
  [key: string]: unknown;
}

function forwardClientHeaders(request: NextRequest): Record<string, string> {
  const headers: Record<string, string> = {};
  const address = resolveClientAddress(request);
  const cfConnectingIp = request.headers.get("cf-connecting-ip")?.trim();
  const xRealIp = request.headers.get("x-real-ip")?.trim();
  const agent = request.headers.get("user-agent")?.trim();
  const country = request.headers.get("cf-ipcountry")?.trim();
  if (cfConnectingIp) headers["cf-connecting-ip"] = cfConnectingIp;
  if (address) headers["x-forwarded-for"] = address;
  if (xRealIp) headers["x-real-ip"] = xRealIp;
  else if (cfConnectingIp) headers["x-real-ip"] = cfConnectingIp;
  if (agent) headers["user-agent"] = agent;
  if (country) headers["cf-ipcountry"] = country;
  return headers;
}

function normalizePermissions(raw: unknown): AdminPermissions {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: AdminPermissions = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      out[key] = value.filter((item): item is string => typeof item === "string");
    } else if (value && typeof value === "object") {
      out[key] = Object.entries(value as Record<string, unknown>)
        .filter(([, allowed]) => allowed === true)
        .map(([action]) => action);
    }
  }
  return out;
}

async function fetchBackendStatus(request: NextRequest): Promise<BackendAuthStatus> {
  const fallback: BackendAuthStatus = {
    needsSetup: false,
    tokenConfigured: false,
    hasStaffAccounts: true,
    writable: false,
    adminSlug: "admin",
  };
  try {
    const res = await fetch(`${BASE}/api/v1/admin/auth/status`, {
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: forwardClientHeaders(request),
    });
    if (!res.ok) return fallback;
    const json = (await res.json().catch(() => null)) as { data?: Record<string, unknown> } | null;
    if (!json?.data || typeof json.data !== "object") return fallback;
    const slug =
      typeof json.data.adminSlug === "string" && json.data.adminSlug.trim()
        ? json.data.adminSlug.trim()
        : "admin";
    return {
      ...fallback,
      ...json.data,
      adminSlug: slug,
    };
  } catch {
    return fallback;
  }
}

/** Kiem tra phien dang nhap va trang thai khoi tao may chu. */
export async function GET(request: NextRequest) {
  const session = await verifyAdminCookie(request.cookies.get(ADMIN_COOKIE_NAME)?.value);
  const statusData = await fetchBackendStatus(request);

  if (!session) {
    // Khong tra adminSlug hay writable khi chua dang nhap de tranh lo URL quan tri.
    return NextResponse.json(
      {
        success: true,
        data: {
          authenticated: false,
          needsSetup: statusData.needsSetup,
          tokenConfigured: statusData.tokenConfigured,
          hasStaffAccounts: statusData.hasStaffAccounts,
        },
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  // Lam moi vai tro & ma tran quyen tu backend de thay doi RBAC co hieu luc ngay khi tai lai trang.
  let liveUser = {
    actor: session.actor,
    displayName: session.displayName,
    role: session.role,
    permissions: session.permissions ?? {},
  };
  let refreshedCookie: string | null = null;
  if (session.backendToken || session.backendSession) {
    try {
      const meRes = await fetch(`${BASE}/api/v1/admin/auth/me`, {
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
        headers: {
          ...forwardClientHeaders(request),
          ...(session.backendToken ? { "x-admin-token": session.backendToken } : {}),
          ...(session.backendSession ? { "x-admin-session": session.backendSession } : {}),
        },
      });
      if (meRes.status === 401 || meRes.status === 403) {
        const cleared = NextResponse.json(
          {
            success: true,
            data: {
              authenticated: false,
              needsSetup: statusData.needsSetup,
              tokenConfigured: statusData.tokenConfigured,
              hasStaffAccounts: statusData.hasStaffAccounts,
            },
          },
          { headers: NO_STORE_HEADERS },
        );
        cleared.cookies.set(ADMIN_COOKIE_NAME, "", {
          httpOnly: true,
          sameSite: "lax",
          secure: isHttpsRequest(request),
          path: "/",
          maxAge: 0,
        });
        return cleared;
      }
      if (meRes.ok) {
        const meJson = (await meRes.json().catch(() => null)) as {
          data?: {
            actor?: string;
            displayName?: string;
            role?: AdminRole;
            permissions?: AdminPermissions;
            sessionToken?: string;
          };
        } | null;
        if (meJson?.data?.actor && meJson.data.role) {
          const nextPerms = normalizePermissions(meJson.data.permissions);
          liveUser = {
            actor: meJson.data.actor,
            displayName: meJson.data.displayName || session.displayName,
            role: meJson.data.role,
            permissions: nextPerms,
          };
          refreshedCookie = await signAdminCookie({
            actor: liveUser.actor,
            displayName: liveUser.displayName,
            role: liveUser.role,
            permissions: nextPerms,
            backendToken: session.backendToken,
            backendSession: meJson.data.sessionToken || session.backendSession,
          });
        }
      }
    } catch {
      // Backend tam cham van giu phien tu cookie hop le.
    }
  }

  const okRes = NextResponse.json(
    {
      success: true,
      data: {
        authenticated: true,
        user: liveUser,
        ...statusData,
      },
    },
    { headers: NO_STORE_HEADERS },
  );
  if (refreshedCookie) {
    okRes.cookies.set(ADMIN_COOKIE_NAME, refreshedCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsRequest(request),
      path: "/",
      maxAge: SESSION_MAX_AGE_SEC,
    });
  }
  return okRes;
}

/** Dang nhap bang RAPPHIM_ADMIN_TOKEN / tai khoan nhan su hoac khoi tao superadmin lan dau. */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, message: "Dữ liệu không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const action = body.action === "setup" ? "setup" : "verify";
  const endpoint =
    action === "setup" ? `${BASE}/api/v1/admin/auth/setup` : `${BASE}/api/v1/admin/auth/verify`;
  const rawToken = typeof body.token === "string" ? body.token.trim() : "";
  const cleanToken = rawToken && rawToken !== "cookie-session" ? rawToken : undefined;

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        ...forwardClientHeaders(request),
      },
      body: JSON.stringify({
        token: cleanToken,
        username: typeof body.username === "string" ? body.username : undefined,
        password: typeof body.password === "string" ? body.password : undefined,
        displayName: typeof body.displayName === "string" ? body.displayName : undefined,
      }),
    });

    const parsed = (await upstream.json().catch(() => null)) as {
      data?: {
        actor: string;
        displayName: string;
        role: AdminRole;
        permissions?: AdminPermissions;
        sessionToken?: string;
        adminSlug?: string;
      };
      message?: string;
    } | null;

    if (!upstream.ok || !parsed?.data) {
      return NextResponse.json(
        { success: false, message: parsed?.message ?? "Đăng nhập quản trị thất bại." },
        { status: upstream.status, headers: NO_STORE_HEADERS },
      );
    }

    const principal = parsed.data;
    const permissions = normalizePermissions(principal.permissions);
    const adminSlug =
      typeof principal.adminSlug === "string" && principal.adminSlug.trim()
        ? principal.adminSlug.trim()
        : (await fetchBackendStatus(request)).adminSlug;

    const cookieToken = await signAdminCookie({
      actor: principal.actor,
      displayName: principal.displayName,
      role: principal.role,
      permissions,
      backendToken: cleanToken,
      backendSession: principal.sessionToken,
    });

    const response = NextResponse.json(
      {
        success: true,
        data: {
          actor: principal.actor,
          displayName: principal.displayName,
          role: principal.role,
          permissions,
          adminSlug,
        },
      },
      { headers: NO_STORE_HEADERS },
    );
    response.cookies.set(ADMIN_COOKIE_NAME, cookieToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsRequest(request),
      path: "/",
      maxAge: SESSION_MAX_AGE_SEC,
    });
    return response;
  } catch {
    return NextResponse.json(
      { success: false, message: "Không kết nối được tới backend xác thực." },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}

/** Dang xuat va xoa cookie phien quan tri. */
export async function DELETE(request: NextRequest) {
  const response = NextResponse.json({ success: true }, { headers: NO_STORE_HEADERS });
  response.cookies.set(ADMIN_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttpsRequest(request),
    path: "/",
    maxAge: 0,
  });
  return response;
}
