/**
 * "1 artwork" / "12 artworks", in one place.
 *
 * **"artwork", not "photo", since 9 December 2026**, when the library became
 * museum artwork alone (Boyan: *"We can changes to artworks"*). The word was in
 * nine strings across the app and the only honest one now is the collection's:
 * a feed of paintings, prints and porcelain counted in "photos" reads as a
 * different product.
 *
 * Written out as a ternary in six places by M8b — the board header, the delete
 * confirmation, the board card, the likes wall, the boards grid's two totals —
 * and a seventh copy in `search/page.tsx` had already drifted to
 * `toLocaleString`. A review counted them. Plurals are the kind of string that
 * looks finished and then reads "1 photos" to exactly the reader who notices.
 */
/**
 * A number with thousands separators — `2,441`.
 *
 * **Exported because `toLocaleString("en")` had started appearing again.** The
 * explicit locale is the whole point: a server rendering under a different
 * system locale and a client re-rendering it is a hydration mismatch that is
 * invisible when it regresses, which is the drift that created this module. M10b
 * added two fresh copies (a rung's pixel size, the view and download figures)
 * and a review counted them, exactly as one counted the six `plural` copies
 * before it.
 */
export const decimal = (value: number) => value.toLocaleString("en");

const plural = (count: number, one: string, many: string) =>
  `${decimal(count)} ${count === 1 ? one : many}`;

export const artworkCount = (count: number) =>
  plural(count, "artwork", "artworks");
export const boardCount = (count: number) => plural(count, "board", "boards");
export const savedArtworkCount = (count: number) =>
  plural(count, "saved artwork", "saved artworks");
