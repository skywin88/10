"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";

import { useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { CloseIcon } from "@/components/ui/icons";

/** Hop thoai yeu cau phim danh cho tai khoan da dang nhap (POST /api/community/reports). */
export function MovieRequestModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const pathname = usePathname() || "/phimhay";
  const { mode, user } = useViewerSession();
  const isLoggedIn = mode === "user";
  const userName = user?.name ?? "";

  const [movieName, setMovieName] = useState("");
  const [description, setDescription] = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !sending) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, sending]);

  const handleSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const cleanName = movieName.trim();
      if (!isLoggedIn || !cleanName || sending) return;
      setSending(true);
      setFeedback(null);
      try {
        const res = await fetch("/api/community/reports", {
          method: "POST",
          cache: "no-store",
          headers: { "content-type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            provider: "request",
            slug: "yeu-cau-phim",
            movieName: cleanName,
            category: "movie_request",
            description: description.trim(),
            reporterName: userName,
          }),
        });
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          message?: string;
        } | null;
        if (!res.ok || json?.success === false) {
          throw new Error(json?.message ?? "Gửi yêu cầu phim thất bại.");
        }
        setMovieName("");
        setDescription("");
        setFeedback({ ok: true, text: "Đã gửi yêu cầu phim tới quản trị viên. Cảm ơn bạn!" });
      } catch (err) {
        setFeedback({
          ok: false,
          text: err instanceof Error ? err.message : "Gửi yêu cầu phim thất bại.",
        });
      } finally {
        setSending(false);
      }
    },
    [description, isLoggedIn, movieName, sending, userName],
  );

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Yêu cầu phim"
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      <button
        type="button"
        aria-label="Đóng"
        onClick={() => !sending && onClose()}
        className="fixed inset-0 bg-black/75 backdrop-blur-sm"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-surface p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-fg">Yêu cầu phim</h2>
            <p className="mt-0.5 text-xs text-muted">
              Gửi tên phim bạn muốn xem, quản trị viên sẽ đọc và bổ sung nếu có nguồn.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !sending && onClose()}
            aria-label="Đóng"
            className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-hover hover:text-fg"
          >
            <CloseIcon width={16} height={16} />
          </button>
        </div>

        {!isLoggedIn ? (
          <div className="mt-4 space-y-3">
            <p className="rounded-xl border border-border bg-canvas/60 px-3 py-2.5 text-sm text-muted">
              Vui lòng đăng nhập tài khoản để gửi yêu cầu phim.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 rounded-full border border-border bg-chip px-4 text-xs font-semibold text-fg hover:bg-chip-hover"
              >
                Đóng
              </button>
              <Link
                href={`/login?next=${encodeURIComponent(pathname)}`}
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-full bg-brand px-4 text-xs font-bold text-brand-fg hover:brightness-110"
              >
                Đăng nhập
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3">
            <div>
              <label htmlFor="movie-request-name" className="block text-xs font-semibold text-fg">
                Tên phim <span className="text-red-400">*</span>
              </label>
              <input
                id="movie-request-name"
                value={movieName}
                onChange={(e) => setMovieName(e.target.value)}
                required
                maxLength={200}
                placeholder="Ví dụ: Dune: Part Two (2024)"
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-fg outline-none focus:border-brand"
              />
            </div>

            <div>
              <label htmlFor="movie-request-note" className="block text-xs font-semibold text-fg">
                Yêu cầu kèm theo (tuỳ chọn)
              </label>
              <textarea
                id="movie-request-note"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Năm phát hành, Vietsub / Thuyết minh, link tham khảo..."
                className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-fg outline-none focus:border-brand"
              />
            </div>

            {feedback && (
              <p
                className={`rounded-xl px-3 py-2 text-xs font-medium ${
                  feedback.ok
                    ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : "border border-red-500/40 bg-red-500/10 text-red-300"
                }`}
              >
                {feedback.text}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={sending}
                onClick={onClose}
                className="h-9 rounded-full border border-border bg-chip px-4 text-xs font-semibold text-fg hover:bg-chip-hover disabled:opacity-50"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={!movieName.trim() || sending}
                className="h-9 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg hover:brightness-110 disabled:opacity-50"
              >
                {sending ? "Đang gửi..." : "Gửi yêu cầu"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
