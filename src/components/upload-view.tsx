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
import { newUploadId, uploadSession, uploadToPin } from "@/lib/uploads/session";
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
export const UploadView = () => {
  const router = useRouter();

  /**
   * The measured image, or nothing chosen yet.
   *
   * **`Measured`, not `{ file, measured }`.** The `File` had no reader, and
   * holding one in state on the single screen whose job is controlling a blob's
   * lifetime is the wrong kind of accident to leave lying about.
   */
  const [chosen, setChosen] = useState<Measured | null>(null);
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
  useEffect(
    () => () => {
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
    setChosen(read.value);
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
       * **The limit, said once and in advance.** Nothing is stored anywhere:
       * the file never leaves this browser and the feed forgets it on reload.
       * A reader who finds that out by losing something would be right to call
       * it a bug; a reader told first is being shown a prototype.
       */}
      <p className="mt-2 text-sm text-muted-foreground">
        Your artwork stays in this browser — it is not sent anywhere, and the
        feed forgets it when you reload. Storing uploads for real comes next.
      </p>

      {/**
       * **The one surface in this app that needs JavaScript.** M1's promise is
       * that the *feed* works without it — `first-paint-no-js.spec.ts` checks
       * every tile's position with scripting off — and that promise holds
       * because the wall is server-rendered. Reading a file, measuring it and
       * putting it in a list are all browser work with no server behind them,
       * so with scripting off this page can only be honest about it. Said in
       * `<noscript>` rather than detected, which cannot be wrong.
       */}
      <noscript>
        <p className="mt-4 text-sm font-medium">
          Uploading needs JavaScript: the image is read and measured in your
          browser, and nothing is sent to a server. The rest of Pinsplash works
          without it.
        </p>
      </noscript>

      {rejection === null ? null : (
        <Alert variant="destructive" className="mt-4">
          {rejection.detail}
        </Alert>
      )}

      {chosen === null ? (
        <DropZone accept={ACCEPT_ATTRIBUTE} busy={reading} onFile={take} />
      ) : (
        <UploadForm
          measured={chosen}
          onCancel={() => {
            URL.revokeObjectURL(chosen.url);
            held.current = null;
            setChosen(null);
            setRejection(null);
          }}
          submitting={adding}
          onSubmit={({ altText, title, tags }) => {
            if (adding) return;
            setAdding(true);
            // The pin owns the URL from here; forgetting it is what stops the
            // unmount revoking an image the feed is still drawing.
            held.current = null;
            uploadSession.add(
              uploadToPin({
                id: newUploadId(),
                measured: chosen,
                altText,
                title,
                tags,
              }),
            );
            // To the feed, because seeing it arrive as the first tile is the
            // whole point of the step. The detail page is one click away.
            router.push("/");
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
  measured,
  submitting,
  onCancel,
  onSubmit,
}: {
  measured: Measured;
  /** True once the image has been added and the navigation is in flight. */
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

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={onCancel}>
            Choose another
          </Button>
          <Button type="submit" disabled={!described || submitting}>
            Add to the feed
          </Button>
        </div>
      </div>
    </form>
  );
};
