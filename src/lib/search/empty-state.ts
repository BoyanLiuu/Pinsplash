import { ORIENTATION_LABEL } from "@/lib/feed/pin";
import { colorLabel } from "@/lib/search/colors";
import type { SearchState } from "@/lib/search/search-url";

/**
 * What an empty search says (`impeccable/ux-13`).
 *
 * **It has to name the filters, not just the query.** "No artworks match
 * ‘kyoto’" in front of a reader who has a portrait filter and a blue filter
 * applied is a sentence that blames their word for their filters — and the
 * obvious next move, retyping the word, cannot work. The prototype's own copy
 * names them: *No artworks match "kyoto" in portrait, blue*.
 *
 * A pure function of the state, so the one thing that can be wrong here — the
 * sentence disagreeing with what is applied — is checkable without a browser.
 */
export const describeEmpty = (state: SearchState): string => {
  const applied = [
    state.orientation ? ORIENTATION_LABEL[state.orientation] : null,
    state.color ? colorLabel(state.color) : null,
  ]
    .filter((label): label is string => Boolean(label))
    .map((label) => label.toLowerCase());

  const where = applied.length > 0 ? ` in ${applied.join(", ")}` : "";
  return `No artworks match “${state.q}”${where}`;
};
