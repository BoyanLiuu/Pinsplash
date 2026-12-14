"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { IMAGE_REQUEST_ATTRS } from "@/lib/images/sizes";

/**
 * One tile's image: requested by the HTML, revealed by the browser, retried if
 * it fails (ARCHITECTURE §6.3).
 *
 * **The `<img>` is in the server's HTML**, because this is a Client Component
 * rendered on the server as well — so the browser starts the request while
 * parsing, long before any script has run. None of the behaviour below delays a
 * single byte.
 *
 * What the client adds is three things the HTML cannot express:
 *
 * 1. **Reveal after decode, per tile.** Each image fades itself in once
 *    `decode()` resolves, so one slow or enormous image never holds back the
 *    others and network order cannot change what the reader sees. The reference
 *    recommends exactly this over a coordinated reveal.
 * 2. **Two automatic retries.** An image that fails keeps its box — the layout
 *    must not collapse — and quietly tries twice before admitting it.
 * 3. **A Retry the reader can press**, inside the box the tile already occupies.
 *
 * **It degrades to nothing.** `revealed` starts `true`, so the server's HTML has
 * a fully visible image and a reader with no JavaScript gets the browser's own
 * behaviour: images appear as they arrive. The fade is only ever *added*, on
 * mount, to an image that has not finished loading yet — which is why there is
 * no flash and why a failed hydration leaves a working page rather than a wall
 * of invisible images.
 */

/** Two, then give up and ask (§6.3). The delay doubles so a down host is not hammered. */
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 300;

export const TileImage = ({
  href,
  alt,
  src,
  srcSet,
  avifSrcSet,
  width,
  height,
  eager,
  sizes,
}: {
  /** The image's own page. The link is stretched across the whole tile. */
  href: string;
  alt: string;
  src: string;
  srcSet: string;
  /**
   * The same ladder in AVIF, when our own CDN holds one (M12).
   *
   * Absent for an artwork the publish script has not reached — the museum's
   * IIIF server serves JPEG only and negotiates no format — and absent for an
   * upload, which has a single WebP rung. Both cases render the plain `<img>`,
   * which is the whole reason `<picture>` degrades well.
   */
  avifSrcSet?: string;
  /** The fallback rung's real pixel size, for the intrinsic ratio. */
  width: number;
  height: number;
  /** True for the first tiles, which are on screen and are also preloaded. */
  eager: boolean;
  /**
   * How wide this tile will be rendered, in CSS.
   *
   * A prop rather than the `TILE_SIZES` constant, because the overlay's related
   * wall is narrower than the page and a `sizes` that describes the page is a
   * promise the panel does not keep — see `OVERLAY_TILE_SIZES`.
   */
  sizes: string;
}) => {
  const ref = useRef<HTMLImageElement>(null);
  // `true` so the server's HTML is a visible image — see the note above.
  const [revealed, setRevealed] = useState(true);
  const [failed, setFailed] = useState(false);
  /** Bumped to remount the `<img>`, which is what actually re-requests it. */
  const [attempt, setAttempt] = useState(0);
  const retries = useRef(0);
  /** The pending automatic retry, cancelled if the tile goes away. */
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The last attempt whose failure was already counted — see the effect. */
  const handled = useRef(-1);

  const reveal = (image: HTMLImageElement) => {
    // **`decode()` for the tiles on screen; the `load` event for the rest.**
    //
    // `decode()` is the point of the independent reveal: `load` fires when the
    // bytes are in, and the decode of a 1080 px image can still drop a frame the
    // scroll needed, so the first screen waits for its own decode and fades in
    // only once it can paint instantly.
    //
    // Forcing it on all forty was measurably wasteful. Chromium's lazy-load
    // distance covers the whole 3800 px wall, so every tile loads — and calling
    // `decode()` on each produced **22 extra decodes and 39 ms more decode work
    // at dpr 1, 15 and 66 ms at dpr 2**, about 25-35% above what the browser
    // does on its own, with 31.8 MiB of full-size bitmaps resident at dpr 1 and
    // 76.1 MiB at dpr 2 when only 6.5/15.5 MiB of that is on screen. None of it
    // is on the main thread — Chromium decodes on a worker pool — so it is CPU,
    // battery and transient memory competing with the first screen's raster
    // rather than blocking time. Gating it on `eager` measured identical to
    // removing `decode()` altogether for those tiles, and `decoding="async"`
    // already guarantees their decode cannot block a scroll frame.
    if (!eager) {
      setRevealed(true);
      return;
    }
    // Rejects if the element's source changes underneath it, which a retry
    // does — revealing anyway is right, because the later load handler runs too.
    image
      .decode()
      .catch(() => undefined)
      .then(() => setRevealed(true));
  };

  /**
   * One failure, wherever it was noticed.
   *
   * Both the `error` event and the mount check in the effect below come through
   * here. They
   * have to: an image whose request failed *before* this component hydrated
   * never fires `error` at a React handler, and an earlier version set `failed`
   * directly in that case — so a tile that failed early got the Retry button
   * with **zero** automatic retries, while one that failed late got two. The
   * common cause of both is a single dropped request, which a retry fixes.
   */
  const onFailure = useCallback(() => {
    // Counted at most once per attempt, whichever path noticed it. Both can:
    // an image can fire `error` after the commit but before the passive effect
    // runs, and then the effect sees `complete` with no intrinsic width and
    // counts the same failure again — one failure spending two retries, so the
    // reader gets the Retry button after two requests instead of three. React
    // also runs effects twice on mount in development's Strict Mode, which did
    // exactly this (measured: 2 requests under `next dev` against 3 in a
    // production build, the kind of difference that makes a bug look
    // production-only).
    if (handled.current === attempt) return;
    handled.current = attempt;

    if (retries.current >= MAX_RETRIES) {
      setFailed(true);
      return;
    }
    const delay = RETRY_DELAY_MS * 2 ** retries.current;
    retries.current += 1;
    retryTimer.current = setTimeout(
      () => setAttempt((previous) => previous + 1),
      delay,
    );
  }, [attempt]);

  /** The reader asking again, which starts the two automatic retries over. */
  const retry = () => {
    clearTimeout(retryTimer.current);
    retries.current = 0;
    // The counter is per attempt and the next attempt is a new number, so
    // `handled` needs no reset — but `retries` does, because the reader asking
    // again is not the same as the automatic attempts running out.
    setFailed(false);
    setRevealed(false);
    setAttempt((previous) => previous + 1);
  };

  useEffect(() => {
    const image = ref.current;
    if (!image) return;

    // Already here — the bytes beat hydration, which is the common case for a
    // cached image or a fast connection. Leave it visible and do not fade: a
    // fade from zero at this point would be a flash of the tile's colour over
    // an image the reader can already see.
    if (image.complete && image.naturalWidth > 0) return;

    // A `complete` image with no intrinsic width has failed, and its `error`
    // event fired before this component existed. Through the same path as a
    // late failure, so it gets the same two retries — `onFailure` is the one
    // place that counts, and it is idempotent per attempt.
    if (image.complete) {
      onFailure();
      return;
    }

    setRevealed(false);
  }, [attempt, onFailure]);

  // Unmount only. A tile that scrolls out of M6's window must not leave a timer
  // behind that resurrects it.
  useEffect(() => () => clearTimeout(retryTimer.current), []);

  /**
   * The `<img>`, built once and rendered either bare or inside `<picture>`.
   *
   * **One element, not two branches that each write one.** Everything the tile
   * does — the reveal-after-decode `ref`, the retry `key`, `onError`, the
   * referrer policy the museum's CDN requires — has to be identical whichever
   * wrapper it ends up in, and two copies of forty lines is how one of them
   * quietly loses an attribute.
   *
   * A plain `<img>`, not `next/image`: that would route every tile through
   * Vercel's optimiser, which is the opposite of learning goal 2 — the museum's
   * IIIF server builds each width on request, and from M12 we serve variants we
   * built ourselves. It would also add a hop in front of a file that never
   * changes, on Vercel's quota (§6.4). The lint rule is right in general and
   * wrong for this project.
   */
  const imgElement = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={attempt}
      ref={ref}
      alt={alt}
      src={src}
      srcSet={srcSet}
      sizes={sizes}
      width={width}
      height={height}
      // Eager for the first tiles, which are on screen anyway and already have a
      // preload; lazy for everything below, which is most of a long wall.
      loading={eager ? "eager" : "lazy"}
      // A large decode never blocks a frame the scroll needs.
      decoding="async"
      // `fetchPriority` and `referrerPolicy`, shared with the preload because a
      // difference in either makes the two a different request and the preload
      // is not reused. `referrerPolicy` is also **not optional**: the museum's
      // CDN answers a request carrying a foreign `Referer` with `403 text/html`,
      // which Chrome then blocks as an opaque response
      // (`net::ERR_BLOCKED_BY_ORB`), and all 39 artworks showed Retry. Their own
      // API docs say "we prefer that you hotlink to our images, rather than
      // scraping them", so the referrer check works against what they ask for;
      // sending no referrer is how to do what they ask. Measured: `origin` is
      // not enough, only `no-referrer` and `same-origin` pass.
      {...IMAGE_REQUEST_ATTRS}
      onLoad={(event) => reveal(event.currentTarget)}
      onError={onFailure}
      className="tile-image"
      data-revealed={revealed}
    />
  );

  if (failed) {
    return (
      <>
        {/* The link is still here, and still covers the tile: the detail page
            may well work even when this thumbnail does not. It is a *sibling* of
            the button, not its parent — nesting them put the click on the
            anchor, so pressing Retry navigated to the photo page instead of
            re-requesting the image. */}
        <Link
          href={href}
          prefetch={false}
          aria-label={alt}
          className="tile-link"
        />
        <button type="button" onClick={retry} className="tile-retry">
          Retry
          {/* The tile is one of forty identical-looking boxes, so the button's
              own label says nothing useful to a screen reader on its own. */}
          <span className="sr-only">loading “{alt}”</span>
        </button>
      </>
    );
  }

  return (
    <Link
      href={href}
      // Off on purpose. `next/link` prefetches every link that enters the
      // viewport, which here is a route payload per tile — hundreds of requests
      // down a long wall, for pages most readers never open. It costs the
      // warming a hover would otherwise do; M13 measures detail navigation and
      // can add `router.prefetch` on hover if it reads slowly.
      prefetch={false}
      className="tile-link"
    >
      {avifSrcSet ? (
        <picture>
          <source type="image/avif" srcSet={avifSrcSet} sizes={sizes} />
          {imgElement}
        </picture>
      ) : (
        imgElement
      )}
    </Link>
  );
};
