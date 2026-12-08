"use client";

import { DeviceWall } from "@/components/device-wall";
import { Button } from "@/components/ui/button";
import { clearViewed, viewedStore } from "@/lib/collections/viewed";
/**
 * The images this device has opened, most recent first (`impeccable/ux-28`).
 *
 * Capped at forty by the store, and clearable here — the product doc asks for
 * both.
 *
 * A client component, for one reason: Clear is a *write*, and an `onClick`
 * cannot cross the server boundary. The page stays a Server Component.
 *
 * The wall freezes the order it arrived with, which matters most here: opening a
 * photograph writes to the very store this page reads. `device-wall.tsx` has the
 * reasoning.
 */
export const HistoryView = () => (
  <DeviceWall
    store={viewedStore}
    label="Recently viewed photographs and artworks"
    empty={{
      title: "Nothing viewed yet",
      body: "Open a photograph and it will appear here. The last forty are kept, on this device only.",
    }}
    action={
      <Button variant="outline" size="sm" onClick={() => clearViewed()}>
        Clear
      </Button>
    }
  />
);
