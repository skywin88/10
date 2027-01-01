"use client";

import { Clock, Eye, Film, Heart, History, Trophy, Upload } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import { Podium3D, RankMedalBadge, type Podium3DItem, type PodiumRank } from "@/components/ui/Podium3D";
import { UserActionPopover } from "@/components/ui/UserActionPopover";
import {
  getAdultLeaderboard,
  getAdultLeaderboardPreviousWinners,
  normalizeAdultVideoItem,
  rewriteAdultProxyUrl,
} from "@/lib/adult-api";
import type {
  AdultLeaderboardEntry,
  AdultLeaderboardPeriod,
  AdultVideoItem,
} from "@/lib/adult-types";
import {
  normalizeNameTier,
  resolveNameTierClass,
  resolveRankBadgeLabel,
} from "@/lib/name-tier";

type LeaderboardTab = "score" | "views" | "videos" | "watchHours";

interface ViewerWatchEntry {
  rank: number;
  tier?: string | null;
  color?: string | null;
  userId: string;
  handle?: string | null;
  displayName: string;
  avatarUrl?: string | null;
  watchSeconds: number;
  watchHours: number;
  vipActive?: boolean;
  communityRole?: string | null;
}

const MODE_TABS: Array<{ id: LeaderboardTab; label: string }> = [
  { id: "score", label: "Đóng góp (Điểm)" },
  { id: "views", label: "Đóng góp (Lượt xem)" },
  { id: "videos", label: "Top phim" },
  { id: "watchHours", label: "Xem nhiều giờ" },
];

const PERIOD_TABS: Array<{ id: AdultLeaderboardPeriod; label: string }> = [
  { id: "day", label: "Ngày" },
  { id: "week", label: "Tuần" },
  { id: "month", label: "Tháng" },
  { id: "all", label: "Tất cả" },
];

const LAUREL_PALETTES = {
  1: { start: "#FFF3B0", mid: "#FFD700", end: "#B45309", stroke: "#78350F", glow: "rgba(255, 215, 0, 0.42)" },
  2: { start: "#F8FAFC", mid: "#CBD5E1", end: "#64748B", stroke: "#334155", glow: "rgba(203, 213, 225, 0.36)" },
  3: { start: "#FED7AA", mid: "#CD7F32", end: "#7C2D12", stroke: "#431407", glow: "rgba(205, 127, 50, 0.36)" },
} as const;

function formatCompactCount(val: number): string {
  const num = Number.isFinite(val) ? Math.max(0, val) : 0;
  return num.toLocaleString("vi-VN");
}

function formatWatchDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe >= 3600) {
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    return mins > 0 ? `${hrs}g ${mins}p` : `${hrs} giờ`;
  }
  if (safe >= 60) return `${Math.floor(safe / 60)} phút`;
  return `${safe} giây`;
}

function resolveTier(rawTier?: string | null, rawColor?: string | null) {
  const t = (rawTier ?? "").trim().toLowerCase();
  if (t === "top1" || t === "top2" || t === "top3") return t;
  const c = (rawColor ?? "").trim().toLowerCase();
  if (c === "#ef4444" || c === "red") return "top1";
  if (c === "#3b82f6" || c === "blue") return "top2";
  if (c === "#22c55e" || c === "green") return "top3";
  return "normal";
}

function normalizeRawEntry(raw: Record<string, unknown>): AdultLeaderboardEntry {
  const handle = String(raw.handle ?? "").trim();
  return {
    rank: Number(raw.rank ?? 0),
    userId: String(raw.userId ?? ""),
    handle,
    displayName: String(raw.displayName ?? "").trim() || (handle ? `@${handle}` : "Thành viên"),
    avatarUrl: rewriteAdultProxyUrl(typeof raw.avatarUrl === "string" ? raw.avatarUrl : null) || null,
    nameTier: resolveTier(
      typeof raw.nameTier === "string" ? raw.nameTier : (typeof raw.tier === "string" ? raw.tier : null),
      typeof raw.color === "string" ? raw.color : null,
    ),
    color: typeof raw.color === "string" ? raw.color : null,
    uploadCount: Number(raw.uploadCount ?? raw.uploadsApproved ?? 0),
    viewCount: Number(raw.viewCount ?? raw.totalViews ?? 0),
    likeCount: Number(raw.likeCount ?? raw.totalLikes ?? 0),
    penalties: Number(raw.penalties ?? 0),
    ledgerDelta: Number(raw.ledgerDelta ?? 0),
    score: Number(raw.score ?? 0),
    vipActive: Boolean(raw.vipActive),
    communityRole: typeof raw.communityRole === "string" && raw.communityRole.trim()
      ? raw.communityRole.trim()
      : null,
  };
}

async function fetchJsonData<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: "no-store", credentials: "include" });
  if (!res.ok) return null;
  const parsed = (await res.json().catch(() => null)) as { data?: T } | null;
  return (parsed?.data ?? parsed ?? null) as T | null;
}

function LaurelWreathSvg({ rank }: { rank: PodiumRank }) {
  const uid = useId().replace(/:/g, "");
  const gradId = `lb-laurel-${rank}-${uid}`;
  const palette = LAUREL_PALETTES[rank];

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 128 112"
      className="pointer-events-none absolute left-1/2 top-1/2 z-[2] h-[124%] w-[132%] -translate-x-1/2 -translate-y-[48%] overflow-visible sm:h-[126%] sm:w-[142%]"
      style={{ filter: `drop-shadow(0 0 8px ${palette.glow})` }}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={palette.start} />
          <stop offset="48%" stopColor={palette.mid} />
          <stop offset="100%" stopColor={palette.end} />
        </linearGradient>
      </defs>

      {/* Nhanh la nguyet que ben trai */}
      <g fill={`url(#${gradId})`} stroke={palette.stroke} strokeWidth="0.7" strokeLinejoin="round">
        <path d="M58 96 C46 96 34 89 27 78 C22 70 19 59 21 48 C23 36 29 25 38 18" fill="none" stroke={`url(#${gradId})`} strokeWidth="2.2" strokeLinecap="round" />
        <path d="M54 96 C46 91 40 94 38 100 C45 102 52 100 54 96 Z" />
        <path d="M44 92 C35 88 30 92 29 98 C36 99 42 97 44 92 Z" />
        <path d="M35 86 C26 83 22 87 22 93 C28 93 34 91 35 86 Z" />
        <path d="M28 77 C19 76 15 81 16 86 C22 86 27 83 28 77 Z" />
        <path d="M24 67 C14 67 11 72 13 77 C19 76 23 73 24 67 Z" />
        <path d="M21 56 C12 57 10 62 12 67 C18 65 21 62 21 56 Z" />
        <path d="M22 45 C13 46 11 51 14 55 C19 53 22 50 22 45 Z" />
        <path d="M25 35 C17 34 15 39 18 44 C23 43 25 39 25 35 Z" />
        <path d="M31 26 C24 24 22 28 24 33 C29 33 31 30 31 26 Z" />
        <path d="M38 18 C32 15 29 19 31 24 C36 24 38 22 38 18 Z" />
        {/* La trong tao do day */}
        <path d="M47 93 C44 85 48 80 53 80 C55 85 52 91 47 93 Z" />
        <path d="M36 85 C33 77 37 72 42 73 C44 78 41 83 36 85 Z" />
        <path d="M29 74 C27 66 32 62 36 64 C37 69 34 73 29 74 Z" />
        <path d="M25 61 C25 53 30 50 34 53 C34 58 30 61 25 61 Z" />
        <path d="M26 48 C27 40 32 38 36 42 C35 46 31 49 26 48 Z" />
        <path d="M31 35 C33 28 38 27 41 31 C39 35 35 37 31 35 Z" />
      </g>

      {/* Nhanh la nguyet que ben phai (doi xung) */}
      <g
        transform="translate(128, 0) scale(-1, 1)"
        fill={`url(#${gradId})`}
        stroke={palette.stroke}
        strokeWidth="0.7"
        strokeLinejoin="round"
      >
        <path d="M58 96 C46 96 34 89 27 78 C22 70 19 59 21 48 C23 36 29 25 38 18" fill="none" stroke={`url(#${gradId})`} strokeWidth="2.2" strokeLinecap="round" />
        <path d="M54 96 C46 91 40 94 38 100 C45 102 52 100 54 96 Z" />
        <path d="M44 92 C35 88 30 92 29 98 C36 99 42 97 44 92 Z" />
        <path d="M35 86 C26 83 22 87 22 93 C28 93 34 91 35 86 Z" />
        <path d="M28 77 C19 76 15 81 16 86 C22 86 27 83 28 77 Z" />
        <path d="M24 67 C14 67 11 72 13 77 C19 76 23 73 24 67 Z" />
        <path d="M21 56 C12 57 10 62 12 67 C18 65 21 62 21 56 Z" />
        <path d="M22 45 C13 46 11 51 14 55 C19 53 22 50 22 45 Z" />
        <path d="M25 35 C17 34 15 39 18 44 C23 43 25 39 25 35 Z" />
        <path d="M31 26 C24 24 22 28 24 33 C29 33 31 30 31 26 Z" />
        <path d="M38 18 C32 15 29 19 31 24 C36 24 38 22 38 18 Z" />
        <path d="M47 93 C44 85 48 80 53 80 C55 85 52 91 47 93 Z" />
        <path d="M36 85 C33 77 37 72 42 73 C44 78 41 83 36 85 Z" />
        <path d="M29 74 C27 66 32 62 36 64 C37 69 34 73 29 74 Z" />
        <path d="M25 61 C25 53 30 50 34 53 C34 58 30 61 25 61 Z" />
        <path d="M26 48 C27 40 32 38 36 42 C35 46 31 49 26 48 Z" />
        <path d="M31 35 C33 28 38 27 41 31 C39 35 35 37 31 35 Z" />
      </g>

      {/* Nut buoc nguyet que o day */}
      <circle cx="64" cy="98" r="4.2" fill={`url(#${gradId})`} stroke={palette.stroke} strokeWidth="0.9" />
    </svg>
  );
}

export default function AdultLeaderboardPage() {
  const [tab, setTab] = useState<LeaderboardTab>("score");
  const [period, setPeriod] = useState<AdultLeaderboardPeriod>("week");
  const [entries, setEntries] = useState<AdultLeaderboardEntry[]>([]);
  const [previousWinners, setPreviousWinners] = useState<AdultLeaderboardEntry[]>([]);
  const [videos, setVideos] = useState<AdultVideoItem[]>([]);
  const [viewers, setViewers] = useState<ViewerWatchEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        if (tab === "score") {
          const [list, prev] = await Promise.all([
            getAdultLeaderboard(period, 100),
            period === "all"
              ? Promise.resolve([])
              : getAdultLeaderboardPreviousWinners(period).catch(() => []),
          ]);
          if (!cancelled) {
            setEntries(list);
            setPreviousWinners(prev);
          }
        } else if (tab === "views") {
          const [rawList, prev] = await Promise.all([
            fetchJsonData<Array<Record<string, unknown>>>(
              `/api/adult/leaderboard?period=${encodeURIComponent(period)}&sortBy=views&limit=100`,
            ),
            period === "all"
              ? Promise.resolve([])
              : getAdultLeaderboardPreviousWinners(period).catch(() => []),
          ]);
          if (!cancelled) {
            setEntries(Array.isArray(rawList) ? rawList.map(normalizeRawEntry) : []);
            setPreviousWinners(prev);
          }
        } else if (tab === "videos") {
          const url =
            period === "day"
              ? "/api/adult/discovery/top-today"
              : `/api/adult/videos?sort=${period === "week" ? "views_week" : "views_all"}&limit=50`;
          const raw = await fetchJsonData<
            Array<Record<string, unknown>> | { items?: Array<Record<string, unknown>> }
          >(url);
          const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
          if (!cancelled) {
            setVideos(list.map((v) => normalizeAdultVideoItem(v)));
            setPreviousWinners([]);
          }
        } else {
          const list = await fetchJsonData<ViewerWatchEntry[]>(
            `/api/adult/leaderboard/top-viewers?period=${encodeURIComponent(period)}&limit=50`,
          );
          if (!cancelled) {
            setViewers(Array.isArray(list) ? list : []);
            setPreviousWinners([]);
          }
        }
      } catch {
        if (!cancelled) {
          setEntries([]);
          setPreviousWinners([]);
          setVideos([]);
          setViewers([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [tab, period]);

  const handleSelectTab = useCallback((next: LeaderboardTab) => {
    setTab((cur) => {
      if (cur === next) return cur;
      setLoading(true);
      return next;
    });
  }, []);

  const handleSelectPeriod = useCallback((next: AdultLeaderboardPeriod) => {
    setPeriod((cur) => {
      if (cur === next) return cur;
      setLoading(true);
      return next;
    });
  }, []);

  const activePeriodLabel = useMemo(
    () => PERIOD_TABS.find((t) => t.id === period)?.label ?? "Tuần",
    [period],
  );

  const contributorPodium = useMemo<Podium3DItem[]>(() => {
    return entries.slice(0, 3).map((entry, idx) => {
      const place = Math.min(3, Math.max(1, entry.rank || idx + 1)) as PodiumRank;
      const tier = normalizeNameTier(entry.nameTier, entry.rank);
      const tierCls = resolveNameTierClass(tier);
      const avatarUrl = rewriteAdultProxyUrl(entry.avatarUrl) || null;
      const frameBadge = resolveAvatarBadge({
        vipActive: entry.vipActive,
        communityRole: entry.communityRole,
      });
      const avatarSize = place === 1 ? 70 : place === 2 ? 58 : 54;
      const channelHref = `/phim18/kenh/${encodeURIComponent(entry.handle || entry.userId)}`;

      return {
        id: entry.userId,
        rank: place,
        title: entry.displayName,
        subtitle: `@${entry.handle || entry.userId}`,
        titleClassName: tierCls || "font-bold text-fg",
        href: channelHref,
        metricLabel: tab === "views" ? "Lượt xem" : "Điểm đóng góp",
        metricValue:
          tab === "views"
            ? formatCompactCount(entry.viewCount)
            : formatCompactCount(entry.score),
        avatarNode: (
          <div className="relative px-6 py-2">
            <UserActionPopover
              adultMode
              userId={entry.userId}
              handle={entry.handle}
              displayName={entry.displayName}
              avatarUrl={avatarUrl}
              vipActive={entry.vipActive}
              communityRole={entry.communityRole}
              triggerClassName="relative inline-flex items-center justify-center rounded-full transition hover:opacity-95 active:scale-[0.96]"
            >
              <span className="relative inline-flex items-center justify-center overflow-visible">
                <LaurelWreathSvg rank={place} />
                <AvatarWithFrame
                  src={avatarUrl}
                  alt={entry.displayName}
                  fallbackText={entry.displayName}
                  badge={frameBadge}
                  containWings
                  size={avatarSize}
                />
              </span>
            </UserActionPopover>
          </div>
        ),
        metaSlot: (
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1" title="Video đã duyệt">
              <Upload className="size-3" />
              {formatCompactCount(entry.uploadCount)}
            </span>
            <span className="inline-flex items-center gap-1" title="Lượt xem">
              <Eye className="size-3" />
              {formatCompactCount(entry.viewCount)}
            </span>
            <span className="inline-flex items-center gap-1" title="Lượt thích">
              <Heart className="size-3 text-brand" />
              {formatCompactCount(entry.likeCount)}
            </span>
          </div>
        ),
      };
    });
  }, [entries, tab]);

  const videoPodium = useMemo<Podium3DItem[]>(() => {
    return videos.slice(0, 3).map((video, idx) => {
      const place = (idx + 1) as PodiumRank;
      const views =
        period === "day" && typeof video.viewsToday === "number"
          ? video.viewsToday
          : video.viewCount;
      return {
        id: String(video.id || video.slug),
        rank: place,
        title: video.title,
        subtitle: video.uploaderName || (video.uploaderHandle ? `@${video.uploaderHandle}` : null),
        href: `/phim18/xem/${encodeURIComponent(video.slug)}`,
        posterUrl: video.posterUrl || video.thumbUrl,
        posterFallbackUrl: video.thumbUrl || video.posterUrl,
        metricLabel: period === "day" ? "Xem hôm nay" : "Lượt xem",
        metricValue: formatCompactCount(views),
        metaSlot: (
          <div className="flex items-center justify-center gap-2.5 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              <Eye className="size-3" />
              {formatCompactCount(video.viewCount)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Heart className="size-3 text-brand" />
              {formatCompactCount(video.likeCount)}
            </span>
          </div>
        ),
      };
    });
  }, [videos, period]);

  const viewerPodium = useMemo<Podium3DItem[]>(() => {
    return viewers.slice(0, 3).map((viewer, idx) => {
      const place = Math.min(3, Math.max(1, viewer.rank || idx + 1)) as PodiumRank;
      const tier = resolveTier(viewer.tier, viewer.color);
      const tierCls = resolveNameTierClass(tier);
      const avatarUrl = rewriteAdultProxyUrl(viewer.avatarUrl) || null;
      const frameBadge = resolveAvatarBadge({
        vipActive: viewer.vipActive,
        communityRole: viewer.communityRole,
      });
      return {
        id: viewer.userId,
        rank: place,
        title: viewer.displayName,
        subtitle: viewer.handle ? `@${viewer.handle}` : "Thành viên",
        titleClassName: tierCls || "font-bold text-fg",
        href: viewer.handle ? `/phim18/kenh/${encodeURIComponent(viewer.handle)}` : null,
        metricLabel: "Thời gian xem",
        metricValue: formatWatchDuration(viewer.watchSeconds),
        avatarNode: (
          <div className="relative px-6 py-2">
            <span className="relative inline-flex items-center justify-center overflow-visible">
              <LaurelWreathSvg rank={place} />
              <AvatarWithFrame
                src={avatarUrl}
                alt={viewer.displayName}
                fallbackText={viewer.displayName}
                badge={frameBadge}
                containWings
                size={place === 1 ? 70 : place === 2 ? 58 : 54}
              />
            </span>
          </div>
        ),
        metaSlot: (
          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-chip px-2 py-0.5 font-mono text-[10px] font-semibold text-muted tabular-nums">
            <Clock className="size-3 text-brand" />
            {viewer.watchHours.toFixed(2)} giờ
          </span>
        ),
      };
    });
  }, [viewers]);

  const contributorRest = useMemo(() => entries.slice(3, 100), [entries]);
  const videoRest = useMemo(() => videos.slice(3), [videos]);
  const viewerRest = useMemo(() => viewers.slice(3), [viewers]);

  const thirdPlaceThreshold = useMemo(() => {
    if (entries.length < 3) return null;
    return tab === "views" ? entries[2].viewCount : entries[2].score;
  }, [entries, tab]);

  const isEmpty =
    tab === "score" || tab === "views"
      ? entries.length === 0
      : tab === "videos"
        ? videos.length === 0
        : viewers.length === 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-8">
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-extrabold text-fg sm:text-2xl">
              <Trophy className="size-5 shrink-0 text-brand" />
              <span>Bảng xếp hạng 18+</span>
            </h1>
            <p className="mt-1 text-xs text-muted">
              Vinh danh Top 1, 2, 3 theo lượt đóng góp, lượt xem và thời gian xem.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-canvas p-1">
            {PERIOD_TABS.map((t) => {
              const active = period === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectPeriod(t.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96] ${
                    active
                      ? "bg-brand text-brand-fg shadow-sm"
                      : "text-muted hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 4 che do BXH */}
        <div
          role="tablist"
          aria-label="Chế độ bảng xếp hạng 18+"
          className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3"
        >
          {MODE_TABS.map((m) => {
            const active = tab === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectTab(m.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition active:scale-[0.97] ${
                  active
                    ? "border-brand/60 bg-brand/15 text-brand"
                    : "border-border bg-canvas text-muted hover:bg-surface-hover hover:text-fg"
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3">
            <div className="order-2 h-[228px] animate-pulse rounded-2xl border border-border bg-skeleton sm:order-1" />
            <div className="order-1 h-[272px] animate-pulse rounded-2xl border border-border bg-skeleton sm:order-2" />
            <div className="order-3 h-[212px] animate-pulse rounded-2xl border border-border bg-skeleton" />
          </div>
          <div className="space-y-2">
            {Array.from({ length: 5 }, (_, idx) => (
              <div key={idx} className="h-16 animate-pulse rounded-2xl border border-border bg-skeleton" />
            ))}
          </div>
        </div>
      ) : isEmpty ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface p-10 text-center">
          {tab === "watchHours" ? (
            <Clock className="mx-auto mb-2 size-7 text-muted" />
          ) : tab === "videos" ? (
            <Film className="mx-auto mb-2 size-7 text-muted" />
          ) : (
            <Trophy className="mx-auto mb-2 size-7 text-muted" />
          )}
          <p className="text-sm font-semibold text-fg">
            {tab === "watchHours" ? "Chưa có dữ liệu giờ xem" : "Chưa có dữ liệu bảng xếp hạng"}
          </p>
          <p className="mt-1 text-xs text-muted">
            {tab === "watchHours"
              ? "Chưa có dữ liệu giờ xem trong kỳ này."
              : `Chưa ghi nhận số liệu trong kỳ ${activePeriodLabel.toLowerCase()}.`}
          </p>
        </div>
      ) : tab === "videos" ? (
        <>
          <Podium3D items={videoPodium} variant="poster" ariaLabel="Bục vinh danh Top 3 phim" />

          {videoRest.length > 0 && (
            <section aria-label="Danh sách phim xếp hạng tiếp theo" className="space-y-2">
              {videoRest.map((video, idx) => {
                const rank = idx + 4;
                const views =
                  period === "day" && typeof video.viewsToday === "number"
                    ? video.viewsToday
                    : video.viewCount;
                return (
                  <Link
                    key={String(video.id || video.slug)}
                    href={`/phim18/xem/${encodeURIComponent(video.slug)}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-3.5 py-2.5 transition hover:border-brand/45 hover:bg-surface-hover sm:px-4"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-border bg-canvas font-mono text-xs font-extrabold text-fg">
                        #{rank}
                      </span>
                      <div className="h-12 w-9 shrink-0 overflow-hidden rounded-lg bg-canvas">
                        {(video.posterUrl || video.thumbUrl) && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={video.posterUrl || video.thumbUrl}
                            alt={video.title}
                            className="size-full object-cover"
                            loading="lazy"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-fg">{video.title}</p>
                        <p className="truncate text-[11px] text-muted">
                          {video.uploaderName || (video.uploaderHandle ? `@${video.uploaderHandle}` : "Phim 18+")}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-xs text-muted">
                      <span className="hidden items-center gap-1 sm:inline-flex">
                        <Heart className="size-3.5 text-brand" />
                        {formatCompactCount(video.likeCount)}
                      </span>
                      <span className="rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono font-bold text-brand tabular-nums">
                        {formatCompactCount(views)} lượt xem
                      </span>
                    </div>
                  </Link>
                );
              })}
            </section>
          )}
        </>
      ) : tab === "watchHours" ? (
        <>
          <Podium3D items={viewerPodium} variant="avatar" ariaLabel="Bục vinh danh Top 3 xem nhiều giờ" />

          {viewerRest.length > 0 && (
            <section aria-label="Danh sách thành viên xem nhiều giờ" className="space-y-2">
              {viewerRest.map((viewer) => {
                const avatarUrl = rewriteAdultProxyUrl(viewer.avatarUrl) || null;
                const frameBadge = resolveAvatarBadge({
                  vipActive: viewer.vipActive,
                  communityRole: viewer.communityRole,
                });
                return (
                  <div
                    key={viewer.userId}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-3.5 py-2.5 transition hover:border-brand/45 sm:px-4"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-border bg-canvas font-mono text-xs font-extrabold text-fg">
                        #{viewer.rank}
                      </span>
                      <AvatarWithFrame
                        src={avatarUrl}
                        alt={viewer.displayName}
                        fallbackText={viewer.displayName}
                        badge={frameBadge}
                        containWings
                        size={36}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-fg">{viewer.displayName}</p>
                        <p className="truncate text-[11px] text-muted">
                          {viewer.handle ? `@${viewer.handle}` : "Thành viên"}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-xs font-bold text-brand tabular-nums">
                        <Clock className="size-3.5" />
                        {formatWatchDuration(viewer.watchSeconds)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </>
      ) : (
        <>
          <Podium3D items={contributorPodium} variant="avatar" ariaLabel="Bục vinh danh Top 3" />

          {/* Dai vinh danh Top 3 ky truoc (co icon vuong mien / huy chuong) */}
          {period !== "all" && previousWinners.length > 0 && (
            <section
              aria-label="Đoạt giải kỳ trước"
              className="rounded-2xl border border-border bg-surface p-3.5 sm:p-4"
            >
              <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
                <History className="size-3.5 text-brand" />
                <span>Đoạt giải kỳ trước</span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {previousWinners.slice(0, 3).map((winner, idx) => {
                  const place = Math.min(3, Math.max(1, winner.rank || idx + 1)) as PodiumRank;
                  const avatarUrl = rewriteAdultProxyUrl(winner.avatarUrl) || null;
                  const frameBadge = resolveAvatarBadge({
                    vipActive: winner.vipActive,
                    communityRole: winner.communityRole,
                  });
                  return (
                    <Link
                      key={`prev-${period}-${winner.userId}-${place}`}
                      href={`/phim18/kenh/${encodeURIComponent(winner.handle || winner.userId)}`}
                      className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border bg-canvas px-3 py-2 transition hover:border-brand/45 hover:bg-surface-hover active:scale-[0.98]"
                    >
                      <RankMedalBadge rank={place} compact className="shrink-0" />
                      <span className="shrink-0 overflow-visible px-0.5">
                        <AvatarWithFrame
                          src={avatarUrl}
                          alt={winner.displayName}
                          fallbackText={winner.displayName}
                          badge={frameBadge}
                          containWings
                          size={30}
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold text-fg">
                          {winner.displayName}
                        </span>
                        <span className="block truncate text-[10px] text-muted">
                          {formatCompactCount(winner.score)} điểm
                        </span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Danh sach Top 4 - 100 */}
          {contributorRest.length > 0 && (
            <section aria-label="Danh sách Top 4 đến 100" className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-bold uppercase tracking-wider text-muted">
                  Bảng xếp hạng ({entries.length}/100)
                </h2>
                {thirdPlaceThreshold !== null && (
                  <span className="text-[11px] text-muted">
                    Mốc vào Top 3:{" "}
                    <strong className="font-mono text-fg">
                      {formatCompactCount(thirdPlaceThreshold)}{" "}
                      {tab === "views" ? "lượt xem" : "điểm"}
                    </strong>
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {contributorRest.map((item) => {
                  const tier = normalizeNameTier(item.nameTier, item.rank);
                  const tierCls = resolveNameTierClass(tier);
                  const badgeLabel = resolveRankBadgeLabel(tier);
                  const avatarUrl = rewriteAdultProxyUrl(item.avatarUrl) || null;
                  const frameBadge = resolveAvatarBadge({
                    vipActive: item.vipActive,
                    communityRole: item.communityRole,
                  });
                  const currentVal = tab === "views" ? item.viewCount : item.score;
                  const gapToTop3 =
                    thirdPlaceThreshold !== null ? Math.max(0, thirdPlaceThreshold - currentVal) : null;

                  return (
                    <div
                      key={`${tab}-${period}-${item.userId}`}
                      className="grid grid-cols-1 gap-2.5 rounded-2xl border border-border bg-surface px-3.5 py-3 transition hover:border-brand/45 hover:bg-surface-hover sm:flex sm:items-center sm:justify-between sm:gap-3 sm:px-4"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-canvas font-mono text-xs font-extrabold text-fg">
                          #{item.rank}
                        </span>

                        <UserActionPopover
                          adultMode
                          userId={item.userId}
                          handle={item.handle}
                          displayName={item.displayName}
                          avatarUrl={avatarUrl}
                          vipActive={item.vipActive}
                          communityRole={item.communityRole}
                          triggerClassName="inline-flex min-w-0 items-center gap-2.5 rounded-xl px-1 transition hover:opacity-90 active:scale-[0.98]"
                        >
                          <span className="shrink-0 overflow-visible px-1">
                            <AvatarWithFrame
                              src={avatarUrl}
                              alt={item.displayName}
                              fallbackText={item.displayName}
                              badge={frameBadge}
                              containWings
                              size={36}
                            />
                          </span>
                          <span className="min-w-0 text-left">
                            <span className="flex items-center gap-2">
                              <span className={`truncate text-sm ${tierCls || "font-bold text-fg"}`}>
                                {item.displayName}
                              </span>
                              {badgeLabel && (
                                <span className="shrink-0 rounded-full border border-border bg-chip px-2 py-0.5 text-[10px] font-bold text-fg">
                                  {badgeLabel}
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-[11px] text-muted">
                              @{item.handle || item.userId}
                            </span>
                          </span>
                        </UserActionPopover>
                      </div>

                      <Link
                        href={`/phim18/kenh/${encodeURIComponent(item.handle || item.userId)}`}
                        className="flex items-center justify-between gap-3 border-t border-border/60 pt-2 text-xs text-muted transition hover:text-fg sm:shrink-0 sm:justify-end sm:gap-4 sm:border-t-0 sm:pt-0"
                      >
                        <div className="flex items-center gap-3 sm:gap-4">
                          <span className="inline-flex items-center gap-1" title="Video đã duyệt">
                            <Upload className="size-3.5" />
                            <span>{formatCompactCount(item.uploadCount)}</span>
                          </span>
                          <span className="inline-flex items-center gap-1" title="Lượt xem">
                            <Eye className="size-3.5" />
                            <span>{formatCompactCount(item.viewCount)}</span>
                          </span>
                          <span className="inline-flex items-center gap-1" title="Lượt thích">
                            <Heart className="size-3.5 text-brand" />
                            <span>{formatCompactCount(item.likeCount)}</span>
                          </span>
                        </div>
                        <div className="flex shrink-0 flex-col items-end">
                          <span className="rounded-lg border border-border bg-canvas px-2.5 py-1 font-mono text-xs font-bold text-brand tabular-nums">
                            {formatCompactCount(currentVal)}{" "}
                            {tab === "views" ? "lượt xem" : "điểm"}
                          </span>
                          {gapToTop3 !== null && gapToTop3 > 0 && (
                            <span className="mt-0.5 text-[10px] text-muted">
                              Còn {formatCompactCount(gapToTop3)}{" "}
                              {tab === "views" ? "lượt xem" : "điểm"} vào Top 3
                            </span>
                          )}
                        </div>
                      </Link>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
