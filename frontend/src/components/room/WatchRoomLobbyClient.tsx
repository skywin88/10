"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { Play, RefreshCw, Send, Users, X } from "lucide-react";

import { useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { CreateRoomModal } from "@/components/room/CreateRoomModal";
import { RoomMovieCatalogPicker } from "@/components/room/RoomMovieCatalogPicker";
import { Thumb } from "@/components/movie/Thumb";
import type { RoomSearchMovie } from "@/components/room/useRoomMovieSearch";
import { ThinWatchTogetherIcon, TrashIcon } from "@/components/ui/icons";
import { getBestMovieImage, getFallbackMovieImage } from "@/lib/format";
import {
  deleteWatchRoom,
  fetchWatchRoomInfo,
  listLobbyRooms,
  type RoomPublicInfo,
} from "@/lib/room";
import type { MovieSummary, Top10PublicResponse } from "@/lib/types";

function movieSummaryToSearchMovie(m: MovieSummary): RoomSearchMovie {
  return {
    slug: m.slug,
    name: m.name,
    originName: m.originName,
    year: m.year,
    quality: m.quality,
    episodeCurrent: m.episodeCurrent,
    thumbUrl: m.thumbUrl,
    posterUrl: m.posterUrl,
    provider: m.provider,
  };
}

/**
 * Sanh chinh cua tinh nang Xem chung (/xem-chung), bo cuc 2 cot kieu Anh 7:
 * - Cot trai: Nhap ID vao phong + danh sach Phong dang mo co cham xanh Truc tiep
 * - Cot phai: Bo loc & tim kiem + Spotlight noi bat + luoi phim chon mo phong nhanh
 */
export function WatchRoomLobbyClient() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1380px] px-4 pb-[calc(6rem+env(safe-area-inset-bottom)+var(--ad-safe-bottom,0px))] pt-6 sm:px-8 md:pb-16">
          <div className="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
            <div className="skeleton h-96 rounded-2xl" />
            <div className="skeleton h-96 rounded-2xl" />
          </div>
        </div>
      }
    >
      <WatchRoomLobbyContent />
    </Suspense>
  );
}

function WatchRoomLobbyContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { vipActive, communityRole } = useViewerSession();
  const isMod = communityRole?.toLowerCase() === "mod";
  const rawInviteId = searchParams.get("invite")?.trim() ?? "";

  const [inviteDismissed, setInviteDismissed] = useState(false);
  const [invitingRoomId, setInvitingRoomId] = useState<string | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState<{
    roomId: string;
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const inviteTargetId = inviteDismissed ? "" : rawInviteId;

  const [roomCode, setRoomCode] = useState("");
  const [checkingCode, setCheckingCode] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [lobbyRooms, setLobbyRooms] = useState<RoomPublicInfo[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [deletingRoomId, setDeletingRoomId] = useState<string | null>(null);

  const [featuredMovies, setFeaturedMovies] = useState<MovieSummary[]>([]);
  const [loadingFeatured, setLoadingFeatured] = useState(true);

  const [selectedMovie, setSelectedMovie] = useState<RoomSearchMovie | null>(null);

  const loadLobbyRooms = useCallback(async () => {
    setLoadingRooms(true);
    setRoomsError(null);
    try {
      const list = await listLobbyRooms();
      setLobbyRooms(list);
    } catch (err) {
      setRoomsError(err instanceof Error ? err.message : "Không tải được danh sách phòng.");
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    listLobbyRooms()
      .then((list) => {
        if (!cancelled) {
          setLobbyRooms(list);
          setRoomsError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRoomsError(err instanceof Error ? err.message : "Không tải được danh sách phòng.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingRooms(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/public/top10", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: Top10PublicResponse } | null) => {
        if (cancelled) return;
        const items = json?.data?.items;
        if (Array.isArray(items) && items.length > 0) {
          setFeaturedMovies(
            items
              .map((it) => it.movie)
              .filter((m): m is MovieSummary => Boolean(m && m.slug && m.name)),
          );
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingFeatured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sendRoomInvite = useCallback(
    async (roomId: string): Promise<boolean> => {
      if (!inviteTargetId) return false;
      setInvitingRoomId(roomId);
      setInviteFeedback(null);
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/invite`, {
          method: "POST",
          headers: { "content-type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ targetUserId: inviteTargetId }),
        });
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          message?: string;
        } | null;
        if (!res.ok || json?.success === false) {
          setInviteFeedback({
            roomId,
            kind: "err",
            text: json?.message ?? "Không gửi được lời mời vào phòng này.",
          });
          return false;
        }
        setInviteFeedback({
          roomId,
          kind: "ok",
          text: `Đã gửi lời mời xem chung vào phòng #${roomId}.`,
        });
        return true;
      } catch {
        setInviteFeedback({
          roomId,
          kind: "err",
          text: "Không kết nối được máy chủ khi gửi lời mời xem chung.",
        });
        return false;
      } finally {
        setInvitingRoomId(null);
      }
    },
    [inviteTargetId],
  );

  async function handleDeleteLobbyRoom(roomId: string) {
    if (deletingRoomId) return;
    setDeletingRoomId(roomId);
    setRoomsError(null);
    try {
      await deleteWatchRoom(roomId);
      setLobbyRooms((prev) => prev.filter((item) => item.roomId !== roomId));
    } catch (err) {
      setRoomsError(err instanceof Error ? err.message : "Không xoá được phòng xem chung.");
    } finally {
      setDeletingRoomId(null);
    }
  }

  async function handleJoinByCode(event: FormEvent) {
    event.preventDefault();
    const clean = roomCode.trim().toUpperCase();
    if (!clean || checkingCode) return;
    setCheckingCode(true);
    setJoinError(null);

    try {
      await fetchWatchRoomInfo(clean);
      router.push(`/xem-chung/${encodeURIComponent(clean)}`);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Không tìm thấy mã phòng này.");
    } finally {
      setCheckingCode(false);
    }
  }

  const spotlight = featuredMovies[0] ?? null;

  return (
    <div className="mx-auto w-full max-w-[1380px] min-w-0 overflow-x-clip px-4 pb-[calc(6rem+env(safe-area-inset-bottom)+var(--ad-safe-bottom,0px))] pt-5 sm:px-6 md:pb-14 lg:px-8">
      {/* Banner moi ban neu co query ?invite=... */}
      {inviteTargetId && (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/45 bg-brand/10 px-4 py-3 text-xs text-fg"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Send className="size-4 shrink-0 text-brand" />
            <span className="font-medium">
              Đang mời thành viên vào xem chung — tạo phòng hoặc chọn phòng hiện có ở cột bên trái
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
              : "border-red-500/40 bg-red-500/10 text-red-400"
          }`}
        >
          {inviteFeedback.text}
        </p>
      )}

      {/* Bo cuc 2 cot kieu Anh 1: cot trai 280px, cot phai rong rai tim/loc phim vo han */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* Cot trai: Nhap ID + Tier + Danh sach phong dang mo */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          {/* Header nho & badge tier */}
          <div className="rounded-2xl border border-border bg-surface/85 p-4 backdrop-blur-md">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand">
                <ThinWatchTogetherIcon width={20} height={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-bold text-fg">Xem chung</h1>
                <p className="truncate text-[11px] text-muted">Đồng bộ phát phim &amp; trò chuyện</p>
              </div>
            </div>

            {isMod ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-violet-400/45 bg-violet-500/12 px-3 py-2 text-[11px] text-fg">
                <span className="shrink-0 rounded bg-violet-600/90 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-white">
                  MOD
                </span>
                <span className="min-w-0">Phòng không giới hạn &amp; quản lý sảnh</span>
              </div>
            ) : vipActive ? (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-brand/40 bg-brand/10 px-3 py-2 text-[11px] text-fg">
                <span className="shrink-0 rounded bg-brand px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-brand-fg">
                  VIP
                </span>
                <span className="min-w-0">SuperVIP: tối đa 5 người &amp; Voice chat</span>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-fg">
                <span>Tối đa 2 người/phòng</span>
                <Link href="/ho-so" className="font-bold text-brand underline hover:opacity-85">
                  Lên SuperVIP
                </Link>
              </div>
            )}

            {/* Nhap ID phong */}
            <form onSubmit={handleJoinByCode} className="mt-3.5 border-t border-border/70 pt-3.5">
              <label htmlFor="lobby-room-code" className="block text-xs font-bold text-fg">
                Vào phòng bằng mã ID
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="lobby-room-code"
                  type="text"
                  maxLength={12}
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="Nhập mã phòng..."
                  className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-canvas/80 px-3 text-sm font-semibold uppercase tracking-wider text-fg outline-none transition placeholder:font-normal placeholder:normal-case placeholder:tracking-normal focus:border-brand"
                />
                <button
                  type="submit"
                  disabled={!roomCode.trim() || checkingCode}
                  className="motion-btn h-10 shrink-0 rounded-xl bg-brand px-3.5 text-xs font-bold text-brand-fg transition hover:brightness-110 disabled:opacity-50"
                >
                  {checkingCode ? "..." : "Vào phòng"}
                </button>
              </div>
              {joinError && (
                <p className="mt-2 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-400">
                  {joinError}
                </p>
              )}
            </form>
          </div>

          {/* Danh sach phong dang mo */}
          <section className="rounded-2xl border border-border bg-surface/85 backdrop-blur-md">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="motion-pulse-live size-2 shrink-0 rounded-full bg-emerald-400" />
                <h2 className="truncate text-sm font-bold text-fg">
                  Phòng đang mở
                </h2>
                <span className="shrink-0 rounded-full bg-chip px-1.5 py-0.5 text-[10px] font-bold text-brand">
                  {lobbyRooms.length}
                </span>
              </div>
              <button
                type="button"
                disabled={loadingRooms}
                onClick={() => void loadLobbyRooms()}
                aria-label="Làm mới danh sách phòng"
                className="motion-btn inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border bg-chip px-2.5 text-[11px] font-semibold text-fg transition hover:border-brand/45 hover:bg-chip-hover disabled:opacity-50"
              >
                <RefreshCw className={`size-3 ${loadingRooms ? "animate-spin" : ""}`} />
                <span>Làm mới</span>
              </button>
            </div>

            <div className="max-h-[480px] space-y-2.5 overflow-y-auto p-3">
              {roomsError && (
                <p className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {roomsError}
                </p>
              )}

              {loadingRooms && lobbyRooms.length === 0 ? (
                <div className="space-y-2">
                  <div className="skeleton h-20 rounded-xl" />
                  <div className="skeleton h-20 rounded-xl" />
                </div>
              ) : lobbyRooms.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-xs text-muted">
                  Chưa có phòng công khai nào đang mở. Hãy chọn phim bên phải để tạo phòng đầu tiên!
                </p>
              ) : (
                lobbyRooms.map((item) => {
                  const canDelete = Boolean(item.owner || isMod);
                  const capacityLabel =
                    item.unlimitedMembers || !item.maxMembers || item.maxMembers <= 0
                      ? `${item.memberCount} (∞)`
                      : `${item.memberCount}/${item.maxMembers}`;

                  return (
                    <article
                      key={item.roomId}
                      className="rounded-xl border border-border bg-canvas/70 p-2.5 transition hover:border-brand/45"
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded-lg bg-surface-strong">
                          <Thumb
                            src={item.posterUrl}
                            alt={item.movieName}
                            sizes="44px"
                            expectedAspect="portrait"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                              <span className="size-1.5 rounded-full bg-emerald-400" />
                              Trực tiếp
                            </span>
                            <span className="rounded bg-brand/15 px-1.5 py-0.5 text-[9px] font-bold text-brand">
                              #{item.roomId}
                            </span>
                            {item.owner && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                Của bạn
                              </span>
                            )}
                            {item.hasPassword && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                                Khoá
                              </span>
                            )}
                          </div>
                          <h3 className="mt-1 truncate text-xs font-bold text-fg">{item.movieName}</h3>
                          <p className="mt-0.5 flex items-center gap-1 truncate text-[10px] text-muted">
                            <Users className="size-3 shrink-0 text-brand" />
                            <span>{capacityLabel}</span>
                            {item.ownerName && <span className="truncate">· {item.ownerName}</span>}
                          </p>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/xem-chung/${encodeURIComponent(item.roomId)}`}
                          className="motion-btn inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-brand px-3 text-[11px] font-bold text-brand-fg transition hover:brightness-110"
                        >
                          <Play className="size-3 fill-current" />
                          <span>Vào xem</span>
                        </Link>
                        {inviteTargetId && (
                          <button
                            type="button"
                            disabled={invitingRoomId === item.roomId}
                            onClick={() => void sendRoomInvite(item.roomId)}
                            className="motion-btn inline-flex h-8 items-center gap-1 rounded-lg border border-brand/50 bg-brand/15 px-2.5 text-[11px] font-semibold text-brand transition hover:bg-brand/25 disabled:opacity-50"
                          >
                            <Send className="size-3" />
                            <span>{invitingRoomId === item.roomId ? "..." : "Mời"}</span>
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            disabled={deletingRoomId === item.roomId}
                            onClick={() => void handleDeleteLobbyRoom(item.roomId)}
                            title="Xoá phòng này"
                            aria-label={`Xoá phòng ${item.roomId}`}
                            className="motion-btn grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-red-500/40 bg-red-500/10 text-red-400 transition hover:bg-red-500/20 disabled:opacity-45"
                          >
                            <TrashIcon width={13} height={13} />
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

        {/* Cot phai: Thanh tim kiem/loc + Spotlight hero + Luoi chon phim cuon vo han */}
        <main className="min-w-0">
          <RoomMovieCatalogPicker
            actionLabel="Tạo phòng"
            onSelect={setSelectedMovie}
            beforeGridSlot={
              loadingFeatured ? (
                <div className="skeleton h-52 rounded-2xl" />
              ) : spotlight ? (
                <section className="relative overflow-hidden rounded-2xl border border-border bg-surface">
                  <div className="absolute inset-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={getBestMovieImage(spotlight, "landscape") || getBestMovieImage(spotlight, "portrait") || ""}
                      alt=""
                      aria-hidden="true"
                      className="h-full w-full object-cover opacity-35 blur-[2px]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-r from-canvas via-canvas/85 to-canvas/40" />
                  </div>

                  <div className="relative flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
                    <div className="relative aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl border border-border/80 bg-surface-strong shadow-xl sm:w-32">
                      <Thumb
                        src={getBestMovieImage(spotlight, "portrait")}
                        fallbackSrc={getFallbackMovieImage(spotlight, "portrait")}
                        alt={spotlight.name}
                        sizes="128px"
                        objectPosition="top"
                        expectedAspect="portrait"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-brand">
                        Nổi bật hôm nay
                      </span>
                      <h2 className="line-clamp-2 text-lg font-extrabold text-fg sm:text-xl">
                        {spotlight.name}
                      </h2>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                        {spotlight.year && (
                          <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5">
                            {spotlight.year}
                          </span>
                        )}
                        {spotlight.quality && (
                          <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5 font-semibold text-fg">
                            {spotlight.quality}
                          </span>
                        )}
                        {spotlight.episodeCurrent && (
                          <span className="rounded-md border border-border bg-canvas/70 px-2 py-0.5">
                            {spotlight.episodeCurrent}
                          </span>
                        )}
                      </div>
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setSelectedMovie(movieSummaryToSearchMovie(spotlight))}
                          className="motion-btn inline-flex h-9 items-center gap-2 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg shadow-lg transition hover:brightness-110"
                        >
                          <ThinWatchTogetherIcon width={15} height={15} />
                          <span>Tạo phòng xem chung</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              ) : null
            }
          />
        </main>
      </div>

      {selectedMovie && (
        <CreateRoomModal
          open={Boolean(selectedMovie)}
          movieSlug={selectedMovie.slug}
          provider={selectedMovie.provider}
          movieName={selectedMovie.name}
          posterUrl={selectedMovie.posterUrl ?? selectedMovie.thumbUrl}
          serverIndex={0}
          episodeIndex={0}
          episodeName={null}
          onClose={() => setSelectedMovie(null)}
          onCreated={(roomId) => {
            setSelectedMovie(null);
            if (inviteTargetId) {
              void sendRoomInvite(roomId).finally(() => {
                router.push(`/xem-chung/${roomId}`);
              });
              return;
            }
            router.push(`/xem-chung/${roomId}`);
          }}
        />
      )}
    </div>
  );
}
