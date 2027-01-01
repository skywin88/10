import { Suspense } from "react";

import { AdultCatalogBrowser } from "@/components/adult/AdultCatalogBrowser";

function CatalogLoadingFallback() {
  return (
    <div className="w-full space-y-5">
      <div className="h-16 animate-pulse rounded-2xl bg-surface" />
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, idx) => (
          <div key={idx} className="aspect-video animate-pulse rounded-2xl bg-surface" />
        ))}
      </div>
    </div>
  );
}

export default function AdultLatestPage() {
  return (
    <Suspense fallback={<CatalogLoadingFallback />}>
      <AdultCatalogBrowser
        title="Mới cập nhật 18+"
        subtitle="Toàn bộ nội dung mới được duyệt và phát hành gần đây."
        fixedType="ALL"
      />
    </Suspense>
  );
}
