import { X } from "lucide-react";

import { FilterLink } from "@/components/filter-link";
import { ORIENTATIONS, ORIENTATION_LABEL } from "@/lib/feed/pin";
import { COLOR_BUCKETS, colorBucket, colorLabel } from "@/lib/search/colors";
import { NO_FILTERS, hasFilters } from "@/lib/search/search-url";
import type { SearchState } from "@/lib/search/search-url";

/**
 * Orientation and colour, from `impeccable/ux-10-search-results.png`.
 *
 * **Every control is a link whose href is the state it produces**, so the URL is
 * the only place search state lives (§3). `FilterLink` is that control: it
 * carries the destination, replaces rather than pushes, and merges through
 * `intent.ts` so a query typed moments earlier is not lost.
 *
 * **It does not work without JavaScript, and that is PPR's doing, not the
 * links'.** Measured with scripts disabled: this bar is in the HTML but stays
 * hidden, because everything that reads `searchParams` sits inside the page's
 * `Suspense` boundary and React's inline runtime is what moves streamed content
 * into place. Getting it working would mean making the whole page
 * request-time — abandoning §6.4's static shell — which is not a trade M7 gets
 * to make. The topic tabs, on fully cached pages, do work with no script, and
 * `url-state.spec.ts` holds both halves of that in place.
 *
 * A Server Component. Nothing here has state: which control is active is read
 * from the URL the page already parsed, so there is nothing to synchronise and
 * no wrong-filter flash on hydration. Only `ReplaceLink` crosses into the
 * client, and it carries no data of its own.
 *
 * **No ordering control**, unlike the prototype's third group. ARCHITECTURE §3
 * cut it: "newest" needs a trustworthy capture date, and the museum's rows do
 * not have one — a sort that silently means "newest of the half we know about"
 * is worse than no sort.
 *
 * **Not shadcn's `ToggleGroup`**, which the plan named, and the reason is not
 * the no-script case above — it is that a toggle group is buttons, and a button
 * has no destination. These controls are shareable, middle-clickable, and
 * announced with where they go; a filter kept in a button's pressed state is
 * state living somewhere other than the URL, which is the one thing §3 forbids.
 * The group's own keyboard model (arrow keys inside a single roving tabstop) is
 * for a radio group choosing a value, not for ten links. Recorded as a
 * deviation.
 */

export const FilterBar = ({ state }: { state: SearchState }) => (
  <div
    role="group"
    aria-label="Filters"
    className="flex flex-wrap items-center gap-x-5.5 gap-y-4"
  >
    <FilterGroup label="Orientation">
      <div className="flex items-center gap-0.5 rounded-md bg-muted p-0.5">
        <OrientationChip state={state} value={null} label="Any" />
        {ORIENTATIONS.map((value) => (
          <OrientationChip
            key={value}
            state={state}
            value={value}
            label={ORIENTATION_LABEL[value]}
          />
        ))}
      </div>
    </FilterGroup>

    <FilterGroup label="Colour">
      <div className="flex flex-wrap items-center gap-1.5">
        <ColorSwatch state={state} value={null} />
        {COLOR_BUCKETS.map((bucket) => (
          <ColorSwatch key={bucket.id} state={state} value={bucket.id} />
        ))}
        {/* The active colour's name, in text. A row of swatches is unreadable
            to anyone who cannot distinguish them, and `aria-label` only helps a
            screen reader — this is the prototype's `.cname`, which names the
            current choice for everyone. */}
        <span className="ms-1 text-xs text-muted-foreground">
          {colorLabel(state.color)}
        </span>
      </div>
    </FilterGroup>

    {/* Only when something is applied. A permanently visible "Clear filters"
        that does nothing most of the time is a control the reader learns to
        ignore. */}
    {hasFilters(state) ? (
      <FilterLink
        state={state}
        patch={NO_FILTERS}
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <X aria-hidden className="size-3.5" />
        Clear filters
      </FilterLink>
    ) : null}
  </div>
);

/**
 * One labelled group of controls.
 *
 * The label is `aria-hidden` and the group carries the same text as its
 * `aria-label`, which is the prototype's structure: a sighted reader sees
 * "Orientation" once, and a screen reader hears the group named once rather than
 * the word twice.
 */
const FilterGroup = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => (
  <div role="group" aria-label={label} className="flex items-center gap-2">
    <span aria-hidden className="text-xs font-medium text-muted-foreground">
      {label}
    </span>
    {children}
  </div>
);

/**
 * `aria-current` rather than `aria-pressed` or `aria-checked`.
 *
 * These are links, and the active one *is* the current page — `aria-pressed`
 * belongs to a button that stays down, and `aria-checked` to a radio inside a
 * radiogroup with roving focus. Announcing a link as a pressed button is a
 * promise about behaviour this control does not keep.
 */
const OrientationChip = ({
  state,
  value,
  label,
}: {
  state: SearchState;
  value: SearchState["orientation"];
  label: string;
}) => {
  const active = state.orientation === value;
  return (
    <FilterLink
      state={state}
      patch={{ orientation: value }}
      aria-current={active ? "true" : undefined}
      className="rounded-[5px] px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current]:bg-background aria-[current]:text-foreground aria-[current]:shadow-sm"
    >
      {label}
    </FilterLink>
  );
};

const ColorSwatch = ({
  state,
  value,
}: {
  state: SearchState;
  value: SearchState["color"];
}) => {
  const bucket = colorBucket(value);
  const label = colorLabel(value);
  const active = state.color === value;

  return (
    <FilterLink
      state={state}
      patch={{ color: value }}
      // The swatch is a colour and nothing else, so it needs a name of its own:
      // `title` for a pointer, `aria-label` for a screen reader. Without the
      // label this is eleven links called nothing.
      title={label}
      aria-label={label}
      aria-current={active ? "true" : undefined}
      className="flex size-6 items-center justify-center rounded-full border border-border/70 text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-[current]:ring-2 aria-[current]:ring-ring aria-[current]:ring-offset-2 aria-[current]:ring-offset-background"
      // The fill is the element's own background in all three cases, so the
      // swatch is a circle whatever it shows. The first version drew the
      // black-and-white split as a child `<span className="size-full">`, which
      // rendered as a wedge: the span is a flex *item*, so `justify-center`
      // shrank it to its content width — zero — and only the gradient's dark
      // corner was left. Caught by looking at it.
      style={{
        background:
          value === "black_and_white"
            ? // No single hex represents black-and-white: `colors.ts` keeps its
              // swatch `null` on purpose, because it is a treatment and not a
              // hue. A hard-edged split of the two is the prototype's answer.
              "linear-gradient(135deg, #f7f7f7 0 50%, #1d1d1d 50% 100%)"
            : (bucket?.swatch ?? undefined),
      }}
    >
      {/* "Any colour" shows an × rather than a colour, because it clears the
          filter instead of selecting one. */}
      {value === null ? <X aria-hidden className="size-3.5" /> : null}
    </FilterLink>
  );
};
