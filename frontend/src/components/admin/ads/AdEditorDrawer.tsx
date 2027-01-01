"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

import { CreativeRenderer } from "@/components/ads/CreativeRenderer";
import { broadcastLiveConfigSync } from "@/components/ads/SiteRuntimeProvider";
import { CloseIcon } from "@/components/ui/icons";
import { adAnimationClass } from "@/lib/ad-runtime";

import { AdminApiError, saveAdItem } from "../shared/admin-api";
import type {
  AdInputPayload,
  AdItem,
  AdMediaType,
  AdPlacementType,
  MediaAssetItem,
} from "../shared/admin-types";
import {
  fromLocalDateTimeInput,
  toCreativeRendererAd,
  toLocalDateTimeInput,
} from "../shared/studio-defaults";
import {
  LiveResponsivePreview,
  type AdObjectFit,
  type AdPositionMode,
  type EditableAdPayload,
} from "../studio/LiveResponsivePreview";
import { MediaLibraryModal } from "../studio/MediaLibraryModal";
import {
  adItemToInput,
  type AdPlacementPresetKey,
  applyUtmParams,
  EMPTY_AD_INPUT,
  getPlacementGroup,
  getPlacementPresetMeta,
  isCleanPlacementKey,
  PLACEMENT_GROUPS,
  PLACEMENT_LABEL_MAP,
  PLACEMENT_OPTIONS,
} from "./ad-constants";

type SizeUnit = "px" | "%";

function buildInitialEditableAd(ad: AdItem | null): EditableAdPayload {
  const base = (ad ? adItemToInput(ad) : EMPTY_AD_INPUT) as EditableAdPayload;
  return {
    ...base,
    positionMode: base.positionMode === "free" ? "free" : "slot",
    xPct: typeof base.xPct === "number" && Number.isFinite(base.xPct) ? base.xPct : 50,
    yPct: typeof base.yPct === "number" && Number.isFinite(base.yPct) ? base.yPct : 50,
  objectFit:
      base.objectFit === "fill" || base.objectFit === "contain" || base.objectFit === "cover"
        ? base.objectFit
        : "fill",
  };
}

function objectFitMediaClass(fit: AdObjectFit): string {
  if (fit === "fill") return "[&_img]:object-fill [&_video]:object-fill";
  if (fit === "contain") return "[&_img]:object-contain [&_video]:object-contain";
  return "[&_img]:object-cover [&_video]:object-cover";
}

interface PreviewDimState {
  desktopW: number;
  desktopWUnit: SizeUnit;
  desktopH: number;
  desktopHUnit: SizeUnit;
  mobileW: number;
  mobileWUnit: SizeUnit;
  mobileH: number;
  mobileHUnit: SizeUnit;
}

interface AdEditorDrawerProps {
  open: boolean;
  editingAd: AdItem | null;
  focusPreview?: boolean;
  canSave: boolean;
  canUpload: boolean;
  canDeleteMedia: boolean;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (kind: "ok" | "err", text: string) => void;
}

function buildInitialDims(initial: AdInputPayload): PreviewDimState {
  const meta = getPlacementPresetMeta(initial.placement);
  const desktopWUnit: SizeUnit = initial.widthUnit === "%" ? "%" : "px";
  const desktopHUnit: SizeUnit = initial.heightUnit === "%" ? "%" : "px";
  const mobileWUnit: SizeUnit = initial.mobileWidthUnit === "%" ? "%" : "px";
  const mobileHUnit: SizeUnit = initial.mobileHeightUnit === "%" ? "%" : "px";
  return {
    desktopW:
      initial.widthPx && initial.widthPx > 0
        ? initial.widthPx
        : (meta?.desktopWidthPx ?? 728),
    desktopWUnit,
    desktopH:
      initial.heightPx && initial.heightPx > 0
        ? initial.heightPx
        : (meta?.desktopHeightPx ?? 90),
    desktopHUnit,
    mobileW:
      initial.mobileWidthPx && initial.mobileWidthPx > 0
        ? initial.mobileWidthPx
        : (meta?.mobileWidthPx ?? 360),
    mobileWUnit,
    mobileH:
      initial.mobileHeightPx && initial.mobileHeightPx > 0
        ? initial.mobileHeightPx
        : (meta?.mobileHeightPx ?? 64),
    mobileHUnit,
  };
}

function formatCssDim(value: number, unit: SizeUnit): string {
  if (unit === "%") return `${Math.min(100, Math.max(5, value))}%`;
  return `${Math.max(20, value)}px`;
}

function useStageScale(targetWidth: number, activeKey: boolean): {
  stageRef: React.RefObject<HTMLDivElement | null>;
  scale: number;
} {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(420);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || !activeKey) return;
    const update = () => {
      const next = el.clientWidth;
      if (next > 0) setStageWidth(next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeKey]);

  const scale = useMemo(() => {
    if (stageWidth <= 0 || targetWidth <= 0) return 1;
    return Math.min(1, Math.max(0.2, (stageWidth - 8) / targetWidth));
  }, [stageWidth, targetWidth]);

  return { stageRef, scale };
}

function MiniMovieRow({ count, label }: { count: number; label: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-semibold text-white/75">
        <span>{label}</span>
        <span className="text-[10px] text-white/40">Xem tất cả ›</span>
      </div>
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="aspect-[2/3] rounded-md border border-white/10 bg-gradient-to-b from-white/15 to-white/5"
          />
        ))}
      </div>
    </div>
  );
}

type ResizeHandleAxis = "x" | "y" | "xy";

function AdPreviewUnit({
  previewAd,
  isMobile,
  widthStyle,
  heightStyle,
  objectFit = "cover",
  showClose = false,
  compact = false,
  interactiveResize = false,
  scale = 1,
  stageWidth = 1440,
  stageHeight = 640,
  currentWidth,
  currentWidthUnit = "px",
  currentHeight,
  currentHeightUnit = "px",
  onResize,
  onClick,
}: {
  previewAd: ReturnType<typeof toCreativeRendererAd>;
  isMobile: boolean;
  widthStyle: string;
  heightStyle: string;
  objectFit?: AdObjectFit;
  showClose?: boolean;
  compact?: boolean;
  interactiveResize?: boolean;
  scale?: number;
  stageWidth?: number;
  stageHeight?: number;
  currentWidth?: number;
  currentWidthUnit?: SizeUnit;
  currentHeight?: number;
  currentHeightUnit?: SizeUnit;
  onResize?: (nextW: number, nextH: number) => void;
  onClick: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    axis: ResizeHandleAxis;
    startX: number;
    startY: number;
    startWpx: number;
    startHpx: number;
  } | null>(null);
  const [draggingBadge, setDraggingBadge] = useState<string | null>(null);

  const safeScale = scale > 0.05 ? scale : 1;

  const commitFromPx = useCallback(
    (rawWpx: number, rawHpx: number) => {
      if (!onResize) return;
      const minWpx = 40;
      const maxWpx = isMobile ? 1200 : 2560;
      const minHpx = 30;
      const maxHpx = 1200;
      const clampedWpx = Math.round(Math.min(maxWpx, Math.max(minWpx, rawWpx)));
      const clampedHpx = Math.round(Math.min(maxHpx, Math.max(minHpx, rawHpx)));

      const nextW =
        currentWidthUnit === "%"
          ? Math.min(100, Math.max(5, Math.round((clampedWpx / stageWidth) * 100)))
          : clampedWpx;
      const nextH =
        currentHeightUnit === "%"
          ? Math.min(100, Math.max(5, Math.round((clampedHpx / stageHeight) * 100)))
          : clampedHpx;

      onResize(nextW, nextH);
      setDraggingBadge(`${nextW}${currentWidthUnit} × ${nextH}${currentHeightUnit}`);
    },
    [currentHeightUnit, currentWidthUnit, isMobile, onResize, stageHeight, stageWidth],
  );

  const handlePointerDown = useCallback(
    (axis: ResizeHandleAxis) => (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!interactiveResize || !onResize) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = containerRef.current?.getBoundingClientRect();
      const measuredW = rect ? rect.width / safeScale : 0;
      const measuredH = rect ? rect.height / safeScale : 0;
      const startWpx =
        currentWidth !== undefined && currentWidthUnit === "px"
          ? currentWidth
          : measuredW || (currentWidth !== undefined ? (currentWidth / 100) * stageWidth : 300);
      const startHpx =
        currentHeight !== undefined && currentHeightUnit === "px"
          ? currentHeight
          : measuredH || (currentHeight !== undefined ? (currentHeight / 100) * stageHeight : 90);

      dragRef.current = {
        pointerId: e.pointerId,
        axis,
        startX: e.clientX,
        startY: e.clientY,
        startWpx,
        startHpx,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraggingBadge(
        `${Math.round(currentWidth ?? startWpx)}${currentWidthUnit} × ${Math.round(currentHeight ?? startHpx)}${currentHeightUnit}`,
      );
    },
    [
      currentHeight,
      currentHeightUnit,
      currentWidth,
      currentWidthUnit,
      interactiveResize,
      onResize,
      safeScale,
      stageHeight,
      stageWidth,
    ],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const dx = (e.clientX - drag.startX) / safeScale;
      const dy = (e.clientY - drag.startY) / safeScale;
      // Can giua bang mx-auto nen keo canh phai can nhan doi dx de bam sat con tro
      const nextWpx = drag.axis === "y" ? drag.startWpx : drag.startWpx + dx * 2;
      const nextHpx = drag.axis === "x" ? drag.startHpx : drag.startHpx + dy;
      commitFromPx(nextWpx, nextHpx);
    },
    [commitFromPx, safeScale],
  );

  const handlePointerEnd = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setDraggingBadge(null);
  }, []);

  const boxStyle: CSSProperties = {
    width: widthStyle,
    maxWidth: "100%",
    height: heightStyle,
  };

  return (
    <div
      ref={containerRef}
      style={boxStyle}
      className={`group/resize relative mx-auto overflow-hidden rounded-xl border border-brand/50 bg-black/50 shadow-lg [&_a]:block [&_a]:size-full [&_img]:size-full [&_video]:size-full ${objectFitMediaClass(objectFit)} ${
        draggingBadge ? "ring-2 ring-brand" : ""
      } ${adAnimationClass(previewAd.animationPreset)}`}
    >
      <div className="size-full">
        <CreativeRenderer
          ad={{
            ...previewAd,
            widthPx: null,
            heightPx: null,
            mobileWidthPx: null,
            mobileHeightPx: null,
          }}
          isMobile={isMobile}
          compact={compact}
          onClick={onClick}
        />
      </div>
      {showClose && (
        <span
          aria-hidden="true"
          className="absolute right-1.5 top-1.5 z-10 grid size-6 place-items-center rounded-full bg-red-600 text-xs font-bold text-white shadow ring-1 ring-white/30"
        >
          ×
        </span>
      )}
      {draggingBadge && (
        <span
          aria-live="polite"
          className="pointer-events-none absolute left-1/2 top-1.5 z-30 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/90 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-brand shadow ring-1 ring-brand/50"
        >
          {draggingBadge}
        </span>
      )}
      {interactiveResize && onResize && (
        <>
          <div
            role="slider"
            tabIndex={-1}
            aria-label="Kéo chỉnh chiều rộng"
            aria-valuemin={currentWidthUnit === "%" ? 5 : 40}
            aria-valuemax={currentWidthUnit === "%" ? 100 : isMobile ? 1200 : 2560}
            aria-valuenow={Math.round(currentWidth ?? 0)}
            onPointerDown={handlePointerDown("x")}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            style={{ touchAction: "none" }}
            className="absolute inset-y-2 right-0 z-20 w-3.5 cursor-ew-resize rounded-l bg-brand/0 transition hover:bg-brand/45 group-hover/resize:bg-brand/25"
          />
          <div
            role="slider"
            tabIndex={-1}
            aria-label="Kéo chỉnh chiều cao"
            aria-valuemin={currentHeightUnit === "%" ? 5 : 30}
            aria-valuemax={currentHeightUnit === "%" ? 100 : 1200}
            aria-valuenow={Math.round(currentHeight ?? 0)}
            onPointerDown={handlePointerDown("y")}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            style={{ touchAction: "none" }}
            className="absolute inset-x-2 bottom-0 z-20 h-3.5 cursor-ns-resize rounded-t bg-brand/0 transition hover:bg-brand/45 group-hover/resize:bg-brand/25"
          />
          <div
            role="slider"
            tabIndex={-1}
            aria-label="Kéo góc chỉnh kích thước"
            aria-valuemin={currentWidthUnit === "%" ? 5 : 40}
            aria-valuemax={currentWidthUnit === "%" ? 100 : isMobile ? 1200 : 2560}
            aria-valuenow={Math.round(currentWidth ?? 0)}
            onPointerDown={handlePointerDown("xy")}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            style={{ touchAction: "none" }}
            className="absolute bottom-0 right-0 z-30 grid size-6 cursor-nwse-resize place-items-end rounded-tl-lg bg-brand/85 p-1 text-brand-fg shadow-md transition hover:bg-brand"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
              <path
                d="M9 1L1 9M9 5L5 9"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </>
      )}
    </div>
  );
}

function LivePlacementContext({
  placement,
  previewAd,
  isMobile,
  widthStyle,
  heightStyle,
  objectFit,
  scale,
  stageWidth,
  stageHeight,
  currentWidth,
  currentWidthUnit,
  currentHeight,
  currentHeightUnit,
  onResize,
  onClick,
}: {
  placement: string;
  previewAd: ReturnType<typeof toCreativeRendererAd>;
  isMobile: boolean;
  widthStyle: string;
  heightStyle: string;
  objectFit: AdObjectFit;
  scale: number;
  stageWidth: number;
  stageHeight: number;
  currentWidth: number;
  currentWidthUnit: SizeUnit;
  currentHeight: number;
  currentHeightUnit: SizeUnit;
  onResize: (nextW: number, nextH: number) => void;
  onClick: () => void;
}) {
  const cols = isMobile ? 3 : 6;
  const pad = isMobile ? "p-3" : "px-8 py-5";

  const adNode = (
    <AdPreviewUnit
      previewAd={previewAd}
      isMobile={isMobile}
      widthStyle={widthStyle}
      heightStyle={heightStyle}
      objectFit={objectFit}
      showClose={placement === "catfish_bottom" || placement === "popup_overlay" || placement === "floating_corner"}
      compact={placement !== "hero_native" && placement !== "popup_overlay" && placement !== "interstitial"}
      interactiveResize
      scale={scale}
      stageWidth={stageWidth}
      stageHeight={stageHeight}
      currentWidth={currentWidth}
      currentWidthUnit={currentWidthUnit}
      currentHeight={currentHeight}
      currentHeightUnit={currentHeightUnit}
      onResize={onResize}
      onClick={onClick}
    />
  );

  return (
    <div className="relative flex h-full w-full flex-col bg-[#0b0d12] text-white">
      {/* Mini Navbar */}
      <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-black/60 px-4 py-2.5 text-xs">
        <span className="font-bold tracking-wide text-brand">VUAPHIM</span>
        <div className="flex gap-3 text-[11px] text-white/60">
          <span>Phim bộ</span>
          <span>Phim lẻ</span>
          {!isMobile && <span>Hoạt hình</span>}
          {!isMobile && <span>Thể loại</span>}
        </div>
      </div>

      {/* Mini Page Body */}
      <div className={`relative flex-1 space-y-5 overflow-hidden ${pad}`}>
        {(placement === "header_banner" || placement === "inline_section") &&
          (previewAd.bannerLayout === "wide" ? (
            <div className={`grid gap-3 py-1 ${isMobile ? "grid-cols-1" : "grid-cols-2"}`}>
              <div className="min-w-0">{adNode}</div>
              <div className="min-w-0 opacity-60">
                <AdPreviewUnit
                  previewAd={previewAd}
                  isMobile={isMobile}
                  widthStyle={widthStyle}
                  heightStyle={heightStyle}
                  compact
                  onClick={onClick}
                />
              </div>
            </div>
          ) : previewAd.bannerLayout === "square" ? (
            <div className={`grid gap-3 py-1 ${isMobile ? "grid-cols-2" : "grid-cols-4"}`}>
              <div className="aspect-square min-w-0">{adNode}</div>
              <div className="aspect-square rounded-xl border border-dashed border-white/15 bg-white/[0.03]" />
              {!isMobile && (
                <>
                  <div className="aspect-square rounded-xl border border-dashed border-white/15 bg-white/[0.03]" />
                  <div className="aspect-square rounded-xl border border-dashed border-white/15 bg-white/[0.03]" />
                </>
              )}
            </div>
          ) : (
            <div className="flex justify-center py-1">{adNode}</div>
          ))}

        {placement === "hero_native" && (
          <div className="relative flex justify-center overflow-hidden rounded-2xl border border-brand/40">
            {adNode}
          </div>
        )}

        {placement === "topic_native" && (
          <div className={`grid gap-3 ${isMobile ? "grid-cols-2" : "grid-cols-4"}`}>
            <div className="h-[110px] rounded-xl bg-gradient-to-br from-sky-500/35 to-blue-900/40 p-3 text-xs font-bold">
              Hành động
            </div>
            <div className="h-[110px] rounded-xl bg-gradient-to-br from-purple-500/35 to-indigo-900/40 p-3 text-xs font-bold">
              Kinh dị
            </div>
            <div className="flex items-center justify-center rounded-xl border border-dashed border-brand/40 bg-brand/5 p-1">
              {adNode}
            </div>
            {!isMobile && (
              <div className="h-[110px] rounded-xl bg-gradient-to-br from-emerald-500/35 to-teal-900/40 p-3 text-xs font-bold">
                Viễn tưởng
              </div>
            )}
          </div>
        )}

        {placement === "sponsor_row" && (
          <div className="space-y-4">
            <MiniMovieRow count={cols} label="Khám phá thể loại" />
            <div className="flex flex-wrap items-center justify-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div key={idx} className="shrink-0">
                  <AdPreviewUnit
                    previewAd={previewAd}
                    isMobile={isMobile}
                    widthStyle={widthStyle}
                    heightStyle={heightStyle}
                    compact
                    onClick={onClick}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {placement === "card_corner" && (
          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-white/75">Phim mới cập nhật</p>
            <div
              className="grid gap-3"
              style={{ gridTemplateColumns: `repeat(${isMobile ? 2 : 5}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: isMobile ? 2 : 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className="relative aspect-[2/3] overflow-hidden rounded-lg border border-white/15 bg-gradient-to-b from-slate-700 to-slate-900"
                >
                  {idx === 0 && (
                    <div className="absolute right-1.5 top-1.5 z-10">{adNode}</div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 p-2 text-[10px] font-medium">
                    Phim mẫu {idx + 1}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(placement === "mid_leaderboard" ||
          placement === "mid_double" ||
          placement === "bottom_double") && (
          <div className="space-y-5">
            <MiniMovieRow count={cols} label="Phim bộ mới cập nhật" />
            {placement === "mid_leaderboard" ? (
              <div className="flex justify-center py-1">{adNode}</div>
            ) : (
              <div className={`grid gap-3 ${isMobile ? "grid-cols-1" : "grid-cols-2"}`}>
                <div className="min-w-0">{adNode}</div>
                <div className="min-w-0">
                  <AdPreviewUnit
                    previewAd={previewAd}
                    isMobile={isMobile}
                    widthStyle={widthStyle}
                    heightStyle={heightStyle}
                    compact
                    onClick={onClick}
                  />
                </div>
              </div>
            )}
            <MiniMovieRow count={cols} label="Phim lẻ đặc sắc" />
          </div>
        )}

        {(placement === "sidebar_banner" || placement === "watch_below_player") && (
          <div className={`grid gap-4 ${isMobile || placement === "watch_below_player" ? "grid-cols-1" : "grid-cols-[1fr_320px]"}`}>
            <div className="space-y-3">
              <div className="grid aspect-video place-items-center rounded-xl border border-white/10 bg-black text-xs text-white/50">
                Trình phát phim 16:9
              </div>
              {placement === "watch_below_player" && <div>{adNode}</div>}
            </div>
            {placement === "sidebar_banner" && (
              <div className="space-y-3">
                {adNode}
                <div className="h-24 rounded-lg bg-white/5" />
              </div>
            )}
          </div>
        )}

        {placement === "catfish_bottom" && (
          <div className="space-y-5 pb-20">
            <MiniMovieRow count={cols} label="Đề xuất hôm nay" />
            <MiniMovieRow count={cols} label="Phim chiếu rạp" />
          </div>
        )}

        {(placement === "floating_corner" ||
          placement === "popup_overlay" ||
          placement === "interstitial" ||
          placement === "skin_takeover" ||
          placement.startsWith("player_") ||
          placement.startsWith("short_") ||
          placement === "popunder") && (
          <div className="space-y-4">
            <MiniMovieRow count={cols} label="Nội dung trang chủ / trình phát" />
            <div className="grid min-h-[180px] place-items-center rounded-xl border border-dashed border-white/15 bg-black/40 p-3">
              {adNode}
            </div>
          </div>
        )}
      </div>

      {/* Sticky Catfish Overlay inside preview */}
      {placement === "catfish_bottom" && (
        <div className="absolute inset-x-0 bottom-0 flex justify-center border-t border-white/10 bg-black/80 px-2 pb-2 pt-1.5 backdrop-blur-sm">
          {adNode}
        </div>
      )}
    </div>
  );
}

export function AdEditorDrawer({
  open,
  editingAd,
  focusPreview = false,
  canSave,
  canUpload,
  canDeleteMedia,
  onClose,
  onSaved,
  onNotify,
}: AdEditorDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <AdEditorForm
      key={`${editingAd?.id ?? "new"}-${focusPreview ? "preview" : "edit"}`}
      initial={buildInitialEditableAd(editingAd)}
      focusPreview={focusPreview}
      canSave={canSave}
      canUpload={canUpload}
      canDeleteMedia={canDeleteMedia}
      onClose={onClose}
      onSaved={onSaved}
      onNotify={onNotify}
    />,
    document.body,
  );
}

function AdEditorForm({
  initial,
  focusPreview,
  canSave,
  canUpload,
  canDeleteMedia,
  onClose,
  onSaved,
  onNotify,
}: {
  initial: EditableAdPayload;
  focusPreview: boolean;
  canSave: boolean;
  canUpload: boolean;
  canDeleteMedia: boolean;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (kind: "ok" | "err", text: string) => void;
}) {
  const [form, setForm] = useState<EditableAdPayload>(initial);
  const [previewMobile, setPreviewMobile] = useState(false);
  const [liveIframeMode, setLiveIframeMode] = useState(true);
  const [previewPath, setPreviewPath] = useState<string>(
    initial.scope === "adult" ? "/phim18" : "/",
  );
  const [previewInitialPath, setPreviewInitialPath] = useState<string>(
    initial.scope === "adult" ? "/phim18" : "/",
  );
  const [dims, setDims] = useState<PreviewDimState>(() => buildInitialDims(initial));
  const dimsRef = useRef<PreviewDimState>(dims);
  useEffect(() => {
    dimsRef.current = dims;
  }, [dims]);
  const [utm, setUtm] = useState({ source: "vuaphim", medium: "banner", campaign: "" });
  const [mediaTarget, setMediaTarget] = useState<"desktop" | "mobile" | null>(null);
  const [saving, setSaving] = useState(false);
  const previewPaneRef = useRef<HTMLDivElement | null>(null);

  const frameTargetWidth = previewMobile ? 390 : 1440;
  const frameTargetHeight = previewMobile ? 540 : 640;
  const { stageRef, scale } = useStageScale(frameTargetWidth, !liveIframeMode);

  useEffect(() => {
    if (focusPreview) {
      previewPaneRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [focusPreview]);

  const patch = useCallback((next: Partial<EditableAdPayload>) => {
    setForm((prev) => ({ ...prev, ...next }));
  }, []);

  const handleLiveOverlayChange = useCallback(
    (next: Partial<EditableAdPayload>) => {
      patch(next);
      setDims((prev) => {
        const updated = { ...prev };
        if (typeof next.widthPx === "number" && next.widthPx > 0) updated.desktopW = next.widthPx;
        if (typeof next.heightPx === "number" && next.heightPx > 0) updated.desktopH = next.heightPx;
        if (typeof next.mobileWidthPx === "number" && next.mobileWidthPx > 0) {
          updated.mobileW = next.mobileWidthPx;
        }
        if (typeof next.mobileHeightPx === "number" && next.mobileHeightPx > 0) {
          updated.mobileH = next.mobileHeightPx;
        }
        dimsRef.current = updated;
        return updated;
      });
    },
    [patch],
  );

  const syncDesktopToForm = useCallback(
    (nextW: number, nextWUnit: SizeUnit, nextH: number, nextHUnit: SizeUnit) => {
      const widthPx =
        nextWUnit === "%"
          ? Math.min(100, Math.max(5, Math.round(nextW)))
          : Math.round(nextW);
      const heightPx =
        nextHUnit === "%"
          ? Math.min(100, Math.max(5, Math.round(nextH)))
          : Math.round(nextH);
      patch({
        widthPx,
        heightPx,
        widthUnit: nextWUnit,
        heightUnit: nextHUnit,
      });
    },
    [patch],
  );

  const syncMobileToForm = useCallback(
    (nextW: number, nextWUnit: SizeUnit, nextH: number, nextHUnit: SizeUnit) => {
      const mobileWidthPx =
        nextWUnit === "%"
          ? Math.min(100, Math.max(5, Math.round(nextW)))
          : Math.round(nextW);
      const mobileHeightPx =
        nextHUnit === "%"
          ? Math.min(100, Math.max(5, Math.round(nextH)))
          : Math.round(nextH);
      patch({
        mobileWidthPx,
        mobileHeightPx,
        mobileWidthUnit: nextWUnit,
        mobileHeightUnit: nextHUnit,
      });
    },
    [patch],
  );

  const updateDesktopDim = useCallback(
    (partial: Partial<Pick<PreviewDimState, "desktopW" | "desktopWUnit" | "desktopH" | "desktopHUnit">>) => {
      const next = { ...dimsRef.current, ...partial };
      dimsRef.current = next;
      setDims(next);
      syncDesktopToForm(next.desktopW, next.desktopWUnit, next.desktopH, next.desktopHUnit);
    },
    [syncDesktopToForm],
  );

  const updateMobileDim = useCallback(
    (partial: Partial<Pick<PreviewDimState, "mobileW" | "mobileWUnit" | "mobileH" | "mobileHUnit">>) => {
      const next = { ...dimsRef.current, ...partial };
      dimsRef.current = next;
      setDims(next);
      syncMobileToForm(next.mobileW, next.mobileWUnit, next.mobileH, next.mobileHUnit);
    },
    [syncMobileToForm],
  );

  const handlePreviewResize = useCallback(
    (nextW: number, nextH: number) => {
      if (previewMobile) {
        updateMobileDim({ mobileW: nextW, mobileH: nextH });
      } else {
        updateDesktopDim({ desktopW: nextW, desktopH: nextH });
      }
    },
    [previewMobile, updateDesktopDim, updateMobileDim],
  );

  const handlePlacementChange = useCallback(
    (nextPlacement: AdPlacementPresetKey) => {
      const meta = getPlacementPresetMeta(nextPlacement);
      if (meta) {
        patch({
          placement: nextPlacement as AdPlacementType,
          widthPx: meta.desktopWidthPx,
          heightPx: meta.desktopHeightPx,
          widthUnit: "px",
          heightUnit: "px",
          mobileWidthPx: meta.mobileWidthPx,
          mobileHeightPx: meta.mobileHeightPx,
          mobileWidthUnit: "px",
          mobileHeightUnit: "px",
          skipDelaySeconds: nextPlacement === "catfish_bottom" ? 0 : form.skipDelaySeconds,
        });
        setDims({
          desktopW: meta.desktopWidthPx,
          desktopWUnit: "px",
          desktopH: meta.desktopHeightPx,
          desktopHUnit: "px",
          mobileW: meta.mobileWidthPx,
          mobileWUnit: "px",
          mobileH: meta.mobileHeightPx,
          mobileHUnit: "px",
        });
      } else {
        patch({ placement: nextPlacement as AdPlacementType });
      }
    },
    [form.skipDelaySeconds, patch],
  );

  const selectedGroup = useMemo(() => getPlacementGroup(form.placement), [form.placement]);
  const placementsInGroup = useMemo(
    () => PLACEMENT_OPTIONS.filter((opt) => opt.group === selectedGroup),
    [selectedGroup],
  );
  const activeObjectFit: AdObjectFit =
    form.objectFit === "fill" || form.objectFit === "contain" || form.objectFit === "cover"
      ? form.objectFit
      : "fill";
  const activePositionMode: AdPositionMode = form.positionMode === "free" ? "free" : "slot";

  const handleGroupChange = useCallback(
    (nextGroup: string) => {
      const first = PLACEMENT_OPTIONS.find((opt) => opt.group === nextGroup);
      if (first) handlePlacementChange(first.value);
      const isFixedGroup =
        nextGroup === "Trình phát" ||
        nextGroup === "Phim ngắn (9:16)" ||
        nextGroup === "Reels (18+)" ||
        nextGroup === "Trang xem" ||
        nextGroup === "Phòng xem chung";
      if (isFixedGroup) {
        patch({ positionMode: "slot", anchorId: "", triggerSelector: "" });
      }
      if (nextGroup === "Reels (18+)") {
        patch({ scope: "adult", positionMode: "slot" });
      }
    },
    [handlePlacementChange, patch],
  );
  const showSpecificSlotDropdown = placementsInGroup.length > 0;

  const handleApplyUtm = useCallback(() => {
    if (!form.targetUrl.trim()) {
      onNotify("err", "Hãy nhập Link đích trước khi gắn UTM.");
      return;
    }
    patch({ targetUrl: applyUtmParams(form.targetUrl, utm) });
    onNotify("ok", "Đã gắn tham số UTM vào Link đích.");
  }, [form.targetUrl, onNotify, patch, utm]);

  const handleMediaPick = useCallback(
    (asset: MediaAssetItem) => {
      if (mediaTarget === "mobile") patch({ mobileMediaUrl: asset.publicUrl });
      else patch({ mediaUrl: asset.publicUrl });
    },
    [mediaTarget, patch],
  );

  const closeMediaPicker = useCallback(() => setMediaTarget(null), []);
  const handlePreviewClick = useCallback(() => undefined, []);

  const previewAd = useMemo(() => toCreativeRendererAd(form), [form]);
  const presetMeta = useMemo(() => getPlacementPresetMeta(form.placement), [form.placement]);

  const activeWStyle = formatCssDim(
    previewMobile ? dims.mobileW : dims.desktopW,
    previewMobile ? dims.mobileWUnit : dims.desktopWUnit,
  );
  const activeHStyle = formatCssDim(
    previewMobile ? dims.mobileH : dims.desktopH,
    previewMobile ? dims.mobileHUnit : dims.desktopHUnit,
  );

  const handleSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!canSave || saving) return;
      setSaving(true);
      try {
        await saveAdItem(form);
        broadcastLiveConfigSync();
        onNotify("ok", form.id ? "Đã cập nhật chiến dịch quảng cáo." : "Đã tạo chiến dịch quảng cáo mới.");
        onSaved();
        onClose();
      } catch (err) {
        onNotify("err", err instanceof AdminApiError ? err.message : "Không lưu được quảng cáo.");
      } finally {
        setSaving(false);
      }
    },
    [canSave, form, onClose, onNotify, onSaved, saving],
  );

  return (
    <div className="fixed inset-0 z-[120] flex justify-end">
      <div onClick={onClose} className="fixed inset-0 bg-black/75 backdrop-blur-xs" aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={form.id ? "Chỉnh sửa chiến dịch quảng cáo" : "Tạo chiến dịch quảng cáo mới"}
        className={`relative z-10 flex h-full w-full flex-col border-l border-border bg-surface shadow-2xl transition-[max-width] duration-200 ${
          liveIframeMode ? "max-w-[96vw]" : "max-w-6xl"
        }`}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold text-fg">
              {form.id ? `Chỉnh sửa: ${form.title}` : "Tạo chiến dịch quảng cáo mới"}
            </h3>
            <p className="mt-0.5 truncate text-xs text-muted">
              {PLACEMENT_LABEL_MAP.get(form.placement) ?? form.placement}
              {presetMeta ? ` · Gợi ý ${presetMeta.sizeTag}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-chip text-fg hover:bg-chip-hover"
          >
            <CloseIcon width={16} height={16} />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:overflow-hidden">
          {/* Interactive Live Preview Column */}
          <div
            ref={previewPaneRef}
            className={`flex flex-col gap-3 border-b border-border bg-canvas/80 p-4 text-xs lg:overflow-y-auto lg:border-b-0 lg:border-r ${
              focusPreview ? "ring-2 ring-inset ring-brand/50" : ""
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg">
                  {liveIframeMode ? "Xem & kéo thả trực tiếp trên web thật" : "Xem trước trực tiếp (60fps)"}
                </span>
                <p className="text-[10px] text-muted">
                  {liveIframeMode
                    ? "Kéo trực tiếp banner để đặt toạ độ X/Y (%) và kéo 8 chấm vàng để co giãn tự do"
                    : `Khung ${previewMobile ? "Điện thoại 390px" : "Máy tính 1440px"} · tỉ lệ ${Math.round(scale * 100)}%`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={liveIframeMode}
                  onClick={() => setLiveIframeMode((v) => !v)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                    liveIframeMode
                      ? "border-brand bg-brand text-brand-fg shadow"
                      : "border-brand/50 bg-brand/10 text-brand hover:bg-brand hover:text-brand-fg"
                  }`}
                >
                  {liveIframeMode ? "Quay về khung mock" : "Xem & kéo thả trên web thật"}
                </button>
                {!liveIframeMode && (
                  <div className="inline-flex rounded-full border border-border bg-surface p-0.5">
                    <button
                      type="button"
                      onClick={() => setPreviewMobile(false)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        !previewMobile ? "bg-brand text-brand-fg" : "text-muted hover:text-fg"
                      }`}
                    >
                      Máy tính (1440px)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMobile(true)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        previewMobile ? "bg-brand text-brand-fg" : "text-muted hover:text-fg"
                      }`}
                    >
                      Điện thoại (390px)
                    </button>
                  </div>
                )}
              </div>
            </div>

            {liveIframeMode ? (
              <LiveResponsivePreview
                previewMode="iframe"
                interactiveAdOverlay
                initialPath={previewInitialPath}
                activeAd={form}
                onChangeAdLayout={handleLiveOverlayChange}
                onPathChange={setPreviewPath}
                frameHeightPx={520}
              />
            ) : (
            /* Scaled viewport preview stage */
            <div
              ref={stageRef}
              className="flex w-full justify-center overflow-hidden rounded-2xl border border-border bg-[#07090d] p-1"
            >
              <div
                style={{
                  width: `${Math.round(frameTargetWidth * scale)}px`,
                  height: `${Math.round(frameTargetHeight * scale)}px`,
                }}
                className="relative overflow-hidden rounded-xl border border-white/10 shadow-2xl"
              >
                <div
                  style={{
                    width: `${frameTargetWidth}px`,
                    height: `${frameTargetHeight}px`,
                    transform: `scale(${scale})`,
                    transformOrigin: "top left",
                  }}
                >
                  <LivePlacementContext
                    placement={form.placement}
                    previewAd={previewAd}
                    isMobile={previewMobile}
                    widthStyle={activeWStyle}
                    heightStyle={activeHStyle}
                    objectFit={activeObjectFit}
                    scale={scale}
                    stageWidth={frameTargetWidth}
                    stageHeight={frameTargetHeight}
                    currentWidth={previewMobile ? dims.mobileW : dims.desktopW}
                    currentWidthUnit={previewMobile ? dims.mobileWUnit : dims.desktopWUnit}
                    currentHeight={previewMobile ? dims.mobileH : dims.desktopH}
                    currentHeightUnit={previewMobile ? dims.mobileHUnit : dims.desktopHUnit}
                    onResize={handlePreviewResize}
                    onClick={handlePreviewClick}
                  />
                </div>
              </div>
            </div>
            )}

            {/* Da xoa khoi Kich thuoc nhanh & slider trung lap ben duoi — chinh truc tiep tren khung web that */}
          </div>

          {/* Form Column */}
          <form onSubmit={handleSubmit} className="min-w-0 space-y-5 overflow-x-hidden p-5 text-xs lg:overflow-y-auto">
            <section className="grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="text-muted">Tên chiến dịch</span>
                <input required disabled={!canSave} value={form.title} onChange={(e) => patch({ title: e.target.value })} placeholder="VD: Banner Nhà tài trợ Header T12" className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
              </label>
              <label className="block">
                <span className="text-muted">1. Nhóm vị trí</span>
                <select
                  disabled={!canSave}
                  value={selectedGroup}
                  onChange={(e) => handleGroupChange(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg"
                >
                  {PLACEMENT_GROUPS.map((group) => (
                    <option key={group} value={group}>
                      {group}
                    </option>
                  ))}
                </select>
              </label>
              {showSpecificSlotDropdown ? (
                <label className="block">
                  <span className="text-muted">2. Vị trí cụ thể</span>
                  <select
                    disabled={!canSave}
                    value={form.placement}
                    onChange={(e) => handlePlacementChange(e.target.value as AdPlacementPresetKey)}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg"
                  >
                    <optgroup label={`Slot chính · ${selectedGroup}`}>
                      {placementsInGroup.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}{opt.sizeTag ? ` (${opt.sizeTag})` : ""}
                        </option>
                      ))}
                      {!isCleanPlacementKey(form.placement) && (
                        <option value={form.placement}>
                          Vị trí cũ ({form.placement}) — hãy chọn lại
                        </option>
                      )}
                    </optgroup>
                  </select>
                </label>
              ) : (
                <div className="rounded-xl border border-dashed border-brand/40 bg-brand/5 px-3 py-2 text-[11px] leading-relaxed text-fg/85">
                  {selectedGroup === "Lớp phủ & Popup" ? (
                    <>
                      <strong className="text-brand">Chọn trực tiếp trên Preview:</strong> giữ chuột ~3 giây vào bất kỳ nút nào trên khung xem trước để gắn popup.
                      {form.triggerLabel && (
                        <span className="mt-1 block font-semibold text-emerald-300">
                          Đã gắn: {form.triggerLabel}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <strong className="text-brand">Kéo thả trực tiếp trên Preview:</strong> thả banner lên mục phim để tự chèn vào luồng trang và đẩy nội dung xuống (không đè chữ).
                      {form.anchorId && (
                        <span className="mt-1 block font-semibold text-emerald-300">
                          Đang neo: {form.anchorSide === "before" ? "Trước" : "Sau"} #{form.anchorId}
                        </span>
                      )}
                    </>
                  )}
                </div>
              )}

              {!isCleanPlacementKey(form.placement) && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 sm:col-span-2">
                  Chiến dịch này đang dùng vị trí cũ (<code>{form.placement}</code>). Hãy chọn lại một vị trí mới ở danh sách trên để hoạt động ổn định.
                </div>
              )}

              {((form.scope === "adult" && !previewPath.startsWith("/phim18")) ||
                (form.scope === "main" && previewPath.startsWith("/phim18"))) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-200 sm:col-span-2">
                  <span>
                    Phạm vi <strong>{form.scope === "adult" ? "Chỉ 18+" : "Chỉ phổ thông"}</strong> đang lệch trang xem trước (<code>{previewPath}</code>).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const target = form.scope === "adult" ? "/phim18" : "/";
                      setPreviewInitialPath(target);
                      setPreviewPath(target);
                    }}
                    className="rounded-md bg-red-500/25 px-2 py-0.5 font-bold text-white hover:bg-red-500/40"
                  >
                    Chuyển sang {form.scope === "adult" ? "/phim18" : "/"}
                  </button>
                </div>
              )}

              {(form.mediaType === "image" || form.mediaType === "animated_image") &&
                (!form.mediaUrl.trim() || /\.m3u8(\?|$)/i.test(form.mediaUrl.trim())) && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 sm:col-span-2">
                    {form.mediaUrl.trim()
                      ? "URL Media đang là luồng .m3u8 (video), không hiển thị được dưới dạng ảnh tĩnh."
                      : "Chưa nhập URL ảnh quảng cáo (Media Desktop)."}
                  </div>
                )}

              {(form.placement.startsWith("popup_") || form.placement.startsWith("room_popup_")) &&
                !form.targetUrl.trim() &&
                !form.mediaUrl.trim() && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 sm:col-span-2">
                    Chiến dịch Popup cần có Link đích (Target URL) hoặc ảnh Media để hiển thị khi người dùng bấm.
                  </div>
                )}

              <div className="grid gap-3 rounded-xl border border-brand/25 bg-brand/5 p-3 sm:col-span-2 sm:grid-cols-2">
                <label className="block">
                  <span className="font-semibold text-fg">Chế độ đặt vị trí</span>
                  <select
                    disabled={!canSave}
                    value={activePositionMode}
                    onChange={(e) => {
                      const nextMode = e.target.value as AdPositionMode;
                      patch(
                        nextMode === "free"
                          ? {
                              positionMode: "free",
                              xPct: form.xPct ?? 50,
                              yPct: form.yPct ?? 50,
                            }
                          : { positionMode: "slot" },
                      );
                    }}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg"
                  >
                    <option value="slot">Theo slot cố định</option>
                    <option value="free">Tự do (kéo thả chuột)</option>
                  </select>
                </label>

                <label className="block">
                  <span className="font-semibold text-fg">Co giãn ảnh (objectFit)</span>
                  <select
                    disabled={!canSave}
                    value={activeObjectFit}
                    onChange={(e) => patch({ objectFit: e.target.value as AdObjectFit })}
                    className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg"
                  >
                    <option value="contain">Giữ nguyên ảnh (contain)</option>
                    <option value="cover">Lấp đầy khung (cover)</option>
                    <option value="fill">Ép tự do ngang/dọc (fill)</option>
                  </select>
                </label>

                {activePositionMode === "free" && (
                  <>
                    <label className="block">
                      <div className="flex items-center justify-between text-muted">
                        <span>Tọa độ X (%)</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          disabled={!canSave}
                          value={form.xPct ?? 50}
                          onChange={(e) =>
                            patch({ xPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })
                          }
                          className="w-16 rounded-md border border-border bg-canvas px-1.5 py-0.5 text-right text-[11px] text-fg"
                        />
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={0.5}
                        disabled={!canSave}
                        value={form.xPct ?? 50}
                        onChange={(e) => patch({ xPct: Number(e.target.value) })}
                        className="mt-1.5 w-full accent-[var(--brand)]"
                      />
                    </label>
                    <label className="block">
                      <div className="flex items-center justify-between text-muted">
                        <span>Tọa độ Y (%)</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.5}
                          disabled={!canSave}
                          value={form.yPct ?? 50}
                          onChange={(e) =>
                            patch({ yPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })
                          }
                          className="w-16 rounded-md border border-border bg-canvas px-1.5 py-0.5 text-right text-[11px] text-fg"
                        />
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={0.5}
                        disabled={!canSave}
                        value={form.yPct ?? 50}
                        onChange={(e) => patch({ yPct: Number(e.target.value) })}
                        className="mt-1.5 w-full accent-[var(--brand)]"
                      />
                    </label>
                  </>
                )}
                <div className="grid gap-2 border-t border-brand/20 pt-2.5 sm:col-span-2 sm:grid-cols-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-muted">Rộng Desktop (px)</span>
                      <input
                        type="number"
                        min={24}
                        max={2560}
                        disabled={!canSave}
                        value={dims.desktopW}
                        onChange={(e) => {
                          const v = Math.max(24, Number(e.target.value) || 0);
                          setDims((prev) => ({ ...prev, desktopW: v }));
                          syncDesktopToForm(v, dims.desktopWUnit, dims.desktopH, dims.desktopHUnit);
                        }}
                        className="mt-1 w-full rounded-lg border border-border bg-canvas px-2 py-1.5 text-fg"
                      />
                    </label>
                    <label className="block">
                      <span className="text-muted">Cao Desktop (px)</span>
                      <input
                        type="number"
                        min={24}
                        max={1600}
                        disabled={!canSave}
                        value={dims.desktopH}
                        onChange={(e) => {
                          const v = Math.max(24, Number(e.target.value) || 0);
                          setDims((prev) => ({ ...prev, desktopH: v }));
                          syncDesktopToForm(dims.desktopW, dims.desktopWUnit, v, dims.desktopHUnit);
                        }}
                        className="mt-1 w-full rounded-lg border border-border bg-canvas px-2 py-1.5 text-fg"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-muted">Rộng Mobile (px)</span>
                      <input
                        type="number"
                        min={24}
                        max={1200}
                        disabled={!canSave}
                        value={dims.mobileW}
                        onChange={(e) => {
                          const v = Math.max(24, Number(e.target.value) || 0);
                          setDims((prev) => ({ ...prev, mobileW: v }));
                          syncMobileToForm(v, dims.mobileWUnit, dims.mobileH, dims.mobileHUnit);
                        }}
                        className="mt-1 w-full rounded-lg border border-border bg-canvas px-2 py-1.5 text-fg"
                      />
                    </label>
                    <label className="block">
                      <span className="text-muted">Cao Mobile (px)</span>
                      <input
                        type="number"
                        min={24}
                        max={1200}
                        disabled={!canSave}
                        value={dims.mobileH}
                        onChange={(e) => {
                          const v = Math.max(24, Number(e.target.value) || 0);
                          setDims((prev) => ({ ...prev, mobileH: v }));
                          syncMobileToForm(dims.mobileW, dims.mobileWUnit, v, dims.mobileHUnit);
                        }}
                        className="mt-1 w-full rounded-lg border border-border bg-canvas px-2 py-1.5 text-fg"
                      />
                    </label>
                  </div>
                </div>
              </div>
              <div className="sm:col-span-2">
                <span className="text-muted">Kiểu banner</span>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!canSave}
                    onClick={() => patch({ bannerLayout: null })}
                    className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
                      !form.bannerLayout
                        ? "border-brand bg-brand text-brand-fg"
                        : "border-border bg-canvas text-muted hover:text-fg"
                    }`}
                  >
                    Mặc định
                  </button>
                  <button
                    type="button"
                    disabled={!canSave}
                    onClick={() => patch({ bannerLayout: "square" })}
                    className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
                      form.bannerLayout === "square"
                        ? "border-brand bg-brand text-brand-fg"
                        : "border-border bg-canvas text-muted hover:text-fg"
                    }`}
                  >
                    Ô vuông (1:1)
                  </button>
                  <button
                    type="button"
                    disabled={!canSave}
                    onClick={() => patch({ bannerLayout: "wide" })}
                    className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
                      form.bannerLayout === "wide"
                        ? "border-brand bg-brand text-brand-fg"
                        : "border-border bg-canvas text-muted hover:text-fg"
                    }`}
                  >
                    Banner ngang (2 cột như mẫu)
                  </button>
                </div>
              </div>
              <label className="block sm:col-span-2">
                <span className="text-muted">Định dạng nội dung</span>
                <select disabled={!canSave} value={form.mediaType} onChange={(e) => patch({ mediaType: e.target.value as AdMediaType })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg">
                  <option value="image">Ảnh tĩnh</option>
                  <option value="animated_image">Ảnh động GIF / WEBP</option>
                  <option value="video">Video MP4</option>
                  <option value="vast_xml">VAST XML URL</option>
                  <option value="custom_html">HTML Sandbox</option>
                  <option value="iframe">Iframe Sandbox</option>
                </select>
              </label>

              <label className="block">
                <span className="text-muted">URL Media Desktop / Iframe</span>
                <div className="mt-1 flex gap-1.5">
                  <input disabled={!canSave} value={form.mediaUrl} onChange={(e) => patch({ mediaUrl: e.target.value })} placeholder="https://... hoặc /api/..." className="min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                  {canSave && <button type="button" onClick={() => setMediaTarget("desktop")} className="shrink-0 rounded-xl border border-border bg-chip px-2.5 py-2 font-semibold text-fg">Thư viện</button>}
                </div>
              </label>

              <label className="block">
                <span className="text-muted">URL Media Mobile (tuỳ chọn)</span>
                <div className="mt-1 flex gap-1.5">
                  <input disabled={!canSave} value={form.mobileMediaUrl} onChange={(e) => patch({ mobileMediaUrl: e.target.value })} placeholder="https://... hoặc /api/..." className="min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                  {canSave && <button type="button" onClick={() => setMediaTarget("mobile")} className="shrink-0 rounded-xl border border-border bg-chip px-2.5 py-2 font-semibold text-fg">Thư viện</button>}
                </div>
              </label>

              {form.mediaType === "vast_xml" && (
                <label className="block sm:col-span-2">
                  <span className="text-muted">VAST XML URL</span>
                  <input disabled={!canSave} value={form.vastUrl} onChange={(e) => patch({ vastUrl: e.target.value })} placeholder="https://.../vast.xml" className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                </label>
              )}
              {form.mediaType === "custom_html" && (
                <label className="block sm:col-span-2">
                  <span className="text-muted">Mã HTML Sandbox</span>
                  <textarea rows={3} disabled={!canSave} value={form.htmlContent} onChange={(e) => patch({ htmlContent: e.target.value })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 font-mono text-fg" />
                </label>
              )}
            </section>

            <section className="space-y-2.5 rounded-xl border border-border bg-canvas/50 p-3.5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className="text-muted">Link đích (Target URL)</span>
                  <input disabled={!canSave} value={form.targetUrl} onChange={(e) => patch({ targetUrl: e.target.value })} placeholder="https://partner.example.com" className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                </label>
                <label className="block">
                  <span className="text-muted">Nút CTA</span>
                  <input disabled={!canSave} value={form.ctaText} onChange={(e) => patch({ ctaText: e.target.value })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                </label>
                <label className="block">
                  <span className="text-muted">Nhãn góc (Badge)</span>
                  <input disabled={!canSave} value={form.badgeLabel} onChange={(e) => patch({ badgeLabel: e.target.value })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                </label>
              </div>
              <div className="grid gap-2 border-t border-border pt-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <input value={utm.source} onChange={(e) => setUtm({ ...utm, source: e.target.value })} placeholder="utm_source" className="min-w-0 w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-fg" />
                <input value={utm.medium} onChange={(e) => setUtm({ ...utm, medium: e.target.value })} placeholder="utm_medium" className="min-w-0 w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-fg" />
                <input value={utm.campaign} onChange={(e) => setUtm({ ...utm, campaign: e.target.value })} placeholder="utm_campaign" className="min-w-0 w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-fg" />
                <button type="button" onClick={handleApplyUtm} className="shrink-0 rounded-lg bg-brand/20 px-3 py-1.5 font-bold text-brand hover:bg-brand hover:text-brand-fg">Gắn UTM</button>
              </div>
            </section>

            {/* Da go bo luoi 3x3 Neo vi tri / Offset / Nut dong; vi tri & kich thuoc chinh truc tiep tren LivePreview ben trai */}

            <section className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-muted">Thiết bị mục tiêu</span>
                <select disabled={!canSave} value={form.deviceTarget} onChange={(e) => patch({ deviceTarget: e.target.value as AdInputPayload["deviceTarget"] })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg">
                  <option value="all">Tất cả thiết bị</option>
                  <option value="desktop">Chỉ Desktop</option>
                  <option value="mobile">Chỉ Mobile</option>
                </select>
              </label>
              <label className="block">
                <span className="text-muted">Phạm vi hiển thị (Scope)</span>
                <select disabled={!canSave} value={form.scope} onChange={(e) => patch({ scope: e.target.value as AdInputPayload["scope"] })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg">
                  <option value="all">Toàn hệ thống (Phổ thông + 18+)</option>
                  <option value="main">Chỉ khu phổ thông (trừ 18+)</option>
                  <option value="adult">Chỉ khu vực 18+ (/phim18)</option>
                </select>
              </label>
              <label className="block">
                <span className="text-muted">Quốc gia mục tiêu (VD: VN,US)</span>
                <input disabled={!canSave} value={form.targetCountries} onChange={(e) => patch({ targetCountries: e.target.value })} placeholder="Trống = mọi quốc gia" className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                <span className="mt-0.5 block text-[10px] text-muted">Cần Cloudflare (CF-IPCountry); trên localhost để trống.</span>
              </label>
              <label className="block">
                <span className="text-muted">Chỉ hiện ở đường dẫn (includePaths)</span>
                <input disabled={!canSave} value={form.includePaths} onChange={(e) => patch({ includePaths: e.target.value })} placeholder="Trống = mọi trang" className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                <span className="mt-0.5 block text-[10px] text-muted">Để trống để áp dụng cho toàn bộ trang (gồm /phim18, /phim-ngan).</span>
              </label>
              <label className="block">
                <span className="text-muted">Loại trừ đường dẫn (excludePaths)</span>
                <input disabled={!canSave} value={form.excludePaths} onChange={(e) => patch({ excludePaths: e.target.value })} placeholder="/admin,/cms" className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
              </label>
              <label className="block">
                <span className="text-muted">Thời gian lặp lại mỗi tài khoản (phút)</span>
                <input type="number" min={0} max={1440} disabled={!canSave} value={form.cooldownMinutes} onChange={(e) => patch({ cooldownMinutes: Number(e.target.value) || 0 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
                <span className="mt-0.5 block text-[10px] text-muted">0 = lặp lại mỗi lần dừng / bấm; 2–5 = mỗi tài khoản cách nhau 2–5 phút.</span>
              </label>
              <label className="block">
                <span className="text-muted">Giới hạn hiển thị / giờ (0 = không giới hạn)</span>
                <input type="number" min={0} max={999} disabled={!canSave} value={form.maxImpressionsPerHour} onChange={(e) => patch({ maxImpressionsPerHour: Number(e.target.value) || 0 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
              </label>
              <label className="block">
                <span className="text-muted">Trọng số A/B Weight ({form.weight})</span>
                <input type="range" min={1} max={100} disabled={!canSave} value={form.weight} onChange={(e) => patch({ weight: Number(e.target.value) })} className="mt-2.5 w-full accent-[var(--brand)]" />
              </label>
              <label className="block">
                <span className="text-muted">Ưu tiên (1–999)</span>
                <input type="number" min={1} max={999} disabled={!canSave} value={form.priority} onChange={(e) => patch({ priority: Number(e.target.value) || 50 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg" />
              </label>
              {(form.placement === "player_midroll" ||
                form.placement === "short_midroll" ||
                form.placement === "room_video_midroll") && (
                <div className="grid gap-3 rounded-xl border border-brand/25 bg-brand/5 p-3 sm:col-span-2 sm:grid-cols-3">
                  <label className="block">
                    <span className="text-muted">Kiểu chèn Mid-roll</span>
                    <select disabled={!canSave} value={form.midrollMode} onChange={(e) => patch({ midrollMode: e.target.value as AdInputPayload["midrollMode"] })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg">
                      <option value="once">Một lần, tại giây cố định</option>
                      <option value="interval">Lặp lại mỗi N phút</option>
                      <option value="percent">Tại % thời lượng tập</option>
                    </select>
                  </label>
                  {form.midrollMode === "once" && (
                    <label className="block">
                      <span className="text-muted">Chèn tại giây thứ</span>
                      <input type="number" min={0} max={7200} disabled={!canSave} value={form.midrollAtSeconds} onChange={(e) => patch({ midrollAtSeconds: Number(e.target.value) || 0 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg" />
                    </label>
                  )}
                  {form.midrollMode === "interval" && (
                    <label className="block">
                      <span className="text-muted">Mỗi bao nhiêu phút (tối thiểu 1)</span>
                      <input type="number" min={1} max={120} disabled={!canSave} value={form.midrollIntervalMinutes} onChange={(e) => patch({ midrollIntervalMinutes: Number(e.target.value) || 0 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg" />
                    </label>
                  )}
                  {form.midrollMode === "percent" && (
                    <label className="block">
                      <span className="text-muted">Tại % thời lượng (1–99)</span>
                      <input type="number" min={1} max={99} disabled={!canSave} value={form.midrollPercent} onChange={(e) => patch({ midrollPercent: Number(e.target.value) || 0 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg" />
                    </label>
                  )}
                  <label className="block">
                    <span className="text-muted">Tối đa quảng cáo / tập</span>
                    <input type="number" min={1} max={20} disabled={!canSave} value={form.maxAdsPerEpisode} onChange={(e) => patch({ maxAdsPerEpisode: Number(e.target.value) || 1 })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg" />
                  </label>
                </div>
              )}
              {form.placement === "short_feed_ad" && (
                <div className="grid gap-3 rounded-xl border border-brand/25 bg-brand/5 p-3 sm:col-span-2 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-muted">Chèn sau mỗi bao nhiêu tập</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      disabled={!canSave}
                      placeholder="3"
                      value={form.midrollAtSeconds > 0 ? form.midrollAtSeconds : ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        patch({ midrollAtSeconds: raw === "" ? 0 : Math.min(50, Math.max(1, Number(raw) || 1)) });
                      }}
                      className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg"
                    />
                    <span className="mt-1 block text-[11px] text-muted">
                      Mặc định: mỗi 3 tập nếu để trống hoặc 0.
                    </span>
                  </label>
                  <label className="block">
                    <span className="text-muted">Tối đa số lần hiển thị mỗi phim (0 = không giới hạn)</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      disabled={!canSave}
                      value={form.maxAdsPerEpisode}
                      onChange={(e) =>
                        patch({ maxAdsPerEpisode: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })
                      }
                      className="mt-1 w-full rounded-xl border border-border bg-canvas px-2.5 py-2 text-fg"
                    />
                  </label>
                </div>
              )}
              <label className="block">
                <span className="text-muted">Bắt đầu lịch chạy</span>
                <input type="datetime-local" disabled={!canSave} value={toLocalDateTimeInput(form.startAt)} onChange={(e) => patch({ startAt: fromLocalDateTimeInput(e.target.value) })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
              </label>
              <label className="block">
                <span className="text-muted">Kết thúc lịch chạy</span>
                <input type="datetime-local" disabled={!canSave} value={toLocalDateTimeInput(form.endAt)} onChange={(e) => patch({ endAt: fromLocalDateTimeInput(e.target.value) })} className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-fg" />
              </label>
            </section>

            <div className="flex flex-wrap gap-4 border-t border-border pt-3">
              <label className="flex items-center gap-2 font-semibold text-fg">
                <input type="checkbox" disabled={!canSave} checked={form.isActive} onChange={(e) => patch({ isActive: e.target.checked })} />
                Kích hoạt chiến dịch
              </label>
              <label className="flex items-center gap-2 text-fg">
                <input type="checkbox" disabled={!canSave} checked={form.allowClose} onChange={(e) => patch({ allowClose: e.target.checked })} />
                Cho phép nút đóng [X]
              </label>
              <label className="flex items-center gap-2 text-fg">
                <input type="checkbox" disabled={!canSave} checked={form.openInNewTab} onChange={(e) => patch({ openInNewTab: e.target.checked })} />
                Mở link tab mới
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
              <button type="button" onClick={onClose} className="rounded-full bg-chip px-4 py-2 font-semibold text-fg hover:bg-chip-hover">Đóng</button>
              {canSave && (
                <button type="submit" disabled={saving} className="rounded-full bg-brand px-5 py-2 font-bold text-brand-fg hover:brightness-110 disabled:opacity-45">
                  {saving ? "Đang lưu…" : form.id ? "Lưu thay đổi" : "Tạo chiến dịch"}
                </button>
              )}
            </div>
          </form>
        </div>
      </aside>

      <MediaLibraryModal
        open={Boolean(mediaTarget)}
        acceptKind={form.mediaType === "video" ? "video" : "image"}
        title={mediaTarget === "mobile" ? "Chọn Media Mobile" : "Chọn Media Desktop"}
        canUpload={canUpload}
        canDelete={canDeleteMedia}
        onClose={closeMediaPicker}
        onSelect={handleMediaPick}
        onNotify={onNotify}
      />
    </div>
  );
}
