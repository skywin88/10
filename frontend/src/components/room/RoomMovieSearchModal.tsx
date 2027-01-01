"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { RoomMovieCatalogPicker } from "@/components/room/RoomMovieCatalogPicker";
import type { RoomSearchMovie } from "@/components/room/useRoomMovieSearch";
import { CloseIcon } from "@/components/ui/icons";
import { PUBLIC_TV_PROVIDER } from "@/lib/provider-alias";
import type { TvChannel } from "@/lib/types";

export type RoomSuggestMovie = RoomSearchMovie;

export function tvChannelToSearchMovie(ch: TvChannel): RoomSearchMovie {
  return {
    slug: ch.id,
    name: ch.name,
    originName: ch.group ?? "Truyền hình trực tiếp",
    year: null,
    quality: "LIVE",
    episodeCurrent: "Trực tiếp",
    thumbUrl: ch.logo,
    posterUrl: ch.logo,
    provider: PUBLIC_TV_PROVIDER,
  };
}

interface RoomTvChannelListProps {
  enabled: boolean;
  keyword: string;
  switchingKey?: string | null;
  disabled?: boolean;
  actionLabel?: string;
  onSelect: (channel: TvChannel) => void;
}

/** Danh sach kenh truyen hinh truc tiep tai qua /api/tv/channels de dung chung cho Phong & Sanh. */
export function RoomTvChannelList({
  enabled,
  keyword,
  switchingKey = null,
  disabled = false,
  actionLabel = "Chọn kênh",
  onSelect,
}: RoomTvChannelListProps) {
  const [channels, setChannels] = useState<TvChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchedRef = useRef(false);

  const fetchChannels = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/tv/channels", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        data?: TvChannel[];
        message?: string;
      } | null;
      if (!res.ok || !json?.success || !Array.isArray(json.data)) {
        throw new Error(json?.message ?? "Không tải được danh sách kênh truyền hình.");
      }
      fetchedRef.current = true;
      setChannels(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được danh sách kênh.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!enabled || fetchedRef.current) return;
    void fetchChannels();
  }, [enabled]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) ||
        (ch.group && ch.group.toLowerCase().includes(q)),
    );
  }, [channels, keyword]);

  if (loading && channels.length === 0) {
    return (
      <div className="mt-4 space-y-2">
        <div className="skeleton h-12 rounded-xl" />
        <div className="skeleton h-12 rounded-xl" />
        <div className="skeleton h-12 rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-center text-xs text-red-400">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void fetchChannels()}
          className="mt-2 rounded-full border border-red-400/50 px-3 py-1 font-semibold hover:bg-red-500/20"
        >
          Thử lại
        </button>
      </div>
    );
  }

  if (filtered.length === 0) {
    return (
      <p className="mt-4 py-6 text-center text-xs text-muted">
        Không tìm thấy kênh truyền hình phù hợp.
      </p>
    );
  }

  return (
    <ul className="mt-4 max-h-80 space-y-2 overflow-y-auto pr-1">
      {filtered.map((ch) => {
        const key = `tv:${ch.id}`;
        const busy = switchingKey === key;
        return (
          <li key={ch.id + ch.url}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelect(ch)}
              className="flex w-full items-center gap-3 rounded-xl border border-border bg-bg/60 p-2.5 text-left transition hover:border-brand/50 hover:bg-surface-hover disabled:opacity-50"
            >
              <div className="grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface p-1">
                {ch.logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={ch.logo}
                    alt={ch.name}
                    loading="lazy"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[10px] font-bold text-muted">LIVE</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-fg">{ch.name}</p>
                <p className="truncate text-[11px] text-muted">{ch.group || "Truyền hình trực tiếp"}</p>
              </div>
              <span className="shrink-0 rounded-full bg-brand px-3 py-1 text-xs font-bold text-brand-fg">
                {busy ? "Đang mở..." : actionLabel}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

interface RoomMovieSearchModalProps {
  open: boolean;
  switchingKey?: string | null;
  onClose: () => void;
  onSelect: (movie: RoomSuggestMovie) => void;
}

/**
 * Hop thoai tim phim hoac kenh truyen hinh nhanh ngay trong phong xem chung,
 * giu nguoi dung o lai /xem-chung/[roomId].
 */
export function RoomMovieSearchModal({
  open,
  switchingKey = null,
  onClose,
  onSelect,
}: RoomMovieSearchModalProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !switchingKey) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, switchingKey, onClose]);

  if (!open) return null;

  const isBusy = Boolean(switchingKey);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Đổi phim hoặc kênh truyền hình cho phòng"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
    >
      <button
        type="button"
        aria-label="Đóng"
        disabled={isBusy}
        onClick={onClose}
        className="fixed inset-0 bg-black/75 backdrop-blur-sm"
      />

      <div className="relative z-10 flex max-h-[90dvh] w-full min-w-0 max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-surface p-4 shadow-2xl sm:p-5">
        <div className="flex shrink-0 min-w-0 items-start justify-between gap-3 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold text-fg">Đổi nội dung phát cho phòng</h2>
            <p className="mt-0.5 text-xs text-muted">
              Lọc theo Phim lẻ, Phim bộ, Anime, Phim ngắn hoặc Truyền hình — cuộn xuống để tải thêm phim.
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Đóng"
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted transition hover:bg-surface-hover hover:text-fg disabled:opacity-50"
          >
            <CloseIcon width={17} height={17} />
          </button>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
          <RoomMovieCatalogPicker
            enabled={open}
            scrollContainerRef={scrollRef}
            switchingKey={switchingKey}
            disabled={isBusy}
            compact
            actionLabel="Chọn phim"
            onSelect={onSelect}
          />
        </div>
      </div>
    </div>
  );
}
