"use client";

import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { SaveFace, saveLabel } from "@/components/save-face";
import { usePathname } from "next/navigation";
import { useId, useState } from "react";

import { BoardCover } from "@/components/board-cover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { MAX_BOARD_NAME } from "@/lib/collections/board";
import { useBoardCovers } from "@/lib/collections/use-board-covers";
import { useBoardActions, useBoards } from "@/lib/collections/use-boards";
import type { Pin } from "@/lib/feed/pin";
import {
  BOARD_ROW_COVER_SIZES,
  IMAGE_REQUEST_ATTRS,
  SAVE_THUMB_SIZES,
} from "@/lib/images/sizes";
import { imageAttrs } from "@/lib/images/srcset";

/**
 * The save popover itself, loaded on demand (`impeccable/ux-18`, `ux-19`).
 *
 * **Its own module so that `next/dynamic` has something to split.** It was part
 * of `save-to-board.tsx`, which every tile renders — so Radix's Popover, Popper
 * and floating-ui, its dismissable-layer and focus-scope machinery, and the
 * boards store were all static dependencies of the feed. Measured by a review:
 * **+26,028 bytes gzipped of hydration-blocking JavaScript on `/`, `/likes`,
 * `/history`, `/search` and `/topic/*`** — a 15% increase for a control nobody
 * has pressed yet. Splitting it here recovers 94% of that.
 *
 * It mounts already open, because the press that loads it is the press that
 * opens it. `save-to-board.tsx` has the trigger that survives in the HTML.
 *
 * **Saving is per board and additive.** A board the image is already in shows
 * "Saved" with nothing to press, because un-saving it from here would be a
 * destructive action hidden inside a list of safe ones — removal lives on the
 * board page, where the thing being removed is in front of the reader and
 * `ux-23`'s undo is available.
 */
export const SaveToBoardPopover = ({
  pin,
  className,
  withLabel,
}: {
  pin: Pin;
  className?: string;
  /** Show the word beside the icon, as the detail view's control does. */
  withLabel?: boolean;
}) => {
  const [open, setOpen] = useState(true);
  const { isSaved } = useBoards();

  /**
   * **`open` is the only state, and closing does not unmount anything.**
   *
   * There was an `onClose` here that told `save-to-board.tsx` to swap the plain
   * button back. It caused two defects — see that file — and the worse of them
   * came from this `Popover` being *controlled*: `BoardList` called
   * `setOpen(false)` directly, so `onOpenChange` never fired and the callback
   * never ran. With nothing to notify, there is one path again and both the
   * trigger and this component survive the close, which is what Radix needs to
   * put focus back.
   */
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* The same button, in the same place, so Radix has an anchor to position
          against and somewhere to put focus back when it closes. */}
      {/* **The visible button while the popover exists**, so it has to show the
          same state as the one it replaced — `save-face.tsx` is why that is one
          definition now rather than two that drifted. */}
      <PopoverTrigger
        className={className}
        aria-label={saveLabel(pin.altText, isSaved(pin.id))}
        data-saved={isSaved(pin.id) ? "" : undefined}
      >
        <SaveFace saved={isSaved(pin.id)} withLabel={withLabel} />
      </PopoverTrigger>
      {/* The list is built only while the popover is open, so closing it drops
          the store subscription and the cover query during the animation. */}
      <PopoverContent align="end" className="w-80 p-0">
        {open ? <BoardList pin={pin} onSaved={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
};

const BoardList = ({
  pin,
  onSaved,
}: {
  pin: Pin;
  /** Called after a save, so the popover closes on the action it came for. */
  onSaved: () => void;
}) => {
  const filterId = useId();
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);

  const { boards, isLoading } = useBoards();
  const { addToBoard, createBoard } = useBoardActions();
  // Where to return to after signing in, for the gate below.
  const here = usePathname();

  const { coverFor } = useBoardCovers(boards ?? []);

  /**
   * **`ux-16`'s gate, in the popover.** A review found this panel showing a
   * signed-out reader an empty board list with no explanation, and a Create
   * form whose `401` was swallowed — the worst of the three possible answers,
   * because it looks like the feature is broken rather than gated.
   *
   * Shown in place of the list rather than redirecting: the reader opened this
   * to save *this* artwork, and `redirect_url` brings them back to it. The
   * artwork's own thumbnail stays above, which is what `ux-16` draws.
   */
  if (boards === null && !isLoading) {
    return (
      <div className="save-board p-4">
        <p className="text-sm font-medium">Sign in to save this artwork</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Boards are saved to your account, so your collections are there on
          every device you use.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button asChild size="sm">
            <Link href={`/sign-up?redirect_url=${encodeURIComponent(here)}`}>
              Create a free account
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/sign-in?redirect_url=${encodeURIComponent(here)}`}>
              Log in
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const needle = filter.trim().toLowerCase();
  const shown = (boards ?? []).filter((board) =>
    board.name.toLowerCase().includes(needle),
  );

  return (
    <div className="save-board">
      <div className="flex items-center gap-3 border-b p-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          {...imageAttrs(pin.images)}
          {...IMAGE_REQUEST_ATTRS}
          sizes={SAVE_THUMB_SIZES}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="save-board-thumb-image"
          style={{ backgroundColor: pin.dominantColor }}
        />
        <div className="min-w-0">
          <p className="font-medium">Save to board</p>
          {/* **Not "Photo by …", which `ux-18` writes**: half this library is
              paintings and prints, and the project's own rule is that nothing
              above the service layer may assume which source a pin came from.
              The creator and the source, separated, are true of both. */}
          <p className="truncate text-xs text-muted-foreground">
            {pin.attribution.creator === null
              ? pin.attribution.label
              : `${pin.attribution.creator} · ${pin.attribution.label}`}
          </p>
        </div>
      </div>

      <div className="p-3 pb-2">
        <Label htmlFor={filterId} className="sr-only">
          Find a board
        </Label>
        <Input
          id={filterId}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Find a board"
          autoFocus
        />
      </div>

      {/* Scrolls at six rows or so, which is what `ux-18` shows: the popover is
          anchored to a tile, so it cannot grow with the board list. */}
      <ul className="save-board-list">
        {shown.map((board) => {
          const saved = board.pinIds.includes(pin.id);
          return (
            <li key={board.id}>
              <button
                type="button"
                className="save-board-row"
                // `aria-disabled`, not `disabled`: a saved board is still worth
                // reaching and reading — "Fog studies, saved" — where a disabled
                // button is skipped by most screen-reader navigation.
                aria-disabled={saved}
                onClick={() => {
                  if (saved) return;
                  addToBoard(board.id, pin.id);
                  onSaved();
                }}
              >
                <span className="save-board-thumb">
                  <BoardCover
                    pins={coverFor(board)}
                    sizes={BOARD_ROW_COVER_SIZES}
                  />
                </span>
                <span className="grow truncate text-left">{board.name}</span>
                {saved ? (
                  <span className="flex items-center gap-1 text-sm text-muted-foreground">
                    <Check aria-hidden className="size-4" />
                    Saved
                  </span>
                ) : (
                  <span className="text-sm font-medium">Save</span>
                )}
              </button>
            </li>
          );
        })}
        {boards !== null && shown.length === 0 ? (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">
            {boards.length === 0
              ? "No boards yet. Create one below."
              : `No board matches “${filter.trim()}”.`}
          </li>
        ) : null}
      </ul>

      <div className="border-t p-3">
        {creating ? (
          <CreateBoardInline
            // Pre-filled with what they typed looking for it, which is almost
            // always the name they wanted (`ux-19` shows the field carrying it).
            initialName={filter.trim()}
            onCancel={() => setCreating(false)}
            onCreate={(name) => {
              createBoard({ name, pinId: pin.id });
              onSaved();
            }}
          />
        ) : (
          <Button
            variant="ghost"
            className="w-full justify-start px-2"
            onClick={() => setCreating(true)}
          >
            <Plus />
            Create board
          </Button>
        )}
      </div>
    </div>
  );
};

/**
 * Create a board and save into it, in one action (`ux-19`).
 *
 * Its own component so the name field is mounted — and so focused — only once
 * the reader asks for it, and so cancelling discards what they typed rather
 * than leaving it to come back the next time the popover opens.
 */
const CreateBoardInline = ({
  initialName,
  onCancel,
  onCreate,
}: {
  initialName: string;
  onCancel: () => void;
  onCreate: (name: string) => void;
}) => {
  const nameId = useId();
  const [name, setName] = useState(initialName);
  const named = name.trim().length > 0;

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!named) return;
        onCreate(name);
      }}
    >
      <Label htmlFor={nameId} className="sr-only">
        New board name
      </Label>
      <Input
        id={nameId}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={MAX_BOARD_NAME}
        placeholder="Cover candidates"
        autoFocus
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!named}>
          Create and save
        </Button>
      </div>
    </form>
  );
};
