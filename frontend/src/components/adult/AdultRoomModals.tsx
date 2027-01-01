"use client";

import { Send, Sparkles, UserPlus, Users, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { PlacementSlot } from "@/components/ads/PlacementSlot";
import { AdultRoomVideoPicker } from "@/components/adult/AdultRoomVideoPicker";
import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import { UserActionPopover } from "@/components/ui/UserActionPopover";
import { AdultApiError, inviteToAdultRoom } from "@/lib/adult-api";
import type { AdultVideoItem } from "@/lib/adult-types";
import { resolveNameTierClass } from "@/lib/name-tier";
import { listFriends, type SocialFriend } from "@/lib/social-api";

export function AdultRoomSwitchVideoModal({
  open,
  currentSlug,
  busy,
  onClose,
  onSelect,
}: {
  open: boolean;
  currentSlug: string;
  busy: boolean;
  onClose: () => void;
  onSelect: (video: AdultVideoItem) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose, open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Đổi video đang phát trong phòng"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="flex max-h-[90dvh] w-full max-w-4xl min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface p-4 shadow-2xl sm:p-5">
        <div className="flex shrink-0 items-center justify-between gap-2 pb-2">
          <div>
            <h3 className="text-base font-bold text-fg">Đổi video VuaPhimX trong phòng</h3>
            <p className="text-xs text-muted">
              Lọc theo mục, thể loại, sắp xếp hoặc thời lượng — cuộn xuống để tải thêm.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Đóng"
            className="grid size-8 shrink-0 place-items-center rounded-full border border-border bg-canvas text-muted hover:text-fg disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </div>

        <PlacementSlot placement="watch_19" className="mb-2 shrink-0" />

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
          <AdultRoomVideoPicker
            enabled={open}
            scrollContainerRef={scrollRef}
            currentSlug={currentSlug}
            busy={busy}
            compact
            actionLabel="Phát"
            onSelect={onSelect}
          />
        </div>
      </div>
    </div>
  );
}

export function AdultRoomInviteModal({
  open,
  roomCode,
  onClose,
  onToast,
}: {
  open: boolean;
  roomCode: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const [friends, setFriends] = useState<SocialFriend[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [handleInput, setHandleInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [communityBusy, setCommunityBusy] = useState(false);
  const [invitedIds, setInvitedIds] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoadingFriends(true);
      setErr(null);
      try {
        const list = await listFriends();
        if (!cancelled) setFriends(list);
      } catch {
        if (!cancelled) setFriends([]);
      } finally {
        if (!cancelled) setLoadingFriends(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  async function handleInviteFriend(friend: SocialFriend) {
    if (busyId) return;
    setBusyId(friend.userId);
    setErr(null);
    try {
      await inviteToAdultRoom(roomCode, { targetUserId: friend.userId });
      setInvitedIds((prev) => ({ ...prev, [friend.userId]: true }));
      onToast(`Đã gửi lời mời vào phòng tới ${friend.displayName}.`);
    } catch (e) {
      setErr(e instanceof AdultApiError ? e.message : "Không gửi được lời mời.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleInviteByHandle(e: FormEvent) {
    e.preventDefault();
    const clean = handleInput.trim().replace(/^@+/, "");
    if (!clean || busyId) return;
    setBusyId("handle");
    setErr(null);
    try {
      await inviteToAdultRoom(roomCode, { targetHandle: clean });
      setHandleInput("");
      onToast(`Đã gửi lời mời tới @${clean}.`);
    } catch (error) {
      setErr(error instanceof AdultApiError ? error.message : "Không tìm thấy người dùng để mời.");
    } finally {
      setBusyId(null);
    }
  }

  async function handlePostCommunity() {
    if (communityBusy) return;
    setCommunityBusy(true);
    setErr(null);
    try {
      await inviteToAdultRoom(roomCode, { postToCommunity: true });
      onToast("Đã đăng lời mời tham gia phòng lên Cộng đồng VuaPhimX.");
    } catch (error) {
      setErr(error instanceof AdultApiError ? error.message : "Không đăng được lên Cộng đồng.");
    } finally {
      setCommunityBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mời bạn bè vào phòng xem chung"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserPlus className="size-4 text-sky-400" />
            <h3 className="text-sm font-bold text-fg">Mời vào phòng {roomCode}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg border border-border bg-canvas text-muted hover:text-fg"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleInviteByHandle} className="flex gap-2">
          <input
            type="text"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            placeholder="Nhập @handle thành viên muốn mời..."
            className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 text-xs text-fg outline-none focus:border-sky-400"
          />
          <button
            type="submit"
            disabled={!handleInput.trim() || Boolean(busyId)}
            className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-3.5 text-xs font-bold text-white disabled:opacity-50"
          >
            <Send className="size-3.5" />
            <span>Mời</span>
          </button>
        </form>

        <button
          type="button"
          disabled={communityBusy}
          onClick={() => void handlePostCommunity()}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/10 text-xs font-bold text-sky-300 transition hover:bg-sky-500/20 disabled:opacity-50"
        >
          <Sparkles className="size-4" />
          <span>{communityBusy ? "Đang đăng..." : "Gửi lời mời lên Chat Cộng đồng 18+"}</span>
        </button>

        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <Users className="size-3.5" />
            <span>Bạn bè của bạn ({friends.length})</span>
          </p>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {loadingFriends ? (
              <div className="h-12 animate-pulse rounded-xl bg-canvas/70" />
            ) : friends.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border bg-canvas/40 py-5 text-center text-xs text-muted">
                Chưa có bạn bè. Bạn có thể mời trực tiếp bằng @handle ở trên.
              </p>
            ) : (
              friends.map((fr) => {
                const invited = Boolean(invitedIds[fr.userId]);
                return (
                  <div
                    key={fr.userId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-canvas/70 p-2"
                  >
                    <UserActionPopover
                      adultMode
                      userId={fr.userId}
                      handle={fr.handle}
                      displayName={fr.displayName}
                      avatarUrl={fr.avatarUrl}
                      vipActive={fr.vipActive}
                      communityRole={fr.communityRole}
                      triggerClassName="flex min-w-0 items-center gap-2.5 rounded-xl hover:opacity-90"
                    >
                      <AvatarWithFrame
                        src={fr.avatarUrl}
                        alt={fr.displayName}
                        fallbackText={fr.displayName}
                        badge={resolveAvatarBadge({
                          vipActive: fr.vipActive,
                          communityRole: fr.communityRole,
                        })}
                        size="sm"
                      />
                      <span className="min-w-0">
                        <span className={`block truncate text-xs font-bold ${resolveNameTierClass(fr.nameTier) || "text-fg"}`}>
                          {fr.displayName}
                        </span>
                        {fr.handle && (
                          <span className="block truncate text-[10px] text-muted">@{fr.handle}</span>
                        )}
                      </span>
                    </UserActionPopover>
                    <button
                      type="button"
                      disabled={invited || busyId === fr.userId}
                      onClick={() => void handleInviteFriend(fr)}
                      className="h-8 shrink-0 rounded-lg border border-border bg-surface px-3 text-[11px] font-bold text-fg transition hover:border-sky-400/50 disabled:opacity-50"
                    >
                      {invited ? "Đã mời" : busyId === fr.userId ? "Đang gửi..." : "Mời"}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {err && <p className="text-xs text-rose-400">{err}</p>}
      </div>
    </div>
  );
}
