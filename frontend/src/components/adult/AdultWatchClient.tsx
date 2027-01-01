"use client";

import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  Check,
  Flag,
  Lightbulb,
  LightbulbOff,
  Lock,
  RotateCw,
  Send,
  Share2,
  ThumbsDown,
  ThumbsUp,
  UserCheck,
  UserPlus,
  Video,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { formatDurationClock } from "@/components/adult/AdultVideoCard";
import { PlacementSlot } from "@/components/ads/PlacementSlot";
import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import { ShareModal } from "@/components/ui/ShareModal";
import { UserActionPopover } from "@/components/ui/UserActionPopover";
import { AdblockNotice } from "@/components/watch/AdblockNotice";
import { CardPreviewVideo } from "@/components/movie/CardPreviewVideo";
import { VideoPlayer } from "@/components/watch/VideoPlayer";
import {
  AdultApiError,
  getAdultChannel,
  getAdultPlaybackStream,
  listAdultComments,
  normalizeAdultVideoItem,
  postAdultComment,
  rewriteAdultProxyUrl,
  sendAdultHeartbeat,
  submitAdultReport,
  toggleAdultChannelSubscribe,
  toggleAdultReaction,
} from "@/lib/adult-api";
import type { AdultComment, AdultPlaybackData, AdultVideoItem } from "@/lib/adult-types";
import type { Chapter } from "@/lib/library";
import { resolveNameTierClass, resolveRankBadgeLabel } from "@/lib/name-tier";
import type { AdultPublicSeoDetail } from "@/lib/seo";
import type { Subtitle } from "@/lib/types";

const NO_CHAPTERS: Chapter[] = [];
const NO_SUBTITLES: Subtitle[] = [];

const REPORT_REASONS = [
  { code: "csam_minor", label: "Nghi vấn người chưa đủ 18 tuổi" },
  { code: "non_consensual", label: "Quay lén / Phát tán không đồng thuận" },
  { code: "dmca_copyright", label: "Vi phạm bản quyền (DMCA)" },
  { code: "broken_stream", label: "Lỗi phát video / Âm thanh" },
  { code: "other", label: "Vi phạm quy định khác" },
] as const;

const ACTION_PILL_BASE =
  "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-xs font-medium transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] motion-reduce:transition-none";

const ACTION_PILL_IDLE =
  "border-border bg-chip text-fg hover:border-brand/40 hover:bg-chip-hover";

function resolveQualityBadge(video: AdultVideoItem): string | null {
  if (video.height >= 2160) return "4K";
  if (video.height >= 1080) return "FHD";
  if (video.height >= 720) return "HD";
  return null;
}

function formatCompactViews(count: number): string {
  const safe = Math.max(0, Math.floor(count || 0));
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(safe >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(safe >= 10_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  }
  return safe.toLocaleString("vi-VN");
}

function AdultRelatedVideoCard({ video }: { video: AdultVideoItem }) {
  const watchHref =
    video.type === "REELS"
      ? `/phim18/clip-ngan?slug=${encodeURIComponent(video.slug)}`
      : `/phim18/xem/${encodeURIComponent(video.slug)}`;
  const poster = video.thumbUrl || video.posterUrl || "";
  const previewUrl = video.previewUrl || video.previewWebmUrl || "";
  const durationLabel = video.durationSec > 0 ? formatDurationClock(video.durationSec) : null;
  const qualityBadge = resolveQualityBadge(video);
  const uploaderLabel =
    video.uploaderName?.trim() || (video.uploaderHandle ? `@${video.uploaderHandle}` : "Thành viên");

  return (
    <Link
      href={watchHref}
      prefetch={false}
      className="group flex gap-2.5 rounded-md border border-border bg-surface/70 p-2 transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/50 hover:bg-surface-hover active:scale-[0.98] motion-reduce:transition-none"
    >
      <div className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-sm border border-border/60 bg-black sm:w-40 lg:w-36 xl:w-40">
        <CardPreviewVideo
          previewUrl={previewUrl || null}
          previewWebmUrl={video.previewWebmUrl || null}
          posterUrl={poster}
          alt={video.title}
          disabled={!previewUrl}
          desktopEnabled={Boolean(previewUrl)}
          mobileMode="longpress"
          muted
          keepPlayingOnScroll
          className="h-full w-full"
        >
          {poster ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={poster}
                alt=""
                aria-hidden="true"
                loading="lazy"
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-45 blur-md"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={poster}
                alt={video.title}
                loading="lazy"
                className="relative z-[1] h-full w-full object-contain transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03]"
              />
            </>
          ) : (
            <div className="grid h-full w-full place-items-center bg-surface text-muted">
              <Video className="size-5 opacity-60" />
            </div>
          )}
          {qualityBadge && (
            <span className="pointer-events-none absolute right-1.5 top-1.5 z-[2] rounded bg-black/80 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
              {qualityBadge}
            </span>
          )}
          {durationLabel && (
            <span className="pointer-events-none absolute bottom-1.5 right-1.5 z-[2] rounded bg-black/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-white">
              {durationLabel}
            </span>
          )}
        </CardPreviewVideo>
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
        <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-fg transition-colors duration-150 group-hover:text-brand">
          {video.title}
        </h3>
        <div className="mt-1.5 space-y-0.5 text-[11px] text-muted">
          <p className="truncate">{uploaderLabel}</p>
          <p className="tabular-nums">{formatCompactViews(video.viewCount ?? 0)} lượt xem</p>
        </div>
      </div>
    </Link>
  );
}

function AdultWatchPageSkeleton() {
  return (
    <div className="mx-auto max-w-[1440px]">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-4">
          <div className="aspect-video max-h-[72vh] w-full animate-pulse rounded-2xl border border-border bg-skeleton" />
          <div className="h-32 animate-pulse rounded-2xl border border-border bg-skeleton" />
          <div className="h-44 animate-pulse rounded-2xl border border-border bg-skeleton" />
        </div>
        <div className="space-y-2.5">
          <div className="h-5 w-32 animate-pulse rounded-md bg-skeleton" />
          <div className="h-24 animate-pulse rounded-xl border border-border bg-skeleton" />
          <div className="h-24 animate-pulse rounded-xl border border-border bg-skeleton" />
          <div className="h-24 animate-pulse rounded-xl border border-border bg-skeleton" />
        </div>
      </div>
    </div>
  );
}

const RELATED_PAGE_SIZE = 12;

interface RelatedVideosResponse {
  success?: boolean;
  data?: {
    items?: Array<Parameters<typeof normalizeAdultVideoItem>[0]>;
    nextCursor?: string | null;
    hasMore?: boolean;
    total?: number;
  } | Array<Parameters<typeof normalizeAdultVideoItem>[0]>;
  items?: Array<Parameters<typeof normalizeAdultVideoItem>[0]>;
  nextCursor?: string | null;
  hasMore?: boolean;
  total?: number;
}

function parseRelatedPayload(
  json: RelatedVideosResponse | null,
  currentSlug: string,
): {
  items: AdultVideoItem[];
  nextCursor: string | null;
  hasMore: boolean;
  total: number | null;
} {
  const payload = json?.data ?? json;
  const rawItems = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : [];
  const items = rawItems
    .map(normalizeAdultVideoItem)
    .filter((item) => item.slug && item.slug !== currentSlug);
  const nextCursor =
    !Array.isArray(payload) && typeof payload?.nextCursor === "string" && payload.nextCursor.trim()
      ? payload.nextCursor.trim()
      : null;
  const explicitHasMore = !Array.isArray(payload) ? payload?.hasMore : undefined;
  const hasMore =
    typeof explicitHasMore === "boolean"
      ? explicitHasMore && Boolean(nextCursor)
      : Boolean(nextCursor && rawItems.length >= RELATED_PAGE_SIZE);
  const rawTotal = !Array.isArray(payload) ? payload?.total : json?.total;
  const total =
    typeof rawTotal === "number" && Number.isFinite(rawTotal) && rawTotal >= 0
      ? Math.floor(rawTotal)
      : null;
  return { items, nextCursor, hasMore, total };
}

export function AdultWatchClient({ seoFallback }: { seoFallback?: AdultPublicSeoDetail | null }) {
  return (
    <Suspense fallback={<AdultWatchPageSkeleton />}>
      <AdultWatchKeyed seoFallback={seoFallback} />
    </Suspense>
  );
}

function AdultWatchKeyed({ seoFallback }: { seoFallback?: AdultPublicSeoDetail | null }) {
  const params = useParams<{ slug: string }>();
  const slug = decodeURIComponent(params?.slug ?? "");
  return <AdultWatchContent key={slug} slug={slug} seoFallback={seoFallback} />;
}

function AdultWatchContent({
  slug,
  seoFallback,
}: {
  slug: string;
  seoFallback?: AdultPublicSeoDetail | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const epParam = searchParams.get("ep")?.trim() || "";

  const handleBack = useCallback(() => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/phim18");
    }
  }, [router]);

  const [playback, setPlayback] = useState<AdultPlaybackData | null>(null);
  const [comments, setComments] = useState<AdultComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [episodeSwitching, setEpisodeSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [playerStartAt, setPlayerStartAt] = useState(0);
  const [theater, setTheater] = useState(false);
  const [lightsOut, setLightsOut] = useState(false);
  const [detectedVertical, setDetectedVertical] = useState<boolean | null>(null);

  const [liked, setLiked] = useState(false);
  const [disliked, setDisliked] = useState(false);
  const [favorited, setFavorited] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [dislikeCount, setDislikeCount] = useState(0);
  const [subscribed, setSubscribed] = useState(false);
  const [subBusy, setSubBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const [commentText, setCommentText] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0].code);
  const [reportDetail, setReportDetail] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportNotice, setReportNotice] = useState<string | null>(null);

  const [relatedVideos, setRelatedVideos] = useState<AdultVideoItem[]>([]);
  const [relatedCursor, setRelatedCursor] = useState<string | null>(null);
  const [relatedHasMore, setRelatedHasMore] = useState(false);
  const [relatedTotal, setRelatedTotal] = useState<number | null>(null);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [relatedError, setRelatedError] = useState<string | null>(null);
  const [isDesktopViewport, setIsDesktopViewport] = useState(false);

  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const lastHeartbeatAtRef = useRef(0);
  const resumeAtRef = useRef(0);
  const resumePlayAfterRefreshRef = useRef(false);
  const streamUrlRef = useRef("");
  const shareTimerRef = useRef<number | null>(null);
  const relatedScrollRootRef = useRef<HTMLDivElement | null>(null);
  const relatedSentinelRef = useRef<HTMLDivElement | null>(null);
  const relatedInFlightRef = useRef(false);
  const relatedIdsRef = useRef<Set<string>>(new Set());
  const relatedModeRef = useRef<"related" | "catalog">("related");
  const relatedVideoTypeRef = useRef<string>("");
  const relatedLoadedForSlugRef = useRef<string>("");

  const activeStreamUrl = playback?.streamUrl || playback?.video?.hlsMasterUrl || "";
  const isSignedStream =
    activeStreamUrl.includes("/api/adult/stream/") ||
    activeStreamUrl.includes("/api/v1/adult/stream/");
  const playerSourceKind: "hls" | "file" =
    activeStreamUrl.includes(".m3u8") ||
    activeStreamUrl.includes("/api/adult/stream/") ||
    activeStreamUrl.includes("/api/v1/adult/stream/")
      ? "hls"
      : "file";

  const toggleTheater = useCallback(() => setTheater((prev) => !prev), []);
  const toggleLightsOut = useCallback(() => setLightsOut((prev) => !prev), []);
  const handleVideoDimensions = useCallback((width: number, height: number) => {
    if (width > 0 && height > 0) {
      setDetectedVertical(height > width);
    }
  }, []);

  useEffect(() => {
    streamUrlRef.current = activeStreamUrl;
  }, [activeStreamUrl]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const syncViewport = () => setIsDesktopViewport(mq.matches);
    syncViewport();
    mq.addEventListener("change", syncViewport);
    return () => mq.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    if (!lightsOut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLightsOut(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightsOut]);

  useEffect(() => {
    return () => {
      if (shareTimerRef.current !== null) {
        window.clearTimeout(shareTimerRef.current);
      }
    };
  }, []);

  const fetchCatalogFallbackPage = useCallback(
    async (cursor: string | null) => {
      const sp = new URLSearchParams();
      if (relatedVideoTypeRef.current) sp.set("type", relatedVideoTypeRef.current);
      sp.set("sort", "new");
      if (cursor) sp.set("cursor", cursor);
      sp.set("limit", String(RELATED_PAGE_SIZE));
      const res = await fetch(`/api/adult/videos?${sp.toString()}`, {
        cache: "no-store",
        credentials: "include",
      });
      const json = (await res.json().catch(() => null)) as RelatedVideosResponse | null;
      if (!res.ok || json?.success === false) {
        throw new Error("catalog_fallback_failed");
      }
      return parseRelatedPayload(json, slug);
    },
    [slug],
  );

  const loadRelatedPage = useCallback(
    async (cursor: string | null, isFirstPage: boolean) => {
      if (!slug || relatedInFlightRef.current) return;
      relatedInFlightRef.current = true;
      setRelatedLoading(true);
      setRelatedError(null);
      try {
        let parsed: ReturnType<typeof parseRelatedPayload>;

        if (!isFirstPage && relatedModeRef.current === "catalog") {
          parsed = await fetchCatalogFallbackPage(cursor);
        } else {
          try {
            const sp = new URLSearchParams();
            if (cursor) sp.set("cursor", cursor);
            sp.set("limit", String(RELATED_PAGE_SIZE));
            const res = await fetch(
              `/api/adult/videos/${encodeURIComponent(slug)}/related?${sp.toString()}`,
              { cache: "no-store", credentials: "include" },
            );
            const json = (await res.json().catch(() => null)) as RelatedVideosResponse | null;
            if (!res.ok || json?.success === false) {
              throw new Error("related_fetch_failed");
            }
            parsed = parseRelatedPayload(json, slug);
            if (isFirstPage && parsed.items.length === 0) {
              relatedModeRef.current = "catalog";
              parsed = await fetchCatalogFallbackPage(null);
            } else if (isFirstPage) {
              relatedModeRef.current = "related";
            }
          } catch (relatedErr) {
            if (!isFirstPage) throw relatedErr;
            // Fallback phan trang qua /api/adult/videos de van cuon vo tan duoc.
            relatedModeRef.current = "catalog";
            parsed = await fetchCatalogFallbackPage(null);
          }
        }

        // Tinh truoc danh sach moi de khong phu thuoc thoi diem React goi updater.
        const seenIds = isFirstPage ? new Set<string>() : new Set(relatedIdsRef.current);
        const uniqueIncoming: AdultVideoItem[] = [];
        for (const item of parsed.items) {
          const key = String(item.id);
          if (seenIds.has(key)) continue;
          seenIds.add(key);
          uniqueIncoming.push(item);
        }
        relatedIdsRef.current = seenIds;
        setRelatedVideos((prev) => (isFirstPage ? uniqueIncoming : [...prev, ...uniqueIncoming]));
        setRelatedCursor(parsed.nextCursor);
        if (parsed.total !== null) {
          setRelatedTotal(parsed.total);
        } else if (isFirstPage) {
          setRelatedTotal(null);
        }
        setRelatedHasMore(parsed.hasMore && (isFirstPage || uniqueIncoming.length > 0));
      } catch {
        // Khong xoa danh sach cu va khong khoa relatedHasMore=false khi loi tam thoi.
        setRelatedError("Không tải được thêm video đề xuất.");
        setRelatedHasMore(true);
      } finally {
        relatedInFlightRef.current = false;
        setRelatedLoading(false);
      }
    },
    [fetchCatalogFallbackPage, slug],
  );

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    async function init() {
      try {
        const [pb, cmts] = await Promise.all([
          getAdultPlaybackStream(slug, epParam || undefined),
          listAdultComments(slug).catch(() => []),
        ]);
        if (cancelled) return;
        const startPos = pb.progressSec ?? pb.video?.progressSec ?? 0;
        resumeAtRef.current = startPos;
        setPlayerStartAt(startPos > 3 ? startPos : 0);
        relatedVideoTypeRef.current = pb.video.type || "";
        setPlayback(pb);
        setPlaybackError(null);
        setLiked(Boolean(pb.liked ?? pb.video.isLiked));
        setDisliked(Boolean(pb.disliked ?? pb.video.isDisliked));
        setFavorited(Boolean(pb.favorited ?? pb.video.isFavorited));
        setLikeCount(pb.video.likeCount ?? 0);
        setDislikeCount(pb.video.dislikeCount ?? 0);
        setActionError(null);
        setCommentError(null);
        setComments(cmts);
        setError(null);
        setErrorCode(null);

        if (relatedLoadedForSlugRef.current !== pb.video.slug) {
          relatedLoadedForSlugRef.current = pb.video.slug;
          relatedModeRef.current = "related";
          void loadRelatedPage(null, true);
        }

        const channelKey = pb.video.uploaderHandle?.trim() || pb.video.uploaderUserId?.trim() || "";
        if (channelKey) {
          void getAdultChannel(channelKey)
            .then((ch) => {
              if (cancelled) return;
              const raw = ch as { isSubscribed?: boolean; subscribed?: boolean };
              const nextSub = raw.isSubscribed ?? raw.subscribed;
              if (typeof nextSub === "boolean") {
                setSubscribed(nextSub);
              }
            })
            .catch(() => undefined);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof AdultApiError ? err.message : "Không tải được luồng phát video 18+.",
          );
          setErrorCode(err instanceof AdultApiError ? err.code : null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
          setEpisodeSwitching(false);
        }
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [epParam, loadRelatedPage, slug]);

  useEffect(() => {
    const sentinel = relatedSentinelRef.current;
    if (!sentinel || !relatedHasMore || relatedLoading || relatedError || !relatedCursor) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadRelatedPage(relatedCursor, false);
        }
      },
      {
        root: isDesktopViewport ? relatedScrollRootRef.current : null,
        rootMargin: "200px 0px",
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [isDesktopViewport, loadRelatedPage, relatedCursor, relatedError, relatedHasMore, relatedLoading]);

  const flushHeartbeat = useCallback(
    (force = false) => {
      const video = videoElRef.current;
      if (!video || !slug) return;
      const now = Date.now();
      const prevAt = lastHeartbeatAtRef.current;
      if (!force && prevAt > 0 && now - prevAt < 15_000) return;
      const watchDeltaSec =
        prevAt > 0 ? Math.max(0, Math.min(30, Math.round((now - prevAt) / 1000))) : 0;
      lastHeartbeatAtRef.current = now;
      void sendAdultHeartbeat(slug, {
        progressSec: Math.floor(video.currentTime || 0),
        durationSec: Math.floor(video.duration || playback?.video?.durationSec || 0),
        watchDeltaSec,
      }).catch(() => undefined);
    },
    [playback?.video?.durationSec, slug],
  );

  const flushHeartbeatRef = useRef(flushHeartbeat);
  useEffect(() => {
    flushHeartbeatRef.current = flushHeartbeat;
  }, [flushHeartbeat]);

  const handlePlayerProgress = useCallback(() => {
    flushHeartbeatRef.current(false);
  }, []);

  const handleUnplayable = useCallback(() => {
    if (streamUrlRef.current) {
      const url = streamUrlRef.current;
      const isCrossOrigin = /^https?:\/\//i.test(url) && typeof window !== "undefined" && !url.startsWith(window.location.origin);
      setPlaybackError(
        isCrossOrigin
          ? "Không phát được nguồn video (có thể do lỗi CORS, tệp bị xóa 404 hoặc mạng chậm). Vui lòng thử lại."
          : "Luồng phát video tạm thời bị gián đoạn. Vui lòng thử lại.",
      );
    }
  }, []);

  const refreshSignedUrl = useCallback(async () => {
    if (!slug) return;
    try {
      const pb = await getAdultPlaybackStream(slug, epParam || undefined);
      if (!pb.streamUrl || pb.streamUrl === streamUrlRef.current) return;
      const video = videoElRef.current;
      if (video && Number.isFinite(video.currentTime) && video.currentTime > 1) {
        resumeAtRef.current = video.currentTime;
        setPlayerStartAt(video.currentTime);
      }
      resumePlayAfterRefreshRef.current = Boolean(video && !video.paused && !video.ended);
      // Chi cap nhat streamUrl khi URL ky thuc su doi de giu nguyen player & trang thai.
      setPlayback((prev) => (prev ? { ...prev, streamUrl: pb.streamUrl } : pb));
    } catch {
      // Bo qua loi gia han stream neu tab dang an.
    }
  }, [epParam, slug]);

  // Chi gia han dinh ky voi URL stream ky co thoi han, bo qua URL cong khai truc tiep.
  useEffect(() => {
    if (!isSignedStream) return;
    const timer = setInterval(() => {
      void refreshSignedUrl();
    }, 240_000);
    return () => clearInterval(timer);
  }, [isSignedStream, refreshSignedUrl]);

  // Dong bo su kien tu the <video> ben trong VideoPlayer de giu pause ad, heartbeat va resume sau refresh.
  useEffect(() => {
    const container = playerContainerRef.current;
    if (!container || !activeStreamUrl) return;

    let currentVideo: HTMLVideoElement | null = null;
    const onLoadedData = () => {
      setPlaybackError(null);
      if (resumePlayAfterRefreshRef.current && currentVideo) {
        resumePlayAfterRefreshRef.current = false;
        void currentVideo.play().catch(() => undefined);
      }
    };
    const onPlay = () => {
      // Da xu ly pause/play ad tap trung trong VideoPlayer.
    };
    const onPause = () => {
      flushHeartbeatRef.current(true);
    };
    const onEnded = () => {
      flushHeartbeatRef.current(true);
    };
    const onTimeUpdate = () => {
      flushHeartbeatRef.current(false);
    };
    const onError = () => {
      if (streamUrlRef.current) {
        setPlaybackError("Không phát được video. Vui lòng thử lại.");
      }
    };

    const detach = () => {
      if (!currentVideo) return;
      currentVideo.removeEventListener("loadeddata", onLoadedData);
      currentVideo.removeEventListener("play", onPlay);
      currentVideo.removeEventListener("pause", onPause);
      currentVideo.removeEventListener("ended", onEnded);
      currentVideo.removeEventListener("timeupdate", onTimeUpdate);
      currentVideo.removeEventListener("error", onError);
      currentVideo = null;
    };

    const attach = () => {
      const nextVideo = container.querySelector("video");
      if (nextVideo === currentVideo) return;
      detach();
      if (!nextVideo) return;
      currentVideo = nextVideo;
      videoElRef.current = nextVideo;
      nextVideo.addEventListener("loadeddata", onLoadedData);
      nextVideo.addEventListener("play", onPlay);
      nextVideo.addEventListener("pause", onPause);
      nextVideo.addEventListener("ended", onEnded);
      nextVideo.addEventListener("timeupdate", onTimeUpdate);
      nextVideo.addEventListener("error", onError);
    };

    attach();
    const observer = new MutationObserver(attach);
    observer.observe(container, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      detach();
    };
  }, [activeStreamUrl, reloadNonce]);

  const handleRetryPlayback = useCallback(() => {
    const video = videoElRef.current;
    if (video && Number.isFinite(video.currentTime) && video.currentTime > 1) {
      resumeAtRef.current = video.currentTime;
      setPlayerStartAt(video.currentTime);
    }
    setPlaybackError(null);
    if (isSignedStream) {
      void refreshSignedUrl();
    }
    setReloadNonce((n) => n + 1);
  }, [isSignedStream, refreshSignedUrl]);

  // VideoPlayer tu xu ly toan bo quang cao trinh phat (preroll/midroll/postroll/pause/corner).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushHeartbeatRef.current(true);
    };
    const onPageHide = () => flushHeartbeatRef.current(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      flushHeartbeatRef.current(true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    if (!reportOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setReportOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reportOpen]);

  const handleReaction = useCallback(
    async (action: "like" | "dislike" | "favorite") => {
      if (!slug) return;
      setActionError(null);
      try {
        const res = await toggleAdultReaction(slug, action);
        if (typeof res.liked === "boolean") setLiked(res.liked);
        if (typeof res.disliked === "boolean") setDisliked(res.disliked);
        if (typeof res.favorited === "boolean") setFavorited(res.favorited);
        if (typeof res.likeCount === "number") setLikeCount(res.likeCount);
        if (typeof res.dislikeCount === "number") setDislikeCount(res.dislikeCount);
      } catch (err) {
        setActionError(
          err instanceof AdultApiError
            ? err.message
            : "Không thực hiện được thao tác. Vui lòng thử lại.",
        );
      }
    },
    [slug],
  );

  const handleShare = useCallback(() => {
    setShareOpen(true);
    setShareCopied(false);
  }, []);

  const handlePostComment = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!slug || !commentText.trim() || commentBusy) return;
      setCommentBusy(true);
      setCommentError(null);
      try {
        const created = await postAdultComment(slug, commentText.trim());
        setComments((prev) => [created, ...prev]);
        setCommentText("");
      } catch (err) {
        setCommentError(
          err instanceof AdultApiError
            ? err.message
            : "Không gửi được bình luận. Vui lòng thử lại.",
        );
      } finally {
        setCommentBusy(false);
      }
    },
    [commentBusy, commentText, slug],
  );

  const reportVideoId = playback?.video?.id;
  const handleSubmitReport = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!reportVideoId || reportBusy) return;
      setReportBusy(true);
      try {
        await submitAdultReport({
          targetType: "video",
          targetId: String(reportVideoId),
          reasonCode: reportReason,
          detail: reportDetail.trim() || "Báo cáo từ trang xem video 18+",
        });
        setReportNotice("Đã gửi báo cáo tới bộ phận kiểm duyệt 18+.");
        setReportDetail("");
        setReportOpen(false);
      } catch (err) {
        setReportNotice(err instanceof AdultApiError ? err.message : "Không gửi được báo cáo.");
      } finally {
        setReportBusy(false);
      }
    },
    [reportBusy, reportDetail, reportReason, reportVideoId],
  );

  const episodes = playback?.video?.episodes ?? [];
  const activeEpisodeSlug = epParam || playback?.currentEpisodeSlug || episodes[0]?.slug || "";
  const activeEpisode = episodes.find((ep) => ep.slug === activeEpisodeSlug);

  const handleSelectEpisode = useCallback(
    (epSlug: string) => {
      if (!slug || !epSlug || epSlug === activeEpisodeSlug) return;
      setEpisodeSwitching(true);
      router.replace(
        `/phim18/xem/${encodeURIComponent(slug)}?ep=${encodeURIComponent(epSlug)}`,
        { scroll: false },
      );
    },
    [activeEpisodeSlug, router, slug],
  );

  if (loading) {
    return <AdultWatchPageSkeleton />;
  }

  if (error || !playback?.video) {
    if (errorCode === "AGE_18_REQUIRED") {
      return (
        <div className="mx-auto max-w-lg rounded-2xl border border-amber-500/40 bg-surface p-6 text-center shadow-2xl shadow-black/40">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl border border-amber-500/40 bg-amber-500/15 text-amber-400">
            <Lock className="size-6" />
          </span>
          <h1 className="mt-4 text-base font-bold text-fg">
            Video riêng tư · Yêu cầu tài khoản đủ 18 tuổi
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {error || "Video này chỉ cho phép thành viên đã đăng nhập và cập nhật ngày sinh đủ 18 tuổi xem."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <Link
              href="/phim18/tai-khoan"
              className="inline-flex h-10 items-center rounded-full bg-brand px-5 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-110 active:scale-[0.96] motion-reduce:transition-none"
            >
              Xác minh độ tuổi &gt;= 18 ngay
            </Link>
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-chip px-4 text-xs font-semibold text-fg transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-chip-hover active:scale-[0.96] motion-reduce:transition-none"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Quay lại</span>
            </button>
          </div>
        </div>
      );
    }
    if (seoFallback) {
      return (
        <article className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-border bg-surface p-6 shadow-xl shadow-black/25">
          <span className="inline-flex rounded-full border border-red-500/35 bg-red-500/15 px-2.5 py-0.5 text-[11px] font-bold text-red-400">
            18+ · {seoFallback.type === "HENTAI" ? "Hentai" : seoFallback.type === "REELS" ? "Reels" : "VuaPhimX"}
          </span>
          <h1 className="text-xl font-bold text-fg">{seoFallback.title}</h1>
          {seoFallback.description && (
            <p className="text-sm leading-relaxed text-muted">{seoFallback.description}</p>
          )}
          {seoFallback.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {seoFallback.tags.map((tag) => (
                <span key={tag} className="rounded-full border border-border bg-chip px-2.5 py-0.5 text-[11px] text-muted">
                  #{tag}
                </span>
              ))}
            </div>
          )}
          <div className="pt-2">
            <Link
              href={`/login?next=${encodeURIComponent(`/phim18/xem/${seoFallback.slug}`)}`}
              className="inline-flex h-10 items-center rounded-full bg-brand px-5 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-110 active:scale-[0.96] motion-reduce:transition-none"
            >
              Đăng nhập &amp; xác nhận đủ 18 tuổi để xem phim
            </Link>
          </div>
        </article>
      );
    }
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-red-500/35 bg-surface p-6 text-center shadow-xl shadow-black/25">
        <h1 className="text-base font-bold text-fg">Không phát được video</h1>
        <p className="mt-2 text-xs text-red-400">{error || "Video không tồn tại hoặc đã bị ẩn."}</p>
        <button
          type="button"
          onClick={handleBack}
          className="mt-4 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-110 active:scale-[0.96] motion-reduce:transition-none"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Quay lại</span>
        </button>
      </div>
    );
  }

  const video = playback.video;
  const videoBadgeMeta = video as typeof video & {
    uploaderVipActive?: boolean;
    uploaderCommunityRole?: string | null;
    vipActive?: boolean;
    communityRole?: string | null;
  };
  const uploaderVipActive = videoBadgeMeta.uploaderVipActive ?? videoBadgeMeta.vipActive;
  const uploaderCommunityRole =
    videoBadgeMeta.uploaderCommunityRole ?? videoBadgeMeta.communityRole;
  const uploaderFrameBadge = resolveAvatarBadge({
    vipActive: uploaderVipActive,
    communityRole: uploaderCommunityRole,
  });
  const tierClass = resolveNameTierClass(video.uploaderNameTier);
  const tierBadge = resolveRankBadgeLabel(video.uploaderNameTier);
  const uploaderChannelKey = video.uploaderHandle?.trim() || video.uploaderUserId?.trim() || "";
  const uploaderHandle = video.uploaderHandle?.trim() || "";
  const uploaderDisplayName =
    video.uploaderName?.trim() || (uploaderHandle ? `@${uploaderHandle}` : "Thành viên");
  const isVerticalVideo = Boolean(
    detectedVertical ??
      (video.type === "REELS" || (video.height > 0 && video.width > 0 && video.height > video.width)),
  );
  const relatedCountLabel =
    relatedTotal !== null ? Math.max(relatedTotal, relatedVideos.length) : relatedVideos.length;

  return (
    <div className={`mx-auto ${theater ? "max-w-[1600px]" : "max-w-[1440px]"}`}>
      {lightsOut && (
        <button
          type="button"
          aria-label="Bật đèn lại"
          onClick={toggleLightsOut}
          className="fixed inset-0 z-30 cursor-default bg-black/92 transition-opacity"
        />
      )}
      <div className="mb-3">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface/80 px-3 text-xs font-semibold text-fg transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-brand/50 hover:bg-surface-hover active:scale-[0.96] motion-reduce:transition-none"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Quay lại</span>
        </button>
      </div>
      {/* Bo cuc PC 2 cot dong bo voi trang xem phim chinh (theater mode mo rong full-width) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* Cot trai: Player + tap + thong tin kenh & hanh dong + mo ta + binh luan */}
        <div className={theater ? "contents" : "min-w-0 space-y-5"}>
          <div
            className={`min-w-0 ${theater ? "lg:col-span-2" : ""} ${
              isVerticalVideo ? "relative md:static" : "sticky top-0 md:static"
            } ${lightsOut ? "z-50 md:relative md:z-40" : "z-20"} ${
              theater ? "md:shadow-[0_0_0_100vmax_#000] md:[clip-path:inset(0_-100vmax)]" : ""
            } [&:has(.player-fs-active)]:!static [&:has(.player-fs-active)]:!z-[120] [&:has(.player-fs-active)]:![clip-path:none]`}
          >
            <div
              ref={playerContainerRef}
              className={`relative overflow-hidden border border-border bg-black shadow-2xl shadow-black/40 ${
                isVerticalVideo
                  ? "grid w-full place-items-center rounded-2xl py-2 sm:py-3"
                  : "rounded-none sm:rounded-2xl"
              }`}
            >
              <PlacementSlot placement="watch_01" className="mb-2 w-full" />
              <VideoPlayer
                key={`${slug}:${activeEpisodeSlug}:${reloadNonce}`}
                src={activeStreamUrl}
                sourceKind={playerSourceKind}
                title={video.title}
                startAt={playerStartAt}
                onProgress={handlePlayerProgress}
                theater={theater}
                onToggleTheater={toggleTheater}
                poster={video.posterUrl || video.thumbUrl || null}
                chapters={NO_CHAPTERS}
                subtitles={NO_SUBTITLES}
                onUnplayable={handleUnplayable}
                onVideoDimensions={handleVideoDimensions}
                verticalMode={isVerticalVideo}
                episodeLabel={episodes.length > 1 && activeEpisode?.name ? activeEpisode.name : null}
              />
              {playbackError && (
                <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center backdrop-blur-xs">
                  <p className="max-w-md text-sm font-medium text-white/90">{playbackError}</p>
                  <button
                    type="button"
                    onClick={handleRetryPlayback}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-110 active:scale-[0.96] motion-reduce:transition-none"
                  >
                    <RotateCw className="size-3.5" aria-hidden="true" />
                    <span>Thử lại</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className={theater ? "min-w-0 space-y-5" : "contents"}>

          {episodes.length > 1 && (
            <section
              aria-label="Danh sách tập"
              className="rounded-2xl border border-border bg-surface/75 p-4"
            >
              <PlacementSlot placement="watch_03" className="mb-3" />
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Danh sách tập ({episodes.length})
                </h2>
                {activeEpisode?.name && (
                  <span className="text-xs font-semibold text-brand">
                    Đang phát: {activeEpisode.name}
                  </span>
                )}
              </div>
              <div className="grid max-h-[260px] grid-cols-3 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-6 md:grid-cols-8">
                {episodes.map((ep, idx) => {
                  const isActive = ep.slug === activeEpisodeSlug;
                  const label = ep.name?.trim() || `Tập ${String(idx + 1).padStart(2, "0")}`;
                  return (
                    <button
                      key={ep.slug}
                      type="button"
                      data-ad-trigger="popup_05"
                      disabled={episodeSwitching && !isActive}
                      aria-pressed={isActive}
                      onClick={() => handleSelectEpisode(ep.slug)}
                      className={`h-9 cursor-pointer truncate rounded-lg border px-2.5 text-xs tabular-nums transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] motion-reduce:transition-none ${
                        isActive
                          ? "active-border-beam border-brand/70 bg-brand font-bold text-brand-fg"
                          : "border-border bg-chip font-medium text-fg hover:border-brand/50 hover:bg-chip-hover"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <PlacementSlot placement="watch_04" className="mt-3" />
            </section>
          )}

          {/* Tieu de, kenh dang tai & hang nut hanh dong dong bo */}
          <PlacementSlot placement="watch_10" />
          <section className="space-y-4 rounded-2xl border border-border bg-surface/75 p-4 sm:p-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 shrink-0 items-center rounded-md border border-red-500/35 bg-red-500/15 px-1.5 text-[10px] font-bold uppercase tracking-wider text-red-400">
                  18+
                </span>
                <span className="text-xs text-muted tabular-nums">
                  {(video.viewCount ?? 0).toLocaleString("vi-VN")} lượt xem
                </span>
                {video.durationSec > 0 && (
                  <span className="text-xs text-muted tabular-nums">
                    · {formatDurationClock(video.durationSec)}
                  </span>
                )}
              </div>
              <h1 className="text-lg font-bold leading-snug tracking-tight text-fg sm:text-xl">
                {video.title}
              </h1>
            </div>

            {/* Hang kenh dang tai + nut Dang ky kenh can doi */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              {uploaderChannelKey ? (
                <UserActionPopover
                  adultMode
                  userId={video.uploaderUserId}
                  handle={video.uploaderHandle}
                  displayName={uploaderDisplayName}
                  avatarUrl={rewriteAdultProxyUrl(video.uploaderAvatarUrl) || null}
                  vipActive={uploaderVipActive}
                  communityRole={uploaderCommunityRole}
                  triggerClassName="group inline-flex min-w-0 items-center gap-2.5 rounded-xl transition-opacity duration-150 hover:opacity-90"
                >
                  <AvatarWithFrame
                    src={rewriteAdultProxyUrl(video.uploaderAvatarUrl) || null}
                    alt={uploaderDisplayName}
                    fallbackText={uploaderDisplayName}
                    badge={uploaderFrameBadge}
                    containWings
                    size={38}
                  />
                  <span className="min-w-0 leading-tight">
                    <span className="flex items-center gap-1">
                      <span
                        className={`truncate text-sm group-hover:underline ${
                          tierClass || "font-semibold text-fg"
                        }`}
                      >
                        {uploaderDisplayName}
                      </span>
                      {video.trustedUploader === true && (
                        <BadgeCheck
                          className="size-4 shrink-0 text-brand"
                          aria-label="Đã xác thực"
                        />
                      )}
                      {tierBadge && (
                        <span className="shrink-0 text-[10px] font-bold text-muted">
                          · {tierBadge}
                        </span>
                      )}
                    </span>
                    {uploaderHandle && (
                      <span className="block truncate text-[11px] text-muted">
                        @{uploaderHandle}
                      </span>
                    )}
                  </span>
                </UserActionPopover>
              ) : (
                <div className="inline-flex min-w-0 items-center gap-2.5">
                  <AvatarWithFrame
                    src={rewriteAdultProxyUrl(video.uploaderAvatarUrl) || null}
                    alt={uploaderDisplayName}
                    fallbackText={uploaderDisplayName}
                    badge={uploaderFrameBadge}
                    containWings
                    size={38}
                  />
                  <span className="flex min-w-0 items-center gap-1">
                    <span className={`truncate text-sm ${tierClass || "font-semibold text-fg"}`}>
                      {uploaderDisplayName}
                    </span>
                    {video.trustedUploader === true && (
                      <BadgeCheck
                        className="size-4 shrink-0 text-brand"
                        aria-label="Đã xác thực"
                      />
                    )}
                    {tierBadge && (
                      <span className="shrink-0 text-[10px] font-bold text-muted">
                        · {tierBadge}
                      </span>
                    )}
                  </span>
                </div>
              )}

              {uploaderChannelKey && (
                <button
                  type="button"
                  disabled={subBusy}
                  onClick={() => {
                    if (!uploaderChannelKey || subBusy) return;
                    setSubBusy(true);
                    setActionError(null);
                    void toggleAdultChannelSubscribe(uploaderChannelKey, !subscribed)
                      .then((res) => setSubscribed(res.subscribed))
                      .catch((err) => {
                        setActionError(
                          err instanceof AdultApiError
                            ? err.message
                            : "Không cập nhật được trạng thái đăng ký kênh.",
                        );
                      })
                      .finally(() => setSubBusy(false));
                  }}
                  className={`inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-full border px-4 text-xs font-semibold transition-[transform,background-color,border-color,color,filter] duration-150 ease-[var(--ease-out)] active:scale-[0.96] disabled:opacity-60 motion-reduce:transition-none sm:self-auto ${
                    subscribed
                      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/20"
                      : "border-brand/70 bg-brand text-brand-fg hover:brightness-110"
                  }`}
                >
                  {subscribed ? <UserCheck className="size-3.5" /> : <UserPlus className="size-3.5" />}
                  <span>{subscribed ? "Đã đăng ký" : "Đăng ký kênh"}</span>
                </button>
              )}
            </div>

            {/* Hang 5 nut thao tac dong deu chieu cao & bo goc */}
            <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3.5">
              <button
                type="button"
                aria-pressed={liked}
                onClick={() => void handleReaction("like")}
                className={`${ACTION_PILL_BASE} ${
                  liked ? "border-brand/60 bg-brand/15 text-brand" : ACTION_PILL_IDLE
                }`}
              >
                <ThumbsUp className={`size-3.5 ${liked ? "fill-current" : ""}`} />
                <span>Thích</span>
                <span className="tabular-nums opacity-85">{likeCount}</span>
              </button>

              <button
                type="button"
                aria-pressed={disliked}
                onClick={() => void handleReaction("dislike")}
                className={`${ACTION_PILL_BASE} ${
                  disliked ? "border-fg/35 bg-surface-strong text-fg" : ACTION_PILL_IDLE
                }`}
              >
                <ThumbsDown className={`size-3.5 ${disliked ? "fill-current" : ""}`} />
                <span>Không thích</span>
                <span className="tabular-nums opacity-85">{dislikeCount}</span>
              </button>

              <button
                type="button"
                aria-pressed={favorited}
                onClick={() => void handleReaction("favorite")}
                className={`${ACTION_PILL_BASE} ${
                  favorited ? "border-brand/60 bg-brand/15 text-brand" : ACTION_PILL_IDLE
                }`}
              >
                <Bookmark className={`size-3.5 ${favorited ? "fill-current" : ""}`} />
                <span>{favorited ? "Đã lưu" : "Lưu"}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleShare()}
                className={`${ACTION_PILL_BASE} ${
                  shareCopied ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-400" : ACTION_PILL_IDLE
                }`}
              >
                {shareCopied ? <Check className="size-3.5" /> : <Share2 className="size-3.5" />}
                <span>{shareCopied ? "Đã chép" : "Chia sẻ"}</span>
              </button>

              <button
                type="button"
                aria-pressed={lightsOut}
                onClick={toggleLightsOut}
                className={`${ACTION_PILL_BASE} ${
                  lightsOut ? "border-amber-500/50 bg-amber-500/15 text-amber-300" : ACTION_PILL_IDLE
                }`}
              >
                {lightsOut ? <Lightbulb className="size-3.5" /> : <LightbulbOff className="size-3.5" />}
                <span>{lightsOut ? "Bật đèn" : "Tắt đèn"}</span>
              </button>

              <Link
                href={`/phim18/xem-chung?video=${encodeURIComponent(video.slug)}`}
                className={`${ACTION_PILL_BASE} border-brand/35 bg-brand/10 text-brand hover:bg-brand/20`}
              >
                <Video className="size-3.5" />
                <span>Xem chung</span>
              </Link>
              <PlacementSlot placement="watch_09" className="inline-flex shrink-0" />

              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className={`${ACTION_PILL_BASE} border-border bg-chip text-muted hover:border-red-500/45 hover:bg-red-500/10 hover:text-red-400`}
              >
                <Flag className="size-3.5" />
                <span>Báo cáo</span>
              </button>
            </div>

            {actionError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-300"
              >
                <span>{actionError}</span>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-semibold text-red-200 hover:bg-red-500/20"
                >
                  Đóng
                </button>
              </div>
            )}

            {reportNotice && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-fg">
                {reportNotice}
              </div>
            )}

            {video.description && (
              <p className="whitespace-pre-line border-t border-border/70 pt-3.5 text-xs leading-relaxed text-muted sm:text-[13px]">
                {video.description}
              </p>
            )}
          </section>

          <PlacementSlot placement="watch_11" />
          <PlacementSlot placement="watch_02" />
          <PlacementSlot placement="watch_below_player" />

          {/* Binh luan */}
          <PlacementSlot placement="watch_07" />
          <section className="space-y-4 rounded-2xl border border-border bg-surface/75 p-4 sm:p-5">
            <h2 className="text-sm font-bold text-fg">
              Bình luận <span className="font-medium text-muted tabular-nums">({comments.length})</span>
            </h2>
            <form onSubmit={handlePostComment} className="flex gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Chia sẻ cảm nhận của bạn..."
                className="h-10 min-w-0 flex-1 rounded-full border border-border bg-canvas px-4 text-base text-fg placeholder:text-muted outline-none transition-colors duration-150 focus:border-brand sm:text-[13px]"
              />
              <button
                type="submit"
                disabled={commentBusy || !commentText.trim()}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg transition-[transform,filter,opacity] duration-150 ease-[var(--ease-out)] hover:brightness-110 active:scale-[0.96] disabled:opacity-50 motion-reduce:transition-none"
              >
                <Send className="size-3.5" />
                <span>Gửi</span>
              </button>
            </form>

            {commentError && (
              <p
                role="alert"
                className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-300"
              >
                {commentError}
              </p>
            )}

            {comments.length === 0 ? (
              <p className="text-xs text-muted">Chưa có bình luận nào.</p>
            ) : (
              <div className="space-y-2.5">
                {comments.map((cmt) => {
                  const cmtAvatarUrl = rewriteAdultProxyUrl(cmt.avatarUrl) || null;
                  const cmtBadgeMeta = cmt as typeof cmt & {
                    vipActive?: boolean;
                    communityRole?: string | null;
                  };
                  return (
                    <div
                      key={String(cmt.id)}
                      className="rounded-xl border border-border bg-canvas/55 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <UserActionPopover
                          adultMode
                          userId={cmt.userId}
                          handle={cmt.userHandle}
                          displayName={cmt.userName}
                          avatarUrl={cmtAvatarUrl}
                          vipActive={cmtBadgeMeta.vipActive}
                          communityRole={cmtBadgeMeta.communityRole}
                          triggerClassName="inline-flex min-w-0 items-center gap-2 rounded-full transition-opacity duration-150 hover:opacity-90"
                        >
                          <AvatarWithFrame
                            src={cmtAvatarUrl}
                            alt={cmt.userName}
                            fallbackText={cmt.userName}
                            badge={resolveAvatarBadge({
                              vipActive: cmtBadgeMeta.vipActive,
                              communityRole: cmtBadgeMeta.communityRole,
                            })}
                            containWings
                            size={26}
                          />
                          <span
                            className={`truncate text-xs ${
                              resolveNameTierClass(cmt.nameTier) || "font-semibold text-fg"
                            }`}
                          >
                            {cmt.userName}
                          </span>
                        </UserActionPopover>
                        <span className="shrink-0 text-[10px] text-muted tabular-nums">
                          {new Date(cmt.createdAt).toLocaleDateString("vi-VN")}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-fg/85">{cmt.content}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          <PlacementSlot placement="watch_08" />
          </div>
        </div>

        {/* Cot phai: Video de xuat lien quan */}
        <aside className="min-w-0 space-y-3 lg:sticky lg:top-20">
          <PlacementSlot placement="watch_12" />
          <PlacementSlot placement="watch_05" />
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-fg">Đề xuất liên quan</h2>
            {relatedVideos.length > 0 && (
              <span className="text-xs text-muted tabular-nums">{relatedCountLabel} video</span>
            )}
          </div>
          {relatedVideos.length === 0 && !relatedLoading ? (
            <div className="space-y-2.5 rounded-xl border border-border bg-surface/60 px-4 py-6 text-center text-xs text-muted">
              <p>{relatedError || "Chưa có video đề xuất."}</p>
              {relatedError && (
                <button
                  type="button"
                  onClick={() => void loadRelatedPage(null, true)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-brand/50 bg-brand/15 px-3.5 text-xs font-semibold text-brand transition hover:bg-brand/25"
                >
                  <RotateCw className="size-3" aria-hidden="true" />
                  <span>Thử lại</span>
                </button>
              )}
            </div>
          ) : (
            <div
              ref={relatedScrollRootRef}
              aria-busy={relatedLoading}
              className="grid gap-2.5 sm:grid-cols-2 lg:max-h-[calc(100dvh-7.5rem)] lg:grid-cols-1 lg:overflow-y-auto lg:pr-1"
            >
              {relatedVideos.map((item, idx) => (
                <Fragment key={String(item.id)}>
                  <AdultRelatedVideoCard video={item} />
                  {idx === 3 && (
                    <div className="sm:col-span-2 lg:col-span-1">
                      <PlacementSlot placement="watch_06" />
                      <PlacementSlot placement="watch_13" />
                    </div>
                  )}
                </Fragment>
              ))}
              {relatedLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-center gap-2 rounded-xl border border-border/60 bg-surface/50 px-3 py-3 text-xs text-muted sm:col-span-2 lg:col-span-1"
                >
                  <RotateCw className="size-3.5 animate-spin text-brand" aria-hidden="true" />
                  <span>Đang tải thêm đề xuất...</span>
                </div>
              )}
              {relatedError && !relatedLoading && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-surface/60 px-3 py-2.5 text-xs text-muted sm:col-span-2 lg:col-span-1"
                >
                  <span>{relatedError}</span>
                  <button
                    type="button"
                    onClick={() => void loadRelatedPage(relatedCursor, relatedVideos.length === 0)}
                    className="cursor-pointer rounded-full border border-brand/50 bg-brand/15 px-3 py-1 font-semibold text-brand transition hover:bg-brand/25"
                  >
                    Thử lại
                  </button>
                </div>
              )}
              {relatedHasMore && !relatedLoading && !relatedError && (
                <div
                  ref={relatedSentinelRef}
                  aria-hidden="true"
                  className="h-4 w-full sm:col-span-2 lg:col-span-1"
                />
              )}
            </div>
          )}
          <PlacementSlot placement="watch_14" />
        </aside>
      </div>

      <PlacementSlot placement="watch_20" className="mt-6" />
      <AdblockNotice />

      {/* Modal bao cao vi pham */}
      {reportOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="adult-report-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Đóng hộp thoại báo cáo"
            onClick={() => setReportOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs transition-opacity duration-150 ease-[var(--ease-out)] motion-reduce:transition-none"
          />
          <form
            onSubmit={handleSubmitReport}
            className="motion-modal-in relative z-10 w-full max-w-md space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-2xl shadow-black/50"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 id="adult-report-title" className="text-sm font-bold text-fg">
                Báo cáo vi phạm{" "}
                <span className="ml-1 inline-flex rounded border border-red-500/35 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold text-red-400">
                  18+
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium text-muted transition-colors duration-150 hover:bg-chip-hover hover:text-fg"
              >
                Đóng
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-fg/90">Lý do</label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="h-10 w-full rounded-xl border border-border bg-canvas px-3 text-xs text-fg outline-none transition-colors duration-150 focus:border-brand"
              >
                {REPORT_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-fg/90">
                Mô tả chi tiết
              </label>
              <textarea
                rows={3}
                value={reportDetail}
                onChange={(e) => setReportDetail(e.target.value)}
                placeholder="Cung cấp thêm thông tin để kiểm duyệt viên xử lý nhanh..."
                className="w-full rounded-xl border border-border bg-canvas p-3 text-xs text-fg placeholder:text-muted outline-none transition-colors duration-150 focus:border-brand"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="h-9 cursor-pointer rounded-full border border-border bg-chip px-4 text-xs font-semibold text-fg transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-chip-hover active:scale-[0.96] motion-reduce:transition-none"
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={reportBusy}
                className="h-9 cursor-pointer rounded-full bg-red-600 px-4 text-xs font-semibold text-white transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-red-500 active:scale-[0.96] disabled:opacity-50 motion-reduce:transition-none"
              >
                {reportBusy ? "Đang gửi..." : "Gửi báo cáo"}
              </button>
            </div>
          </form>
        </div>
      )}
      <ShareModal
        open={shareOpen}
        url={typeof window !== "undefined" ? window.location.href : ""}
        title={video?.title || "VuaPhimX"}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}