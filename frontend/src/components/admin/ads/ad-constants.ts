import type {
  AdAnchorPosition,
  AdClosePosition,
  AdInputPayload,
  AdItem,
  AdPlacementType,
} from "../shared/admin-types";
import type { AdObjectFit, AdPositionMode } from "../shared/studio-types";

export type RoPhimPlacementKey =
  | "hero_native"
  | "topic_native"
  | "sponsor_row"
  | "card_corner"
  | "mid_leaderboard"
  | "mid_double"
  | "bottom_double"
  | "catfish_bottom";

export type AdPlacementPresetKey = AdPlacementType | RoPhimPlacementKey;

export interface PlacementPresetMeta {
  key: RoPhimPlacementKey;
  label: string;
  group: string;
  description: string;
  desktopWidthPx: number;
  desktopHeightPx: number;
  mobileWidthPx: number;
  mobileHeightPx: number;
  aspectLabel: string;
  tileCount?: number;
  sizeTag: string;
}

export interface QuickSizePreset {
  label: string;
  widthPx: number;
  heightPx: number;
  mobileWidthPx: number;
  mobileHeightPx: number;
}

export const QUICK_SIZE_PRESETS: QuickSizePreset[] = [
  { label: "560×315", widthPx: 560, heightPx: 315, mobileWidthPx: 340, mobileHeightPx: 190 },
  { label: "1000×60", widthPx: 1000, heightPx: 60, mobileWidthPx: 360, mobileHeightPx: 54 },
  { label: "728×90", widthPx: 728, heightPx: 90, mobileWidthPx: 360, mobileHeightPx: 64 },
  { label: "300×150", widthPx: 300, heightPx: 150, mobileWidthPx: 300, mobileHeightPx: 150 },
  { label: "300×300", widthPx: 300, heightPx: 300, mobileWidthPx: 260, mobileHeightPx: 260 },
  { label: "2160×1050", widthPx: 2160, heightPx: 1050, mobileWidthPx: 390, mobileHeightPx: 210 },
];

export const ROPHIM_PLACEMENT_PRESETS: Record<RoPhimPlacementKey, PlacementPresetMeta> = {
  hero_native: {
    key: "hero_native",
    label: "Hero Native (Full Slide)",
    group: "VuaPhim Presets",
    description: "Banner tài trợ toàn khung đầu trang giống slide phim nổi bật.",
    desktopWidthPx: 2160,
    desktopHeightPx: 1050,
    mobileWidthPx: 390,
    mobileHeightPx: 210,
    aspectLabel: "2160:1050",
    sizeTag: "2160×1050",
  },
  topic_native: {
    key: "topic_native",
    label: "Topic Native (Thẻ chủ đề)",
    group: "VuaPhim Presets",
    description: "Thẻ tài trợ nhỏ hoà vào hàng chủ đề / thể loại.",
    desktopWidthPx: 300,
    desktopHeightPx: 150,
    mobileWidthPx: 300,
    mobileHeightPx: 150,
    aspectLabel: "2:1",
    sizeTag: "300×150",
  },
  sponsor_row: {
    key: "sponsor_row",
    label: "Hàng nhà tài trợ (5 ô vuông)",
    group: "VuaPhim Presets",
    description: "Tối đa 5 ô vuông đối tác 108×108 xếp hàng ngang dưới mục chủ đề.",
    desktopWidthPx: 108,
    desktopHeightPx: 108,
    mobileWidthPx: 72,
    mobileHeightPx: 72,
    aspectLabel: "1:1",
    tileCount: 5,
    sizeTag: "5× 108×108",
  },
  card_corner: {
    key: "card_corner",
    label: "Huy hiệu góc Card phim",
    group: "VuaPhim Presets",
    description: "Nhãn tài trợ nhỏ gọn 84×34 đặt ở góc thẻ poster phim.",
    desktopWidthPx: 84,
    desktopHeightPx: 34,
    mobileWidthPx: 72,
    mobileHeightPx: 28,
    aspectLabel: "84:34",
    sizeTag: "84×34",
  },
  mid_leaderboard: {
    key: "mid_leaderboard",
    label: "Mid Leaderboard (Giữa trang)",
    group: "VuaPhim Presets",
    description: "Banner ngang mảnh 1000×60 nằm gọn giữa hai khối danh sách phim.",
    desktopWidthPx: 1000,
    desktopHeightPx: 60,
    mobileWidthPx: 360,
    mobileHeightPx: 54,
    aspectLabel: "1000:60",
    sizeTag: "1000×60",
  },
  mid_double: {
    key: "mid_double",
    label: "Mid Double (Cặp 728×90 giữa trang)",
    group: "VuaPhim Presets",
    description: "Hai banner 728×90 song song trên desktop, tự xếp dọc trên tablet/mobile.",
    desktopWidthPx: 728,
    desktopHeightPx: 90,
    mobileWidthPx: 360,
    mobileHeightPx: 64,
    aspectLabel: "728:90",
    tileCount: 2,
    sizeTag: "2× 728×90",
  },
  bottom_double: {
    key: "bottom_double",
    label: "Bottom Double (Cặp 728×90 cuối trang)",
    group: "VuaPhim Presets",
    description: "Hai banner 728×90 cuối trang chủ, tự xếp dọc không tràn ngang.",
    desktopWidthPx: 728,
    desktopHeightPx: 90,
    mobileWidthPx: 360,
    mobileHeightPx: 64,
    aspectLabel: "728:90",
    tileCount: 2,
    sizeTag: "2× 728×90",
  },
  catfish_bottom: {
    key: "catfish_bottom",
    label: "Catfish cố định đáy (728×90)",
    group: "Lớp phủ",
    description: "Thanh dính đáy có nút đóng × đỏ rõ ràng, ghi nhớ thời gian ẩn theo cooldown.",
    desktopWidthPx: 728,
    desktopHeightPx: 90,
    mobileWidthPx: 360,
    mobileHeightPx: 60,
    aspectLabel: "728:90",
    sizeTag: "728×90",
  },
};

export const ROPHIM_PLACEMENT_KEYS: readonly RoPhimPlacementKey[] = [
  "hero_native",
  "topic_native",
  "sponsor_row",
  "card_corner",
  "mid_leaderboard",
  "mid_double",
  "bottom_double",
  "catfish_bottom",
];

export function isRoPhimPlacement(val: string): val is RoPhimPlacementKey {
  return val in ROPHIM_PLACEMENT_PRESETS;
}

export function getPlacementPresetMeta(placement: string): PlacementPresetMeta | null {
  return isRoPhimPlacement(placement) ? ROPHIM_PLACEMENT_PRESETS[placement] : null;
}

export const PLACEMENT_OPTIONS: Array<{
  value: AdPlacementPresetKey;
  label: string;
  group: string;
  sizeTag?: string;
}> = [
  // 1. Trang chu / Toan web (8 vi tri)
  { value: "header_banner", label: "Banner đầu trang", group: "Trang chủ" },
  { value: "hero_native", label: "Banner dưới Hero", group: "Trang chủ", sizeTag: "2160×1050" },
  { value: "topic_native", label: "Thẻ nhà tài trợ (Hàng chủ đề)", group: "Trang chủ", sizeTag: "300×150" },
  { value: "sponsor_row", label: "Hàng nhà tài trợ uy tín (5 ô vuông)", group: "Trang chủ", sizeTag: "5× 108×108" },
  { value: "card_corner", label: "Huy hiệu mini góc trái thẻ phim", group: "Trang chủ", sizeTag: "84×34" },
  { value: "mid_leaderboard", label: "Banner ngang giữa trang", group: "Trang chủ", sizeTag: "1000×60" },
  { value: "bottom_double", label: "Cặp banner cuối trang", group: "Trang chủ", sizeTag: "2× 728×90" },
  { value: "catfish_bottom", label: "Catfish cố định đáy", group: "Trang chủ", sizeTag: "728×90" },
  // 2. Lop phu & Popup (7 vi tri)
  { value: "popunder", label: "Popunder click (mở tab mới)", group: "Lớp phủ & Popup" },
  { value: "popup_overlay", label: "Popup giữa màn hình", group: "Lớp phủ & Popup" },
  { value: "popup_04", label: "Popup khi bấm Xem phim", group: "Lớp phủ & Popup" },
  { value: "popup_03", label: "Popup khi bấm thẻ phim", group: "Lớp phủ & Popup" },
  { value: "popup_05", label: "Popup khi chuyển tập", group: "Lớp phủ & Popup" },
  { value: "popup_06", label: "Popup khi mở Tìm kiếm", group: "Lớp phủ & Popup" },
  { value: "popup_08", label: "Popup khi bấm Đăng nhập / Tài khoản", group: "Lớp phủ & Popup" },
  // 3. Trinh phat (8 vi tri)
  { value: "player_preroll", label: "Video đầu phim (Pre-roll)", group: "Trình phát" },
  { value: "player_midroll", label: "Video giữa phim (Mid-roll)", group: "Trình phát" },
  { value: "player_postroll", label: "Video cuối phim (Post-roll)", group: "Trình phát" },
  { value: "player_pause", label: "Banner khi tạm dừng (Pause)", group: "Trình phát" },
  { value: "player_10", label: "Banner góc trên trái Player", group: "Trình phát" },
  { value: "player_12", label: "Banner góc dưới trái Player", group: "Trình phát" },
  { value: "player_06", label: "Popup khi mở toàn màn hình", group: "Trình phát" },
  { value: "player_04", label: "Popup khi đổi server phát", group: "Trình phát" },
  // 4. Phim ngan 9:16 (8 vi tri)
  { value: "short_preroll", label: "Video đầu phim (Pre-roll 9:16)", group: "Phim ngắn (9:16)" },
  { value: "short_feed_ad", label: "Xen giữa mỗi N tập (Feed Card)", group: "Phim ngắn (9:16)" },
  { value: "short_midroll", label: "Video giữa tập (Mid-roll)", group: "Phim ngắn (9:16)" },
  { value: "short_pause", label: "Banner khi tạm dừng tập", group: "Phim ngắn (9:16)" },
  { value: "short_popup", label: "Popup giữa khung 9:16", group: "Phim ngắn (9:16)" },
  { value: "short_14", label: "Banner góc trên khung", group: "Phim ngắn (9:16)" },
  { value: "short_15", label: "Banner góc dưới khung", group: "Phim ngắn (9:16)" },
  { value: "short_18", label: "Popup khi xem hết tập", group: "Phim ngắn (9:16)" },
  // 5. Reels 18+ (8 vi tri)
  { value: "short_01", label: "Khi vuốt qua clip Reels", group: "Reels (18+)" },
  { value: "short_02", label: "Khi tạm dừng clip Reels", group: "Reels (18+)" },
  { value: "short_03", label: "Khi bấm Thích", group: "Reels (18+)" },
  { value: "short_04", label: "Khi bấm Lưu", group: "Reels (18+)" },
  { value: "short_05", label: "Khi bấm Bình luận", group: "Reels (18+)" },
  { value: "short_06", label: "Khi bấm Chia sẻ", group: "Reels (18+)" },
  { value: "short_07", label: "Khi mở kênh người đăng", group: "Reels (18+)" },
  { value: "short_08", label: "Banner xen giữa vị trí 3 / 6 / 10", group: "Reels (18+)" },
  // 6. Trang xem phim (8 vi tri)
  { value: "watch_01", label: "Trên khung Player", group: "Trang xem" },
  { value: "watch_below_player", label: "Dưới khung Player", group: "Trang xem" },
  { value: "watch_12", label: "Đầu cột phải", group: "Trang xem" },
  { value: "sidebar_banner", label: "Cuối cột phải", group: "Trang xem" },
  { value: "watch_03", label: "Trên danh sách tập", group: "Trang xem" },
  { value: "watch_04", label: "Dưới danh sách tập", group: "Trang xem" },
  { value: "watch_07", label: "Trên mục bình luận", group: "Trang xem" },
  { value: "watch_05", label: "Trên mục đề xuất", group: "Trang xem" },
  // 7. Phong xem chung (7 vi tri — dong bo ca trang chu & /phim18)
  { value: "room_popup_fullscreen", label: "Popup toàn màn hình phòng xem chung", group: "Phòng xem chung" },
  { value: "room_popup_chat", label: "Popup khi bấm gửi tin nhắn", group: "Phòng xem chung" },
  { value: "room_popup_mic", label: "Popup khi bấm mở mic", group: "Phòng xem chung" },
  { value: "room_popup_copy", label: "Popup khi sao chép ID / Link phòng", group: "Phòng xem chung" },
  { value: "room_video_preroll", label: "Video đầu phim (đồng bộ cả phòng)", group: "Phòng xem chung" },
  { value: "room_video_midroll", label: "Video giữa phim (đồng bộ cả phòng)", group: "Phòng xem chung" },
  { value: "room_video_postroll", label: "Video cuối phim (đồng bộ cả phòng)", group: "Phòng xem chung" },
];

export const PLACEMENT_GROUPS: readonly string[] = [
  "Trang chủ",
  "Lớp phủ & Popup",
  "Trình phát",
  "Phim ngắn (9:16)",
  "Reels (18+)",
  "Trang xem",
  "Phòng xem chung",
];

export function isCleanPlacementKey(placement: string): boolean {
  return PLACEMENT_OPTIONS.some((opt) => opt.value === placement);
}

export function getPlacementGroup(placement: string): string {
  const found = PLACEMENT_OPTIONS.find((opt) => opt.value === placement);
  return found?.group ?? PLACEMENT_GROUPS[0];
}

export const PLACEMENT_LABEL_MAP = new Map<string, string>(
  PLACEMENT_OPTIONS.map((o) => [o.value, o.label]),
);

export const ANCHOR_OPTIONS: Array<{ value: AdAnchorPosition; label: string }> = [
  { value: "auto", label: "Tự động theo vị trí" },
  { value: "bottom-right", label: "Dưới phải" },
  { value: "bottom-left", label: "Dưới trái" },
  { value: "top-right", label: "Trên phải" },
  { value: "top-left", label: "Trên trái" },
  { value: "center", label: "Chính giữa" },
  { value: "bottom", label: "Giữa cạnh đáy" },
];

export const POSITION_MODE_OPTIONS: Array<{ value: AdPositionMode; label: string }> = [
  { value: "slot", label: "Theo khung vị trí" },
  { value: "free", label: "Tọa độ tự do (% màn hình)" },
];

export const OBJECT_FIT_OPTIONS: Array<{ value: AdObjectFit; label: string }> = [
  { value: "contain", label: "Giữ nguyên ảnh" },
  { value: "cover", label: "Lấp đầy (cắt gọn)" },
  { value: "fill", label: "Ép tự do ngang/dọc" },
];

export const CLOSE_POS_OPTIONS: Array<{ value: AdClosePosition; label: string }> = [
  { value: "top-right", label: "Góc trên phải" },
  { value: "top-left", label: "Góc trên trái" },
];

export const EMPTY_AD_INPUT: AdInputPayload = {
  title: "",
  placement: "header_banner",
  mediaType: "image",
  mediaUrl: "",
  mobileMediaUrl: "",
  targetUrl: "",
  htmlContent: "",
  vastUrl: "",
  animationPreset: "none",
  deviceTarget: "all",
  scope: "all",
  isActive: true,
  priority: 60,
  allowClose: true,
  openInNewTab: true,
  skipDelaySeconds: 5,
  cooldownMinutes: 0,
  startAt: null,
  endAt: null,
  excludePaths: "/admin,/cms",
  includePaths: "",
  targetCountries: "",
  ctaText: "",
  badgeLabel: "Tài trợ",
  widthPx: null,
  heightPx: null,
  mobileWidthPx: null,
  mobileHeightPx: null,
  widthUnit: "px",
  heightUnit: "px",
  mobileWidthUnit: "px",
  mobileHeightUnit: "px",
  bannerLayout: null,
  positionMode: "slot",
  xPct: null,
  yPct: null,
  objectFit: null,
  anchorId: "",
  anchorSide: "after",
  triggerSelector: "",
  triggerPath: "",
  triggerLabel: "",
  anchorPosition: "bottom-right",
  offsetX: 12,
  offsetY: 12,
  zIndex: 40,
  closePosition: "top-right",
  maxImpressionsPerHour: 0,
  weight: 50,
  midrollAtSeconds: 0,
  midrollMode: "once",
  midrollIntervalMinutes: 0,
  midrollPercent: 0,
  maxAdsPerEpisode: 3,
};

/** Nhan tom tat cach chen Mid-roll hien trong danh sach chien dich. */
export function midrollSummary(ad: AdItem): string {
  const cap = ad.maxAdsPerEpisode && ad.maxAdsPerEpisode > 0 ? ` (tối đa ${ad.maxAdsPerEpisode}/tập)` : "";
  if (ad.midrollMode === "interval") {
    return `Lặp mỗi ${Math.max(1, ad.midrollIntervalMinutes ?? 0)} phút${cap}`;
  }
  if (ad.midrollMode === "percent") {
    return `Chèn ở ${ad.midrollPercent ?? 0}% tập${cap}`;
  }
  return `Chèn ở ${ad.midrollAtSeconds ?? 0}s`;
}

/** Nhan tom tat tan suat chen quang cao giua cac tap Phim Ngan (short_feed_ad). */
export function shortFeedCadenceLabel(ad: AdItem): string {
  const cadence = Math.max(1, ad.midrollAtSeconds && ad.midrollAtSeconds > 0 ? ad.midrollAtSeconds : 3);
  const cap = ad.maxAdsPerEpisode && ad.maxAdsPerEpisode > 0 ? ` · tối đa ${ad.maxAdsPerEpisode}/phim` : "";
  return `Mỗi ${cadence} tập${cap}`;
}

export function adItemToInput(ad: AdItem): AdInputPayload {
  return {
    ...EMPTY_AD_INPUT,
    ...ad,
    mobileWidthPx: ad.mobileWidthPx ?? null,
    mobileHeightPx: ad.mobileHeightPx ?? null,
    widthUnit: ad.widthUnit === "%" ? "%" : "px",
    heightUnit: ad.heightUnit === "%" ? "%" : "px",
    mobileWidthUnit: ad.mobileWidthUnit === "%" ? "%" : "px",
    mobileHeightUnit: ad.mobileHeightUnit === "%" ? "%" : "px",
    bannerLayout: ad.bannerLayout === "square" || ad.bannerLayout === "wide" ? ad.bannerLayout : null,
    positionMode: ad.positionMode === "free" ? "free" : "slot",
    xPct: typeof ad.xPct === "number" && Number.isFinite(ad.xPct) ? ad.xPct : null,
    yPct: typeof ad.yPct === "number" && Number.isFinite(ad.yPct) ? ad.yPct : null,
    objectFit:
      ad.objectFit === "cover" || ad.objectFit === "contain" || ad.objectFit === "fill"
        ? ad.objectFit
        : null,
    anchorId: ad.anchorId ?? "",
    anchorSide: ad.anchorSide === "before" ? "before" : "after",
    triggerSelector: ad.triggerSelector ?? "",
    triggerPath: ad.triggerPath ?? "",
    triggerLabel: ad.triggerLabel ?? "",
    scope: ad.scope ?? "all",
    anchorPosition: ad.anchorPosition ?? "bottom-right",
    offsetX: ad.offsetX ?? 12,
    offsetY: ad.offsetY ?? 12,
    zIndex: ad.zIndex ?? 40,
    closePosition: ad.closePosition ?? "top-right",
    includePaths: ad.includePaths ?? "",
    targetCountries: ad.targetCountries ?? "",
    maxImpressionsPerHour: ad.maxImpressionsPerHour ?? 0,
    weight: ad.weight ?? 50,
    midrollAtSeconds: ad.midrollAtSeconds ?? 0,
    midrollMode: ad.midrollMode ?? "once",
    midrollIntervalMinutes: ad.midrollIntervalMinutes ?? 0,
    midrollPercent: ad.midrollPercent ?? 0,
    maxAdsPerEpisode: ad.maxAdsPerEpisode ?? 0,
  };
}

export function applyUtmParams(
  rawUrl: string,
  utm: { source: string; medium: string; campaign: string },
): string {
  const base = rawUrl.trim();
  if (!base) return "";
  try {
    const isRelative = base.startsWith("/");
    const parsed = new URL(base, "https://vuaphim.local");
    if (utm.source.trim()) parsed.searchParams.set("utm_source", utm.source.trim());
    if (utm.medium.trim()) parsed.searchParams.set("utm_medium", utm.medium.trim());
    if (utm.campaign.trim()) parsed.searchParams.set("utm_campaign", utm.campaign.trim());
    return isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.toString();
  } catch {
    return base;
  }
}

export function scheduleStatusOf(ad: AdItem): { label: string; tone: "ok" | "warn" | "muted" } {
  const now = Date.now();
  const startMs = ad.startAt ? Date.parse(ad.startAt) : NaN;
  const endMs = ad.endAt ? Date.parse(ad.endAt) : NaN;
  if (!Number.isNaN(startMs) && now < startMs) return { label: "Sắp chạy", tone: "warn" };
  if (!Number.isNaN(endMs) && now > endMs) return { label: "Đã hết hạn", tone: "muted" };
  if (ad.startAt || ad.endAt) return { label: "Đang theo lịch", tone: "ok" };
  return { label: "Luôn chạy", tone: "ok" };
}
