import { cookies } from "next/headers";

import { MemberOnlyGate } from "@/components/auth/MemberOnlyGate";
import { SocialFriendsWorkspace } from "@/components/social/SocialFriendsWorkspace";
import { verifyViewerCookie, VIEWER_COOKIE_NAME } from "@/lib/viewer-auth";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Bạn bè & Tin nhắn",
  description: "Quản lý bạn bè, lời mời kết bạn, danh sách chặn và nhắn tin trực tiếp.",
};

export default async function FriendsPage() {
  const cookieStore = await cookies();
  const session = await verifyViewerCookie(cookieStore.get(VIEWER_COOKIE_NAME)?.value);
  if (session?.mode !== "user") {
    return (
      <MemberOnlyGate
        title="Tài khoản Khách không sử dụng được tính năng Bạn bè & Tin nhắn"
        description="Bạn phải đăng ký hoặc đăng nhập tài khoản thành viên mới quản lý bạn bè và nhắn tin trực tiếp được. Bấm Đăng xuất để chuyển sang trang đăng ký / đăng nhập."
        nextPath="/ban-be"
      />
    );
  }

  return <SocialFriendsWorkspace variant="site" />;
}
