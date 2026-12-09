/**
 * Turning a file the reader chose into something the wall can lay out.
 *
 * **The layout's three values come from the file, in the browser, before
 * anything is shown.** `width`, `height` and the dominant colour are what N1 is
 * about — a tile's box is final before a single image byte is drawn — and they
 * are `NOT NULL` in the database for the same reason: a row that cannot be laid
 * out must not exist. An upload is held to the same standard, which is why the
 * preview tile has its final shape immediately rather than being a skeleton
 * that resizes.
 *
 * Split in two on purpose: `checkFile` is pure and cheap, so it can be unit
 * tested and can reject a 60 MB video before anything decodes it; `measureImage`
 * needs a real browser and is covered by the Playwright specs.
 */

/**
 * What the picker accepts.
 *
 * **JPEG, PNG and WebP** (Boyan, 8 December 2026). PNG matters more than it
 * looks: a screenshot is a PNG, and a screenshot is the most common kind of
 * upload that no camera produced — JPEG-only would reject it. The input format
 * never reaches the CDN anyway, because the service re-encodes into one fixed
 * ladder, so accepting three costs nothing at serving time.
 *
 * Not AVIF: it is a format we *emit*, and a browser that can encode one is rare
 * enough that accepting it only widens the decode surface.
 *
 * Not SVG, which is a document rather than an image — it can carry script, and
 * nothing downstream could give it a sensible pixel size.
 */
export const ACCEPTED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/** The `accept` attribute, from the same list rather than written out again. */
export const ACCEPT_ATTRIBUTE = ACCEPTED_TYPES.join(",");

/**
 * The largest file the picker takes, and the smallest image.
 *
 * 25 MB covers any phone photograph with room to spare. The floor exists
 * because a 40 px image is not a photograph to put in a wall — it is almost
 * always a mis-click on an icon — and the wall would stretch it across a
 * column.
 */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MIN_IMAGE_EDGE = 200;

/**
 * The longest alt text and title the form will store.
 *
 * Here rather than in the form, for the same reason `MAX_BOARD_NAME` lives in
 * `collections/boards.ts` and not in the dialog: the moment the service
 * validates these server-side it needs the same two numbers, and a form is the
 * wrong place to look them up from.
 */
export const MAX_ALT_TEXT = 180;
export const MAX_UPLOAD_TITLE = 100;

export type FileRejection =
  | { reason: "type"; detail: string }
  | { reason: "size"; detail: string }
  | { reason: "dimensions"; detail: string }
  | { reason: "unreadable"; detail: string };

/**
 * The cap, as a round number of megabytes.
 *
 * **Only ever the cap, never the file.** Printing the file's own size next to
 * the limit reads as a contradiction at the boundary: a unit test caught a file
 * one byte over producing "That image is 25 MB. The limit is 25 MB." Any
 * rounding has that problem somewhere, and no rounding is precise enough to be
 * worth it — the reader's next move is the same either way, and their file
 * manager already knows the size. So the sentence says what is true for every
 * rejected file instead.
 */
const CAP_LABEL = `${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB`;

/**
 * The checks that need only the file's own metadata.
 *
 * Returns `null` when the file is acceptable so far — "so far" because the
 * dimensions are not knowable until it is decoded.
 */
export const checkFile = (file: File): FileRejection | null => {
  if (!ACCEPTED_TYPES.includes(file.type as (typeof ACCEPTED_TYPES)[number])) {
    return {
      reason: "type",
      // Naming what was offered, because "invalid file" leaves the reader to
      // guess which of their three dragged files was the problem.
      detail: `${file.name || "That file"} is not a JPEG, PNG or WebP.`,
    };
  }

  if (file.size > MAX_FILE_BYTES) {
    return {
      reason: "size",
      detail: `${file.name || "That file"} is larger than the ${CAP_LABEL} limit.`,
    };
  }

  return null;
};

export type Measured = {
  width: number;
  height: number;
  /** `#rrggbb`, which is what a tile paints before the image decodes. */
  dominantColor: string;
  /** An object URL for the file. The caller owns revoking it. */
  url: string;
};

const hex = (value: number) => value.toString(16).padStart(2, "0");

/**
 * Decode the file, measure it, and average it down to one colour.
 *
 * **The dominant colour is the whole image drawn into a single pixel**, which is
 * the browser's own downscale and costs nothing — no sampling loop, no
 * clustering. It is an average rather than a true dominant hue, which is
 * exactly what `tile-image.tsx` wants: the colour sits *behind* the photograph
 * while it decodes, so what matters is that it is in the right key, not that it
 * names the subject.
 *
 * `createImageBitmap` rather than an `<img>` and a load event: it decodes off
 * the main thread, it rejects rather than silently producing a 0×0 image for a
 * file whose bytes do not match its type, and it is the only one of the two that
 * cannot be fooled by a renamed `.txt`.
 */
export const measureImage = async (
  file: File,
): Promise<
  { ok: true; value: Measured } | { ok: false; error: FileRejection }
> => {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return {
      ok: false,
      error: {
        reason: "unreadable",
        // The honest message: the extension and the bytes disagree, or the file
        // is truncated. Either way the reader's next move is a different file.
        detail: `${file.name || "That file"} could not be read as an image.`,
      },
    };
  }

  try {
    const { width, height } = bitmap;
    if (Math.min(width, height) < MIN_IMAGE_EDGE) {
      return {
        ok: false,
        error: {
          reason: "dimensions",
          detail: `That image is ${width} × ${height}. Both sides need to be at least ${MIN_IMAGE_EDGE} pixels.`,
        },
      };
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: false });
    if (context === null) {
      return {
        ok: false,
        error: {
          reason: "unreadable",
          detail: "This browser cannot read images.",
        },
      };
    }
    context.drawImage(bitmap, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;

    return {
      ok: true,
      value: {
        width,
        height,
        dominantColor: `#${hex(red)}${hex(green)}${hex(blue)}`,
        url: URL.createObjectURL(file),
      },
    };
  } finally {
    // Released either way: an `ImageBitmap` holds decoded pixels, which for a
    // 25 MB photograph is far more memory than the file itself.
    bitmap.close();
  }
};
