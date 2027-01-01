"use client";

import {
  ArrowLeft,
  Check,
  Film,
  Globe,
  Link2,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { useOptionalSiteRuntime } from "@/components/ads/SiteRuntimeProvider";
import { rememberLastWatchRoom } from "@/lib/ad-inflow";
import { setWatchingActivity, useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { AdultRoomSwitchVideoModal } from "@/components/adult/AdultRoomModals";
import { RoomVoiceBar } from "@/components/room/RoomVoiceBar";
import { useRoomVoice, type RoomVoiceApiAdapter } from "@/components/room/useRoomVoice";
import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import { ShareModal, type ShareFriendTarget } from "@/components/ui/ShareModal";
import { UserActionPopover } from "@/components/ui/UserActionPopover";
import { VideoPlayer } from "@/components/watch/VideoPlayer";
import { resolveNameTierClass } from "@/lib/name-tier";
import {
  AdultApiError,
  closeAdultWatchRoom,
  getAdultPlaybackStream,
  getAdultRoomIceConfig,
  getAdultWatchRoomSnapshot,
  inviteToAdultRoom,
  joinAdultWatchRoom,
  leaveAdultWatchRoom,
  sendAdultRoomChat,
  sendAdultRoomPlayback,
  sendAdultRoomVoiceSignal,
  switchAdultRoomVideo,
  updateAdultRoomSettings,
} from "@/lib/adult-api";
import type {
  AdultPlaybackData,
  AdultRoomControlMode,
  AdultRoomMessageRecord,
  AdultRoomPingEvent,
  AdultRoomPlaybackEvent,
  AdultRoomPrivacy,
  AdultRoomSettingsEvent,
  AdultRoomSnapshot,
  AdultRoomVoiceSignalEvent,
  AdultVideoItem,
} from "@/lib/adult-types";
import type {
  RoomMember,
  RoomPlaybackAction,
  RoomSessionData,
  RoomSnapshot,
  RoomVoiceSignalEvent,
  SyncCommand,
} from "@/lib/room";
import {
  computeRoomLivePosition,
  createSyncCommandFromSnapshot,
  detectServerPlaybackMismatch,
  getRoomSyncBridge,
  isSelfEchoPlaybackEvent,
  recordRoomClockOneWay,
  recordRoomClockRtt,
  registerRoomSyncBridge,
  shouldAcceptRoomState,
  unregisterRoomSyncBridge,
  type RoomSyncBridge,
} from "@/lib/room-sync-engine";

function toCompatibleRoomSnapshot(snap: AdultRoomSnapshot): RoomSnapshot {
  return {
    roomId: snap.roomCode,
    hasPassword: false,
    movieSlug: snap.videoSlug,
    provider: "ophim",
    movieName: snap.title,
    posterUrl: null,
    serverIndex: 0,
    episodeIndex: 0,
    episodeName: null,
    playing: snap.playing,
    positionSec: snap.positionSec,
    playbackRate: snap.playbackRate || 1,
    stateUpdatedAtMs: snap.stateUpdatedAtMs,
    stateVersion: snap.stateVersion,
    controlMode: snap.controlMode,
    hostMemberId: snap.hostUserId,
    maxMembers: snap.maxMembers,
    members: [],
    messages: [],
    serverNowMs: snap.serverNowMs,
    isPublic: snap.privacy === "PUBLIC",
    voiceCapable: true,
    voiceEnabled: snap.voiceEnabled,
  };
}

function toIsoExpiry(raw: number | string | null | undefined): string | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw).toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim();
  }
  return null;
}

function formatChatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
}

function mapAdultMembersToRoomMembers(
  members: AdultRoomSnapshot["members"],
  hostUserId: string,
): RoomMember[] {
  return members.map((m) => {
    const badgeMeta = m as typeof m & {
      vipActive?: boolean;
      communityRole?: string | null;
      voiceBanExpiresAt?: number | string | null;
    };
    return {
      memberId: m.userId,
      name: m.displayName || m.handle || "Thành viên",
      color: "sky",
      host: Boolean(m.host || m.userId === hostUserId),
      online: m.online !== false,
      muted: Boolean(m.muted),
      voiceMuted: Boolean(m.voiceMuted),
      voiceActive: Boolean(m.voiceActive),
      voiceBanExpiresAt: toIsoExpiry(badgeMeta.voiceBanExpiresAt),
      badge: resolveAvatarBadge({
        vipActive: badgeMeta.vipActive,
        communityRole: badgeMeta.communityRole,
      }),
      avatarUrl: m.avatarUrl ?? null,
      userId: m.userId,
      handle: m.handle ?? null,
    };
  });
}

const DEFAULT_TOKEN_REFRESH_MS = 50 * 60 * 1000;
const TOKEN_REFRESH_LEAD_MS = 10 * 60 * 1000;
const MIN_TOKEN_REFRESH_MS = 30_000;
const SSE_BACKOFF_INITIAL_MS = 1_500;
const SSE_BACKOFF_MAX_MS = 30_000;

function privacyText(p: AdultRoomPrivacy | string): string {
  if (p === "FRIENDS") return "Bạn bè";
  if (p === "INVITE_ONLY") return "Chỉ qua link";
  return "Công khai";
}

export default function AdultWatchRoomDetailPage() {
  const params = useParams<{ roomCode: string }>();
  const router = useRouter();
  let roomCode = "";
  try {
    roomCode = decodeURIComponent(params?.roomCode ?? "").trim().toUpperCase();
  } catch {
    roomCode = (params?.roomCode ?? "").trim().toUpperCase();
  }

  const { user, vipActive, communityRole, voiceBanExpiresAt, voiceBanReason } = useViewerSession();
  const isMod = communityRole?.toLowerCase() === "mod";

  const [snapshot, setSnapshot] = useState<AdultRoomSnapshot | null>(null);
  const [playback, setPlayback] = useState<AdultPlaybackData | null>(null);
  const [chatMessages, setChatMessages] = useState<AdultRoomMessageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [roomClosed, setRoomClosed] = useState(false);

  const [theater, setTheater] = useState(false);
  const [syncCommand, setSyncCommand] = useState<SyncCommand | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<"code" | "link" | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<AdultRoomControlMode>("host_only");
  const [settingsPrivacy, setSettingsPrivacy] = useState<AdultRoomPrivacy>("PUBLIC");
  const [settingsVoiceEnabled, setSettingsVoiceEnabled] = useState(true);
  const [settingsTitle, setSettingsTitle] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [armedClose, setArmedClose] = useState(false);

  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [switchingVideo, setSwitchingVideo] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteHandleInput, setInviteHandleInput] = useState("");
  const [inviteExtraBusy, setInviteExtraBusy] = useState<null | "handle" | "community">(null);
  const [inviteExtraError, setInviteExtraError] = useState<string | null>(null);

  const [chatInput, setChatInput] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const clockOffsetRef = useRef(0);
  const syncSeqRef = useRef(1);
  const snapshotRef = useRef<AdultRoomSnapshot | null>(null);
  const loadedVideoSlugRef = useRef<string>("");
  const loadingVideoSlugRef = useRef<string>("");
  const playbackReqSeqRef = useRef(0);
  const currentUserIdRef = useRef<string | null>(null);
  const pendingSyncRef = useRef<{ inFlight: number; action: string | null }>({
    inFlight: 0,
    action: null,
  });
  const resumeAtRef = useRef(0);
  const latestPlaybackRef = useRef<AdultPlaybackData | null>(null);
  const lastPredictedPlayingRef = useRef<boolean | null>(null);
  const latestVersionRef = useRef(0);
  const latestUpdatedAtRef = useRef(0);
  const lastSentVersionRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const voiceSignalHandlerRef = useRef<((evt: RoomVoiceSignalEvent) => void) | null>(null);
  const voiceReconcileRef = useRef<((overrideMembers?: RoomMember[]) => void) | null>(null);
  const [playerStartAt, setPlayerStartAt] = useState(0);
  const [detectedVertical, setDetectedVertical] = useState<{ slug: string; vertical: boolean } | null>(null);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    currentUserIdRef.current = user?.id ?? null;
  }, [user?.id]);

  const flashNotice = useCallback((text: string) => {
    setSyncNotice(text);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setSyncNotice(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadPlaybackForSlug = useCallback(async (slug: string, force = false) => {
    if (!slug) return;
    if (!force && (loadedVideoSlugRef.current === slug || loadingVideoSlugRef.current === slug)) {
      return;
    }
    const reqSeq = ++playbackReqSeqRef.current;
    loadingVideoSlugRef.current = slug;
    try {
      const pb = await getAdultPlaybackStream(slug);
      if (reqSeq !== playbackReqSeqRef.current) return;
      loadedVideoSlugRef.current = slug;
      latestPlaybackRef.current = pb;
      setPlayback(pb);
    } catch (err) {
      if (reqSeq !== playbackReqSeqRef.current) return;
      flashNotice(err instanceof AdultApiError ? err.message : "Không tải được luồng phát video 18+.");
    } finally {
      if (reqSeq === playbackReqSeqRef.current && loadingVideoSlugRef.current === slug) {
        loadingVideoSlugRef.current = "";
      }
    }
  }, [flashNotice]);

  const applyAuthoritativeSnapshot = useCallback(
    (incoming: AdultRoomSnapshot, forceSyncCommand = false) => {
      recordRoomClockOneWay(clockOffsetRef, incoming.serverNowMs);

      const compat = toCompatibleRoomSnapshot(incoming);
      const bridge = getRoomSyncBridge(clockOffsetRef);
      const latestVer = bridge?.getLatestVersion() ?? 0;
      const latestUpdated = bridge?.getLatestUpdatedAtMs() ?? 0;

      if (
        !shouldAcceptRoomState({
          incomingVersion: incoming.stateVersion,
          currentVersion: latestVer,
          incomingUpdatedAtMs: incoming.stateUpdatedAtMs,
          currentUpdatedAtMs: latestUpdated,
        })
      ) {
        return;
      }

      const prevSlug = snapshotRef.current?.videoSlug ?? "";
      const slugChanged = Boolean(prevSlug && incoming.videoSlug && prevSlug !== incoming.videoSlug);

      if (incoming.stateVersion > latestVersionRef.current) {
        latestVersionRef.current = incoming.stateVersion;
      }
      if (incoming.stateUpdatedAtMs > latestUpdatedAtRef.current) {
        latestUpdatedAtRef.current = incoming.stateUpdatedAtMs;
      }
      bridge?.noteServerState(incoming.stateVersion, incoming.stateUpdatedAtMs, compat);
      lastPredictedPlayingRef.current = incoming.playing;
      setSnapshot(incoming);
      setChatMessages(incoming.recentChat ?? []);
      setSettingsMode(incoming.controlMode);
      setSettingsPrivacy((incoming.privacy as AdultRoomPrivacy) || "PUBLIC");
      setSettingsVoiceEnabled(Boolean(incoming.voiceEnabled));
      setSettingsTitle(incoming.title);

      if (
        incoming.videoSlug &&
        incoming.videoSlug !== loadedVideoSlugRef.current &&
        incoming.videoSlug !== loadingVideoSlugRef.current
      ) {
        void loadPlaybackForSlug(incoming.videoSlug, false);
      }

      const livePos = computeRoomLivePosition(
        {
          playing: incoming.playing,
          positionSec: incoming.positionSec,
          playbackRate: incoming.playbackRate || 1,
          stateUpdatedAtMs: incoming.stateUpdatedAtMs,
        },
        clockOffsetRef.current,
      );
      if (!prevSlug || slugChanged) {
        resumeAtRef.current = livePos;
        setPlayerStartAt(livePos);
      }

      if (forceSyncCommand) {
        const nextId = ++syncSeqRef.current;
        setSyncCommand(createSyncCommandFromSnapshot(compat, nextId, clockOffsetRef.current));
      }
    },
    [loadPlaybackForSlug],
  );

  // Dang ky RoomSyncBridge de VideoPlayer & engine nhan version moi nhat khong bi cu
  useEffect(() => {
    const bridge: RoomSyncBridge = {
      getLatestVersion: () => latestVersionRef.current,
      getLatestUpdatedAtMs: () => latestUpdatedAtRef.current,
      getLatestSnapshot: () =>
        snapshotRef.current ? toCompatibleRoomSnapshot(snapshotRef.current) : null,
      noteServerState: (version, updatedAtMs, nextSnap) => {
        if (typeof version === "number" && Number.isFinite(version) && version > latestVersionRef.current) {
          latestVersionRef.current = version;
        }
        if (
          typeof updatedAtMs === "number" &&
          Number.isFinite(updatedAtMs) &&
          updatedAtMs > latestUpdatedAtRef.current
        ) {
          latestUpdatedAtRef.current = updatedAtMs;
        }
        if (nextSnap) {
          latestVersionRef.current = Math.max(latestVersionRef.current, nextSnap.stateVersion ?? 0);
        }
      },
      noteSentVersion: (version) => {
        if (typeof version === "number" && Number.isFinite(version) && version > lastSentVersionRef.current) {
          lastSentVersionRef.current = version;
        }
      },
      getLastSentVersion: () => lastSentVersionRef.current,
      reconcileFromServer: (srvSnap) => {
        const offset = recordRoomClockOneWay(clockOffsetRef, srvSnap.serverNowMs);
        latestVersionRef.current = Math.max(latestVersionRef.current, srvSnap.stateVersion ?? 0);
        latestUpdatedAtRef.current = Math.max(latestUpdatedAtRef.current, srvSnap.stateUpdatedAtMs ?? 0);
        syncSeqRef.current += 1;
        setSyncCommand(createSyncCommandFromSnapshot(srvSnap, syncSeqRef.current, offset, false));
      },
    };
    registerRoomSyncBridge(clockOffsetRef, bridge);
    return () => {
      unregisterRoomSyncBridge(clockOffsetRef, bridge);
    };
  }, []);

  // Tham gia phong va tai stream lan dau (chi roi phong khi bam nut Roi phong, khong roi khi F5/pagehide).
  useEffect(() => {
    if (!roomCode) return;
    let cancelled = false;

    async function init() {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      try {
        const sentAt = Date.now();
        const joined = await joinAdultWatchRoom(roomCode);
        if (cancelled) return;
        recordRoomClockRtt(clockOffsetRef, joined.serverNowMs, sentAt);
        applyAuthoritativeSnapshot(joined, true);
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof AdultApiError ? err.message : "Không thể tham gia phòng xem chung.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [applyAuthoritativeSnapshot, roomCode]);

  // Tu dong lam moi HMAC signed URL khi gan het han (~50m voi token 3600s) va khong reset hls.js neu src giong nhau.
  const playbackSlug = playback?.video?.slug ?? null;
  const playbackExpiresAt = playback?.expiresAt ?? null;
  useEffect(() => {
    const slug = snapshot?.videoSlug;
    if (!slug || !playbackSlug || playbackSlug !== slug) return;

    const parsedExpiry = playbackExpiresAt ? Date.parse(playbackExpiresAt) : Number.NaN;
    const delayMs = Number.isFinite(parsedExpiry)
      ? Math.max(MIN_TOKEN_REFRESH_MS, parsedExpiry - Date.now() - TOKEN_REFRESH_LEAD_MS)
      : DEFAULT_TOKEN_REFRESH_MS;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void getAdultPlaybackStream(slug)
        .then((pb) => {
          if (cancelled) return;
          const prevUrl = latestPlaybackRef.current?.streamUrl || "";
          const nextUrl = pb.streamUrl || "";
          if (!nextUrl) return;
          latestPlaybackRef.current = pb;
          if (prevUrl === nextUrl) {
            return;
          }
          const curSnap = snapshotRef.current;
          const fallbackPos = curSnap
            ? computeRoomLivePosition(
                {
                  playing: curSnap.playing,
                  positionSec: curSnap.positionSec,
                  playbackRate: curSnap.playbackRate || 1,
                  stateUpdatedAtMs: curSnap.stateUpdatedAtMs,
                },
                clockOffsetRef.current,
              )
            : 0;
          setPlayerStartAt(resumeAtRef.current > 0 ? resumeAtRef.current : fallbackPos);
          setPlayback(pb);
        })
        .catch(() => undefined);
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [snapshot?.videoSlug, playbackSlug, playbackExpiresAt]);

  // Cap nhat trang thai dang xem chi khi doi phong hoac phim (tranh refire moi 4s ping).
  const activityTitle = snapshot?.title || playback?.video?.title || "Phòng xem chung 18+";
  const activitySlug = snapshot?.videoSlug ?? null;
  useEffect(() => {
    if (!roomCode || !activitySlug) return;
    setWatchingActivity({
      title: activityTitle,
      kind: "room",
      slug: activitySlug,
    });
    return () => setWatchingActivity(null);
  }, [roomCode, activitySlug, activityTitle]);

  // Ket noi SSE real-time dong bo phat + ping 4s + chat + voice signal + fallback poll khi mat ket noi.
  useEffect(() => {
    if (!roomCode || loading || error || roomClosed) return;

    let es: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let closed = false;
    let sseConnected = false;
    let lastEventAtMs = Date.now();
    let pollInFlight = false;

    const handleTerminalError = (err: unknown): boolean => {
      if (!(err instanceof AdultApiError)) return false;
      if (err.status !== 401 && err.status !== 403 && err.status !== 404) return false;
      closed = true;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      es?.close();
      es = null;
      if (err.status === 404) {
        setRoomClosed(true);
      } else {
        setError(err.message || "Bạn không còn quyền truy cập phòng xem chung này.");
      }
      return true;
    };

    const syncSnapshotFromServer = async (): Promise<boolean> => {
      if (closed || pollInFlight) return false;
      pollInFlight = true;
      const reqSentAt = Date.now();
      try {
        const snap = await getAdultWatchRoomSnapshot(roomCode);
        if (closed) return false;
        lastEventAtMs = Date.now();
        recordRoomClockRtt(clockOffsetRef, snap.serverNowMs, reqSentAt);
        applyAuthoritativeSnapshot(snap, true);
        return true;
      } catch (err) {
        if (!closed && handleTerminalError(err)) {
          return false;
        }
        return false;
      } finally {
        pollInFlight = false;
      }
    };

    const handleSnapshotEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const data = JSON.parse(e.data) as AdultRoomSnapshot;
        applyAuthoritativeSnapshot(data, true);
      } catch {
        // Bo qua event loi dinh dang
      }
    };

    const handlePlaybackEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const evt = JSON.parse(e.data) as AdultRoomPlaybackEvent;
        recordRoomClockOneWay(clockOffsetRef, evt.serverNowMs);

        const bridge = getRoomSyncBridge(clockOffsetRef);
        const latestVer = bridge?.getLatestVersion() ?? snapshotRef.current?.stateVersion ?? 0;
        const latestUpdated =
          bridge?.getLatestUpdatedAtMs() ?? snapshotRef.current?.stateUpdatedAtMs ?? 0;
        if (
          !shouldAcceptRoomState({
            incomingVersion: evt.stateVersion,
            currentVersion: latestVer,
            incomingUpdatedAtMs: evt.stateUpdatedAtMs,
            currentUpdatedAtMs: latestUpdated,
          })
        ) {
          return;
        }

        const nextRate = evt.playbackRate || 1;
        const currentSnap = snapshotRef.current;
        if (currentSnap) {
          bridge?.noteServerState(
            evt.stateVersion,
            evt.stateUpdatedAtMs,
            toCompatibleRoomSnapshot({
              ...currentSnap,
              playing: evt.playing,
              positionSec: evt.positionSec,
              playbackRate: nextRate,
              stateUpdatedAtMs: evt.stateUpdatedAtMs,
              stateVersion: evt.stateVersion,
              serverNowMs: evt.serverNowMs ?? currentSnap.serverNowMs,
              videoId: evt.videoId || currentSnap.videoId,
              videoSlug: evt.videoSlug || currentSnap.videoSlug,
            }),
          );
        } else {
          bridge?.noteServerState(evt.stateVersion, evt.stateUpdatedAtMs);
        }
        lastPredictedPlayingRef.current = evt.playing;
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (
            !shouldAcceptRoomState({
              incomingVersion: evt.stateVersion,
              currentVersion: prev.stateVersion,
              incomingUpdatedAtMs: evt.stateUpdatedAtMs,
              currentUpdatedAtMs: prev.stateUpdatedAtMs,
            })
          ) {
            return prev;
          }
          return {
            ...prev,
            playing: evt.playing,
            positionSec: evt.positionSec,
            playbackRate: nextRate,
            stateUpdatedAtMs: evt.stateUpdatedAtMs,
            stateVersion: evt.stateVersion,
            serverNowMs: evt.serverNowMs ?? prev.serverNowMs,
            videoId: evt.videoId || prev.videoId,
            videoSlug: evt.videoSlug || prev.videoSlug,
          };
        });

        const changedVideo = Boolean(
          evt.videoSlug &&
            evt.videoSlug !== loadedVideoSlugRef.current &&
            evt.videoSlug !== loadingVideoSlugRef.current,
        );
        if (changedVideo) {
          resumeAtRef.current = 0;
          setPlayerStartAt(0);
          void loadPlaybackForSlug(evt.videoSlug, true);
          flashNotice(`${evt.actorName || "Chủ phòng"} đã chuyển video mới.`);
        }

        const selfUserId = currentUserIdRef.current;
        const isExactSelfActor = Boolean(evt.actorUserId && selfUserId && evt.actorUserId === selfUserId);
        const pendingSync = pendingSyncRef.current;
        const isOptimisticSelfEcho =
          evt.action !== "change_video" &&
          !changedVideo &&
          pendingSync.inFlight > 0 &&
          (!evt.actorUserId || isExactSelfActor) &&
          pendingSync.action === evt.action;
        const isSelfEcho =
          isOptimisticSelfEcho ||
          (evt.action !== "change_video" &&
            !changedVideo &&
            isSelfEchoPlaybackEvent({
              actorId: evt.actorUserId,
              selfMemberId: selfUserId,
              incomingVersion: evt.stateVersion,
              lastSentVersion: bridge?.getLastSentVersion(),
            }));
        if (isExactSelfActor) {
          bridge?.noteSentVersion(evt.stateVersion);
        }
        if (isSelfEcho) {
          // Ban vong lai cua chinh minh: da cap nhat metadata o tren, khong ep seek lai.
          return;
        }

        const livePos = computeRoomLivePosition(
          {
            playing: evt.playing,
            positionSec: evt.positionSec,
            playbackRate: nextRate,
            stateUpdatedAtMs: evt.stateUpdatedAtMs,
          },
          clockOffsetRef.current,
        );
        const action: RoomPlaybackAction =
          evt.action === "change_video" ? "seek" : (evt.action as RoomPlaybackAction);
        const isAnchor = evt.action === "anchor";
        const nextId = ++syncSeqRef.current;
        setSyncCommand({
          id: nextId,
          action,
          time: livePos,
          playing: evt.playing,
          positionSec: evt.positionSec,
          playbackRate: nextRate,
          stateUpdatedAtMs: evt.stateUpdatedAtMs,
          stateVersion: evt.stateVersion,
          clockOffsetMs: clockOffsetRef.current,
          ...(isAnchor ? { fromHeartbeat: true } : {}),
        });
        if (!changedVideo && evt.action !== "anchor") {
          const actorLabel = evt.actorName || "Thành viên";
          const label =
            evt.action === "play"
              ? "đã phát"
              : evt.action === "pause"
                ? "đã tạm dừng"
                : evt.action === "rate"
                  ? `đã đổi tốc độ ${nextRate}x`
                  : "đã tua video";
          flashNotice(`${actorLabel} ${label}`);
        }
      } catch {
        // Bo qua loi parse SSE
      }
    };

    const handlePingEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const evt = JSON.parse(e.data) as AdultRoomPingEvent & {
          videoId?: number;
          videoSlug?: string;
        };
        recordRoomClockOneWay(clockOffsetRef, evt.serverNowMs);

        const bridge = getRoomSyncBridge(clockOffsetRef);
        const latestVer = bridge?.getLatestVersion() ?? snapshotRef.current?.stateVersion ?? 0;
        const latestUpdated =
          bridge?.getLatestUpdatedAtMs() ?? snapshotRef.current?.stateUpdatedAtMs ?? 0;
        if (
          !shouldAcceptRoomState({
            incomingVersion: evt.stateVersion,
            currentVersion: latestVer,
            incomingUpdatedAtMs: evt.stateUpdatedAtMs,
            currentUpdatedAtMs: latestUpdated,
          })
        ) {
          return;
        }

        const nextRate = evt.playbackRate || snapshotRef.current?.playbackRate || 1;
        const currentSnap = snapshotRef.current;
        if (currentSnap) {
          bridge?.noteServerState(
            evt.stateVersion,
            evt.stateUpdatedAtMs,
            toCompatibleRoomSnapshot({
              ...currentSnap,
              playing: evt.playing,
              positionSec: evt.positionSec,
              playbackRate: evt.playbackRate || currentSnap.playbackRate || 1,
              stateUpdatedAtMs: evt.stateUpdatedAtMs,
              stateVersion: evt.stateVersion,
              serverNowMs: evt.serverNowMs,
              videoId: evt.videoId || currentSnap.videoId,
              videoSlug: evt.videoSlug || currentSnap.videoSlug,
            }),
          );
        } else {
          bridge?.noteServerState(evt.stateVersion, evt.stateUpdatedAtMs);
        }
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (
            !shouldAcceptRoomState({
              incomingVersion: evt.stateVersion,
              currentVersion: prev.stateVersion,
              incomingUpdatedAtMs: evt.stateUpdatedAtMs,
              currentUpdatedAtMs: prev.stateUpdatedAtMs,
            })
          ) {
            return prev;
          }
          return {
            ...prev,
            playing: evt.playing,
            positionSec: evt.positionSec,
            playbackRate: evt.playbackRate || prev.playbackRate || 1,
            stateUpdatedAtMs: evt.stateUpdatedAtMs,
            stateVersion: evt.stateVersion,
            serverNowMs: evt.serverNowMs,
            videoId: evt.videoId || prev.videoId,
            videoSlug: evt.videoSlug || prev.videoSlug,
          };
        });

        // Tu phuc hoi khi bo lo su kien change_video qua ping 4s
        if (
          evt.videoSlug &&
          evt.videoSlug !== loadedVideoSlugRef.current &&
          evt.videoSlug !== loadingVideoSlugRef.current
        ) {
          resumeAtRef.current = 0;
          setPlayerStartAt(0);
          void loadPlaybackForSlug(evt.videoSlug, true);
        }

        const livePos = computeRoomLivePosition(
          {
            playing: evt.playing,
            positionSec: evt.positionSec,
            playbackRate: nextRate,
            stateUpdatedAtMs: evt.stateUpdatedAtMs,
          },
          clockOffsetRef.current,
        );
        const nextId = ++syncSeqRef.current;
        setSyncCommand({
          id: nextId,
          action: evt.playing ? "play" : "pause",
          time: livePos,
          playing: evt.playing,
          positionSec: evt.positionSec,
          playbackRate: nextRate,
          stateUpdatedAtMs: evt.stateUpdatedAtMs,
          stateVersion: evt.stateVersion,
          clockOffsetMs: clockOffsetRef.current,
          fromHeartbeat: true,
        });
      } catch {
        // Bo qua
      }
    };

    const handleSettingsEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const evt = JSON.parse(e.data) as AdultRoomSettingsEvent;
        const bridge = getRoomSyncBridge(clockOffsetRef);
        if (typeof evt.stateVersion === "number" && Number.isFinite(evt.stateVersion)) {
          bridge?.noteServerState(evt.stateVersion, evt.stateUpdatedAtMs);
        }
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                controlMode: evt.controlMode,
                privacy: evt.privacy,
                voiceEnabled: evt.voiceEnabled,
                maxMembers: evt.maxMembers,
                title: evt.title,
                stateVersion: evt.stateVersion,
                stateUpdatedAtMs: evt.stateUpdatedAtMs,
              }
            : prev,
        );
        setSettingsMode(evt.controlMode);
        setSettingsPrivacy((evt.privacy as AdultRoomPrivacy) || "PUBLIC");
        setSettingsVoiceEnabled(Boolean(evt.voiceEnabled));
        setSettingsTitle(evt.title);
      } catch {
        // Bo qua
      }
    };

    const handleChatEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const msg = JSON.parse(e.data) as AdultRoomMessageRecord;
        setChatMessages((prev) => {
          if (prev.some((m) => String(m.id) === String(msg.id))) return prev;
          return [...prev, msg].slice(-80);
        });
      } catch {
        // Bo qua
      }
    };

    const handleMembersEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const evt = JSON.parse(e.data) as {
          memberCount?: number;
          hostUserId?: string;
          members?: AdultRoomSnapshot["members"];
          snapshot?: AdultRoomSnapshot;
        };
        const nextMembers = evt.snapshot?.members ?? evt.members;
        const nextCount = evt.snapshot?.memberCount ?? evt.memberCount ?? nextMembers?.length;
        const nextHost = evt.hostUserId ?? evt.snapshot?.hostUserId;
        if (Array.isArray(nextMembers)) {
          const effectiveHost = nextHost || snapshotRef.current?.hostUserId || "";
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  hostUserId: nextHost || prev.hostUserId,
                  members: nextMembers,
                  memberCount: nextCount ?? nextMembers.length,
                }
              : prev,
          );
          voiceReconcileRef.current?.(mapAdultMembersToRoomMembers(nextMembers, effectiveHost));
        }
      } catch {
        // Bo qua
      }
    };

    const handleVoiceStateEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const raw = JSON.parse(e.data) as {
          userId?: string;
          memberId?: string;
          active?: boolean;
          voiceActive?: boolean;
        };
        const targetUserId = raw.userId || raw.memberId;
        if (!targetUserId) return;
        const nextActive =
          typeof raw.voiceActive === "boolean" ? raw.voiceActive : Boolean(raw.active);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                members: prev.members.map((m) =>
                  m.userId === targetUserId ? { ...m, voiceActive: nextActive } : m,
                ),
              }
            : prev,
        );
        window.requestAnimationFrame(() => {
          if (!closed) voiceReconcileRef.current?.();
        });
      } catch {
        // Bo qua
      }
    };

    const handleVoiceEvt = (e: MessageEvent) => {
      try {
        lastEventAtMs = Date.now();
        const raw = JSON.parse(e.data) as AdultRoomVoiceSignalEvent;
        voiceSignalHandlerRef.current?.({
          fromMemberId: raw.fromUserId,
          targetMemberId: raw.targetUserId ?? "",
          type: raw.type,
          payload: raw.payload,
        });
      } catch {
        // Bo qua
      }
    };

    const handleClosedEvt = () => {
      closed = true;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      es?.close();
      es = null;
      setRoomClosed(true);
    };

    function connect() {
      if (closed) return;
      es = new EventSource(`/api/adult/rooms/${encodeURIComponent(roomCode)}/events`);
      es.addEventListener("snapshot", handleSnapshotEvt);
      es.addEventListener("playback", handlePlaybackEvt);
      es.addEventListener("ping", handlePingEvt);
      es.addEventListener("settings", handleSettingsEvt);
      es.addEventListener("chat", handleChatEvt);
      es.addEventListener("member_joined", handleMembersEvt);
      es.addEventListener("member_left", handleMembersEvt);
      es.addEventListener("voice_state", handleVoiceStateEvt);
      es.addEventListener("voice_signal", handleVoiceEvt);
      es.addEventListener("room_closed", handleClosedEvt);
      es.onopen = () => {
        attempt = 0;
        sseConnected = true;
        lastEventAtMs = Date.now();
      };
      es.onerror = () => {
        sseConnected = false;
        if (closed) return;
        // Chi dong va tao lai khi trinh duyet da ngat han (CLOSED), tranh cat ket noi dang tu phuc hoi
        if (es && es.readyState !== EventSource.CLOSED) {
          return;
        }
        es?.close();
        es = null;
        if (reconnectTimer !== null) return;
        const delayMs = Math.min(SSE_BACKOFF_MAX_MS, SSE_BACKOFF_INITIAL_MS * 2 ** attempt);
        attempt += 1;
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          void syncSnapshotFromServer().then(() => {
            if (!closed) connect();
          });
        }, delayMs);
      };
    }

    const fallbackInterval = window.setInterval(() => {
      if (closed) return;
      if (!sseConnected || Date.now() - lastEventAtMs >= 12_000) {
        void syncSnapshotFromServer();
      }
    }, 6_000);

    connect();
    return () => {
      closed = true;
      window.clearInterval(fallbackInterval);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [applyAuthoritativeSnapshot, error, flashNotice, loadPlaybackForSlug, loading, roomClosed, roomCode]);

  // Cuon xuong tin nhan moi
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chatMessages.length]);

  const isHost = Boolean(user?.id && snapshot?.hostUserId === user.id);
  const canControl = Boolean(snapshot && (isHost || snapshot.controlMode === "everyone"));
  const canDeleteRoom = Boolean(isHost || isMod);

  const rawMembers = snapshot?.members;
  const hostUserId = snapshot?.hostUserId;
  const hasSnapshot = Boolean(snapshot);

  const mappedMembers = useMemo<RoomMember[]>(() => {
    if (!rawMembers || !hostUserId) return [];
    return mapAdultMembersToRoomMembers(rawMembers, hostUserId);
  }, [hostUserId, rawMembers]);

  const memberMetaById = useMemo(() => {
    const map = new Map<
      string,
      {
        handle: string | null;
        avatarUrl: string | null;
        vipActive?: boolean;
        communityRole?: string | null;
      }
    >();
    for (const m of rawMembers ?? []) {
      const badgeMeta = m as typeof m & { vipActive?: boolean; communityRole?: string | null };
      map.set(m.userId, {
        handle: m.handle ?? null,
        avatarUrl: m.avatarUrl ?? null,
        vipActive: badgeMeta.vipActive,
        communityRole: badgeMeta.communityRole,
      });
    }
    return map;
  }, [rawMembers]);

  const currentUserId = user?.id ?? null;

  const voiceSession = useMemo<RoomSessionData | null>(() => {
    if (!hasSnapshot || !hostUserId || !currentUserId) return null;
    return {
      token: "cookie-session",
      memberId: currentUserId,
      host: hostUserId === currentUserId,
    };
  }, [hasSnapshot, hostUserId, currentUserId]);

  const adultVoiceApi = useMemo<RoomVoiceApiAdapter>(
    () => ({
      fetchIceConfig: async (code) => {
        const cfg = await getAdultRoomIceConfig(code);
        return cfg.iceServers ?? [];
      },
      sendSignal: async (code, _token, payload) => {
        await sendAdultRoomVoiceSignal(code, {
          targetUserId: payload.targetMemberId,
          type: payload.type,
          mediaKind: "audio",
          payload: payload.payload,
        });
      },
      updateVoiceState: async (code, _token, active) => {
        const res = await fetch(`/api/adult/rooms/${encodeURIComponent(code)}/voice-state`, {
          method: "POST",
          cache: "no-store",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ active }),
        });
        if (!res.ok) {
          const parsed = (await res.json().catch(() => null)) as {
            message?: string;
            code?: string;
          } | null;
          throw new AdultApiError(
            parsed?.message?.trim() || `Không cập nhật được trạng thái mic (HTTP ${res.status}).`,
            res.status,
            parsed?.code ?? "ADULT_API_ERROR",
          );
        }
        return res.json().catch(() => null);
      },
    }),
    [],
  );

  const selfMember = useMemo(
    () => snapshot?.members.find((m) => m.userId === user?.id) ?? null,
    [snapshot?.members, user?.id],
  );
  const effectiveVoiceBanExpiresAt = useMemo(() => {
    const memberBan = (selfMember as (typeof selfMember & {
      voiceBanExpiresAt?: number | string | null;
    }) | null)?.voiceBanExpiresAt;
    return toIsoExpiry(voiceBanExpiresAt) ?? toIsoExpiry(memberBan);
  }, [selfMember, voiceBanExpiresAt]);

  const handleVoiceStateLocalChange = useCallback((memberId: string, voiceActive: boolean) => {
    setSnapshot((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        members: prev.members.map((m) =>
          m.userId === memberId ? { ...m, voiceActive } : m,
        ),
      };
    });
  }, []);

  const voice = useRoomVoice({
    roomId: roomCode,
    session: voiceSession,
    voiceCapable: true,
    voiceEnabled: Boolean(snapshot?.voiceEnabled),
    members: mappedMembers,
    selfVoiceMuted: Boolean(selfMember?.voiceMuted),
    selfVoiceBanExpiresAt: effectiveVoiceBanExpiresAt,
    onVoiceStateLocalChange: handleVoiceStateLocalChange,
    onNotice: flashNotice,
    voiceApi: adultVoiceApi,
  });

  const handleIncomingVoiceSignal = voice.handleIncomingSignal;
  const handleVoiceReconcile = voice.reconcilePeers;
  useEffect(() => {
    voiceSignalHandlerRef.current = handleIncomingVoiceSignal;
  }, [handleIncomingVoiceSignal]);
  useEffect(() => {
    voiceReconcileRef.current = handleVoiceReconcile;
  }, [handleVoiceReconcile]);

  const handleSyncAction = useCallback(
    (action: RoomPlaybackAction, time: number, playbackRate?: number) => {
      if (!snapshotRef.current || !roomCode) return;
      if (!canControl) {
        flashNotice("Chế độ Chỉ chủ phòng: bạn không thể tua hoặc dừng video.");
        applyAuthoritativeSnapshot(snapshotRef.current, true);
        return;
      }

      const sentAt = Date.now();
      const safePos = Math.max(0, time);
      const bridge = getRoomSyncBridge(clockOffsetRef);
      const prevVersion = Math.max(
        snapshotRef.current.stateVersion ?? 0,
        bridge?.getLatestVersion() ?? 0,
      );
      const expectedPlaying =
        action === "play"
          ? true
          : action === "pause"
            ? false
            : (lastPredictedPlayingRef.current ?? snapshotRef.current.playing);
      lastPredictedPlayingRef.current = expectedPlaying;
      pendingSyncRef.current = {
        inFlight: pendingSyncRef.current.inFlight + 1,
        action,
      };

      void sendAdultRoomPlayback(roomCode, {
        action,
        playing: action === "play" ? true : action === "pause" ? false : undefined,
        positionSec: safePos,
        ...(typeof playbackRate === "number" && Number.isFinite(playbackRate) ? { playbackRate } : {}),
      })
        .then((updated) => {
          recordRoomClockRtt(clockOffsetRef, updated.serverNowMs, sentAt);

          const compat = toCompatibleRoomSnapshot(updated);
          const currentVer = bridge?.getLatestVersion() ?? 0;
          const currentUpdated = bridge?.getLatestUpdatedAtMs() ?? 0;

          if (
            !shouldAcceptRoomState({
              incomingVersion: updated.stateVersion,
              currentVersion: currentVer,
              incomingUpdatedAtMs: updated.stateUpdatedAtMs,
              currentUpdatedAtMs: currentUpdated,
            })
          ) {
            const latestSnap = snapshotRef.current;
            if (latestSnap) applyAuthoritativeSnapshot(latestSnap, true);
            return;
          }

          bridge?.noteSentVersion(updated.stateVersion);
          bridge?.noteServerState(updated.stateVersion, updated.stateUpdatedAtMs, compat);

          const hasMismatch = detectServerPlaybackMismatch({
            action,
            expectedPlaying,
            sentPositionSec: safePos,
            sentPlaybackRate: playbackRate,
            serverSnapshot: compat,
            previousVersion: prevVersion,
          });
          if (hasMismatch) {
            applyAuthoritativeSnapshot(updated, true);
            return;
          }

          lastPredictedPlayingRef.current = updated.playing;
          setSnapshot(updated);
        })
        .catch((err) => {
          flashNotice(
            err instanceof AdultApiError
              ? err.message
              : "Không đồng bộ được trạng thái phát. Vui lòng thử lại.",
          );
          if (snapshotRef.current) {
            applyAuthoritativeSnapshot(snapshotRef.current, true);
          }
        })
        .finally(() => {
          const nextCount = Math.max(0, pendingSyncRef.current.inFlight - 1);
          pendingSyncRef.current =
            nextCount === 0
              ? { inFlight: 0, action: null }
              : { ...pendingSyncRef.current, inFlight: nextCount };
        });
    },
    [applyAuthoritativeSnapshot, canControl, flashNotice, roomCode],
  );

  const getLastSentVersion = useCallback(
    () => getRoomSyncBridge(clockOffsetRef)?.getLastSentVersion() ?? 0,
    [],
  );

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!roomCode || savingSettings) return;
    setSavingSettings(true);
    try {
      const updated = await updateAdultRoomSettings(roomCode, {
        controlMode: settingsMode,
        privacy: settingsPrivacy,
        voiceEnabled: settingsVoiceEnabled,
        title: settingsTitle.trim() || undefined,
      });
      getRoomSyncBridge(clockOffsetRef)?.noteServerState(
        updated.stateVersion,
        updated.stateUpdatedAtMs,
        toCompatibleRoomSnapshot(updated),
      );
      setSnapshot(updated);
      setSettingsOpen(false);
      flashNotice("Đã cập nhật cài đặt phòng.");
    } catch (err) {
      flashNotice(err instanceof AdultApiError ? err.message : "Không lưu được cài đặt.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleRoomVoiceEnabled = useCallback(
    async (nextEnabled: boolean) => {
      if (!isHost || !roomCode) return;
      try {
        const updated = await updateAdultRoomSettings(roomCode, { voiceEnabled: nextEnabled });
        getRoomSyncBridge(clockOffsetRef)?.noteServerState(
          updated.stateVersion,
          updated.stateUpdatedAtMs,
          toCompatibleRoomSnapshot(updated),
        );
        setSnapshot(updated);
      } catch (err) {
        flashNotice(
          err instanceof AdultApiError ? err.message : "Không cập nhật được cài đặt thoại.",
        );
      }
    },
    [flashNotice, isHost, roomCode],
  );

  const handleSwitchVideo = async (video: AdultVideoItem) => {
    if (!roomCode || switchingVideo) return;
    setSwitchingVideo(true);
    try {
      const updated = await switchAdultRoomVideo(roomCode, {
        videoId: video.id,
        videoSlug: video.slug,
      });
      setSwitchModalOpen(false);
      resumeAtRef.current = 0;
      setPlayerStartAt(0);
      applyAuthoritativeSnapshot(updated, true);
      flashNotice(`Đã chuyển sang phát: ${video.title}`);
    } catch (err) {
      flashNotice(err instanceof AdultApiError ? err.message : "Không đổi được video.");
    } finally {
      setSwitchingVideo(false);
    }
  };

  const runtime = useOptionalSiteRuntime();
  useEffect(() => {
    if (roomCode) rememberLastWatchRoom(`/phim18/xem-chung/${roomCode}`);
  }, [roomCode]);

  const handleSendChat = async (event: FormEvent) => {
    event.preventDefault();
    runtime?.triggerRoomPopup("room_popup_chat");
    const clean = chatInput.trim();
    if (!clean || sendingChat || !roomCode) return;
    setSendingChat(true);
    setChatError(null);
    try {
      const created = await sendAdultRoomChat(roomCode, clean);
      setChatInput("");
      setChatMessages((prev) => {
        if (prev.some((m) => String(m.id) === String(created.id))) return prev;
        return [...prev, created].slice(-80);
      });
    } catch (err) {
      setChatError(err instanceof AdultApiError ? err.message : "Không gửi được tin nhắn.");
    } finally {
      setSendingChat(false);
    }
  };

  const handleCopyCode = () => {
    runtime?.triggerRoomPopup("room_popup_copy");
    if (!navigator.clipboard) return;
    void navigator.clipboard
      .writeText(roomCode)
      .then(() => {
        setCopiedKind("code");
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedKind(null), 1600);
      })
      .catch(() => undefined);
  };

  const handleCopyLink = () => {
    runtime?.triggerRoomPopup("room_popup_copy");
    if (!navigator.clipboard) return;
    const url = typeof window !== "undefined" ? window.location.href : `/phim18/xem-chung/${roomCode}`;
    void navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopiedKind("link");
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedKind(null), 1600);
      })
      .catch(() => undefined);
  };

  const handleInviteFriend = useCallback(
    async (friend: ShareFriendTarget) => {
      await inviteToAdultRoom(roomCode, { targetUserId: friend.userId });
      flashNotice(`Đã gửi lời mời vào phòng tới ${friend.displayName}.`);
    },
    [roomCode, flashNotice],
  );

  const handleInviteByHandle = async (e: FormEvent) => {
    e.preventDefault();
    const clean = inviteHandleInput.trim().replace(/^@+/, "");
    if (!clean || inviteExtraBusy) return;
    setInviteExtraBusy("handle");
    setInviteExtraError(null);
    try {
      await inviteToAdultRoom(roomCode, { targetHandle: clean });
      setInviteHandleInput("");
      flashNotice(`Đã gửi lời mời tới @${clean}.`);
    } catch (err) {
      setInviteExtraError(
        err instanceof AdultApiError ? err.message : "Không tìm thấy người dùng để mời.",
      );
    } finally {
      setInviteExtraBusy(null);
    }
  };

  const handlePostCommunityInvite = async () => {
    if (inviteExtraBusy) return;
    setInviteExtraBusy("community");
    setInviteExtraError(null);
    try {
      await inviteToAdultRoom(roomCode, { postToCommunity: true });
      flashNotice("Đã đăng lời mời tham gia phòng lên Cộng đồng VuaPhimX.");
    } catch (err) {
      setInviteExtraError(
        err instanceof AdultApiError ? err.message : "Không đăng được lên Cộng đồng.",
      );
    } finally {
      setInviteExtraBusy(null);
    }
  };

  const handleLeaveRoom = async () => {
    if (roomCode) {
      await leaveAdultWatchRoom(roomCode).catch(() => undefined);
    }
    router.push("/phim18/xem-chung");
  };

  const handleCloseRoom = async () => {
    if (!roomCode) return;
    if (!armedClose) {
      setArmedClose(true);
      return;
    }
    try {
      await closeAdultWatchRoom(roomCode);
      router.push("/phim18/xem-chung");
    } catch (err) {
      setArmedClose(false);
      flashNotice(err instanceof AdultApiError ? err.message : "Không đóng được phòng.");
    }
  };

  const handleToggleTheater = useCallback(() => {
    setTheater((prev) => !prev);
  }, []);

  const unlockVoiceAudio = voice.unlockAudio;
  const handleUserInteract = useCallback(() => {
    unlockVoiceAudio();
  }, [unlockVoiceAudio]);

  const handlePlayerProgress = useCallback((seconds: number) => {
    if (Number.isFinite(seconds) && seconds >= 0) {
      resumeAtRef.current = seconds;
    }
  }, []);

  const handlePlayerUnplayable = useCallback(() => {
    const slug = snapshotRef.current?.videoSlug;
    if (!slug) return;
    if (resumeAtRef.current > 0) {
      setPlayerStartAt(resumeAtRef.current);
    }
    const fresh = latestPlaybackRef.current;
    let swapped = false;
    setPlayback((prev) => {
      if (fresh?.streamUrl && fresh.streamUrl !== prev?.streamUrl) {
        swapped = true;
        return fresh;
      }
      return prev;
    });
    if (!swapped) {
      void loadPlaybackForSlug(slug, true);
    }
  }, [loadPlaybackForSlug]);

  const handleVideoDimensions = useCallback((width: number, height: number) => {
    const slug = snapshotRef.current?.videoSlug;
    if (!slug || width <= 0 || height <= 0) return;
    setDetectedVertical({ slug, vertical: height > width });
  }, []);

  const playbackMatchesSnapshot = Boolean(
    playback?.video?.slug &&
      snapshot?.videoSlug &&
      playback.video.slug === snapshot.videoSlug,
  );
  const streamUrl = playbackMatchesSnapshot
    ? playback?.streamUrl || playback?.video?.hlsMasterUrl || ""
    : "";
  const dbVideoWidth = playback?.video?.width ?? 0;
  const dbVideoHeight = playback?.video?.height ?? 0;
  const isVerticalVideo = Boolean(
    playbackMatchesSnapshot &&
      (playback?.video?.type === "REELS" ||
        (dbVideoHeight > 0 && dbVideoWidth > 0
          ? dbVideoHeight > dbVideoWidth
          : Boolean(
              detectedVertical &&
                snapshot?.videoSlug &&
                detectedVertical.slug === snapshot.videoSlug &&
                detectedVertical.vertical,
            ))),
  );
  const sourceKind =
    streamUrl.includes(".m3u8") || streamUrl.includes("/api/adult/stream/") ? "hls" : "file";

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="h-16 animate-pulse rounded-2xl bg-surface" />
        <div className="aspect-video animate-pulse rounded-2xl bg-surface" />
      </div>
    );
  }

  if (roomClosed) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-rose-500/35 bg-surface p-8 text-center">
        <ShieldAlert className="mx-auto size-10 text-rose-400" />
        <h1 className="mt-3 text-lg font-bold text-fg">Phòng xem chung đã đóng</h1>
        <p className="mt-1 text-xs text-muted">
          Chủ phòng hoặc điều phối viên đã kết thúc phiên xem chung này.
        </p>
        <Link
          href="/phim18/xem-chung"
          className="mt-5 inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white"
        >
          Về sảnh Xem chung 18+
        </Link>
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-rose-500/35 bg-surface p-8 text-center">
        <ShieldAlert className="mx-auto size-10 text-rose-400" />
        <h1 className="mt-3 text-lg font-bold text-fg">Không vào được phòng {roomCode}</h1>
        <p className="mt-1 text-xs text-muted">{error || "Phòng không tồn tại hoặc đã hết ghế trống."}</p>
        <Link
          href="/phim18/xem-chung"
          className="mt-5 inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white"
        >
          Quay lại sảnh Xem chung
        </Link>
      </div>
    );
  }

  const shareRoomUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/phim18/xem-chung/${encodeURIComponent(roomCode)}`
      : `/phim18/xem-chung/${encodeURIComponent(roomCode)}`;

  const roomPosterThumb = playback?.video?.posterUrl || playback?.video?.thumbUrl || null;

  return (
    <div
      className="mx-auto max-w-[1440px] space-y-3 pb-10"
      onPointerDown={handleUserInteract}
    >
      {/* Thanh header dieu khien gon gang kieu Anh 8 giu accent sky/blue cua /phim18 */}
      <div className="motion-fade-up rounded-2xl border border-border bg-surface/85 px-3 py-2.5 backdrop-blur-md sm:px-4">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => void handleLeaveRoom()}
              aria-label="Rời phòng"
              className="motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/10 px-2.5 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/20 sm:px-3"
            >
              <ArrowLeft className="size-3.5 shrink-0" />
              <span className="hidden sm:inline">Rời phòng</span>
            </button>

            {roomPosterThumb && (
              <div className="hidden h-10 w-16 shrink-0 overflow-hidden rounded-lg border border-border bg-black/60 sm:block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={roomPosterThumb}
                  alt={snapshot.title}
                  className="h-full w-full object-cover"
                />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
                <h1 className="truncate text-sm font-bold text-fg sm:text-base">{snapshot.title}</h1>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    syncNotice
                      ? "border-amber-400/40 bg-amber-500/12 text-amber-300"
                      : "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                  }`}
                >
                  <span
                    className={`motion-pulse-live size-1.5 rounded-full ${
                      syncNotice ? "bg-amber-400" : "bg-emerald-400"
                    }`}
                  />
                  {syncNotice ? "Đồng bộ" : "Trực tiếp"}
                </span>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  title="Bấm để chép mã phòng"
                  className="font-mono font-bold text-sky-300 hover:underline"
                >
                  {copiedKind === "code" ? "Đã chép mã" : `Phòng #${roomCode}`}
                </button>
                <span className="inline-flex items-center gap-1 text-fg">
                  <Users className="size-3 text-sky-400" />
                  {snapshot.memberCount}/{snapshot.maxMembers} thành viên
                </span>
                <span className="inline-flex items-center gap-1">
                  {snapshot.privacy === "PUBLIC" ? (
                    <Globe className="size-3 text-emerald-400" />
                  ) : (
                    <Lock className="size-3 text-amber-400" />
                  )}
                  {privacyText(snapshot.privacy)}
                </span>
                <span className="hidden sm:inline">
                  · {snapshot.controlMode === "host_only" ? "Chỉ chủ phòng điều khiển" : "Mọi người cùng điều khiển"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 lg:border-t-0 lg:pt-0">
            <button
              type="button"
              onClick={() => {
                setInviteExtraError(null);
                setInviteModalOpen(true);
              }}
              className="motion-btn inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-3.5 text-xs font-bold text-white shadow-sm shadow-blue-600/25 transition hover:brightness-110"
            >
              <UserPlus className="size-3.5" />
              <span>Mời bạn</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-canvas px-3 text-xs font-semibold text-fg transition hover:border-sky-400/50"
            >
              {copiedKind === "link" ? <Check className="size-3.5 text-emerald-400" /> : <Link2 className="size-3.5" />}
              <span>{copiedKind === "link" ? "Đã chép" : "Chép link"}</span>
            </button>

            {isHost && (
              <>
                <button
                  type="button"
                  onClick={() => void handleToggleRoomVoiceEnabled(!snapshot.voiceEnabled)}
                  className={`motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition ${
                    snapshot.voiceEnabled
                      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                      : "border-border bg-canvas text-muted hover:border-sky-400/50 hover:text-fg"
                  }`}
                >
                  {snapshot.voiceEnabled ? <Mic className="size-3.5" /> : <MicOff className="size-3.5" />}
                  <span>{snapshot.voiceEnabled ? "Voice bật" : "Bật voice"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSwitchModalOpen(true)}
                  className="motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border bg-canvas px-3 text-xs font-semibold text-fg transition hover:border-sky-400/50"
                >
                  <Film className="size-3.5 text-sky-400" />
                  <span>Đổi video</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsOpen((prev) => !prev)}
                  className={`motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition ${
                    settingsOpen
                      ? "border-sky-400 bg-sky-500/15 text-sky-300"
                      : "border-border bg-canvas text-fg hover:border-sky-400/50"
                  }`}
                >
                  <Settings className="size-3.5" />
                  <span>Cài đặt</span>
                </button>
              </>
            )}

            {canDeleteRoom && (
              <button
                type="button"
                onClick={() => void handleCloseRoom()}
                className={`motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-bold transition ${
                  armedClose
                    ? "border-rose-500 bg-rose-600 text-white"
                    : "border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                }`}
              >
                <Trash2 className="size-3.5" />
                <span>{armedClose ? "Xác nhận?" : "Đóng"}</span>
              </button>
            )}
          </div>
        </div>

        {syncNotice && (
          <p className="motion-fade-up mt-2.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200">
            {syncNotice}
          </p>
        )}

        {settingsOpen && isHost && (
          <form
            onSubmit={handleSaveSettings}
            className="motion-fade-up mt-3 grid gap-3 border-t border-border pt-3 sm:grid-cols-4"
          >
            <input
              type="text"
              maxLength={120}
              value={settingsTitle}
              onChange={(e) => setSettingsTitle(e.target.value)}
              placeholder="Tên phòng"
              className="h-10 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
            />
            <select
              value={settingsPrivacy}
              onChange={(e) => setSettingsPrivacy(e.target.value as AdultRoomPrivacy)}
              className="h-10 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
            >
              <option value="PUBLIC">Công khai</option>
              <option value="FRIENDS">Bạn bè</option>
              <option value="INVITE_ONLY">Chỉ qua link</option>
            </select>
            <select
              value={settingsMode}
              onChange={(e) => setSettingsMode(e.target.value as AdultRoomControlMode)}
              className="h-10 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
            >
              <option value="host_only">Chỉ chủ phòng</option>
              <option value="everyone">Mọi người cùng điều khiển</option>
            </select>
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fg">
                <input
                  type="checkbox"
                  checked={settingsVoiceEnabled}
                  onChange={(e) => setSettingsVoiceEnabled(e.target.checked)}
                  className="size-4 accent-sky-500"
                />
                <span>Mic</span>
              </label>
              <button
                type="submit"
                disabled={savingSettings}
                className="h-10 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-4 text-xs font-bold text-white disabled:opacity-50"
              >
                {savingSettings ? "Đang lưu..." : "Lưu"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Thanh Voice chi hien khi chu phong da bat Voice (Item 11b) */}
      {Boolean(snapshot.voiceEnabled) && (
        <RoomVoiceBar
          voiceCapable
          voiceEnabled={Boolean(snapshot.voiceEnabled)}
          unlimitedMembers={false}
          maxVoiceSpeakers={snapshot.maxMembers || 5}
          isHost={isHost}
          vipActive={vipActive}
          isMod={isMod}
          selfVoiceMuted={Boolean(selfMember?.voiceMuted)}
          voiceBanExpiresAt={effectiveVoiceBanExpiresAt}
          voiceBanReason={voiceBanReason ?? null}
          selfMemberId={user?.id ?? null}
          members={mappedMembers}
          voice={voice}
          onToggleRoomVoiceEnabled={handleToggleRoomVoiceEnabled}
        />
      )}

      {/* Layout chinh kieu Anh 8: VideoPlayer + Cot Phong xem chung & Chat */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div
          className={`min-w-0 space-y-3 ${
            theater ? "xl:col-span-2" : ""
          }`}
        >
          <div className="overflow-hidden rounded-2xl border border-border bg-black">
            {streamUrl ? (
              <VideoPlayer
                key={playback?.video?.slug || snapshot.videoSlug || "room"}
                src={streamUrl}
                sourceKind={sourceKind}
                subtitles={[]}
                title={playback?.video?.title || snapshot.title}
                startAt={playerStartAt}
                onProgress={handlePlayerProgress}
                theater={theater}
                onToggleTheater={handleToggleTheater}
                poster={playback?.video?.posterUrl || playback?.video?.thumbUrl || null}
                chapters={[]}
                seekRequest={null}
                syncCommand={syncCommand}
                onSyncAction={handleSyncAction}
                getLastSentVersion={getLastSentVersion}
                canControlPlayback={canControl}
                isRoomHost={isHost}
                disablePreroll
                onUnplayable={handlePlayerUnplayable}
                onUserInteract={handleUserInteract}
                verticalMode={isVerticalVideo}
                onVideoDimensions={handleVideoDimensions}
              />
            ) : (
              <div className="grid aspect-video place-items-center text-xs text-muted">
                Đang chuẩn bị luồng phát video 18+ đồng bộ...
              </div>
            )}
          </div>

          <div className="motion-fade-up rounded-2xl border border-border bg-surface/80 p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-muted">
                {snapshot.maxMembers || 5} ghế trong phòng ({snapshot.memberCount}/{snapshot.maxMembers})
              </p>
              <button
                type="button"
                onClick={() => {
                  setInviteExtraError(null);
                  setInviteModalOpen(true);
                }}
                className="text-xs font-bold text-sky-400 hover:underline"
              >
                + Mời bạn
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              {Array.from({ length: Math.max(snapshot.maxMembers || 5, snapshot.members.length) }).map((_, idx) => {
                const member = snapshot.members[idx] ?? null;
                if (!member) {
                  return (
                    <div
                      key={`empty-${idx}`}
                      className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-canvas/40 p-3 text-center"
                    >
                      <span className="text-[11px] font-medium text-muted">Ghế #{idx + 1} trống</span>
                      <button
                        type="button"
                        onClick={() => {
                          setInviteExtraError(null);
                          setInviteModalOpen(true);
                        }}
                        className="text-[10px] font-bold text-sky-400 hover:underline"
                      >
                        + Mời bạn
                      </button>
                    </div>
                  );
                }

                const speaking = Boolean(voice.speakingMemberIds[member.userId]);
                const tierCls = resolveNameTierClass(member.nameTier);
                const memberBadge = member as typeof member & {
                  vipActive?: boolean;
                  communityRole?: string | null;
                };

                return (
                  <div
                    key={member.userId}
                    className={`relative flex flex-col items-center gap-1.5 rounded-xl border p-3 text-center transition ${
                      speaking
                        ? "border-sky-400 bg-sky-500/10"
                        : "border-border bg-canvas/70"
                    }`}
                  >
                    {speaking && (
                      <span
                        aria-hidden="true"
                        className="motion-speaking-ring pointer-events-none absolute -inset-0.5 rounded-xl border border-sky-400"
                      />
                    )}
                    <UserActionPopover
                      adultMode
                      userId={member.userId}
                      handle={member.handle}
                      displayName={member.displayName || "Thành viên"}
                      avatarUrl={member.avatarUrl}
                      vipActive={memberBadge.vipActive}
                      communityRole={memberBadge.communityRole}
                      roleLabel={member.host ? "Chủ phòng" : null}
                      isSelf={user?.id === member.userId}
                      triggerClassName="flex w-full flex-col items-center gap-1.5 rounded-xl text-center hover:opacity-90"
                    >
                      <AvatarWithFrame
                        src={member.avatarUrl}
                        alt={member.displayName}
                        fallbackText={member.displayName}
                        badge={resolveAvatarBadge({
                          vipActive: memberBadge.vipActive,
                          communityRole: memberBadge.communityRole,
                        })}
                        size="md"
                      />
                      <span className="min-w-0 w-full">
                        <span className={`block truncate text-xs font-bold ${tierCls || "text-fg"}`}>
                          {member.displayName || "Thành viên"}
                        </span>
                      </span>
                    </UserActionPopover>
                    {member.host && (
                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                        Chủ phòng
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Cot phai: Phong xem chung + Chat kieu Telegram */}
        <aside className="flex h-[540px] flex-col overflow-hidden rounded-2xl border border-border bg-surface/85 xl:h-[calc(100dvh-160px)] xl:min-h-[520px]">
          <div className="border-b border-border px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="size-4 text-sky-400" />
                <h2 className="text-sm font-bold text-fg">Phòng xem chung</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInviteExtraError(null);
                  setInviteModalOpen(true);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 text-[11px] font-bold text-sky-300 transition hover:bg-sky-500/25"
              >
                <UserPlus className="size-3" />
                <span>Mời</span>
              </button>
            </div>

            {snapshot.members.length > 0 && (
              <div className="no-scrollbar mt-2.5 flex items-center gap-2 overflow-x-auto pb-0.5">
                {snapshot.members.map((m) => {
                  const speaking = Boolean(voice.speakingMemberIds[m.userId]);
                  const memberBadge = m as typeof m & {
                    vipActive?: boolean;
                    communityRole?: string | null;
                  };
                  return (
                    <div
                      key={m.userId}
                      title={m.displayName}
                      className={`shrink-0 rounded-full p-0.5 ${
                        speaking ? "ring-2 ring-emerald-400" : ""
                      }`}
                    >
                      <AvatarWithFrame
                        src={m.avatarUrl}
                        alt={m.displayName}
                        fallbackText={m.displayName}
                        badge={resolveAvatarBadge({
                          vipActive: memberBadge.vipActive,
                          communityRole: memberBadge.communityRole,
                        })}
                        size="sm"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {chatMessages.length === 0 ? (
              <p className="py-12 text-center text-xs text-muted">
                Chưa có tin nhắn nào. Hãy gửi lời chào mọi người trong phòng!
              </p>
            ) : (
              chatMessages.map((msg) => {
                const mine = user?.id === msg.userId;
                const tierCls = resolveNameTierClass(msg.nameTier);
                const memberMeta = memberMetaById.get(msg.userId);
                const msgExtra = msg as typeof msg & {
                  vipActive?: boolean;
                  communityRole?: string | null;
                  avatarUrl?: string | null;
                };
                const avatarSrc = msgExtra.avatarUrl || memberMeta?.avatarUrl || null;
                const msgVip = msgExtra.vipActive ?? memberMeta?.vipActive;
                const msgRole = msgExtra.communityRole ?? memberMeta?.communityRole;
                const timeLabel = formatChatTime(msg.createdAt);
                return (
                  <div
                    key={String(msg.id)}
                    className={`motion-msg-in flex items-end gap-2 ${mine ? "justify-end" : "justify-start"}`}
                  >
                    {!mine && (
                      <div className="shrink-0">
                        <AvatarWithFrame
                          src={avatarSrc}
                          alt={msg.displayName}
                          fallbackText={msg.displayName}
                          badge={resolveAvatarBadge({
                            vipActive: msgVip,
                            communityRole: msgRole,
                          })}
                          size="sm"
                        />
                      </div>
                    )}
                    <div
                      className={`max-w-[82%] rounded-2xl border px-3 py-2 text-xs ${
                        mine
                          ? "rounded-br-sm border-sky-400/40 bg-sky-500/18 text-fg"
                          : "rounded-bl-sm border-border/80 bg-canvas/85 text-fg"
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <UserActionPopover
                          adultMode
                          userId={msg.userId}
                          handle={memberMeta?.handle}
                          displayName={msg.displayName}
                          avatarUrl={avatarSrc}
                          vipActive={msgVip}
                          communityRole={msgRole}
                          roleLabel={msg.host ? "Chủ phòng" : null}
                          isSelf={mine}
                          triggerClassName={`font-bold hover:underline ${tierCls || "text-fg"}`}
                        >
                          <span>{msg.displayName}</span>
                        </UserActionPopover>
                        {msg.host && (
                          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                            Chủ
                          </span>
                        )}
                        {timeLabel && (
                          <span className="ml-auto text-[10px] text-muted">{timeLabel}</span>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-fg/95">
                        {msg.body}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          <form onSubmit={handleSendChat} className="border-t border-border p-3">
            {chatError && <p className="mb-2 text-[11px] text-rose-400">{chatError}</p>}
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={500}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Nhắn tin cho cả phòng..."
                className="h-10 min-w-0 flex-1 rounded-full border border-border bg-canvas px-4 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              />
              <button
                type="submit"
                disabled={!chatInput.trim() || sendingChat}
                className="motion-btn inline-flex h-10 min-w-[44px] shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-3.5 text-white transition hover:brightness-110 disabled:opacity-50"
                aria-label="Gửi tin nhắn"
              >
                <Send className="size-4" />
              </button>
            </div>
          </form>
        </aside>
      </div>

      <AdultRoomSwitchVideoModal
        open={switchModalOpen}
        currentSlug={snapshot.videoSlug}
        busy={switchingVideo}
        onClose={() => setSwitchModalOpen(false)}
        onSelect={handleSwitchVideo}
      />

      <ShareModal
        open={inviteModalOpen}
        url={shareRoomUrl}
        title={snapshot.title}
        heading={`Mời bạn vào phòng #${roomCode}`}
        subtitle={`Phòng 18+ · ${snapshot.memberCount}/${snapshot.maxMembers} ghế`}
        shareText={`Cùng vào phòng #${roomCode} xem chung "${snapshot.title}" nhé: ${shareRoomUrl}`}
        onInviteFriend={handleInviteFriend}
        onClose={() => setInviteModalOpen(false)}
        extraActions={
          <div className="space-y-2">
            <form onSubmit={handleInviteByHandle} className="flex gap-2">
              <input
                type="text"
                value={inviteHandleInput}
                onChange={(e) => setInviteHandleInput(e.target.value)}
                placeholder="Mời nhanh theo @handle..."
                className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 text-xs text-fg outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={!inviteHandleInput.trim() || Boolean(inviteExtraBusy)}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-3 text-xs font-bold text-white disabled:opacity-50"
              >
                <Send className="size-3.5" />
                <span>{inviteExtraBusy === "handle" ? "..." : "Mời"}</span>
              </button>
            </form>
            <button
              type="button"
              disabled={Boolean(inviteExtraBusy)}
              onClick={() => void handlePostCommunityInvite()}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/10 text-xs font-bold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
            >
              <Sparkles className="size-3.5" />
              <span>
                {inviteExtraBusy === "community"
                  ? "Đang đăng..."
                  : "Gửi lời mời lên Chat Cộng đồng 18+"}
              </span>
            </button>
            {inviteExtraError && <p className="text-[11px] text-rose-400">{inviteExtraError}</p>}
          </div>
        }
      />
    </div>
  );
}
