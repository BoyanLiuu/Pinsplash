import { createDeviceStore, isStoredId } from "@/lib/device/store";

/**
 * Recently viewed images, on this device (`impeccable/ux-28`).
 *
 * The product doc asks for it "capped and clearable", and both halves matter.
 * **Capped**, because this list is written *for* the reader rather than *by*
 * them — every photo they open joins it, so without a bound it grows forever
 * and the page becomes a worse copy of the feed. **Clearable**, because a
 * history nobody asked for should be possible to be rid of.
 */

/**
 * Forty, the same as a feed page.
 *
 * One screen of the wall at the widest breakpoint, so `/history` is a page of
 * tiles rather than an endless one — and far enough back to answer "what was
 * that image I saw earlier", which is the whole job.
 */
export const MAX_VIEWED = 40;

const store = createDeviceStore<string>({
  key: "pinsplash.viewed.v1",
  isEntry: isStoredId,
  cap: MAX_VIEWED,
});

/** The store itself — see `liked.ts` for why it is one object. */
export const viewedStore = store;

/**
 * Record a view, most recent first and never twice.
 *
 * Re-opening an image **moves** it to the front rather than adding a second
 * entry: the list answers "what have I looked at", and a reader who returns to
 * one photo three times has looked at one photo.
 *
 * **`isNew` is reported because this function is the only place that can tell**
 * (M10b). The view counter must not rise for a repeat, and the caller used to
 * ask the store itself *before* calling here — correct, and a trap: the move
 * above destroys the evidence, so reading the store afterwards always says
 * "seen" and the counter silently never increments. The presence test was
 * already being computed here by the `filter`; returning it means no caller can
 * get the order wrong, and the next one — a tile-level recorder, M11a's uploads
 * — cannot either.
 */
export const recordViewed = (
  pinId: string,
): { viewed: string[]; isNew: boolean } => {
  const current = store.snapshot();
  const kept = current.filter((id) => id !== pinId);
  return {
    viewed: store.write([pinId, ...kept]),
    isNew: kept.length === current.length,
  };
};

export const clearViewed = (): string[] => store.write([]);
