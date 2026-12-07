import type { Attribution, Pin } from "@/lib/feed/pin";
import { displayTitleFor } from "@/lib/feed/pin";

/**
 * The creator's credit, linked only where the source gives the creator a page,
 * and absent entirely where the source names no creator.
 *
 * Its own component because the alternative is a conditional inside a
 * conditional inside the JSX, where the thing that actually varies — whether
 * the name is a link — is the hardest part to see. The separator belongs here
 * too: a " · " rendered by the caller would need the same `creator` check,
 * which is the duplication this is meant to remove.
 */
const CreatorCredit = ({ attribution }: { attribution: Attribution }) => {
  if (!attribution.creator) return null;
  return (
    <>
      {attribution.creatorUrl ? (
        <a
          href={attribution.creatorUrl}
          className="font-medium text-foreground underline underline-offset-2"
          rel="noreferrer"
        >
          {attribution.creator}
        </a>
      ) : (
        <span className="font-medium text-foreground">
          {attribution.creator}
        </span>
      )}
      {" · "}
    </>
  );
};

/**
 * One image's own page, shared from M8 by the overlay and the cold-load route.
 *
 * M2 renders what exists: the image's box at its true aspect ratio in its
 * dominant colour, its title and its credit. M4 puts the image itself in the
 * box, and M8 wraps this in an intercepted route so a tile opens it over the
 * feed, and adds the related wall below it.
 *
 * The attribution is not decoration (Appendix A.1 item 9, N11). An Unsplash
 * photo must credit the photographer and Unsplash with the UTM parameters their
 * guidelines require — those are already baked into the row's URLs — and an
 * artwork must name its title, its artist and the museum, linking to the
 * artwork's page.
 */
export const PhotoDetail = ({ pin }: { pin: Pin }) => (
  <article className="mx-auto max-w-3xl py-6">
    {/* The box is reserved from the stored dimensions, exactly as a tile's is, so
        the page does not shift when M4 adds the image. `contain` rather than
        `cover`: the detail view always shows the whole image, whatever its shape
        (ARCHITECTURE §6.1). */}
    <div
      className="w-full overflow-hidden rounded-xl"
      style={{
        aspectRatio: `${pin.width} / ${pin.height}`,
        backgroundColor: pin.dominantColor,
      }}
    />

    <h1 className="mt-6 text-xl font-semibold">{displayTitleFor(pin)}</h1>

    <p className="mt-2 text-sm text-muted-foreground">
      <CreatorCredit attribution={pin.attribution} />
      <a
        href={pin.attribution.url}
        className="underline underline-offset-2"
        rel="noreferrer"
      >
        {pin.attribution.label}
      </a>
    </p>

    <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Dimensions</dt>
      <dd>
        {pin.width} × {pin.height}
      </dd>
      <dt className="text-muted-foreground">Description</dt>
      <dd>{pin.altText}</dd>
    </dl>
  </article>
);
