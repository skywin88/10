package com.rapphim.warehouse.adult.rooms;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService;
import com.rapphim.warehouse.adult.discovery.AdultDiscoveryService.CommunityPostCreateInput;
import com.rapphim.warehouse.adult.discovery.AdultPlaybackService;
import com.rapphim.warehouse.adult.model.AdultDomainModels.AdultRoomMessageRecord;
import com.rapphim.warehouse.adult.model.AdultDomainModels.AdultRoomRecord;
import com.rapphim.warehouse.adult.model.AdultDomainModels.AdultVideoRecord;
import com.rapphim.warehouse.adult.model.AdultStatusException;
import com.rapphim.warehouse.adult.repo.AdultWarehouseStore;
import com.rapphim.warehouse.adult.settings.AdultSettingsService;
import com.rapphim.warehouse.adult.settings.AdultSettingsService.AdultSettings;
import com.rapphim.warehouse.adult.social.SocialService;
import com.rapphim.warehouse.adult.social.SocialService.SocialUserSummary;
import com.rapphim.warehouse.exception.ResourceNotFoundException;
import com.rapphim.warehouse.service.admin.AdminUsersService;
import com.rapphim.warehouse.service.admin.CommunityForumService;
import com.rapphim.warehouse.service.admin.StreamingInfraService;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Lazy;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;

import static com.rapphim.warehouse.adult.model.AdultDomainModels.VALID_ROOM_PRIVACIES;
import static com.rapphim.warehouse.adult.model.AdultDomainModels.cleanText;
import static com.rapphim.warehouse.adult.model.AdultDomainModels.hasText;
import static com.rapphim.warehouse.adult.model.AdultDomainModels.nowIso;

/**
 * Phong xem chung danh rieng cho /phim18 (/api/v1/adult/rooms/**):
 * - Gioi han toi da roomsMaxMembers (mac dinh 5) voi Redis Lua EVAL + khoa dong bo bo nho
 * - Loc chan hai chieu, ton trong privacy PUBLIC/FRIENDS/INVITE_ONLY
 * - Chi ho tro am thanh WebRTC (videoAllowed = false), chat TTL 24 gio, SSE va moi qua cong dong.
 */
@Service
public class AdultWatchRoomService {

    private static final Logger log = LoggerFactory.getLogger(AdultWatchRoomService.class);
    private static final String ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    private static final int ROOM_CODE_LEN = 6;
    private static final long ROOM_TTL_SEC = 86_400L;
    // Tang timeout len 30 phut de han che ngat ket noi som; client van tu ket noi lai an toan
    private static final long SSE_TIMEOUT_MS = TimeUnit.MINUTES.toMillis(30);
    private static final long HEARTBEAT_INTERVAL_SEC = 4L;
    private static final long ANCHOR_COOLDOWN_MS = 2_000L;
    private static final int MAX_EMITTERS_PER_MEMBER = 4;
    private static final int SSE_DISPATCH_LANES = 8;
    private static final int SSE_DISPATCH_QUEUE_CAPACITY = 256;
    private static final int SSE_PING_RESERVE_SLOTS = SSE_DISPATCH_QUEUE_CAPACITY / 4;
    private static final int MAX_ROOM_MESSAGES_CACHE = 200;
    private static final long EMPTY_ROOM_EVICT_MS = TimeUnit.MINUTES.toMillis(7);
    private static final long HOST_LEAVE_GRACE_MS = 35_000L;
    private static final long DISCONNECT_LEAVE_MS = 90_000L;
    private static final int PLAYBACK_RATE_LIMIT = 20;
    private static final long PLAYBACK_WINDOW_MS = 3_000L;
    private static final long CHAT_COOLDOWN_MS = 800L;
    private static final long INVITE_COOLDOWN_MS = 2_000L;
    private static final int MAX_PENDING_VOICE_SIGNALS = 32;
    private static final long VOICE_SIGNAL_TTL_MS = 15_000L;
    private static final int MAX_VOICE_SIGNAL_PAYLOAD_CHARS = 32_768;
    private static final int VOICE_SIGNAL_RATE_LIMIT = 120;
    private static final long VOICE_SIGNAL_WINDOW_MS = 5_000L;
    private static final int VOICE_STATE_RATE_LIMIT = 10;
    private static final long VOICE_STATE_WINDOW_MS = 5_000L;
    private static final ObjectMapper VOICE_SIGNAL_MAPPER = new ObjectMapper();
    private static final Set<String> VALID_SIGNAL_TYPES = Set.of("offer", "answer", "ice", "ice_batch");
    private static final Set<String> VALID_CONTROL_MODES = Set.of("host_only", "everyone");
    private static final Set<String> VALID_PLAYBACK_ACTIONS = Set.of("play", "pause", "seek", "rate", "anchor", "change_video");

    private static final DefaultRedisScript<Long> JOIN_SEAT_LUA_SCRIPT = new DefaultRedisScript<>(
            """
            if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then
                redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
                return 1
            end
            if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[2]) then
                return 0
            end
            redis.call('SADD', KEYS[1], ARGV[1])
            redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
            return 1
            """,
            Long.class
    );

    private final AdultWarehouseStore store;
    private final AdultSettingsService settingsService;
    private final SocialService socialService;
    private final ObjectProvider<StreamingInfraService> streamingInfraProvider;
    private final ObjectProvider<StringRedisTemplate> redisProvider;
    private volatile ObjectProvider<AdultDiscoveryService> adultDiscoveryProvider;
    private volatile ObjectProvider<AdminUsersService> adminUsersProvider;

    private final ConcurrentHashMap<String, LiveRoom> liveRooms = new ConcurrentHashMap<>();
    private final SecureRandom secureRandom = new SecureRandom();
    private final ScheduledExecutorService sseScheduler;
    private final ThreadPoolExecutor[] sseDispatchLanes;

    // Giu nguyen chu ky 6 tham so de tuong thich test khoi tao truc tiep; tham so thu 5 khong con duoc dung
    @Autowired
    public AdultWatchRoomService(
            AdultWarehouseStore store,
            AdultSettingsService settingsService,
            SocialService socialService,
            ObjectProvider<StreamingInfraService> streamingInfraProvider,
            ObjectProvider<CommunityForumService> ignoredCommunityForumProvider,
            @Qualifier("adultStringRedisTemplate") ObjectProvider<StringRedisTemplate> redisProvider
    ) {
        this.store = store;
        this.settingsService = settingsService;
        this.socialService = socialService;
        this.streamingInfraProvider = streamingInfraProvider;
        this.redisProvider = redisProvider;
        this.sseDispatchLanes = createSseDispatchLanes();
        this.sseScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "adult-rooms-sse");
            t.setDaemon(true);
            return t;
        });
        this.sseScheduler.scheduleAtFixedRate(
                this::sendPingSafe,
                HEARTBEAT_INTERVAL_SEC,
                HEARTBEAT_INTERVAL_SEC,
                TimeUnit.SECONDS
        );
    }

    @Autowired(required = false)
    void setAdultDiscoveryProvider(ObjectProvider<AdultDiscoveryService> adultDiscoveryProvider) {
        this.adultDiscoveryProvider = adultDiscoveryProvider;
    }

    @Autowired(required = false)
    void setAdminUsersProvider(@Lazy ObjectProvider<AdminUsersService> adminUsersProvider) {
        this.adminUsersProvider = adminUsersProvider;
    }

    @PreDestroy
    public void shutdown() {
        sseScheduler.shutdownNow();
        for (ThreadPoolExecutor lane : sseDispatchLanes) {
            lane.shutdownNow();
        }
        liveRooms.values().forEach(r -> r.subscribers.forEach(s -> completeQuietly(s.emitter)));
        liveRooms.clear();
    }

    private record RoomSubscriber(SseEmitter emitter, String userId) {}
    private record PendingVoiceSignal(Map<String, Object> payload, long createdAtMs) {}

    private static final class LiveRoom {
        final String roomCode;
        final Object seatLock = new Object();
        volatile String hostUserId;
        volatile long videoId;
        volatile String videoSlug;
        volatile String title;
        volatile String privacy;
        volatile int maxMembers;
        volatile String controlMode;
        volatile boolean voiceEnabled;
        volatile boolean playing;
        volatile double positionSec;
        volatile double playbackRate = 1.0;
        volatile long stateUpdatedAtMs;
        volatile long stateVersion = 1L;
        volatile boolean closed;
        volatile long emptySinceMs;
        volatile long emptySubscribersSinceMs;
        final Set<String> members = new LinkedHashSet<>();
        final Set<String> voiceActiveUserIds = ConcurrentHashMap.newKeySet();
        final Set<String> voiceMutedUserIds = ConcurrentHashMap.newKeySet();
        final Set<String> invitedUserIds = ConcurrentHashMap.newKeySet();
        final ConcurrentHashMap<String, Long> lastSeenMsByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, Long> lastAnchorAtByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, ArrayDeque<Long>> playbackTimestampsByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, Long> lastChatAtByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, Long> lastInviteAtByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, ArrayDeque<PendingVoiceSignal>> pendingVoiceSignalsByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, ArrayDeque<Long>> voiceSignalTimestampsByUser = new ConcurrentHashMap<>();
        final ConcurrentHashMap<String, ArrayDeque<Long>> voiceStateTimestampsByUser = new ConcurrentHashMap<>();
        final CopyOnWriteArrayList<RoomSubscriber> subscribers = new CopyOnWriteArrayList<>();
        // Bo dem tin nhan gioi han theo phong (duoc bao ve boi seatLock) de tranh quet toan bo store
        final List<AdultRoomMessageRecord> recentMessages = new ArrayList<>();
        final String createdAt;
        volatile String updatedAt;

        LiveRoom(String roomCode, String hostUserId, long videoId, String videoSlug, String title,
                 String privacy, int maxMembers, String controlMode, boolean voiceEnabled,
                 String nowIso, long nowMs) {
            this.roomCode = roomCode;
            this.hostUserId = hostUserId;
            this.videoId = videoId;
            this.videoSlug = videoSlug;
            this.title = title;
            this.privacy = privacy;
            this.maxMembers = maxMembers;
            this.controlMode = controlMode;
            this.voiceEnabled = voiceEnabled;
            this.stateUpdatedAtMs = nowMs;
            this.createdAt = nowIso;
            this.updatedAt = nowIso;
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CreateRoomInput(
            Long videoId,
            String videoSlug,
            String title,
            String privacy,
            Integer maxMembers,
            String controlMode,
            Boolean voiceEnabled
    ) {
        public CreateRoomInput(Long videoId, String videoSlug, String title, String privacy, Integer maxMembers) {
            this(videoId, videoSlug, title, privacy, maxMembers, null, null);
        }

        @JsonCreator
        public static CreateRoomInput fromJson(
                @JsonProperty("videoId") Long videoId,
                @JsonProperty("videoSlug") String videoSlug,
                @JsonProperty("title") String title,
                @JsonProperty("privacy") String privacy,
                @JsonProperty("maxMembers") Integer maxMembers,
                @JsonProperty("controlMode") String controlMode,
                @JsonProperty("voiceEnabled") Boolean voiceEnabled
        ) {
            return new CreateRoomInput(videoId, videoSlug, title, privacy, maxMembers, controlMode, voiceEnabled);
        }
    }

    public record RoomSettingsInput(
            String controlMode,
            String privacy,
            Boolean isPublic,
            Boolean voiceEnabled,
            Integer maxMembers,
            String title
    ) {}

    public record SwitchVideoInput(
            Long videoId,
            String videoSlug
    ) {}

    public record PlaybackSyncInput(
            String action,
            Boolean playing,
            Double positionSec,
            Double playbackRate,
            Long videoId,
            String videoSlug
    ) {}

    public record VoiceStateInput(Boolean active) {}

    public record VoiceSignalInput(
            String type,
            String targetUserId,
            String mediaKind,
            Object payload
    ) {}

    public record RoomInviteInput(
            String targetUserId,
            String targetHandle,
            String channel,
            Boolean postToCommunity
    ) {}

    public record RoomMemberView(
            String userId,
            String handle,
            String displayName,
            String avatarUrl,
            boolean host,
            boolean vipActive,
            String communityRole,
            boolean voiceActive,
            boolean online,
            String nameTier,
            boolean voiceMuted,
            Long voiceBanExpiresAt
    ) {
        public RoomMemberView(
                String userId,
                String handle,
                String displayName,
                String avatarUrl,
                boolean host,
                boolean vipActive,
                String communityRole,
                boolean voiceActive,
                boolean online
        ) {
            this(userId, handle, displayName, avatarUrl, host, vipActive, communityRole,
                    voiceActive, online, "normal", false, null);
        }

        public RoomMemberView(
                String userId,
                String handle,
                String displayName,
                String avatarUrl,
                boolean host,
                boolean vipActive,
                String communityRole,
                boolean voiceActive
        ) {
            this(userId, handle, displayName, avatarUrl, host, vipActive, communityRole,
                    voiceActive, true, "normal", false, null);
        }

        public RoomMemberView(
                String userId,
                String handle,
                String displayName,
                String avatarUrl,
                boolean host,
                boolean vipActive,
                String communityRole
        ) {
            this(userId, handle, displayName, avatarUrl, host, vipActive, communityRole,
                    false, true, "normal", false, null);
        }

        public RoomMemberView(
                String userId,
                String handle,
                String displayName,
                String avatarUrl,
                boolean host
        ) {
            this(userId, handle, displayName, avatarUrl, host, false, "",
                    false, true, "normal", false, null);
        }
    }

    public record AdultRoomSnapshot(
            String roomCode,
            String scope,
            String hostUserId,
            long videoId,
            String videoSlug,
            String title,
            String privacy,
            int maxMembers,
            int memberCount,
            boolean videoAllowed,
            boolean audioOnly,
            boolean playing,
            double positionSec,
            double playbackRate,
            List<RoomMemberView> members,
            List<AdultRoomMessageRecord> recentChat,
            String createdAt,
            String updatedAt,
            String controlMode,
            boolean voiceEnabled,
            long stateVersion,
            long stateUpdatedAtMs,
            long serverNowMs
    ) {
        public AdultRoomSnapshot(
                String roomCode, String scope, String hostUserId, long videoId, String videoSlug,
                String title, String privacy, int maxMembers, int memberCount, boolean videoAllowed,
                boolean audioOnly, boolean playing, double positionSec, double playbackRate,
                List<RoomMemberView> members, List<AdultRoomMessageRecord> recentChat,
                String createdAt, String updatedAt
        ) {
            this(roomCode, scope, hostUserId, videoId, videoSlug, title, privacy, maxMembers, memberCount,
                    videoAllowed, audioOnly, playing, positionSec, playbackRate, members, recentChat,
                    createdAt, updatedAt, "host_only", true, 1L, 0L, System.currentTimeMillis());
        }
    }

    public record AdultRoomSummary(
            String roomCode,
            String scope,
            String hostUserId,
            long videoId,
            String videoSlug,
            String title,
            String privacy,
            int maxMembers,
            int memberCount,
            boolean videoAllowed,
            boolean audioOnly,
            boolean playing,
            double positionSec,
            double playbackRate,
            String controlMode,
            boolean voiceEnabled,
            long stateVersion,
            long stateUpdatedAtMs,
            long serverNowMs,
            String createdAt,
            String updatedAt
    ) {}

    public record RoomInviteResult(
            boolean invited,
            String roomCode,
            String channel,
            String targetUserId
    ) {}

    // ------------------------------------------------------------------ Room Lifecycle & Concurrency Lock

    public List<AdultRoomSnapshot> listRooms(String viewerUserId) {
        requireRoomsEnabled();
        long nowMs = System.currentTimeMillis();
        List<AdultRoomSnapshot> out = new ArrayList<>();
        for (LiveRoom room : liveRooms.values()) {
            if (room.closed) continue;
            synchronized (room.seatLock) {
                if (room.closed || room.members.isEmpty()) continue;
                if (hasAnyBlockWithRoomMembers(viewerUserId, room)) continue;
                if (!canViewInLobby(viewerUserId, room)) continue;
                out.add(toSnapshotLocked(room, nowMs));
            }
        }
        out.sort(Comparator.comparing(AdultRoomSnapshot::createdAt).reversed());
        return List.copyOf(out);
    }

    public List<AdultRoomSummary> listRoomSummaries(String viewerUserId) {
        return listRooms(viewerUserId).stream()
                .map(s -> new AdultRoomSummary(
                        s.roomCode(), s.scope(), s.hostUserId(), s.videoId(), s.videoSlug(),
                        s.title(), s.privacy(), s.maxMembers(), s.memberCount(),
                        s.videoAllowed(), s.audioOnly(), s.playing(), s.positionSec(), s.playbackRate(),
                        s.controlMode(), s.voiceEnabled(), s.stateVersion(), s.stateUpdatedAtMs(), s.serverNowMs(),
                        s.createdAt(), s.updatedAt()
                ))
                .toList();
    }

    public AdultRoomSnapshot createRoom(String hostUserId, CreateRoomInput input) {
        AdultSettings settings = requireRoomsEnabled();
        if (input == null) {
            throw new IllegalArgumentException("Thiếu thông tin tạo phòng xem chung 18+.");
        }
        AdultVideoRecord video = resolvePublishedVideo(input.videoId(), input.videoSlug(), settings);

        int cap = Math.max(2, Math.min(10, settings.roomsMaxMembers()));
        int requestedMax = input.maxMembers() != null && input.maxMembers() > 0
                ? Math.min(cap, Math.max(2, input.maxMembers()))
                : cap;
        String privacy = hasText(input.privacy())
                ? input.privacy().trim().toUpperCase(Locale.ROOT)
                : "PUBLIC";
        if (!VALID_ROOM_PRIVACIES.contains(privacy)) {
            throw new IllegalArgumentException("Chế độ riêng tư phòng phải là PUBLIC, FRIENDS hoặc INVITE_ONLY.");
        }
        String controlMode = normalizeControlMode(input.controlMode(), "host_only");
        boolean voiceEnabled = !Boolean.FALSE.equals(input.voiceEnabled());
        String title = cleanText(input.title(), 120, video.title());
        String code = generateUniqueRoomCode();
        String now = nowIso();
        long nowMs = System.currentTimeMillis();

        if (liveRooms.size() >= 200) {
            throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "ROOM_CAPACITY_REACHED",
                    "Hệ thống phòng xem chung đang đạt giới hạn tối đa, vui lòng thử lại sau.");
        }
        long hostRoomCount = liveRooms.values().stream()
                .filter(r -> !r.closed && hostUserId.equals(r.hostUserId))
                .count();
        if (hostRoomCount >= 5) {
            throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_HOST_ROOMS",
                    "Bạn đang mở quá nhiều phòng xem chung cùng lúc.");
        }
        LiveRoom room = new LiveRoom(
                code, hostUserId, video.id(), video.slug(), title, privacy,
                requestedMax, controlMode, voiceEnabled, now, nowMs);
        synchronized (room.seatLock) {
            acquireRedisSeatOrThrow(code, hostUserId, requestedMax);
            room.members.add(hostUserId);
            room.lastSeenMsByUser.put(hostUserId, nowMs);
            liveRooms.put(code, room);
            persistRoomRecord(room);
            store.syncRoomLogToDb(code, hostUserId, video.id(), requestedMax, "created",
                    "{\"privacy\":\"" + privacy + "\",\"controlMode\":\"" + controlMode + "\"}");
            return toSnapshotLocked(room, nowMs);
        }
    }

    public AdultRoomSnapshot getRoomSnapshot(String roomCode, String viewerUserId) {
        requireRoomsEnabled();
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        synchronized (room.seatLock) {
            if (hasAnyBlockWithRoomMembers(viewerUserId, room)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "USER_BLOCKED",
                        "Không thể xem phòng có người dùng đã chặn bạn hoặc bạn đã chặn.");
            }
            if (!room.members.contains(viewerUserId) && !canViewInLobby(viewerUserId, room)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "ROOM_FORBIDDEN",
                        "Bạn không có quyền truy cập phòng riêng tư này.");
            }
            if (room.members.contains(viewerUserId)) {
                room.lastSeenMsByUser.put(viewerUserId, nowMs);
            }
            return toSnapshotLocked(room, nowMs);
        }
    }

    public AdultRoomSnapshot joinRoom(String roomCode, String userId) {
        requireRoomsEnabled();
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();

        boolean broadcastJoin = false;
        AdultRoomSnapshot snap;
        synchronized (room.seatLock) {
            if (room.closed) {
                throw new ResourceNotFoundException("ROOM_NOT_FOUND", "Phòng xem chung đã đóng.");
            }
            if (hasAnyBlockWithRoomMembers(userId, room)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "USER_BLOCKED",
                        "Không thể tham gia phòng vì có thành viên đã chặn bạn hoặc bạn đã chặn.");
            }

            boolean alreadyMember = room.members.contains(userId);
            if (!alreadyMember) {
                if (!canViewInLobby(userId, room)) {
                    throw new AdultStatusException(HttpStatus.FORBIDDEN, "ROOM_PRIVATE",
                            "Bạn không có quyền tham gia phòng riêng tư này.");
                }
                if (redisTemplate() != null) {
                    acquireRedisSeatOrThrow(room.roomCode, userId, room.maxMembers);
                } else if (room.members.size() >= room.maxMembers) {
                    throw new AdultStatusException(HttpStatus.CONFLICT, "ROOM_FULL",
                            "Phòng xem chung đã đạt tối đa " + room.maxMembers + " thành viên.");
                }

                // Kiem tra lai gioi han bo nho sau Redis de bao dam bat bien toi da maxMembers
                if (room.members.size() >= room.maxMembers) {
                    releaseRedisSeatQuietly(room.roomCode, userId);
                    throw new AdultStatusException(HttpStatus.CONFLICT, "ROOM_FULL",
                            "Phòng xem chung đã đạt tối đa " + room.maxMembers + " thành viên.");
                }

                room.members.add(userId);
                room.lastSeenMsByUser.put(userId, nowMs);
                room.emptySinceMs = 0L;
                room.emptySubscribersSinceMs = 0L;
                room.updatedAt = nowIso();
                persistRoomRecord(room);
                store.syncRoomLogToDb(room.roomCode, room.hostUserId, room.videoId,
                        room.maxMembers, "member_joined", "{}");
                broadcastJoin = true;
            } else {
                room.lastSeenMsByUser.put(userId, nowMs);
                room.emptySinceMs = 0L;
                room.emptySubscribersSinceMs = 0L;
            }

            snap = toSnapshotLocked(room, nowMs);
        }
        if (broadcastJoin) {
            broadcastRoomEvent(room, "member_joined",
                    Map.of("userId", userId, "memberCount", snap.memberCount(), "snapshot", snap));
        }
        return snap;
    }

    public void leaveRoom(String roomCode, String userId) {
        LiveRoom room = liveRooms.get(normalizeCode(roomCode));
        if (room == null) return;
        long nowMs = System.currentTimeMillis();

        String nextHostId = null;
        AdultRoomSnapshot snap = null;
        synchronized (room.seatLock) {
            if (!room.members.remove(userId)) {
                return;
            }
            clearMemberStateLocked(room, userId);
            releaseRedisSeatQuietly(room.roomCode, userId);
            room.updatedAt = nowIso();
            if (room.members.isEmpty()) {
                // Giu phong 35s de tranh mat phong khi chu phong F5 tai lai trang
                room.emptySinceMs = nowMs;
                persistRoomRecord(room);
            } else {
                if (userId.equals(room.hostUserId)) {
                    room.hostUserId = pickNextHostLocked(room, nowMs);
                }
                nextHostId = room.hostUserId;
                persistRoomRecord(room);
                snap = toSnapshotLocked(room, nowMs);
            }
        }
        if (snap != null) {
            broadcastRoomEvent(room, "member_left",
                    Map.of("userId", userId, "hostUserId", nextHostId, "snapshot", snap));
        }
    }

    public void closeRoom(String roomCode, String userId) {
        LiveRoom room = requireActiveRoom(roomCode);
        boolean isMod = socialService.isUserMod(userId);
        synchronized (room.seatLock) {
            if (!userId.equals(room.hostUserId) && !isMod) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "HOST_ONLY",
                        "Chỉ chủ phòng hoặc Điều phối viên mới được đóng phòng xem chung.");
            }
            room.closed = true;
            room.members.clear();
            room.updatedAt = nowIso();
            liveRooms.remove(room.roomCode);
            deleteRedisRoomKeyQuietly(room.roomCode);
            persistRoomRecord(room);
            store.syncRoomLogToDb(room.roomCode, room.hostUserId, room.videoId,
                    room.maxMembers, "closed", "{}");
        }
        broadcastRoomEvent(room, "room_closed", Map.of("roomCode", room.roomCode));
        enqueueCloseAllSubscribers(room);
    }

    // ------------------------------------------------------------------ Playback, Chat (24h TTL), Voice & Invite

    public AdultRoomSnapshot updatePlayback(String roomCode, String userId, PlaybackSyncInput input) {
        AdultSettings settings = requireRoomsEnabled();
        if (input == null || !hasText(input.action())) {
            throw new IllegalArgumentException("Thiếu hành động đồng bộ phát.");
        }
        String action = input.action().trim().toLowerCase(Locale.ROOT);
        if (!VALID_PLAYBACK_ACTIONS.contains(action)) {
            throw new IllegalArgumentException("Hành động đồng bộ không hợp lệ.");
        }

        Double validatedPos = input.positionSec() != null ? validatePositionSec(input.positionSec()) : null;
        Double validatedRate = validatePlaybackRate(input.playbackRate());
        if ("rate".equals(action) && validatedRate == null) {
            throw new IllegalArgumentException("Thiếu tốc độ phát hợp lệ.");
        }

        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        AdultRoomSnapshot snap;
        Map<String, Object> playbackPayload;
        AdultRoomRecord recordToPersist;
        long expectedVersion;
        boolean isVideoChange = "change_video".equals(action);
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
            boolean isHost = userId.equals(room.hostUserId);
            boolean isAnchor = "anchor".equals(action);
            if (isAnchor) {
                if (!isHost) {
                    throw new AdultStatusException(HttpStatus.FORBIDDEN, "HOST_ONLY",
                            "Chỉ chủ phòng mới có quyền hiệu chỉnh mốc phát (anchor).");
                }
                long lastAnchor = room.lastAnchorAtByUser.getOrDefault(userId, 0L);
                if (lastAnchor > 0L && nowMs - lastAnchor < ANCHOR_COOLDOWN_MS) {
                    throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "ANCHOR_COOLDOWN",
                            "Hiệu chỉnh mốc phát quá nhanh, vui lòng chờ giây lát.");
                }
            } else if (!isHost && !"everyone".equals(room.controlMode)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "HOST_ONLY",
                        "Chỉ chủ phòng mới được điều khiển phát video.");
            }
            ArrayDeque<Long> pbWindow = room.playbackTimestampsByUser.computeIfAbsent(userId, k -> new ArrayDeque<>());
            if (!checkAndRecordRateLimit(pbWindow, PLAYBACK_RATE_LIMIT, PLAYBACK_WINDOW_MS, nowMs)) {
                throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                        "Thao tác điều khiển phát quá nhanh, vui lòng chờ giây lát.");
            }
            if (isAnchor) {
                room.lastAnchorAtByUser.put(userId, nowMs);
            }

            switch (action) {
                case "play" -> {
                    room.playing = true;
                    if (validatedPos != null) room.positionSec = validatedPos;
                }
                case "pause" -> {
                    room.playing = false;
                    if (validatedPos != null) room.positionSec = validatedPos;
                }
                case "seek" -> {
                    if (validatedPos != null) room.positionSec = validatedPos;
                }
                case "rate" -> {
                    if (validatedRate != null) room.playbackRate = validatedRate;
                }
                case "anchor" -> {
                    if (validatedPos != null) room.positionSec = validatedPos;
                }
                case "change_video" -> {
                    AdultVideoRecord nextVideo = resolvePublishedVideo(input.videoId(), input.videoSlug(), settings);
                    room.videoId = nextVideo.id();
                    room.videoSlug = nextVideo.slug();
                    room.positionSec = 0.0;
                    room.playbackRate = 1.0;
                    room.playing = input.playing() == null || Boolean.TRUE.equals(input.playing());
                }
                default -> {}
            }
            if (!isAnchor && !"change_video".equals(action) && validatedRate != null) {
                room.playbackRate = validatedRate;
            }
            room.stateUpdatedAtMs = nowMs;
            room.stateVersion++;
            room.updatedAt = nowIso();
            expectedVersion = room.stateVersion;
            recordToPersist = buildRoomRecordLocked(room);

            snap = toSnapshotLocked(room, nowMs);
            playbackPayload = buildPlaybackEventPayload(room, action, userId, resolveActorDisplayName(userId), nowMs);
        }
        broadcastRoomEvent(room, "playback", playbackPayload);
        // Ghi ngoai seatLock: play/pause/seek/rate/anchor chi danh dau ghi tri hoan de giu do tre thap
        if (isVideoChange) {
            persistRoomRecordSnapshot(room, expectedVersion, recordToPersist);
        } else {
            persistRoomRecordDeferred(room, expectedVersion, recordToPersist);
        }
        return snap;
    }

    public AdultRoomSnapshot updateRoomSettings(String roomCode, String userId, RoomSettingsInput input) {
        AdultSettings settings = requireRoomsEnabled();
        if (input == null) {
            throw new IllegalArgumentException("Thiếu thông tin cài đặt phòng.");
        }
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        AdultRoomSnapshot snap;
        Map<String, Object> settingsPayload = new LinkedHashMap<>();
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
            if (!userId.equals(room.hostUserId)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "HOST_ONLY",
                        "Chỉ chủ phòng mới có quyền thay đổi cài đặt phòng.");
            }
            if (hasText(input.controlMode())) {
                String cleanMode = input.controlMode().trim().toLowerCase(Locale.ROOT);
                if (!VALID_CONTROL_MODES.contains(cleanMode)) {
                    throw new IllegalArgumentException("Chế độ điều khiển phải là host_only hoặc everyone.");
                }
                room.controlMode = cleanMode;
            }
            if (hasText(input.privacy())) {
                String nextPrivacy = input.privacy().trim().toUpperCase(Locale.ROOT);
                if (!VALID_ROOM_PRIVACIES.contains(nextPrivacy)) {
                    throw new IllegalArgumentException("Chế độ riêng tư phòng phải là PUBLIC, FRIENDS hoặc INVITE_ONLY.");
                }
                room.privacy = nextPrivacy;
            } else if (input.isPublic() != null) {
                room.privacy = Boolean.TRUE.equals(input.isPublic()) ? "PUBLIC" : "INVITE_ONLY";
            }
            if (input.voiceEnabled() != null) {
                room.voiceEnabled = Boolean.TRUE.equals(input.voiceEnabled());
                if (!room.voiceEnabled) {
                    room.voiceActiveUserIds.clear();
                }
            }
            if (input.maxMembers() != null) {
                int cap = Math.max(2, Math.min(10, settings.roomsMaxMembers()));
                int nextMax = Math.min(cap, Math.max(2, input.maxMembers()));
                if (nextMax < room.members.size()) {
                    throw new IllegalArgumentException(
                            "Số thành viên tối đa không thể nhỏ hơn số thành viên hiện tại (" + room.members.size() + ").");
                }
                room.maxMembers = nextMax;
            }
            if (hasText(input.title())) {
                room.title = cleanText(input.title(), 120, room.title);
            }
            room.stateUpdatedAtMs = nowMs;
            room.stateVersion++;
            room.updatedAt = nowIso();
            persistRoomRecord(room);

            snap = toSnapshotLocked(room, nowMs);
            settingsPayload.put("controlMode", room.controlMode);
            settingsPayload.put("privacy", room.privacy);
            settingsPayload.put("isPublic", "PUBLIC".equalsIgnoreCase(room.privacy));
            settingsPayload.put("voiceEnabled", room.voiceEnabled);
            settingsPayload.put("maxMembers", room.maxMembers);
            settingsPayload.put("title", room.title);
            settingsPayload.put("stateVersion", room.stateVersion);
            settingsPayload.put("stateUpdatedAtMs", room.stateUpdatedAtMs);
            settingsPayload.put("serverNowMs", nowMs);
        }
        broadcastRoomEvent(room, "settings", settingsPayload);
        return snap;
    }

    public AdultRoomSnapshot switchVideo(String roomCode, String userId, SwitchVideoInput input) {
        AdultSettings settings = requireRoomsEnabled();
        if (input == null) {
            throw new IllegalArgumentException("Thiếu thông tin video mới.");
        }
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        AdultRoomSnapshot snap;
        Map<String, Object> playbackPayload;
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
            if (!userId.equals(room.hostUserId) && !"everyone".equals(room.controlMode)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "HOST_ONLY",
                        "Chỉ chủ phòng mới được đổi video.");
            }
            ArrayDeque<Long> pbWindow = room.playbackTimestampsByUser.computeIfAbsent(userId, k -> new ArrayDeque<>());
            if (!checkAndRecordRateLimit(pbWindow, PLAYBACK_RATE_LIMIT, PLAYBACK_WINDOW_MS, nowMs)) {
                throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                        "Thao tác đổi video quá nhanh, vui lòng chờ giây lát.");
            }
            AdultVideoRecord nextVideo = resolvePublishedVideo(input.videoId(), input.videoSlug(), settings);
            room.videoId = nextVideo.id();
            room.videoSlug = nextVideo.slug();
            room.positionSec = 0.0;
            room.playbackRate = 1.0;
            room.playing = true;
            room.stateUpdatedAtMs = nowMs;
            room.stateVersion++;
            room.updatedAt = nowIso();
            persistRoomRecord(room);

            snap = toSnapshotLocked(room, nowMs);
            playbackPayload = buildPlaybackEventPayload(room, "change_video", userId, resolveActorDisplayName(userId), nowMs);
        }
        broadcastRoomEvent(room, "playback", playbackPayload);
        return snap;
    }

    public List<AdultRoomMessageRecord> listChat(String roomCode, String userId) {
        requireRoomsEnabled();
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
        }
        pruneExpiredRoomMessages();
        Instant now = Instant.now();
        return store.snapshot().roomMessages().stream()
                .filter(m -> room.roomCode.equals(m.roomCode()))
                .filter(m -> !isExpired(m.expiresAt(), now))
                .sorted(Comparator.comparingLong(AdultRoomMessageRecord::id))
                .toList();
    }

    public AdultRoomMessageRecord sendChat(String roomCode, String userId, String rawBody) {
        requireRoomsEnabled();
        if (socialService.ensureProfile(userId).socialLocked()) {
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "SOCIAL_LOCKED",
                    "Tài khoản của bạn đang bị khóa tính năng trò chuyện.");
        }
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        boolean isHost;
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
            long lastChat = room.lastChatAtByUser.getOrDefault(userId, 0L);
            if (lastChat > 0L && nowMs - lastChat < CHAT_COOLDOWN_MS) {
                throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                        "Bạn gửi tin nhắn quá nhanh, vui lòng chờ giây lát.");
            }
            room.lastChatAtByUser.put(userId, nowMs);
            isHost = userId.equals(room.hostUserId);
        }
        String body = cleanText(rawBody, 500, "");
        if (body.isEmpty()) {
            throw new IllegalArgumentException("Nội dung tin nhắn phòng không được để trống.");
        }
        String filtered = socialService.filterBannedTermsForMessage(body, store.snapshot().bannedTerms());
        SocialUserSummary sender = socialService.toUserSummaryById(userId);
        Instant nowInst = Instant.now();
        String now = nowInst.toString();
        String expiresAt = nowInst.plus(24, ChronoUnit.HOURS).toString();
        String displayName = sender != null ? sender.displayName() : "Thành viên";
        String nameTier = normalizeNameTier(sender != null ? sender.rankTier() : null);
        boolean vipActive = sender != null && sender.vipActive();
        String communityRole = sender != null && hasText(sender.communityRole()) ? sender.communityRole() : "";
        String avatarUrl = sender != null && hasText(sender.avatarUrl()) ? sender.avatarUrl() : "";

        AdultRoomMessageRecord created = store.write(m -> {
            m.roomMessages.removeIf(msg -> isExpired(msg.expiresAt(), nowInst));
            long id = m.nextRoomMessageId++;
            AdultRoomMessageRecord rec = new AdultRoomMessageRecord(
                    id, room.roomCode, userId, displayName, filtered, now, expiresAt,
                    isHost, nameTier, vipActive, communityRole, avatarUrl);
            m.roomMessages.add(rec);
            return rec;
        });

        synchronized (room.seatLock) {
            cacheRoomMessageLocked(room, created, nowInst);
        }
        broadcastRoomEvent(room, "chat", created);
        return created;
    }

    public Map<String, Object> getIceConfig(String userId) {
        return getIceConfig(userId, null);
    }

    public Map<String, Object> getIceConfig(String userId, String roomCode) {
        requireRoomsEnabled();
        if (hasText(roomCode)) {
            LiveRoom room = requireActiveRoom(roomCode);
            synchronized (room.seatLock) {
                requireMember(room, userId);
            }
        }
        if (streamingInfraProvider != null) {
            streamingInfraProvider.getIfAvailable();
        }
        String stunRaw = System.getenv("RAPPHIM_STUN_URLS");
        String turnRaw = System.getenv("RAPPHIM_TURN_URLS");
        String turnUser = System.getenv("RAPPHIM_TURN_USER");
        String turnCred = System.getenv("RAPPHIM_TURN_CREDENTIAL");

        List<Map<String, Object>> servers = new ArrayList<>();
        List<String> stunUrls = hasText(stunRaw)
                ? Arrays.stream(stunRaw.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList()
                : List.of("stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302");
        if (!stunUrls.isEmpty()) {
            servers.add(Map.of("urls", stunUrls));
        }
        if (hasText(userId) && hasText(turnRaw)) {
            List<String> turnUrls = Arrays.stream(turnRaw.split(","))
                    .map(String::trim).filter(s -> !s.isEmpty()).toList();
            if (!turnUrls.isEmpty()) {
                Map<String, Object> turn = new LinkedHashMap<>();
                turn.put("urls", turnUrls);
                if (hasText(turnUser)) turn.put("username", turnUser.trim());
                if (hasText(turnCred)) turn.put("credential", turnCred.trim());
                servers.add(turn);
            }
        }
        return Map.of(
                "iceServers", servers,
                "audioOnly", true,
                "videoAllowed", false
        );
    }

    public RoomMemberView updateVoiceState(String roomCode, String userId, VoiceStateInput input) {
        requireRoomsEnabled();
        boolean wantActive = input != null && Boolean.TRUE.equals(input.active());
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        RoomMemberView view;
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
            if (wantActive && !room.voiceEnabled) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "VOICE_DISABLED",
                        "Tính năng thoại hiện đang tắt trong phòng này.");
            }
            if (wantActive && room.voiceMutedUserIds.contains(userId)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "VOICE_MUTED",
                        "Bạn đang bị chủ phòng hoặc Điều phối viên tắt mic trong phòng này.");
            }
            if (wantActive) {
                requireNotVoiceBanned(userId);
            }
            ArrayDeque<Long> window = room.voiceStateTimestampsByUser.computeIfAbsent(userId, k -> new ArrayDeque<>());
            if (!checkAndRecordRateLimit(window, VOICE_STATE_RATE_LIMIT, VOICE_STATE_WINDOW_MS, nowMs)) {
                throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "VOICE_RATE_LIMITED",
                        "Bật/tắt mic quá nhanh, vui lòng chờ giây lát.");
            }
            if (wantActive) {
                room.voiceActiveUserIds.add(userId);
            } else {
                room.voiceActiveUserIds.remove(userId);
            }
            SocialUserSummary sum = socialService.toUserSummaryById(userId);
            view = toMemberViewLocked(room, userId, sum, wantActive, nowMs);
        }
        broadcastRoomEvent(room, "voice_state",
                Map.of("userId", userId, "voiceActive", wantActive));
        return view;
    }

    public Map<String, Object> relayVoiceSignal(String roomCode, String senderUserId, VoiceSignalInput input) {
        requireRoomsEnabled();
        if (input == null || !hasText(input.type())) {
            throw new IllegalArgumentException("Thiếu loại tín hiệu WebRTC.");
        }
        String type = input.type().trim().toLowerCase(Locale.ROOT);
        if (!VALID_SIGNAL_TYPES.contains(type)) {
            throw new IllegalArgumentException("Loại tín hiệu WebRTC không hợp lệ.");
        }
        if (hasText(input.mediaKind())) {
            String mk = input.mediaKind().trim().toLowerCase(Locale.ROOT);
            if ("video".equals(mk) || "screen".equals(mk) || "screen_share".equals(mk)) {
                throw new AdultStatusException(HttpStatus.BAD_REQUEST, "VIDEO_NOT_ALLOWED",
                        "Phòng xem chung 18+ chỉ hỗ trợ thoại âm thanh (audio-only), không cho phép bật camera hay chia sẻ màn hình.");
            }
        }
        validateAudioOnlySignalPayload(type, input.payload());

        LiveRoom room = requireActiveRoom(roomCode);
        String targetUserId = hasText(input.targetUserId()) ? input.targetUserId().trim() : null;
        long nowMs = System.currentTimeMillis();
        Map<String, Object> immutableEvent;
        List<RoomSubscriber> targetSubs;
        synchronized (room.seatLock) {
            requireMember(room, senderUserId);
            room.lastSeenMsByUser.put(senderUserId, nowMs);
            if (!room.voiceEnabled) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "VOICE_DISABLED",
                        "Tính năng thoại hiện đang tắt trong phòng này.");
            }
            if (room.voiceMutedUserIds.contains(senderUserId)) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "VOICE_MUTED",
                        "Bạn đang bị tắt mic trong phòng này.");
            }
            requireNotVoiceBanned(senderUserId);
            ArrayDeque<Long> window = room.voiceSignalTimestampsByUser.computeIfAbsent(senderUserId, k -> new ArrayDeque<>());
            if (!checkAndRecordRateLimit(window, VOICE_SIGNAL_RATE_LIMIT, VOICE_SIGNAL_WINDOW_MS, nowMs)) {
                throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "VOICE_RATE_LIMITED",
                        "Gửi tín hiệu thoại quá nhanh, vui lòng chờ giây lát.");
            }
            if (targetUserId != null) {
                if (!room.members.contains(targetUserId)) {
                    throw new ResourceNotFoundException("MEMBER_NOT_FOUND", "Thành viên nhận tín hiệu không ở trong phòng.");
                }
                if (socialService.isBlockedEitherWay(senderUserId, targetUserId)) {
                    throw new AdultStatusException(HttpStatus.FORBIDDEN, "USER_BLOCKED",
                            "Không thể truyền tín hiệu thoại tới người dùng đã chặn.");
                }
            }
            Map<String, Object> signalEvent = new LinkedHashMap<>();
            signalEvent.put("roomCode", room.roomCode);
            signalEvent.put("fromUserId", senderUserId);
            signalEvent.put("targetUserId", targetUserId);
            signalEvent.put("type", type);
            signalEvent.put("audioOnly", true);
            signalEvent.put("payload", input.payload());
            // Dung unmodifiableMap vi targetUserId co the null khi broadcast (Map.copyOf se nem NPE)
            immutableEvent = Collections.unmodifiableMap(signalEvent);

            targetSubs = new ArrayList<>();
            for (RoomSubscriber sub : room.subscribers) {
                if (senderUserId.equals(sub.userId())) continue;
                if (targetUserId != null && !targetUserId.equals(sub.userId())) continue;
                if (targetUserId == null && socialService.isBlockedEitherWay(senderUserId, sub.userId())) continue;
                targetSubs.add(sub);
            }
            if (targetSubs.isEmpty()) {
                if (targetUserId != null) {
                    enqueuePendingVoiceSignalLocked(room, targetUserId, immutableEvent, nowMs);
                    return Map.of("relayed", true, "delivered", 0, "queued", true, "audioOnly", true);
                }
                return Map.of("relayed", true, "delivered", 0, "audioOnly", true);
            }
        }

        List<RoomSubscriber> targets = List.copyOf(targetSubs);
        CompletableFuture<Integer> deliveryResult = new CompletableFuture<>();
        AtomicBoolean queuedSignal = new AtomicBoolean(false);
        Runnable enqueueIfDirected = () -> {
            if (targetUserId == null) return;
            synchronized (room.seatLock) {
                if (room.members.contains(targetUserId)) {
                    enqueuePendingVoiceSignalLocked(room, targetUserId, immutableEvent, nowMs);
                    queuedSignal.set(true);
                }
            }
        };
        // Dua emitter.send qua lane SSE cua phong de tranh xung dot ghi dong thoi
        dispatchToRoomLane(
                room.roomCode,
                "voice_signal",
                () -> {
                    int sent = 0;
                    for (RoomSubscriber sub : targets) {
                        try {
                            sub.emitter().send(SseEmitter.event()
                                    .name("voice_signal")
                                    .data(immutableEvent, MediaType.APPLICATION_JSON));
                            sent++;
                        } catch (IOException | IllegalStateException ex) {
                            room.subscribers.remove(sub);
                            completeQuietly(sub.emitter());
                        }
                    }
                    if (sent == 0) {
                        enqueueIfDirected.run();
                    }
                    deliveryResult.complete(sent);
                },
                () -> {
                    enqueueIfDirected.run();
                    deliveryResult.complete(0);
                }
        );
        int delivered;
        try {
            delivered = deliveryResult.get(2, TimeUnit.SECONDS);
        } catch (TimeoutException ex) {
            enqueueIfDirected.run();
            log.warn("[adult-room] Qua han gui voice_signal phong {} (target={}, queued={}).",
                    room.roomCode, targetUserId != null ? targetUserId : "broadcast", queuedSignal.get());
            delivered = 0;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            delivered = 0;
        } catch (ExecutionException ex) {
            enqueueIfDirected.run();
            delivered = 0;
        }
        if (delivered == 0 && queuedSignal.get()) {
            return Map.of("relayed", true, "delivered", 0, "queued", true, "audioOnly", true);
        }
        return Map.of("relayed", true, "delivered", delivered, "audioOnly", true);
    }

    private static void enqueuePendingVoiceSignalLocked(
            LiveRoom room, String targetUserId, Map<String, Object> eventPayload, long nowMs
    ) {
        ArrayDeque<PendingVoiceSignal> queue =
                room.pendingVoiceSignalsByUser.computeIfAbsent(targetUserId, k -> new ArrayDeque<>());
        while (!queue.isEmpty() && nowMs - queue.peekFirst().createdAtMs() > VOICE_SIGNAL_TTL_MS) {
            queue.pollFirst();
        }
        while (queue.size() >= MAX_PENDING_VOICE_SIGNALS) {
            // Uu tien loai bo ICE cu truoc de khong lam roi offer/answer
            PendingVoiceSignal oldestIce = null;
            for (PendingVoiceSignal sig : queue) {
                Object typeObj = sig.payload().get("type");
                if ("ice".equals(typeObj) || "ice_batch".equals(typeObj)) {
                    oldestIce = sig;
                    break;
                }
            }
            if (oldestIce != null) {
                queue.remove(oldestIce);
            } else {
                queue.pollFirst();
            }
        }
        queue.addLast(new PendingVoiceSignal(eventPayload, nowMs));
    }

    private static boolean checkAndRecordRateLimit(ArrayDeque<Long> window, int maxRequests, long windowMs, long nowMs) {
        while (!window.isEmpty() && nowMs - window.peekFirst() >= windowMs) {
            window.pollFirst();
        }
        if (window.size() >= maxRequests) {
            return false;
        }
        window.addLast(nowMs);
        return true;
    }

    private static void validateAudioOnlySignalPayload(String type, Object payload) {
        if (payload == null) {
            throw new IllegalArgumentException("Thiếu dữ liệu tín hiệu WebRTC.");
        }
        String serialized;
        JsonNode node;
        try {
            serialized = VOICE_SIGNAL_MAPPER.writeValueAsString(payload);
            if (serialized.length() > MAX_VOICE_SIGNAL_PAYLOAD_CHARS) {
                throw new IllegalArgumentException("Payload tín hiệu WebRTC vượt quá giới hạn 32KB.");
            }
            node = VOICE_SIGNAL_MAPPER.readTree(serialized);
        } catch (IllegalArgumentException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw new IllegalArgumentException("Dữ liệu tín hiệu WebRTC không hợp lệ.");
        }
        if (node == null || !node.isObject()) {
            throw new IllegalArgumentException("Dữ liệu tín hiệu WebRTC phải là đối tượng JSON hợp lệ.");
        }
        if ("offer".equals(type) || "answer".equals(type)) {
            JsonNode typeNode = node.get("type");
            if (typeNode == null || !typeNode.isString() || !type.equals(typeNode.asString())) {
                throw new IllegalArgumentException("Loại SDP trong tín hiệu WebRTC không khớp.");
            }
            JsonNode sdpNode = node.get("sdp");
            if (sdpNode == null || !sdpNode.isString() || sdpNode.asString().isBlank()) {
                throw new IllegalArgumentException("Nội dung SDP trong tín hiệu WebRTC không hợp lệ.");
            }
            String lowSdp = sdpNode.asString().toLowerCase(Locale.ROOT);
            if (lowSdp.contains("m=video") || lowSdp.contains("m=application")) {
                throw new AdultStatusException(HttpStatus.BAD_REQUEST, "VIDEO_NOT_ALLOWED",
                        "SDP chỉ được phép chứa kênh âm thanh (m=audio), không cho phép video hoặc màn hình.");
            }
        } else if ("ice".equals(type)) {
            JsonNode candidateNode = node.get("candidate");
            if (candidateNode == null || !candidateNode.isString()) {
                throw new IllegalArgumentException("Ứng viên ICE trong tín hiệu WebRTC không hợp lệ.");
            }
        } else if ("ice_batch".equals(type)) {
            JsonNode candidatesNode = node.get("candidates");
            if (candidatesNode == null || !candidatesNode.isArray()
                    || candidatesNode.isEmpty() || candidatesNode.size() > 32) {
                throw new IllegalArgumentException("Danh sách ICE batch trong tín hiệu WebRTC không hợp lệ.");
            }
            for (JsonNode item : candidatesNode) {
                if (item == null || !item.isObject()
                        || item.get("candidate") == null || !item.get("candidate").isString()) {
                    throw new IllegalArgumentException("Ứng viên ICE trong batch không hợp lệ.");
                }
            }
        }
    }

    public RoomInviteResult invite(String roomCode, String inviterUserId, RoomInviteInput input) {
        AdultSettings settings = requireRoomsEnabled();
        if (input == null) {
            throw new IllegalArgumentException("Thiếu thông tin lời mời vào phòng.");
        }
        if (socialService.ensureProfile(inviterUserId).socialLocked()) {
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "SOCIAL_LOCKED",
                    "Tài khoản của bạn đang bị khóa tính năng mời phòng.");
        }
        LiveRoom room = requireActiveRoom(roomCode);
        long nowMs = System.currentTimeMillis();
        synchronized (room.seatLock) {
            requireMember(room, inviterUserId);
            room.lastSeenMsByUser.put(inviterUserId, nowMs);
            long lastInvite = room.lastInviteAtByUser.getOrDefault(inviterUserId, 0L);
            if (lastInvite > 0L && nowMs - lastInvite < INVITE_COOLDOWN_MS) {
                throw new AdultStatusException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                        "Bạn gửi lời mời quá nhanh, vui lòng chờ giây lát.");
            }
            room.lastInviteAtByUser.put(inviterUserId, nowMs);
        }

        boolean postCommunity = Boolean.TRUE.equals(input.postToCommunity())
                || "community".equalsIgnoreCase(cleanText(input.channel(), 32, ""));

        if (postCommunity) {
            if (!settings.communityEnabled()) {
                throw new AdultStatusException(HttpStatus.FORBIDDEN, "COMMUNITY_DISABLED",
                        "Tính năng cộng đồng 18+ hiện đang tạm tắt.");
            }
            SocialUserSummary inviter = socialService.toUserSummaryById(inviterUserId);
            String inviteText = inviter.displayName() + " mời tham gia phòng xem chung 18+ mã #" + room.roomCode
                    + " (" + cleanText(room.title, 80, "") + ")";
            // Dang loi moi vao cong dong /phim18/cong-dong de cach ly tuyet doi voi trang chinh
            AdultDiscoveryService discovery = adultDiscoveryProvider != null ? adultDiscoveryProvider.getIfAvailable() : null;
            if (discovery == null) {
                throw new AdultStatusException(HttpStatus.SERVICE_UNAVAILABLE, "COMMUNITY_UNAVAILABLE",
                        "Dịch vụ cộng đồng 18+ hiện chưa sẵn sàng.");
            }
            String inviteTitle = "Mời xem chung #" + room.roomCode;
            discovery.createCommunityPost(
                    inviterUserId,
                    new CommunityPostCreateInput(inviteTitle, inviteText, room.roomCode, List.of())
            );
            store.syncRoomLogToDb(room.roomCode, room.hostUserId, room.videoId,
                    room.maxMembers, "community_invite", "{\"inviter\":\"" + inviterUserId + "\"}");
            return new RoomInviteResult(true, room.roomCode, "community", null);
        }

        String targetId = hasText(input.targetUserId())
                ? input.targetUserId().trim()
                : socialService.resolveUserIdByHandleOrId(input.targetHandle());
        if (!hasText(targetId)) {
            throw new ResourceNotFoundException("USER_NOT_FOUND", "Không tìm thấy người dùng được mời.");
        }
        if (socialService.isBlockedEitherWay(inviterUserId, targetId)) {
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "USER_BLOCKED",
                    "Không thể mời người dùng do có chặn giữa hai tài khoản.");
        }
        if (!socialService.canInviteToRoom(inviterUserId, targetId)) {
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "INVITE_RESTRICTED",
                    "Người dùng này đã giới hạn quyền nhận lời mời vào phòng.");
        }

        room.invitedUserIds.add(targetId);
        SocialUserSummary inviter = socialService.toUserSummaryById(inviterUserId);
        socialService.pushNotification(
                targetId,
                "room_invite",
                "Lời mời vào phòng xem chung 18+",
                inviter.displayName() + " mời bạn vào phòng #" + room.roomCode + ": " + room.title,
                "/phim18/xem-chung/" + room.roomCode
        );
        return new RoomInviteResult(true, room.roomCode, "direct", targetId);
    }

    public SseEmitter subscribe(String roomCode, String userId) {
        requireRoomsEnabled();
        LiveRoom room = requireActiveRoom(roomCode);
        SseEmitter emitter = new SseEmitter(SSE_TIMEOUT_MS);
        RoomSubscriber sub = new RoomSubscriber(emitter, userId);

        AtomicBoolean cleaned = new AtomicBoolean(false);
        Runnable cleanup = () -> {
            if (cleaned.compareAndSet(false, true)) {
                room.subscribers.remove(sub);
                if (!hasActiveSubscriber(room, userId)) {
                    room.lastSeenMsByUser.put(userId, System.currentTimeMillis());
                }
            }
        };
        emitter.onCompletion(cleanup);
        emitter.onTimeout(() -> {
            completeQuietly(emitter);
            cleanup.run();
        });
        emitter.onError(ex -> cleanup.run());

        AdultRoomSnapshot initialSnap;
        List<PendingVoiceSignal> drainedSignals = List.of();
        List<RoomSubscriber> evictedSubs;
        long nowMs = System.currentTimeMillis();
        synchronized (room.seatLock) {
            requireMember(room, userId);
            room.lastSeenMsByUser.put(userId, nowMs);
            room.emptySubscribersSinceMs = 0L;
            room.subscribers.add(sub);
            evictedSubs = evictOldestEmittersOfUser(room, userId);
            initialSnap = toSnapshotLocked(room, nowMs);
            ArrayDeque<PendingVoiceSignal> queued = room.pendingVoiceSignalsByUser.remove(userId);
            if (queued != null && !queued.isEmpty()) {
                List<PendingVoiceSignal> flushed = new ArrayList<>();
                while (!queued.isEmpty()) {
                    PendingVoiceSignal sig = queued.pollFirst();
                    if (sig != null && nowMs - sig.createdAtMs() <= VOICE_SIGNAL_TTL_MS) {
                        flushed.add(sig);
                    }
                }
                drainedSignals = flushed;
            }
        }

        if (!evictedSubs.isEmpty()) {
            List<RoomSubscriber> toClose = List.copyOf(evictedSubs);
            Runnable closeEvicted = () -> {
                for (RoomSubscriber old : toClose) {
                    completeQuietly(old.emitter());
                }
            };
            // Dong emitter cu tren lane cua phong; neu lane day thi de timeout tu don de tranh race khi lane dang ghi
            dispatchToRoomLane(room.roomCode, "close", closeEvicted, () -> log.warn(
                    "[adult-room] Hang doi SSE phong {} day khi dong {} ket noi cu, de timeout tu don.",
                    room.roomCode, toClose.size()));
        }

        List<PendingVoiceSignal> signalsToSend = drainedSignals;
        java.util.function.IntConsumer reenqueueFrom = startIndex -> {
            if (startIndex >= signalsToSend.size()) {
                return;
            }
            long retryNow = System.currentTimeMillis();
            synchronized (room.seatLock) {
                if (room.closed || !room.members.contains(userId)) {
                    return;
                }
                for (int i = startIndex; i < signalsToSend.size(); i++) {
                    PendingVoiceSignal sig = signalsToSend.get(i);
                    if (retryNow - sig.createdAtMs() <= VOICE_SIGNAL_TTL_MS) {
                        enqueuePendingVoiceSignalLocked(room, userId, sig.payload(), sig.createdAtMs());
                    }
                }
            }
        };

        // Dua snapshot va voice_signal ton dong qua lane SSE de tranh ghi tren luong HTTP
        dispatchToRoomLane(
                room.roomCode,
                "snapshot",
                () -> {
                    try {
                        emitter.send(SseEmitter.event()
                                .name("snapshot")
                                .data(initialSnap, MediaType.APPLICATION_JSON));
                    } catch (IOException | IllegalStateException ex) {
                        reenqueueFrom.accept(0);
                        cleanup.run();
                        emitter.completeWithError(ex);
                        return;
                    }
                    for (int i = 0; i < signalsToSend.size(); i++) {
                        try {
                            emitter.send(SseEmitter.event()
                                    .name("voice_signal")
                                    .data(signalsToSend.get(i).payload(), MediaType.APPLICATION_JSON));
                        } catch (IOException | IllegalStateException ex) {
                            reenqueueFrom.accept(i);
                            cleanup.run();
                            emitter.completeWithError(ex);
                            return;
                        }
                    }
                },
                () -> {
                    reenqueueFrom.accept(0);
                    cleanup.run();
                    emitter.completeWithError(new IllegalStateException("Hàng đợi SSE phòng xem chung đang đầy."));
                }
        );
        return emitter;
    }

    // ------------------------------------------------------------------ Helpers

    private AdultSettings requireRoomsEnabled() {
        AdultSettings settings = settingsService.getSettings();
        if (!settings.roomsEnabled()) {
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "ROOMS_DISABLED",
                    "Tính năng phòng xem chung 18+ hiện đang tạm tắt.");
        }
        return settings;
    }

    private LiveRoom requireActiveRoom(String rawCode) {
        LiveRoom room = liveRooms.get(normalizeCode(rawCode));
        if (room == null || room.closed) {
            throw new ResourceNotFoundException("ROOM_NOT_FOUND", "Không tìm thấy phòng xem chung 18+.");
        }
        return room;
    }

    private boolean canViewInLobby(String viewerUserId, LiveRoom room) {
        if (viewerUserId.equals(room.hostUserId)
                || room.members.contains(viewerUserId)
                || room.invitedUserIds.contains(viewerUserId)) {
            return true;
        }
        if ("PUBLIC".equalsIgnoreCase(room.privacy)) return true;
        if ("FRIENDS".equalsIgnoreCase(room.privacy)) {
            return socialService.areFriends(room.hostUserId, viewerUserId);
        }
        return false;
    }

    private boolean hasAnyBlockWithRoomMembers(String userId, LiveRoom room) {
        if (socialService.isBlockedEitherWay(userId, room.hostUserId)) {
            return true;
        }
        for (String memberId : room.members) {
            if (socialService.isBlockedEitherWay(userId, memberId)) {
                return true;
            }
        }
        return false;
    }

    private static void requireMember(LiveRoom room, String userId) {
        if (!hasText(userId) || !room.members.contains(userId)) {
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "NOT_ROOM_MEMBER",
                    "Bạn chưa tham gia phòng xem chung này.");
        }
    }

    private AdultVideoRecord resolvePublishedVideo(Long videoId, String videoSlug, AdultSettings settings) {
        AdultVideoRecord video = null;
        if (videoId != null && videoId > 0) {
            video = store.findVideoById(videoId).orElse(null);
        } else if (hasText(videoSlug)) {
            video = store.findVideoBySlug(videoSlug).orElse(null);
        }
        if (video == null || !"PUBLISHED".equalsIgnoreCase(video.status())
                || !AdultPlaybackService.isVideoTypeEnabled(video.type(), settings)) {
            throw new ResourceNotFoundException("VIDEO_NOT_FOUND", "Không tìm thấy video 18+ hợp lệ cho phòng.");
        }
        return video;
    }

    private void acquireRedisSeatOrThrow(String roomCode, String userId, int maxMembers) {
        StringRedisTemplate redis = redisTemplate();
        if (redis == null) {
            return;
        }
        Long ok;
        try {
            ok = redis.execute(
                    JOIN_SEAT_LUA_SCRIPT,
                    List.of(redisRoomMembersKey(roomCode)),
                    userId,
                    String.valueOf(maxMembers),
                    String.valueOf(ROOM_TTL_SEC)
            );
        } catch (RuntimeException ex) {
            // Redis loi/cham: lui ve kiem tra cho ngoi trong bo nho (seatLock) thay vi tra 500.
            log.warn("[adult-room] Redis tam loi khi giu cho ngoi, dung kiem tra trong bo nho: {}", ex.getMessage());
            return;
        }
        if (ok == null || ok == 0L) {
            throw new AdultStatusException(HttpStatus.CONFLICT, "ROOM_FULL",
                    "Phòng xem chung đã đạt tối đa " + maxMembers + " thành viên.");
        }
    }

    private void releaseRedisSeatQuietly(String roomCode, String userId) {
        StringRedisTemplate redis = redisTemplate();
        if (redis == null) return;
        String key = redisRoomMembersKey(roomCode);
        for (int attempt = 1; attempt <= 2; attempt++) {
            try {
                redis.opsForSet().remove(key, userId);
                return;
            } catch (Exception ex) {
                if (attempt == 1) {
                    log.warn("[adult-room] SREM Redis loi (lan 1) phong {} user {}, thu lai: {}",
                            roomCode, userId, ex.getMessage());
                } else {
                    log.warn("[adult-room] SREM Redis that bai sau 2 lan phong {} user {} (co the ro ri cho ngoi den khi het TTL): {}",
                            roomCode, userId, ex.getMessage());
                }
            }
        }
    }

    private void deleteRedisRoomKeyQuietly(String roomCode) {
        StringRedisTemplate redis = redisTemplate();
        if (redis == null) return;
        try {
            redis.delete(redisRoomMembersKey(roomCode));
        } catch (Exception ex) {
            log.debug("[adult-room] DEL Redis tam loi: {}", ex.getMessage());
        }
    }

    private static String redisRoomMembersKey(String roomCode) {
        return "adult:room:" + roomCode + ":members";
    }

    private AdminUsersService adminUsers() {
        return adminUsersProvider != null ? adminUsersProvider.getIfAvailable() : null;
    }

    private String activeVoiceBanIso(String userId) {
        AdminUsersService users = adminUsers();
        if (users == null || !hasText(userId)) {
            return null;
        }
        return users.activeVoiceBanExpiresAtForUser(userId);
    }

    private Long activeVoiceBanEpochMs(String userId) {
        String iso = activeVoiceBanIso(userId);
        if (!hasText(iso)) {
            return null;
        }
        try {
            return Instant.parse(iso.trim()).toEpochMilli();
        } catch (Exception ex) {
            return null;
        }
    }

    private void requireNotVoiceBanned(String userId) {
        String banExp = activeVoiceBanIso(userId);
        if (banExp != null) {
            AdminUsersService users = adminUsers();
            String reason = users != null ? users.activeVoiceBanReasonForUser(userId) : "";
            String msg = hasText(reason)
                    ? "Tài khoản đang bị quản trị viên khóa mic (" + reason + ")."
                    : "Tài khoản đang bị quản trị viên khóa mic tạm thời.";
            throw new AdultStatusException(HttpStatus.FORBIDDEN, "VOICE_BANNED", msg);
        }
    }

    private static String normalizeNameTier(String rawTier) {
        if (!hasText(rawTier)) {
            return "normal";
        }
        String clean = rawTier.trim().toLowerCase(Locale.ROOT);
        if ("top1".equals(clean) || "top2".equals(clean) || "top3".equals(clean)) {
            return clean;
        }
        return "normal";
    }

    private static boolean hasActiveSubscriber(LiveRoom room, String userId) {
        for (RoomSubscriber sub : room.subscribers) {
            if (userId.equals(sub.userId())) {
                return true;
            }
        }
        return false;
    }

    private static boolean isMemberOnlineLocked(LiveRoom room, String userId, long nowMs) {
        if (hasActiveSubscriber(room, userId)) {
            return true;
        }
        long lastSeen = room.lastSeenMsByUser.getOrDefault(userId, 0L);
        return lastSeen > 0L && (nowMs - lastSeen) < DISCONNECT_LEAVE_MS;
    }

    private static String pickNextHostLocked(LiveRoom room, long nowMs) {
        for (String mid : room.members) {
            if (hasActiveSubscriber(room, mid)) {
                return mid;
            }
        }
        for (String mid : room.members) {
            if (isMemberOnlineLocked(room, mid, nowMs)) {
                return mid;
            }
        }
        return room.members.iterator().next();
    }

    private static void clearMemberStateLocked(LiveRoom room, String userId) {
        room.lastSeenMsByUser.remove(userId);
        room.lastAnchorAtByUser.remove(userId);
        room.playbackTimestampsByUser.remove(userId);
        room.lastChatAtByUser.remove(userId);
        room.lastInviteAtByUser.remove(userId);
        room.voiceActiveUserIds.remove(userId);
        room.pendingVoiceSignalsByUser.remove(userId);
        room.voiceSignalTimestampsByUser.remove(userId);
        room.voiceStateTimestampsByUser.remove(userId);
    }

    private RoomMemberView toMemberViewLocked(
            LiveRoom room, String userId, SocialUserSummary sum, boolean voiceActive, long nowMs
    ) {
        String handle = sum != null ? sum.handle() : null;
        String displayName = sum != null && hasText(sum.displayName()) ? sum.displayName() : "Thành viên";
        String avatarUrl = sum != null && hasText(sum.avatarUrl()) ? sum.avatarUrl() : "";
        boolean vipActive = sum != null && sum.vipActive();
        String communityRole = sum != null && hasText(sum.communityRole()) ? sum.communityRole() : "";
        String nameTier = normalizeNameTier(sum != null ? sum.rankTier() : null);
        boolean online = isMemberOnlineLocked(room, userId, nowMs);
        boolean voiceMuted = room.voiceMutedUserIds.contains(userId);
        Long voiceBanExpiresAt = activeVoiceBanEpochMs(userId);
        return new RoomMemberView(
                userId, handle, displayName, avatarUrl, userId.equals(room.hostUserId),
                vipActive, communityRole, voiceActive, online, nameTier, voiceMuted, voiceBanExpiresAt);
    }

    private AdultRoomSnapshot toSnapshotLocked(LiveRoom room, long serverNowMs) {
        List<RoomMemberView> memberViews = new ArrayList<>(room.members.size());
        for (String mid : room.members) {
            SocialUserSummary sum = socialService.toUserSummaryById(mid);
            memberViews.add(toMemberViewLocked(room, mid, sum, room.voiceActiveUserIds.contains(mid), serverNowMs));
        }
        Instant now = Instant.now();
        room.recentMessages.removeIf(msg -> isExpired(msg.expiresAt(), now));
        List<AdultRoomMessageRecord> recentChat = List.copyOf(room.recentMessages);
        return new AdultRoomSnapshot(
                room.roomCode,
                "adult",
                room.hostUserId,
                room.videoId,
                room.videoSlug,
                room.title,
                room.privacy,
                room.maxMembers,
                room.members.size(),
                false,
                true,
                room.playing,
                room.positionSec,
                room.playbackRate,
                List.copyOf(memberViews),
                recentChat,
                room.createdAt,
                room.updatedAt,
                room.controlMode,
                room.voiceEnabled,
                room.stateVersion,
                room.stateUpdatedAtMs,
                serverNowMs
        );
    }

    private String resolveActorDisplayName(String userId) {
        SocialUserSummary sum = socialService.toUserSummaryById(userId);
        return (sum != null && hasText(sum.displayName())) ? sum.displayName() : "Thành viên";
    }

    private static Map<String, Object> buildPlaybackEventPayload(
            LiveRoom room, String action, String actorUserId, String actorName, long serverNowMs) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("playing", room.playing);
        payload.put("positionSec", room.positionSec);
        payload.put("playbackRate", room.playbackRate);
        payload.put("stateUpdatedAtMs", room.stateUpdatedAtMs);
        payload.put("serverNowMs", serverNowMs);
        payload.put("stateVersion", room.stateVersion);
        payload.put("action", action);
        payload.put("actorUserId", actorUserId);
        payload.put("actorName", actorName);
        payload.put("videoId", room.videoId);
        payload.put("videoSlug", room.videoSlug);
        return payload;
    }

    private static String normalizeControlMode(String raw, String fallback) {
        if (!hasText(raw)) {
            return fallback;
        }
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        return VALID_CONTROL_MODES.contains(clean) ? clean : fallback;
    }

    private static double validatePositionSec(double positionSec) {
        if (Double.isNaN(positionSec) || Double.isInfinite(positionSec)) {
            throw new IllegalArgumentException("Vị trí phát không hợp lệ.");
        }
        return Math.max(0.0, positionSec);
    }

    private static Double validatePlaybackRate(Double rate) {
        if (rate == null) {
            return null;
        }
        if (Double.isNaN(rate) || Double.isInfinite(rate)) {
            throw new IllegalArgumentException("Tốc độ phát không hợp lệ.");
        }
        return Math.min(2.0, Math.max(0.25, rate));
    }

    private AdultRoomRecord buildRoomRecordLocked(LiveRoom room) {
        return new AdultRoomRecord(
                room.roomCode, room.hostUserId, room.videoId, room.videoSlug, room.title,
                room.privacy, room.maxMembers, false, room.playing, room.positionSec, room.playbackRate,
                List.copyOf(room.members), room.closed ? "closed" : "active",
                room.createdAt, room.updatedAt
        );
    }

    private void persistRoomRecord(LiveRoom room) {
        AdultRoomRecord rec = buildRoomRecordLocked(room);
        store.write(m -> {
            upsertRoomRecord(m.rooms, rec);
            return null;
        });
    }

    private void persistRoomRecordSnapshot(LiveRoom room, long expectedVersion, AdultRoomRecord rec) {
        if (room.closed || room.stateVersion != expectedVersion) {
            return;
        }
        store.write(m -> {
            if (room.closed || room.stateVersion != expectedVersion) {
                return null;
            }
            upsertRoomRecord(m.rooms, rec);
            return null;
        });
    }

    private void persistRoomRecordDeferred(LiveRoom room, long expectedVersion, AdultRoomRecord rec) {
        if (room.closed || room.stateVersion != expectedVersion) {
            return;
        }
        store.writeDeferred(m -> {
            if (room.closed || room.stateVersion != expectedVersion) {
                return null;
            }
            upsertRoomRecord(m.rooms, rec);
            return null;
        });
    }

    private static void upsertRoomRecord(List<AdultRoomRecord> rooms, AdultRoomRecord rec) {
        rooms.removeIf(r -> rec.roomCode().equals(r.roomCode()));
        rooms.add(0, rec);
        if (rooms.size() > 200) {
            rooms.subList(200, rooms.size()).clear();
        }
    }

    private static void cacheRoomMessageLocked(LiveRoom room, AdultRoomMessageRecord created, Instant now) {
        room.recentMessages.removeIf(msg -> isExpired(msg.expiresAt(), now));
        room.recentMessages.add(created);
        int size = room.recentMessages.size();
        if (size >= 2 && room.recentMessages.get(size - 2).id() > created.id()) {
            room.recentMessages.sort(Comparator.comparingLong(AdultRoomMessageRecord::id));
        }
        if (room.recentMessages.size() > MAX_ROOM_MESSAGES_CACHE) {
            room.recentMessages.subList(0, room.recentMessages.size() - MAX_ROOM_MESSAGES_CACHE).clear();
        }
    }

    private void pruneExpiredRoomMessages() {
        Instant now = Instant.now();
        boolean anyExpired = store.snapshot().roomMessages().stream()
                .anyMatch(msg -> isExpired(msg.expiresAt(), now));
        if (anyExpired) {
            store.write(m -> {
                m.roomMessages.removeIf(msg -> isExpired(msg.expiresAt(), now));
                return null;
            });
        }
    }

    private static boolean isExpired(String expiresAtIso, Instant now) {
        if (!hasText(expiresAtIso)) return false;
        try {
            return !Instant.parse(expiresAtIso.trim()).isAfter(now);
        } catch (Exception ex) {
            return false;
        }
    }

    private String generateUniqueRoomCode() {
        for (int attempt = 0; attempt < 20; attempt++) {
            StringBuilder sb = new StringBuilder(ROOM_CODE_LEN);
            for (int i = 0; i < ROOM_CODE_LEN; i++) {
                sb.append(ROOM_CODE_ALPHABET.charAt(secureRandom.nextInt(ROOM_CODE_ALPHABET.length())));
            }
            String candidate = sb.toString();
            if (!liveRooms.containsKey(candidate)) {
                return candidate;
            }
        }
        return "A" + Long.toString(Math.abs(secureRandom.nextLong()), 36).toUpperCase(Locale.ROOT).substring(0, 5);
    }

    private static String normalizeCode(String raw) {
        return raw == null ? "" : raw.trim().toUpperCase(Locale.ROOT);
    }

    private StringRedisTemplate redisTemplate() {
        return redisProvider != null ? redisProvider.getIfAvailable() : null;
    }

    private static ThreadPoolExecutor[] createSseDispatchLanes() {
        ThreadPoolExecutor[] lanes = new ThreadPoolExecutor[SSE_DISPATCH_LANES];
        for (int i = 0; i < SSE_DISPATCH_LANES; i++) {
            final int laneIndex = i;
            lanes[i] = new ThreadPoolExecutor(
                    1, 1,
                    0L, TimeUnit.MILLISECONDS,
                    new ArrayBlockingQueue<>(SSE_DISPATCH_QUEUE_CAPACITY),
                    runnable -> {
                        Thread thread = new Thread(runnable, "adult-rooms-sse-dispatch-" + laneIndex);
                        thread.setDaemon(true);
                        return thread;
                    },
                    new ThreadPoolExecutor.AbortPolicy()
            );
        }
        return lanes;
    }

    private void broadcastRoomEvent(LiveRoom room, String eventName, Object data) {
        if (room.subscribers.isEmpty()) {
            return;
        }
        // Chia lane theo roomCode de giu thu tu su kien trong phong ma khong chan luong HTTP hay heartbeat
        List<RoomSubscriber> targets = List.copyOf(room.subscribers);
        dispatchToRoomLane(room.roomCode, eventName,
                () -> sendEventToSubscribers(room, targets, eventName, data), null);
    }

    private void sendEventToSubscribers(LiveRoom room, List<RoomSubscriber> targets, String eventName, Object data) {
        for (RoomSubscriber sub : targets) {
            try {
                sub.emitter().send(SseEmitter.event().name(eventName).data(data, MediaType.APPLICATION_JSON));
            } catch (IOException | IllegalStateException ex) {
                room.subscribers.remove(sub);
                completeQuietly(sub.emitter());
            }
        }
    }

    private void enqueueCloseAllSubscribers(LiveRoom room) {
        // Dong sau su kien room_closed tren cung lane de tranh complete truoc khi gui xong
        dispatchToRoomLane(room.roomCode, "close",
                () -> closeAllSubscribers(room), () -> closeAllSubscribers(room));
    }

    private void dispatchToRoomLane(String roomCode, String eventName, Runnable task, Runnable onRejected) {
        ThreadPoolExecutor lane = sseDispatchLanes[Math.floorMod(roomCode.hashCode(), sseDispatchLanes.length)];
        if (lane.isShutdown()) {
            if (onRejected != null) {
                onRejected.run();
            }
            return;
        }
        if ("ping".equals(eventName) && lane.getQueue().remainingCapacity() < SSE_PING_RESERVE_SLOTS) {
            // Nhuong cho trong hang doi cho su kien dong bo va chat khi phong dang nghen
            return;
        }
        try {
            lane.execute(task);
        } catch (RejectedExecutionException ex) {
            if ("ping".equals(eventName)) {
                log.debug("[adult-room] Bo qua ping SSE vi lane phong {} dang day.", roomCode);
            } else {
                log.warn("[adult-room] Hang doi SSE phong {} day, bo qua su kien {}.", roomCode, eventName);
            }
            if (onRejected != null) {
                onRejected.run();
            }
        }
    }

    // Moi thanh vien toi da MAX_EMITTERS_PER_MEMBER ket noi SSE; tra ve cac ket noi cu de dong ngoai seatLock tren lane.
    private List<RoomSubscriber> evictOldestEmittersOfUser(LiveRoom room, String userId) {
        List<RoomSubscriber> mine = new ArrayList<>();
        for (RoomSubscriber s : room.subscribers) {
            if (userId.equals(s.userId())) mine.add(s);
        }
        int excess = mine.size() - MAX_EMITTERS_PER_MEMBER;
        if (excess <= 0) {
            return List.of();
        }
        List<RoomSubscriber> evicted = new ArrayList<>(excess);
        for (int i = 0; i < excess; i++) {
            RoomSubscriber old = mine.get(i);
            room.subscribers.remove(old);
            evicted.add(old);
        }
        return evicted;
    }

    private void evictAbandonedRoom(LiveRoom room, long nowMs) {
        synchronized (room.seatLock) {
            if (room.closed) return;
            // Kiem tra lai dieu kien bo hoang ben trong seatLock de tranh race voi joinRoom/subscribe
            boolean membersAbandoned = room.members.isEmpty()
                    && room.emptySinceMs > 0L
                    && nowMs - room.emptySinceMs >= HOST_LEAVE_GRACE_MS;
            boolean subscribersAbandoned = room.subscribers.isEmpty()
                    && room.emptySubscribersSinceMs > 0L
                    && nowMs - room.emptySubscribersSinceMs > EMPTY_ROOM_EVICT_MS;
            if (!membersAbandoned && !subscribersAbandoned) {
                return;
            }
            if (!room.members.isEmpty() && !room.subscribers.isEmpty()) {
                return;
            }
            room.closed = true;
            room.members.clear();
            room.updatedAt = nowIso();
            liveRooms.remove(room.roomCode);
            deleteRedisRoomKeyQuietly(room.roomCode);
            persistRoomRecord(room);
            store.syncRoomLogToDb(room.roomCode, room.hostUserId, room.videoId,
                    room.maxMembers, "closed", "{}");
        }
        enqueueCloseAllSubscribers(room);
    }

    private void closeAllSubscribers(LiveRoom room) {
        for (RoomSubscriber sub : room.subscribers) {
            completeQuietly(sub.emitter());
        }
        room.subscribers.clear();
    }

    private void sendPingSafe() {
        try {
            sendHeartbeat(System.currentTimeMillis());
        } catch (Throwable ex) {
            log.warn("[adult-room] Loi khi gui ping heartbeat: {}", ex.getMessage());
        }
    }

    void sendHeartbeat(long nowMs) {
        for (LiveRoom room : liveRooms.values()) {
            boolean shouldEvict = false;
            Map<String, Object> pingPayload = null;
            List<Map<String, Object>> leaveEvents = null;
            synchronized (room.seatLock) {
                if (room.closed) {
                    continue;
                }
                // Lam moi lastSeenMs cho thanh vien dang co SSE active va don ghost seats qua DISCONNECT_LEAVE_MS
                for (RoomSubscriber sub : room.subscribers) {
                    if (room.members.contains(sub.userId())) {
                        room.lastSeenMsByUser.put(sub.userId(), nowMs);
                    }
                }
                List<String> staleUserIds = new ArrayList<>();
                for (String mid : room.members) {
                    if (!hasActiveSubscriber(room, mid)) {
                        long lastSeen = room.lastSeenMsByUser.getOrDefault(mid, 0L);
                        if (lastSeen > 0L && nowMs - lastSeen >= DISCONNECT_LEAVE_MS) {
                            staleUserIds.add(mid);
                        }
                    }
                }
                if (!staleUserIds.isEmpty()) {
                    leaveEvents = new ArrayList<>(staleUserIds.size());
                    for (String staleId : staleUserIds) {
                        if (!room.members.remove(staleId)) {
                            continue;
                        }
                        clearMemberStateLocked(room, staleId);
                        releaseRedisSeatQuietly(room.roomCode, staleId);
                        room.updatedAt = nowIso();
                        if (room.members.isEmpty()) {
                            room.emptySinceMs = nowMs;
                            persistRoomRecord(room);
                        } else {
                            if (staleId.equals(room.hostUserId)) {
                                room.hostUserId = pickNextHostLocked(room, nowMs);
                            }
                            persistRoomRecord(room);
                            AdultRoomSnapshot snap = toSnapshotLocked(room, nowMs);
                            leaveEvents.add(Map.of(
                                    "userId", staleId,
                                    "hostUserId", room.hostUserId,
                                    "snapshot", snap
                            ));
                        }
                    }
                }

                if (room.members.isEmpty()) {
                    long emptySince = room.emptySinceMs;
                    if (emptySince == 0L) {
                        room.emptySinceMs = nowMs;
                    } else if (nowMs - emptySince >= HOST_LEAVE_GRACE_MS) {
                        shouldEvict = true;
                    }
                }
                if (!shouldEvict && room.subscribers.isEmpty()) {
                    // Phong khong con ai ket noi SSE qua 7 phut: giai phong slot (tranh can 200 phong toan cuc).
                    long since = room.emptySubscribersSinceMs;
                    if (since == 0L) {
                        room.emptySubscribersSinceMs = nowMs;
                    } else if (nowMs - since >= EMPTY_ROOM_EVICT_MS) {
                        shouldEvict = true;
                    }
                } else if (!room.subscribers.isEmpty()) {
                    room.emptySubscribersSinceMs = 0L;
                    pingPayload = new LinkedHashMap<>();
                    pingPayload.put("stateVersion", room.stateVersion);
                    pingPayload.put("playing", room.playing);
                    pingPayload.put("positionSec", room.positionSec);
                    pingPayload.put("playbackRate", room.playbackRate);
                    pingPayload.put("stateUpdatedAtMs", room.stateUpdatedAtMs);
                    pingPayload.put("serverNowMs", nowMs);
                    pingPayload.put("videoId", room.videoId);
                    pingPayload.put("videoSlug", room.videoSlug);
                }
            }
            if (leaveEvents != null && !leaveEvents.isEmpty()) {
                for (Map<String, Object> evt : leaveEvents) {
                    broadcastRoomEvent(room, "member_left", evt);
                }
            }
            if (shouldEvict) {
                evictAbandonedRoom(room, nowMs);
                continue;
            }
            if (pingPayload != null) {
                broadcastRoomEvent(room, "ping", pingPayload);
            }
        }
    }

    private static void completeQuietly(SseEmitter emitter) {
        try {
            emitter.complete();
        } catch (Exception ignored) {}
    }
}
