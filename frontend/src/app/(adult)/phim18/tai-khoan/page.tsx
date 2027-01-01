"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  Bookmark,
  Camera,
  Check,
  CheckCircle2,
  Edit3,
  Film,
  History,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";

import { useViewerSession } from "@/components/auth/ViewerSessionProvider";
import { AdultCreatorAnalyticsTab } from "@/components/adult/AdultCreatorAnalyticsTab";
import { AdultEarningsPayoutSection } from "@/components/adult/AdultEarningsPayoutSection";
import { AdultPinGateWrapper } from "@/components/adult/AdultPinGateWrapper";
import { AdultVideoCard, formatDurationClock } from "@/components/adult/AdultVideoCard";
import {
  ImageCropModal,
  type ImageCropBox,
  type ImageCropConfirmResult,
} from "@/components/profile/ImageCropModal";
import { PersonalInfoSection } from "@/components/profile/ProfileView";
import {
  AvatarWithFrame,
  RoleBadgePill,
  resolveAvatarBadge,
} from "@/components/ui/AvatarWithFrame";
import {
  AdultApiError,
  clearAdultHistory,
  deleteMyAdultVideo,
  disableAdultPin,
  getAdultAccountStatus,
  getAdultPinStatus,
  getMyAdultEarnings,
  listAdultCategories,
  listAdultHistory,
  listAdultSaved,
  listMyAdultVideos,
  resubmitMyAdultVideo,
  setupAdultPin,
  submitUploaderVerification,
  updateAdultAccountProfile,
  updateMyAdultVideo,
} from "@/lib/adult-api";
import type {
  AdultAccountStatus,
  AdultCategory,
  AdultEarningsSummary,
  AdultHistoryEntry,
  AdultPinStatus,
  AdultVideoItem,
  AdultVideoStatus,
  AdultVideoVisibility,
  UploaderVerifyStatus,
} from "@/lib/adult-types";
import { useProfile } from "@/lib/profile";

type AccountTabId =
  | "overview"
  | "analytics"
  | "verification"
  | "videos"
  | "earnings"
  | "history"
  | "saved";

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_BACKGROUND_BYTES = 50 * 1024 * 1024;
const ALLOWED_AVATAR_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const PIN_RE = /^\d{4,6}$/;

function isGifFile(file: File): boolean {
  return file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif");
}

function formatDobOnFile(dob: string | null | undefined, birthYear?: number | null): string {
  const clean = typeof dob === "string" ? dob.trim() : "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (match) return `Đã xác nhận (${match[3]}/${match[2]}/${match[1]})`;
  if (clean) return `Đã xác nhận (${clean})`;
  if (birthYear) return `Đã xác nhận (${birthYear})`;
  return "Đã mở cổng 18+";
}

const STATUS_BADGE: Record<AdultVideoStatus, { label: string; cls: string }> = {
  DRAFT: { label: "Bản nháp", cls: "border-border bg-surface-strong text-muted" },
  UPLOADING: { label: "Đang tải lên", cls: "border-sky-500/40 bg-sky-500/15 text-sky-300" },
  QUEUED: { label: "Trong hàng đợi", cls: "border-sky-500/40 bg-sky-500/15 text-sky-300" },
  PROCESSING: { label: "Đang xử lý HLS", cls: "border-sky-500/40 bg-sky-500/15 text-sky-300" },
  PROCESSING_FAILED: {
    label: "Xử lý thất bại",
    cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  },
  PENDING_REVIEW: {
    label: "Chờ kiểm duyệt",
    cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  CHANGES_REQUESTED: {
    label: "Cần chỉnh sửa",
    cls: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  },
  PUBLISHED: {
    label: "Đã xuất bản",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
  REJECTED: { label: "Bị từ chối", cls: "border-rose-500/40 bg-rose-500/15 text-rose-300" },
  HIDDEN: { label: "Đã ẩn", cls: "border-border bg-surface text-muted" },
};

const VERIFY_BADGE: Record<UploaderVerifyStatus, { label: string; cls: string }> = {
  none: { label: "Chưa đăng ký Uploader", cls: "border-border bg-canvas text-muted" },
  pending: {
    label: "Đang chờ duyệt hồ sơ Uploader",
    cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
  approved: {
    label: "Đã duyệt quyền Uploader",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
  rejected: {
    label: "Hồ sơ Uploader bị từ chối",
    cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  },
  revoked: {
    label: "Đã bị thu hồi quyền",
    cls: "border-red-600/50 bg-red-950/60 text-red-300",
  },
};

function buildBgCropStyle(crop: ImageCropBox | null | undefined): CSSProperties | undefined {
  if (!crop) return undefined;
  if (crop.x === 50 && crop.y === 50 && crop.scale === 1) return undefined;
  return {
    objectPosition: `${crop.x}% ${crop.y}%`,
    transform: `scale(${crop.scale})`,
    transformOrigin: `${crop.x}% ${crop.y}%`,
  };
}

export default function AdultAccountPage() {
  const {
    mode,
    user,
    vipActive,
    vipBgUrl,
    bgCrop,
    communityRole,
    gifAllowed,
    avatarCrop,
    refreshSession,
    pulseNow,
    updateVipBgUrl,
  } = useViewerSession();
  const { profile, update: updateLocalProfile, updateAvatar } = useProfile();
  const [failedBannerUrl, setFailedBannerUrl] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AccountTabId>("overview");
  const [account, setAccount] = useState<AdultAccountStatus | null>(null);
  const [videos, setVideos] = useState<AdultVideoItem[]>([]);
  const [categories, setCategories] = useState<AdultCategory[]>([]);
  const [historyEntries, setHistoryEntries] = useState<AdultHistoryEntry[]>([]);
  const [savedItems, setSavedItems] = useState<AdultVideoItem[]>([]);
  const [earnings, setEarnings] = useState<AdultEarningsSummary | null>(null);
  const [pinStatus, setPinStatus] = useState<AdultPinStatus | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Chinh sua ho so dong bo /ho-so + @handle
  const [editingProfile, setEditingProfile] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftHandle, setDraftHandle] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string>("");
  const [coverBusy, setCoverBusy] = useState(false);
  const [bgBusy, setBgBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [pendingBgFile, setPendingBgFile] = useState<File | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);

  const canUploadStaticBg =
    mode === "user" && Boolean(vipActive || account?.vipActive || communityRole === "mod" || account?.communityRole === "mod");
  const canUploadGifBg =
    mode === "user" && Boolean(communityRole === "mod" || account?.communityRole === "mod" || gifAllowed);
  const canUploadBg = canUploadStaticBg || canUploadGifBg;

  useEffect(() => {
    if (mode !== "user") return;
    let cancelled = false;
    void fetch("/api/auth/cover", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { data?: { coverUrl?: string } } | null) => {
        if (!cancelled && json?.data?.coverUrl) setCoverUrl(json.data.coverUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const handleCoverUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || mode !== "user" || coverBusy) return;
      setCoverBusy(true);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/auth/cover", { method: "POST", body: fd });
        const json = (await res.json().catch(() => null)) as { data?: { coverUrl?: string }; message?: string } | null;
        if (!res.ok) throw new Error(json?.message || "Không tải được ảnh bìa.");
        setCoverUrl(json?.data?.coverUrl || "");
        setFailedBannerUrl(null);
        setToast({ kind: "ok", text: "Đã cập nhật ảnh bìa hồ sơ." });
      } catch (err) {
        setToast({ kind: "err", text: err instanceof Error ? err.message : "Không tải được ảnh bìa." });
      } finally {
        setCoverBusy(false);
      }
    },
    [coverBusy, mode],
  );

  const handleCoverDelete = useCallback(async () => {
    if (mode !== "user" || coverBusy) return;
    setCoverBusy(true);
    try {
      const res = await fetch("/api/auth/cover", { method: "DELETE" });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(json?.message || "Không xoá được ảnh bìa.");
      setCoverUrl("");
      setFailedBannerUrl(null);
      setToast({ kind: "ok", text: "Đã xoá ảnh bìa hồ sơ." });
    } catch (err) {
      setToast({ kind: "err", text: err instanceof Error ? err.message : "Không xoá được ảnh bìa." });
    } finally {
      setCoverBusy(false);
    }
  }, [coverBusy, mode]);

  const handleBgUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file || mode !== "user" || bgBusy) return;
      if (!canUploadBg) {
        setToast({
          kind: "err",
          text: "Ảnh nền trang web yêu cầu gói SuperVIP, Mod hoặc quyền GIF từ Admin.",
        });
        return;
      }
      const isGif = isGifFile(file);
      if (!ALLOWED_AVATAR_TYPES.has(file.type) && !isGif) {
        setToast({ kind: "err", text: "Chỉ hỗ trợ ảnh định dạng JPG, PNG, WebP hoặc GIF." });
        return;
      }
      if (file.size > MAX_BACKGROUND_BYTES) {
        setToast({ kind: "err", text: "Dung lượng hình nền tối đa 50 MB. Vui lòng chọn ảnh nhỏ hơn." });
        return;
      }
      if (isGif && !canUploadGifBg) {
        setToast({
          kind: "err",
          text: "Chỉ Mod hoặc thành viên được Admin cấp quyền mới được tải lên hình nền GIF động.",
        });
        return;
      }
      if (!isGif && !canUploadStaticBg) {
        setToast({
          kind: "err",
          text: "Tài khoản của bạn được cấp quyền tải ảnh GIF động; ảnh tĩnh yêu cầu VIP hoặc Mod.",
        });
        return;
      }
      setToast(null);
      setPendingBgFile(file);
    },
    [bgBusy, canUploadBg, canUploadGifBg, canUploadStaticBg, mode],
  );

  const handleConfirmBgCrop = useCallback(
    async (result: ImageCropConfirmResult) => {
      if (!canUploadBg || mode !== "user" || bgBusy) return;
      setBgBusy(true);
      setToast(null);
      try {
        const fd = new FormData();
        fd.append("file", result.file);
        fd.append("cropX", String(result.crop.x));
        fd.append("cropY", String(result.crop.y));
        fd.append("cropScale", String(result.crop.scale));
        const res = await fetch("/api/auth/background", { method: "POST", body: fd });
        const json = (await res.json().catch(() => null)) as {
          data?: { vipBgUrl?: string | null; backgroundUrl?: string | null; url?: string | null };
          vipBgUrl?: string | null;
          message?: string;
        } | null;
        if (!res.ok) throw new Error(json?.message || "Không tải được ảnh nền web.");
        const nextUrl =
          json?.data?.vipBgUrl ??
          json?.data?.backgroundUrl ??
          json?.data?.url ??
          json?.vipBgUrl ??
          null;
        if (nextUrl) {
          updateVipBgUrl(nextUrl);
        }
        setFailedBannerUrl(null);
        await refreshSession();
        await pulseNow(true);
        setPendingBgFile(null);
        setToast({ kind: "ok", text: "Đã cập nhật ảnh nền trang web đồng bộ." });
      } catch (err) {
        setToast({ kind: "err", text: err instanceof Error ? err.message : "Không tải được ảnh nền web." });
      } finally {
        setBgBusy(false);
      }
    },
    [bgBusy, canUploadBg, mode, pulseNow, refreshSession, updateVipBgUrl],
  );

  const handleBgDelete = useCallback(async () => {
    if (!canUploadBg || mode !== "user" || bgBusy) return;
    setBgBusy(true);
    setToast(null);
    try {
      const res = await fetch("/api/auth/background", { method: "DELETE" });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) throw new Error(json?.message || "Không xoá được ảnh nền web.");
      updateVipBgUrl(null);
      setFailedBannerUrl(null);
      await refreshSession();
      await pulseNow(true);
      setToast({ kind: "ok", text: "Đã xoá ảnh nền tuỳ biến." });
    } catch (err) {
      setToast({ kind: "err", text: err instanceof Error ? err.message : "Không xoá được ảnh nền web." });
    } finally {
      setBgBusy(false);
    }
  }, [bgBusy, canUploadBg, mode, pulseNow, refreshSession, updateVipBgUrl]);

  // Quan ly ma PIN nhanh
  const [pinOpen, setPinOpen] = useState(false);
  const [pinValue, setPinValue] = useState("");
  const [pinBusy, setPinBusy] = useState(false);

  // Ho so Uploader
  const [emailInput, setEmailInput] = useState("");
  const [fullName, setFullName] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);

  // Sua / xoa video
  const [editingVideo, setEditingVideo] = useState<AdultVideoItem | null>(null);
  const [editMode, setEditMode] = useState<"edit" | "resubmit">("edit");
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editCat, setEditCat] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editVisibility, setEditVisibility] = useState<AdultVideoVisibility>("PUBLIC");
  const [editBusy, setEditBusy] = useState(false);
  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null);
  const [armedClearHistory, setArmedClearHistory] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [acc, vids, cats, earn, hist, saved, pinResult] = await Promise.all([
        getAdultAccountStatus(),
        listMyAdultVideos().catch(() => []),
        listAdultCategories().catch(() => []),
        getMyAdultEarnings().catch(() => null),
        listAdultHistory().catch(() => []),
        listAdultSaved().catch(() => []),
        getAdultPinStatus()
          .then((data) => ({ ok: true as const, data }))
          .catch((err: unknown) => ({ ok: false as const, err })),
      ]);
      setAccount(acc);
      setEmailInput((prev) => prev || acc.email || user?.email || "");
      setVideos(vids);
      setCategories(cats.filter((c) => c.enabled && c.slug !== "hentai"));
      if (earn) {
        setEarnings(earn);
      }
      setHistoryEntries(hist);
      setSavedItems(saved);
      if (pinResult.ok) {
        setPinStatus(pinResult.data);
        setPinError(null);
      } else {
        setPinStatus(null);
        setPinError(
          pinResult.err instanceof AdultApiError
            ? pinResult.err.message
            : "Không kiểm tra được trạng thái khóa PIN. Vui lòng thử lại.",
        );
      }
      setError(null);
    } catch (err) {
      setError(
        err instanceof AdultApiError
          ? err.message
          : "Không tải được thông tin tài khoản VuaPhimX.",
      );
    } finally {
      setLoading(false);
    }
  }, [user?.email]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [acc, vids, cats, earn, hist, saved, pinResult] = await Promise.all([
          getAdultAccountStatus(),
          listMyAdultVideos().catch(() => []),
          listAdultCategories().catch(() => []),
          getMyAdultEarnings().catch(() => null),
          listAdultHistory().catch(() => []),
          listAdultSaved().catch(() => []),
          getAdultPinStatus()
            .then((data) => ({ ok: true as const, data }))
            .catch((err: unknown) => ({ ok: false as const, err })),
        ]);
        if (cancelled) return;
        setAccount(acc);
        setEmailInput((prev) => prev || acc.email || user?.email || "");
        setVideos(vids);
        setCategories(cats.filter((c) => c.enabled && c.slug !== "hentai"));
        if (earn) {
          setEarnings(earn);
        }
        setHistoryEntries(hist);
        setSavedItems(saved);
        if (pinResult.ok) {
          setPinStatus(pinResult.data);
          setPinError(null);
        } else {
          setPinStatus(null);
          setPinError(
            pinResult.err instanceof AdultApiError
              ? pinResult.err.message
              : "Không kiểm tra được trạng thái khóa PIN. Vui lòng thử lại.",
          );
        }
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof AdultApiError
              ? err.message
              : "Không tải được thông tin tài khoản VuaPhimX.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [user?.email]);

  const effectiveDisplayName =
    account?.displayName?.trim() || user?.name?.trim() || profile.name || "Thành viên";
  const effectiveHandle = account?.handle?.trim() || "";
  const effectiveAvatarUrl =
    mode === "user"
      ? (account?.avatarUrl ?? user?.avatarUrl ?? profile.avatarUrl ?? null)
      : null;
  const effectiveVip = mode === "user" && Boolean(vipActive || account?.vipActive);
  const effectiveMod =
    mode === "user" && (communityRole === "mod" || account?.communityRole === "mod");
  const avatarBadge = resolveAvatarBadge({
    isVip: effectiveVip,
    communityRole: effectiveMod ? "mod" : "none",
  });

  const canUseGif = Boolean(effectiveMod || gifAllowed);

  const handleAvatarSelect = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || mode !== "user" || avatarBusy) return;

      if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
        setToast({ kind: "err", text: "Chỉ hỗ trợ ảnh JPG, PNG, WebP hoặc GIF." });
        return;
      }
      if (file.type === "image/gif" && !canUseGif) {
        setToast({
          kind: "err",
          text: "Chỉ Mod hoặc thành viên được Admin chỉ định mới được cài ảnh đại diện GIF động.",
        });
        return;
      }
      if (file.size > MAX_AVATAR_BYTES) {
        setToast({ kind: "err", text: "Ảnh đại diện tối đa 5 MB. Vui lòng chọn ảnh nhỏ hơn." });
        return;
      }
      setToast(null);
      setCropFile(file);
    },
    [avatarBusy, canUseGif, mode],
  );

  const handleConfirmAvatarCrop = useCallback(
    async (result: ImageCropConfirmResult) => {
      if (mode !== "user" || avatarBusy) return;
      setAvatarBusy(true);
      setToast(null);
      try {
        const fd = new FormData();
        fd.append("file", result.file);
        fd.append("cropX", String(result.crop.x));
        fd.append("cropY", String(result.crop.y));
        fd.append("cropScale", String(result.crop.scale));
        const res = await fetch("/api/auth/avatar", { method: "POST", body: fd });
        const json = (await res.json().catch(() => null)) as {
          data?: { avatarUrl?: string | null; url?: string | null; user?: { avatarUrl?: string | null } };
          avatarUrl?: string | null;
          message?: string;
        } | null;

        if (!res.ok) {
          setToast({ kind: "err", text: json?.message ?? "Tải ảnh đại diện thất bại." });
          return;
        }

        const nextUrl =
          json?.data?.avatarUrl ??
          json?.data?.user?.avatarUrl ??
          json?.data?.url ??
          json?.avatarUrl ??
          null;
        if (nextUrl) {
          updateAvatar(nextUrl);
          setAccount((prev) => (prev ? { ...prev, avatarUrl: nextUrl } : prev));
        }
        await refreshSession();
        setCropFile(null);
        setToast({ kind: "ok", text: "Đã cập nhật ảnh đại diện đồng bộ toàn hệ thống." });
      } catch {
        setToast({ kind: "err", text: "Không thể kết nối máy chủ khi tải ảnh đại diện." });
      } finally {
        setAvatarBusy(false);
      }
    },
    [avatarBusy, mode, refreshSession, updateAvatar],
  );

  const handleAvatarDelete = useCallback(async () => {
    if (mode !== "user" || avatarBusy) return;
    setAvatarBusy(true);
    setToast(null);
    try {
      const res = await fetch("/api/auth/avatar", { method: "DELETE" });
      if (!res.ok) {
        setToast({ kind: "err", text: "Không xoá được ảnh đại diện." });
        return;
      }
      updateAvatar(null);
      setAccount((prev) => (prev ? { ...prev, avatarUrl: null } : prev));
      setToast({ kind: "ok", text: "Đã xoá ảnh đại diện." });
    } catch {
      setToast({ kind: "err", text: "Không thể kết nối máy chủ khi xoá ảnh." });
    } finally {
      setAvatarBusy(false);
    }
  }, [avatarBusy, mode, updateAvatar]);

  const handleSaveProfile = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (profileBusy) return;
      const cleanName = draftName.trim();
      const cleanHandle = draftHandle.trim().replace(/^@+/, "");
      if (!cleanName) {
        setToast({ kind: "err", text: "Tên hiển thị không được để trống." });
        return;
      }
      setProfileBusy(true);
      setToast(null);
      try {
        const updated = await updateAdultAccountProfile({
          displayName: cleanName,
          handle: cleanHandle || undefined,
        });
        updateLocalProfile({ name: cleanName });
        setAccount(updated);
        setEditingProfile(false);
        await refreshSession();
        setToast({ kind: "ok", text: "Đã lưu tên hiển thị và handle tài khoản." });
      } catch (err) {
        setToast({
          kind: "err",
          text: err instanceof AdultApiError ? err.message : "Không cập nhật được hồ sơ.",
        });
      } finally {
        setProfileBusy(false);
      }
    },
    [draftHandle, draftName, profileBusy, refreshSession, updateLocalProfile],
  );

  const handlePinSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (pinBusy || !pinStatus) return;
      const cleanPin = pinValue.trim();
      if (!PIN_RE.test(cleanPin)) {
        setToast({ kind: "err", text: "Mã PIN phải gồm 4 đến 6 chữ số." });
        return;
      }
      setPinBusy(true);
      setToast(null);
      try {
        const next = pinStatus.hasPin
          ? await disableAdultPin(cleanPin)
          : await setupAdultPin(cleanPin);
        setPinStatus(next);
        setPinError(null);
        setPinValue("");
        setPinOpen(false);
        setToast({
          kind: "ok",
          text: next.hasPin
            ? "Đã bật khóa PIN bảo vệ Lịch sử & Video đã lưu."
            : "Đã tắt khóa PIN bảo vệ.",
        });
      } catch (err) {
        setToast({
          kind: "err",
          text: err instanceof AdultApiError ? err.message : "Không thể cập nhật mã PIN.",
        });
      } finally {
        setPinBusy(false);
      }
    },
    [pinBusy, pinStatus, pinValue],
  );

  const handleSubmitVerification = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (verifyBusy) return;
      if (!fullName.trim()) {
        setToast({ kind: "err", text: "Vui lòng nhập họ tên hoặc nghệ danh." });
        return;
      }
      if (!emailInput.trim()) {
        setToast({ kind: "err", text: "Vui lòng nhập email liên hệ." });
        return;
      }
      if (!termsAccepted) {
        setToast({ kind: "err", text: "Vui lòng xác nhận đủ 18 tuổi và đồng ý Quy định Uploader." });
        return;
      }
      setVerifyBusy(true);
      setToast(null);
      try {
        const fd = new FormData();
        fd.append("email", emailInput.trim());
        fd.append("fullName", fullName.trim());
        fd.append("agreedTerms", "true");
        fd.append("termsAccepted", "true");
        const updated = await submitUploaderVerification(fd);
        setAccount(updated);
        setToast({
          kind: "ok",
          text: "Đã gửi Hồ sơ Uploader. Bộ phận kiểm duyệt sẽ xét duyệt trong 24–72 giờ.",
        });
      } catch (err) {
        setToast({
          kind: "err",
          text:
            err instanceof AdultApiError
              ? err.message
              : "Không gửi được Hồ sơ đăng ký Uploader.",
        });
      } finally {
        setVerifyBusy(false);
      }
    },
    [emailInput, fullName, termsAccepted, verifyBusy],
  );

  const openEditVideo = useCallback(
    (video: AdultVideoItem, mode: "edit" | "resubmit" = "edit") => {
      setEditingVideo(video);
      setEditMode(
        mode === "resubmit" ||
          video.status === "CHANGES_REQUESTED" ||
          video.status === "REJECTED"
          ? "resubmit"
          : "edit",
      );
      setEditTitle(video.title);
      setEditDesc(video.description || "");
      setEditCat(video.categorySlug || categories[0]?.slug || "reels");
      setEditTags((video.tags ?? []).join(", "));
      setEditVisibility(video.visibility === "PRIVATE_AGE_18" ? "PRIVATE_AGE_18" : "PUBLIC");
    },
    [categories],
  );

  const handleSaveVideoEdit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!editingVideo || editBusy) return;
      setEditBusy(true);
      setToast(null);
      try {
        const payload = {
          title: editTitle.trim(),
          description: editDesc.trim(),
          categorySlug: editCat,
          tags: editTags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          visibility: editVisibility,
        };
        if (editMode === "resubmit") {
          await resubmitMyAdultVideo(editingVideo.id, payload);
          setToast({ kind: "ok", text: "Đã cập nhật và gửi duyệt lại video." });
        } else {
          await updateMyAdultVideo(editingVideo.id, payload);
          setToast({ kind: "ok", text: "Đã cập nhật thông tin video." });
        }
        setEditingVideo(null);
        await loadAll();
      } catch (err) {
        setToast({
          kind: "err",
          text: err instanceof AdultApiError ? err.message : "Không lưu được thay đổi video.",
        });
      } finally {
        setEditBusy(false);
      }
    },
    [editBusy, editCat, editDesc, editMode, editTags, editTitle, editVisibility, editingVideo, loadAll],
  );

  const handleDeleteVideo = useCallback(
    async (id: string) => {
      if (armedDeleteId !== id) {
        setArmedDeleteId(id);
        return;
      }
      setArmedDeleteId(null);
      try {
        await deleteMyAdultVideo(id);
        setToast({ kind: "ok", text: "Đã xoá video khỏi tài khoản." });
        await loadAll();
      } catch (err) {
        setToast({
          kind: "err",
          text: err instanceof AdultApiError ? err.message : "Không xoá được video.",
        });
      }
    },
    [armedDeleteId, loadAll],
  );

  const handleClearHistory = useCallback(async () => {
    if (!armedClearHistory) {
      setArmedClearHistory(true);
      return;
    }
    setArmedClearHistory(false);
    try {
      await clearAdultHistory();
      setHistoryEntries([]);
      setToast({ kind: "ok", text: "Đã xóa toàn bộ lịch sử xem VuaPhimX." });
    } catch (err) {
      setToast({
        kind: "err",
        text: err instanceof AdultApiError ? err.message : "Không xóa được lịch sử xem.",
      });
    }
  }, [armedClearHistory]);

  const verifyMeta = useMemo(() => {
    const status = account?.uploaderStatus ?? "none";
    return VERIFY_BADGE[status] ?? VERIFY_BADGE.none;
  }, [account?.uploaderStatus]);

  const canSubmitVerification =
    account && (account.uploaderStatus === "none" || account.uploaderStatus === "rejected");

  const tabs = useMemo<Array<{ id: AccountTabId; label: string; icon: ReactNode; count?: number }>>(
    () => [
      { id: "overview", label: "Tổng quan", icon: <UserCheck className="size-4" /> },
      { id: "analytics", label: "Thống kê", icon: <BarChart3 className="size-4" /> },
      { id: "verification", label: "Hồ sơ Uploader", icon: <ShieldCheck className="size-4" /> },
      {
        id: "videos",
        label: "Video của tôi",
        icon: <Film className="size-4" />,
        count: videos.length,
      },
      { id: "earnings", label: "Thu nhập & Rút tiền", icon: <Wallet className="size-4" /> },
      {
        id: "history",
        label: "Lịch sử xem",
        icon: <History className="size-4" />,
        count: historyEntries.length,
      },
      {
        id: "saved",
        label: "Đã lưu",
        icon: <Bookmark className="size-4" />,
        count: savedItems.length,
      },
    ],
    [historyEntries.length, savedItems.length, videos.length],
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl grid gap-5 lg:grid-cols-[minmax(0,1fr)_240px]">
        <div className="space-y-4">
          <div className="h-36 animate-pulse rounded-3xl bg-surface" />
          <div className="h-64 animate-pulse rounded-3xl bg-surface" />
        </div>
        <div className="h-96 animate-pulse rounded-3xl bg-surface" />
      </div>
    );
  }

  const effectiveAvatarCrop = mode === "user" ? (user?.avatarCrop ?? avatarCrop) : null;
  const effectiveBannerUrl = mode === "user" ? (coverUrl || vipBgUrl) : null;
  const effectiveBgCrop = mode === "user" && !coverUrl ? (user?.bgCrop ?? bgCrop) : null;
  const showBanner = Boolean(effectiveBannerUrl) && failedBannerUrl !== effectiveBannerUrl;

  return (
    <div className="mx-auto max-w-6xl pb-8">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_240px] lg:items-start">
        {/* Cot trai: Banner tom tat + noi dung/stats/tab chinh */}
        <div className="min-w-0 space-y-5 order-2 lg:order-1">
          {/* Header ho so dong bo voi /ho-so kem banner/hinh nen */}
          <section className="overflow-hidden rounded-3xl border border-border bg-surface/90 shadow-xl">
            <div className="relative h-36 w-full overflow-hidden bg-gradient-to-br from-[#1b1610] via-[#0e1017] to-[#17120c] sm:h-48">
              {showBanner ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={effectiveBannerUrl!}
                  alt={`Ảnh nền của ${effectiveDisplayName}`}
                  loading="eager"
                  fetchPriority="high"
                  onError={() => setFailedBannerUrl(effectiveBannerUrl)}
                  style={buildBgCropStyle(effectiveBgCrop)}
                  className="size-full object-cover"
                />
              ) : (
                <div className="size-full bg-[radial-gradient(circle_at_top_right,rgba(201,164,92,0.28),transparent_58%),radial-gradient(circle_at_bottom_left,rgba(180,83,9,0.16),transparent_55%)]" />
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-surface via-surface/35 to-black/25"
              />
              {mode === "user" && (canUploadBg || coverUrl) && (
                <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center justify-end gap-1.5">
                  {canUploadBg && (
                    <>
                      <input ref={coverInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleCoverUpload} className="hidden" />
                      <button
                        type="button"
                        disabled={coverBusy}
                        onClick={() => coverInputRef.current?.click()}
                        className="rounded-md border border-white/20 bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs hover:bg-black/85 disabled:opacity-50"
                      >
                        {coverBusy ? "Đang tải..." : "Đổi ảnh bìa"}
                      </button>
                    </>
                  )}
                  {coverUrl && (
                    <button
                      type="button"
                      disabled={coverBusy}
                      onClick={() => void handleCoverDelete()}
                      className="rounded-md border border-rose-400/40 bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-rose-200 backdrop-blur-xs hover:bg-rose-950/80 disabled:opacity-50"
                    >
                      Xoá bìa
                    </button>
                  )}
                  {canUploadBg && (
                    <>
                      <input ref={bgInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleBgUpload} className="hidden" />
                      <button
                        type="button"
                        disabled={bgBusy}
                        onClick={() => bgInputRef.current?.click()}
                        className="rounded-md border border-white/20 bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-xs hover:bg-black/85 disabled:opacity-50"
                      >
                        {bgBusy ? "Đang tải..." : "Đổi ảnh nền web"}
                      </button>
                      {vipBgUrl && (
                        <button
                          type="button"
                          disabled={bgBusy}
                          onClick={() => void handleBgDelete()}
                          className="rounded-md border border-rose-400/40 bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-rose-200 backdrop-blur-xs hover:bg-rose-950/80 disabled:opacity-50"
                        >
                          Xoá ảnh nền
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 pb-5 pt-4 sm:px-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-wrap items-center gap-3 sm:shrink-0">
                  <AvatarWithFrame
                    src={effectiveAvatarUrl}
                    alt={effectiveDisplayName}
                    fallbackText={effectiveDisplayName}
                    fallbackColor={profile.color}
                    badge={avatarBadge}
                    crop={effectiveAvatarCrop}
                    size={64}
                    containWings
                  >
                    {avatarBusy && (
                      <span className="absolute inset-0 grid place-items-center bg-black/60">
                        <span className="size-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      </span>
                    )}
                  </AvatarWithFrame>
                  {mode === "user" && (
                    <div className="flex flex-col gap-1">
                      <input
                        ref={avatarInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={handleAvatarSelect}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={avatarBusy}
                        onClick={() => avatarInputRef.current?.click()}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-border bg-chip px-2.5 text-[11px] font-semibold text-fg hover:bg-chip-hover disabled:opacity-50"
                      >
                        <Camera className="size-3" />
                        <span>Đổi avatar</span>
                      </button>
                      {effectiveAvatarUrl && (
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={() => void handleAvatarDelete()}
                          className="inline-flex min-h-[26px] items-center justify-center rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                        >
                          Xoá avatar
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  {editingProfile ? (
                    <form onSubmit={handleSaveProfile} className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        required
                        maxLength={40}
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        placeholder="Tên hiển thị"
                        className="h-11 w-full min-w-0 flex-1 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-brand sm:text-sm"
                      />
                      <input
                        type="text"
                        maxLength={32}
                        value={draftHandle}
                        onChange={(e) =>
                          setDraftHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ""))
                        }
                        placeholder="@handle"
                        className="h-11 w-full min-w-0 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-brand sm:w-40 sm:text-sm"
                      />
                      <button
                        type="submit"
                        disabled={profileBusy}
                        className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-bold text-brand-fg transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-105 active:scale-[0.96] disabled:opacity-50"
                      >
                        <Check className="size-4" />
                        <span>Lưu</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingProfile(false)}
                        className="inline-flex h-11 items-center gap-1 rounded-xl border border-border bg-chip px-3.5 text-xs font-semibold text-fg hover:bg-chip-hover"
                      >
                        <X className="size-4" />
                        <span>Huỷ</span>
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="min-w-0 break-words text-xl font-extrabold text-fg sm:text-2xl">
                        {effectiveDisplayName}
                      </h1>
                      {effectiveHandle && (
                        <span className="rounded-full border border-border bg-canvas px-2.5 py-0.5 text-xs font-semibold text-brand">
                          @{effectiveHandle}
                        </span>
                      )}
                      {effectiveVip && (
                        <>
                          <RoleBadgePill badge="vip" size="sm" />
                          <span className="vip-badge-supervip inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-black tracking-wider">
                            SUPERVIP
                          </span>
                        </>
                      )}
                      {effectiveMod && <RoleBadgePill badge="mod" size="sm" />}
                      {mode === "guest" ? (
                        <span className="rounded-full border border-brand/40 bg-brand/15 px-3 py-0.5 text-xs font-semibold text-brand">
                          Tài khoản Khách
                        </span>
                      ) : mode === "user" ? (
                        <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-0.5 text-xs font-semibold text-emerald-400">
                          Thành viên
                        </span>
                      ) : null}
                      {account?.trustedUploader && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                          <ShieldCheck className="size-3" /> Tin cậy
                        </span>
                      )}
                    </div>
                  )}

                  <p className="text-xs text-muted">
                    {mode === "guest"
                      ? "Chế độ Khách · Dữ liệu 18+ được bảo vệ riêng tư"
                      : `${account?.email || user?.email || "Thành viên VuaPhim"} · Đồng bộ tài khoản VuaPhim`}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(effectiveDisplayName);
                        setDraftHandle(effectiveHandle);
                        setEditingProfile(true);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-border bg-chip px-3.5 text-xs font-semibold text-fg transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-chip-hover active:scale-[0.96]"
                    >
                      <Edit3 className="size-3.5" />
                      <span>Sửa tên / handle</span>
                    </button>
                    <Link
                      href="/ho-so"
                      prefetch={false}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-full border border-brand/35 bg-brand/10 px-3.5 text-xs font-semibold text-brand transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-brand/18 active:scale-[0.96]"
                    >
                      <span>Hồ sơ VuaPhim</span>
                      <ArrowUpRight className="size-3.5" />
                    </Link>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-border bg-canvas px-4 text-xs font-semibold text-fg transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-surface-hover active:scale-[0.96]"
                  >
                    <RefreshCw className="size-3.5" />
                    <span>Làm mới</span>
                  </button>
                  {account?.uploaderStatus === "approved" && (
                    <Link
                      href="/phim18/dang-video"
                      prefetch={false}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-brand px-4 text-xs font-bold text-brand-fg shadow-sm transition-[transform,filter] duration-150 ease-[var(--ease-out)] hover:brightness-105 active:scale-[0.96]"
                    >
                      <Upload className="size-4" />
                      <span>Đăng video</span>
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </section>

          {error && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
              {error}
            </div>
          )}

          {toast && (
            <div
              role="status"
              className={`rounded-2xl border px-4 py-3 text-xs font-medium ${
                toast.kind === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-200"
              }`}
            >
              {toast.text}
            </div>
          )}

      {/* Tab 1: Tong quan */}
      {activeTab === "overview" && (
        <div className="space-y-5">
          {account && (
            <section className="grid gap-4 rounded-2xl border border-border bg-surface/80 p-5 sm:grid-cols-3">
              <div className="min-w-0 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Xác minh độ tuổi 18+
                </p>
                <div className="flex items-center gap-2 text-sm font-bold text-fg">
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
                  <span className="min-w-0 break-words">
                    {formatDobOnFile(account.dobOnFile, account.birthYear)}
                  </span>
                </div>
                <p className="truncate text-xs text-muted">ID: {account.userId}</p>
              </div>

              <div className="min-w-0 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Tài khoản liên hệ
                </p>
                <div className="flex items-center gap-2 text-sm font-bold text-fg">
                  <BadgeCheck className="size-4 shrink-0 text-sky-400" />
                  <span className="truncate">{effectiveHandle ? `@${effectiveHandle}` : "Đồng bộ VuaPhim"}</span>
                </div>
                <p className="truncate text-xs text-muted">{account.email || "Chưa thiết lập email"}</p>
              </div>

              <div className="min-w-0 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Trạng thái Uploader
                </p>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${verifyMeta.cls}`}
                >
                  {verifyMeta.label}
                </span>
                {account.rejectReason && (
                  <p className="text-xs text-rose-300">Lý do: {account.rejectReason}</p>
                )}
              </div>
            </section>
          )}

          {/* Quan ly khoa PIN nhanh */}
          <section className="rounded-2xl border border-border bg-surface/80 p-5">
            {pinError || !pinStatus ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-400">
                    <Lock className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-fg">Khoá mã PIN riêng tư (4–6 số)</h2>
                    <p className="break-words text-xs text-rose-300">
                      {pinError || "Không kiểm tra được trạng thái khóa PIN. Vui lòng thử lại."}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAll()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
                >
                  <RefreshCw className="size-4" />
                  <span>Thử lại</span>
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-sky-400/35 bg-sky-500/10 text-sky-400">
                      {pinStatus.hasPin ? <Lock className="size-4" /> : <Unlock className="size-4" />}
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-fg">Khoá mã PIN riêng tư (4–6 số)</h2>
                      <p className="text-xs text-muted">
                        {pinStatus.hasPin
                          ? "Đang bật: yêu cầu nhập PIN khi mở Lịch sử xem & Video đã lưu."
                          : "Chưa bật: thêm lớp bảo vệ bằng mã PIN cho thư viện 18+ của bạn."}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPinValue("");
                      setPinOpen((prev) => !prev);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border bg-canvas px-4 text-xs font-semibold text-fg transition hover:border-sky-400/50"
                  >
                    <KeyRound className="size-4 text-sky-400" />
                    <span>{pinStatus.hasPin ? "Tắt khoá PIN" : "Thiết lập mã PIN"}</span>
                  </button>
                </div>

                {pinOpen && (
                  <form onSubmit={handlePinSubmit} className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={pinValue}
                      onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))}
                      placeholder={pinStatus.hasPin ? "Nhập PIN hiện tại để tắt" : "Nhập mã PIN mới (4–6 số)"}
                      className="h-11 w-full min-w-0 max-w-60 flex-1 rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
                    />
                    <button
                      type="submit"
                      disabled={pinBusy || pinValue.length < 4}
                      className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50"
                    >
                      {pinBusy ? "Đang xử lý..." : pinStatus.hasPin ? "Xác nhận tắt PIN" : "Lưu mã PIN"}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>

          {/* Loi tat nhanh */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => setActiveTab("analytics")}
              className="flex min-h-[72px] items-center justify-between rounded-2xl border border-border bg-surface/80 p-4 text-left transition hover:border-sky-400/50 hover:bg-surface-hover"
            >
              <div className="min-w-0 pr-2">
                <p className="text-xs font-bold text-fg">Thống kê Creator</p>
                <p className="mt-0.5 truncate text-[11px] text-muted">Lượt xem &amp; tương tác thực</p>
              </div>
              <BarChart3 className="size-5 shrink-0 text-sky-400" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("verification")}
              className="flex min-h-[72px] items-center justify-between rounded-2xl border border-border bg-surface/80 p-4 text-left transition hover:border-sky-400/50 hover:bg-surface-hover"
            >
              <div className="min-w-0 pr-2">
                <p className="text-xs font-bold text-fg">Hồ sơ Uploader</p>
                <p className="mt-0.5 truncate text-[11px] text-muted">{verifyMeta.label}</p>
              </div>
              <ShieldCheck className="size-5 shrink-0 text-sky-400" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("earnings")}
              className="flex min-h-[72px] items-center justify-between rounded-2xl border border-border bg-surface/80 p-4 text-left transition hover:border-sky-400/50 hover:bg-surface-hover"
            >
              <div className="min-w-0 pr-2">
                <p className="text-xs font-bold text-fg">Ví &amp; Thu nhập</p>
                <p className="mt-0.5 truncate text-[11px] text-emerald-300">
                  {(earnings?.availableVnd ?? 0).toLocaleString("vi-VN")} ₫ khả dụng
                </p>
              </div>
              <Wallet className="size-5 shrink-0 text-emerald-400" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("saved")}
              className="flex min-h-[72px] items-center justify-between rounded-2xl border border-border bg-surface/80 p-4 text-left transition hover:border-sky-400/50 hover:bg-surface-hover"
            >
              <div className="min-w-0 pr-2">
                <p className="text-xs font-bold text-fg">Video đã lưu</p>
                <p className="mt-0.5 truncate text-[11px] text-muted">{savedItems.length} mục yêu thích</p>
              </div>
              <Bookmark className="size-5 shrink-0 text-sky-400" />
            </button>
          </div>

          {mode === "user" && (
            <PersonalInfoSection
              displayName={effectiveDisplayName}
              user={user}
              onSaved={async (nextName) => {
                if (nextName && nextName !== profile.name) {
                  updateLocalProfile({ name: nextName });
                }
                await refreshSession();
                await loadAll();
              }}
            />
          )}
        </div>
      )}

      {/* Tab Thong ke Creator real-time */}
      {activeTab === "analytics" && (
        <AdultCreatorAnalyticsTab creatorUserId={account?.userId ?? user?.id ?? ""} />
      )}

      {/* Tab 2: Ho so Uploader */}
      {activeTab === "verification" && (
        <section className="space-y-5 rounded-2xl border border-border bg-surface/80 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="size-4 text-sky-400" />
              <h2 className="text-sm font-bold text-fg">
                {account?.uploaderStatus === "rejected"
                  ? "Nộp lại Hồ sơ Uploader"
                  : "Đăng ký quyền Uploader 18+"}
              </h2>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${verifyMeta.cls}`}
            >
              {verifyMeta.label}
            </span>
          </div>

          {canSubmitVerification ? (
            <>
              <p className="text-xs leading-relaxed text-muted">
                Cung cấp họ tên / nghệ danh và email liên hệ để đội ngũ kiểm duyệt xét duyệt quyền
                đăng tải video trên VuaPhimX. Không yêu cầu tải giấy tờ tuỳ thân.
              </p>

              <form onSubmit={handleSubmitVerification} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-fg">
                      Họ tên / Nghệ danh
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Nguyễn Văn A hoặc Nghệ danh"
                      className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-fg">
                      Email liên hệ
                    </label>
                    <input
                      type="email"
                      required
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="email@cuaban.com"
                      className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
                    />
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-canvas/70 p-3.5 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                    className="mt-0.5 size-4 rounded border-border accent-sky-500"
                  />
                  <span>
                    Tôi cam kết đủ 18 tuổi, chịu trách nhiệm về nội dung đăng tải và đồng ý tuyệt
                    đối với{" "}
                    <Link href="/phim18/quy-dinh" className="font-semibold text-sky-400 underline">
                      Quy định Uploader &amp; Nội dung cấm 18+
                    </Link>
                    .
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={verifyBusy}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-6 text-xs font-bold text-white shadow-sm shadow-blue-600/25 transition hover:brightness-110 disabled:opacity-50"
                >
                  <Upload className="size-4" />
                  <span>{verifyBusy ? "Đang gửi hồ sơ..." : "Gửi Hồ sơ Uploader"}</span>
                </button>
              </form>
            </>
          ) : (
            <div className="rounded-xl border border-border bg-canvas/60 p-4 text-xs text-muted">
              {account?.uploaderStatus === "approved"
                ? "Tài khoản của bạn đã được cấp quyền Uploader. Bạn có thể đăng tải video trong mục Đăng video."
                : account?.uploaderStatus === "pending"
                  ? "Hồ sơ Uploader của bạn đang chờ quản trị viên xét duyệt trong 24–72 giờ."
                  : "Quyền Uploader hiện đang bị tạm khóa hoặc thu hồi. Vui lòng liên hệ bộ phận hỗ trợ để biết thêm chi tiết."}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Video cua toi */}
      {activeTab === "videos" && (
        <section className="space-y-4 rounded-2xl border border-border bg-surface/80 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Film className="size-4 text-sky-400" />
              <h2 className="text-sm font-bold text-fg">Video của tôi ({videos.length})</h2>
            </div>
            <Link
              href="/phim18/dang-video"
              className="inline-flex min-h-[38px] items-center gap-1 rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-4 text-xs font-bold text-white transition hover:brightness-110"
            >
              + Tải lên video mới
            </Link>
          </div>

          {videos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-canvas/50 p-8 text-center text-xs text-muted">
              Bạn chưa tải lên video nào trên VuaPhimX.
            </div>
          ) : (
            <div className="space-y-2.5">
              {videos.map((v) => {
                const badge = STATUS_BADGE[v.status] ?? STATUS_BADGE.DRAFT;
                const vidKey = String(v.id);
                const isArmed = armedDeleteId === vidKey;
                return (
                  <div
                    key={vidKey}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-canvas/70 p-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="rounded bg-chip px-1.5 py-0.5 text-[10px] font-bold text-fg">
                          {v.type === "REELS"
                            ? "Reels"
                            : v.type === "HENTAI"
                              ? "Hentai"
                              : v.type === "SHORT_DRAMA"
                                ? "Phim ngắn"
                                : "Video 18+"}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <h3 className="min-w-0 max-w-full truncate text-sm font-bold text-fg">{v.title}</h3>
                      </div>

                      {(v.status === "CHANGES_REQUESTED" || v.status === "REJECTED") &&
                        v.rejectReason && (
                          <p className="flex min-w-0 items-center gap-1.5 break-words text-xs text-amber-300">
                            <AlertTriangle className="size-3.5 shrink-0" />
                            <span className="min-w-0 break-words">Ghi chú duyệt: {v.rejectReason}</span>
                          </p>
                        )}

                      {v.status === "REJECTED" && !v.rejectReason && (
                        <p className="flex items-center gap-1.5 text-xs text-rose-300">
                          <XCircle className="size-3.5 shrink-0" />
                          <span>Video không đạt tiêu chuẩn cộng đồng 18+.</span>
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {(() => {
                        const canEdit = v.status === "DRAFT" || v.status === "CHANGES_REQUESTED";
                        const canResubmit =
                          v.status === "DRAFT" ||
                          v.status === "CHANGES_REQUESTED" ||
                          v.status === "REJECTED";
                        return (
                          <>
                            <button
                              type="button"
                              disabled={!canEdit}
                              onClick={() => openEditVideo(v, v.status === "CHANGES_REQUESTED" ? "resubmit" : "edit")}
                              title={
                                canEdit
                                  ? "Chỉnh sửa thông tin video"
                                  : "Chỉ sửa được video ở trạng thái Bản nháp hoặc Cần chỉnh sửa"
                              }
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-fg transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Edit3 className="size-3.5" />
                              <span>{v.status === "CHANGES_REQUESTED" ? "Sửa & Gửi lại" : "Sửa"}</span>
                            </button>

                            {canResubmit && v.status !== "CHANGES_REQUESTED" && (
                              <button
                                type="button"
                                onClick={() => openEditVideo(v, "resubmit")}
                                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25"
                              >
                                <Upload className="size-3.5" />
                                <span>Gửi duyệt lại</span>
                              </button>
                            )}
                          </>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() => void handleDeleteVideo(vidKey)}
                        className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition ${
                          isArmed
                            ? "border-rose-500 bg-rose-600 text-white"
                            : "border-border bg-surface text-rose-400 hover:border-rose-500/50"
                        }`}
                      >
                        <Trash2 className="size-3.5" />
                        <span>{isArmed ? "Xác nhận xoá?" : "Xoá"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Tab 4: Thu nhap & Rut tien */}
      {activeTab === "earnings" && (
        <AdultEarningsPayoutSection
          earnings={earnings}
          onUpdated={setEarnings}
          onToast={setToast}
        />
      )}

      {/* Tab 5: Lich su xem */}
      {activeTab === "history" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-fg">
                <History className="size-4 text-sky-400" />
                <span>Lịch sử xem 18+ ({historyEntries.length})</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Lưu trữ riêng tư, không đồng bộ ra mục Đang xem ở trang chủ VuaPhim.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/phim18/lich-su"
                className="text-xs font-semibold text-sky-400 hover:underline"
              >
                Mở trang riêng →
              </Link>
              {historyEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearHistory()}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                    armedClearHistory
                      ? "border-rose-500 bg-rose-600 text-white"
                      : "border-border bg-surface text-rose-400 hover:border-rose-500/50"
                  }`}
                >
                  <Trash2 className="size-3.5" />
                  <span>{armedClearHistory ? "Xác nhận xóa hết?" : "Xóa tất cả"}</span>
                </button>
              )}
            </div>
          </div>

          <AdultPinGateWrapper>
            {historyEntries.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-surface/50 p-10 text-center text-xs text-muted">
                Bạn chưa có lịch sử xem nào trong VuaPhimX.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                {historyEntries.map((entry) => {
                  const href =
                    entry.type === "REELS"
                      ? `/phim18/clip-ngan?slug=${encodeURIComponent(entry.slug)}`
                      : `/phim18/xem/${encodeURIComponent(entry.slug)}`;
                  const pct =
                    entry.durationSec > 0
                      ? Math.min(100, Math.round((entry.progressSec / entry.durationSec) * 100))
                      : 0;
                  return (
                    <Link
                      key={`${entry.videoId}:${entry.slug}`}
                      href={href}
                      className="group overflow-hidden rounded-xl border border-border bg-surface/75 transition hover:border-sky-400/50"
                    >
                      <div className="relative aspect-video bg-canvas">
                        {entry.thumbUrl || entry.posterUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={entry.thumbUrl || entry.posterUrl}
                            alt={entry.title}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="grid h-full w-full place-items-center text-muted">
                            <Play className="size-8" />
                          </div>
                        )}
                        <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white">
                          {formatDurationClock(entry.progressSec)} /{" "}
                          {formatDurationClock(entry.durationSec)}
                        </span>
                        <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
                          <div
                            className="h-full bg-gradient-to-r from-sky-400 to-blue-600"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="p-3">
                        <h3 className="line-clamp-2 text-xs font-bold text-fg group-hover:text-sky-400">
                          {entry.title}
                        </h3>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </AdultPinGateWrapper>
        </section>
      )}

      {/* Tab 6: Da luu */}
      {activeTab === "saved" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-extrabold text-fg">
                <Bookmark className="size-4 text-sky-400" />
                <span>Video đã lưu 18+ ({savedItems.length})</span>
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Bộ sưu tập yêu thích riêng tư, tách biệt khỏi mục Đã lưu phổ thông.
              </p>
            </div>
            <Link
              href="/phim18/da-luu"
              className="text-xs font-semibold text-sky-400 hover:underline"
            >
              Mở trang riêng →
            </Link>
          </div>

          <AdultPinGateWrapper>
            {savedItems.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-surface/50 p-10 text-center text-xs text-muted">
                Bạn chưa lưu video nào trong VuaPhimX.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                {savedItems.map((video) => (
                  <AdultVideoCard
                    key={String(video.id)}
                    video={video}
                    aspect={video.type === "REELS" ? "portrait" : "landscape"}
                  />
                ))}
              </div>
            )}
          </AdultPinGateWrapper>
        </section>
      )}

        </div>

        {/* Cot phai: Menu tab gon (da bo card avatar trung lap) */}
        <aside className="order-1 min-w-0 rounded-md border border-border bg-surface/90 p-2.5 shadow-xl lg:order-2 lg:sticky lg:top-20 lg:p-3">
          <nav
            aria-label="Mục tài khoản VuaPhimX"
            className="no-scrollbar flex min-w-0 w-full items-center gap-1.5 overflow-x-auto lg:flex-col lg:items-stretch lg:gap-1 lg:overflow-visible"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  data-tv-focus="true"
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex min-h-[42px] shrink-0 items-center justify-between gap-2 rounded-xl px-3.5 text-xs font-semibold transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] lg:w-full ${
                    active
                      ? "bg-brand/12 text-brand"
                      : "text-muted hover:bg-surface-hover hover:text-fg"
                  }`}
                >
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    {tab.icon}
                    <span>{tab.label}</span>
                  </span>
                  {typeof tab.count === "number" && tab.count > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                        active ? "bg-brand/20 text-brand" : "bg-chip text-fg"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>
      </div>

      {editingVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveVideoEdit}
            className="max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-border bg-surface p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-fg">
                {editMode === "resubmit"
                  ? "Chỉnh sửa & Gửi duyệt lại"
                  : "Cập nhật thông tin video"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingVideo(null)}
                className="text-xs text-muted hover:text-fg"
              >
                Đóng
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg">Tiêu đề</label>
              <input
                type="text"
                required
                maxLength={255}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg">Thể loại</label>
              <select
                value={editCat}
                onChange={(e) => setEditCat(e.target.value)}
                className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              >
                {categories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg">Mô tả</label>
              <textarea
                rows={3}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full rounded-xl border border-border bg-canvas p-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg">
                Thẻ (cách nhau bằng dấu phẩy)
              </label>
              <input
                type="text"
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-fg">
                Chế độ hiển thị
              </label>
              <select
                value={editVisibility}
                onChange={(e) =>
                  setEditVisibility(e.target.value === "PRIVATE_AGE_18" ? "PRIVATE_AGE_18" : "PUBLIC")
                }
                className="h-11 w-full rounded-xl border border-border bg-canvas px-3 text-base text-fg outline-none focus:border-sky-400 sm:text-xs"
              >
                <option value="PUBLIC">Công khai (Tất cả thành viên 18+)</option>
                <option value="PRIVATE_AGE_18">Riêng tư (Chỉ tài khoản đã xác minh &ge;18 tuổi)</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingVideo(null)}
                className="h-10 rounded-xl border border-border bg-canvas px-4 text-xs font-semibold text-muted hover:text-fg"
              >
                Huỷ
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="h-10 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-5 text-xs font-bold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {editBusy
                  ? "Đang lưu..."
                  : editMode === "resubmit"
                    ? "Lưu & Gửi duyệt lại"
                    : "Lưu thay đổi"}
              </button>
            </div>
          </form>
        </div>
      )}

      <ImageCropModal
        open={Boolean(cropFile)}
        file={cropFile}
        variant="avatar"
        title="Căn chỉnh ảnh đại diện"
        onCancel={() => {
          if (!avatarBusy) setCropFile(null);
        }}
        onConfirm={handleConfirmAvatarCrop}
        busy={avatarBusy}
      />

      <ImageCropModal
        open={Boolean(pendingBgFile)}
        file={pendingBgFile}
        variant="background"
        title="Căn chỉnh ảnh nền"
        onCancel={() => {
          if (!bgBusy) setPendingBgFile(null);
        }}
        onConfirm={handleConfirmBgCrop}
        busy={bgBusy}
      />
    </div>
  );
}
