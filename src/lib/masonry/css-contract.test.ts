import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BASE_COLUMNS, COLUMN_BREAKPOINTS, COLUMN_COUNTS } from "./breakpoints";
import { computeFirstPaint, masonryVars, tileVars } from "./first-paint";
import { samplePins } from "./sample-pins";

/**
 * `globals.css` against `breakpoints.ts` and `first-paint.ts`, in Node.
 *
 * The breakpoint widths and the CSS variable names are written on both sides of
 * a boundary TypeScript cannot cross, and getting either wrong is silent: a
 * moved breakpoint puts the wall one column out on a range of screens, and a
 * renamed variable makes `calc()` invalid, which drops the whole declaration and
 * stacks all forty tiles at the origin.
 *
 * Until this file, the only thing comparing them was
 * `tests/e2e/first-paint-no-js.spec.ts`, which has two problems as the sole
 * guard: `pnpm check` does not run Playwright, so the comparison only happened
 * when someone remembered `pnpm test:e2e`; and it samples 375/800/1200/1600 px,
 * none of them a boundary, so changing the CSS `640` to anything up to 800 left
 * all four of its tests green.
 *
 * Reading the stylesheet as text is not elegant, but it is the only layer below
 * a browser that can see this at all, and it costs no browser launch. The e2e
 * spec keeps the job only a browser can do: proving `calc()`, `100cqw` and
 * `transform` turn these units into the right pixels.
 */

const CSS = readFileSync(
  join(import.meta.dirname, "../../app/globals.css"),
  "utf8",
);

/** The `.masonry`/`.masonry-tile` rules inside one `@media (min-width: …)`. */
type ColumnQuery = { minWidth: number; columns: number; tileColumns: number };

/**
 * Every column-count media query in the stylesheet, parsed.
 *
 * Deliberately narrow: it matches the exact shape this block is written in
 * rather than trying to be a CSS parser. If the block is restructured, these
 * tests fail loudly with a count mismatch rather than quietly matching nothing
 * — which is the failure mode that would make the whole file worthless.
 */
const columnQueries = (): ColumnQuery[] => {
  const queries: ColumnQuery[] = [];
  const blocks = CSS.matchAll(
    /@media \(min-width: (\d+)px\) \{\s*\.masonry \{([^}]*)\}\s*\.masonry-tile \{([^}]*)\}/g,
  );
  for (const [, minWidth, masonry, tile] of blocks) {
    const columns = masonry.match(/--c:\s*(\d+)/);
    const height = masonry.match(/--H:\s*var\(--H(\d+)\)/);
    const tileColumn = tile.match(/--col:\s*var\(--c(\d+)\)/);
    const tileY = tile.match(/--y:\s*var\(--y(\d+)\)/);
    if (!columns || !height || !tileColumn || !tileY) continue;
    // `--c`, `--H`, `--col` and `--y` must all name the same column count. A
    // block that set `--c: 4` beside `--H: var(--H3)` would size the container
    // for one layout and place the tiles in another — a page that scrolls past
    // its own content, or cuts it off.
    expect(
      [height[1], tileColumn[1], tileY[1]],
      `the ${minWidth}px block disagrees with itself about the column count`,
    ).toEqual([columns[1], columns[1], columns[1]]);
    queries.push({
      minWidth: Number(minWidth),
      columns: Number(columns[1]),
      tileColumns: Number(tileColumn[1]),
    });
  }
  return queries;
};

describe("globals.css against breakpoints.ts", () => {
  const queries = columnQueries();

  it("has one media query per breakpoint, at the same width and count", () => {
    expect(
      queries.map(({ minWidth, columns }) => ({ minWidth, columns })),
      "the stylesheet's column queries are not COLUMN_BREAKPOINTS",
    ).toEqual(
      COLUMN_BREAKPOINTS.map(({ minWidth, columns }) => ({
        minWidth,
        columns,
      })),
    );
  });

  it("defaults to the column count below the first breakpoint", () => {
    // The declarations outside every media query, which is what a screen
    // narrower than 640 px gets.
    const base = CSS.match(/\.masonry \{([\s\S]*?)\n\}/);
    expect(base?.[1]).toMatch(new RegExp(`--c:\\s*${BASE_COLUMNS};`));
    expect(base?.[1]).toMatch(
      new RegExp(`--H:\\s*var\\(--H${BASE_COLUMNS}\\)`),
    );

    const baseTile = CSS.match(/\.masonry-tile \{([\s\S]*?)\n\}/);
    expect(baseTile?.[1]).toMatch(
      new RegExp(`--col:\\s*var\\(--c${BASE_COLUMNS}\\)`),
    );
    expect(baseTile?.[1]).toMatch(
      new RegExp(`--y:\\s*var\\(--y${BASE_COLUMNS}\\)`),
    );
  });

  it("covers every column count exactly once", () => {
    // What this catches: adding a fifth breakpoint to `breakpoints.ts` and the
    // stylesheet while forgetting to add 6 to `COLUMN_COUNTS`, so the server
    // never writes the `--c6`/`--y6` pair the new query reads.
    expect([BASE_COLUMNS, ...queries.map((query) => query.columns)]).toEqual([
      ...COLUMN_COUNTS,
    ]);
  });
});

describe("globals.css against first-paint.ts", () => {
  const paint = computeFirstPaint(samplePins(3));

  it("reads exactly the variables the server writes", () => {
    // Both directions matter. A variable CSS reads and the server does not write
    // makes the `calc()` invalid and the declaration is dropped — every tile at
    // the origin. A variable the server writes and CSS never reads is bytes on
    // every response for nothing, four times over.
    const written = new Set([
      ...Object.keys(masonryVars(paint)),
      ...Object.keys(tileVars(paint, 0)),
    ]);

    // Only the variables this block defines are excluded: `--c`, `--H`, `--col`,
    // `--y` and `--w` are the stylesheet's own indirection layer.
    const defined = new Set(
      [...CSS.matchAll(/^\s*(--[\w-]+):/gm)].map(([, name]) => name),
    );
    const read = new Set(
      [...CSS.matchAll(/var\((--[\w-]+)\)/g)]
        .map(([, name]) => name)
        // The server's own names: `--c2`…`--c5`, `--y2`…`--y5`, `--H2`…`--H5`,
        // plus `--h` and `--g`. Everything else in this file is either the
        // block's indirection layer or shadcn's theme.
        .filter(
          (name) =>
            /^--(c|y|H)\d+$/.test(name) || name === "--g" || name === "--h",
        ),
    );

    expect([...read].sort(), "CSS reads a variable nothing writes").toEqual(
      [...written].sort(),
    );
    // `--w` is derived in CSS from `--c` and `--g`, so the server must not send
    // a column width: it does not know one.
    expect(written.has("--w")).toBe(false);
    expect(defined.has("--w")).toBe(true);
  });
});
