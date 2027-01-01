"use client";

import { Info } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

import { SaveButton } from "@/components/library/SaveButton";
import { Thumb } from "@/components/movie/Thumb";
import { PlayIcon } from "@/components/ui/icons";
import type { MovieSummary } from "@/lib/types";

interface MovieHoverPopupProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  movie: MovieSummary;
  displayName: string;
  imageSrc: string;
  fallbackSrc?: string;
  watchHref: string;
  infoHref: string;
  onClose: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

const POPUP_WIDTH = 340;
const POPUP_MARGIN = 12;

/**
 * Popup thong tin nhanh kieu RoPhim/Netflix cho the phim trang chinh (khong dung cho /phim18).
 * Desktop: neo theo card (tu kep bien viewport). Mobile: hien giua man hinh kem nen mo de cham nut.
 */
export function MovieHoverPopup({
  open,
  anchorRef,
  movie,
  displayName,
  imageSrc,
  fallbackSrc,
  watchHref,
  infoHref,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: MovieHoverPopupProps) {
  const [coords, setCoords] = useState<{ left: number; top: number; isMobile: boolean } | null>(null);

  useEffect(() => {
    if (!open || typeof window === "undefined") {
      return;
    }

    const compute = () => {
      const isMobile = window.innerWidth < 640 || window.matchMedia("(hover: none)").matches;
      if (isMobile) {
        setCoords({ left: 0, top: 0, isMobile: true });
        return;
      }
      const el = anchorRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rawLeft = rect.left + rect.width / 2 - POPUP_WIDTH / 2;
      const left = Math.max(POPUP_MARGIN, Math.min(vw - POPUP_WIDTH - POPUP_MARGIN, rawLeft));
      const estimatedHeight = 320;
      const rawTop = rect.top + rect.height / 2 - estimatedHeight / 2;
      const top = Math.max(POPUP_MARGIN, Math.min(vh - estimatedHeight - POPUP_MARGIN, rawTop));
      setCoords({ left, top, isMobile: false });
    };

    const raf = window.requestAnimationFrame(compute);
    window.addEventListener("resize", compute, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", compute);
    };
  }, [anchorRef, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open || !coords || typeof document === "undefined") return null;

  const categories = (movie.categories ?? [])
    .map((c) => c.name?.trim())
    .filter((n): n is string => Boolean(n))
    .slice(0, 4);

  const cardBody = (
    <div
      data-movie-preview-portal="true"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      style={
        coords.isMobile
          ? undefined
          : { position: "fixed", left: coords.left, top: coords.top, width: POPUP_WIDTH, zIndex: 70 }
      }
      className={
        coords.isMobile
          ? "relative z-10 w-full max-w-[360px] overflow-hidden rounded-2xl border border-white/15 bg-[#1b1f2c] shadow-2xl shadow-black/75"
          : "overflow-hidden rounded-2xl border border-white/15 bg-[#1b1f2c] shadow-2xl shadow-black/75 transition-[opacity,transform] duration-150 ease-[var(--ease-out)]"
      }
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-surface-strong">
        <Thumb
          src={imageSrc}
          fallbackSrc={fallbackSrc}
          alt={displayName}
          sizes="360px"
          className="size-full object-cover"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1b1f2c] via-[#1b1f2c]/25 to-transparent"
        />
      </div>

      <div className="space-y-3 px-4 pb-4 pt-1">
        <div className="min-w-0">
          <h3 className="truncate text-base font-bold leading-snug text-white">{displayName}</h3>
          {movie.originName && (
            <p className="mt-0.5 truncate text-xs font-medium text-amber-300/90">{movie.originName}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={watchHref}
            prefetch={false}
            onClick={onClose}
            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-300 px-3 text-sm font-bold text-zinc-950 transition-[transform,filter] duration-150 hover:brightness-105 active:scale-[0.97]"
          >
            <PlayIcon width={14} height={14} />
            <span>Xem ngay</span>
          </Link>
          <SaveButton movie={movie} variant="heart" className="h-10 shrink-0 rounded-xl px-3" />
          <Link
            href={infoHref}
            prefetch={false}
            onClick={onClose}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/8 px-3 text-sm font-semibold text-white transition-[transform,background-color] duration-150 hover:bg-white/14 active:scale-[0.97]"
          >
            <Info className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Chi tiết</span>
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-zinc-200">
          {movie.year && (
            <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 tabular-nums">
              {movie.year}
            </span>
          )}
          {movie.episodeCurrent && (
            <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5">
              {movie.episodeCurrent}
            </span>
          )}
          {movie.quality && (
            <span className="rounded-md border border-amber-300/30 bg-amber-300/10 px-2 py-0.5 text-amber-200">
              {movie.quality}
            </span>
          )}
        </div>

        {categories.length > 0 && (
          <p className="truncate text-xs text-zinc-300">{categories.join(" • ")}</p>
        )}
      </div>
    </div>
  );

  if (coords.isMobile) {
    return createPortal(
      <div
        data-movie-preview-portal="true"
        role="dialog"
        aria-modal="true"
        aria-label={displayName}
        className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {cardBody}
      </div>,
      document.body,
    );
  }

  return createPortal(cardBody, document.body);
}
