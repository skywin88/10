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

export default async function AdultCategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <Suspense fallback={<CatalogLoadingFallback />}>
      <AdultCatalogBrowser
        title="Thể loại"
        subtitle="Lọc nội dung theo danh mục đã chọn."
        fixedType="ALL"
        fixedCategorySlug={decodeURIComponent(slug)}
      />
    </Suspense>
  );
}
