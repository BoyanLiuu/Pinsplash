"use client";

import { DeviceWall } from "@/components/device-wall";
import { Button } from "@/components/ui/button";
import { clearViewed, viewedStore } from "@/lib/collections/viewed";
import { useDeviceList } from "@/lib/device/store";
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
    // **Still the device's own list**, deliberately: history stays off the
    // server (Boyan, 8 December) because `recordViewed` fires on every photo
    // open, which would make it a write on a read path. `DeviceWall` takes the
    // list rather than a store since M10a, so likes can come from an account
    // and this can stay where it is.
    live={useDeviceList(viewedStore)}
    label="Recently viewed artworks"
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
