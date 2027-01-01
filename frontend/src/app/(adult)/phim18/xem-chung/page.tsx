"use client";

import {
  Globe,
  Lock,
  Mic,
  MicOff,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { AdultRoomVideoPicker } from "@/components/adult/AdultRoomVideoPicker";
import { useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { ThinWatchTogetherIcon } from "@/components/ui/icons";
import {
  AdultApiError,
  closeAdultWatchRoom,
  createAdultWatchRoom,
  getAdultPublicConfig,
  inviteToAdultRoom,
  listAdultCatalog,
  listAdultWatchRooms,
} from "@/lib/adult-api";
import type {
  AdultRoomControlMode,
  AdultRoomPrivacy,
  AdultRoomSnapshot,
  AdultVideoItem,
} from "@/lib/adult-types";

const PRIVACY_OPTIONS: Array<{ value: AdultRoomPrivacy; label: string }> = [
  { value: "PUBLIC", label: "Công khai (ai cũng thấy)" },
  { value: "FRIENDS", label: "Bạn bè" },
  { value: "INVITE_ONLY", label: "Riêng tư (chỉ vào qua mã / lời mời)" },
];

function privacyLabel(privacy: AdultRoomPrivacy | string): string {
  if (privacy === "FRIENDS") return "Bạn bè";
  if (privacy === "INVITE_ONLY") return "Chỉ qua link";
  return "Công khai";
}

function AdultWatchRoomsLobbyContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectVideoParam = (searchParams.get("video") ?? "").trim();
  const rawInviteParam = (searchParams.get("invite") ?? "").trim();
  const preselectedOnceRef = useRef(false);
  const { user, vipActive, communityRole } = useViewerSession();
  const isMod = communityRole?.toLowerCase() === "mod";

  const [maxMembers, setMaxMembers] = useState(5);
  const [inviteDismissed, setInviteDismissed] = useState(false);
  const [invitingRoomCode, setInvitingRoomCode] = useState<string | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState<{
    roomCode: string;
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const inviteTargetId = inviteDismissed ? "" : rawInviteParam;

  const [rooms, setRooms] = useState<AdultRoomSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Cot trai: tham gia bang ma phong
  const [joinCode, setJoinCode] = useState("");

  // Cot phai: video spotlight va tao phong
  const [firstVideo, setFirstVideo] = useState<AdultVideoItem | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<AdultVideoItem | null>(null);

  const [title, setTitle] = useState("");
  const [privacy, setPrivacy] = useState<AdultRoomPrivacy>("PUBLIC");
  const [controlMode, setControlMode] = useState<AdultRoomControlMode>("host_only");
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [armedCloseCode, setArmedCloseCode] = useState<string | null>(null);
  const [closingCode, setClosingCode] = useState<string | null>(null);

  const loadRooms = useCallback(async () => {
    await Promise.resolve();
    try {
      const list = await listAdultWatchRooms();
      setRooms(list);
      setError(null);
    } catch (err) {
      setError(err instanceof AdultApiError ? err.message : "Không tải được danh sách phòng.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadRooms());
  }, [loadRooms]);

  useEffect(() => {
    let cancelled = false;
    void getAdultPublicConfig()
      .then((cfg) => {
        if (cancelled) return;
        const raw = Number(cfg.roomsMaxMembers);
        if (Number.isFinite(raw) && raw >= 2) {
          setMaxMembers(Math.min(10, Math.round(raw)));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const sendRoomInvite = useCallback(
    async (roomCode: string): Promise<boolean> => {
      if (!inviteTargetId) return false;
      setInvitingRoomCode(roomCode);
      setInviteFeedback(null);
      try {
        await inviteToAdultRoom(roomCode, { targetUserId: inviteTargetId });
        setInviteFeedback({
          roomCode,
          kind: "ok",
          text: `Đã gửi lời mời xem chung vào phòng #${roomCode}.`,
        });
        return true;
      } catch (err) {
        setInviteFeedback({
          roomCode,
          kind: "err",
          text:
            err instanceof AdultApiError
              ? err.message
              : "Không gửi được lời mời vào phòng này.",
        });
        return false;
      } finally {
        setInvitingRoomCode(null);
      }
    },
    [inviteTargetId],
  );

  useEffect(() => {
    if (!preselectVideoParam || preselectedOnceRef.current) return;
    let cancelled = false;
    void listAdultCatalog({
      type: "ALL",
      q: preselectVideoParam,
      sort: "latest",
      page: 1,
      size: 12,
    })
      .then((res) => {
        if (cancelled || preselectedOnceRef.current) return;
        const found = res.items.find(
          (item) => item.slug === preselectVideoParam || String(item.id) === preselectVideoParam,
        );
        if (found) {
          preselectedOnceRef.current = true;
          setSelectedVideo(found);
          setTitle((prev) => prev.trim() || found.title);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [preselectVideoParam]);

  const handleJoinByCode = (event: FormEvent) => {
    event.preventDefault();
    const clean = joinCode.trim().toUpperCase();
    if (!clean) return;
    router.push(`/phim18/xem-chung/${encodeURIComponent(clean)}`);
  };

  const handleCreateRoom = async (event?: FormEvent) => {
    event?.preventDefault();
    if (creating) return;
    if (!selectedVideo) {
      setCreateError("Vui lòng chọn video VuaPhimX trước khi mở phòng.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createAdultWatchRoom({
        videoId: selectedVideo.id,
        videoSlug: selectedVideo.slug,
        title: title.trim() || selectedVideo.title,
        privacy,
        maxMembers,
        controlMode,
        voiceEnabled,
      });
      if (inviteTargetId) {
        await sendRoomInvite(created.roomCode).catch(() => false);
      }
      router.push(`/phim18/xem-chung/${encodeURIComponent(created.roomCode)}`);
    } catch (err) {
      setCreateError(err instanceof AdultApiError ? err.message : "Không tạo được phòng.");
    } finally {
      setCreating(false);
    }
  };

  const handleCloseRoom = async (code: string) => {
    if (armedCloseCode !== code) {
      setArmedCloseCode(code);
      return;
    }
    setArmedCloseCode(null);
    setClosingCode(code);
    try {
      await closeAdultWatchRoom(code);
      await loadRooms();
    } catch (err) {
      setError(err instanceof AdultApiError ? err.message : "Không đóng được phòng.");
    } finally {
      setClosingCode(null);
    }
  };

  const spotlight = selectedVideo ?? firstVideo ?? null;

  return (
    <div className="mx-auto w-full max-w-[1380px] min-w-0 overflow-x-clip pb-12">
      {inviteTargetId && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-400/45 bg-sky-500/10 px-4 py-3 text-xs text-fg"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Send className="size-4 shrink-0 text-sky-400" />
            <span className="font-medium">
              Đang mời thành viên vào xem chung 18+ — tạo phòng mới hoặc mời trực tiếp vào phòng hiện có
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setInviteDismissed(true);
              setInviteFeedback(null);
            }}
            aria-label="Đóng thông báo mời xem chung"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-surface/80 px-2.5 text-[11px] font-semibold text-muted transition hover:text-fg"
          >
            <X className="size-3.5" />
            <span>Đóng</span>
          </button>
        </div>
      )}

      {inviteFeedback && (
        <p
          role={inviteFeedback.kind === "err" ? "alert" : "status"}
          className={`mb-4 rounded-xl border px-3.5 py-2 text-xs ${
            inviteFeedback.kind === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/40 bg-rose-500/10 text-rose-300"
          }`}
        >
          {inviteFeedback.text}
        </p>
      )}

      {/* Bo cuc 2 cot kieu Anh 1: cot trai 280px, cot phai rong rai tim/loc video vo han */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* Cot trai: Nhap ID + tier + danh sach phong dang mo */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-2xl border border-border bg-surface/85 p-4 backdrop-blur-md">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-sky-400/35 bg-sky-500/15 text-sky-400">
                <ThinWatchTogetherIcon width={20} height={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-bold text-fg">Xem chung VuaPhimX</h1>
                <p className="truncate text-[11px] text-muted">Tối đa {maxMembers} ghế · Voice WebRTC</p>
              </div>
            </div>

            {isMod ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-violet-400/45 bg-violet-500/12 px-3 py-2 text-[11px] text-fg">
                <span className="shrink-0 rounded bg-violet-600/90 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-white">
                  MOD
                </span>
                <span>Điều phối viên: quản lý &amp; Voice {maxMembers} ghế</span>
              </div>
            ) : vipActive ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/12 px-3 py-2 text-[11px] text-fg">
                <span className="shrink-0 rounded bg-sky-600 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-white">
                  VIP
                </span>
                <span>SuperVIP: tối đa {maxMembers} người &amp; Voice chat</span>
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3 py-2 text-[11px] text-fg">
                <ShieldCheck className="size-3.5 shrink-0 text-sky-400" />
                <span>Phòng 18+: tối đa {maxMembers} ghế · chỉ âm thanh</span>
              </div>
            )}

            <form onSubmit={handleJoinByCode} className="mt-3.5 border-t border-border/70 pt-3.5">
              <label htmlFor="adult-lobby-code" className="block text-xs font-bold text-fg">
                Vào phòng bằng mã ID
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="adult-lobby-code"
                  type="text"
                  maxLength={12}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="Nhập mã phòng..."
                  className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-canvas/80 px-3 text-sm font-semibold uppercase tracking-wider text-fg outline-none transition placeholder:font-normal placeholder:normal-case placeholder:tracking-normal focus:border-sky-400"
                />
                <button
                  type="submit"
                  disabled={!joinCode.trim()}
                  className="h-10 shrink-0 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-3.5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  Vào phòng
                </button>
              </div>
            </form>
          </div>

          <section className="rounded-2xl border border-border bg-surface/85 backdrop-blur-md">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="motion-pulse-live size-2 shrink-0 rounded-full bg-emerald-400" />
                <h2 className="truncate text-sm font-bold text-fg">Phòng đang mở</h2>
                <span className="shrink-0 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                  {rooms.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void loadRooms()}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border bg-canvas px-2.5 text-[11px] font-semibold text-fg transition hover:border-sky-400/50"
              >
                <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
                <span>Làm mới</span>
              </button>
            </div>

            <div className="max-h-[500px] space-y-2.5 overflow-y-auto p-3">
              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {error}
                </div>
              )}

              {loading ? (
                <div className="space-y-2">
                  <div className="h-24 animate-pulse rounded-xl bg-canvas/70" />
                  <div className="h-24 animate-pulse rounded-xl bg-canvas/70" />
                </div>
              ) : rooms.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-xs text-muted">
                  Chưa có phòng công khai nào. Chọn video bên phải để mở phòng {maxMembers} ghế mới!
                </p>
              ) : (
                rooms.map((room) => {
                  const canClose = isMod || (user?.id && user.id === room.hostUserId);
                  const isArmed = armedCloseCode === room.roomCode;
                  return (
                    <article
                      key={room.roomCode}
                      className="space-y-2 rounded-xl border border-border bg-canvas/70 p-3 transition hover:border-sky-400/45"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                            <span className="size-1.5 rounded-full bg-emerald-400" />
                            Trực tiếp
                          </span>
                          <span className="rounded border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-extrabold tracking-wider text-sky-300">
                            #{room.roomCode}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted">
                          {room.privacy === "PUBLIC" ? (
                            <Globe className="size-3 text-emerald-400" />
                          ) : (
                            <Lock className="size-3 text-amber-400" />
                          )}
                          {privacyLabel(room.privacy)}
                        </span>
                      </div>

                      <h3 className="line-clamp-2 text-xs font-bold text-fg">{room.title}</h3>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted">
                        <span className="inline-flex items-center gap-1 text-fg">
                          <Users className="size-3 text-sky-400" />
                          {room.memberCount}/{room.maxMembers}
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          {room.voiceEnabled ? (
                            <Mic className="size-3 text-emerald-400" />
                          ) : (
                            <MicOff className="size-3 text-muted" />
                          )}
                          {room.voiceEnabled ? "Mic bật" : "Mic tắt"}
                        </span>
                        <span>·</span>
                        <span>{room.controlMode === "everyone" ? "Chung" : "Chủ phòng"}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/phim18/xem-chung/${encodeURIComponent(room.roomCode)}`}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-gradient-to-r from-sky-500 to-blue-600 px-3 text-[11px] font-bold text-white transition hover:brightness-110"
                        >
                          <Play className="size-3 fill-current" />
                          <span>Vào phòng</span>
                        </Link>
                        {inviteTargetId && (
                          <button
                            type="button"
                            disabled={invitingRoomCode === room.roomCode}
                            onClick={() => void sendRoomInvite(room.roomCode)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 text-[11px] font-bold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50"
                          >
                            <Send className="size-3" />
                            <span>{invitingRoomCode === room.roomCode ? "..." : "Mời"}</span>
                          </button>
                        )}
                        {canClose && (
                          <button
                            type="button"
                            disabled={closingCode === room.roomCode}
                            onClick={() => void handleCloseRoom(room.roomCode)}
                            aria-label={isArmed ? "Xác nhận đóng phòng" : "Đóng phòng"}
                            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition ${
                              isArmed
                                ? "border-rose-500 bg-rose-600 text-white"
                                : "border-border bg-surface text-rose-300 hover:border-rose-500/50"
                            }`}
                          >
                            <Trash2 className="size-3" />
                            {isArmed && <span>OK?</span>}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </aside>

        {/* Cot phai: Loc loai + the loai + Spotlight / Form tao phong + Luoi video cuon vo han */}
        <main className="min-w-0">
          <AdultRoomVideoPicker
            selectedSlug={selectedVideo?.slug ?? null}
            actionLabel="Tạo phòng"
            selectedLabel="Đã chọn"
            onFirstItemLoaded={setFirstVideo}
            onSelect={(item) => {
              setSelectedVideo(item);
              setCreateError(null);
              setTitle(item.title);
            }}
            beforeGridSlot={
              spotlight ? (
                <section className="relative overflow-hidden rounded-2xl border border-sky-400/35 bg-surface">
                  <div className="absolute inset-0">
                    {(spotlight.thumbUrl || spotlight.posterUrl) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={spotlight.thumbUrl || spotlight.posterUrl}
                        alt=""
                        aria-hidden="true"
                        className="h-full w-full object-cover opacity-30 blur-[2px]"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-r from-canvas via-canvas/90 to-canvas/50" />
                  </div>

                  <div className="relative p-4 sm:p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                      <div className="aspect-video w-full shrink-0 overflow-hidden rounded-xl border border-border bg-black/60 sm:w-52">
                        {spotlight.thumbUrl || spotlight.posterUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={spotlight.thumbUrl || spotlight.posterUrl}
                            alt={spotlight.title}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="grid h-full w-full place-items-center text-muted">
                            <Play className="size-6" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                            {selectedVideo ? "Đã chọn tạo phòng" : "Đề xuất mở phòng"}
                          </span>
                          {selectedVideo && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedVideo(null);
                                setTitle("");
                              }}
                              className="text-[11px] font-semibold text-muted hover:text-fg"
                            >
                              Bỏ chọn
                            </button>
                          )}
                        </div>

                        <h2 className="line-clamp-2 text-lg font-extrabold text-fg sm:text-xl">
                          {spotlight.title}
                        </h2>
                        <p className="text-[11px] text-muted">
                          {(spotlight.viewCount ?? 0).toLocaleString("vi-VN")} lượt xem
                        </p>

                        {!selectedVideo ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedVideo(spotlight);
                              setCreateError(null);
                              if (!title.trim()) setTitle(spotlight.title);
                            }}
                            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/25 transition hover:brightness-110"
                          >
                            <Plus className="size-4" />
                            <span>Tạo phòng xem chung</span>
                          </button>
                        ) : (
                          <form onSubmit={handleCreateRoom} className="space-y-2.5 pt-1">
                            <input
                              type="text"
                              maxLength={120}
                              value={title}
                              onChange={(e) => setTitle(e.target.value)}
                              placeholder="Tên phòng (tuỳ chọn)"
                              className="h-9 w-full rounded-xl border border-border bg-canvas/85 px-3 text-xs text-fg outline-none focus:border-sky-400"
                            />

                            <div className="grid gap-2 sm:grid-cols-2">
                              <select
                                value={privacy}
                                onChange={(e) => setPrivacy(e.target.value as AdultRoomPrivacy)}
                                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/85 px-3 text-xs text-fg outline-none focus:border-sky-400"
                              >
                                {PRIVACY_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>

                              <select
                                value={controlMode}
                                onChange={(e) => setControlMode(e.target.value as AdultRoomControlMode)}
                                className="h-9 min-w-0 max-w-full rounded-xl border border-border bg-canvas/85 px-3 text-xs text-fg outline-none focus:border-sky-400"
                              >
                                <option value="host_only">Chỉ chủ phòng điều khiển</option>
                                <option value="everyone">Mọi người cùng điều khiển</option>
                              </select>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-fg">
                                <input
                                  type="checkbox"
                                  checked={voiceEnabled}
                                  onChange={(e) => setVoiceEnabled(e.target.checked)}
                                  className="size-4 accent-sky-500"
                                />
                                <span>Bật Voice chat mic WebRTC</span>
                              </label>

                              <button
                                type="submit"
                                disabled={creating}
                                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white shadow-sm shadow-blue-600/25 transition hover:brightness-110 disabled:opacity-50"
                              >
                                <Plus className="size-4" />
                                <span>{creating ? "Đang mở phòng..." : "Mở phòng ngay"}</span>
                              </button>
                            </div>
                          </form>
                        )}

                        {createError && (
                          <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                            {createError}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </section>
              ) : null
            }
          />
        </main>
      </div>
    </div>
  );
}

export default function AdultWatchRoomsLobbyPage() {
  return (
    <Suspense fallback={<div className="mx-auto h-64 w-full max-w-[1380px] animate-pulse rounded-2xl bg-surface" />}>
      <AdultWatchRoomsLobbyContent />
    </Suspense>
  );
}
