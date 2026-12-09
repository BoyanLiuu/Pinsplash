"use client";

import { useRef, useState } from "react";

import { reportCount } from "@/lib/counts/report";
import type { ImageVariant, Pin } from "@/lib/feed/pin";
import { IMAGE_REFERRER_POLICY } from "@/lib/images/resolve-images";

/**
 * Saving one of a pin's variants to the reader's disk, and counting it.
 *
 * **One behaviour, two affordances.** A tile offers a single press — it is a
 * 2 rem circle on a wall of forty, and a dropdown there would be a menu nobody
 * can aim at — while the detail view offers `ux-8`'s list of sizes. Those are
 * two controls and must not become two *behaviours*: the fetch-and-save dance
 * below is four separate hard-won details, and the counter must fire in exactly
 * one place or the figure on the detail view counts some downloads twice. So the
 * mechanics live here and `download-button.tsx` is placement, the same split
 * `tile-actions.tsx` already describes for Like and Save.
 */

/** The three formats `checkFile` accepts, plus the AVIF rungs we emit. */
const EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

export const useImageDownload = (pin: Pin) => {
  /**
   * In flight, so a second press is ignored.
   *
   * A ref and not state, because nothing renders it: it was `useState`, which
   * re-rendered the control twice per press for pure bookkeeping and read as if
   * a spinner were keyed off it. A review named it. `failed` below *is* state —
   * the title reads it.
   */
  const busy = useRef(false);
  /**
   * The last attempt threw.
   *
   * **Because the alternative was an unhandled rejection and a dead button.**
   * `void download()` swallowed nothing — it let the rejection escape to the
   * window — and the reader saw a press that did precisely nothing, twice if
   * they tried again. A review named it. Offline and a blocked CDN both land
   * here.
   *
   * It is not returned. Both controls want the *sentence*, and a boolean beside
   * it was a second name for one bit whose only reader was this hook's own test.
   */
  const [failed, setFailed] = useState(false);

  /**
   * **`ImageVariant`, not `DownloadSize`.** Only the url and the width are read,
   * and typing the parameter as the menu's *named* rung forced `DownloadButton`
   * — a control that displays no name — to run the naming table over every rung
   * and discard all but the last, on each of forty tiles.
   */
  const download = async (size: ImageVariant) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      /**
       * Fetched and saved rather than linked: a cross-origin `<a download>` is
       * ignored by every browser, which would silently *navigate* to the image
       * instead of saving it.
       *
       * **The referrer policy comes from `IMAGE_REFERRER_POLICY`, not from a
       * literal here, and without it no download works at all.** The museum's
       * CDN answers a foreign `Referer` with `403 text/html` — measured again on
       * 9 December 2026: the same image is 200 with no referrer and 403 with
       * `http://localhost:3031/photo/…`. Every `<img>` and preload in the app
       * already carries that constant through `IMAGE_REQUEST_ATTRS`; this fetch
       * was the one request path that did not, so every press of the download
       * control failed. Reading it from the module that owns where image bytes
       * come from is what stops the two drifting apart again when M12 moves the
       * images to our own CDN.
       *
       * `tests/e2e/download-menu.spec.ts` is what found it; nothing in a unit
       * test could, because a stubbed fetch answers whatever it is told to.
       */
      const response = await fetch(size.url, {
        referrerPolicy: IMAGE_REFERRER_POLICY,
      });
      /**
       * **`ok` is checked, and a review is why.** Only a *rejected* fetch was
       * handled — no network, or a CORS refusal — and a 403 or a 502 resolves
       * perfectly well with an error page in the body. Without this the reader
       * saves a few hundred bytes of HTML named `.jpg` and the Downloads figure
       * goes up to record it. The museum's IIIF server answers `403` for a
       * width it does not serve, so this is a response this app can really
       * provoke, and M12's own CDN will have its own.
       */
      if (!response.ok) {
        throw new Error(`${size.url} answered ${response.status}`);
      }

      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      /**
       * **The real format, not `.jpg` for everything.** An upload may be a PNG
       * or a WebP — those are the three `checkFile` accepts — and a PNG saved as
       * `.jpg` is a file that opens by luck and confuses every tool that trusts
       * extensions. The blob knows what it is.
       *
       * The width is in the name because the menu's whole point is that there is
       * more than one file: two downloads of one artwork would otherwise
       * overwrite each other in the reader's folder.
       */
      link.download = `${pin.id.replace(":", "-")}-${size.width}.${
        EXTENSION[blob.type] ?? "jpg"
      }`;
      // **Appended, clicked, then removed on the next tick.** Both halves were
      // wrong and a review measured them: a detached anchor's click is ignored
      // outright by some browsers, and revoking the URL in the same tick as the
      // click can cancel the download that was just starting. One `setTimeout`
      // is the documented way to outlive it.
      document.body.append(link);
      link.click();
      setTimeout(() => {
        link.remove();
        URL.revokeObjectURL(href);
      }, 0);

      // **Counted once the file is in hand, not when the control was pressed.**
      // A download that failed is not a download, and this is the number the
      // detail view shows — so a blocked CDN must not raise it.
      reportCount({ pinId: pin.id, counter: "downloads" });
    } catch {
      // Caught rather than reported upwards: there is nowhere above a tile
      // control to put an error, and the one thing the reader needs is to know
      // the press did not work and may be worth repeating.
      setFailed(true);
    } finally {
      busy.current = false;
    }
  };

  /** The title a control wears after a failure, so both callers say one thing. */
  const failureTitle = failed
    ? "That download did not finish. Try again."
    : undefined;

  return { download, failureTitle };
};
