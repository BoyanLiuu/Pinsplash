/**
 * The rules for an upload's tags (8 December 2026).
 *
 * **A topic is a tag**, so this is also how an upload reaches a feed tab: tag it
 * `coast` and it appears under Coast. That replaced a picker asking someone to
 * file their own photograph into a taxonomy built for ingesting stock
 * photography, which was the weakest thing in M8c.
 *
 * Normalising is not tidiness. Without it the library grows "sunset", "Sunset",
 * "sunsets" and "sun set" as four tags, and a tag that exists four ways is
 * useless for both browsing and search. `collections/boards.ts`'s `clean()`
 * makes the same argument for board names.
 */

/** The most tags one image may carry (Boyan: "10 is enough"). */
export const MAX_TAGS = 10;

/** The longest a single tag may be. */
export const MAX_TAG_LENGTH = 40;

/**
 * Split what someone typed into tags, normalise, de-duplicate and cap.
 *
 * Commas *and* newlines, because both are things people type in a text field
 * they are treating as a list — and spaces are not, since "sun set" is one tag
 * and splitting it would be a guess at their meaning.
 */
export const normaliseTags = (input: string): string[] => {
  const seen = new Set<string>();
  for (const raw of input.split(/[,\n]/)) {
    const tag = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (tag === "") continue;
    seen.add(tag.slice(0, MAX_TAG_LENGTH));
    if (seen.size === MAX_TAGS) break;
  }
  return [...seen];
};
