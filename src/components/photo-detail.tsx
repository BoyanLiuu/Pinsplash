import { DetailImage } from "@/components/detail-image";
import { DeleteUpload } from "@/components/delete-upload";
import { LikeButton } from "@/components/like-button";
import Link from "next/link";

import { DownloadMenu } from "@/components/download-button";
import { SaveToBoard } from "@/components/save-to-board";
import { Skeleton } from "@/components/ui/skeleton";
import { decimal } from "@/lib/format/counts";
import { isTopic, topicLabel } from "@/lib/feed/topics";
import { EMPTY_SEARCH, searchHref } from "@/lib/search/search-url";
import { RecordView } from "@/components/record-view";
import { RelatedWall } from "@/components/related-wall";
import { ORIENTATION_LABEL, displayTitleFor } from "@/lib/feed/pin";
import type { Attribution, Pin } from "@/lib/feed/pin";
import type { PinCounts } from "@/lib/counts/schema";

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
 * **The list of things the prototype shows and this does not is now empty.**
 * `ux-8`'s download menu and `ux-7`'s view and download figures arrived at M10b;
 * Like, Save, tags and the "4 / 60" counter arrived on 8 December. What is
 * deliberately *not* here is camera and lens, which the pivot to museum artwork
 * settled rather than deferred: a painting has no EXIF, and the facts list shows
 * the museum's own label instead.
 *
 * Two things are passed in rather than rendered here. `count` is the overlay's
 * "4 / 60" — see its note for the bundle that saves the cold page — and `counts`
 * is the pair of figures, which only a route with a database row can supply.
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
  counts,
  count,
}: {
  pin: Pin;
  related: readonly Pin[];
  /**
   * How often this image has been viewed and downloaded here (M10b).
   *
   * **Absent for an upload, which is the one caller that cannot have figures.**
   * `UploadDetail` renders this same component for an image that lives in one
   * browser tab and has no row until M11a — so there is nothing to count
   * against, and the row is omitted rather than shown as two zeroes. A zero
   * means "nobody has downloaded this yet", which would be a false statement
   * about a photograph the reader added thirty seconds ago.
   */
  counts?: PinCounts;
  /**
   * The overlay's "4 / 60", passed in rather than rendered here.
   *
   * **Because the counter is only ever true in the overlay, and importing it
   * cost the cold page the whole stepping module.** `PhotoCount` lives beside
   * `PhotoNav` in one `"use client"` file, so a static import made the chevrons,
   * their two icons, a `window` keydown listener and `useRouter` client
   * dependencies of `/photo/[id]` — a route that can never show any of them,
   * since the list a photograph was opened from is memory and a cold load has
   * none. A review measured it in that route's manifest.
   */
  count?: React.ReactNode;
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
          {/* The word is the control's own now — it reads "Saved" once the
              artwork is on a board. */}
          <SaveToBoard pin={pin} className="detail-save" withLabel />
          <LikeButton pinId={pin.id} alt={pin.altText} className="detail-like">
            <span className="text-sm font-medium">Like</span>
          </LikeButton>
          {/* Renders nothing unless this upload is the reader's own, and
              nothing while that is still unknown — `delete-upload.tsx` says why
              absent beats disabled for a destructive control. */}
          <DeleteUpload pinId={pin.id} altText={pin.altText} />
          <DownloadMenu pin={pin} className="detail-download">
            Download
          </DownloadMenu>
        </div>

        {count}

        <Activity counts={counts} />

        <TagRow tags={pin.tags} />

        {/**
         * **A museum label, not a file inspector** (Boyan, 9 December 2026).
         * Date, medium and the work's real size in centimetres are what someone
         * looking at a painting wants; its pixel dimensions were an artefact of
         * the library having been stock photography, and the EXIF rows this
         * list was built around — camera, lens, aperture — do not exist for a
         * painting at all.
         *
         * Each one is omitted when the museum has not recorded it rather than
         * rendered empty, which `Fact` does by returning null: a label with
         * nothing beside it reads as a loading state that never finishes.
         * `physicalDimensions` is the museum's own string, two unit systems and
         * all — parsing it would throw away the frame measurement and the
         * "approximately" that some of them carry.
         */}
        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <Fact label="Date">{pin.dateDisplay}</Fact>
          <Fact label="Medium">{pin.medium}</Fact>
          <Fact label="Dimensions">{pin.physicalDimensions}</Fact>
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

/**
 * Views and downloads, as `ux-7` draws them: a label above its figure.
 *
 * **Two columns, not the prototype's three.** The third is "Published", which
 * was the date Unsplash's photographer posted the photograph. The museum has no
 * equivalent — when the *work* was made is already in the facts list as `Date`,
 * and `ingested_at` is the same afternoon for all 2,582 rows, so a column
 * repeating one date for the whole library is noise wearing a heading.
 *
 * **Zero is shown, not hidden — for a row that has one.** Unlike `Fact`, a
 * figure of zero is meaningful here: "0 downloads" is a true and useful thing to
 * say about an artwork nobody has taken, where a missing row would read as a
 * feature still loading. The columns are `NOT NULL DEFAULT 0`, so a stored image
 * always has a number. An upload has no row at all, and that is the one case
 * where the whole block is omitted.
 */
const Activity = ({ counts }: { counts?: PinCounts }) => {
  // See the prop's own note: no row, no figures, no heading promising them.
  if (!counts) return null;

  return (
    <dl className="mt-6 flex gap-10">
      <Figure label="Views" value={counts.views} />
      <Figure label="Downloads" value={counts.downloads} />
    </dl>
  );
};

/**
 * One figure under its label, so the styling has one owner — as `Fact` does for
 * a row of the facts list.
 */
const Figure = ({ label, value }: { label: string; value: number }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    {/* `tabular-nums` so a count that ticks up on reload does not shift the
        column beside it. */}
    <dd className="text-sm font-semibold tabular-nums">{decimal(value)}</dd>
  </div>
);

/** One row of the facts list, so the label's styling has one owner. */
const Fact = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => {
  // **Nothing recorded, nothing rendered.** Date, medium and dimensions are all
  // nullable — an anonymous fragment may have none of them — and a `<dt>` with
  // an empty `<dd>` beside it reads as a value still loading.
  if (children === null || children === undefined || children === "") {
    return null;
  }

  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
};

/**
 * "Artwork by X, Art Institute of Chicago", with each part linked only where
 * there is somewhere to link to.
 *
 * **"Artwork by", not "Photo by"** (9 December 2026): the library is a museum
 * collection, and the word is the one the credit is about. The structure is
 * unchanged — the source's label still comes from `attribution.label`, so this
 * component still cannot tell where the image came from (Appendix A.1).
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
        Artwork by{" "}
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

/**
 * The image's tags, each a way to see more like it (`ux-7`'s chip row).
 *
 * **A topic slug goes to its tab; anything else goes to search.** The tab is
 * the better destination when there is one: it is an indexed containment query
 * over the whole library with a keyset cursor behind it, where a search for the
 * same word matches titles and alt text and would miss most of what the tag
 * actually marks. Everything a reader typed on an upload goes to search, which
 * is the only thing that can answer it until M10 puts tags in the index.
 *
 * Today a library row carries exactly one tag — its topic — so this is one chip
 * per photograph and several per upload. It fills out at M10 when the ingest
 * collects what the sources already return.
 */
const TagRow = ({ tags }: { tags: readonly string[] }) =>
  tags.length === 0 ? null : (
    <ul className="mt-5 flex flex-wrap gap-2">
      {tags.map((tag) => (
        <li key={tag}>
          <Link
            href={
              isTopic(tag)
                ? `/topic/${tag}`
                : // `searchHref`, not a template string: it is the one writer of
                  // this URL's shape (§3), and it encodes through
                  // `URLSearchParams` — so a two-word tag reached from here and
                  // the same search typed into the field produce *one* URL
                  // rather than `+` and `%20` versions of it, which would be two
                  // recent entries and two cache keys.
                  searchHref({ ...EMPTY_SEARCH, q: tag })
            }
            className="tag-chip"
          >
            {isTopic(tag) ? topicLabel(tag) : tag}
          </Link>
        </li>
      ))}
    </ul>
  );

/**
 * The two-column layout with the image's space reserved.
 *
 * **Shared by both photo routes**, which is the point: it stands in for
 * `PhotoDetail` while a pin is in flight, so the two must agree on the grid or
 * the page jumps when the pin lands. The cold page's version had already
 * drifted once — it still described M2's single `max-w-3xl` column and shifted
 * the whole page sideways on resolve — and the overlay needed the same thing on
 * 8 December, which is one copy too many to keep writing out.
 */
export const PhotoDetailSkeleton = () => (
  <div className={DETAIL_GRID}>
    <Skeleton className="aspect-[3/2] w-full rounded-lg" />
    <div>
      <Skeleton className="h-6 w-3/4" />
      <Skeleton className="mt-6 h-4 w-1/2" />
      <Skeleton className="mt-3 h-4 w-2/3" />
    </div>
  </div>
);
