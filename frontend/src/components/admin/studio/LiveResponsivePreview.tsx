/* Lucian UX/UI Prompt #257 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#257 */
"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { buildPopupTriggerDescriptor } from "@/lib/ad-inflow";
import type {
  AdInputPayload,
  AdItem,
  HeroSlideItem,
  SiteConfig,
  StudioConfig,
} from "../shared/admin-types";
import { LivePreviewContent } from "./LivePreviewContent";

export type AdPositionMode = "slot" | "free";
export type AdObjectFit = "cover" | "contain" | "fill";

export interface AdLayoutFields {
  positionMode?: AdPositionMode | null;
  xPct?: number | null;
  yPct?: number | null;
  objectFit?: AdObjectFit | null;
  anchorId?: string | null;
  anchorSide?: "before" | "after" | null;
  triggerSelector?: string | null;
  triggerPath?: string | null;
  triggerLabel?: string | null;
}

export type EditableAdPayload = AdInputPayload & AdLayoutFields;

const DEVICE_PRESETS = [
  { id: "mobile", label: "Di động (390px)", width: 390 },
  { id: "tablet", label: "Máy tính bảng (768px)", width: 768 },
  { id: "desktop", label: "Máy tính (1280px)", width: 1280 },
  { id: "wide", label: "Màn rộng (1440px)", width: 1440 },
] as const;

type DevicePresetId = (typeof DEVICE_PRESETS)[number]["id"];

const PAGE_PRESETS = [
  { path: "/", label: "Trang chủ (/)" },
  { path: "/phimhay", label: "Phim hay (/phimhay)" },
  { path: "/phim18", label: "Phim 18+ (/phim18)" },
  { path: "/phim18/video", label: "Phim sex 18+ (/phim18/video)" },
  { path: "/phim18/hentai", label: "Hentai 18+ (/phim18/hentai)" },
  { path: "/phim18/clip-ngan", label: "Reels 18+ (/phim18/clip-ngan)" },
  { path: "/phim-ngan", label: "Phim ngắn (/phim-ngan)" },
  { path: "/duyet", label: "Duyệt phim (/duyet)" },
  { path: "/tim-kiem", label: "Tìm kiếm (/tim-kiem)" },
  { path: "/xem-chung", label: "Xem chung (/xem-chung)" },
  { path: "/phim18/xem-chung", label: "Xem chung 18+ (/phim18/xem-chung)" },
] as const;

const BREAKPOINTS: Array<[number, string]> = [
  [640, "sm"],
  [768, "md"],
  [1024, "lg"],
  [1280, "xl"],
];
const MIN_W = 320;
const MAX_W = 1440;
const MOBILE_BREAKPOINT = 768;

const DESKTOP_MIN_W = 40;
const DESKTOP_MAX_W = 2560;
const DESKTOP_MIN_H = 30;
const DESKTOP_MAX_H = 1200;
const MOBILE_MIN_W = 40;
const MOBILE_MAX_W = 1200;
const MOBILE_MIN_H = 30;
const MOBILE_MAX_H = 1200;

type ResizeHandleId = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_HANDLES: ReadonlyArray<{
  id: ResizeHandleId;
  label: string;
  cursor: string;
  posStyle: CSSProperties;
}> = [
  { id: "n", label: "Kéo cạnh trên", cursor: "ns-resize", posStyle: { top: 0, left: "50%", transform: "translate(-50%, -50%)" } },
  { id: "s", label: "Kéo cạnh dưới", cursor: "ns-resize", posStyle: { bottom: 0, left: "50%", transform: "translate(-50%, 50%)" } },
  { id: "e", label: "Kéo cạnh phải", cursor: "ew-resize", posStyle: { right: 0, top: "50%", transform: "translate(50%, -50%)" } },
  { id: "w", label: "Kéo cạnh trái", cursor: "ew-resize", posStyle: { left: 0, top: "50%", transform: "translate(-50%, -50%)" } },
  { id: "ne", label: "Kéo góc trên phải", cursor: "nesw-resize", posStyle: { top: 0, right: 0, transform: "translate(50%, -50%)" } },
  { id: "nw", label: "Kéo góc trên trái", cursor: "nwse-resize", posStyle: { top: 0, left: 0, transform: "translate(-50%, -50%)" } },
  { id: "se", label: "Kéo góc dưới phải", cursor: "nwse-resize", posStyle: { bottom: 0, right: 0, transform: "translate(50%, 50%)" } },
  { id: "sw", label: "Kéo góc dưới trái", cursor: "nesw-resize", posStyle: { bottom: 0, left: 0, transform: "translate(-50%, 50%)" } },
];

function zoneOf(width: number): number {
  let zone = 0;
  BREAKPOINTS.forEach(([bp], idx) => {
    if (width >= bp) zone = idx + 1;
  });
  return zone;
}

function zoneLabelOf(width: number): string {
  if (width >= 1280) return "xl";
  if (width >= 1024) return "lg";
  if (width >= 768) return "md";
  return width >= 640 ? "sm" : "xs";
}

function clampNum(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Chuan hoa duong dan noi bo cung goc, tranh URL ngoai hoac double-slash. */
function normalizeInternalPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("//")) {
    return "/";
  }
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withSlash.replace(/^\/+/, "/");
}

function buildIframeSrc(rawPath: string, reloadNonce: number): string {
  const safePath = normalizeInternalPath(rawPath);
  const url = new URL(safePath, "http://preview.local");
  url.searchParams.set("__ad_preview", "1");
  if (reloadNonce > 0) {
    url.searchParams.set("__r", String(reloadNonce));
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

function resolveOverlayFitClass(fit: AdObjectFit): string {
  if (fit === "fill") return "object-fill";
  if (fit === "contain") return "object-contain";
  return "object-cover";
}

function isSafePreviewMediaUrl(raw: string | undefined | null): string | null {
  const val = (raw ?? "").trim();
  if (!val) return null;
  if (val.startsWith("/") && !val.startsWith("//")) return val;
  if (val.startsWith("https://") || val.startsWith("http://")) return val;
  return null;
}

function DeviceSvg({ id }: { id: DevicePresetId }) {
  if (id === "wide") {
    return (
      <svg viewBox="0 0 15 15" aria-hidden="true">
        <rect x="0.8" y="3" width="13.4" height="7.5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M4.5 13h6M7.5 10.5V13" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "desktop") {
    return (
      <svg viewBox="0 0 15 15" aria-hidden="true">
        <rect x="1.5" y="2.5" width="12" height="8" rx="1.3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M5 13.5h5M7.5 10.5v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (id === "tablet") {
    return (
      <svg viewBox="0 0 15 15" aria-hidden="true">
        <rect x="3" y="1.5" width="9" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M6.5 11.5h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 15 15" aria-hidden="true">
      <rect x="4.5" y="1.5" width="6" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6.8 11.5h1.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

interface OverlayDragState {
  pointerId: number;
  kind: "move" | ResizeHandleId;
  startX: number;
  startY: number;
  startXPct: number;
  startYPct: number;
  startWpx: number;
  startHpx: number;
}

interface AdPlacementOverlayProps {
  activeAd: Partial<EditableAdPayload>;
  viewportWidth: number;
  viewportHeight: number;
  scale: number;
  locked: boolean;
  onChangeLayout?: (patch: Partial<EditableAdPayload>) => void;
  onInteractingChange: (active: boolean) => void;
}

function AdPlacementOverlay({
  activeAd,
  viewportWidth,
  viewportHeight,
  scale,
  locked,
  onChangeLayout,
  onInteractingChange,
}: AdPlacementOverlayProps) {
  const dragRef = useRef<OverlayDragState | null>(null);
  const [dragging, setDragging] = useState(false);

  const isMobile = viewportWidth < MOBILE_BREAKPOINT;
  const safeScale = scale > 0.05 ? scale : 1;

  const wUnit: "px" | "%" = (isMobile ? activeAd.mobileWidthUnit : activeAd.widthUnit) === "%" ? "%" : "px";
  const hUnit: "px" | "%" = (isMobile ? activeAd.mobileHeightUnit : activeAd.heightUnit) === "%" ? "%" : "px";

  const rawW = isMobile ? activeAd.mobileWidthPx ?? activeAd.widthPx : activeAd.widthPx;
  const rawH = isMobile ? activeAd.mobileHeightPx ?? activeAd.heightPx : activeAd.heightPx;

  const minW = isMobile ? MOBILE_MIN_W : DESKTOP_MIN_W;
  const maxW = isMobile ? MOBILE_MAX_W : DESKTOP_MAX_W;
  const minH = isMobile ? MOBILE_MIN_H : DESKTOP_MIN_H;
  const maxH = isMobile ? MOBILE_MAX_H : DESKTOP_MAX_H;

  const widthPx =
    typeof rawW === "number" && Number.isFinite(rawW) && rawW > 0
      ? wUnit === "%"
        ? (clampNum(rawW, 5, 100) / 100) * viewportWidth
        : clampNum(rawW, minW, maxW)
      : isMobile
        ? 300
        : 360;

  const heightPx =
    typeof rawH === "number" && Number.isFinite(rawH) && rawH > 0
      ? hUnit === "%"
        ? (clampNum(rawH, 5, 100) / 100) * viewportHeight
        : clampNum(rawH, minH, maxH)
      : isMobile
        ? 84
        : 100;

  const xPct =
    typeof activeAd.xPct === "number" && Number.isFinite(activeAd.xPct)
      ? clampNum(activeAd.xPct, 0, 100)
      : 50;
  const yPct =
    typeof activeAd.yPct === "number" && Number.isFinite(activeAd.yPct)
      ? clampNum(activeAd.yPct, 0, 100)
      : 50;

  const objectFit: AdObjectFit =
    activeAd.objectFit === "fill" || activeAd.objectFit === "contain" || activeAd.objectFit === "cover"
      ? activeAd.objectFit
      : "cover";

  const mediaUrl = useMemo(() => {
    const chosen = isMobile && activeAd.mobileMediaUrl ? activeAd.mobileMediaUrl : activeAd.mediaUrl;
    return isSafePreviewMediaUrl(chosen);
  }, [activeAd.mediaUrl, activeAd.mobileMediaUrl, isMobile]);

  const startInteraction = useCallback(
    (kind: "move" | ResizeHandleId) => (e: ReactPointerEvent<HTMLDivElement>) => {
      if (locked || !onChangeLayout) return;
      e.preventDefault();
      e.stopPropagation();
      dragRef.current = {
        pointerId: e.pointerId,
        kind,
        startX: e.clientX,
        startY: e.clientY,
        startXPct: xPct,
        startYPct: yPct,
        startWpx: widthPx,
        startHpx: heightPx,
      };
      setDragging(true);
      onInteractingChange(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Bo qua neu trinh duyet khong ho tro capture
      }
    },
    [heightPx, locked, onChangeLayout, onInteractingChange, widthPx, xPct, yPct],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId || !onChangeLayout) return;
      e.preventDefault();
      e.stopPropagation();

      const dx = (e.clientX - drag.startX) / safeScale;
      const dy = (e.clientY - drag.startY) / safeScale;

      if (drag.kind === "move") {
        const nextXPct = round1(clampNum(drag.startXPct + (dx / Math.max(1, viewportWidth)) * 100, 0, 100));
        const nextYPct = round1(clampNum(drag.startYPct + (dy / Math.max(1, viewportHeight)) * 100, 0, 100));
        onChangeLayout({ positionMode: "free", xPct: nextXPct, yPct: nextYPct });
        return;
      }

      const kind = drag.kind;
      let nextWpx = drag.startWpx;
      let nextHpx = drag.startHpx;
      let centerShiftXpx = 0;
      let centerShiftYpx = 0;

      // Giu co dinh canh doi dien khi keo tu giua khung (translate -50% -50%)
      if (kind.includes("e")) {
        nextWpx = clampNum(drag.startWpx + dx, minW, maxW);
        centerShiftXpx = (nextWpx - drag.startWpx) / 2;
      } else if (kind.includes("w")) {
        nextWpx = clampNum(drag.startWpx - dx, minW, maxW);
        centerShiftXpx = -(nextWpx - drag.startWpx) / 2;
      }

      if (kind.includes("s")) {
        nextHpx = clampNum(drag.startHpx + dy, minH, maxH);
        centerShiftYpx = (nextHpx - drag.startHpx) / 2;
      } else if (kind.includes("n")) {
        nextHpx = clampNum(drag.startHpx - dy, minH, maxH);
        centerShiftYpx = -(nextHpx - drag.startHpx) / 2;
      }

      const nextXPct = round1(
        clampNum(drag.startXPct + (centerShiftXpx / Math.max(1, viewportWidth)) * 100, 0, 100),
      );
      const nextYPct = round1(
        clampNum(drag.startYPct + (centerShiftYpx / Math.max(1, viewportHeight)) * 100, 0, 100),
      );

      const finalW =
        wUnit === "%"
          ? Math.round(clampNum((nextWpx / Math.max(1, viewportWidth)) * 100, 5, 100))
          : Math.round(nextWpx);
      const finalH =
        hUnit === "%"
          ? Math.round(clampNum((nextHpx / Math.max(1, viewportHeight)) * 100, 5, 100))
          : Math.round(nextHpx);

      if (isMobile) {
        onChangeLayout({
          positionMode: "free",
          xPct: nextXPct,
          yPct: nextYPct,
          mobileWidthPx: finalW,
          mobileHeightPx: finalH,
        });
      } else {
        onChangeLayout({
          positionMode: "free",
          xPct: nextXPct,
          yPct: nextYPct,
          widthPx: finalW,
          heightPx: finalH,
        });
      }
    },
    [
      hUnit,
      isMobile,
      maxH,
      maxW,
      minH,
      minW,
      onChangeLayout,
      safeScale,
      viewportHeight,
      viewportWidth,
      wUnit,
    ],
  );

  const handlePointerEnd = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Bo qua neu capture da giai phong
      }
      dragRef.current = null;
      setDragging(false);
      onInteractingChange(false);
    },
    [onInteractingChange],
  );

  const handleSize = Math.round(12 / Math.max(0.35, Math.min(1, safeScale)));
  const fitClass = resolveOverlayFitClass(objectFit);
  const labelCounterScale = 1 / Math.max(0.35, Math.min(1, safeScale));

  return (
    <div
      style={{
        left: `${xPct}%`,
        top: `${yPct}%`,
        width: `${Math.round(widthPx)}px`,
        height: `${Math.round(heightPx)}px`,
        transform: "translate(-50%, -50%)",
        touchAction: "none",
      }}
      onPointerDown={startInteraction("move")}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      className={`pointer-events-auto absolute z-30 select-none rounded-lg border-2 ${
        dragging
          ? "border-amber-300 shadow-[0_0_0_3px_rgba(251,191,36,0.35)]"
          : locked
            ? "border-white/50 border-dashed"
            : "border-brand shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
      } ${locked ? "cursor-default" : dragging ? "cursor-grabbing" : "cursor-grab"}`}
    >
      <div className="relative size-full overflow-hidden rounded-[6px] bg-black/55">
        {activeAd.mediaType === "video" && mediaUrl ? (
          <video
            src={mediaUrl}
            autoPlay
            muted
            loop
            playsInline
            className={`pointer-events-none size-full ${fitClass}`}
          />
        ) : mediaUrl &&
          activeAd.mediaType !== "custom_html" &&
          activeAd.mediaType !== "iframe" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={mediaUrl}
            alt={activeAd.title || "Xem trước quảng cáo"}
            draggable={false}
            className={`pointer-events-none size-full ${fitClass}`}
          />
        ) : (
          <div className="pointer-events-none flex size-full flex-col items-center justify-center gap-1 bg-gradient-to-br from-brand/30 via-black/70 to-black/80 px-3 text-center text-white">
            <span className="rounded-full bg-brand/80 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-black">
              {activeAd.badgeLabel || "Tài trợ"}
            </span>
            <span className="max-w-full truncate text-xs font-bold">
              {activeAd.title || "Khung quảng cáo"}
            </span>
            <span className="text-[10px] text-white/75">
              {activeAd.placement || "free"} · {Math.round(widthPx)}×{Math.round(heightPx)}px
            </span>
          </div>
        )}

        <div
          style={{ transform: `scale(${labelCounterScale})`, transformOrigin: "top left" }}
          className="pointer-events-none absolute left-1 top-1 flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-300 shadow"
        >
          <span>{activeAd.title ? activeAd.title.slice(0, 18) : "Quảng cáo"}</span>
          <span className="text-white/60">·</span>
          <span>
            {Math.round(xPct)}%,{Math.round(yPct)}%
          </span>
        </div>
      </div>

      {!locked && onChangeLayout && (
        <>
          {RESIZE_HANDLES.map((h) => (
            <div
              key={h.id}
              role="slider"
              tabIndex={-1}
              aria-label={h.label}
              aria-valuemin={minW}
              aria-valuemax={maxW}
              aria-valuenow={Math.round(widthPx)}
              onPointerDown={startInteraction(h.id)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              style={{
                ...h.posStyle,
                width: `${handleSize}px`,
                height: `${handleSize}px`,
                cursor: h.cursor,
                touchAction: "none",
              }}
              className="absolute z-40 rounded-full border-2 border-black bg-amber-400 shadow-md transition-colors hover:bg-white"
            />
          ))}
        </>
      )}
    </div>
  );
}

interface LiveResponsivePreviewProps {
  config?: StudioConfig;
  site?: SiteConfig | null;
  ads?: AdItem[];
  activeSlideIndex?: number;
  onSelectSlideIndex?: (index: number) => void;
  previewMode?: "iframe" | "mock";
  initialPath?: string;
  activeAd?: Partial<EditableAdPayload> | null;
  onChangeAdLayout?: (patch: Partial<EditableAdPayload>) => void;
  onPathChange?: (path: string) => void;
  interactiveAdOverlay?: boolean;
  frameHeightPx?: number;
}

export function LiveResponsivePreview({
  config,
  site = null,
  ads = [],
  activeSlideIndex = 0,
  onSelectSlideIndex,
  previewMode = "iframe",
  initialPath = "/",
  activeAd = null,
  onChangeAdLayout,
  onPathChange,
  interactiveAdOverlay = false,
  frameHeightPx,
}: LiveResponsivePreviewProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLSpanElement>(null);
  const dragRef = useRef<{ left: number } | null>(null);
  const prevZoneRef = useRef<number>(zoneOf(1280));

  const [mode, setMode] = useState<"iframe" | "mock">(
    previewMode === "mock" && config ? "mock" : "iframe",
  );
  const normalizedInitialPath = normalizeInternalPath(initialPath);
  const [prevInitialPath, setPrevInitialPath] = useState(normalizedInitialPath);
  const [selectedPath, setSelectedPath] = useState(normalizedInitialPath);
  const [customPathInput, setCustomPathInput] = useState(normalizedInitialPath);
  if (normalizedInitialPath !== prevInitialPath) {
    setPrevInitialPath(normalizedInitialPath);
    setSelectedPath(normalizedInitialPath);
    setCustomPathInput(normalizedInitialPath);
  }
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoadedSrc, setIframeLoadedSrc] = useState<string | null>(null);
  const [viewportWidth, setViewportWidth] = useState(1280);
  const [stageWidth, setStageWidth] = useState(460);
  const [stageHeight, setStageHeight] = useState(frameHeightPx ?? 560);
  const [innerHeight, setInnerHeight] = useState(900);
  const [isDragging, setIsDragging] = useState(false);
  const [isOverlayInteracting, setIsOverlayInteracting] = useState(false);
  const [overlayLocked, setOverlayLocked] = useState(false);
  const [flashedTick, setFlashedTick] = useState<number | null>(null);
  const [simulateOverlays, setSimulateOverlays] = useState(false);
  const [showPopupSample, setShowPopupSample] = useState(false);
  const [themeOverride, setThemeOverride] = useState<"dark" | "light" | null>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  const [pendingTrigger, setPendingTrigger] = useState<{
    selector: string;
    label: string;
    path: string;
  } | null>(null);
  const [anchorHighlight, setAnchorHighlight] = useState<{
    anchorId: string;
    label: string;
    side: "before" | "after";
    topPx: number;
  } | null>(null);
  const [anchorOptions, setAnchorOptions] = useState<Array<{ id: string; label: string }>>([]);
  const holdTimerRef = useRef<number | null>(null);
  const holdRafRef = useRef<number | null>(null);

  const isPopupCampaign = Boolean(
    activeAd &&
      (activeAd.placement === "popup_overlay" ||
        activeAd.placement === "interstitial" ||
        activeAd.placement?.startsWith("popup_")),
  );
  const isBannerCampaign = Boolean(
    activeAd &&
      interactiveAdOverlay &&
      !isPopupCampaign &&
      (activeAd.placement === "header_banner" ||
        activeAd.placement === "inline_section" ||
        activeAd.placement === "hero_native" ||
        activeAd.placement === "topic_native" ||
        activeAd.placement === "sponsor_row" ||
        activeAd.placement === "mid_leaderboard" ||
        activeAd.placement === "mid_double" ||
        activeAd.placement === "bottom_double" ||
        activeAd.placement?.startsWith("banner_")),
  );

  const canUseMock = Boolean(config);
  const activeMode: "iframe" | "mock" = mode === "mock" && canUseMock ? "mock" : "iframe";

  const clearHoldTimers = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (holdRafRef.current !== null) {
      window.cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setHoldProgress(0);
  }, []);

  // Che do nhan giu chuot ~3s trong khung iframe de chon bat ky nut nao lam trigger Popup.
  useEffect(() => {
    if (!interactiveAdOverlay || !isPopupCampaign || activeMode !== "iframe" || !iframeLoadedSrc) {
      return;
    }
    const iframe = iframeRef.current;
    let doc: Document | null = null;
    try {
      doc = iframe?.contentDocument ?? null;
    } catch {
      doc = null;
    }
    if (!doc) return;

    const HOLD_MS = 3000;
    let startAt = 0;
    let startX = 0;
    let startY = 0;

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      clearHoldTimers();
      startAt = performance.now();
      startX = event.clientX;
      startY = event.clientY;
      const step = () => {
        const elapsed = performance.now() - startAt;
        setHoldProgress(Math.min(1, elapsed / HOLD_MS));
        if (elapsed < HOLD_MS) {
          holdRafRef.current = window.requestAnimationFrame(step);
        }
      };
      holdRafRef.current = window.requestAnimationFrame(step);
      holdTimerRef.current = window.setTimeout(() => {
        clearHoldTimers();
        const desc = buildPopupTriggerDescriptor(target);
        if (desc) {
          setPendingTrigger({ ...desc, path: selectedPath });
        }
      }, HOLD_MS);
    };
    const onMove = (event: PointerEvent) => {
      if (holdTimerRef.current === null) return;
      if (Math.hypot(event.clientX - startX, event.clientY - startY) > 10) {
        clearHoldTimers();
      }
    };
    const onCancel = () => clearHoldTimers();
    const onClickCapture = (event: MouseEvent) => {
      if (pendingTrigger) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("pointermove", onMove, true);
    doc.addEventListener("pointerup", onCancel, true);
    doc.addEventListener("pointercancel", onCancel, true);
    doc.addEventListener("click", onClickCapture, true);
    return () => {
      clearHoldTimers();
      doc?.removeEventListener("pointerdown", onDown, true);
      doc?.removeEventListener("pointermove", onMove, true);
      doc?.removeEventListener("pointerup", onCancel, true);
      doc?.removeEventListener("pointercancel", onCancel, true);
      doc?.removeEventListener("click", onClickCapture, true);
    };
  }, [activeMode, clearHoldTimers, iframeLoadedSrc, interactiveAdOverlay, isPopupCampaign, pendingTrigger, selectedPath]);

  // Bao path hien tai cho drawer de canh bao neu Scope lech trang xem truoc.
  useEffect(() => {
    onPathChange?.(selectedPath);
  }, [onPathChange, selectedPath]);

  // Lay danh sach section [data-ad-anchor] trong iframe de chen in-flow chinh xac, khong tranh keo tha 8 cham vang.
  useEffect(() => {
    if (!isBannerCampaign || activeMode !== "iframe" || !iframeLoadedSrc) {
      return;
    }
    const iframe = iframeRef.current;
    let doc: Document | null = null;
    try {
      doc = iframe?.contentDocument ?? null;
    } catch {
      doc = null;
    }
    if (!doc) return;
    const found: Array<{ id: string; label: string }> = [];
    const seen = new Set<string>();
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-ad-anchor]"))) {
      const id = el.getAttribute("data-ad-anchor")?.trim() || "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      found.push({ id, label: el.getAttribute("data-ad-anchor-label")?.trim() || id });
    }
    const timer = window.setTimeout(() => setAnchorOptions(found), 0);
    return () => window.clearTimeout(timer);
  }, [activeMode, iframeLoadedSrc, isBannerCampaign]);

  const previewTheme = themeOverride ?? config?.theme.defaultTheme ?? "dark";
  const isLight = previewTheme === "light";
  const siteName = site?.siteName;

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 180) setStageWidth(rect.width);
      if (rect && rect.height > 180) setStageHeight(rect.height);
    });
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (activeMode !== "mock") return;
    const innerEl = innerRef.current;
    if (!innerEl) return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 100) setInnerHeight(h);
    });
    ro.observe(innerEl);
    return () => ro.disconnect();
  }, [activeMode]);

  const usableStage = Math.max(200, stageWidth - 18);
  const minFramePx = Math.max(110, Math.min(240, Math.round(usableStage * 0.32)));

  // Scale tuyen tinh tren toan dai [MIN_W..MAX_W] khi stage nho hon MAX_W de keo handle luon thay co gian
  const toFramePx = useCallback(
    (vw: number) => {
      const clamped = clampNum(vw, MIN_W, MAX_W);
      if (usableStage >= MAX_W) {
        return Math.round(clamped);
      }
      return Math.round(minFramePx + ((clamped - MIN_W) / (MAX_W - MIN_W)) * (usableStage - minFramePx));
    },
    [minFramePx, usableStage],
  );

  const toVirtualW = useCallback(
    (px: number) => {
      if (usableStage >= MAX_W) {
        return clampNum(Math.round(px), MIN_W, MAX_W);
      }
      const ratio = (px - minFramePx) / Math.max(1, usableStage - minFramePx);
      return clampNum(Math.round(MIN_W + ratio * (MAX_W - MIN_W)), MIN_W, MAX_W);
    },
    [minFramePx, usableStage],
  );

  const applyWidth = useCallback((nextRaw: number) => {
    const clamped = clampNum(Math.round(nextRaw), MIN_W, MAX_W);
    const nextZone = zoneOf(clamped);
    if (nextZone !== prevZoneRef.current) {
      const tickIdx = Math.min(nextZone, prevZoneRef.current);
      prevZoneRef.current = nextZone;
      setFlashedTick(tickIdx);
    }
    setViewportWidth(clamped);
  }, []);

  useEffect(() => {
    if (flashedTick === null) return;
    const timer = window.setTimeout(() => setFlashedTick(null), 700);
    return () => window.clearTimeout(timer);
  }, [flashedTick]);

  const onHandleDown = useCallback((e: ReactPointerEvent<HTMLSpanElement>) => {
    const stageEl = stageRef.current;
    const hdEl = handleRef.current;
    if (!stageEl || !hdEl) return;
    dragRef.current = { left: stageEl.getBoundingClientRect().left };
    setIsDragging(true);
    try {
      hdEl.setPointerCapture(e.pointerId);
    } catch {
      /* Bo qua neu khong ho tro */
    }
  }, []);

  const onHandleMove = useCallback(
    (e: ReactPointerEvent<HTMLSpanElement>) => {
      if (!dragRef.current) return;
      applyWidth(toVirtualW(e.clientX - dragRef.current.left));
    },
    [applyWidth, toVirtualW],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setIsDragging(false);
  }, []);

  const onHandleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLSpanElement>) => {
      const delta = e.key === "ArrowRight" ? 40 : e.key === "ArrowLeft" ? -40 : 0;
      if (!delta) return;
      e.preventDefault();
      applyWidth(viewportWidth + delta);
    },
    [applyWidth, viewportWidth],
  );

  const applyPath = useCallback((raw: string) => {
    const safe = normalizeInternalPath(raw);
    setSelectedPath(safe);
    setCustomPathInput(safe);
  }, []);

  const handleReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const togglePopupSample = useCallback(() => setShowPopupSample((v) => !v), []);

  const slideList = useMemo(() => {
    if (!config) return [];
    const enabled = config.hero.slides.filter((s) => s.enabled);
    return enabled.length > 0 ? enabled : config.hero.slides;
  }, [config]);

  const fallbackSlide: HeroSlideItem = useMemo(
    () => ({
      id: "demo",
      title: siteName ? `${siteName} Cinema` : "Tác phẩm Điện Ảnh Nổi Bật",
      subtitle: "4K HDR · Vietsub & Thuyết minh · Âm thanh sống động",
      provider: "kkphim",
      slug: "demo-movie",
      desktopMediaUrl: "",
      mobileMediaUrl: "",
      videoUrl: "",
      mobileVideoUrl: "",
      mobileVideoAspect: "auto",
      titleLogoUrl: "",
      focalX: 50,
      focalY: 40,
      enabled: true,
      startAt: null,
      endAt: null,
    }),
    [siteName],
  );

  const safeSlideIdx = slideList.length > 0 ? activeSlideIndex % slideList.length : 0;
  const activeSlide = slideList[safeSlideIdx] ?? fallbackSlide;
  const framePx = toFramePx(viewportWidth);
  const scale = framePx / viewportWidth;
  const effectiveStageHeight = frameHeightPx ?? stageHeight;
  const iframeVirtualHeight = Math.max(480, Math.round(effectiveStageHeight / Math.max(0.2, scale)));
  const iframeSrc = useMemo(
    () => buildIframeSrc(selectedPath, reloadNonce),
    [reloadNonce, selectedPath],
  );
  const isIframeLoading = activeMode === "iframe" && iframeLoadedSrc !== iframeSrc;

  const isMobileViewport = viewportWidth < MOBILE_BREAKPOINT;
  const overlayBadgeW = isMobileViewport
    ? activeAd?.mobileWidthPx ?? activeAd?.widthPx ?? 300
    : activeAd?.widthPx ?? 360;
  const overlayBadgeH = isMobileViewport
    ? activeAd?.mobileHeightPx ?? activeAd?.heightPx ?? 84
    : activeAd?.heightPx ?? 100;
  const overlayBadgeWUnit =
    (isMobileViewport ? activeAd?.mobileWidthUnit : activeAd?.widthUnit) === "%" ? "%" : "px";
  const overlayBadgeHUnit =
    (isMobileViewport ? activeAd?.mobileHeightUnit : activeAd?.heightUnit) === "%" ? "%" : "px";
  const overlayXPct =
    typeof activeAd?.xPct === "number" && Number.isFinite(activeAd.xPct)
      ? clampNum(activeAd.xPct, 0, 100)
      : 50;
  const overlayYPct =
    typeof activeAd?.yPct === "number" && Number.isFinite(activeAd.yPct)
      ? clampNum(activeAd.yPct, 0, 100)
      : 50;
  const overlayFit: AdObjectFit =
    activeAd?.objectFit === "fill" ||
    activeAd?.objectFit === "contain" ||
    activeAd?.objectFit === "cover"
      ? activeAd.objectFit
      : "cover";

  const showAdultHint = activeMode === "iframe" && selectedPath.startsWith("/phim18");

  return (
    <div className="ux u257">
      <div className="u257-tb">
        <div className="u257-sg" role="group" aria-label="Thiết bị xem trước">
          {DEVICE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-label={preset.label}
              title={preset.label}
              aria-pressed={viewportWidth === preset.width}
              onClick={() => applyWidth(preset.width)}
              className="u257-dv"
            >
              <DeviceSvg id={preset.id} />
            </button>
          ))}
        </div>
        <span className="u257-px" aria-live="polite">
          {viewportWidth}px · {zoneLabelOf(viewportWidth)} · {Math.round(scale * 100)}%
        </span>

        {canUseMock && (
          <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              aria-pressed={activeMode === "iframe"}
              onClick={() => setMode("iframe")}
              className={`rounded-md px-2 py-0.5 transition ${
                activeMode === "iframe" ? "bg-brand text-brand-fg" : "text-muted hover:text-fg"
              }`}
            >
              Web thật
            </button>
            <button
              type="button"
              aria-pressed={activeMode === "mock"}
              onClick={() => setMode("mock")}
              className={`rounded-md px-2 py-0.5 transition ${
                activeMode === "mock" ? "bg-brand text-brand-fg" : "text-muted hover:text-fg"
              }`}
            >
              Mock cũ
            </button>
          </div>
        )}

        {activeMode === "mock" && (
          <>
            <button
              type="button"
              onClick={() => setThemeOverride(isLight ? "dark" : "light")}
              className="rounded-lg border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-fg hover:border-brand/50"
            >
              {isLight ? "Nền Sáng" : "Nền Tối"}
            </button>
            <button
              type="button"
              onClick={() => setSimulateOverlays((v) => !v)}
              aria-pressed={simulateOverlays}
              className={`ml-auto rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                simulateOverlays
                  ? "bg-brand text-brand-fg shadow"
                  : "border border-border bg-surface text-muted hover:text-fg"
              }`}
            >
              Mô phỏng Lớp QC &amp; Safe-Zone
            </button>
          </>
        )}
      </div>

      {activeMode === "iframe" && (
        <div className="flex flex-wrap items-center gap-1.5 px-3.5 pb-2 text-[11px]">
          <select
            aria-label="Chọn trang xem trước"
            value={PAGE_PRESETS.some((p) => p.path === selectedPath) ? selectedPath : "__custom"}
            onChange={(e) => {
              if (e.target.value !== "__custom") applyPath(e.target.value);
            }}
            className="max-w-[200px] shrink-0 rounded-lg border border-border bg-surface px-2 py-1 text-fg"
          >
            {PAGE_PRESETS.map((p) => (
              <option key={p.path} value={p.path}>
                {p.label}
              </option>
            ))}
            {!PAGE_PRESETS.some((p) => p.path === selectedPath) && (
              <option value="__custom">Tuỳ chỉnh ({selectedPath})</option>
            )}
          </select>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              applyPath(customPathInput);
            }}
            className="flex min-w-[140px] flex-1 items-center gap-1"
          >
            <input
              type="text"
              aria-label="Đường dẫn tuỳ chỉnh"
              value={customPathInput}
              onChange={(e) => setCustomPathInput(e.target.value)}
              placeholder="/duong-dan"
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 py-1 font-mono text-[11px] text-fg"
            />
            <button
              type="submit"
              className="shrink-0 rounded-lg border border-border bg-surface px-2 py-1 font-semibold text-fg hover:border-brand/50"
            >
              Mở
            </button>
          </form>

          <button
            type="button"
            onClick={handleReload}
            className="shrink-0 rounded-lg border border-border bg-surface px-2.5 py-1 font-semibold text-fg hover:border-brand/50"
          >
            Tải lại
          </button>

          {isBannerCampaign && anchorOptions.length > 0 && onChangeAdLayout && (
            <select
              aria-label="Chèn banner vào mục"
              value={activeAd?.anchorId ? `${activeAd.anchorSide === "before" ? "before" : "after"}:${activeAd.anchorId}` : ""}
              onChange={(e) => {
                const raw = e.target.value;
                if (!raw) {
                  onChangeAdLayout({ anchorId: "", anchorSide: "after" });
                  setAnchorHighlight(null);
                  return;
                }
                const [sideRaw, ...rest] = raw.split(":");
                const anchorId = rest.join(":");
                const side: "before" | "after" = sideRaw === "before" ? "before" : "after";
                onChangeAdLayout({ positionMode: "slot", anchorId, anchorSide: side });
                const match = anchorOptions.find((a) => a.id === anchorId);
                setAnchorHighlight({
                  anchorId,
                  label: match?.label ?? anchorId,
                  side,
                  topPx: 24,
                });
              }}
              className="rounded-lg border border-brand/45 bg-brand/10 px-2 py-1 font-semibold text-fg"
            >
              <option value="">Chèn vào mục (đẩy nội dung xuống)…</option>
              {anchorOptions.map((opt) => (
                <option key={`before:${opt.id}`} value={`before:${opt.id}`}>
                  Trước: {opt.label}
                </option>
              ))}
              {anchorOptions.map((opt) => (
                <option key={`after:${opt.id}`} value={`after:${opt.id}`}>
                  Sau: {opt.label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {showAdultHint && (
        <div className="mx-3.5 mb-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          Lưu ý: Nếu chưa đăng nhập hoặc chưa mở khoá PIN 18+, trang /phim18 có thể yêu cầu xác minh ngay trong khung xem trước.
        </div>
      )}

      {interactiveAdOverlay && activeAd && (activeAd.positionMode === "free" || isPopupCampaign) && (
        <div className="mx-3.5 mb-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-brand/30 bg-brand/5 px-2.5 py-1.5 text-[11px]">
          <span className="rounded-md bg-black/75 px-2 py-0.5 font-mono font-bold tabular-nums text-amber-300">
            {overlayXPct.toFixed(1)}% / {overlayYPct.toFixed(1)}% · {Math.round(overlayBadgeW)}
            {overlayBadgeWUnit}×{Math.round(overlayBadgeH)}
            {overlayBadgeHUnit}
          </span>
          {onChangeAdLayout && (
            <>
              <button
                type="button"
                onClick={() => onChangeAdLayout({ positionMode: "free", xPct: 50, yPct: 50 })}
                className="rounded-md border border-border bg-surface px-2 py-0.5 font-semibold text-fg hover:border-brand/50"
              >
                Căn giữa
              </button>
              <button
                type="button"
                aria-pressed={overlayFit === "fill"}
                onClick={() => onChangeAdLayout({ objectFit: "fill" })}
                className={`rounded-md border px-2 py-0.5 font-semibold transition ${
                  overlayFit === "fill"
                    ? "border-brand bg-brand text-brand-fg"
                    : "border-border bg-surface text-muted hover:text-fg"
                }`}
              >
                Ép tự do (fill)
              </button>
              <button
                type="button"
                aria-pressed={overlayFit === "contain"}
                onClick={() => onChangeAdLayout({ objectFit: "contain" })}
                className={`rounded-md border px-2 py-0.5 font-semibold transition ${
                  overlayFit === "contain"
                    ? "border-brand bg-brand text-brand-fg"
                    : "border-border bg-surface text-muted hover:text-fg"
                }`}
              >
                Giữ tỉ lệ (contain)
              </button>
              <button
                type="button"
                aria-pressed={overlayFit === "cover"}
                onClick={() => onChangeAdLayout({ objectFit: "cover" })}
                className={`rounded-md border px-2 py-0.5 font-semibold transition ${
                  overlayFit === "cover"
                    ? "border-brand bg-brand text-brand-fg"
                    : "border-border bg-surface text-muted hover:text-fg"
                }`}
              >
                Lấp đầy (cover)
              </button>
              <button
                type="button"
                aria-pressed={overlayLocked}
                onClick={() => setOverlayLocked((v) => !v)}
                className={`ml-auto rounded-md border px-2 py-0.5 font-semibold transition ${
                  overlayLocked
                    ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                    : "border-border bg-surface text-fg hover:border-brand/50"
                }`}
              >
                {overlayLocked ? "Mở kéo thả" : "Khoá kéo thả"}
              </button>
            </>
          )}
        </div>
      )}

      <div className="u257-ru" aria-hidden="true">
        {BREAKPOINTS.map(([bp, label], idx) => (
          <i
            key={label}
            style={{ left: `${toFramePx(bp)}px` }}
            className={flashedTick === idx ? "is-flash" : undefined}
          >
            {label}
          </i>
        ))}
      </div>

      <div
        ref={stageRef}
        className="u257-st"
        style={frameHeightPx ? { height: `${frameHeightPx}px` } : undefined}
      >
        <div
          className={`u257-fr ${isDragging ? "is-drag" : ""} ${
            activeMode === "iframe" ? "!overflow-hidden" : ""
          }`}
          style={{ width: `${framePx}px` }}
        >
          {activeMode === "iframe" ? (
            <div className="relative size-full overflow-hidden bg-[#0b0d12]">
              <div
                style={{
                  width: `${viewportWidth}px`,
                  height: `${iframeVirtualHeight}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
                className="relative overflow-hidden"
              >
                <iframe
                  ref={iframeRef}
                  key={iframeSrc}
                  src={iframeSrc}
                  title={`Xem trước trực tiếp ${selectedPath}`}
                  onLoad={() => {
                    setIframeLoadedSrc(iframeSrc);
                    try {
                      const nextPath = iframeRef.current?.contentWindow?.location?.pathname;
                      if (nextPath && nextPath.startsWith("/") && nextPath !== selectedPath) {
                        setSelectedPath(nextPath);
                        setCustomPathInput(nextPath);
                      }
                    } catch {
                      // Bo qua neu khac origin.
                    }
                  }}
                  className={`size-full border-0 bg-[#0b0d12] ${
                    isDragging || isOverlayInteracting ? "pointer-events-none" : ""
                  }`}
                />

                {isBannerCampaign && anchorHighlight && (
                  <div
                    style={{ top: `${Math.max(4, anchorHighlight.topPx)}px` }}
                    className="pointer-events-none absolute inset-x-4 z-30 flex items-center gap-2"
                  >
                    <span className="h-1 flex-1 rounded-full bg-brand shadow-[0_0_12px_rgba(245,158,11,0.9)]" />
                    <span className="rounded-md bg-brand px-2 py-0.5 text-[11px] font-bold text-brand-fg shadow">
                      {anchorHighlight.side === "before" ? "Chèn trước" : "Chèn sau"}: {anchorHighlight.label}
                    </span>
                  </div>
                )}

                {isPopupCampaign && holdProgress > 0 && (
                  <div className="pointer-events-none fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-full bg-black/85 px-4 py-1.5 text-xs font-bold text-amber-300 shadow-xl ring-1 ring-amber-400/50">
                    Đang chọn nút popup… {Math.round(holdProgress * 100)}%
                  </div>
                )}

                {pendingTrigger && (
                  <div className="absolute inset-0 z-40 grid place-items-center bg-black/60 p-4 backdrop-blur-xs">
                    <div className="w-full max-w-sm space-y-3 rounded-xl border border-brand/50 bg-surface p-4 text-center shadow-2xl">
                      <p className="text-sm font-bold text-fg">
                        Bạn muốn chọn nút này làm popup?
                      </p>
                      <p className="rounded-lg bg-canvas px-3 py-1.5 text-xs font-semibold text-brand">
                        {pendingTrigger.label}
                      </p>
                      <div className="flex justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingTrigger(null)}
                          className="rounded-lg border border-border bg-chip px-4 py-1.5 text-xs font-semibold text-fg hover:bg-chip-hover"
                        >
                          Hủy
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeAdLayout?.({
                              positionMode: "slot",
                              triggerSelector: pendingTrigger.selector,
                              triggerPath: pendingTrigger.path,
                              triggerLabel: pendingTrigger.label,
                            });
                            setPendingTrigger(null);
                          }}
                          className="rounded-lg bg-brand px-4 py-1.5 text-xs font-bold text-brand-fg hover:brightness-110"
                        >
                          Đồng ý
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {isIframeLoading && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/50 text-sm font-semibold text-white">
                    Đang tải trang thật…
                  </div>
                )}

                {interactiveAdOverlay && activeAd && !overlayLocked && (activeAd.positionMode === "free" || isPopupCampaign) && (
                  <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                    <AdPlacementOverlay
                      activeAd={activeAd}
                      viewportWidth={viewportWidth}
                      viewportHeight={iframeVirtualHeight}
                      scale={scale}
                      locked={overlayLocked}
                      onChangeLayout={onChangeAdLayout}
                      onInteractingChange={setIsOverlayInteracting}
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div
              className="relative overflow-hidden"
              style={{ width: framePx, height: Math.max(420, Math.round(innerHeight * scale)) }}
            >
              <div
                ref={innerRef}
                style={{
                  width: `${viewportWidth}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
              >
                {config && (
                  <LivePreviewContent
                    config={config}
                    site={site}
                    ads={ads}
                    viewportWidth={viewportWidth}
                    isLight={isLight}
                    simulateOverlays={simulateOverlays}
                    showPopupSample={showPopupSample}
                    onTogglePopupSample={togglePopupSample}
                    activeSlide={activeSlide}
                    slideList={slideList}
                    safeSlideIdx={safeSlideIdx}
                    onSelectSlideIndex={onSelectSlideIndex}
                  />
                )}
              </div>
            </div>
          )}
        </div>

        <span
          ref={handleRef}
          role="slider"
          tabIndex={0}
          aria-label="Kéo để thay đổi chiều rộng xem trước"
          aria-valuemin={MIN_W}
          aria-valuemax={MAX_W}
          aria-valuenow={viewportWidth}
          style={{ left: `${framePx}px` }}
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={onHandleKeyDown}
          className={`u257-hd ${isDragging ? "is-drag" : ""}`}
        />
      </div>
    </div>
  );
}
