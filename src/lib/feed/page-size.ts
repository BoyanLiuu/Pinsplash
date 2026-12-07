import { MAX_PAGE_SIZE } from "@/lib/feed/page-limits";
import type { ColumnCount } from "@/lib/masonry/breakpoints";

/**
 * How many pins to ask for, given how many columns are on screen
 * (ARCHITECTURE §6.5).
 *
 * A page is measured in **rows, not pins**, because a page's job is to fill a
 * certain amount of *scrolling*, and a row is what scrolling consumes. Ask for
 * 16 pins on a phone and a 5-column monitor gets three rows — barely a screen,
 * so the next request starts almost immediately and the reader meets the loading
 * row. Ask for 40 everywhere and the phone downloads five screens it may never
 * reach.
 *
 * Eight rows is two to three screens at any column count, which the reference
 * suggests as the sweet spot: far enough ahead that the next page is always
 * already arriving, close enough that an abandoned feed has not cost much.
 */
const ROWS_PER_PAGE = 8;

/**
 * The server caps a page at `MAX_PAGE_SIZE` and will reject anything larger, so
 * this clamps rather than letting a future column count send a request that
 * comes back a 400. At 5 columns it is 40, comfortably under the cap of 50.
 */
export const pageSizeFor = (columns: ColumnCount): number =>
  Math.min(ROWS_PER_PAGE * columns, MAX_PAGE_SIZE);
