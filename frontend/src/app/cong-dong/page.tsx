import type { Metadata } from "next";

import { CommunityHubClient } from "@/components/community/CommunityHubClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cộng đồng & Thảo luận",
  description:
    "Diễn đàn thảo luận phim, thông báo từ ban điều hành và phòng chat cộng đồng trực tiếp tại VuaPhim.",
};

export default function CommunityPage() {
  return <CommunityHubClient />;
}
