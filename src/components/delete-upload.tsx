"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useMyImages } from "@/lib/images/use-my-images";
import { uploadSession } from "@/lib/uploads/session";

/**
 * Remove an upload you submitted, from the artwork's own detail view (M11b).
 *
 * **Here rather than on a "your uploads" page.** The overlay already renders the
 * image and already carries Save and Like, so the control sits where the thing
 * it acts on is. A dedicated surface would be a route, a rail item and an empty
 * state for a feature with a handful of rows; `/upload` can link to one later if
 * uploads ever matter.
 *
 * **It renders nothing unless the image is yours**, and nothing while that is
 * still being established — absent rather than disabled. A destructive control
 * that flickers into existence for somebody who cannot use it is worse than one
 * that appears a moment late, and `useMyImages()` returns `false` for unknown
 * precisely so there is no third state to render.
 *
 * `/api/images/mine` decides what to *draw*; the `DELETE` route re-reads
 * `owner_id` from the row and decides what is *allowed*. A forged answer here
 * buys a button that then fails.
 */
export const DeleteUpload = ({
  pinId,
  altText,
}: {
  pinId: string;
  altText: string;
}) => {
  const { isMine } = useMyImages();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const client = useQueryClient();

  const remove = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/images/${encodeURIComponent(pinId)}`, {
        method: "DELETE",
      });
      /**
       * **404 is not an error here.** It means the row is already gone — a
       * double press, or a deletion from another tab — and the reader's intent
       * is satisfied either way. Only a real refusal is worth surfacing.
       */
      if (!response.ok && response.status !== 404) {
        throw new Error(`delete failed with ${response.status}`);
      }
    },
    onSuccess: () => {
      /**
       * The optimistic tile goes too. Without this the session store would keep
       * drawing an image whose row no longer exists until the tab is closed —
       * and `uploadSession` is the one store the server cannot invalidate.
       */
      uploadSession.remove(pinId);

      /**
       * **Every feed query, not just the ownership list.** A review found this
       * invalidating `["my-images"]` alone, while the feed's own queries hold
       * their pages with a long `staleTime` over hour-cached HTML — so the tile
       * the reader just deleted was still sitting in the feed they returned to.
       *
       * The feed key's prefix is what makes one call enough; Vercel's edge copy
       * still has the row for up to an hour, which is the honest limit and the
       * reason `router.refresh()` follows: it re-requests the RSC payload so at
       * least the page the reader lands on is rebuilt.
       */
      void client.invalidateQueries({ queryKey: ["feed"] });
      void client.invalidateQueries({ queryKey: ["my-images"] });
      router.refresh();

      /**
       * **`back()` only if there is something to go back to.**
       *
       * The overlay is usually opened from a feed the reader was reading, and
       * `back()` returns them to their place in it — which is what §6.5's
       * scroll restoration exists for. But this page is also reachable cold,
       * from a shared link, where `back()` leaves the browser on a page that no
       * longer has anything to show. A review caught that; `history.length` is
       * the cheapest honest test.
       */
      if (window.history.length > 1) {
        router.back();
      } else {
        router.push("/");
      }
    },
  });

  if (!isMine(pinId)) return null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={remove.isPending}
      >
        <Trash2 aria-hidden className="size-4" />
        {remove.isPending ? "Deleting…" : "Delete"}
      </Button>

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{altText}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {/**
               * **Three facts, because all three surprise people** — and
               * because `ux-23`'s board removal offers an undo and this cannot,
               * so the dialog has to carry the weight instead.
               *
               * The third is the one that matters most and is the easiest to
               * leave out: with a year of `immutable` caching and no
               * invalidations, a deleted image can still be served from a
               * CloudFront edge. Saying so is the difference between an honest
               * control and one that implies a privacy guarantee the
               * architecture does not make — the same point as a private bucket
               * not making CloudFront URLs private.
               */}
              This cannot be undone, and the image disappears from the feed for
              everyone. Copies already sent to the image CDN may still be served
              from it for a while, so deleting is not the same as making it
              private.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {remove.isError ? (
        <p role="alert" className="text-sm text-destructive">
          That could not be deleted. It may be yours but the server refused —
          try again.
        </p>
      ) : null}
    </>
  );
};
