import { DetailImage } from "@/components/detail-image";
import { LikeButton } from "@/components/like-button";
import Link from "next/link";

import { SaveToBoard } from "@/components/save-to-board";
import { RecordView } from "@/components/record-view";
import { RelatedWall } from "@/components/related-wall";
import { ORIENTATION_LABEL, displayTitleFor } from "@/lib/feed/pin";
import type { Attribution, Pin } from "@/lib/feed/pin";

/**
 * One image's own view, shared by the overlay and the cold-load page (`ux-7`).
 *
 * Two columns above 1024 px — the picture, and everything written about it —
 * stacking below that, with the related wall across the full width underneath
 * (`ux-9`). The same markup serves both routes, which is what makes a shared
 * link and a click inside the feed show the reader the same thing.
 *
 * **No horizontal padding of its own.** Whoever hosts it supplies that: the cold
 * page sits inside `AppShell`'s already-padded `<main>`, and the overlay's panel
 * adds its own. A review measured the first version inset twice — 32 px of main
 * plus 32 px of this — so the photo page was the only page in the app with
 * different margins.
 *
 * **The attribution is not decoration** (Appendix A.1 item 9, N11). An Unsplash
 * photo must credit the photographer and Unsplash with the UTM parameters their
 * guidelines require — already baked into the row's URLs — and an artwork must
 * name its title, its artist and the museum, linking to the artwork's page.
 *
 * **What the prototype shows and this does not:** Like and Save, which were part
 * of the signed-in scope that was cut (Appendix E); the download menu, which is
 * `ux-8` and not in this milestone; prev/next through the feed and its "4 / 60"
 * counter, which the plan's objective does not ask for; and camera, lens and
 * tags, which no row in this library has — Unsplash's photo lists carry no EXIF
 * or tags, and fetching them would be one request per photo (§3). Inventing
 * fields the data does not hold would make the view a mock-up of itself.
 */
/**
 * The detail's two-column grid, exported because its skeleton must match.
 *
 * The cold page's `Suspense` fallback stands in for this layout, and the two had
 * already drifted once — the fallback still described M2's single `max-w-3xl`
 * column and shifted the whole page sideways when the pin arrived. Re-typing the
 * classes fixed that instance; sharing them removes the next one, which is the
 * same argument `MAX_DETAIL_HEIGHT` makes in `sizes.ts`.
 */
export const DETAIL_GRID =
  "grid gap-x-10 gap-y-6 py-6 lg:grid-cols-[1fr_320px]";

export const PhotoDetail = ({
  pin,
  related,
}: {
  pin: Pin;
  related: readonly Pin[];
}) => (
  <article>
    {/* Recorded here, so every arrival counts — a shared link and the related
        wall as much as a tile in the feed. */}
    <RecordView pinId={pin.id} />
    <div className={DETAIL_GRID}>
      <div className="min-w-0">
        <DetailImage pin={pin} />
        {/* Under the image, as in the prototype — the credit belongs with the
            picture rather than at the end of a metadata list. */}
        <p className="mt-3 text-center text-sm text-muted-foreground">
          <Credit attribution={pin.attribution} />
        </p>
      </div>

      <div className="min-w-0">
        {/*
          `wrap-anywhere` is `ux-30`'s requirement: a museum title can be a
          sentence with no spaces in it, and the stored alt text can run to a
          paragraph. Without it one long word widens the column and the grid
          stops being two columns.
        */}
        <h1 className="text-xl font-semibold wrap-anywhere">
          {displayTitleFor(pin)}
        </h1>

        {/* The same two controls a tile offers, with room for their words. The
            objective for both milestones is that a tile *and the detail view*
            can be liked and saved; `LikeButton` and `SaveToBoard` are what keep
            each of those from becoming two behaviours. */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SaveToBoard pin={pin} className="detail-save">
            Save
          </SaveToBoard>
          <LikeButton pinId={pin.id} alt={pin.altText} className="detail-like">
            <span className="text-sm font-medium">Like</span>
          </LikeButton>
        </div>

        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <Fact label="Dimensions">
            {pin.width.toLocaleString("en")} × {pin.height.toLocaleString("en")}
          </Fact>
          <Fact label="Shape">{ORIENTATION_LABEL[pin.orientation]}</Fact>
          {/* **Omitted when it would repeat the heading.** Unsplash rows carry
              no title, so `displayTitleFor` falls back to the alt text — and
              then the `h1`, this row and the image's own `alt` were the same
              sentence three times, which a screen reader reads out three
              times. */}
          {pin.altText === displayTitleFor(pin) ? null : (
            <Fact label="Description">
              <span className="wrap-anywhere">{pin.altText}</span>
            </Fact>
          )}
        </dl>
      </div>
    </div>

    <RelatedWall pins={related} />
  </article>
);

/** One row of the facts list, so the label's styling has one owner. */
const Fact = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </>
);

/**
 * "Photo by X on Unsplash", with each part linked only where there is somewhere
 * to link to.
 *
 * Its own component because the alternative is a conditional inside a
 * conditional inside the JSX, where the thing that actually varies — whether the
 * creator's name is a link, and whether there is a creator at all — is the
 * hardest part to see.
 */
const Credit = ({ attribution }: { attribution: Attribution }) => (
  <>
    {attribution.creator ? (
      <>
        Photo by{" "}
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
        )}{" "}
        on{" "}
      </>
    ) : (
      <>From </>
    )}
    {/**
     * **Internal and external credits are different links.**
     * For a library pin this points at Unsplash or the museum, which is a plain
     * `<a>` with no referrer. For an upload (M8c) it points at the image's own
     * page in this app — and a plain `<a>` there is a full document load, which
     * for a session-held upload *destroys the thing the link leads to*: the only
     * route to an upload's own page always rendered "that upload is gone". A
     * `next/link` keeps it a client navigation, which is what every other
     * internal link in the project already is.
     */}
    {attribution.url.startsWith("/") ? (
      <Link href={attribution.url} className="underline underline-offset-2">
        {attribution.label}
      </Link>
    ) : (
      <a
        href={attribution.url}
        className="underline underline-offset-2"
        rel="noreferrer"
      >
        {attribution.label}
      </a>
    )}
  </>
);
