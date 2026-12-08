/**
 * "1 photo" / "12 photos", in one place.
 *
 * Written out as a ternary in six places by M8b — the board header, the delete
 * confirmation, the board card, the likes wall, the boards grid's two totals —
 * and a seventh copy in `search/page.tsx` had already drifted to
 * `toLocaleString`. A review counted them. Plurals are the kind of string that
 * looks finished and then reads "1 photos" to exactly the reader who notices.
 */
const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

export const photoCount = (count: number) => plural(count, "photo", "photos");
export const boardCount = (count: number) => plural(count, "board", "boards");
export const savedPhotoCount = (count: number) =>
  plural(count, "saved photo", "saved photos");
