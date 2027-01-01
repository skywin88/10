"use client";

import { rememberLastWatchRoom } from "@/lib/ad-inflow";
import { UserPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { PlacementSlot } from "@/components/ads/PlacementSlot";
import { RoomBannerBar } from "@/components/room/RoomBannerBar";
import { RoomChatPanel } from "@/components/room/RoomChatPanel";
import { RoomVoiceBar } from "@/components/room/RoomVoiceBar";
import { useRoomVoice } from "@/components/room/useRoomVoice";
import {
  RoomClosedView,
  RoomJoinGate,
  RoomKickedView,
  RoomRecommendedSection,
  RoomSwitchMovieModal,
  type PendingSwitchMovie,
} from "@/components/room/RoomModalsAndStates";
import { RoomMovieSearchModal } from "@/components/room/RoomMovieSearchModal";
import { useWatchRoomActions } from "@/components/room/useWatchRoomActions";
import {
  useWatchRoomEvents,
  type RoomAdminNoticeState,
  type SyncCommand,
} from "@/components/room/useWatchRoomEvents";
import { setWatchingActivity, useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { ShareModal, type ShareFriendTarget } from "@/components/ui/ShareModal";
import {
  DANMAKU_DURATION_MS,
  ModDanmakuBar,
  type DanmakuOverlayItem,
} from "@/components/watch/DanmakuOverlay";
import { MovieDescription } from "@/components/watch/MovieDescription";
import { WatchClient, type WatchRoomBridge } from "@/components/watch/WatchClient";
import { useProfile } from "@/lib/profile";
import {
  readRoomSession,
  sendRoomDanmaku,
  type RoomControlMode,
  type RoomDanmakuEvent,
  type RoomMember,
  type RoomPublicInfo,
  type RoomSessionData,
  type RoomSnapshot,
  type RoomVoiceSignalEvent,
} from "@/lib/room";
import { getRoomSyncBridge } from "@/lib/room-sync-engine";
import type { MovieDetail, MovieSummary } from "@/lib/types";

interface WatchRoomClientProps {
  roomId: string;
  initialPublicInfo: RoomPublicInfo;
  movie: MovieDetail;
  initialRelated?: MovieSummary[];
  children: ReactNode;
  cast?: ReactNode;
  related?: ReactNode;
}

const MAX_ACTIVE_DANMAKU = 40;
const EMPTY_MEMBERS: RoomMember[] = [];

const HOST_BG_THEME_VARS = {
  "--canvas": "rgba(6, 8, 14, 0.30)",
  "--surface": "rgba(13, 15, 22, 0.72)",
  "--surface-hover": "rgba(24, 28, 40, 0.80)",
  "--surface-strong": "rgba(30, 35, 48, 0.86)",
  "--border": "rgba(255, 255, 255, 0.14)",
  "--fg": "#f7f3ea",
  "--muted": "#b2aba0",
  "--chip": "rgba(255, 255, 255, 0.10)",
  "--chip-hover": "rgba(255, 255, 255, 0.18)",
} as CSSProperties;

/**
 * Giao dien phong xem chung: xac thuc mat khau (neu co), ket noi SSE dong bo
 * phat/tam dung/tua/chuyen tap theo thoi gian thuc, ke thua hinh nen chu phong, Danmaku va chat.
 */
export function WatchRoomClient({
  roomId,
  initialPublicInfo,
  movie,
  initialRelated,
  children,
  cast,
  related,
}: WatchRoomClientProps) {
  const { profile, update: updateProfile } = useProfile();
  const {
    loaded: viewerSessionLoaded,
    vipActive,
    communityRole,
    voiceBanExpiresAt: sessionVoiceBanExpiresAt,
    voiceBanReason: sessionVoiceBanReason,
  } = useViewerSession();
  const isMod = communityRole?.toLowerCase() === "mod";
  const [liveVoiceBan, setLiveVoiceBan] = useState<{
    expiresAt: string | null;
    reason: string | null;
  } | null>(null);
  const voiceSignalHandlerRef = useRef<((evt: RoomVoiceSignalEvent) => void) | null>(null);
  const voiceReconcileHandlerRef = useRef<(() => void) | null>(null);

  const [publicInfo, setPublicInfo] = useState<RoomPublicInfo>(initialPublicInfo);
  const [activeMovie, setActiveMovie] = useState<MovieDetail>(movie);
  const [activeRelated, setActiveRelated] = useState<MovieSummary[]>(initialRelated ?? []);
  // Khoi tao null tren SSR/render dau roi moi doc sessionStorage trong useEffect de tranh lech hydration khi F5.
  const [session, setSession] = useState<RoomSessionData | null>(null);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [roomExpired, setRoomExpired] = useState(false);
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const [kickedReason, setKickedReason] = useState<string | null>(null);
  const [selfMuted, setSelfMuted] = useState(false);
  const [adminNotice, setAdminNotice] = useState<RoomAdminNoticeState | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [syncCommand, setSyncCommand] = useState<SyncCommand | null>(null);
  const [initialStartAt, setInitialStartAt] = useState(0);
  const [isEmbedOnly, setIsEmbedOnly] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [chatInput, setChatInput] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [typingPeers, setTypingPeers] = useState<Record<string, { name: string; until: number }>>({});
  const lastTypingSentAtRef = useRef(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<RoomControlMode>(initialPublicInfo.controlMode);
  const [settingsPassword, setSettingsPassword] = useState("");
  const [settingsPublic, setSettingsPublic] = useState(Boolean(initialPublicInfo.isPublic));
  const [settingsVoiceEnabled, setSettingsVoiceEnabled] = useState(
    Boolean(initialPublicInfo.voiceEnabled),
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [copiedKind, setCopiedKind] = useState<"code" | "link" | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [switchingMovieKey, setSwitchingMovieKey] = useState<string | null>(null);
  const [pendingSwitchMovie, setPendingSwitchMovie] = useState<PendingSwitchMovie | null>(null);
  const [danmakuItems, setDanmakuItems] = useState<DanmakuOverlayItem[]>([]);
  const [danmakuEnabled, setDanmakuEnabled] = useState(true);
  const [failedHostBgUrl, setFailedHostBgUrl] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const danmakuTimersRef = useRef<number[]>([]);
  const danmakuLaneCounterRef = useRef(0);
  const sessionRef = useRef<RoomSessionData | null>(session);
  const activeMovieRef = useRef<MovieDetail>(movie);
  const movieSyncSeqRef = useRef(0);
  const clockOffsetRef = useRef(0);
  const autoJoinedRef = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const stored = readRoomSession(roomId);
      setSession(stored);
      setSessionHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [roomId]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    activeMovieRef.current = activeMovie;
  }, [activeMovie]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      for (const timer of danmakuTimersRef.current) {
        window.clearTimeout(timer);
      }
      danmakuTimersRef.current = [];
    };
  }, []);

  const handleIncomingDanmaku = useCallback((evt: RoomDanmakuEvent) => {
    const lane = danmakuLaneCounterRef.current++;
    const nextItem: DanmakuOverlayItem = {
      id: evt.id,
      text: evt.text,
      color: evt.color,
      senderName: evt.senderName,
      senderBadge: evt.senderBadge,
      createdAtMs: evt.createdAtMs,
      lane,
    };
    setDanmakuItems((prev) => {
      if (prev.some((item) => item.id === nextItem.id)) return prev;
      return [...prev, nextItem].slice(-MAX_ACTIVE_DANMAKU);
    });
    const timer = window.setTimeout(() => {
      setDanmakuItems((prev) => prev.filter((item) => item.id !== nextItem.id));
    }, DANMAKU_DURATION_MS + 600);
    danmakuTimersRef.current.push(timer);
  }, []);

  useEffect(() => {
    if (!isMod) return;
    let cancelled = false;
    async function syncConfig() {
      try {
        const res = await fetch("/api/community/config", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json().catch(() => null)) as {
          data?: { danmakuEnabled?: boolean };
        } | null;
        if (!cancelled && typeof json?.data?.danmakuEnabled === "boolean") {
          setDanmakuEnabled(json.data.danmakuEnabled);
        }
      } catch {
        // Giu trang thai mac dinh neu tam mat ket noi.
      }
    }
    void syncConfig();
    const onFocus = () => void syncConfig();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [isMod]);

  const flashNotice = useCallback((text: string) => {
    setSyncNotice(text);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setSyncNotice(null), 2600);
  }, []);

  const isOwner = Boolean(snapshot?.owner ?? publicInfo.owner);
  const isHost = Boolean(
    session && (snapshot ? snapshot.hostMemberId === session.memberId : session.host),
  );
  const canTogglePublic = Boolean(isHost || isOwner || isMod);
  const canDeleteRoom = Boolean(isOwner || isMod);
  const canModerateMembers = Boolean(isOwner || isMod);
  const voiceCapable = Boolean(snapshot?.voiceCapable ?? publicInfo.voiceCapable);
  const voiceEnabled = Boolean(snapshot?.voiceEnabled ?? publicInfo.voiceEnabled);
  const controlMode = snapshot?.controlMode ?? publicInfo.controlMode;
  const canControl = Boolean(session && (isHost || controlMode === "everyone"));

  const {
    syncRoomMovieDetail,
    commitJoin,
    handleSyncAction,
    handleSelectEpisode,
    handleLeave,
    handleDeleteRoom,
    handleJoinSubmit,
    handleSendChat,
    handleSendSticker,
    handleUploadChatGif,
    handleSaveSettings,
    handleSwitchRoomMovie,
    handleSelectSearchMovie,
    handleMuteMember,
    handleVoiceMuteMember,
    handleToggleRoomVoiceEnabled,
    handleKickMember,
  } = useWatchRoomActions({
    roomId,
    isHost,
    canControl,
    joining,
    displayName,
    passwordInput,
    profileName: profile.name,
    profileColor: profile.color,
    chatInput,
    sendingChat,
    selfMuted,
    settingsMode,
    settingsPassword,
    settingsPublic,
    settingsVoiceEnabled,
    canTogglePublic,
    canToggleVoice: voiceCapable,
    savingSettings,
    switchingMovieKey,
    sessionRef,
    activeMovieRef,
    movieSyncSeqRef,
    clockOffsetRef,
    updateProfile,
    setSession,
    setSnapshot,
    setPublicInfo,
    setActiveMovie,
    setActiveRelated,
    setInitialStartAt,
    setSettingsMode,
    setSettingsPassword,
    setSettingsPublic,
    setSettingsVoiceEnabled,
    setSettingsOpen,
    setSavingSettings,
    setJoining,
    setJoinError,
    setRoomExpired,
    setKickedReason,
    setSelfMuted,
    setChatInput,
    setSendingChat,
    setSearchModalOpen,
    setSwitchingMovieKey,
    setPendingSwitchMovie,
    flashNotice,
  });

  useEffect(() => {
    if (!sessionHydrated || !viewerSessionLoaded) return;
    const canBypassGate = !publicInfo.hasPassword || isOwner || isMod;
    if (session || !canBypassGate || autoJoinedRef.current || roomExpired || kickedReason) {
      return;
    }
    autoJoinedRef.current = true;
    void commitJoin((profile.name || "Khách").slice(0, 40), null);
  }, [sessionHydrated, viewerSessionLoaded, session, publicInfo.hasPassword, isOwner, isMod, roomExpired, kickedReason, profile.name, commitJoin]);

  const handleIncomingTyping = useCallback((memberId: string, name: string) => {
    setTypingPeers((prev) => ({
      ...prev,
      [memberId]: { name, until: Date.now() + 4_000 },
    }));
  }, []);

  useEffect(() => {
    const keys = Object.keys(typingPeers);
    if (keys.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingPeers((prev) => {
        let changed = false;
        const next: Record<string, { name: string; until: number }> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.until > now) next[k] = v;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [typingPeers]);

  const handleChatInputChange = useCallback(
    (nextVal: string) => {
      setChatInput(nextVal);
      if (!session || selfMuted || !nextVal.trim()) return;
      const now = Date.now();
      if (now - lastTypingSentAtRef.current < 1_500) return;
      lastTypingSentAtRef.current = now;
      void fetch(`/api/rooms/${encodeURIComponent(roomId)}/typing`, {
        method: "POST",
        headers: { "x-room-token": session.token },
      }).catch(() => undefined);
    },
    [roomId, selfMuted, session],
  );

  const typingNames = useMemo(
    () => Object.values(typingPeers).map((v) => v.name),
    [typingPeers],
  );

  const handleSelfVoiceBanChange = useCallback((expiresAt: string | null, reason: string | null) => {
    setLiveVoiceBan({ expiresAt, reason });
  }, []);

  useWatchRoomEvents({
    roomId,
    session,
    roomExpired,
    sessionRef,
    clockOffsetRef,
    setSession,
    setSnapshot,
    setPublicInfo,
    setInitialStartAt,
    setSettingsMode,
    setSettingsPublic,
    setSettingsVoiceEnabled,
    setSyncCommand,
    setJoinError,
    setRoomExpired,
    setClosedReason,
    setKickedReason,
    setSelfMuted,
    setAdminNotice,
    flashNotice,
    syncRoomMovieDetail,
    onDanmaku: handleIncomingDanmaku,
    onTyping: handleIncomingTyping,
    onVoiceSignalRef: voiceSignalHandlerRef,
    onVoiceReconcileRef: voiceReconcileHandlerRef,
    onSelfVoiceBanChange: handleSelfVoiceBanChange,
  });

  const selfMember = useMemo(
    () => (session ? snapshot?.members.find((m) => m.memberId === session.memberId) ?? null : null),
    [session, snapshot?.members],
  );
  const effectiveVoiceBanExpiresAt = liveVoiceBan
    ? liveVoiceBan.expiresAt
    : (selfMember?.voiceBanExpiresAt ?? sessionVoiceBanExpiresAt);
  const effectiveVoiceBanReason = liveVoiceBan ? liveVoiceBan.reason : sessionVoiceBanReason;

  const handleVoiceStateLocalChange = useCallback((memberId: string, voiceActive: boolean) => {
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            members: prev.members.map((m) => (m.memberId === memberId ? { ...m, voiceActive } : m)),
          }
        : prev,
    );
  }, []);

  const voice = useRoomVoice({
    roomId,
    session,
    voiceCapable,
    voiceEnabled,
    members: snapshot?.members ?? EMPTY_MEMBERS,
    selfVoiceMuted: Boolean(selfMember?.voiceMuted),
    selfVoiceBanExpiresAt: effectiveVoiceBanExpiresAt,
    onVoiceStateLocalChange: handleVoiceStateLocalChange,
    onNotice: flashNotice,
  });

  const getLastSentVersion = useCallback(
    () => getRoomSyncBridge(clockOffsetRef)?.getLastSentVersion() ?? 0,
    [],
  );

  const handleIncomingVoiceSignal = voice.handleIncomingSignal;
  const handleVoiceReconcile = voice.reconcilePeers;
  useEffect(() => {
    voiceSignalHandlerRef.current = handleIncomingVoiceSignal;
  }, [handleIncomingVoiceSignal]);
  useEffect(() => {
    voiceReconcileHandlerRef.current = handleVoiceReconcile;
  }, [handleVoiceReconcile]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [snapshot?.messages.length]);

  useEffect(() => {
    if (!session || roomExpired || kickedReason) {
      setWatchingActivity(null);
      return;
    }
    const isTv = activeMovie.provider === "tv" || activeMovie.provider === "meophim.com-tv";
    setWatchingActivity({
      title: activeMovie.name,
      episode: snapshot?.episodeName || (isTv ? "Trực tiếp" : undefined),
      kind: isTv ? "tv" : "room",
      slug: activeMovie.slug,
      provider: activeMovie.provider,
    });
    return () => setWatchingActivity(null);
  }, [session, roomExpired, kickedReason, activeMovie.name, activeMovie.slug, activeMovie.provider, snapshot?.episodeName]);

  const copyText = useCallback((kind: "code" | "link", value: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopiedKind(kind);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedKind(null);
        }, 1800);
      })
      .catch(() => undefined);
  }, []);

  const handleCopyCode = useCallback(() => copyText("code", roomId), [copyText, roomId]);
  const handleCopyLink = useCallback(() => {
    const link = typeof window !== "undefined" ? `${window.location.origin}/xem-chung/${roomId}` : roomId;
    copyText("link", link);
  }, [copyText, roomId]);
  const handleCloseSearchModal = useCallback(() => {
    if (!switchingMovieKey) setSearchModalOpen(false);
  }, [switchingMovieKey]);
  const handleOpenSearchModal = useCallback(() => setSearchModalOpen(true), []);
  const handleOpenInviteModal = useCallback(() => setInviteModalOpen(true), []);
  const handleCloseInviteModal = useCallback(() => setInviteModalOpen(false), []);
  const handleInviteFriendToRoom = useCallback(
    async (friend: ShareFriendTarget) => {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/invite`, {
        method: "POST",
        headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ targetUserId: friend.userId }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
      } | null;
      if (!res.ok || json?.success === false) {
        throw new Error(json?.message ?? "Không gửi được lời mời vào phòng này.");
      }
      flashNotice(`Đã gửi lời mời vào phòng tới ${friend.displayName}.`);
    },
    [roomId, flashNotice],
  );
  const handleToggleSettings = useCallback(() => setSettingsOpen((open) => !open), []);
  const handleDismissAdminNotice = useCallback(() => setAdminNotice(null), []);
  const handlePickRecommended = useCallback(
    (item: MovieSummary) => {
      if (!canControl) {
        flashNotice("Chỉ chủ phòng mới có quyền đổi phim.");
        return;
      }
      setPendingSwitchMovie({
        slug: item.slug,
        provider: item.provider,
        name: item.name,
        posterUrl: item.posterUrl ?? item.thumbUrl,
      });
    },
    [canControl, flashNotice],
  );
  const handleCancelSwitch = useCallback(() => setPendingSwitchMovie(null), []);
  const handleConfirmSwitch = useCallback(
    (target: PendingSwitchMovie) => {
      void handleSwitchRoomMovie(target);
    },
    [handleSwitchRoomMovie],
  );
  const handleRetryJoinAfterKick = useCallback(() => {
    setKickedReason(null);
    autoJoinedRef.current = false;
  }, []);

  useEffect(() => {
    if (!pendingSwitchMovie) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !switchingMovieKey) setPendingSwitchMovie(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingSwitchMovie, switchingMovieKey]);

  const activeServerIndex = snapshot?.serverIndex ?? publicInfo.serverIndex;
  const activeEpisodeIndex = snapshot?.episodeIndex ?? publicInfo.episodeIndex;
  const memberCount = snapshot?.members.length ?? publicInfo.memberCount;
  const maxMembers = snapshot?.maxMembers ?? publicInfo.maxMembers;
  const rawHostBgUrl = snapshot?.hostBgUrl?.trim() || null;
  const showHostBackdrop = Boolean(
    session && !roomExpired && !kickedReason && rawHostBgUrl && failedHostBgUrl !== rawHostBgUrl,
  );

  // Ghi de nen than body tam thoi khi phong co hinh nen tu chu phong, khoi phuc sach se khi roi phong.
  useEffect(() => {
    if (!showHostBackdrop) return;
    const prevBodyBg = document.body.style.backgroundColor;
    document.body.style.backgroundColor = "transparent";
    return () => {
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, [showHostBackdrop]);

  const roomVoiceBar = useMemo(
    () => (
      <RoomVoiceBar
        voiceCapable={voiceCapable}
        voiceEnabled={voiceEnabled}
        unlimitedMembers={Boolean(snapshot?.unlimitedMembers ?? publicInfo.unlimitedMembers)}
        maxVoiceSpeakers={snapshot?.maxVoiceSpeakers ?? 0}
        isHost={isHost}
        vipActive={vipActive}
        isMod={isMod}
        selfVoiceMuted={Boolean(selfMember?.voiceMuted)}
        voiceBanExpiresAt={effectiveVoiceBanExpiresAt}
        voiceBanReason={effectiveVoiceBanReason}
        selfMemberId={session?.memberId ?? null}
        members={snapshot?.members ?? EMPTY_MEMBERS}
        voice={voice}
        onToggleRoomVoiceEnabled={handleToggleRoomVoiceEnabled}
      />
    ),
    [
      voiceCapable, voiceEnabled, snapshot?.unlimitedMembers, publicInfo.unlimitedMembers,
      snapshot?.maxVoiceSpeakers, snapshot?.members, isHost, vipActive, isMod,
      selfMember?.voiceMuted, effectiveVoiceBanExpiresAt, effectiveVoiceBanReason,
      session?.memberId, voice, handleToggleRoomVoiceEnabled,
    ],
  );

  const handleToggleQuickVoice = useCallback(() => {
    void handleToggleRoomVoiceEnabled(!voiceEnabled);
  }, [handleToggleRoomVoiceEnabled, voiceEnabled]);

  const roomBanner = useMemo(
    () => (
      <>
        <RoomBannerBar
          roomId={roomId}
          movieTitle={activeMovie.name}
          moviePosterUrl={activeMovie.posterUrl ?? activeMovie.thumbUrl}
          episodeName={snapshot?.episodeName ?? null}
          hasPassword={snapshot?.hasPassword ?? publicInfo.hasPassword}
          isPublic={snapshot?.isPublic ?? publicInfo.isPublic}
          unlimitedMembers={Boolean(snapshot?.unlimitedMembers ?? publicInfo.unlimitedMembers)}
          voiceCapable={voiceCapable}
          voiceEnabled={voiceEnabled}
          controlMode={controlMode}
          canControl={canControl}
          isHost={isHost}
          canDeleteRoom={canDeleteRoom}
          memberCount={memberCount}
          maxMembers={maxMembers}
          copiedKind={copiedKind}
          settingsOpen={settingsOpen}
          settingsMode={settingsMode}
          settingsPassword={settingsPassword}
          settingsPublic={settingsPublic}
          settingsVoiceEnabled={settingsVoiceEnabled}
          savingSettings={savingSettings}
          isEmbedOnly={isEmbedOnly}
          syncNotice={syncNotice}
          adminNotice={adminNotice}
          onCopyCode={handleCopyCode}
          onCopyLink={handleCopyLink}
          onOpenInvite={handleOpenInviteModal}
          onToggleQuickVoice={isHost && voiceCapable ? handleToggleQuickVoice : undefined}
          onOpenSearch={handleOpenSearchModal}
          onToggleSettings={handleToggleSettings}
          onLeave={() => void handleLeave()}
          onDeleteRoom={() => void handleDeleteRoom()}
          onChangeSettingsMode={setSettingsMode}
          onChangeSettingsPassword={setSettingsPassword}
          onChangeSettingsPublic={setSettingsPublic}
          onChangeSettingsVoiceEnabled={setSettingsVoiceEnabled}
          onSaveSettings={(clear) => void handleSaveSettings(clear)}
          onDismissAdminNotice={handleDismissAdminNotice}
        />
        {voiceCapable && voiceEnabled && roomVoiceBar}
      </>
    ),
    [
      roomId, activeMovie.name, activeMovie.posterUrl, activeMovie.thumbUrl, snapshot?.episodeName,
      snapshot?.hasPassword, snapshot?.isPublic, snapshot?.unlimitedMembers,
      publicInfo.hasPassword, publicInfo.isPublic, publicInfo.unlimitedMembers,
      voiceCapable, voiceEnabled, roomVoiceBar,
      controlMode, canControl, isHost, canDeleteRoom,
      memberCount, maxMembers, copiedKind, settingsOpen, settingsMode, settingsPassword,
      settingsPublic, settingsVoiceEnabled, savingSettings, isEmbedOnly, syncNotice, adminNotice,
      handleCopyCode, handleCopyLink, handleOpenInviteModal, handleToggleQuickVoice,
      handleOpenSearchModal, handleToggleSettings,
      handleLeave, handleDeleteRoom, handleSaveSettings, handleDismissAdminNotice,
    ],
  );

  // Tach memo RoomChatPanel khoi voice.micLevel de khi dang noi khong re-render danh sach tin nhan.
  const roomChatPanel = useMemo(
    () => (
      <RoomChatPanel
        roomId={roomId}
        snapshot={snapshot}
        fallbackMemberCount={publicInfo.memberCount}
        fallbackMaxMembers={publicInfo.maxMembers}
        unlimitedMembers={Boolean(snapshot?.unlimitedMembers ?? publicInfo.unlimitedMembers)}
        vipActive={vipActive}
        isMod={isMod}
        canModerateMembers={canModerateMembers}
        currentMemberId={session?.memberId ?? null}
        selfMuted={selfMuted}
        chatInput={chatInput}
        sendingChat={sendingChat}
        chatEndRef={chatEndRef}
        onChangeChatInput={handleChatInputChange}
        onSendChat={handleSendChat}
        onSendSticker={handleSendSticker}
        onUploadGif={handleUploadChatGif}
        onMuteMember={handleMuteMember}
        onVoiceMuteMember={handleVoiceMuteMember}
        speakingMemberIds={voice.speakingMemberIds}
        typingNames={typingNames}
        onKickMember={handleKickMember}
      />
    ),
    [
      roomId, snapshot, publicInfo.memberCount, publicInfo.maxMembers, publicInfo.unlimitedMembers,
      vipActive, isMod, canModerateMembers, session?.memberId, selfMuted, chatInput, sendingChat,
      handleChatInputChange, handleSendChat, handleSendSticker, handleUploadChatGif, handleMuteMember,
      handleVoiceMuteMember, voice.speakingMemberIds, typingNames, handleKickMember,
    ],
  );

  const roomPanel = useMemo(
    () => (
      <>
        <PlacementSlot placement="watch_17" className="mb-2" />
        <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-border bg-surface/85 px-3.5 py-2.5 backdrop-blur-md">
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-fg">
              Mời thêm bạn vào xem chung
            </p>
            <p className="truncate text-[11px] text-muted">
              Gửi lời mời trực tiếp tới bạn bè trên web hoặc chép link
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenInviteModal}
            className="motion-btn inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-brand px-3 text-[11px] font-bold text-brand-fg transition hover:brightness-110"
          >
            <UserPlus className="size-3.5" />
            <span>Mời</span>
          </button>
        </div>
        {roomChatPanel}
        <PlacementSlot placement="watch_18" className="mt-2" />
      </>
    ),
    [handleOpenInviteModal, roomChatPanel],
  );

  const roomDanmakuBar = useMemo(() => {
    if (!isMod || !danmakuEnabled) return null;
    return (
      <ModDanmakuBar
        className="mt-3"
        title="Danmaku phòng này (Mod)"
        subtitle="Chỉ hiển thị trong phòng xem chung hiện tại"
        onSend={async ({ text, color }) => {
          await sendRoomDanmaku(roomId, { text, color });
        }}
      />
    );
  }, [isMod, danmakuEnabled, roomId]);

  const roomRecommended = useMemo(
    () => (
      <RoomRecommendedSection
        movies={activeRelated}
        canControl={canControl}
        onPickMovie={handlePickRecommended}
      />
    ),
    [activeRelated, canControl, handlePickRecommended],
  );

  const roomMode = useMemo<WatchRoomBridge>(
    () => ({
      roomId,
      serverIndex: activeServerIndex,
      episodeIndex: activeEpisodeIndex,
      canControl,
      isHost,
      initialStartAt,
      syncCommand,
      onSyncAction: handleSyncAction,
      getLastSentVersion,
      onSelectEpisode: handleSelectEpisode,
      roomBanner,
      roomPanel,
      roomDanmakuBar,
      roomRecommended,
      danmakuItems,
      danmakuEnabled,
      onPlaybackModeChange: setIsEmbedOnly,
      onUserInteract: voice.unlockAudio,
    }),
    [
      roomId, activeServerIndex, activeEpisodeIndex, canControl, isHost, initialStartAt,
      syncCommand, handleSyncAction, getLastSentVersion, handleSelectEpisode, roomBanner, roomPanel,
      roomDanmakuBar, roomRecommended, danmakuItems, danmakuEnabled, voice.unlockAudio,
    ],
  );

  useEffect(() => {
    if (roomId) rememberLastWatchRoom(`/xem-chung/${roomId}`);
  }, [roomId]);

  if (roomExpired) {
    return <RoomClosedView roomId={roomId} reason={closedReason} />;
  }

  if (kickedReason) {
    return (
      <RoomKickedView
        roomId={roomId}
        reason={kickedReason}
        onRetryJoin={handleRetryJoinAfterKick}
      />
    );
  }

  if (!session) {
    return (
      <RoomJoinGate
        roomId={roomId}
        movieName={publicInfo.movieName}
        hasPassword={publicInfo.hasPassword}
        displayName={displayName}
        defaultNamePlaceholder={profile.name || "Khách"}
        passwordInput={passwordInput}
        joining={joining}
        joinError={joinError}
        onChangeDisplayName={setDisplayName}
        onChangePassword={setPasswordInput}
        onSubmit={handleJoinSubmit}
      />
    );
  }

  return (
    <div
      style={showHostBackdrop ? HOST_BG_THEME_VARS : undefined}
      onPointerDownCapture={voice.unlockAudio}
      className="relative text-fg"
    >
      {showHostBackdrop && rawHostBgUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-[5] h-[100lvh] w-screen overflow-hidden bg-[#040508] select-none"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={rawHostBgUrl}
            alt=""
            onError={() => setFailedHostBgUrl(rawHostBgUrl)}
            className="size-full object-cover object-center opacity-85 brightness-110 contrast-[1.03] saturate-[1.08]"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(4, 5, 8, 0.24) 0%, rgba(4, 5, 8, 0.38) 55%, rgba(4, 5, 8, 0.58) 100%)",
            }}
          />
        </div>
      )}

      <WatchClient
        key={`${activeMovie.provider}:${activeMovie.slug}`}
        movie={activeMovie}
        cast={cast}
        related={related}
        roomMode={roomMode}
      >
        {activeMovie.slug === movie.slug && activeMovie.provider === movie.provider ? (
          children
        ) : (
          <MovieDescription movie={activeMovie} />
        )}
      </WatchClient>

      <RoomMovieSearchModal
        open={searchModalOpen}
        switchingKey={switchingMovieKey}
        onClose={handleCloseSearchModal}
        onSelect={handleSelectSearchMovie}
      />

      <RoomSwitchMovieModal
        pendingMovie={pendingSwitchMovie}
        switchingKey={switchingMovieKey}
        onCancel={handleCancelSwitch}
        onConfirm={handleConfirmSwitch}
      />

      <ShareModal
        open={inviteModalOpen}
        url={
          inviteModalOpen && typeof window !== "undefined"
            ? `${window.location.origin}/xem-chung/${encodeURIComponent(roomId)}`
            : `/xem-chung/${encodeURIComponent(roomId)}`
        }
        title={activeMovie.name}
        heading={`Mời bạn vào phòng #${roomId}`}
        subtitle={`Đang xem: ${activeMovie.name}`}
        shareText={
          typeof window !== "undefined"
            ? `Cùng vào phòng #${roomId} xem chung "${activeMovie.name}" nhé: ${window.location.origin}/xem-chung/${encodeURIComponent(roomId)}`
            : undefined
        }
        onInviteFriend={handleInviteFriendToRoom}
        onClose={handleCloseInviteModal}
      />
    </div>
  );
}
