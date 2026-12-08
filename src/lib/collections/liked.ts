import { createDeviceStore, isStoredId } from "@/lib/device/store";

/**
 * Liked images, on this device (`impeccable/ux-27`).
 *
 * **Local by design, not for want of a server.** The product doc specifies
 * likes as "(local to this app) and a liked-images page", so this is what the
 * feature was always meant to be — and it is why likes can be built in Phase 1
 * while sign-in waits.
 *
 * Most recent first, which is the order `/likes` shows: a reader who has just
 * liked something expects to find it at the top of the page they go to next.
 */
const store = createDeviceStore<string>({
  key: "pinsplash.liked.v1",
  isEntry: isStoredId,
  // No cap. A cap on *likes* would silently throw away something the reader
  // deliberately kept, which is the opposite of recently-viewed, where the cap
  // is the point.
});

/**
 * The store itself, for a component that subscribes to it.
 *
 * One object rather than three named exports that a caller has to reassemble
 * into one: `DeviceWall` wants the read side, `tile-actions.tsx` wants the
 * snapshot, and both took an object literal built from destructured functions
 * before this.
 */
export const likedStore = store;

/**
 * Like or unlike, returning the new list.
 *
 * One function rather than `like` and `unlike`, because every caller is a
 * control whose job is "flip this" — two functions would put a "which one do I
 * call" question at each call site, and the answer is always the current state.
 */
export const toggleLiked = (pinId: string): string[] => {
  const current = store.snapshot();
  return store.write(
    current.includes(pinId)
      ? current.filter((id) => id !== pinId)
      : [pinId, ...current],
  );
};
