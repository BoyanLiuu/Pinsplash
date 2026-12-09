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
const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export const artworkCount = (count: number) =>
  plural(count, "artwork", "artworks");
export const boardCount = (count: number) => plural(count, "board", "boards");
export const savedArtworkCount = (count: number) =>
  plural(count, "saved artwork", "saved artworks");
