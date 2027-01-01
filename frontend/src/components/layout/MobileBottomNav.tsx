/* Lucian UX/UI Prompt #041 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#041 */
"use client";

import { Film, Flame } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { useSiteRuntime } from "@/components/ads/SiteRuntimeProvider";
import { useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { BrandMark } from "@/components/brand/BrandMark";
import { BrandWordmark } from "@/components/brand/BrandWordmark";
import { useShell } from "@/components/layout/ShellContext";
import { MovieRequestModal } from "@/components/movie/MovieRequestModal";
import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import {
  BookmarkIcon,
  CloseIcon,
  FilmIcon,
  HeadphonesIcon,
  HistoryIcon,
  MoonIcon,
  SunIcon,
  ThinAnimeIcon,
  ThinBellIcon,
  ThinBrowseIcon,
  ThinHomeIcon,
  ThinSearchIcon,
  ThinSeriesIcon,
  ThinTrendingIcon,
  ThinWatchTogetherIcon,
  TvShowIcon,
} from "@/components/ui/icons";
import { useAdminNotifications } from "@/lib/admin-notifications";
import { useNotifications } from "@/lib/notifications";
import { useProfile } from "@/lib/profile";
import { usePublicAdultConfig } from "@/lib/use-adult-public-config";
import { useSocialNotifications } from "@/lib/use-social-notifications";

function isTabActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function CommunityChatIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
    </svg>
  );
}

/**
 * Thanh dieu huong noi dang vien thuoc phia duoi tren mobile (< md),
 * gom nut mo rong Danh muc (Anime, Phim ngan, Truyen hinh, Kho phim, Xu huong...).
 */
export function MobileBottomNav() {
  const pathname = usePathname() || "/";
  const { openSearch, searchOpen, toggleTheme } = useShell();
  const { site, studio } = useSiteRuntime();
  const { profile } = useProfile();
  const { mode, user, vipActive, communityRole } = useViewerSession();
  const { unreadCount: episodeUnreadCount } = useNotifications();
  const { adminUnreadCount, unreadSupportCount } = useAdminNotifications();
  const { unreadSocialCount } = useSocialNotifications();
  const adultConfig = usePublicAdultConfig();
  const totalUnread = episodeUnreadCount + adminUnreadCount + unreadSocialCount;
  const [openForPath, setOpenForPath] = useState<string | null>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const menuOpen = openForPath === pathname;
  const avatarUrl = mode === "user" ? (user?.avatarUrl ?? profile.avatarUrl ?? null) : null;
  const avatarBadge = resolveAvatarBadge({
    isVip: mode === "user" && vipActive,
    communityRole: mode === "user" ? communityRole : "none",
  });

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenForPath(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const thirdTab = useMemo(() => {
    // Uu tien dat nut Phim 18+ o vi tri giua thanh pill khi muc nay dang bat.
    if (adultConfig.enabled) {
      return {
        href: "/phim18",
        label: "Phim 18+",
        ariaLabel: "VuaPhimX (18+)",
        isAdult: true,
        icon: (
          <span
            aria-hidden="true"
            className="grid size-[18px] place-items-center rounded border border-rose-500/60 bg-rose-500/15 text-[8px] font-black leading-none text-rose-400"
          >
            18+
          </span>
        ),
      };
    }
    if (!studio.navFooter.hideShortDramaLink) {
      return {
        href: "/phim-ngan",
        label: "Phim ngắn",
        ariaLabel: "Phim ngắn",
        isAdult: false,
        hot: true,
        icon: <FilmIcon className="size-[18px]" />,
      };
    }
    if (!studio.navFooter.hideWatchRoomLink) {
      return {
        href: "/xem-chung",
        label: "Xem chung",
        ariaLabel: "Xem chung",
        isAdult: false,
        hot: true,
        icon: <ThinWatchTogetherIcon className="size-[18px]" />,
      };
    }
    return {
      href: "/anime",
      label: "Anime",
      ariaLabel: "Anime",
      isAdult: false,
      hot: true,
      icon: <ThinAnimeIcon className="size-[18px]" />,
    };
  }, [
    adultConfig.enabled,
    studio.navFooter.hideShortDramaLink,
    studio.navFooter.hideWatchRoomLink,
  ]);

  const exploreItems = useMemo(() => {
    const items: Array<{ href: string; label: string; icon: ReactNode; hot?: boolean }> = [
      ...(!studio.navFooter.hideShortDramaLink && thirdTab.href !== "/phim-ngan"
        ? [{ href: "/phim-ngan", label: "Phim ngắn", icon: <FilmIcon width={18} height={18} />, hot: true }]
        : []),
      ...(thirdTab.href !== "/anime"
        ? [{ href: "/anime", label: "Anime", icon: <ThinAnimeIcon width={18} height={18} />, hot: true }]
        : []),
      ...(!studio.navFooter.hideWatchRoomLink && thirdTab.href !== "/xem-chung"
        ? [
            {
              href: "/xem-chung",
              label: "Xem chung",
              icon: <ThinWatchTogetherIcon width={18} height={18} />,
              hot: true,
            },
          ]
        : []),
      { href: "/audio", label: "Audio", icon: <HeadphonesIcon width={18} height={18} /> },
      {
        href: "/danh-sach/tv-shows",
        label: "TV Shows",
        icon: <ThinSeriesIcon width={18} height={18} />,
      },
      ...(!studio.navFooter.hideTvLink
        ? [{ href: "/truyen-hinh", label: "Truyền hình", icon: <TvShowIcon width={18} height={18} /> }]
        : []),
      { href: "/duyet", label: "Kho phim", icon: <ThinBrowseIcon width={18} height={18} /> },
      { href: "/kham-pha", label: "Xu hướng", icon: <ThinTrendingIcon width={18} height={18} /> },
      {
        href: "/cong-dong",
        label: "Cộng đồng",
        icon: <CommunityChatIcon className="size-[18px]" />,
      },
      {
        href: "/ban-be",
        label: "Bạn bè",
        icon: <CommunityChatIcon className="size-[18px]" />,
      },
      { href: "/dang-xem", label: "Đang xem", icon: <HistoryIcon width={18} height={18} /> },
      { href: "/da-luu", label: "Đã lưu", icon: <BookmarkIcon width={18} height={18} /> },
      { href: "/thong-bao", label: "Thông báo", icon: <ThinBellIcon width={18} height={18} /> },
    ];
    return items;
  }, [
    studio.navFooter.hideShortDramaLink,
    studio.navFooter.hideTvLink,
    studio.navFooter.hideWatchRoomLink,
    thirdTab.href,
  ]);

  // 5 tab co dinh gon gang tren thanh pill mobile (< md), gom cac muc phu vao sheet Danh muc.
  const homeActive = !searchOpen && !menuOpen && isTabActive(pathname, "/phimhay");
  const searchActive = searchOpen;
  const thirdTabActive = !searchOpen && !menuOpen && isTabActive(pathname, thirdTab.href);
  const exploreRouteActive =
    !searchOpen &&
    !menuOpen &&
    exploreItems.some((item) => isTabActive(pathname, item.href));
  const menuActive = menuOpen || exploreRouteActive;
  const profileActive = !searchOpen && !menuOpen && isTabActive(pathname, "/ho-so");

  return (
    <>
      {menuOpen && (
        <div className="fixed inset-0 z-30 md:hidden">
          <button
            type="button"
            aria-label="Đóng danh mục"
            onClick={() => setOpenForPath(null)}
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Danh mục phim và tiện ích"
            className="motion-sheet-up fixed inset-x-3 bottom-[calc(5.1rem+max(12px,env(safe-area-inset-bottom))+var(--ad-safe-bottom,0px))] z-40 max-h-[75dvh] overflow-y-auto rounded-3xl border border-border bg-surface/97 p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BrandMark logoUrl={site.logoUrl} alt={site.siteName} className="size-6 rounded-lg" />
                <BrandWordmark className="text-sm font-extrabold tracking-wide text-fg" />
                <span className="text-[11px] font-semibold text-muted">· Danh mục</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Đổi giao diện sáng/tối"
                  className="grid size-8 place-items-center rounded-full border border-border bg-chip text-fg transition hover:bg-chip-hover"
                >
                  <span className="icon-when-dark">
                    <SunIcon width={15} height={15} />
                  </span>
                  <span className="icon-when-light">
                    <MoonIcon width={15} height={15} />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpenForPath(null)}
                  aria-label="Đóng"
                  className="grid size-8 place-items-center rounded-full bg-chip text-muted transition hover:text-fg"
                >
                  <CloseIcon width={15} height={15} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {exploreItems.map((item) => {
                const active = isTabActive(pathname, item.href);
                const showBadge = item.href === "/thong-bao" && totalUnread > 0;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpenForPath(null)}
                    className={`flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-xs font-semibold transition ${
                      active
                        ? "border-brand/50 bg-brand/15 text-brand"
                        : "border-border bg-canvas/55 text-fg/90 hover:border-brand/35 hover:bg-surface-hover"
                    }`}
                  >
                    <span className="inline-flex shrink-0 items-center gap-1">
                      {item.icon}
                      {item.hot && (
                        <Flame
                          aria-hidden="true"
                          className="size-3.5 shrink-0 fill-amber-400/25 text-amber-400"
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {showBadge && (
                      <span
                        suppressHydrationWarning
                        className="shrink-0 rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold leading-none text-brand-fg"
                      >
                        {totalUnread > 9 ? "9+" : totalUnread}
                      </span>
                    )}
                  </Link>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setOpenForPath(null);
                  setRequestOpen(true);
                }}
                className="flex items-center gap-2.5 rounded-2xl border border-border bg-canvas/55 px-3 py-2.5 text-xs font-semibold text-fg/90 transition hover:border-brand/35 hover:bg-surface-hover"
              >
                <span className="shrink-0 text-brand">
                  <Film className="size-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 truncate text-left">Yêu cầu phim</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenForPath(null);
                  window.dispatchEvent(new CustomEvent("rapphim:open-support"));
                }}
                className="flex items-center gap-2.5 rounded-2xl border border-border bg-canvas/55 px-3 py-2.5 text-xs font-semibold text-fg/90 transition hover:border-brand/35 hover:bg-surface-hover"
              >
                <span className="shrink-0 text-brand">
                  <ThinBellIcon width={18} height={18} />
                </span>
                <span className="min-w-0 flex-1 truncate text-left">Hỗ trợ Admin</span>
                {unreadSupportCount > 0 && (
                  <span
                    suppressHydrationWarning
                    className="shrink-0 rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold leading-none text-brand-fg"
                  >
                    {unreadSupportCount > 9 ? "9+" : unreadSupportCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <nav
        aria-label="Điều hướng di động"
        className="ux mobile-bottom-pill fixed inset-x-2 bottom-[calc(max(12px,env(safe-area-inset-bottom))+var(--ad-safe-bottom,0px))] z-40 rounded-full border border-border bg-surface/92 px-1.5 py-1.5 backdrop-blur-xl sm:inset-x-4 md:hidden"
      >
        <ul className="m-0 grid list-none grid-cols-5 items-center gap-1 p-0">
          <li>
            <Link
              href="/phimhay"
              aria-label="Trang chủ"
              aria-current={homeActive ? "page" : undefined}
              data-active={homeActive}
              onClick={() => setOpenForPath(null)}
              className={`u041-item relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-full px-1 pb-2 pt-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] ${
                homeActive ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
              }`}
            >
              <span className="u041-icon">
                <ThinHomeIcon className="size-[18px]" />
              </span>
              <span className="whitespace-nowrap text-[10px] font-semibold leading-[1.15] tracking-tight">
                Trang chủ
              </span>
              {homeActive && (
                <span aria-hidden="true" className="absolute bottom-0.5 left-1/2 h-1 w-3.5 -translate-x-1/2 rounded-full bg-brand" />
              )}
            </Link>
          </li>

          <li>
            <button
              type="button"
              onClick={() => {
                setOpenForPath(null);
                openSearch();
              }}
              aria-label="Tìm kiếm"
              data-active={searchActive}
              className={`u041-item relative flex min-h-[46px] w-full flex-col items-center justify-center gap-0.5 rounded-full px-1 pb-2 pt-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] ${
                searchActive ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
              }`}
            >
              <span className="u041-icon">
                <ThinSearchIcon className="size-[18px]" />
              </span>
              <span className="whitespace-nowrap text-[10px] font-semibold leading-[1.15] tracking-tight">
                Tìm kiếm
              </span>
              {searchActive && (
                <span aria-hidden="true" className="absolute bottom-0.5 left-1/2 h-1 w-3.5 -translate-x-1/2 rounded-full bg-brand" />
              )}
            </button>
          </li>

          <li>
            <Link
              href={thirdTab.href}
              aria-label={thirdTab.ariaLabel}
              aria-current={thirdTabActive ? "page" : undefined}
              data-active={thirdTabActive}
              onClick={() => setOpenForPath(null)}
              className={`u041-item relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-full px-1 pb-2 pt-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] ${
                thirdTab.isAdult
                  ? thirdTabActive
                    ? "border border-rose-500/50 bg-rose-500/15 text-rose-300"
                    : "border border-rose-500/20 bg-rose-500/5 text-rose-300/95 hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200"
                  : thirdTabActive
                    ? "bg-brand/15 text-brand"
                    : "text-muted hover:text-fg"
              }`}
            >
              <span className="u041-icon inline-flex items-center gap-0.5">
                {thirdTab.icon}
                {"hot" in thirdTab && thirdTab.hot && (
                  <Flame
                    aria-hidden="true"
                    className="size-3 shrink-0 fill-amber-400/25 text-amber-400"
                  />
                )}
              </span>
              <span className="whitespace-nowrap text-[10px] font-semibold leading-[1.15] tracking-tight">
                {thirdTab.label}
              </span>
              {thirdTabActive && (
                <span
                  aria-hidden="true"
                  className={`absolute bottom-0.5 left-1/2 h-1 w-3.5 -translate-x-1/2 rounded-full ${
                    thirdTab.isAdult ? "bg-rose-400" : "bg-brand"
                  }`}
                />
              )}
            </Link>
          </li>

          <li>
            <button
              type="button"
              onClick={() => setOpenForPath((prev) => (prev === pathname ? null : pathname))}
              aria-label="Danh mục"
              aria-expanded={menuOpen}
              data-active={menuActive}
              className={`u041-item relative flex min-h-[46px] w-full flex-col items-center justify-center gap-0.5 rounded-full px-1 pb-2 pt-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] ${
                menuActive ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
              }`}
            >
              <span className="u041-icon relative">
                <ThinBrowseIcon className="size-[18px]" />
                {totalUnread > 0 && (
                  <span
                    suppressHydrationWarning
                    aria-hidden="true"
                    className="absolute -right-1.5 -top-1 grid min-w-3.5 place-items-center rounded-full bg-brand px-1 text-[9px] font-bold leading-3.5 text-brand-fg"
                  >
                    {totalUnread > 9 ? "9+" : totalUnread}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap text-[10px] font-semibold leading-[1.15] tracking-tight">
                Danh mục
              </span>
              {menuActive && (
                <span aria-hidden="true" className="absolute bottom-0.5 left-1/2 h-1 w-3.5 -translate-x-1/2 rounded-full bg-brand" />
              )}
            </button>
          </li>

          <li>
            <Link
              href="/ho-so"
              aria-label="Cá nhân"
              aria-current={profileActive ? "page" : undefined}
              data-active={profileActive}
              onClick={() => setOpenForPath(null)}
              className={`u041-item relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-full px-1 pb-2 pt-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] ${
                profileActive ? "bg-brand/15 text-brand" : "text-muted hover:text-fg"
              }`}
            >
              <span className="u041-icon relative inline-flex items-center justify-center">
                <AvatarWithFrame
                  src={avatarUrl}
                  alt={profile.name}
                  fallbackText={profile.name}
                  fallbackColor={profile.color}
                  badge={avatarBadge}
                  size={18}
                />
                {adminUnreadCount > 0 && (
                  <span
                    suppressHydrationWarning
                    aria-hidden="true"
                    className="absolute -right-1.5 -top-0.5 size-2 rounded-full bg-brand ring-2 ring-surface"
                  />
                )}
              </span>
              <span className="whitespace-nowrap text-[10px] font-semibold leading-[1.15] tracking-tight">
                Cá nhân
              </span>
              {profileActive && (
                <span aria-hidden="true" className="absolute bottom-0.5 left-1/2 h-1 w-3.5 -translate-x-1/2 rounded-full bg-brand" />
              )}
            </Link>
          </li>
        </ul>
      </nav>

      <MovieRequestModal open={requestOpen} onClose={() => setRequestOpen(false)} />
    </>
  );
}
