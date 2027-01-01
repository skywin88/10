"use client";

import { Crown, Medal } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Thumb } from "@/components/movie/Thumb";

export type PodiumRank = 1 | 2 | 3;

export interface Podium3DItem {
  id: string;
  rank: PodiumRank;
  title: string;
  subtitle?: string | null;
  metricLabel: string;
  metricValue: string;
  avatarUrl?: string | null;
  posterUrl?: string | null;
  posterFallbackUrl?: string | null;
  href?: string | null;
  badge?: string | null;
  titleClassName?: string;
  /** Slot tuy chon cho avatar co khung/vong nguyet que/popover. */
  avatarNode?: ReactNode;
  /** Slot phu ben duoi metric (vd luot xem/like/upload). */
  metaSlot?: ReactNode;
  /** Slot overlay goc tren anh poster (vd SaveButton). */
  mediaOverlay?: ReactNode;
  flipId?: string;
  gsapPodium?: boolean;
}

interface Podium3DProps {
  items: Podium3DItem[];
  ariaLabel?: string;
  variant?: "avatar" | "poster";
  className?: string;
}

const RANK_THEME: Record<
  PodiumRank,
  {
    orderClass: string;
    stepHeight: string;
    topFace: string;
    frontFace: string;
    sideShade: string;
    glowShadow: string;
    badgeClass: string;
    iconColor: string;
    numeralClass: string;
    ringClass: string;
    label: string;
  }
> = {
  1: {
    orderClass: "order-1 sm:order-2 z-20",
    stepHeight: "h-[88px] sm:h-[112px]",
    topFace:
      "bg-[linear-gradient(135deg,#fff3b0_0%,#facc15_38%,#d97706_100%)] border-t border-white/60",
    frontFace:
      "bg-[linear-gradient(180deg,#b45309_0%,#78350f_42%,#271506_100%)] border-amber-300/50",
    sideShade: "bg-gradient-to-b from-amber-200/30 via-transparent to-black/50",
    glowShadow: "shadow-[0_18px_42px_-12px_rgba(245,158,11,0.48)]",
    badgeClass:
      "bg-[linear-gradient(135deg,#fef08a_0%,#f59e0b_55%,#b45309_100%)] text-zinc-950 border-amber-200/80 shadow-[0_6px_18px_rgba(245,158,11,0.45)]",
    iconColor: "text-amber-300 drop-shadow-[0_0_8px_rgba(251,191,36,0.75)]",
    numeralClass: "text-amber-100/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]",
    ringClass: "ring-2 ring-amber-400/65 shadow-[0_0_24px_rgba(245,158,11,0.28)]",
    label: "Hạng 1",
  },
  2: {
    orderClass: "order-2 sm:order-1 z-10",
    stepHeight: "h-[68px] sm:h-[82px]",
    topFace:
      "bg-[linear-gradient(135deg,#f8fafc_0%,#cbd5e1_42%,#64748b_100%)] border-t border-white/65",
    frontFace:
      "bg-[linear-gradient(180deg,#64748b_0%,#334155_45%,#0f172a_100%)] border-slate-200/45",
    sideShade: "bg-gradient-to-b from-slate-100/25 via-transparent to-black/50",
    glowShadow: "shadow-[0_14px_32px_-12px_rgba(148,163,184,0.38)]",
    badgeClass:
      "bg-[linear-gradient(135deg,#f8fafc_0%,#cbd5e1_55%,#64748b_100%)] text-zinc-950 border-white/70 shadow-[0_4px_14px_rgba(148,163,184,0.38)]",
    iconColor: "text-slate-200 drop-shadow-[0_0_6px_rgba(226,232,240,0.55)]",
    numeralClass: "text-slate-100/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]",
    ringClass: "ring-2 ring-slate-300/55 shadow-[0_0_18px_rgba(148,163,184,0.22)]",
    label: "Hạng 2",
  },
  3: {
    orderClass: "order-3 z-10",
    stepHeight: "h-[56px] sm:h-[64px]",
    topFace:
      "bg-[linear-gradient(135deg,#fed7aa_0%,#d97706_45%,#9a3412_100%)] border-t border-amber-100/55",
    frontFace:
      "bg-[linear-gradient(180deg,#9a3412_0%,#7c2d12_48%,#2a1007_100%)] border-orange-300/45",
    sideShade: "bg-gradient-to-b from-orange-200/25 via-transparent to-black/50",
    glowShadow: "shadow-[0_14px_30px_-12px_rgba(234,88,12,0.36)]",
    badgeClass:
      "bg-[linear-gradient(135deg,#fdba74_0%,#ea580c_55%,#9a3412_100%)] text-white border-orange-200/70 shadow-[0_4px_14px_rgba(234,88,12,0.38)]",
    iconColor: "text-orange-300 drop-shadow-[0_0_6px_rgba(251,146,60,0.55)]",
    numeralClass: "text-orange-100/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]",
    ringClass: "ring-2 ring-orange-400/55 shadow-[0_0_18px_rgba(234,88,12,0.22)]",
    label: "Hạng 3",
  },
};

export function RankMedalBadge({
  rank,
  compact = false,
  className = "",
}: {
  rank: PodiumRank;
  compact?: boolean;
  className?: string;
}) {
  const theme = RANK_THEME[rank];
  const Icon = rank === 1 ? Crown : Medal;
  return (
    <span
      aria-label={theme.label}
      className={`inline-flex items-center gap-1 rounded-full border font-black tracking-tight ${
        compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-xs"
      } ${theme.badgeClass} ${className}`}
    >
      <Icon className={compact ? "size-3 shrink-0" : "size-3.5 shrink-0"} strokeWidth={2.4} />
      <span>#{rank}</span>
    </span>
  );
}

/**
 * Buc vinh danh 3D bac thang 2-1-3 bang CSS 3D thuan (GPU-composited, khong Three.js/WebGL).
 * Ho tro ca che do avatar (uploader/viewer) va poster (top phim).
 */
export function Podium3D({
  items,
  ariaLabel = "Bục vinh danh Top 3",
  variant = "avatar",
  className = "",
}: Podium3DProps) {
  const ordered = items
    .filter((item): item is Podium3DItem => item.rank === 1 || item.rank === 2 || item.rank === 3)
    .slice(0, 3)
    .sort((a, b) => a.rank - b.rank);

  if (ordered.length === 0) return null;

  return (
    <section
      aria-label={ariaLabel}
      className={`relative mx-auto w-full pt-3 [perspective:900px] ${className}`}
    >
      {/* Anh sang nen mo phia sau buc #1 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-1/4 top-6 -z-10 h-44 rounded-full bg-amber-400/12 blur-3xl"
      />

      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-3 sm:gap-3.5 md:gap-5 [transform-style:preserve-3d]">
        {ordered.map((item) => {
          const theme = RANK_THEME[item.rank];
          const isCenter = item.rank === 1;
          const Icon = item.rank === 1 ? Crown : Medal;
          const fallbackInitial = (item.title.trim().charAt(0) || "?").toUpperCase();

          return (
            <article
              key={`${item.id}-${item.rank}`}
              {...(item.gsapPodium ? { "data-gsap-bxh-podium": "" } : {})}
              {...(item.flipId ? { "data-gsap-flip-id": item.flipId } : {})}
              className={`group relative flex min-w-0 flex-col items-center transition-transform duration-300 ease-out motion-reduce:transform-none motion-reduce:transition-none sm:hover:-translate-y-1.5 ${theme.orderClass}`}
            >
              {/* Phan noi dung noi phia tren be buc 3D */}
              <div
                className={`relative z-10 flex w-full flex-col items-center px-2.5 text-center ${
                  variant === "poster" ? "pb-2.5" : "pb-3"
                }`}
              >
                <div className="mb-2 flex items-center justify-center gap-1.5">
                  <RankMedalBadge rank={item.rank} />
                  {item.badge && (
                    <span className="max-w-[120px] truncate rounded-full border border-border bg-surface/90 px-2 py-0.5 text-[10px] font-semibold text-fg/85">
                      {item.badge}
                    </span>
                  )}
                </div>

                {variant === "poster" ? (
                  <div
                    className={`relative w-full overflow-hidden rounded-xl bg-surface transition-transform duration-300 motion-reduce:transition-none ${
                      isCenter ? "max-w-[205px]" : "max-w-[172px]"
                    } aspect-[2/3] ${theme.ringClass}`}
                  >
                    {item.posterUrl ? (
                      <Thumb
                        src={item.posterUrl}
                        fallbackSrc={item.posterFallbackUrl ?? item.posterUrl}
                        alt={item.title}
                        priority
                        objectPosition="top"
                        expectedAspect="portrait"
                        sizes="(max-width: 640px) 60vw, 210px"
                        className="transition-transform duration-500 motion-reduce:transition-none group-hover:scale-105"
                      />
                    ) : (
                      <div className="grid size-full place-items-center bg-surface-hover text-3xl font-black text-muted">
                        {fallbackInitial}
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/15"
                    />
                    {item.href && (
                      <Link
                        href={item.href}
                        tabIndex={-1}
                        aria-hidden="true"
                        className="absolute inset-0"
                      />
                    )}
                    {item.mediaOverlay}
                  </div>
                ) : item.avatarNode ? (
                  <div className="relative flex items-center justify-center">{item.avatarNode}</div>
                ) : (
                  <div
                    className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface text-lg font-extrabold text-fg ${
                      isCenter ? "size-[76px] sm:size-[84px]" : "size-[62px] sm:size-[68px]"
                    } ${theme.ringClass}`}
                  >
                    {item.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.avatarUrl}
                        alt={item.title}
                        className="size-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <span>{fallbackInitial}</span>
                    )}
                  </div>
                )}

                <div className="mt-2.5 w-full min-w-0">
                  {item.href ? (
                    <Link
                      href={item.href}
                      className={`block truncate text-sm transition hover:underline ${
                        item.titleClassName || "font-bold text-fg"
                      }`}
                    >
                      {item.title}
                    </Link>
                  ) : (
                    <p
                      className={`truncate text-sm ${
                        item.titleClassName || "font-bold text-fg"
                      }`}
                    >
                      {item.title}
                    </p>
                  )}
                  {item.subtitle && (
                    <p className="mt-0.5 truncate text-[11px] text-muted">{item.subtitle}</p>
                  )}
                </div>

                {item.metaSlot && <div className="mt-1.5 w-full">{item.metaSlot}</div>}
              </div>

              {/* Khoi be buc 3D bac thang: mat vat tren + mat truoc + bong ben */}
              <div className={`relative w-full [transform-style:preserve-3d] ${theme.glowShadow}`}>
                {/* Mat vat (top bevel) nghieng phoi canh */}
                <div
                  aria-hidden="true"
                  className={`mx-auto h-4 w-[94%] rounded-t-sm [transform:perspective(260px)_rotateX(52deg)] [transform-origin:bottom] ${theme.topFace}`}
                />

                {/* Mat truoc buc 3D */}
                <div
                  className={`relative flex w-full flex-col items-center justify-center overflow-hidden rounded-b-2xl rounded-t-md border px-3 py-2 text-center ${theme.stepHeight} ${theme.frontFace}`}
                >
                  {/* Anh sang kim loai cheo GPU-composited */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 ${theme.sideShade}`}
                  />
                  {/* Vien sang 2 ben mo phong khoi 3D */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-white/18 to-transparent"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-3 bg-gradient-to-l from-black/45 to-transparent"
                  />
                  {/* So hang lon chim lam nen */}
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute -bottom-2 right-2.5 select-none font-black leading-none opacity-20 ${
                      isCenter ? "text-[68px]" : "text-[52px]"
                    } ${theme.numeralClass}`}
                  >
                    {item.rank}
                  </span>

                  <div className="relative z-10 flex flex-col items-center gap-0.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/80">
                      <Icon className={`size-3.5 ${theme.iconColor}`} strokeWidth={2.2} />
                      <span>{item.metricLabel}</span>
                    </span>
                    <span className="font-mono text-sm font-black tracking-tight text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)] sm:text-base tabular-nums">
                      {item.metricValue}
                    </span>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
