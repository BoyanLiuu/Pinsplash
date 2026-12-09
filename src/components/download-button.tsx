"use client";

import { Download } from "lucide-react";
import { useRef, useState } from "react";

import type { Pin } from "@/lib/feed/pin";
import { rungs } from "@/lib/images/srcset";

/**
 * Download the image, at the largest size that exists (`ux-8`, in part).
 *
 * **The obligation comes first, because it is the only part with a consequence
 * outside this app.** Unsplash's terms require a call to their download
 * endpoint on *every* download of one of their photographs. This component
 * never asks where the image came from — it reads
 * `attribution.download`, which the service computes from the row's source and
 * its endpoint, and pings whatever that says to ping. Appendix A.1's rule that
 * provenance is invisible above the service layer, applied to a write.
 *
 * An earlier version decided it here, first from the credit's display label and
 * then from the id's `unsplash:` prefix. Both were the same mistake: a component
 * inferring provenance, with the failure mode that the required ping stops
 * happening and every test stays green.
 *
 * **It is null across the whole fixture**, because the ingest never collected
 * it. So today an Unsplash photograph cannot be downloaded from here and says
 * why, which is the compliant failure rather than the convenient one. M10
 * populates it and the control starts working with no change here.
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

  const capability = pin.attribution.download;
  const allowed = capability.kind !== "unavailable";

  const download = async () => {
    if (!allowed || busy.current) return;
    busy.current = true;
    setFailed(false);
    try {
      if (capability.kind === "trigger") {
        /**
         * **Before the file, and awaited.** The terms are about telling them a
         * download happened, so a failure here means we do not download.
         *
         * Serial on purpose, and it costs a round trip: a review pointed out
         * that `Promise.all` would reject before the blob was ever saved, which
         * is true — but it would also have spent the image's bytes on a download
         * we then refuse. The notification is the cheap request; the photograph
         * is the expensive one. Paying in latency rather than in bandwidth we
         * had no right to spend is the trade we want.
         */
        await fetch(capability.url, { method: "GET", mode: "cors" });
      }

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
      // `aria-disabled`, not `disabled`, so the reason stays reachable and
      // readable — the same choice the save popover makes for a saved board.
      aria-disabled={!allowed}
      title={
        allowed
          ? failed
            ? "That download did not finish. Try again."
            : undefined
          : "This photograph's source has to be told about each download, and that endpoint arrives with the database (M10)."
      }
      onClick={() => void download()}
    >
      <Download aria-hidden className="size-4" />
      {children}
    </button>
  );
};
