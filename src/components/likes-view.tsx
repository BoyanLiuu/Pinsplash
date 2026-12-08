"use client";

import { DeviceWall } from "@/components/device-wall";
import { likedStore } from "@/lib/collections/liked";
/**
 * The liked wall, bound to its store.
 *
 * **A client component purely to hold the binding.** A Server Component cannot
 * hand functions across the boundary — the build says so outright, "Functions
 * cannot be passed directly to Client Components" — so the store cannot be a
 * prop from the page. Each device-local list therefore gets a view this thin
 * whose only job is to import its own store; `DeviceWall` keeps everything that
 * is actually shared.
 */
export const LikesView = () => (
  <DeviceWall
    store={likedStore}
    label="Liked photographs and artworks"
    empty={{
      title: "Nothing liked yet",
      body: "Hover a photograph in the feed and press the heart. Likes are kept on this device only.",
    }}
  />
);
