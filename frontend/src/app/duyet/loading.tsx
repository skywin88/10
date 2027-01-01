import { MovieGridSkeleton } from "@/components/movie/MovieGrid";

export default function BrowseLoading() {
  return (
    <div
      className="px-5 pb-14 pt-6 sm:px-8 md:pt-8 lg:px-12"
      aria-busy="true"
      aria-label="Đang tải kho phim"
    >
      <span className="sr-only">Đang tải...</span>
      {/* Header kho phim */}
      <div className="mb-6 rounded-2xl border border-border bg-surface/85 px-5 py-5 sm:px-7 sm:py-6">
        <div className="space-y-2.5">
          <div className="skeleton h-3 w-32 rounded" />
          <div className="skeleton h-8 w-44 rounded-lg" />
          <div className="skeleton h-4 w-72 max-w-full rounded" />
        </div>
      </div>

      {/* Thanh bo loc */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <div className="skeleton h-9 w-24 rounded-full" />
          <div className="skeleton hidden h-4 w-40 rounded sm:block" />
        </div>
        <div className="skeleton h-9 w-36 rounded-full" />
      </div>

      <MovieGridSkeleton count={16} />
    </div>
  );
}
