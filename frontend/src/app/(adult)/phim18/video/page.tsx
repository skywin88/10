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

export default function AdultLongVideosPage() {
  return (
    <Suspense fallback={<CatalogLoadingFallback />}>
      <AdultCatalogBrowser
        title="Phim sex 18+"
        subtitle="Kho video độ phân giải cao đã qua kiểm duyệt."
        fixedType="MOVIE_18"
      />
    </Suspense>
  );
}
