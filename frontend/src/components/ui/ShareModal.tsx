"use client";

import { Check, Copy, QrCode, Search, Send, Share2, Users, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { AvatarWithFrame, resolveAvatarBadge } from "@/components/ui/AvatarWithFrame";
import { RealQrCode } from "@/components/ui/RealQrCode";
import { resolveNameTierClass } from "@/lib/name-tier";
import { listFriends, sendDmMessage, SocialApiError, type SocialFriend } from "@/lib/social-api";

export interface ShareFriendTarget {
  userId: string;
  displayName: string;
  handle?: string;
}

export interface ShareModalProps {
  open: boolean;
  url: string;
  title: string;
  onClose: () => void;
  heading?: string;
  subtitle?: string;
  shareText?: string;
  onInviteFriend?: (friend: ShareFriendTarget) => Promise<void> | void;
  inviteButtonLabel?: string;
  inviteDoneLabel?: string;
  extraActions?: ReactNode;
}

interface ShareChannel {
  id: string;
  label: string;
  colorClass: string;
  href: string;
  badge: string;
}

function buildChannels(url: string, title: string): ShareChannel[] {
  const encUrl = encodeURIComponent(url);
  const encText = encodeURIComponent(title ? `${title} - ${url}` : url);
  const encTitle = encodeURIComponent(title);
  return [
    {
      id: "facebook",
      label: "Facebook",
      badge: "f",
      colorClass: "bg-[#1877F2] text-white",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encUrl}`,
    },
    {
      id: "messenger",
      label: "Messenger",
      badge: "M",
      colorClass: "bg-gradient-to-br from-[#00B2FF] to-[#A033FF] text-white",
      href: `fb-messenger://share/?link=${encUrl}`,
    },
    {
      id: "telegram",
      label: "Telegram",
      badge: "TG",
      colorClass: "bg-[#229ED9] text-white",
      href: `https://t.me/share/url?url=${encUrl}&text=${encTitle}`,
    },
    {
      id: "zalo",
      label: "Zalo",
      badge: "Z",
      colorClass: "bg-[#0068FF] text-white",
      href: `https://zalo.me/share?url=${encUrl}`,
    },
    {
      id: "whatsapp",
      label: "WhatsApp",
      badge: "WA",
      colorClass: "bg-[#25D366] text-white",
      href: `https://wa.me/?text=${encText}`,
    },
    {
      id: "x",
      label: "X",
      badge: "𝕏",
      colorClass: "bg-zinc-900 text-white border border-white/20",
      href: `https://twitter.com/intent/tweet?url=${encUrl}&text=${encTitle}`,
    },
  ];
}

export function ShareModal({
  open,
  url,
  title,
  onClose,
  heading,
  subtitle,
  shareText,
  onInviteFriend,
  inviteButtonLabel,
  inviteDoneLabel,
  extraActions,
}: ShareModalProps) {
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [friends, setFriends] = useState<SocialFriend[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [friendQuery, setFriendQuery] = useState("");
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [friendError, setFriendError] = useState<string | null>(null);
  const [friendLoadFailed, setFriendLoadFailed] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const isRoomInvite = Boolean(onInviteFriend);
  const actionLabel = inviteButtonLabel ?? (isRoomInvite ? "Mời" : "Gửi");
  const doneLabel = inviteDoneLabel ?? (isRoomInvite ? "Đã mời" : "Đã gửi");
  const resolvedHeading = heading ?? (isRoomInvite ? "Mời bạn bè" : "Chia sẻ phim");
  const resolvedSubtitle = subtitle ?? title;

  const channels = useMemo(() => buildChannels(url, title), [title, url]);
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const filteredFriends = useMemo(() => {
    const q = friendQuery.trim().toLowerCase().replace(/^@+/, "");
    if (!q) return friends;
    return friends.filter(
      (f) =>
        f.displayName.toLowerCase().includes(q) ||
        (f.handle && f.handle.toLowerCase().includes(q)),
    );
  }, [friends, friendQuery]);

  const loadFriendList = useCallback((isCancelled?: () => boolean) => {
    setLoadingFriends(true);
    setNeedsLogin(false);
    setFriendError(null);
    setFriendLoadFailed(false);
    return listFriends()
      .then((list) => {
        if (!isCancelled?.()) setFriends(list);
      })
      .catch((err: unknown) => {
        if (isCancelled?.()) return;
        setFriends([]);
        if (err instanceof SocialApiError && err.status === 401) {
          setNeedsLogin(true);
        } else {
          setFriendLoadFailed(true);
        }
      })
      .finally(() => {
        if (!isCancelled?.()) setLoadingFriends(false);
      });
  }, []);

  useEffect(() => {
    if (!open) {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setCopied(false);
      setShowQr(false);
      setFriendQuery("");
      setSentIds({});
      return loadFriendList(() => cancelled);
    });
    return () => {
      cancelled = true;
    };
  }, [open, loadFriendList]);

  useEffect(() => {
    if (!open) return;
    return () => setSentIds({});
  }, [open, url]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const markCopied = useCallback(() => {
    setCopied(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 2000);
  }, []);

  const handleCopy = useCallback(async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      markCopied();
      return;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      try {
        ta.select();
        if (document.execCommand("copy")) {
          markCopied();
        }
      } catch {
        // Bo qua neu trinh duyet chan sao chep thu cong.
      } finally {
        document.body.removeChild(ta);
      }
    }
  }, [markCopied, url]);

  const handleSendToFriend = useCallback(
    async (friend: SocialFriend) => {
      if (sendingId || sentIds[friend.userId]) return;
      setSendingId(friend.userId);
      setFriendError(null);
      try {
        if (onInviteFriend) {
          await onInviteFriend({
            userId: friend.userId,
            displayName: friend.displayName,
            handle: friend.handle || undefined,
          });
        } else {
          const text = shareText?.trim() || (title ? `${title}\n${url}` : url);
          await sendDmMessage(friend.userId, text);
        }
        setSentIds((prev) => ({ ...prev, [friend.userId]: true }));
      } catch (err) {
        setFriendError(
          err instanceof Error
            ? err.message
            : isRoomInvite
              ? "Không gửi được lời mời vào phòng."
              : "Không gửi được tin nhắn chia sẻ.",
        );
      } finally {
        setSendingId(null);
      }
    },
    [isRoomInvite, onInviteFriend, sendingId, sentIds, shareText, title, url],
  );

  const handleNativeShare = useCallback(() => {
    if (!canNativeShare) return;
    void navigator.share({ title, text: shareText || title, url }).catch(() => undefined);
  }, [canNativeShare, shareText, title, url]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={resolvedHeading}
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-border bg-surface shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-fg">{resolvedHeading}</h3>
            {resolvedSubtitle && (
              <p className="truncate text-xs text-muted">{resolvedSubtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp chia sẻ"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-chip text-muted transition hover:bg-chip-hover hover:text-fg"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Gui cho ban be tren web */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-bold text-fg">
                <Users className="size-3.5 text-brand" />
                <span>{isRoomInvite ? "Mời bạn bè trên web" : "Gửi cho bạn bè trên web"}</span>
                {!loadingFriends && !needsLogin && friends.length > 0 && (
                  <span className="rounded-full bg-chip px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                    {friends.length}
                  </span>
                )}
              </p>
              <Link
                href="/ban-be"
                onClick={onClose}
                className="text-[11px] font-semibold text-brand hover:underline"
              >
                Bạn bè
              </Link>
            </div>

            {loadingFriends ? (
              <div className="space-y-1.5">
                <div className="skeleton h-11 rounded-xl" />
                <div className="skeleton h-11 rounded-xl" />
              </div>
            ) : needsLogin ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-canvas/60 px-3 py-2.5 text-xs text-muted">
                <span>Đăng nhập để gửi trực tiếp cho bạn bè trên web.</span>
                <Link
                  href="/login"
                  onClick={onClose}
                  className="shrink-0 rounded-full bg-brand px-3 py-1 text-[11px] font-bold text-brand-fg hover:brightness-110"
                >
                  Đăng nhập
                </Link>
              </div>
            ) : friendLoadFailed ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
                <span>Không tải được danh sách bạn bè.</span>
                <button
                  type="button"
                  onClick={() => void loadFriendList()}
                  className="shrink-0 rounded-full border border-amber-400/50 bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/25"
                >
                  Thử lại
                </button>
              </div>
            ) : friends.length === 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-canvas/60 px-3 py-2.5 text-xs text-muted">
                <span>Bạn chưa có bạn bè nào trên web.</span>
                <Link
                  href="/ban-be"
                  onClick={onClose}
                  className="shrink-0 rounded-full border border-border bg-chip px-3 py-1 text-[11px] font-semibold text-fg hover:bg-chip-hover"
                >
                  Tìm bạn
                </Link>
              </div>
            ) : (
              <>
                {friends.length >= 4 && (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
                    <input
                      type="search"
                      value={friendQuery}
                      onChange={(e) => setFriendQuery(e.target.value)}
                      placeholder="Tìm bạn bè theo tên hoặc @handle..."
                      className="h-9 w-full rounded-xl border border-border bg-canvas pl-8 pr-3 text-xs text-fg outline-none transition focus:border-brand"
                    />
                  </div>
                )}

                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                  {filteredFriends.length === 0 ? (
                    <p className="py-3 text-center text-xs text-muted">
                      Không tìm thấy bạn bè khớp từ khoá.
                    </p>
                  ) : (
                    filteredFriends.map((friend) => {
                      const isSent = Boolean(sentIds[friend.userId]);
                      const isSending = sendingId === friend.userId;
                      return (
                        <div
                          key={friend.userId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-canvas/70 px-2.5 py-2"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <div className="relative shrink-0">
                              <AvatarWithFrame
                                src={friend.avatarUrl}
                                alt={friend.displayName}
                                fallbackText={friend.displayName}
                                badge={resolveAvatarBadge({
                                  vipActive: friend.vipActive,
                                  communityRole: friend.communityRole,
                                })}
                                size="sm"
                              />
                              {friend.online && (
                                <span
                                  aria-label="Đang trực tuyến"
                                  className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-canvas bg-emerald-400"
                                />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p
                                className={`truncate text-xs font-bold ${
                                  resolveNameTierClass(friend.nameTier) || "text-fg"
                                }`}
                              >
                                {friend.displayName}
                              </p>
                              {friend.handle && (
                                <p className="truncate text-[10px] text-muted">@{friend.handle}</p>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isSent || Boolean(sendingId)}
                            onClick={() => void handleSendToFriend(friend)}
                            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] font-bold transition disabled:opacity-70 ${
                              isSent
                                ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                : "bg-brand text-brand-fg hover:brightness-110"
                            }`}
                          >
                            {isSent ? (
                              <>
                                <Check className="size-3" />
                                <span>{doneLabel}</span>
                              </>
                            ) : isSending ? (
                              <span>Đang gửi...</span>
                            ) : (
                              <>
                                <Send className="size-3" />
                                <span>{actionLabel}</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {friendError && (
              <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-400">
                {friendError}
              </p>
            )}
          </section>

          {extraActions && <div className="space-y-2 border-t border-border/60 pt-3">{extraActions}</div>}

          {/* Sao chep lien ket */}
          <div className="space-y-2 border-t border-border/60 pt-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Sao chép liên kết
            </p>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-canvas px-3 py-2">
              <input
                type="text"
                readOnly
                value={url}
                aria-label="Liên kết chia sẻ"
                className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none"
              />
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-brand-fg hover:brightness-110"
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copied ? "Đã chép" : "Sao chép"}</span>
              </button>
            </div>
          </div>

          {/* Mang xa hoi lon */}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {channels.map((ch) => (
              <a
                key={ch.id}
                href={ch.href}
                target={ch.id === "messenger" ? undefined : "_blank"}
                rel="noopener noreferrer"
                onClick={() => {
                  if (ch.id === "messenger" || ch.id === "zalo") {
                    void handleCopy();
                  }
                }}
                className="group flex flex-col items-center gap-1.5 rounded-xl p-1.5 transition hover:bg-surface-hover"
              >
                <span
                  className={`grid size-10 place-items-center rounded-full text-sm font-black shadow-sm transition group-hover:scale-105 ${ch.colorClass}`}
                >
                  {ch.badge}
                </span>
                <span className="truncate text-[11px] font-medium text-fg/90">{ch.label}</span>
              </a>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canNativeShare && (
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-border bg-chip px-3 py-2 text-xs font-semibold text-fg hover:bg-chip-hover"
              >
                <Share2 className="size-3.5" />
                <span>Chia sẻ khác</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowQr((prev) => !prev)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-border bg-chip px-3 py-2 text-xs font-semibold text-fg hover:bg-chip-hover"
            >
              <QrCode className="size-3.5" />
              <span>{showQr ? "Ẩn mã QR" : "Mã QR"}</span>
            </button>
          </div>

          {showQr && url && (
            <div className="flex flex-col items-center rounded-xl border border-border bg-white p-3">
              <RealQrCode value={url} size={156} />
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
