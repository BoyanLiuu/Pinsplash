import type { CSSProperties } from "react";

/**
 * A `style` object that may also carry CSS custom properties.
 *
 * `CSSProperties` has no room for them, and the usual workaround is an
 * `as CSSProperties` cast on the whole object — which also silences any genuine
 * mistake in the standard properties sitting beside them.
 *
 * It lives here rather than in each component because the masonry layout passes
 * *everything* through custom properties: a tile's position, its height and the
 * container's are all unit values that CSS multiplies by one column width
 * (ARCHITECTURE §6.1). Every component that renders part of the wall needs this
 * type, and a copy per component is a copy of the reasoning too.
 */
export type StyleWithVars = CSSProperties &
  Record<`--${string}`, string | number>;
