"use client";

import { ChevronDown, Download } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Pin } from "@/lib/feed/pin";
import { downloadSizes, pixelSize } from "@/lib/images/download-sizes";
import { rungs } from "@/lib/images/srcset";
import { useImageDownload } from "@/lib/images/use-download";

/**
 * Download the image (`ux-8`).
 *
 * **It downloads every image, which was new on 9 December 2026.** There used to
 * be an obligation in the way: Unsplash's terms require pinging their download
 * endpoint on *every* download of their photographs, the fixture had no endpoint
 * to ping, and so most of the library answered a press with an explanation
 * instead of a file. The artwork library is public domain and an upload is the
 * reader's own, so nobody is owed a notification and there is nothing to refuse.
 * The three-state `direct | trigger | unavailable` capability that expressed all
 * that is gone rather than hard-coded — a state with one value is not a state —
 * and Appendix A.1 still holds: neither control below can tell where its image
 * came from, and now has no reason to ask.
 *
 * **Two exports, because a tile and a panel are not the same control.**
 * `DownloadButton` is one press that saves the largest size, which is what a
 * 2 rem circle on a wall of forty tiles can honestly offer; `DownloadMenu` is
 * `ux-8`'s list, which the prototype draws only on the detail view. A dropdown
 * on a tile would be a menu nobody can aim at, and — measured by a review —
 * putting a chevron inside `.tile-download` stacks it under the arrow, because
 * that pill is a 2 rem grid cell sized for one glyph.
 *
 * They share `useImageDownload`, so there is one fetch-and-save path and one
 * place the counter fires. Two affordances, one behaviour — the same split
 * `tile-actions.tsx` describes for Like and Save.
 */

export const DownloadButton = ({
  pin,
  className,
}: {
  pin: Pin;
  className?: string;
}) => {
  // `rungs`, not `downloadSizes`: this control shows no name, so naming every
  // rung and discarding all but the last was work done forty times a page for
  // nothing.
  const largest = rungs(pin.images).at(-1);
  const { download, failureTitle } = useImageDownload(pin);

  return (
    <button
      type="button"
      className={className}
      // Named after the image: forty controls called "Download" are forty
      // identical rows in a screen reader's element list.
      aria-label={`Download “${pin.altText}”`}
      title={failureTitle}
      onClick={() => {
        if (largest) void download(largest);
      }}
    >
      <Download aria-hidden className="size-4" />
    </button>
  );
};

export const DownloadMenu = ({
  pin,
  className,
  children,
}: {
  pin: Pin;
  className?: string;
  /** The label beside the icon, which the detail view's wider control has. */
  children?: React.ReactNode;
}) => {
  const sizes = downloadSizes(pin.images);
  const { download, failureTitle } = useImageDownload(pin);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={className}
        aria-label={`Download “${pin.altText}”`}
        title={failureTitle}
      >
        <Download aria-hidden className="size-4" />
        {children}
        <ChevronDown aria-hidden className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          Download
        </DropdownMenuLabel>
        {sizes.map((size) => (
          <DropdownMenuItem
            key={size.width}
            className="justify-between gap-6"
            onSelect={() => void download(size)}
          >
            <span>{size.name}</span>
            {/* `tabular-nums` so the dimensions line up down the column rather
                than wandering with the digits' own widths. */}
            <span className="text-xs text-muted-foreground tabular-nums">
              {pixelSize(size)}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
