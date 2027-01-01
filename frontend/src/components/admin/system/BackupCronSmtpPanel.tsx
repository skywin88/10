"use client";

import { useCallback, useState, type ChangeEvent, type FormEvent } from "react";

import { relativeTime } from "@/lib/format";

import { AdminApiError } from "../shared/admin-api";
import { hasAdminPerm, type AdminAuthUser } from "../shared/admin-types";
import { ArchiveZipIcon, DownloadIcon, RefreshIcon, UploadIcon } from "../shared/AdminIcons";
import {
  exportBackupZip,
  restoreBackupZip,
  runCronJob,
  toggleCronJob,
  updateAutoBackupConfig,
} from "../shared/ops-monetization-api";
import type {
  AutoBackupConfig,
  BackupRestoreResult,
  CronJobState,
  OpsOverview,
  SmtpConfigView,
} from "../shared/ops-monetization-types";
import { formatFileSize } from "../shared/studio-defaults";
import { SmtpAlertCard } from "./SmtpAlertCard";

const AUTO_BACKUP_CRON_ID = "auto-backup-r2";

const DEFAULT_AUTO_BACKUP: AutoBackupConfig = {
  enabled: true,
  intervalMinutes: 360,
  retentionDays: 14,
  includeMedia: true,
  r2Bucket: "vuaphim-backup",
  lastBackupAt: "",
  lastBackupKey: "",
  lastBackupStatus: "idle",
  lastBackupSummary: "",
};

const COMPACT_INPUT_CLS =
  "rounded-xl border border-border bg-canvas px-3 py-2 text-xs text-fg outline-none focus:border-brand/60 disabled:opacity-60";

interface AutoBackupR2CardProps {
  canEdit: boolean;
  canRun: boolean;
  r2Ready: boolean;
  initial: AutoBackupConfig;
  running: boolean;
  onRunNow: () => void;
  onSaved: () => void;
  onNotify: (kind: "ok" | "err", text: string) => void;
}

function AutoBackupR2Card({
  canEdit,
  canRun,
  r2Ready,
  initial,
  running,
  onRunNow,
  onSaved,
  onNotify,
}: AutoBackupR2CardProps) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [intervalMinutes, setIntervalMinutes] = useState(String(initial.intervalMinutes));
  const [retentionDays, setRetentionDays] = useState(String(initial.retentionDays));
  const [includeMedia, setIncludeMedia] = useState(initial.includeMedia);
  const [r2Bucket, setR2Bucket] = useState(initial.r2Bucket || "vuaphim-backup");
  const [saving, setSaving] = useState(false);

  const handleSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!canEdit || saving) return;
      const parsedInterval = Math.max(15, Math.min(10080, Math.round(Number(intervalMinutes) || 360)));
      const parsedRetention = Math.max(1, Math.min(90, Math.round(Number(retentionDays) || 14)));
      const bucket = r2Bucket.trim() || "vuaphim-backup";
      setSaving(true);
      try {
        await updateAutoBackupConfig({
          enabled,
          intervalMinutes: parsedInterval,
          retentionDays: parsedRetention,
          includeMedia,
          r2Bucket: bucket,
        });
        setIntervalMinutes(String(parsedInterval));
        setRetentionDays(String(parsedRetention));
        setR2Bucket(bucket);
        onNotify("ok", "Đã lưu cấu hình sao lưu tự động lên Cloudflare R2.");
        onSaved();
      } catch (err) {
        onNotify(
          "err",
          err instanceof AdminApiError ? err.message : "Không lưu được cấu hình sao lưu R2.",
        );
      } finally {
        setSaving(false);
      }
    },
    [canEdit, enabled, includeMedia, intervalMinutes, onNotify, onSaved, r2Bucket, retentionDays, saving],
  );

  const statusTone =
    initial.lastBackupStatus === "ok"
      ? "bg-emerald-500/20 text-emerald-300"
      : initial.lastBackupStatus === "error"
        ? "bg-red-500/20 text-red-300"
        : initial.lastBackupStatus === "warning"
          ? "bg-amber-500/20 text-amber-300"
          : "bg-chip text-muted";

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4 rounded-2xl border border-border bg-surface/80 p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand">
            <ArchiveZipIcon width={20} height={20} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-fg">
                Sao lưu tự động lên Cloudflare R2 (<code>{initial.r2Bucket || "vuaphim-backup"}</code>)
              </h3>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  r2Ready ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
                }`}
              >
                {r2Ready ? "R2 sẵn sàng" : "Chờ khoá BACKUP_R2_*"}
              </span>
            </div>
            <p className="mt-0.5 text-muted">
              Tự động đóng gói PostgreSQL (tùy chọn kèm media, tuyệt đối không kèm bí mật), tải lên R2 và dọn các bản cũ quá hạn.
            </p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 rounded-full border border-border bg-canvas/60 px-3 py-1.5 font-semibold text-fg">
          <input
            type="checkbox"
            checked={enabled}
            disabled={!canEdit || saving}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-brand"
          />
          <span>{enabled ? "Đang bật tự động" : "Đang tắt tự động"}</span>
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="block">
          <span className="font-semibold text-fg">Chu kỳ (phút)</span>
          <input
            type="number"
            min={15}
            max={10080}
            value={intervalMinutes}
            disabled={!canEdit || saving}
            onChange={(e) => setIntervalMinutes(e.target.value)}
            className={`mt-1 w-full ${COMPACT_INPUT_CLS}`}
          />
          <span className="mt-0.5 block text-[10px] text-muted">Mặc định 360 phút (6 giờ), từ 15–10080</span>
        </label>
        <label className="block">
          <span className="font-semibold text-fg">Giữ lại (ngày)</span>
          <input
            type="number"
            min={1}
            max={90}
            value={retentionDays}
            disabled={!canEdit || saving}
            onChange={(e) => setRetentionDays(e.target.value)}
            className={`mt-1 w-full ${COMPACT_INPUT_CLS}`}
          />
          <span className="mt-0.5 block text-[10px] text-muted">Tự xoá bản cũ trên R2 sau 1–90 ngày</span>
        </label>
        <label className="block">
          <span className="font-semibold text-fg">Bucket R2</span>
          <input
            type="text"
            value={r2Bucket}
            disabled={!canEdit || saving}
            onChange={(e) => setR2Bucket(e.target.value)}
            placeholder="vuaphim-backup"
            className={`mt-1 w-full ${COMPACT_INPUT_CLS}`}
          />
          <span className="mt-0.5 block text-[10px] text-muted">Mặc định: vuaphim-backup</span>
        </label>
      </div>

      <label className="flex items-start gap-2 rounded-xl border border-border bg-canvas/50 p-3 text-fg">
        <input
          type="checkbox"
          checked={includeMedia}
          disabled={!canEdit || saving}
          onChange={(e) => setIncludeMedia(e.target.checked)}
          className="mt-0.5 accent-brand"
        />
        <span>
          Kèm media người dùng (<code>viewer-avatars</code>, <code>viewer-backgrounds</code>,{" "}
          <code>watch-room-media</code>)
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 p-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-fg">Lần backup gần nhất:</span>
            <span className="text-muted" suppressHydrationWarning>
              {initial.lastBackupAt
                ? relativeTime(initial.lastBackupAt) ?? initial.lastBackupAt
                : "Chưa chạy"}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone}`}>
              {initial.lastBackupStatus || "idle"}
            </span>
          </div>
          {initial.lastBackupKey && (
            <p className="truncate font-mono text-[10px] text-muted">{initial.lastBackupKey}</p>
          )}
          {initial.lastBackupSummary && (
            <p className="text-[11px] text-fg/85">{initial.lastBackupSummary}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="rounded-full bg-brand px-4 py-2 font-bold text-brand-fg transition hover:brightness-110 disabled:opacity-45"
            >
              {saving ? "Đang lưu…" : "Lưu cấu hình"}
            </button>
          )}
          {canRun && (
            <button
              type="button"
              disabled={running}
              onClick={onRunNow}
              className="rounded-full bg-chip px-4 py-2 font-bold text-fg transition hover:bg-chip-hover disabled:opacity-45"
            >
              {running ? "Đang backup…" : "Backup ngay"}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

interface BackupCronSmtpPanelProps {
  user: AdminAuthUser;
  overview: OpsOverview | null;
  error: string | null;
  onCronsUpdated: (nextCrons: CronJobState[]) => void;
  onSmtpUpdated: (nextSmtp: SmtpConfigView) => void;
  onNotify: (kind: "ok" | "err", text: string) => void;
  onRefresh: () => void;
}

export function BackupCronSmtpPanel({
  user,
  overview,
  error,
  onCronsUpdated,
  onSmtpUpdated,
  onNotify,
  onRefresh,
}: BackupCronSmtpPanelProps) {
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [includeMedia, setIncludeMedia] = useState(true);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);
  const [busyCronId, setBusyCronId] = useState<string | null>(null);
  const [cronIntervals, setCronIntervals] = useState<Record<string, string>>({});

  const canEdit = hasAdminPerm(user, "system", "edit");
  const canRunCron = hasAdminPerm(user, "system", "create");

  const handleDownloadBackup = useCallback(async () => {
    if (downloadingZip) return;
    setDownloadingZip(true);
    try {
      const fileName = await exportBackupZip({ includeMedia, includeSecrets });
      onNotify("ok", `Đã tải về bản sao lưu hệ thống: ${fileName}`);
    } catch (err) {
      onNotify("err", err instanceof AdminApiError ? err.message : "Không tải được bản sao lưu ZIP.");
    } finally {
      setDownloadingZip(false);
    }
  }, [downloadingZip, includeMedia, includeSecrets, onNotify]);

  const handlePickRestoreFile = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null;
    setRestoreFile(picked);
    setRestoreConfirm(false);
    setRestoreResult(null);
  }, []);

  const handleRestoreBackup = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!canEdit || !restoreFile || !restoreConfirm || restoring) return;
      setRestoring(true);
      try {
        const res = await restoreBackupZip(restoreFile);
        setRestoreResult(res);
        setRestoreConfirm(false);
        onNotify(
          "ok",
          `Đã khôi phục ${res.fileCount} tệp cấu hình (${formatFileSize(res.totalBytes)}).`,
        );
        onRefresh();
      } catch (err) {
        onNotify("err", err instanceof AdminApiError ? err.message : "Khôi phục từ tệp ZIP thất bại.");
      } finally {
        setRestoring(false);
      }
    },
    [canEdit, onNotify, onRefresh, restoreConfirm, restoreFile, restoring],
  );

  const handleToggleCron = useCallback(
    async (job: CronJobState) => {
      if (!canEdit || busyCronId || !overview) return;
      setBusyCronId(job.id);
      try {
        const updated = await toggleCronJob(job.id, !job.enabled, job.intervalMinutes);
        onCronsUpdated(overview.crons.map((c) => (c.id === updated.id ? updated : c)));
        if (job.id === AUTO_BACKUP_CRON_ID) onRefresh();
        onNotify("ok", `${updated.enabled ? "Đã bật" : "Đã tạm dừng"} tác vụ "${updated.name}".`);
      } catch (err) {
        onNotify("err", err instanceof AdminApiError ? err.message : "Không đổi được trạng thái Cron.");
      } finally {
        setBusyCronId(null);
      }
    },
    [busyCronId, canEdit, onCronsUpdated, onNotify, onRefresh, overview],
  );

  const handleSaveCronInterval = useCallback(
    async (job: CronJobState) => {
      if (!canEdit || busyCronId || !overview) return;
      const raw = cronIntervals[job.id];
      const minInterval = job.id === AUTO_BACKUP_CRON_ID ? 15 : 5;
      const parsed = Math.max(minInterval, Math.min(10080, Math.round(Number(raw ?? job.intervalMinutes) || job.intervalMinutes)));
      setBusyCronId(job.id);
      try {
        const updated = await toggleCronJob(job.id, job.enabled, parsed);
        onCronsUpdated(overview.crons.map((c) => (c.id === updated.id ? updated : c)));
        setCronIntervals((prev) => {
          const next = { ...prev };
          delete next[job.id];
          return next;
        });
        if (job.id === AUTO_BACKUP_CRON_ID) onRefresh();
        onNotify("ok", `Đã cập nhật chu kỳ "${updated.name}" thành mỗi ${updated.intervalMinutes} phút.`);
      } catch (err) {
        onNotify("err", err instanceof AdminApiError ? err.message : "Không cập nhật được chu kỳ Cron.");
      } finally {
        setBusyCronId(null);
      }
    },
    [busyCronId, canEdit, cronIntervals, onCronsUpdated, onNotify, onRefresh, overview],
  );

  const handleRunCron = useCallback(
    async (job: CronJobState) => {
      if (!canRunCron || busyCronId || !overview) return;
      setBusyCronId(job.id);
      try {
        const updated = await runCronJob(job.id);
        onCronsUpdated(overview.crons.map((c) => (c.id === updated.id ? updated : c)));
        if (job.id === AUTO_BACKUP_CRON_ID) onRefresh();
        onNotify("ok", `Đã chạy "${updated.name}": ${updated.lastSummary || updated.lastStatus}`);
      } catch (err) {
        onNotify("err", err instanceof AdminApiError ? err.message : "Chạy tác vụ Cron thất bại.");
      } finally {
        setBusyCronId(null);
      }
    },
    [busyCronId, canRunCron, onCronsUpdated, onNotify, onRefresh, overview],
  );

  const handleRunAutoBackupNow = useCallback(() => {
    if (!overview) return;
    const job = overview.crons.find((c) => c.id === AUTO_BACKUP_CRON_ID);
    if (job) {
      void handleRunCron(job);
      return;
    }
    if (!canRunCron || busyCronId) return;
    setBusyCronId(AUTO_BACKUP_CRON_ID);
    void runCronJob(AUTO_BACKUP_CRON_ID)
      .then((updated) => {
        onNotify("ok", `Đã chạy "${updated.name}": ${updated.lastSummary || updated.lastStatus}`);
        onRefresh();
      })
      .catch((err) => {
        onNotify("err", err instanceof AdminApiError ? err.message : "Backup tự động thất bại.");
      })
      .finally(() => setBusyCronId(null));
  }, [busyCronId, canRunCron, handleRunCron, onNotify, onRefresh, overview]);

  if (error) {
    return (
      <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-300">
        {error}
      </div>
    );
  }
  if (!overview) return <div className="skeleton h-80 rounded-2xl" />;

  const autoBackupConfig = overview.autoBackup ?? DEFAULT_AUTO_BACKUP;

  return (
    <div className="space-y-6 text-xs">
      <AutoBackupR2Card
        key={JSON.stringify(autoBackupConfig)}
        canEdit={canEdit}
        canRun={canRunCron}
        r2Ready={Boolean(overview.autoBackupR2Ready)}
        initial={autoBackupConfig}
        running={busyCronId === AUTO_BACKUP_CRON_ID}
        onRunNow={handleRunAutoBackupNow}
        onSaved={onRefresh}
        onNotify={onNotify}
      />

      <section className="grid gap-5 rounded-2xl border border-border bg-surface/80 p-6 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand">
              <ArchiveZipIcon width={20} height={20} />
            </span>
            <div>
              <h2 className="text-base font-bold text-fg">
                {overview.backupStatus?.postgresEnabled
                  ? "Sao lưu Toàn bộ PostgreSQL & Media (.zip)"
                  : "Sao lưu Cấu hình Toàn hệ thống (.zip)"}
              </h2>
              <p className="mt-0.5 text-muted">
                {overview.backupStatus?.postgresEnabled ? (
                  <>
                    Đóng gói trực tiếp{" "}
                    <strong className="text-fg">{overview.backupStatus.appTableCount}</strong> bảng{" "}
                    <code className="text-fg">app.*</code> (gồm{" "}
                    <strong className="text-fg">{overview.backupStatus.viewerCount}</strong> tài khoản,{" "}
                    <strong className="text-fg">{overview.backupStatus.staffCount}</strong> nhân viên) +{" "}
                    <strong className="text-fg">{overview.backupStatus.adultTableCount}</strong> bảng{" "}
                    <code className="text-fg">/phim18</code> kèm kiểm tra SHA-256.
                  </>
                ) : (
                  <>
                    Đóng gói an toàn {overview.backupFiles.length} tệp cấu hình trong{" "}
                    <code className="text-fg">/app/data</code> (không gồm bí mật khoá API / mật khẩu SMTP).
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border bg-canvas/50 p-3">
            <label className="flex items-start gap-2 text-fg">
              <input
                type="checkbox"
                checked={includeMedia}
                onChange={(e) => setIncludeMedia(e.target.checked)}
                className="mt-0.5 accent-brand"
              />
              <span>
                Kèm thư mục ảnh/media ({overview.backupStatus?.mediaFileCount ?? 0} tệp: avatar, nền hồ sơ, media)
              </span>
            </label>
            {overview.backupStatus?.postgresEnabled && (
              <label className="flex items-start gap-2 text-muted">
                <input
                  type="checkbox"
                  checked={includeSecrets}
                  onChange={(e) => setIncludeSecrets(e.target.checked)}
                  className="mt-0.5 accent-amber-500"
                />
                <span>
                  Kèm khoá ký phiên (<code className="text-amber-300">app.app_secret</code>) — chỉ bật khi chuyển VPS mới
                </span>
              </label>
            )}
          </div>

          {!overview.backupStatus?.postgresEnabled && overview.backupFiles.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {overview.backupFiles.map((file) => (
                <code key={file} className="rounded bg-canvas px-2 py-0.5 text-[10px] text-muted">
                  {file}
                </code>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={downloadingZip}
            onClick={() => void handleDownloadBackup()}
            className="inline-flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 font-bold text-brand-fg transition hover:brightness-110 disabled:opacity-45"
          >
            <DownloadIcon width={15} height={15} />
            <span>{downloadingZip ? "Đang đóng gói ZIP…" : "Tải về Backup (.zip)"}</span>
          </button>
        </div>

        <form onSubmit={handleRestoreBackup} className="space-y-3 rounded-xl border border-border bg-canvas/60 p-4">
          <div className="flex items-center gap-2">
            <UploadIcon width={16} height={16} className="text-amber-300" />
            <h3 className="text-sm font-bold text-fg">
              {overview.backupStatus?.postgresEnabled
                ? "Khôi phục PostgreSQL & cấu hình (.zip)"
                : "Khôi phục cấu hình (.zip)"}
            </h3>
          </div>

          <input
            type="file"
            accept=".zip,application/zip"
            disabled={!canEdit || restoring}
            onChange={handlePickRestoreFile}
            className="block w-full text-xs text-muted file:mr-3 file:rounded-full file:border-0 file:bg-chip file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-fg hover:file:bg-chip-hover"
          />

          {restoreFile && (
            <div className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
              <p className="font-semibold text-fg">
                Bước 1 — Đã chọn: <code className="text-brand">{restoreFile.name}</code> (
                {formatFileSize(restoreFile.size)})
              </p>
              <label className="flex items-start gap-2 text-amber-200">
                <input
                  type="checkbox"
                  checked={restoreConfirm}
                  disabled={!canEdit || restoring}
                  onChange={(e) => setRestoreConfirm(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {overview.backupStatus?.postgresEnabled ? (
                    <>
                      Bước 2 — Xác nhận <strong>ghi đè &amp; xóa sạch dữ liệu bảng PostgreSQL hiện tại</strong>{" "}
                      (<code className="text-fg">app.*</code> và <code className="text-fg">/phim18</code>) bằng tệp ZIP này (khuyến nghị đã tải Backup trước).
                    </>
                  ) : (
                    "Bước 2 — Xác nhận ghi đè cấu hình hiện tại bằng tệp ZIP này (khuyến nghị đã tải Backup trước)."
                  )}
                </span>
              </label>
              {canEdit && (
                <button
                  type="submit"
                  disabled={!restoreConfirm || restoring}
                  className="rounded-full bg-amber-500 px-4 py-2 font-bold text-black transition hover:bg-amber-400 disabled:opacity-40"
                >
                  {restoring
                    ? "Đang khôi phục…"
                    : overview.backupStatus?.postgresEnabled
                      ? "Khôi phục PostgreSQL & cấu hình (.zip)"
                      : "Khôi phục cấu hình (.zip)"}
                </button>
              )}
            </div>
          )}

          {restoreResult && (
            <div className="space-y-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-emerald-300">
                  Đã nạp {restoreResult.fileCount} tệp ({formatFileSize(restoreResult.totalBytes)})
                </span>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-3 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/30"
                >
                  <RefreshIcon width={12} height={12} />
                  <span>Làm mới giao diện</span>
                </button>
              </div>
              {restoreResult.restoredFiles.length > 0 && (
                <p className="font-mono text-[11px] text-fg">
                  Tệp khôi phục: {restoreResult.restoredFiles.join(", ")}
                </p>
              )}
            </div>
          )}
        </form>
      </section>

      <section className="overflow-hidden rounded-2xl border border-border bg-surface/80">
        <div className="border-b border-border px-5 py-4">
          <h3 className="text-sm font-bold text-fg">
            Tác vụ Định kỳ Tự động (Cron Jobs · {overview.crons.length})
          </h3>
          <p className="mt-0.5 text-muted">
            Theo dõi lịch chạy nền, bật/tắt tự động hoặc kích hoạt chạy ngay lập tức.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-b border-border bg-canvas/60 text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">Tác vụ &amp; Mô tả</th>
                <th className="px-4 py-3">Chu kỳ</th>
                <th className="px-4 py-3">Lần chạy cuối</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {overview.crons.map((job) => {
                const isOk = job.lastStatus === "ok" || job.lastStatus === "success";
                const isErr = job.lastStatus === "error" || job.lastStatus === "failed";
                const busy = busyCronId === job.id;
                return (
                  <tr key={job.id} className="hover:bg-surface-hover/50">
                    <td className="px-4 py-3">
                      <p className="font-bold text-fg">{job.name}</p>
                      <p className="text-[11px] text-muted">{job.description}</p>
                    </td>
                    <td className="px-4 py-3">
                      {canEdit ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={job.id === AUTO_BACKUP_CRON_ID ? 15 : 5}
                            max={10080}
                            aria-label={`Chu kỳ phút cho ${job.name}`}
                            value={cronIntervals[job.id] ?? String(job.intervalMinutes)}
                            disabled={busy}
                            onChange={(e) =>
                              setCronIntervals((prev) => ({ ...prev, [job.id]: e.target.value }))
                            }
                            className="w-20 rounded-lg border border-border bg-canvas px-2 py-1 font-mono text-[11px] text-fg outline-none focus:border-brand/60 disabled:opacity-60"
                          />
                          <span className="text-[10px] text-muted">phút</span>
                          <button
                            type="button"
                            disabled={
                              busy ||
                              cronIntervals[job.id] === undefined ||
                              Number(cronIntervals[job.id]) === job.intervalMinutes ||
                              !Number.isFinite(Number(cronIntervals[job.id]))
                            }
                            onClick={() => void handleSaveCronInterval(job)}
                            className="rounded-full bg-chip px-2.5 py-1 text-[10px] font-bold text-fg transition hover:bg-chip-hover disabled:opacity-40"
                          >
                            Lưu
                          </button>
                        </div>
                      ) : (
                        <code className="rounded bg-chip px-2 py-0.5 font-mono text-[11px] text-brand">
                          Mỗi {job.intervalMinutes}p
                        </code>
                      )}
                      <p className="mt-0.5 text-[10px] text-muted">{job.runCount} lần chạy</p>
                    </td>
                    <td className="px-4 py-3 text-muted">
                      <span suppressHydrationWarning>
                        {job.lastRunAt ? relativeTime(job.lastRunAt) ?? job.lastRunAt : "Chưa chạy"}
                      </span>
                      {job.lastSummary && (
                        <p className="mt-0.5 line-clamp-1 text-[10px] text-fg/80">{job.lastSummary}</p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          isOk
                            ? "bg-emerald-500/20 text-emerald-300"
                            : isErr
                              ? "bg-red-500/20 text-red-300"
                              : "bg-chip text-muted"
                        }`}
                      >
                        {job.lastStatus || "idle"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canEdit && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleCron(job)}
                            className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                              job.enabled ? "bg-emerald-500/15 text-emerald-400" : "bg-chip text-muted"
                            }`}
                          >
                            {job.enabled ? "Đang bật" : "Đang tắt"}
                          </button>
                        )}
                        {canRunCron && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRunCron(job)}
                            className="rounded-full bg-brand px-3 py-1 text-[11px] font-bold text-brand-fg hover:brightness-110 disabled:opacity-45"
                          >
                            {busy ? "Đang chạy…" : "Chạy ngay"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <SmtpAlertCard
        key={JSON.stringify(overview.smtp)}
        canEdit={canEdit}
        initial={overview.smtp}
        onSaved={onSmtpUpdated}
        onNotify={onNotify}
      />
    </div>
  );
}
