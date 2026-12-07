import { Masonry } from "@/components/masonry";
import type { Pin } from "@/lib/feed/pin";
import { computeFirstPaint } from "@/lib/masonry/first-paint";

/**
 * Related images, through the same Masonry as every other feed (§3, `ux-9`).
 *
 * **This is the proof Masonry lays out any feed**, which is why the plan wanted
 * related images here rather than a row of thumbnails: same component, same four
 * server-written layouts, a different data source. The ranking is the service's
 * — the pin's own topic first, then words shared with its title and alt text.
 *
 * **Not through `FeedWall`, and so not virtualised.** `FeedWall` owns the three
 * things related images do not have: a continuation that fetches more pages, a
 * window that unmounts what is off screen, and a scroll anchor for resizes. The
 * related feed is *one page* and never grows, and it lives inside a panel that
 * scrolls independently of the document — M6's window measures against the
 * viewport, so putting it in here would mean threading a scroll root through
 * `useWindowRange`, `useResizeAnchor` and the sentinel to virtualise a wall that
 * is already the size of the home feed's first paint. The plan asked for the
 * dialog's body as Masonry's scroll container; this is the deviation, and the
 * reason is that there is no window to track and no near-end signal to follow.
 *
 * `mounted` is left `undefined`, which is "all of them" — the same thing the
 * server passes for the first paint of every other feed.
 */
export const RelatedWall = ({ pins }: { pins: readonly Pin[] }) => {
  if (pins.length === 0) return null;

  return (
    <section className="border-t border-border py-8">
      <h2 className="mb-4 text-base font-semibold">Related photos</h2>
      <Masonry
        pins={pins}
        paint={computeFirstPaint(pins)}
        // No ref: nothing measures this wall. `containerRef` is required because
        // every other caller needs it, and a `null` ref is the honest way to say
        // "nobody is watching" rather than inventing an unused one.
        containerRef={null}
        setSize={pins.length}
        label="Related photographs and artworks"
        wall="related"
      />
    </section>
  );
};
