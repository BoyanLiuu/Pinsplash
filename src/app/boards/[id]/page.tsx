import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { BoardView } from "@/components/board-view";

/**
 * One board (`impeccable/ux-21` … `ux-26`).
 *
 * **The id is all the server contributes.** A board lives in local storage, so
 * the server cannot know its name, its description or which images are in it —
 * and must not guess, because a wrong guess is a flash of someone else's board.
 * Everything visible is rendered in the browser from the id.
 *
 * The `Suspense` boundary is what `cacheComponents` requires around a read of
 * `params`, exactly as on `/photo/[id]`: the shell and the rail are cacheable,
 * the id is not. There is no skeleton under it because there is nothing to draw
 * — `BoardView` itself renders nothing until it has read the device, so a
 * skeleton here would be a second empty frame flashing before the first.
 */
export default function BoardPage({ params }: PageProps<"/boards/[id]">) {
  return (
    <AppShell current="/boards">
      <Suspense fallback={null}>
        <BoardForParams params={params} />
      </Suspense>
    </AppShell>
  );
}

const BoardForParams = async ({
  params,
}: Pick<PageProps<"/boards/[id]">, "params">) => {
  const { id } = await params;
  return <BoardView boardId={decodeURIComponent(id)} />;
};
