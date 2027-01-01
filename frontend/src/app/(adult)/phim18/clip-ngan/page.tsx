"use client";

import type Hls from "hls.js";
import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Heart,
  LogOut,
  MessageCircle,
  Play,
  RotateCw,
  Search,
  Send,
  Volume2,
  VolumeX,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { PlacementSlot } from "@/components/ads/PlacementSlot";
import { useOptionalSiteRuntime } from "@/components/ads/SiteRuntimeProvider";
import { AvatarWithFrame } from "@/components/ui/AvatarWithFrame";
import { ShareModal } from "@/components/ui/ShareModal";
import {
  getAdultPlaybackOnly,
  getAdultReelBySlug,
  listAdultComments,
  listAdultReels,
  postAdultComment,
  rewriteAdultProxyUrl,
  toggleAdultReaction,
} from "@/lib/adult-api";
import type { AdultComment, AdultVideoItem } from "@/lib/adult-types";
import { loadHlsConstructor } from "@/lib/hls-prefetch";
import { resolveNameTierClass, resolveRankBadgeLabel } from "@/lib/name-tier";
import { useVerticalReelDrag } from "@/lib/use-vertical-reel-drag";

const WHEEL_THRESHOLD = 55;
const WHEEL_COOLDOWN_MS = 350;
const WHEEL_IDLE_RESET_MS = 240;
const MAX_STREAM_CACHE = 120;
const STREAM_CACHE_TTL_MS = 45 * 60 * 1000;
const adultStreamUrlCache = new Map<string, { url: string; expiresAt: number }>();

function getCachedAdultStreamUrl(slug: string): string {
  const entry = adultStreamUrlCache.get(slug);
  if (!entry) return "";
  if (Date.now() >= entry.expiresAt) {
    adultStreamUrlCache.delete(slug);
    return "";
  }
  return entry.url;
}

function cacheAdultStreamUrl(slug: string, url: string) {
  if (!slug || !url) return;
  if (adultStreamUrlCache.size >= MAX_STREAM_CACHE && !adultStreamUrlCache.has(slug)) {
    const oldest = adultStreamUrlCache.keys().next().value;
    if (oldest) adultStreamUrlCache.delete(oldest);
  }
  adultStreamUrlCache.set(slug, { url, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
}

function isHlsStreamUrl(url: string): boolean {
  return (
    url.includes(".m3u8") ||
    url.includes("/api/adult/stream/") ||
    url.includes("/api/v1/adult/stream/")
  );
}

export default function AdultReelsPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black md:bg-canvas">
          <div className="h-[100dvh] w-screen animate-pulse bg-surface md:aspect-[9/16] md:h-[min(88dvh,820px)] md:w-auto md:rounded-3xl" />
        </div>
      }
    >
      <AdultReelsFeed />
    </Suspense>
  );
}

function AdultReelsFeed() {
  const router = useRouter();
  const runtime = useOptionalSiteRuntime();
  const searchParams = useSearchParams();
  const initialSlug = searchParams.get("slug")?.trim() || "";

  const handleBack = useCallback(() => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/phim18");
    }
  }, [router]);

  const [reels, setReels] = useState<AdultVideoItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [commentOpen, setCommentOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [comments, setComments] = useState<AdultComment[]>([]);
  const [commentInput, setCommentInput] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);

  const videoStageRef = useRef<HTMLDivElement | null>(null);
  const prevIndexRef = useRef(0);
  const skipNextSlideAnimRef = useRef(false);
  const wheelAccumRef = useRef(0);
  const wheelLastAtRef = useRef(0);
  const wheelCooldownUntilRef = useRef(0);
  const nextCursorRef = useRef<string | null>(null);
  const loadingMoreRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Khoa cuon trang nen va an thanh bottom nav tren mobile khi mo Reels toan man hinh.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("player-fs-lock");
    return () => {
      root.classList.remove("player-fs-lock");
    };
  }, []);

  const loadMoreReels = useCallback(async (cursorOverride?: string | null) => {
    const cursor = cursorOverride ?? nextCursorRef.current;
    if (!cursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await listAdultReels({ cursor, size: 20 });
      if (!mountedRef.current) return;
      setReels((prev) => {
        const seen = new Set(prev.map((item) => String(item.id)));
        const extra = res.items.filter((item) => !seen.has(String(item.id)));
        return extra.length > 0 ? [...prev, ...extra] : prev;
      });
      const upcomingCursor = res.nextCursor && res.nextCursor !== cursor ? res.nextCursor : null;
      nextCursorRef.current = upcomingCursor;
      setNextCursor(upcomingCursor);
    } catch {
      // Giu nguyen nextCursor de nguoi dung co the thu tai lai khi vuot tiep.
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current) setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      prevIndexRef.current = 0;
      setActiveIndex(0);
      try {
        const res = await listAdultReels({ page: 1, size: 20 });
        if (cancelled) return;
        const upcomingCursor = res.nextCursor ?? null;
        nextCursorRef.current = upcomingCursor;
        setNextCursor(upcomingCursor);
        if (initialSlug) {
          const idx = res.items.findIndex((item) => item.slug === initialSlug);
          if (idx >= 0) {
            setReels(res.items);
            prevIndexRef.current = idx;
            setActiveIndex(idx);
            if (idx >= res.items.length - 4 && upcomingCursor) {
              void loadMoreReels(upcomingCursor);
            }
          } else {
            const target = await getAdultReelBySlug(initialSlug);
            if (cancelled) return;
            if (target) {
              const targetId = String(target.id);
              const deduped = res.items.filter(
                (item) => String(item.id) !== targetId && item.slug !== target.slug,
              );
              setReels([target, ...deduped]);
              prevIndexRef.current = 0;
              setActiveIndex(0);
            } else {
              setReels(res.items);
            }
          }
        } else {
          setReels(res.items);
        }
      } catch {
        if (!cancelled) {
          nextCursorRef.current = null;
          setReels([]);
          setNextCursor(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [initialSlug, loadMoreReels]);

  const activeReel = reels[activeIndex] ?? null;
  const prevReel = activeIndex > 0 ? reels[activeIndex - 1] : null;
  const nextReel = activeIndex < reels.length - 1 ? reels[activeIndex + 1] : null;
  const prevReelPoster = prevReel?.posterUrl ? rewriteAdultProxyUrl(prevReel.posterUrl) : "";
  const nextReelPoster = nextReel?.posterUrl ? rewriteAdultProxyUrl(nextReel.posterUrl) : "";
  const activeUploaderChannelKey = activeReel
    ? activeReel.uploaderHandle?.trim() || activeReel.uploaderUserId?.trim() || ""
    : "";
  const activeUploaderHandle = activeReel?.uploaderHandle?.trim() || "";
  const activeUploaderDisplayName =
    activeReel?.uploaderName?.trim() ||
    (activeUploaderHandle ? `@${activeUploaderHandle}` : "Nhà sáng tạo 18+");
  const activeUploaderTierClass = resolveNameTierClass(activeReel?.uploaderNameTier);
  const activeUploaderRankBadge = resolveRankBadgeLabel(activeReel?.uploaderNameTier);

  const goPrev = useCallback(() => {
    setActiveIndex((idx) => Math.max(0, idx - 1));
    setCommentOpen(false);
    runtime?.triggerAdSlot("short_01");
  }, [runtime]);

  const goNext = useCallback(() => {
    const nextIdx = Math.min(Math.max(0, reels.length - 1), activeIndex + 1);
    if (nextCursorRef.current && nextIdx >= reels.length - 4) {
      void loadMoreReels();
    }
    setActiveIndex(nextIdx);
    setCommentOpen(false);
    runtime?.triggerAdSlot("short_01");
  }, [activeIndex, loadMoreReels, reels.length, runtime]);

  // Chay hieu ung truot doc GPU 1 khung duy nhat khi chuyen clip (ton trong prefers-reduced-motion).
  useEffect(() => {
    const prevIdx = prevIndexRef.current;
    prevIndexRef.current = activeIndex;
    if (prevIdx === activeIndex) return;
    if (skipNextSlideAnimRef.current) {
      skipNextSlideAnimRef.current = false;
      return;
    }
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const stage = videoStageRef.current;
    if (!stage || typeof stage.animate !== "function") return;
    const fromY = activeIndex > prevIdx ? "18%" : "-18%";
    const anim = stage.animate(
      [
        { transform: `translate3d(0, ${fromY}, 0)`, opacity: 0.65 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      {
        duration: 220,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        fill: "none",
      },
    );
    return () => anim.cancel();
  }, [activeIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const seekActiveReel = (delta: number) => {
        const videoEl =
          videoStageRef.current?.querySelector<HTMLVideoElement>(
            'video[data-reel-active="true"]',
          ) ?? null;
        if (!videoEl) return;
        const dur = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : null;
        const next = Math.max(0, videoEl.currentTime + delta);
        videoEl.currentTime = dur !== null ? Math.min(dur, next) : next;
      };
      const toggleActiveReelPlay = () => {
        const videoEl =
          videoStageRef.current?.querySelector<HTMLVideoElement>(
            'video[data-reel-active="true"]',
          ) ?? null;
        if (!videoEl) return;
        if (videoEl.paused) void videoEl.play().catch(() => undefined);
        else videoEl.pause();
      };

      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        goPrev();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        seekActiveReel(-5);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        seekActiveReel(5);
      } else if (event.key === "MediaRewind") {
        event.preventDefault();
        event.stopPropagation();
        seekActiveReel(-15);
      } else if (event.key === "MediaFastForward") {
        event.preventDefault();
        event.stopPropagation();
        seekActiveReel(15);
      } else if (event.key === "MediaPlayPause") {
        event.preventDefault();
        event.stopPropagation();
        toggleActiveReelPlay();
      } else if (event.key === "Escape" && commentOpen) {
        event.preventDefault();
        event.stopPropagation();
        setCommentOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [commentOpen, goNext, goPrev]);

  useEffect(() => {
    if (!commentOpen || !activeReel) return;
    let cancelled = false;
    void listAdultComments(activeReel.slug)
      .then((list) => {
        if (!cancelled) setComments(list);
      })
      .catch(() => {
        if (!cancelled) setComments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeReel, commentOpen]);

  const handleSwipeNext = useCallback(() => {
    skipNextSlideAnimRef.current = true;
    goNext();
  }, [goNext]);

  const handleSwipePrev = useCallback(() => {
    skipNextSlideAnimRef.current = true;
    goPrev();
  }, [goPrev]);

  const {
    containerRef: dragContainerRef,
    currentRef: dragCurrentRef,
    nextPreviewRef,
    prevPreviewRef,
    speedHold,
    resetSpeedLock,
    dragHandlers,
  } = useVerticalReelDrag({
    canNext: activeIndex < reels.length - 1,
    canPrev: activeIndex > 0,
    disabled: commentOpen,
    enableSpeedHold2x: true,
    ignoreSelector: "[data-reel-no-swipe]",
    onNext: handleSwipeNext,
    onPrev: handleSwipePrev,
  });

  useEffect(() => {
    resetSpeedLock();
  }, [activeIndex, resetSpeedLock]);

  const handleWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (commentOpen) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.closest("[data-reel-no-swipe]") ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const scale = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 400 : 1;
      const dy = event.deltaY * scale;
      if (!Number.isFinite(dy) || dy === 0) return;

      const now = Date.now();
      if (now < wheelCooldownUntilRef.current) {
        wheelAccumRef.current = 0;
        return;
      }
      if (
        now - wheelLastAtRef.current > WHEEL_IDLE_RESET_MS ||
        (wheelAccumRef.current > 0 && dy < 0) ||
        (wheelAccumRef.current < 0 && dy > 0)
      ) {
        wheelAccumRef.current = 0;
      }

      wheelLastAtRef.current = now;
      wheelAccumRef.current += dy;

      if (wheelAccumRef.current >= WHEEL_THRESHOLD) {
        wheelAccumRef.current = 0;
        wheelCooldownUntilRef.current = now + WHEEL_COOLDOWN_MS;
        goNext();
      } else if (wheelAccumRef.current <= -WHEEL_THRESHOLD) {
        wheelAccumRef.current = 0;
        wheelCooldownUntilRef.current = now + WHEEL_COOLDOWN_MS;
        goPrev();
      }
    },
    [commentOpen, goNext, goPrev],
  );

  const handleToggleReaction = useCallback(
    async (action: "like" | "favorite") => {
      if (!activeReel) return;
      try {
        const res = await toggleAdultReaction(activeReel.slug, action);
        setReels((prev) =>
          prev.map((item) =>
            item.slug === activeReel.slug
              ? {
                  ...item,
                  isLiked: res.liked ?? item.isLiked,
                  isFavorited: res.favorited ?? item.isFavorited,
                  likeCount: res.likeCount ?? item.likeCount,
                }
              : item,
          ),
        );
      } catch {
        // Bo qua loi tam thoi.
      }
    },
    [activeReel],
  );

  const handlePostComment = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!activeReel || !commentInput.trim() || commentBusy) return;
      setCommentBusy(true);
      try {
        const created = await postAdultComment(activeReel.slug, commentInput.trim());
        setComments((prev) => [created, ...prev]);
        setCommentInput("");
      } catch {
        // Bo qua loi gui binh luan.
      } finally {
        setCommentBusy(false);
      }
    },
    [activeReel, commentBusy, commentInput],
  );

  if (loading) {
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black md:bg-canvas">
        <div className="h-[100dvh] w-screen animate-pulse bg-surface md:aspect-[9/16] md:h-[min(88dvh,820px)] md:w-auto md:rounded-3xl" />
      </div>
    );
  }

  if (reels.length === 0) {
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black px-4 md:bg-canvas">
        <div className="motion-fade-up w-full max-w-md rounded-3xl border border-border bg-surface/90 p-8 text-center shadow-2xl backdrop-blur-xl">
          <h1 className="text-base font-bold text-fg">Chưa có Reels 18+</h1>
          <p className="mt-2 text-xs text-muted">
            Hãy quay lại sau hoặc tải lên Reels của bạn trong mục Đăng video.
          </p>
          <div className="mt-5 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleBack}
              className="motion-btn inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-canvas/80 px-4 text-xs font-semibold text-fg hover:bg-surface-hover"
            >
              <ArrowLeft className="size-3.5" />
              <span>Quay lại</span>
            </button>
            <Link
              href="/phim18/dang-video"
              className="motion-btn inline-flex h-10 items-center justify-center rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white shadow-lg shadow-blue-600/25 hover:brightness-110"
            >
              Đăng Reels ngay
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      onWheel={handleWheel}
      className="fixed inset-0 z-[70] flex items-center justify-center gap-4 overflow-hidden bg-black select-none md:bg-canvas/95 md:px-6"
    >
      <div
        ref={dragContainerRef}
        data-player-surface="true"
        tabIndex={0}
        {...dragHandlers}
        style={{ touchAction: "none" }}
        className="relative h-[100dvh] w-screen cursor-grab overflow-hidden bg-black pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 active:cursor-grabbing md:aspect-[9/16] md:h-[min(88dvh,820px)] md:w-auto md:rounded-3xl md:border md:border-border md:pt-0 md:pb-0 md:shadow-2xl"
      >
        {(speedHold.active || speedHold.locked) && (
          <div className="pointer-events-none absolute left-1/2 top-16 z-40 -translate-x-1/2 rounded-full border border-white/20 bg-black/75 px-3.5 py-1.5 text-[11px] font-bold text-white shadow-lg backdrop-blur-md">
            {speedHold.locked
              ? "🔒 Đã khoá 2x · Giữ kéo lên để mở"
              : speedHold.hint === "unlock"
                ? "Đã mở khoá 1x"
                : "» Tua nhanh 2x · Kéo xuống để khoá"}
          </div>
        )}
        {/* Anh preview clip truoc do (chi anh poster, khong tai video cho den khi tha tay) */}
        <div
          ref={prevPreviewRef}
          aria-hidden="true"
          style={{ transform: "translate3d(0, -100%, 0)", opacity: 0 }}
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black will-change-transform"
        >
          {prevReelPoster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={prevReelPoster}
              alt=""
              className="h-full w-full object-contain opacity-95"
            />
          ) : (
            prevReel && (
              <div className="px-6 text-center text-sm font-semibold text-white/80">
                {prevReel.title}
              </div>
            )
          )}
        </div>

        {/* Anh preview clip ke tiep (chi anh poster, khi tha tay moi chuyen video) */}
        <div
          ref={nextPreviewRef}
          aria-hidden="true"
          style={{ transform: "translate3d(0, 100%, 0)", opacity: 0 }}
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black will-change-transform"
        >
          {nextReelPoster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={nextReelPoster}
              alt=""
              className="h-full w-full object-contain opacity-95"
            />
          ) : (
            nextReel && (
              <div className="px-6 text-center text-sm font-semibold text-white/80">
                {nextReel.title}
              </div>
            )
          )}
        </div>

        {/* Lop hien tai bam sat 1:1 theo ngon tay / chuot */}
        <div
          ref={dragCurrentRef}
          style={{ transform: "translate3d(0, 0, 0)" }}
          className="relative z-10 h-full w-full will-change-transform"
        >
        {/* Header thoat ve trang /phim18 va dem so clip */}
        <header
          data-reel-no-swipe="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-3 pb-6 pt-[max(0.75rem,env(safe-area-inset-top))]"
        >
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleBack}
              data-reel-no-swipe="true"
              aria-label="Quay lại Phim 18+"
              className="motion-btn grid size-10 cursor-pointer place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/80"
            >
              <ArrowLeft className="size-5" />
            </button>
            <span className="motion-pop-in rounded-full bg-black/55 px-2.5 py-1 font-mono text-[11px] font-semibold text-white/90 backdrop-blur-sm md:hidden">
              {activeIndex + 1}/{reels.length}
              {loadingMore ? "…" : nextCursor ? "+" : ""}
            </span>
          </div>
          <div className="pointer-events-auto flex items-center gap-1.5 md:hidden">
            <button
              type="button"
              data-reel-no-swipe="true"
              aria-label="Tìm kiếm VuaPhimX"
              onClick={() => window.dispatchEvent(new Event("rapphim:open-adult-search"))}
              className="motion-btn inline-flex h-8 items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2.5 text-[11px] font-semibold text-white backdrop-blur-md"
            >
              <Search className="size-3.5 text-brand" />
              <span>Tìm</span>
            </button>
            <button
              type="button"
              data-reel-no-swipe="true"
              aria-label="Thoát nhanh"
              onClick={() => window.dispatchEvent(new Event("rapphim:adult-quick-exit"))}
              className="motion-btn inline-flex h-8 items-center gap-1 rounded-full bg-rose-600/90 px-2.5 text-[11px] font-bold text-white backdrop-blur-md hover:bg-rose-500"
            >
              <LogOut className="size-3.5" />
              <span>Thoát</span>
            </button>
          </div>
        </header>

        {/* Cua so 3 clip (truoc / hien tai / ke tiep) giu san Hls + frame da giai ma de vuot la phat ngay */}
        <div
          ref={videoStageRef}
          style={{ touchAction: "pan-x" }}
          className="relative h-full w-full"
        >
          {reels.map((item, idx) => {
            if (Math.abs(idx - activeIndex) > 1) return null;
            const isActive = idx === activeIndex;
            const isNext = idx === activeIndex + 1;
            return (
              <div
                key={String(item.id)}
                className={`absolute inset-0 h-full w-full ${
                  isActive ? "z-10 opacity-100 pointer-events-auto" : "z-0 opacity-0 pointer-events-none"
                }`}
                aria-hidden={!isActive}
              >
                <ReelSlidePlayer
                  video={item}
                  active={isActive}
                  prefetch={isNext}
                  muted={muted}
                />
              </div>
            );
          })}
        </div>

        {/* Lop thong tin phia duoi va nut dieu khien ben phai */}
        {activeReel && (
          <>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black/95 via-black/50 to-transparent" />
            <div
              data-reel-no-swipe="true"
              className="motion-fade-up absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-16 z-10 space-y-2 md:bottom-4"
            >
              {activeUploaderChannelKey ? (
                <Link
                  href={`/phim18/kenh/${encodeURIComponent(activeUploaderChannelKey)}`}
                  data-reel-no-swipe="true"
                  onClick={() => runtime?.triggerAdSlot("short_07")}
                  className="motion-btn group inline-flex max-w-full items-center gap-2.5 rounded-full py-0.5 pr-2 hover:bg-white/10"
                >
                  <AvatarWithFrame
                    src={rewriteAdultProxyUrl(activeReel.uploaderAvatarUrl) || null}
                    alt={activeUploaderDisplayName}
                    fallbackText={activeUploaderDisplayName}
                    size={36}
                    circleClassName="ring-white/40"
                  />
                  <span className="min-w-0 leading-tight">
                    <span className="flex items-center gap-1">
                      <span
                        className={`truncate text-xs group-hover:underline ${
                          activeUploaderTierClass || "font-bold text-white"
                        }`}
                      >
                        {activeUploaderDisplayName}
                      </span>
                      {activeReel.trustedUploader === true && (
                        <BadgeCheck
                          className="size-3.5 shrink-0 text-sky-400"
                          aria-label="Đã xác thực"
                        />
                      )}
                      {activeUploaderRankBadge && (
                        <span className="shrink-0 rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-white/90">
                          {activeUploaderRankBadge}
                        </span>
                      )}
                    </span>
                    {activeUploaderHandle && (
                      <span className="block truncate text-[11px] font-medium text-white/80">
                        @{activeUploaderHandle}
                      </span>
                    )}
                  </span>
                </Link>
              ) : (
                <div className="inline-flex max-w-full items-center gap-2.5">
                  <AvatarWithFrame
                    src={rewriteAdultProxyUrl(activeReel.uploaderAvatarUrl) || null}
                    alt={activeUploaderDisplayName}
                    fallbackText={activeUploaderDisplayName}
                    size={36}
                    circleClassName="ring-white/30"
                  />
                  <span className="flex min-w-0 items-center gap-1">
                    <span
                      className={`truncate text-xs ${
                        activeUploaderTierClass || "font-bold text-white"
                      }`}
                    >
                      {activeUploaderDisplayName}
                    </span>
                    {activeReel.trustedUploader === true && (
                      <BadgeCheck
                        className="size-3.5 shrink-0 text-sky-400"
                        aria-label="Đã xác thực"
                      />
                    )}
                    {activeUploaderRankBadge && (
                      <span className="shrink-0 rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-bold text-white/90">
                        {activeUploaderRankBadge}
                      </span>
                    )}
                  </span>
                </div>
              )}
              <h1 className="line-clamp-2 text-sm font-bold text-white">{activeReel.title}</h1>
            </div>

            <div
              data-reel-no-swipe="true"
              className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] right-3 z-10 flex flex-col items-center gap-3 md:bottom-4"
            >
              <button
                type="button"
                data-reel-no-swipe="true"
                aria-label={muted ? "Bật âm thanh" : "Tắt âm thanh"}
                onClick={() => setMuted((m) => !m)}
                className="motion-btn grid size-11 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm hover:bg-black"
              >
                {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
              </button>

              <button
                type="button"
                data-reel-no-swipe="true"
                aria-label="Thích"
                onClick={() => {
                  runtime?.triggerAdSlot("short_03");
                  void handleToggleReaction("like");
                }}
                className={`motion-btn flex flex-col items-center gap-0.5 text-[10px] font-bold ${
                  activeReel.isLiked ? "text-rose-400" : "text-white"
                }`}
              >
                <span className="grid size-11 place-items-center rounded-full bg-black/65 backdrop-blur-sm">
                  <Heart className="size-4" />
                </span>
                <span>{activeReel.likeCount ?? 0}</span>
              </button>

              <button
                type="button"
                data-reel-no-swipe="true"
                aria-label="Lưu Reels"
                onClick={() => {
                  runtime?.triggerAdSlot("short_04");
                  void handleToggleReaction("favorite");
                }}
                className={`motion-btn flex flex-col items-center gap-0.5 text-[10px] font-bold ${
                  activeReel.isFavorited ? "text-amber-300" : "text-white"
                }`}
              >
                <span className="grid size-11 place-items-center rounded-full bg-black/65 backdrop-blur-sm">
                  <Bookmark className="size-4" />
                </span>
                <span>Lưu</span>
              </button>

              <button
                type="button"
                data-reel-no-swipe="true"
                aria-label="Bình luận"
                onClick={() => {
                  runtime?.triggerAdSlot("short_05");
                  setCommentOpen((prev) => !prev);
                }}
                className="motion-btn flex flex-col items-center gap-0.5 text-[10px] font-bold text-white"
              >
                <span className="grid size-11 place-items-center rounded-full bg-black/65 backdrop-blur-sm">
                  <MessageCircle className="size-4" />
                </span>
                <span>{activeReel.commentCount ?? comments.length}</span>
              </button>
              <button
                type="button"
                data-reel-no-swipe="true"
                aria-label="Chia sẻ Reels"
                onClick={() => {
                  runtime?.triggerAdSlot("short_06");
                  setShareOpen(true);
                }}
                className="motion-btn flex flex-col items-center gap-0.5 text-[10px] font-bold text-white"
              >
                <span className="grid size-11 place-items-center rounded-full bg-black/65 backdrop-blur-sm">
                  <Send className="size-4" />
                </span>
                <span>Chia sẻ</span>
              </button>
            </div>
          </>
        )}
        </div>
        {(activeIndex === 2 || activeIndex === 5 || activeIndex === 9) && (
          <div className="pointer-events-none absolute inset-x-3 bottom-24 z-20 flex justify-center [&>*]:pointer-events-auto">
            <PlacementSlot placement="short_08" />
          </div>
        )}
      </div>

      {/* Nut chuyen Reels tren desktop */}
      <div className="hidden items-center gap-2 md:flex md:flex-col">
        <button
          type="button"
          disabled={activeIndex <= 0}
          onClick={goPrev}
          aria-label="Reels trước"
          className="motion-btn grid size-10 place-items-center rounded-full border border-border bg-surface text-fg hover:border-sky-400/50 hover:bg-surface-hover disabled:opacity-35"
        >
          <ChevronUp className="size-5" />
        </button>
        <span className="font-mono text-xs text-muted">
          {activeIndex + 1}/{reels.length}
          {loadingMore ? "…" : nextCursor ? "+" : ""}
        </span>
        <button
          type="button"
          disabled={activeIndex >= reels.length - 1}
          onClick={goNext}
          aria-label="Reels tiếp theo"
          className="motion-btn grid size-10 place-items-center rounded-full border border-border bg-surface text-fg hover:border-sky-400/50 hover:bg-surface-hover disabled:opacity-35"
        >
          <ChevronDown className="size-5" />
        </button>
      </div>

      {commentOpen && activeReel && (
        <>
          <button
            type="button"
            data-reel-no-swipe="true"
            aria-label="Đóng bình luận"
            onClick={() => setCommentOpen(false)}
            className="fixed inset-0 z-[75] bg-black/55 backdrop-blur-[1px] md:hidden"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Bình luận Reels"
            data-reel-no-swipe="true"
            className="motion-pop-in fixed inset-x-0 bottom-0 z-[80] flex max-h-[70dvh] w-full flex-col rounded-t-2xl border-t border-border bg-surface/95 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-xl md:static md:inset-auto md:z-auto md:h-[420px] md:max-h-none md:max-w-sm md:rounded-3xl md:border md:pb-4"
          >
            <div className="mx-auto mb-2.5 h-1 w-10 shrink-0 rounded-full bg-white/25 md:hidden" />
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-fg">
                Bình luận Reels
              </h2>
              <button
                type="button"
                data-reel-no-swipe="true"
                onClick={() => setCommentOpen(false)}
                className="motion-btn text-xs text-muted hover:text-fg"
              >
                Đóng
              </button>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
              {comments.length === 0 ? (
                <p className="text-xs text-muted">Chưa có bình luận nào.</p>
              ) : (
                comments.map((c) => (
                  <div key={String(c.id)} className="rounded-xl border border-border bg-canvas/70 p-2.5">
                    <p className={`text-[11px] ${resolveNameTierClass(c.nameTier) || "font-semibold text-fg"}`}>
                      {c.userName}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">{c.content}</p>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handlePostComment} className="mt-3 flex gap-2">
              <input
                type="text"
                value={commentInput}
                onChange={(e) => setCommentInput(e.target.value)}
                placeholder="Viết bình luận..."
                className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              />
              <button
                type="submit"
                aria-label="Gửi bình luận"
                disabled={commentBusy || !commentInput.trim()}
                className="motion-btn grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 text-white disabled:opacity-50"
              >
                <Send className="size-3.5" />
              </button>
            </form>
          </aside>
        </>
      )}
      <ShareModal
        open={shareOpen}
        url={typeof window !== "undefined" ? window.location.href : ""}
        title={activeReel?.title || "Reels 18+"}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}

function ReelSlidePlayer({
  video,
  active,
  prefetch,
  muted,
}: {
  video: AdultVideoItem;
  active: boolean;
  prefetch: boolean;
  muted: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const activeRef = useRef(active);
  const [streamUrl, setStreamUrl] = useState<string>(
    () => getCachedAdultStreamUrl(video.slug) || video.hlsMasterUrl || "",
  );
  const hasStreamRef = useRef(Boolean(streamUrl));
  const [frameReady, setFrameReady] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const posterSrc = rewriteAdultProxyUrl(video.posterUrl || video.thumbUrl || "") || "";

  useEffect(() => {
    hasStreamRef.current = Boolean(streamUrl);
  }, [streamUrl]);

  const [prevActive, setPrevActive] = useState(active);
  if (prevActive !== active) {
    setPrevActive(active);
    if (!active) setUserPaused(false);
  }

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    if (!active && !prefetch) return;
    if (retryNonce === 0 && getCachedAdultStreamUrl(video.slug)) return;
    let cancelled = false;
    void getAdultPlaybackOnly(video.slug)
      .then((res) => {
        if (!res.streamUrl) return;
        cacheAdultStreamUrl(video.slug, res.streamUrl);
        if (!cancelled) {
          setPlaybackError(false);
          setStreamUrl(res.streamUrl);
        }
      })
      .catch(() => {
        if (!cancelled && !hasStreamRef.current) {
          setPlaybackError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, prefetch, retryNonce, video.slug]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !streamUrl) return;
    let cancelled = false;
    let hlsRetries = 0;
    setPlaybackError(false);
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (isHlsStreamUrl(streamUrl)) {
      if (el.canPlayType("application/vnd.apple.mpegurl") !== "") {
        el.src = streamUrl;
      } else {
        void loadHlsConstructor()
          .then((Hls) => {
            if (cancelled) return;
            if (Hls.isSupported()) {
              const hls = new Hls({
                enableWorker: true,
                startFragPrefetch: true,
                maxBufferLength: activeRef.current ? 15 : 5,
                maxMaxBufferLength: activeRef.current ? 30 : 8,
                backBufferLength: 10,
                lowLatencyMode: false,
              });
              hlsRef.current = hls;
              hls.on(Hls.Events.MANIFEST_PARSED, () => {
                if (cancelled) return;
                setPlaybackError(false);
                if (activeRef.current) {
                  void el.play().catch(() => undefined);
                }
              });
              hls.on(Hls.Events.ERROR, (_event, data) => {
                if (cancelled || !data?.fatal) return;
                if (hlsRetries < 2) {
                  hlsRetries += 1;
                  if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                    hls.startLoad();
                    return;
                  }
                  if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                    hls.recoverMediaError();
                    return;
                  }
                }
                setPlaybackError(true);
              });
              hls.attachMedia(el);
              hls.loadSource(streamUrl);
            } else {
              el.src = streamUrl;
            }
          })
          .catch(() => {
            if (!cancelled) {
              el.src = streamUrl;
            }
          });
      }
    } else {
      el.src = streamUrl;
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      el.pause();
      el.removeAttribute("src");
      el.load();
    };
  }, [retryNonce, streamUrl]);

  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls) return;
    hls.config.maxBufferLength = active ? 15 : 5;
    hls.config.maxMaxBufferLength = active ? 30 : 8;
  }, [active]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = muted;
    if (active) {
      if (!userPaused) {
        void el.play().catch(() => undefined);
      }
    } else {
      el.pause();
      if (el.currentTime > 0) el.currentTime = 0;
    }
  }, [active, muted, streamUrl, userPaused]);

  const reelRuntime = useOptionalSiteRuntime();
  const handleTogglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || !active || playbackError) return;
    if (el.paused) {
      setUserPaused(false);
      void el.play().catch(() => undefined);
    } else {
      setUserPaused(true);
      reelRuntime?.triggerAdSlot("short_02");
      el.pause();
    }
  }, [active, playbackError, reelRuntime]);

  const handleRetry = useCallback(() => {
    adultStreamUrlCache.delete(video.slug);
    setPlaybackError(false);
    setUserPaused(false);
    setRetryNonce((n) => n + 1);
  }, [video.slug]);

  return (
    <div className="relative h-full w-full bg-black">
      {posterSrc && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={posterSrc}
          alt=""
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 h-full w-full bg-black object-contain transition-opacity duration-200 ${
            frameReady ? "opacity-0" : "opacity-100"
          }`}
        />
      )}
      <video
        ref={videoRef}
        data-reel-active={active ? "true" : "false"}
        poster={posterSrc || undefined}
        preload={active || prefetch ? "auto" : "metadata"}
        loop
        playsInline
        muted={muted}
        onClick={handleTogglePlay}
        onLoadedMetadata={() => {
          if (activeRef.current && videoRef.current && !userPaused) {
            void videoRef.current.play().catch(() => undefined);
          }
        }}
        onLoadedData={() => {
          setFrameReady(true);
          setPlaybackError(false);
        }}
        onCanPlay={() => {
          setFrameReady(true);
          setPlaybackError(false);
          if (activeRef.current && videoRef.current && !userPaused) {
            void videoRef.current.play().catch(() => undefined);
          }
        }}
        onError={() => {
          if (streamUrl) setPlaybackError(true);
        }}
        className="h-full w-full bg-black object-contain"
      />
      {userPaused && active && !playbackError && (
        <button
          type="button"
          data-reel-no-swipe="true"
          aria-label="Phát tiếp"
          onClick={handleTogglePlay}
          className="absolute left-1/2 top-1/2 z-20 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75"
        >
          <Play className="ml-0.5 size-7 fill-current" />
        </button>
      )}
      {playbackError && active && (
        <div
          data-reel-no-swipe="true"
          className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/75 px-6 text-center backdrop-blur-xs"
        >
          <p className="text-sm font-semibold text-white">Không phát được Reels này.</p>
          <button
            type="button"
            data-reel-no-swipe="true"
            onClick={handleRetry}
            className="motion-btn inline-flex h-10 items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg hover:brightness-110"
          >
            <RotateCw className="size-3.5" />
            <span>Thử lại</span>
          </button>
        </div>
      )}
    </div>
  );
}
