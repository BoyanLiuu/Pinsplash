"use client";

import { useDeviceList } from "@/lib/device/store";
import { orientationFor, type Pin } from "@/lib/feed/pin";
import { photoHref } from "@/lib/feed/photo-href";
import type { Measured } from "@/lib/uploads/read-file";
import { UPLOAD_ID_PREFIX } from "@/lib/uploads/id";

/**
 * The images uploaded in this browser session (M8c).
 *
 * **Memory, deliberately, and only for this session.** Image bytes are 8–12 MB
 * for a phone photograph, so local storage is not an option at any size; and
 * IndexedDB would be exactly the throwaway persistence `layout-first-build-order`
 * warns about — a whole storage layer deleted the day R2 arrives, having taught
 * the real path nothing. So an upload survives client navigation and does not
 * survive a reload, which the upload page states outright rather than leaving a
 * reader to discover.
 *
 * It wears the same read shape as a device store (`subscribe`, `snapshot`,
 * `serverSnapshot`) so `useDeviceList` reads it unchanged. Only the backing
 * differs, which is the point: when the service arrives, what replaces this is
 * a query, and every caller is already written against "a list that might not
 * be known yet".
 */

let uploads: Pin[] = [];
const listeners = new Set<() => void>();

const publish = () => {
  for (const listener of listeners) listener();
};

export const uploadSession = {
  subscribe: (onChange: () => void) => {
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  },

  /**
   * Referentially stable until something is added, which is what
   * `useSyncExternalStore` requires — the same property `device/store.ts`
   * documents at length.
   */
  snapshot: () => uploads,

  /**
   * `null` on the server, for the same reason a device list is: the server
   * cannot know this and must not guess. Components already tell "not known
   * yet" from "nothing yet" because every device list taught them to.
   */
  serverSnapshot: () => null,

  /** Newest first, which is where a reader looks for what they just added. */
  add: (pin: Pin) => {
    uploads = [pin, ...uploads];
    publish();
  },

  /** Test-only, and the thing a reload does for free. */
  reset: () => {
    for (const pin of uploads) {
      // Each upload holds an object URL; dropping the list without revoking
      // them would keep the decoded bytes alive for the life of the document.
      for (const variant of Object.values(pin.images)) {
        URL.revokeObjectURL(variant.url);
      }
    }
    uploads = [];
    publish();
  },
};

/**
 * This session's uploads, or `null` before the browser has been asked.
 *
 * **Through `useDeviceList`, which is what the store's shape is for.** This
 * module's own comment says the store wears a device store's read shape "so
 * `useDeviceList` reads it unchanged" and then wrote the `useSyncExternalStore`
 * call out anyway — a sixth copy of the thing that helper exists to hold, which
 * a review counted. Going through it also turns the claim into a type-checked
 * fact: nothing else verified that this store still satisfies the contract.
 */
export const useUploads = (): Pin[] | null => useDeviceList(uploadSession);

/**
 * One upload as a `Pin`.
 *
 * **This is the whole trick of the milestone.** Appendix A.1 forbids a tile from
 * knowing where its image came from — it may learn only through its attribution
 * — so an upload that satisfies `Pin` is laid out, windowed, liked, saved to a
 * board and opened in the overlay by the code that already exists, with no
 * branch anywhere. The one place that does branch is the photo route, and only
 * because the *server* genuinely has no row to answer with.
 *
 * The ladder has a single rung: there is one file and no CDN to ask for widths.
 * `imageAttrs` needs at least one and takes the narrowest as `src`, so one rung
 * is the honest description of what exists — a `srcset` listing widths nobody
 * can serve would make the browser's choice a lie.
 */
export const uploadToPin = ({
  id,
  measured,
  altText,
  title,
  tags,
}: {
  id: string;
  measured: Measured;
  altText: string;
  title: string;
  /** Already normalised and capped by `normaliseTags`. */
  tags: readonly string[];
}): Pin => ({
  id,
  title: title.trim() === "" ? null : title.trim(),
  altText,
  dominantColor: measured.dominantColor,
  width: measured.width,
  height: measured.height,
  // **`orientationFor`, not a second set of thresholds.** The first version
  // used 1.05 where the library uses 1.1/0.9, so a 1000 × 950 upload read
  // "Landscape" while an identical library row read "Square" — and orientation
  // is a search filter, so the two would disagree about what matches.
  orientation: orientationFor(measured.width, measured.height),
  tags,
  images: {
    [`${measured.width}x`]: {
      width: measured.width,
      height: measured.height,
      url: measured.url,
    },
  },
  // The museum label's facts, which an upload has none of until M11a offers the
  // four optional fields Boyan asked for (artist, date, medium, dimensions).
  // Null rather than "" so `Fact` omits the rows entirely.
  dateDisplay: null,
  medium: null,
  physicalDimensions: null,
  attribution: {
    // "You" rather than a name: there are no accounts yet, so a name would be
    // invented. The service milestone replaces this with the uploader's.
    label: "You",
    creator: null,
    creatorUrl: null,
    // Its own page, because there is no page on anyone else's site to point
    // at — through `photoHref`, which owns the encoding decision.
    url: photoHref(id),
  },
});

/**
 * A session-unique id.
 *
 * `crypto.randomUUID` is **secure-context only**, which `http://<lan-ip>:3031`
 * is not — and testing on a phone over the LAN is exactly how someone would try
 * this feature. A review caught the comment claiming it was available
 * everywhere. The fallback needs no cryptographic quality: these ids live in one
 * tab for one session and are compared only against each other.
 */
export const newUploadId = () => {
  const unique =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${UPLOAD_ID_PREFIX}${unique}`;
};
