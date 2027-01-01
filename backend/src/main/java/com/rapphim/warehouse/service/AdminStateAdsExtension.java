package com.rapphim.warehouse.service;

import com.rapphim.warehouse.service.AdminStateService.AdInput;
import com.rapphim.warehouse.service.AdminStateService.AdItem;
import com.rapphim.warehouse.service.AdminStateService.AdsConfig;
import com.rapphim.warehouse.service.AdminStateService.PublicPlacementsResponse;
import com.rapphim.warehouse.service.admin.ViewerPermissionsModels.TierPermissions;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.rapphim.warehouse.service.AdminStatePersistence.clamp;
import static com.rapphim.warehouse.service.AdminStatePersistence.clampNullable;
import static com.rapphim.warehouse.service.AdminStatePersistence.cleanIsoOrNull;
import static com.rapphim.warehouse.service.AdminStatePersistence.cleanIsoOrNullQuiet;
import static com.rapphim.warehouse.service.AdminStatePersistence.cleanText;
import static com.rapphim.warehouse.service.AdminStatePersistence.normalizeChoice;
import static com.rapphim.warehouse.service.AdminStatePersistence.sanitizeUrlOrPath;

/**
 * Logic mo rong cho He thong Quang cao: cac vi tri dat (bao gom Phim Ngan), toa do neo/offset/zIndex,
 * includePaths, targetCountries (CF-IPCountry) va sap xep theo trong so A/B theo tang priority.
 */
final class AdminStateAdsExtension {

    private static final double GOLDEN_RATIO_CONJUGATE = 0.6180339887498949;
    private static final int OFFSET_MIN = -1000;
    private static final int OFFSET_MAX = 1000;
    private static final Pattern NUMBERED_PLACEMENT_PATTERN =
            Pattern.compile("^(banner|popup|player|short|watch)_(0[1-9]|1[0-9]|20)$");

    static final Set<String> VALID_PLACEMENTS = Set.of(
            "header_banner",
            "sidebar_banner",
            "watch_below_player",
            "catfish_bottom",
            "floating_corner",
            "popup_overlay",
            "interstitial",
            "skin_takeover",
            "inline_section",
            "player_preroll",
            "player_midroll",
            "player_postroll",
            "player_overlay",
            "player_pause",
            "popunder",
            "short_preroll",
            "short_feed_ad",
            "short_midroll",
            "short_popup",
            "short_pause",
            "short_overlay",
            "hero_native",
            "topic_native",
            "sponsor_row",
            "card_corner",
            "mid_leaderboard",
            "mid_double",
            "bottom_double",
            "room_popup_fullscreen",
            "room_popup_chat",
            "room_popup_mic",
            "room_popup_copy",
            "room_video_preroll",
            "room_video_midroll",
            "room_video_postroll"
    );

    static final Set<String> VALID_MIDROLL_MODES = Set.of("once", "interval", "percent");

    static final Set<String> VALID_SCOPES = Set.of("all", "main", "adult");

    static final Set<String> VALID_MEDIA_TYPES = Set.of(
            "image", "animated_image", "video", "vast_xml", "custom_html", "iframe"
    );

    static final Set<String> VALID_ANIMATIONS = Set.of(
            "none", "glow_pulse", "shimmer", "shake", "hover_zoom",
            "neon_flash", "urgent_blink", "pulse_scale"
    );

    static final Set<String> VALID_ANCHOR_POSITIONS = Set.of(
            "auto", "top-left", "top-right", "bottom-left", "bottom-right", "center", "bottom"
    );

    static final Set<String> VALID_CLOSE_POSITIONS = Set.of("top-right", "top-left");

    static final Set<String> VALID_POSITION_MODES = Set.of("slot", "free");

    static final Set<String> VALID_OBJECT_FITS = Set.of("cover", "contain", "fill");

    private AdminStateAdsExtension() {}

    static boolean isValidPlacement(String key) {
        if (key == null || key.isBlank()) return false;
        String clean = key.trim().toLowerCase(Locale.ROOT);
        return VALID_PLACEMENTS.contains(clean) || NUMBERED_PLACEMENT_PATTERN.matcher(clean).matches();
    }

    private static String normalizePlacement(String raw, String fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        return isValidPlacement(clean) ? clean : fallback;
    }

    static AdItem buildAdItem(AdInput input, AdItem existing) {
        if (input == null) {
            throw new IllegalArgumentException("Thiếu dữ liệu quảng cáo.");
        }
        String title = cleanText(input.title(), 120, "");
        if (title.isEmpty()) {
            throw new IllegalArgumentException("Tiêu đề quảng cáo không được để trống.");
        }
        String placement = normalizePlacement(input.placement(), "header_banner");
        String mediaType = normalizeChoice(input.mediaType(), VALID_MEDIA_TYPES, "image");
        String anim = normalizeChoice(input.animationPreset(), VALID_ANIMATIONS, "none");
        String device = switch ((input.deviceTarget() == null ? "all" : input.deviceTarget()).toLowerCase(Locale.ROOT)) {
            case "desktop", "mobile" -> input.deviceTarget().toLowerCase(Locale.ROOT);
            default -> "all";
        };

        String startAt = cleanIsoOrNull(input.startAt());
        String endAt = cleanIsoOrNull(input.endAt());
        if (startAt != null && endAt != null && Instant.parse(endAt).isBefore(Instant.parse(startAt))) {
            throw new IllegalArgumentException("Thời gian kết thúc phải sau thời gian bắt đầu.");
        }

        String id = (input.id() != null && !input.id().isBlank())
                ? input.id().trim()
                : UUID.randomUUID().toString();

        return new AdItem(
                id,
                title,
                placement,
                mediaType,
                sanitizeUrlOrPath(input.mediaUrl(), ""),
                sanitizeUrlOrPath(input.mobileMediaUrl(), ""),
                sanitizeUrlOrPath(input.targetUrl(), ""),
                input.htmlContent() == null ? "" : input.htmlContent(),
                sanitizeUrlOrPath(input.vastUrl(), ""),
                anim,
                device,
                input.isActive() == null || input.isActive(),
                clamp(input.priority() == null ? 50 : input.priority(), 1, 999),
                input.allowClose() == null || input.allowClose(),
                input.openInNewTab() == null || input.openInNewTab(),
                clamp(input.skipDelaySeconds() == null ? 5 : input.skipDelaySeconds(), 0, 60),
                clamp(input.cooldownMinutes() == null ? 0 : input.cooldownMinutes(), 0, 1440),
                startAt,
                endAt,
                cleanText(input.excludePaths(), 300, "/admin,/cms"),
                cleanText(input.ctaText(), 60, ""),
                cleanText(input.badgeLabel(), 40, "Tài trợ"),
                clampDimension(input.widthPx(), input.widthUnit(), 40, 2560),
                clampDimension(input.heightPx(), input.heightUnit(), 30, 1200),
                existing != null ? existing.impressions() : 0L,
                existing != null ? existing.clicks() : 0L,
                existing != null ? existing.createdAt() : Instant.now().toString(),
                normalizeChoice(input.anchorPosition(), VALID_ANCHOR_POSITIONS, "auto"),
                clamp(input.offsetX() == null ? 0 : input.offsetX(), OFFSET_MIN, OFFSET_MAX),
                clamp(input.offsetY() == null ? 0 : input.offsetY(), OFFSET_MIN, OFFSET_MAX),
                clamp(input.zIndex() == null || input.zIndex() <= 0 ? 40 : input.zIndex(), 1, 9999),
                normalizeChoice(input.closePosition(), VALID_CLOSE_POSITIONS, "top-right"),
                cleanText(input.includePaths(), 300, ""),
                normalizeCountries(input.targetCountries()),
                clamp(input.maxImpressionsPerHour() == null ? 0 : input.maxImpressionsPerHour(), 0, 999),
                clamp(input.weight() == null || input.weight() <= 0 ? 50 : input.weight(), 1, 100),
                clamp(input.midrollAtSeconds() == null ? 0 : input.midrollAtSeconds(), 0, 7200),
                normalizeChoice(input.midrollMode(), VALID_MIDROLL_MODES, "once"),
                clamp(input.midrollIntervalMinutes() == null ? 0 : input.midrollIntervalMinutes(), 0, 120),
                clamp(input.midrollPercent() == null ? 0 : input.midrollPercent(), 0, 95),
                clamp(input.maxAdsPerEpisode() == null ? 0 : input.maxAdsPerEpisode(), 0, 20),
                normalizeChoice(input.scope(), VALID_SCOPES, "all"),
                clampDimension(input.mobileWidthPx(), input.mobileWidthUnit(), 40, 1200),
                clampDimension(input.mobileHeightPx(), input.mobileHeightUnit(), 30, 1200),
                normalizeSizeUnit(input.widthUnit()),
                normalizeSizeUnit(input.heightUnit()),
                normalizeSizeUnit(input.mobileWidthUnit()),
                normalizeSizeUnit(input.mobileHeightUnit()),
                normalizeBannerLayout(input.bannerLayout()),
                normalizePositionMode(input.positionMode()),
                normalizePct(input.xPct()),
                normalizePct(input.yPct()),
                normalizeObjectFit(input.objectFit()),
                cleanText(input.anchorId(), 120, ""),
                normalizeAnchorSide(input.anchorSide()),
                cleanText(input.triggerSelector(), 300, ""),
                cleanText(input.triggerPath(), 200, ""),
                cleanText(input.triggerLabel(), 160, "")
        );
    }

    static AdItem normalizeAdItem(AdItem raw) {
        if (raw == null) return null;
        return new AdItem(
                raw.id(),
                raw.title(),
                normalizePlacement(raw.placement(), "header_banner"),
                normalizeChoice(raw.mediaType(), VALID_MEDIA_TYPES, "image"),
                sanitizeUrlOrPath(raw.mediaUrl(), ""),
                sanitizeUrlOrPath(raw.mobileMediaUrl(), ""),
                sanitizeUrlOrPath(raw.targetUrl(), ""),
                raw.htmlContent() == null ? "" : raw.htmlContent(),
                sanitizeUrlOrPath(raw.vastUrl(), ""),
                normalizeChoice(raw.animationPreset(), VALID_ANIMATIONS, "none"),
                raw.deviceTarget() == null ? "all" : raw.deviceTarget(),
                raw.isActive(),
                clamp(raw.priority() <= 0 ? 50 : raw.priority(), 1, 999),
                raw.allowClose(),
                raw.openInNewTab(),
                clamp(raw.skipDelaySeconds(), 0, 60),
                clamp(raw.cooldownMinutes(), 0, 1440),
                cleanIsoOrNullQuiet(raw.startAt()),
                cleanIsoOrNullQuiet(raw.endAt()),
                raw.excludePaths() == null ? "/admin,/cms" : raw.excludePaths(),
                raw.ctaText() == null ? "" : raw.ctaText(),
                raw.badgeLabel() == null ? "Tài trợ" : raw.badgeLabel(),
                clampDimension(raw.widthPx(), raw.widthUnit(), 40, 2560),
                clampDimension(raw.heightPx(), raw.heightUnit(), 30, 1200),
                Math.max(0L, raw.impressions()),
                Math.max(0L, raw.clicks()),
                raw.createdAt() == null ? Instant.now().toString() : raw.createdAt(),
                normalizeChoice(raw.anchorPosition(), VALID_ANCHOR_POSITIONS, "auto"),
                clamp(raw.offsetX(), OFFSET_MIN, OFFSET_MAX),
                clamp(raw.offsetY(), OFFSET_MIN, OFFSET_MAX),
                clamp(raw.zIndex() <= 0 ? 40 : raw.zIndex(), 1, 9999),
                normalizeChoice(raw.closePosition(), VALID_CLOSE_POSITIONS, "top-right"),
                raw.includePaths() == null ? "" : raw.includePaths(),
                normalizeCountries(raw.targetCountries()),
                clamp(raw.maxImpressionsPerHour(), 0, 999),
                clamp(raw.weight() <= 0 ? 50 : raw.weight(), 1, 100),
                clamp(raw.midrollAtSeconds(), 0, 7200),
                normalizeChoice(raw.midrollMode(), VALID_MIDROLL_MODES, "once"),
                clamp(raw.midrollIntervalMinutes(), 0, 120),
                clamp(raw.midrollPercent(), 0, 95),
                clamp(raw.maxAdsPerEpisode(), 0, 20),
                normalizeChoice(raw.scope(), VALID_SCOPES, "all"),
                clampDimension(raw.mobileWidthPx(), raw.mobileWidthUnit(), 40, 1200),
                clampDimension(raw.mobileHeightPx(), raw.mobileHeightUnit(), 30, 1200),
                normalizeSizeUnit(raw.widthUnit()),
                normalizeSizeUnit(raw.heightUnit()),
                normalizeSizeUnit(raw.mobileWidthUnit()),
                normalizeSizeUnit(raw.mobileHeightUnit()),
                normalizeBannerLayout(raw.bannerLayout()),
                normalizePositionMode(raw.positionMode()),
                normalizePct(raw.xPct()),
                normalizePct(raw.yPct()),
                normalizeObjectFit(raw.objectFit()),
                cleanText(raw.anchorId(), 120, ""),
                normalizeAnchorSide(raw.anchorSide()),
                cleanText(raw.triggerSelector(), 300, ""),
                cleanText(raw.triggerPath(), 200, ""),
                cleanText(raw.triggerLabel(), 160, "")
        );
    }

    static PublicPlacementsResponse filterAndOrderPlacements(List<AdItem> ads,
                                                             AdsConfig cfg,
                                                             String device,
                                                             String currentPath,
                                                             boolean isVip,
                                                             String countryCode,
                                                             long configVersion,
                                                             long rotationStep) {
        return filterAndOrderPlacements(ads, cfg, device, currentPath, isVip, null, countryCode, configVersion, rotationStep);
    }

    static PublicPlacementsResponse filterAndOrderPlacements(List<AdItem> ads,
                                                             AdsConfig cfg,
                                                             String device,
                                                             String currentPath,
                                                             boolean isVip,
                                                             TierPermissions tierPerms,
                                                             String countryCode,
                                                             long configVersion,
                                                             long rotationStep) {
        return filterAndOrderPlacements(ads, cfg, device, currentPath, isVip, false, tierPerms, countryCode, configVersion, rotationStep);
    }

    static PublicPlacementsResponse filterAndOrderPlacements(List<AdItem> ads,
                                                             AdsConfig cfg,
                                                             String device,
                                                             String currentPath,
                                                             boolean isVip,
                                                             boolean isMod,
                                                             TierPermissions tierPerms,
                                                             String countryCode,
                                                             long configVersion,
                                                             long rotationStep) {
        boolean hideByTier = tierPerms != null
                ? (isMod ? tierPerms.hideAds() : (isVip ? (tierPerms.hideAds() && cfg.hideForVip()) : tierPerms.hideAds()))
                : (isVip && cfg.hideForVip());
        if (!cfg.masterEnabled() || hideByTier) {
            return new PublicPlacementsResponse(false, cfg, List.of(), configVersion);
        }

        String normDevice = "mobile".equalsIgnoreCase(device) ? "mobile" : "desktop";
        String normPath = (currentPath == null || currentPath.isBlank()) ? "/" : currentPath.trim();
        if (normPath.startsWith("/xem-chung") || normPath.startsWith("/phim18/xem-chung")) {
            return new PublicPlacementsResponse(false, cfg, List.of(), configVersion);
        }
        boolean isAdultSurface = "/phim18".equals(normPath) || normPath.startsWith("/phim18/");
        boolean isRoomSurface = isWatchRoomPath(normPath);
        String normCountry = (countryCode == null || countryCode.isBlank())
                ? null : countryCode.trim().toUpperCase(Locale.ROOT);
        Instant now = Instant.now();

        List<AdItem> matching = ads.stream()
                .filter(AdItem::isActive)
                .filter(ad -> matchesScope(ad.scope(), isAdultSurface))
                .filter(ad -> {
                    boolean isRoomAd = isRoomPlacement(ad.placement());
                    // Phong xem chung chi hien quang cao room_* de tranh de banner/popup ngoai luong.
                    if (isRoomSurface && !isRoomAd) return false;
                    if (!isRoomSurface && isRoomAd) return false;
                    if (("player_preroll".equals(ad.placement())
                            || "player_midroll".equals(ad.placement())
                            || "player_postroll".equals(ad.placement())
                            || "room_video_preroll".equals(ad.placement())
                            || "room_video_midroll".equals(ad.placement())
                            || "room_video_postroll".equals(ad.placement())
                            || "short_preroll".equals(ad.placement())
                            || "short_midroll".equals(ad.placement())
                            || "short_feed_ad".equals(ad.placement()))
                            && !cfg.prerollEnabled()) {
                        return false;
                    }
                    if ("popunder".equals(ad.placement()) && !cfg.popunderEnabled()) return false;
                    if (!"all".equals(ad.deviceTarget()) && !normDevice.equals(ad.deviceTarget())) return false;
                    Instant startInst = parseInstantQuiet(ad.startAt());
                    Instant endInst = parseInstantQuiet(ad.endAt());
                    if (startInst != null && now.isBefore(startInst)) return false;
                    if (endInst != null && now.isAfter(endInst)) return false;
                    if (matchesPathPatterns(normPath, ad.excludePaths())) return false;
                    if (ad.includePaths() != null && !ad.includePaths().isBlank()
                            && !matchesPathPatterns(normPath, ad.includePaths())) {
                        return false;
                    }
                    return matchesCountry(normCountry, ad.targetCountries());
                })
                .sorted(Comparator.comparingInt(AdItem::priority).reversed()
                        .thenComparing(AdItem::createdAt, Comparator.reverseOrder())
                        .thenComparing(AdItem::id))
                .toList();

        List<AdItem> ordered = orderByPriorityAndWeight(matching, rotationStep);
        return new PublicPlacementsResponse(true, cfg, ordered, configVersion);
    }

    static List<AdItem> withTelemetryIncremented(List<AdItem> ads, String adId, boolean isClick) {
        String targetId = adId.trim();
        List<AdItem> nextAds = new ArrayList<>(ads.size());
        boolean changed = false;
        for (AdItem ad : ads) {
            if (ad.id().equals(targetId)) {
                changed = true;
                nextAds.add(new AdItem(
                        ad.id(), ad.title(), ad.placement(), ad.mediaType(),
                        ad.mediaUrl(), ad.mobileMediaUrl(), ad.targetUrl(), ad.htmlContent(),
                        ad.vastUrl(), ad.animationPreset(), ad.deviceTarget(), ad.isActive(),
                        ad.priority(), ad.allowClose(), ad.openInNewTab(), ad.skipDelaySeconds(),
                        ad.cooldownMinutes(), ad.startAt(), ad.endAt(), ad.excludePaths(),
                        ad.ctaText(), ad.badgeLabel(), ad.widthPx(), ad.heightPx(),
                        isClick ? ad.impressions() : ad.impressions() + 1,
                        isClick ? ad.clicks() + 1 : ad.clicks(),
                        ad.createdAt(),
                        ad.anchorPosition(), ad.offsetX(), ad.offsetY(), ad.zIndex(),
                        ad.closePosition(), ad.includePaths(), ad.targetCountries(),
                        ad.maxImpressionsPerHour(), ad.weight(), ad.midrollAtSeconds(),
                        ad.midrollMode(), ad.midrollIntervalMinutes(), ad.midrollPercent(), ad.maxAdsPerEpisode(),
                        ad.scope(),
                        ad.mobileWidthPx(), ad.mobileHeightPx(),
                        ad.widthUnit(), ad.heightUnit(),
                        ad.mobileWidthUnit(), ad.mobileHeightUnit(),
                        ad.bannerLayout(),
                        ad.positionMode(), ad.xPct(), ad.yPct(), ad.objectFit(),
                        ad.anchorId(), ad.anchorSide(), ad.triggerSelector(), ad.triggerPath(), ad.triggerLabel()
                ));
            } else {
                nextAds.add(ad);
            }
        }
        return changed ? List.copyOf(nextAds) : null;
    }

    static String normalizeSizeUnit(String raw) {
        if (raw == null || raw.isBlank()) return null;
        return "%".equals(raw.trim()) ? "%" : "px";
    }

    static String normalizeBannerLayout(String raw) {
        if (raw == null || raw.isBlank()) return null;
        return switch (raw.trim().toLowerCase(Locale.ROOT)) {
            case "square" -> "square";
            case "wide" -> "wide";
            default -> null;
        };
    }

    static String normalizePositionMode(String raw) {
        if (raw == null || raw.isBlank()) return "slot";
        return "free".equals(raw.trim().toLowerCase(Locale.ROOT)) ? "free" : "slot";
    }

    static String normalizeObjectFit(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        return VALID_OBJECT_FITS.contains(clean) ? clean : null;
    }

    static Double normalizePct(Double value) {
        if (value == null || !Double.isFinite(value)) return null;
        return Math.max(0.0, Math.min(100.0, value));
    }

    static String normalizeAnchorSide(String raw) {
        return "before".equalsIgnoreCase(raw == null ? null : raw.trim()) ? "before" : "after";
    }

    static boolean isRoomPlacement(String placement) {
        return placement != null && placement.startsWith("room_");
    }

    private static boolean isWatchRoomPath(String path) {
        return "/xem-chung".equals(path) || path.startsWith("/xem-chung/")
                || "/phim18/xem-chung".equals(path) || path.startsWith("/phim18/xem-chung/");
    }

    private static Instant parseInstantQuiet(String iso) {
        if (iso == null || iso.isBlank()) return null;
        try {
            return Instant.parse(iso.trim());
        } catch (RuntimeException ex) {
            return null;
        }
    }

    private static boolean matchesScope(String rawScope, boolean isAdultSurface) {
        String scope = (rawScope == null || rawScope.isBlank()) ? "all" : rawScope.trim().toLowerCase(Locale.ROOT);
        if ("all".equals(scope)) return true;
        return isAdultSurface ? "adult".equals(scope) : "main".equals(scope);
    }

    // ------------------------------------------------------------------ weighted rotation & matchers

    private static List<AdItem> orderByPriorityAndWeight(List<AdItem> sorted, long rotationStep) {
        if (sorted.size() <= 1) return sorted;
        Map<Integer, List<AdItem>> byPriority = new TreeMap<>(Comparator.reverseOrder());
        for (AdItem ad : sorted) {
            byPriority.computeIfAbsent(ad.priority(), k -> new ArrayList<>()).add(ad);
        }
        List<AdItem> result = new ArrayList<>(sorted.size());
        long step = Math.max(0L, rotationStep);
        int tierOffset = 0;
        for (List<AdItem> group : byPriority.values()) {
            if (group.size() <= 1) {
                result.addAll(group);
                continue;
            }
            List<AdItem> pool = new ArrayList<>(group);
            int pickIndex = 0;
            while (!pool.isEmpty()) {
                if (pool.size() == 1) {
                    result.add(pool.remove(0));
                    break;
                }
                int totalWeight = 0;
                for (AdItem candidate : pool) {
                    totalWeight += Math.max(1, candidate.weight());
                }
                double frac = ((step + tierOffset + pickIndex) * GOLDEN_RATIO_CONJUGATE) % 1.0;
                if (frac < 0) frac += 1.0;
                double threshold = frac * totalWeight;
                int chosenIdx = pool.size() - 1;
                double acc = 0.0;
                for (int i = 0; i < pool.size(); i++) {
                    acc += Math.max(1, pool.get(i).weight());
                    if (acc > threshold) {
                        chosenIdx = i;
                        break;
                    }
                }
                result.add(pool.remove(chosenIdx));
                pickIndex++;
            }
            tierOffset++;
        }
        return List.copyOf(result);
    }

    static boolean matchesPathPatterns(String currentPath, String patterns) {
        if (patterns == null || patterns.isBlank()) return false;
        for (String raw : patterns.split(",")) {
            String p = raw.trim();
            if (p.isEmpty()) continue;
            if ("/".equals(p)) {
                if ("/".equals(currentPath)) return true;
            } else if (p.endsWith("*")) {
                String prefix = p.substring(0, p.length() - 1);
                if (!prefix.isEmpty() && currentPath.startsWith(prefix)) return true;
            } else if (currentPath.startsWith(p)) {
                return true;
            }
        }
        return false;
    }

    static boolean matchesCountry(String normCountry, String targetCountries) {
        if (targetCountries == null || targetCountries.isBlank()) return true;
        if (normCountry == null || normCountry.isBlank()) return false;
        for (String code : targetCountries.split("[,;\\s]+")) {
            if (!code.isBlank() && code.trim().equalsIgnoreCase(normCountry)) {
                return true;
            }
        }
        return false;
    }

    private static Integer clampDimension(Integer value, String unit, int minPx, int maxPx) {
        if (value == null) return null;
        if ("%".equals(normalizeSizeUnit(unit))) {
            return clamp(value, 5, 100);
        }
        return clamp(value, minPx, maxPx);
    }

    static String normalizeCountries(String raw) {
        if (raw == null || raw.isBlank()) return "";
        LinkedHashSet<String> codes = new LinkedHashSet<>();
        for (String token : raw.split("[,;\\s]+")) {
            String clean = token.trim().toUpperCase(Locale.ROOT);
            if (clean.matches("^[A-Z]{2}$")) {
                codes.add(clean);
            }
        }
        String joined = String.join(",", codes);
        return joined.length() > 120 ? joined.substring(0, 120) : joined;
    }
}
