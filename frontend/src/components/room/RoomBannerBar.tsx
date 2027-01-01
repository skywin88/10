"use client";

import { ArrowLeft, Check, Globe, Link2, Lock, Mic, MicOff, Settings, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useOptionalSiteRuntime } from "@/components/ads/SiteRuntimeProvider";
import type { RoomAdminNoticeState } from "@/components/room/useWatchRoomEvents";
import { CloseIcon, ThinSearchIcon, TrashIcon } from "@/components/ui/icons";
import type { RoomControlMode } from "@/lib/room";

interface RoomBannerBarProps {
  roomId: string;
  movieTitle?: string;
  moviePosterUrl?: string | null;
  episodeName?: string | null;
  hasPassword: boolean;
  isPublic?: boolean;
  unlimitedMembers?: boolean;
  controlMode: RoomControlMode;
  canControl: boolean;
  isHost: boolean;
  canDeleteRoom?: boolean;
  voiceCapable?: boolean;
  voiceEnabled?: boolean;
  memberCount?: number;
  maxMembers?: number;
  copiedKind: "code" | "link" | null;
  settingsOpen: boolean;
  settingsMode: RoomControlMode;
  settingsPassword: string;
  settingsPublic?: boolean;
  settingsVoiceEnabled?: boolean;
  savingSettings: boolean;
  isEmbedOnly: boolean;
  syncNotice: string | null;
  adminNotice: RoomAdminNoticeState | null;
  onCopyCode: () => void;
  onCopyLink: () => void;
  onOpenInvite?: () => void;
  onToggleQuickVoice?: () => void;
  onOpenSearch: () => void;
  onToggleSettings: () => void;
  onLeave: () => void;
  onDeleteRoom?: () => void;
  onChangeSettingsMode: (mode: RoomControlMode) => void;
  onChangeSettingsPassword: (password: string) => void;
  onChangeSettingsPublic?: (nextPublic: boolean) => void;
  onChangeSettingsVoiceEnabled?: (nextEnabled: boolean) => void;
  onSaveSettings: (clearPassword?: boolean) => void;
  onDismissAdminNotice: () => void;
}

function formatNoticeTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/**
 * Thanh dieu khien tren dau trinh phat phong xem chung:
 * bo cuc gon gang kieu Anh 8 gom Roi phong, poster nho + ten phim + ma phong,
 * trang thai, nut Moi ban / Chep link / Doi phim / Cai dat / Xoa phong.
 */
export function RoomBannerBar({
  roomId,
  movieTitle,
  moviePosterUrl,
  episodeName,
  hasPassword,
  isPublic = false,
  unlimitedMembers = false,
  controlMode,
  canControl,
  isHost,
  canDeleteRoom = false,
  voiceCapable = false,
  voiceEnabled = false,
  memberCount,
  maxMembers,
  copiedKind,
  settingsOpen,
  settingsMode,
  settingsPassword,
  settingsPublic = false,
  settingsVoiceEnabled = false,
  savingSettings,
  isEmbedOnly,
  syncNotice,
  adminNotice,
  onCopyCode,
  onCopyLink,
  onOpenInvite,
  onToggleQuickVoice,
  onOpenSearch,
  onToggleSettings,
  onLeave,
  onDeleteRoom,
  onChangeSettingsMode,
  onChangeSettingsPassword,
  onChangeSettingsPublic,
  onChangeSettingsVoiceEnabled,
  onSaveSettings,
  onDismissAdminNotice,
}: RoomBannerBarProps) {
  const runtime = useOptionalSiteRuntime();
  const [armedDelete, setArmedDelete] = useState(false);
  const deleteArmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (deleteArmTimerRef.current) window.clearTimeout(deleteArmTimerRef.current);
    };
  }, []);

  const handleDeleteClick = () => {
    if (!onDeleteRoom) return;
    if (!armedDelete) {
      setArmedDelete(true);
      if (deleteArmTimerRef.current) window.clearTimeout(deleteArmTimerRef.current);
      deleteArmTimerRef.current = window.setTimeout(() => {
        deleteArmTimerRef.current = null;
        setArmedDelete(false);
      }, 3500);
      return;
    }
    if (deleteArmTimerRef.current) {
      window.clearTimeout(deleteArmTimerRef.current);
      deleteArmTimerRef.current = null;
    }
    setArmedDelete(false);
    onDeleteRoom();
  };
  const capacityText =
    typeof memberCount === "number"
      ? unlimitedMembers
        ? `${memberCount} (∞)`
        : maxMembers && maxMembers > 0
          ? `${memberCount}/${maxMembers}`
          : `${memberCount}`
      : null;

  return (
    <div className="mb-3 space-y-2">
      {adminNotice && (
        <div
          role="status"
          className="motion-fade-up flex items-start justify-between gap-3 rounded-2xl border border-amber-400/50 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-100 shadow-sm"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">
                Thông báo Quản trị viên
              </span>
              <span className="text-[11px] text-amber-200/80">
                {formatNoticeTime(adminNotice.atMs)}
              </span>
            </div>
            <p className="mt-1 break-words text-sm font-medium text-fg">{adminNotice.message}</p>
          </div>
          <button
            type="button"
            onClick={onDismissAdminNotice}
            aria-label="Đóng thông báo quản trị viên"
            className="motion-btn grid size-7 shrink-0 place-items-center rounded-full text-amber-200 transition hover:bg-amber-400/20 hover:text-fg"
          >
            <CloseIcon width={15} height={15} />
          </button>
        </div>
      )}

      <div className="motion-fade-up flex flex-col gap-2.5 rounded-2xl border border-border bg-surface/85 px-3 py-2.5 backdrop-blur-md sm:px-4 lg:flex-row lg:items-center lg:justify-between">
        {/* Ben trai: Roi phong + poster nho + tieu de phim + thong tin phong */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={onLeave}
            aria-label="Rời phòng"
            className="motion-btn inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--ux-danger)]/35 bg-[var(--ux-danger)]/10 px-2.5 text-[11px] font-semibold text-[var(--ux-danger)] transition hover:bg-[var(--ux-danger)]/20 sm:px-3"
          >
            <ArrowLeft className="size-3.5 shrink-0" />
            <span className="hidden sm:inline">Rời phòng</span>
          </button>

          {moviePosterUrl && (
            <div className="hidden h-11 w-8 shrink-0 overflow-hidden rounded-lg border border-border/80 bg-canvas sm:block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={moviePosterUrl}
                alt={movieTitle || `Phòng ${roomId}`}
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
              <p className="truncate text-sm font-bold leading-tight text-fg">
                {movieTitle || `Phòng ${roomId}`}
              </p>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  syncNotice
                    ? "border-[var(--ux-warn)]/40 bg-[var(--ux-warn)]/12 text-[var(--ux-warn)]"
                    : "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                }`}
              >
                <span
                  className={`motion-pulse-live size-1.5 rounded-full ${
                    syncNotice ? "bg-[var(--ux-warn)]" : "bg-emerald-400"
                  }`}
                />
                {syncNotice ? "Đồng bộ" : "Trực tiếp"}
              </span>
            </div>

            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
              <button
                type="button"
                onClick={() => {
                  runtime?.triggerRoomPopup("room_popup_copy");
                  onCopyCode();
                }}
                title="Bấm để chép mã phòng"
                className="font-semibold text-brand hover:underline"
              >
                {copiedKind === "code" ? "Đã chép mã" : `Phòng #${roomId}`}
              </button>
              {capacityText && (
                <span>· {capacityText} thành viên</span>
              )}
              {episodeName && (
                <span className="truncate">· {episodeName}</span>
              )}
              <span className="inline-flex items-center gap-1">
                {isPublic ? (
                  <Globe className="size-3 text-emerald-400" />
                ) : (
                  <Lock className="size-3 text-amber-400" />
                )}
                {isPublic ? "Công khai" : "Riêng tư"}
                {hasPassword ? " · Mật khẩu" : ""}
              </span>
              <span className="hidden sm:inline">
                · {controlMode === "everyone" ? "Mọi người điều khiển" : "Chỉ chủ phòng điều khiển"}
              </span>
            </div>
          </div>
        </div>

        {/* Ben phai: Cac nut thao tac chinh */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 lg:border-t-0 lg:pt-0">
          {onOpenInvite && (
            <button
              type="button"
              onClick={onOpenInvite}
              className="motion-btn inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-brand px-3.5 text-xs font-bold text-brand-fg transition hover:brightness-110"
            >
              <UserPlus className="size-3.5" />
              <span>Mời bạn</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              runtime?.triggerRoomPopup("room_popup_copy");
              onCopyLink();
            }}
            className="motion-btn inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border bg-chip px-3 text-[11px] font-medium text-fg transition hover:bg-chip-hover sm:text-xs"
          >
            {copiedKind === "link" ? <Check className="size-3.5 text-emerald-400" /> : <Link2 className="size-3.5" />}
            <span>{copiedKind === "link" ? "Đã chép" : "Chép link"}</span>
          </button>
          <button
            type="button"
            disabled={!canControl}
            onClick={onOpenSearch}
            title={
              canControl
                ? "Tìm và đổi phim mới cho cả phòng"
                : "Chỉ chủ phòng mới có quyền đổi phim"
            }
            className="motion-btn inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border border-border bg-chip px-3 text-[11px] font-medium text-fg transition hover:border-brand/40 hover:bg-chip-hover disabled:cursor-not-allowed disabled:opacity-50 sm:text-xs"
          >
            <ThinSearchIcon width={13} height={13} />
            <span>Đổi phim</span>
          </button>
          {isHost && voiceCapable && onToggleQuickVoice && (
            <button
              type="button"
              onClick={onToggleQuickVoice}
              title={voiceEnabled ? "Tắt Voice chat trong phòng" : "Bật Voice chat cho cả phòng"}
              className={`motion-btn inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-3 text-[11px] font-semibold transition sm:text-xs ${
                voiceEnabled
                  ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                  : "border-border bg-chip text-muted hover:border-brand/40 hover:text-fg"
              }`}
            >
              {voiceEnabled ? <Mic className="size-3.5" /> : <MicOff className="size-3.5" />}
              <span>{voiceEnabled ? "Voice bật" : "Bật voice"}</span>
            </button>
          )}
          {isHost && (
            <button
              type="button"
              onClick={onToggleSettings}
              className={`motion-btn inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-3 text-[11px] font-medium transition sm:text-xs ${
                settingsOpen
                  ? "border-brand bg-brand/15 text-brand"
                  : "border-border bg-chip text-fg hover:border-brand/40 hover:bg-chip-hover"
              }`}
            >
              <Settings className="size-3.5" />
              <span>Cài đặt</span>
            </button>
          )}
          {canDeleteRoom && onDeleteRoom && (
            <button
              type="button"
              onClick={handleDeleteClick}
              aria-label={armedDelete ? "Xác nhận xoá phòng" : "Xoá phòng"}
              title={armedDelete ? "Bấm lần nữa để xác nhận xoá phòng" : "Xoá phòng"}
              className={`motion-btn inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-3 text-[11px] font-semibold transition sm:text-xs ${
                armedDelete
                  ? "border-[var(--ux-danger)] bg-[var(--ux-danger)] text-white"
                  : "border-[var(--ux-danger)]/45 bg-[var(--ux-danger)]/15 text-[var(--ux-danger)] hover:bg-[var(--ux-danger)]/25"
              }`}
            >
              <TrashIcon width={13} height={13} />
              <span className={armedDelete ? "inline" : "hidden sm:inline"}>
                {armedDelete ? "Xác nhận xoá?" : "Xoá phòng"}
              </span>
            </button>
          )}
        </div>
      </div>

      {settingsOpen && isHost && (
        <div className="motion-fade-up rounded-2xl border border-border bg-surface/95 p-4 text-xs shadow-lg">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <p className="mb-1 font-semibold text-fg">Quyền điều khiển &amp; chọn tập</p>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => onChangeSettingsMode("host_only")}
                  className={`rounded-full border px-3 py-1 ${
                    settingsMode === "host_only"
                      ? "border-brand bg-brand font-semibold text-brand-fg"
                      : "border-border bg-chip text-fg"
                  }`}
                >
                  Chỉ chủ phòng
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSettingsMode("everyone")}
                  className={`rounded-full border px-3 py-1 ${
                    settingsMode === "everyone"
                      ? "border-brand bg-brand font-semibold text-brand-fg"
                      : "border-border bg-chip text-fg"
                  }`}
                >
                  Mọi người
                </button>
              </div>
            </div>

            {onChangeSettingsPublic && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-bg/55 px-3 py-1.5 font-semibold text-fg">
                <input
                  type="checkbox"
                  checked={settingsPublic}
                  onChange={(e) => onChangeSettingsPublic(e.target.checked)}
                  className="size-4 accent-brand"
                />
                <span>Công khai ở sảnh Xem chung</span>
              </label>
            )}

            {voiceCapable && onChangeSettingsVoiceEnabled && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-bg/55 px-3 py-1.5 font-semibold text-fg">
                <input
                  type="checkbox"
                  checked={settingsVoiceEnabled}
                  onChange={(e) => onChangeSettingsVoiceEnabled(e.target.checked)}
                  className="size-4 accent-emerald-500"
                />
                <span>Cho phép Voice chat trong phòng</span>
              </label>
            )}

            <div className="min-w-[200px] flex-1">
              <label htmlFor="room-settings-pwd" className="mb-1 block font-semibold text-fg">
                Đặt / đổi mật khẩu mới
              </label>
              <input
                id="room-settings-pwd"
                type="password"
                maxLength={64}
                value={settingsPassword}
                onChange={(e) => onChangeSettingsPassword(e.target.value)}
                placeholder="Để trống nếu giữ mật khẩu cũ..."
                className="h-8 w-full rounded-xl border border-border bg-bg/70 px-3 text-xs text-fg outline-none focus:border-brand"
              />
            </div>

            <div className="flex gap-2">
              {hasPassword && (
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() => onSaveSettings(true)}
                  className="h-8 rounded-full border border-border bg-chip px-3 font-medium text-fg hover:bg-chip-hover"
                >
                  Xoá mật khẩu
                </button>
              )}
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => onSaveSettings(false)}
                className="motion-btn h-8 rounded-full bg-brand px-4 font-bold text-brand-fg hover:opacity-90"
              >
                {savingSettings ? "Đang lưu..." : "Lưu"}
              </button>
            </div>
          </div>
        </div>
      )}

      {isEmbedOnly && (
        <p className="motion-fade-up rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          Máy chủ hiện tại phát qua khung nhúng nên không tự đồng bộ tua/dừng — cả phòng vẫn đồng bộ được chọn tập và trò chuyện.
        </p>
      )}

      {syncNotice && (
        <p className="motion-fade-up rounded-xl border border-brand/30 bg-brand/10 px-4 py-1.5 text-xs text-fg">
          {syncNotice}
        </p>
      )}
    </div>
  );
}
