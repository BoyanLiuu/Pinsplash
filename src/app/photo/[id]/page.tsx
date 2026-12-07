import { notFound } from "next/navigation";
import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { PhotoDetail } from "@/components/photo-detail";
import { Skeleton } from "@/components/ui/skeleton";
import { getPin } from "@/lib/server/feed-service";

/**
 * One image's page, loaded cold — by following a tile, or by opening a shared
 * link in a new tab.
 *
 * It exists from M2 because every tile links here. A route that 404s is not a
 * milestone gap the reader can be asked to overlook: it is a wall of two hundred
 * broken links, and `next/link` would have prefetched a 404 for every tile in
 * view.
 *
 * M8 adds the intercepted `@modal/(.)photo/[id]` route beside this one, so a
 * click inside the feed draws `PhotoDetail` over the still-mounted wall instead
 * of navigating, and adds the related images below it. This page stays as the
 * cold-load answer.
 *
 * The part that reads `params` sits inside `Suspense`, which `cacheComponents`
 * requires: the chrome is cacheable, the pin is not.
 */
export default function PhotoPage({ params }: PageProps<"/photo/[id]">) {
  return (
    <AppShell>
      <Suspense fallback={<PhotoDetailFallback />}>
        <PhotoForParams params={params} />
      </Suspense>
    </AppShell>
  );
}

const PhotoForParams = async ({
  params,
}: Pick<PageProps<"/photo/[id]">, "params">) => {
  const { id } = await params;
  const pin = await getPin(decodeURIComponent(id));
  // A shared link outlives the library it was shared from, so an unknown id is
  // an ordinary outcome rather than an error.
  if (!pin) notFound();
  return <PhotoDetail pin={pin} />;
};

const PhotoDetailFallback = () => (
  <div className="mx-auto max-w-3xl py-6">
    <Skeleton className="aspect-[3/2] w-full rounded-xl" />
    <Skeleton className="mt-6 h-6 w-64" />
    <Skeleton className="mt-3 h-4 w-40" />
  </div>
);
