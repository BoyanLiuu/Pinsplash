"use client";

import { ImagePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TOPICS } from "@/lib/feed/topics";
import {
  ACCEPT_ATTRIBUTE,
  MAX_ALT_TEXT,
  MAX_UPLOAD_TITLE,
  type FileRejection,
  type Measured,
  checkFile,
  measureImage,
} from "@/lib/uploads/read-file";
import { uploadSession, uploadToPin } from "@/lib/uploads/session";
import type { UploadStep } from "@/lib/uploads/upload";
import { UploadStepFailed, uploadImage } from "@/lib/uploads/upload";
import { MAX_TAGS, normaliseTags } from "@/lib/uploads/tags";

/**
 * Choose an artwork, describe it, and put it in the feed (M8c).
 *
 * **"Your artwork", not "an image"** (Boyan, 9 December 2026). The library is a
 * museum collection now, and the gesture this offers a reader is adding their
 * own work beside it — which is a different invitation from "upload a photo".
 *
 * **Two steps, because the second one needs the first.** Until a file has been
 * decoded there is no shape to preview and no colour to paint, so the form does
 * not exist yet; once it has, the preview is a real tile at its real aspect
 * ratio and the reader is describing something they can see.
 *
 * **Alt text is required.** The database column is `NOT NULL` and `altTextFor`
 * falls back to the title precisely so that no tile is ever announced as just
 * "link" — a form that let it through would be the one place in the app that
 * could create an image nobody using a screen reader can identify. It is the
 * first field rather than the last for the same reason.
 */
/**
 * What to call each step when it fails, in words a reader can act on.
 *
 * Deliberately not the internal step names: `presign` means nothing to anybody,
 * and the reader's question is always the same — is this my file, my account, or
 * the service?
 */
const STEP_LABEL: Record<UploadStep, string> = {
  encode: "Could not prepare that image.",
  presign: "Could not start the upload.",
  transfer: "The upload did not finish.",
  complete: "The image uploaded but could not be saved.",
};

export const UploadView = () => {
  const router = useRouter();

  /**
   * The measured image and the file it came from, or nothing chosen yet.
   *
   * **The `File` is held now, which it deliberately was not at M8c.** That
   * comment read: *"`Measured`, not `{ file, measured }` — the `File` had no
   * reader, and holding one in state on the single screen whose job is
   * controlling a blob's lifetime is the wrong kind of accident to leave lying
   * about."* The caution was right and the premise expired: `encode.ts` reads
   * it, because the bytes that go to S3 are a re-encode of the original rather
   * than the original itself.
   *
   * The lifetime worry it was guarding against is unchanged, and `held` below is
   * still the thing that answers it — a `File` is a handle, not decoded pixels,
   * so it is the object URL that costs memory and the object URL that is
   * tracked.
   */
  const [chosen, setChosen] = useState<{
    file: File;
    measured: Measured;
  } | null>(null);
  const [rejection, setRejection] = useState<FileRejection | null>(null);
  const [reading, setReading] = useState(false);
  /**
   * Submitted once, whatever the pointer does.
   *
   * `router.push` is asynchronous, so the form stays on screen for a moment
   * after the press — long enough for a second click to add the same photograph
   * again under a different id, sharing one object URL. A review caught it.
   */
  const [adding, setAdding] = useState(false);

  /**
   * How far the transfer has got, and what went wrong if it did.
   *
   * **`null` progress means "not uploading"**, which is a different state from
   * `0` — at zero the bar is drawn and empty, which is what a reader on a slow
   * connection should see while the first bytes leave.
   */
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState<{
    step: UploadStep;
    message: string;
  } | null>(null);

  /**
   * The object URL this page is holding, and whether a pin took it.
   *
   * **Revoked on the way out unless an upload owns it.** A URL handed to
   * `uploadToPin` must outlive this page — it is what the tile draws — but one
   * belonging to an image the reader chose and then navigated away from is
   * decoded pixels with no referent, kept until the tab closes. A review
   * caught the paths that leaked: the header link, Back, and a second file
   * chosen while the first was still in the form.
   */
  const held = useRef<string | null>(null);

  // **One ref, not a URL plus a "was it kept" flag.** Handing the URL to a pin
  // is expressed by forgetting it here, which collapses the compound condition
  // a review pointed at: there is exactly one question, and it is "is this page
  // still responsible for a URL".
  /**
   * **Whether this page is still on screen**, read by the upload's callbacks.
   *
   * A review found what happens without it: leaving the page mid-upload revokes
   * the object URL, and the still-running success path then hands that revoked
   * URL to a session pin — a permanently broken tile in the feed — and calls
   * `router.push("/")` from an unmounted component, yanking the reader off
   * whatever page they had navigated to. The upload itself was never cancelled.
   *
   * A ref rather than state because the callbacks need the value *after* the
   * component is gone, which is exactly when state is unavailable.
   */
  const mounted = useRef(true);

  useEffect(
    () => () => {
      mounted.current = false;
      if (held.current !== null) URL.revokeObjectURL(held.current);
    },
    [],
  );

  const take = useCallback(async (file: File | undefined) => {
    if (file === undefined) return;

    // A second choice replaces the first, so the first's URL goes now.
    if (held.current !== null) {
      URL.revokeObjectURL(held.current);
      held.current = null;
    }

    const cheap = checkFile(file);
    if (cheap !== null) {
      setRejection(cheap);
      setChosen(null);
      return;
    }

    setReading(true);
    const read = await measureImage(file);
    setReading(false);

    if (!read.ok) {
      setRejection(read.error);
      setChosen(null);
      return;
    }

    setRejection(null);
    held.current = read.value.url;
    setChosen({ file, measured: read.value });
    // Every setter here is stable by React's contract and `held` is a ref, so
    // this closes over nothing that changes.
  }, []);

  /**
   * Paste an image straight onto the page (`Cmd`/`Ctrl`+`V`).
   *
   * **Because a screenshot is the commonest upload no camera produced**, and
   * pasting is how a person uses one — the alternative is saving it to the
   * desktop first so the file dialog has something to open. The handler goes
   * through the same `take` as the picker and the drop target, so validation,
   * measurement and the rejection messages are shared rather than a third copy.
   *
   * On the document rather than an input: there is nothing focused to paste
   * *into* until a file has been chosen, and asking the reader to click
   * somewhere first would defeat the point. Only while no image is chosen, so a
   * paste into the alt-text field stays a paste.
   */
  useEffect(() => {
    if (chosen !== null) return;
    const onPaste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.items ?? [])]
        .find((item) => item.kind === "file")
        ?.getAsFile();
      if (file === null || file === undefined) return;
      event.preventDefault();
      void take(file);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [chosen, take]);

  return (
    <div className="max-w-2xl py-6">
      <h1 className="text-2xl font-semibold">Upload your artwork</h1>
      {/**
       * **What happens to the file, said once and in advance.**
       *
       * This copy read *"Your artwork stays in this browser — it is not sent
       * anywhere, and the feed forgets it when you reload"*, which was true at
       * M8c and is **false as of M11a**. A review caught it, and it is the worst
       * kind of stale copy: a privacy promise about bytes that are now
       * published to a public feed and a public CDN. Someone could have
       * uploaded something private on the strength of that sentence.
       *
       * So it says the three things that are now true, in the order that
       * matters to a reader deciding whether to press the button: it is
       * published, the original does not leave the device, and it can be
       * removed afterwards — with the honest caveat that removal is not
       * retroactive, because the CDN caches for a year and we do not
       * invalidate.
       */}
      <p className="mt-2 text-sm text-muted-foreground">
        Your artwork is published to the public feed, so anyone can see it. The
        original never leaves this device — your browser makes a smaller copy,
        without the location and camera data — and you can delete it later,
        though copies already sent to the image CDN may be served for a while
        afterwards.
      </p>

      {/**
       * **The one surface in this app that needs JavaScript.** M1's promise is
       * that the *feed* works without it — `first-paint-no-js.spec.ts` checks
       * every tile's position with scripting off — and that promise holds
       * because the wall is server-rendered. Reading a file, re-encoding it and
       * uploading it with progress are all browser work, so with scripting off
       * this page can only be honest about it. Said in `<noscript>` rather than
       * detected, which cannot be wrong.
       *
       * The old wording claimed "nothing is sent to a server", which M11a made
       * false — see the paragraph above.
       */}
      <noscript>
        <p className="mt-4 text-sm font-medium">
          Uploading needs JavaScript: your browser reads the image, makes a
          smaller copy and uploads that. The rest of Pinsplash works without it.
        </p>
      </noscript>

      {rejection === null ? null : (
        <Alert variant="destructive" className="mt-4">
          {rejection.detail}
        </Alert>
      )}

      {failure === null ? null : (
        <Alert variant="destructive" className="mt-4">
          {/**
           * **Which step failed, in the reader's words.** The three steps fail
           * for unrelated reasons — a rate limit, a body S3 refused, a
           * verification that rejected the bytes — and "upload failed" leaves
           * nobody knowing whether to retry, choose a smaller file, or wait.
           *
           * The file and the typed text are still here, so retrying is pressing
           * the button again rather than starting over.
           */}
          <strong>{STEP_LABEL[failure.step]}</strong> {failure.message}
        </Alert>
      )}

      {chosen === null ? (
        <DropZone accept={ACCEPT_ATTRIBUTE} busy={reading} onFile={take} />
      ) : (
        <UploadForm
          measured={chosen.measured}
          progress={progress}
          onCancel={() => {
            URL.revokeObjectURL(chosen.measured.url);
            held.current = null;
            setChosen(null);
            setRejection(null);
            setFailure(null);
          }}
          submitting={adding}
          onSubmit={async ({ altText, title, tags }) => {
            if (adding) return;
            setAdding(true);
            setFailure(null);
            setProgress(0);

            try {
              const { pinId } = await uploadImage(
                {
                  file: chosen.file,
                  altText,
                  title,
                  tags,
                  dominantColor: chosen.measured.dominantColor,
                },
                (fraction) => {
                  if (mounted.current) setProgress(fraction);
                },
              );

              /**
               * **The upload finished after the reader left.** The row and the
               * object exist — the server's work is done and correct — but this
               * page's object URL has already been revoked by the unmount, so
               * adding a session pin would put a broken tile in the feed, and
               * navigating would move a reader who has gone somewhere else.
               *
               * Doing nothing is right: the image is in the library, and the
               * next feed page that includes it will show it from the CDN.
               */
              if (!mounted.current) return;

              /**
               * **The session tile carries the *server's* id.** M8c minted its
               * own with `newUploadId()`, which was right when nothing was
               * persisted; now the row exists, and using its id means the
               * store's merge-by-id dedupes the optimistic tile against the real
               * row as soon as a feed page includes it. No "drop this one" call
               * and no window where the same image is on screen twice.
               *
               * The store still earns its place: feed pages are cached for an
               * hour, so without it a reader would upload an image and not see
               * it.
               */
              held.current = null;
              uploadSession.add(
                uploadToPin({
                  id: pinId,
                  measured: chosen.measured,
                  altText,
                  title,
                  tags,
                }),
              );

              // To the feed, because seeing it arrive as the first tile is the
              // whole point of the step. The detail page is one click away.
              router.push("/");
            } catch (error: unknown) {
              /**
               * **The file is kept.** Everything the reader provided is still in
               * state, so the remedy is pressing the button again — which is the
               * difference between a failure and losing their work.
               */
              if (!mounted.current) return;
              setProgress(null);
              setAdding(false);
              setFailure(
                error instanceof UploadStepFailed
                  ? { step: error.step, message: error.message }
                  : { step: "complete", message: "something went wrong" },
              );
            }
          }}
        />
      )}
    </div>
  );
};

/**
 * The picker: a drop target that is also a button.
 *
 * **A real `<input type="file">`, visually hidden rather than replaced.** It is
 * the only control that opens the file dialog from the keyboard, and a `<div>`
 * with a click handler is reachable by pointer only. The label is what makes
 * the whole panel clickable, so there is one control and not two that can
 * disagree.
 */
const DropZone = ({
  accept,
  busy,
  onFile,
}: {
  accept: string;
  busy: boolean;
  onFile: (file: File | undefined) => void;
}) => {
  const inputId = useId();
  const [over, setOver] = useState(false);

  return (
    <div
      className="upload-drop"
      data-over={over ? "" : undefined}
      // `preventDefault` on both, or the browser navigates to the dropped file
      // and the page is simply gone.
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      // **`relatedTarget`, not a bare handler.** `dragleave` fires as the
      // pointer crosses a *child* — the icon, the label — so the highlight
      // flickered off and on while the reader was still over the target.
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOver(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFile(event.dataTransfer.files[0]);
      }}
    >
      <input
        id={inputId}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(event) => {
          onFile(event.target.files?.[0]);
          // Cleared so choosing the *same* file again still fires a change —
          // which is what happens after a rejection the reader has fixed.
          event.target.value = "";
        }}
      />
      <ImagePlus aria-hidden className="size-8 text-muted-foreground" />
      <Label htmlFor={inputId} className="upload-drop-label">
        {busy ? "Reading…" : "Choose an artwork"}
      </Label>
      <p className="text-sm text-muted-foreground">
        or drag one here, or paste — JPEG, PNG or WebP, up to 25 MB
      </p>
    </div>
  );
};

const UploadForm = ({
  progress,
  measured,
  submitting,
  onCancel,
  onSubmit,
}: {
  measured: Measured;
  /**
   * How much of the transfer has left the device, or `null` when no upload is
   * running. `0` is a real value — an empty bar is what a reader on a slow
   * connection should see while the first bytes go.
   */
  progress: number | null;
  /** True once the upload has started and until it fails or navigates away. */
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (values: {
    altText: string;
    title: string;
    tags: string[];
  }) => void;
}) => {
  const altId = useId();
  const titleId = useId();
  const tagsId = useId();
  const tagsHintId = useId();
  const altHintId = useId();
  const progressId = useId();

  const [altText, setAltText] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");

  const described = altText.trim().length > 0;

  return (
    <form
      className="mt-6 grid gap-6 sm:grid-cols-[200px_minmax(0,1fr)]"
      onSubmit={(event) => {
        event.preventDefault();
        if (!described || submitting) return;
        onSubmit({ altText: altText.trim(), title, tags: normaliseTags(tags) });
      }}
    >
      {/**
       * The preview, at the file's own aspect ratio and over its own colour —
       * the same two things a tile in the wall is built from, so what the
       * reader sees here is what they will see there.
       */}
      <div>
        <div
          className="upload-preview"
          style={{
            aspectRatio: `${measured.width} / ${measured.height}`,
            backgroundColor: measured.dominantColor,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={measured.url} alt="" />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {measured.width} × {measured.height}
        </p>
      </div>

      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor={altId}>Alt text</Label>
          <Textarea
            id={altId}
            value={altText}
            onChange={(event) => setAltText(event.target.value)}
            maxLength={MAX_ALT_TEXT}
            rows={3}
            required
            autoFocus
            aria-describedby={altHintId}
          />
          <div
            id={altHintId}
            className="flex items-baseline justify-between gap-4 text-xs text-muted-foreground"
          >
            <span>
              Describe the image for anyone who cannot see it. This becomes the
              tile&rsquo;s name, so it is required.
            </span>
            {/* The counter `board-form-dialog.tsx` argues for: `maxLength` stops
                the typing, and a limit nobody is told about looks like a broken
                keyboard. This is the field with the strongest claim to it — it
                is required and has the longest limit. */}
            <span aria-live="polite" className="shrink-0">
              {altText.length} / {MAX_ALT_TEXT}
            </span>
          </div>
        </div>

        <div className="grid gap-2">
          <Label htmlFor={titleId}>
            Title{" "}
            <span className="font-normal text-muted-foreground">
              (optional)
            </span>
          </Label>
          <Input
            id={titleId}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={MAX_UPLOAD_TITLE}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor={tagsId}>
            Tags{" "}
            <span className="font-normal text-muted-foreground">
              (optional)
            </span>
          </Label>
          {/**
           * **A free text field, not a picker of nine** (Boyan, 8 December
           * 2026). A topic is a tag now, so tagging an image `coast` is what
           * puts it under Coast — and asking someone to file their own
           * photograph into a taxonomy built for ingesting stock photography
           * was the weakest thing in M8c. Nobody photographing their kitchen
           * thinks "this is Still life, slug `still`".
           *
           * No suggestions yet: the typeahead needs a corpus, which arrives
           * with the database at M10. Until then this is the honest version of
           * the question rather than a wrong one.
           */}
          <Input
            id={tagsId}
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            placeholder="teal, flat, test"
            aria-describedby={tagsHintId}
          />
          <p id={tagsHintId} className="text-xs text-muted-foreground">
            Comma separated, up to {MAX_TAGS}. A tag that matches a feed tab —{" "}
            {TOPICS.slice(0, 3)
              .map((topic) => topic.slug)
              .join(", ")}{" "}
            and six more — puts your artwork under it.
          </p>
        </div>

        {progress === null ? null : (
          /**
           * **A real `<progress>`, not a styled div.** It is announced as a
           * progress indicator and reports its value without an `aria-*`
           * attribute to keep in sync — and `XMLHttpRequest`'s
           * `upload.onprogress` is the only way to know the value at all, which
           * is why `upload.ts` uses XHR for the transfer and `fetch` for
           * everything else.
           *
           * The label says what is happening rather than a percentage, because
           * the number is already in the element.
           */
          <div className="space-y-1">
            <label
              htmlFor={progressId}
              className="text-sm text-muted-foreground"
            >
              {progress < 1 ? "Uploading…" : "Saving…"}
            </label>
            <progress
              id={progressId}
              max={1}
              value={progress}
              className="block h-2 w-full"
            />
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={submitting}
          >
            Choose another
          </Button>
          <Button type="submit" disabled={!described || submitting}>
            {submitting ? "Adding…" : "Add to the feed"}
          </Button>
        </div>
      </div>
    </form>
  );
};
