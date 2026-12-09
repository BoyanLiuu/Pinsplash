"use client";

import { Download } from "lucide-react";
import { useRef, useState } from "react";

import type { Pin } from "@/lib/feed/pin";
import { rungs } from "@/lib/images/srcset";

/**
 * Download the image, at the largest size that exists (`ux-8`, in part).
 *
 * **It downloads every image, which is new** (9 December 2026). There used to be
 * an obligation in the way: Unsplash's terms require pinging their download
 * endpoint on *every* download of their photographs, the fixture had no endpoint
 * to ping, and so most of the library answered a press with an explanation
 * instead of a file. The artwork library is public domain and an upload is the
 * reader's own, so nobody is owed a notification and there is nothing to refuse.
 *
 * The three-state capability that expressed all that — `direct | trigger |
 * unavailable` on the attribution — is gone rather than hard-coded, along with
 * the service function that computed it and this component's `aria-disabled`
 * branch. A state with one value is not a state. Appendix A.1 still holds: this
 * component cannot tell where its image came from, and now has no reason to
 * ask.
 *
 * Not yet the size *menu* `ux-8` draws — that is M10b, with the download
 * counter it increments. This is the control in its final place, downloading
 * the largest rung, so the header and the tile stop moving later.
 */
/** The three formats `checkFile` accepts, plus the AVIF rungs we emit. */
const EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

export const DownloadButton = ({
  pin,
  className,
  children,
}: {
  pin: Pin;
  className?: string;
  /** A label beside the icon, which the detail view's wider control has. */
  children?: React.ReactNode;
}) => {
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
   * they tried again. A review named it. Offline, a blocked CDN and a failed
   * trigger ping all land here.
   */
  const [failed, setFailed] = useState(false);

  const download = async () => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      const largest = rungs(pin.images).at(-1);
      if (largest === undefined) return;

      // Fetched and saved rather than linked: a cross-origin `<a download>` is
      // ignored by every browser, which would silently *navigate* to the image
      // instead of saving it.
      const blob = await fetch(largest.url).then((response) => response.blob());
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      // **The real format, not `.jpg` for everything.** An upload may be a PNG
      // or a WebP — those are the three `checkFile` accepts — and a PNG saved as
      // `.jpg` is a file that opens by luck and confuses every tool that trusts
      // extensions. The blob knows what it is.
      link.download = `${pin.id.replace(":", "-")}.${EXTENSION[blob.type] ?? "jpg"}`;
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
    } catch {
      // Caught rather than reported upwards: there is nowhere above a tile
      // control to put an error, and the one thing the reader needs is to know
      // the press did not work and may be worth repeating.
      setFailed(true);
    } finally {
      busy.current = false;
    }
  };

  return (
    <button
      type="button"
      className={className}
      // Named after the image: forty controls called "Download" are forty
      // identical rows in a screen reader's element list.
      aria-label={`Download “${pin.altText}”`}
      title={failed ? "That download did not finish. Try again." : undefined}
      onClick={() => void download()}
    >
      <Download aria-hidden className="size-4" />
      {children}
    </button>
  );
};
