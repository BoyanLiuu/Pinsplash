"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_BOARD_DESCRIPTION,
  MAX_BOARD_NAME,
} from "@/lib/collections/boards";

/**
 * Name and describe a board (`impeccable/ux-24`).
 *
 * **One dialog for creating and for editing**, because they are the same two
 * fields and the same rules; what differs is the title, the submit label and
 * whether Delete is offered. Two components would be two places for the
 * character counter, the empty-name rule and the reset-on-open to drift.
 *
 * **Deliberately not here: the privacy toggle** `ux-24` shows. Boards are kept
 * on one device and shared with nobody, so "Only you can see a private board"
 * is already true of every board — the control would promise a distinction the
 * app cannot make. The plan defers it with the product doc's own note that its
 * effect is undecided, and it returns with accounts.
 */
export const BoardFormDialog = ({
  open,
  onOpenChange,
  title,
  submitLabel,
  initial,
  onSubmit,
  destructive,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  /** The current values when editing; empty strings when creating. */
  initial: { name: string; description: string };
  onSubmit: (values: { name: string; description: string }) => void;
  /** The Delete control, which only the edit form has. */
  destructive?: React.ReactNode;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      {/**
       * **The fields live in a child, and that is what makes them reset.**
       * Radix unmounts the content when the dialog closes, so a `useState`
       * initialised from `initial` is correct on every open — where the same
       * state held in this component would keep an edit the reader cancelled
       * and show it again next time. The first version synchronised them with
       * an effect, which React's lint rejects outright and rightly: this is
       * "you might not need an effect" exactly.
       */}
      <BoardForm
        initial={initial}
        submitLabel={submitLabel}
        destructive={destructive}
        onCancel={() => onOpenChange(false)}
        onSubmit={(values) => {
          onSubmit(values);
          onOpenChange(false);
        }}
      />
    </DialogContent>
  </Dialog>
);

const BoardForm = ({
  initial,
  submitLabel,
  destructive,
  onCancel,
  onSubmit,
}: {
  initial: { name: string; description: string };
  submitLabel: string;
  destructive?: React.ReactNode;
  onCancel: () => void;
  onSubmit: (values: { name: string; description: string }) => void;
}) => {
  const nameId = useId();
  const descriptionId = useId();
  const countId = useId();

  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);

  // A board with no name is unreachable — the name is the only thing to click
  // in `/boards` — so submission is blocked rather than silently renaming it
  // back, which is what the store does for a caller that is not this form.
  const named = name.trim().length > 0;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!named) return;
        onSubmit({ name, description });
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={MAX_BOARD_NAME}
          // The field the reader came to change, and the only required one.
          autoFocus
          required
        />
      </div>

      <div className="grid gap-2">
        <Label htmlFor={descriptionId}>
          Description{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id={descriptionId}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={MAX_BOARD_DESCRIPTION}
          rows={3}
          aria-describedby={countId}
        />
        <div className="flex items-baseline justify-between text-xs text-muted-foreground">
          <span>What is this board for?</span>
          {/* Announced rather than silently clamping: `maxLength` stops the
              typing, and a limit nobody is told about looks like a broken
              keyboard. */}
          <span id={countId} aria-live="polite">
            {description.length} / {MAX_BOARD_DESCRIPTION}
          </span>
        </div>
      </div>

      <DialogFooter className="sm:justify-between">
        {/* Left, away from the two safe controls, as `ux-24` has it. */}
        {destructive ?? <span />}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!named}>
            {submitLabel}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
};
