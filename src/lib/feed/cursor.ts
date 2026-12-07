import { z } from "zod";

import { FEED_KINDS } from "./schema";
import type { FeedQuery } from "./schema";

/**
 * The opaque cursor.
 *
 * A page says where it ended; the next request sends that back. An *offset*
 * would skip or repeat images whenever the order shifted between two requests; a
 * keyset position on `(sort key, id)` cannot (ARCHITECTURE §6.5).
 *
 * The cursor also carries a hash of the filters it was issued under, and the
 * server rejects one that arrives with different filters. That makes "a cursor
 * from the search the reader abandoned continues the new one" impossible on the
 * server as well as on the client — the client has its own defence in the query
 * key, and this is the one that holds when a link is shared or a URL is edited.
 *
 * The client never parses it, so the encoding is free to change; `VERSION` is
 * what makes an older one fail cleanly rather than decode into nonsense.
 */

const VERSION = 1;

const cursorPayloadSchema = z.object({
  v: z.number(),
  /** Which feed. A `home` cursor must not continue a `search`. */
  k: z.enum(FEED_KINDS),
  /** Hash of everything in the query except the kind. */
  f: z.string(),
  /** The last row's sort key: `feedRank`, or a relevance score. */
  s: z.number().finite(),
  /** The last row's id, which breaks ties in the sort key. */
  i: z.string().min(1),
});

type CursorPayload = z.infer<typeof cursorPayloadSchema>;

/**
 * Just enough of a cursor to read its version.
 *
 * Read before the whole payload so that an old cursor is reported as `version`
 * rather than `malformed`: a shape this app wrote and has since changed is a
 * different fault from a string someone typed, and the two want different
 * answers from the client.
 */
const cursorVersionSchema = z.object({ v: z.number() });

const toBase64Url = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const fromBase64Url = (encoded: string): string => {
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

/**
 * FNV-1a over the query's canonical form.
 *
 * Not a cryptographic hash and does not need to be: it is only ever compared
 * against one computed here a moment earlier, and a collision would let a cursor
 * from a different filter through — which would show the reader someone else's
 * page 2 of the same feed, not leak anything. A 32-bit hash keeps the cursor
 * short.
 */
export const filterHash = (query: FeedQuery): string => {
  // Spelled out field by field rather than `JSON.stringify(query)`, because
  // object key order is an implementation detail and two objects that mean the
  // same thing would otherwise hash differently depending on how they were built.
  const canonical = [
    query.kind,
    "topic" in query ? query.topic : "",
    "q" in query ? query.q.trim().toLowerCase() : "",
    "orientation" in query ? (query.orientation ?? "") : "",
    "color" in query ? (query.color ?? "") : "",
    "relatedTo" in query ? query.relatedTo : "",
  ].join("\u0000");

  let hash = 0x811c9dc5;
  for (let index = 0; index < canonical.length; index++) {
    hash ^= canonical.charCodeAt(index);
    // The FNV prime, as shifts, because `hash * 16777619` overflows a double's
    // exact integer range and loses the low bits.
    hash +=
      (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
    hash >>>= 0;
  }
  return hash.toString(16).padStart(8, "0");
};

export const encodeCursor = (
  query: FeedQuery,
  sortKey: number,
  id: string,
): string => {
  const payload: CursorPayload = {
    v: VERSION,
    k: query.kind,
    f: filterHash(query),
    s: sortKey,
    i: id,
  };
  return toBase64Url(JSON.stringify(payload));
};

export type DecodedCursor = { sortKey: number; id: string };

export type CursorResult =
  | { ok: true; cursor: DecodedCursor }
  | { ok: false; reason: "malformed" | "version" | "filters" };

/**
 * Decode a cursor, or say why it cannot be used.
 *
 * Returns a result rather than throwing: every one of these is a 400 the route
 * answers with, and none of them is exceptional — a stale bookmark produces one.
 */
export const decodeCursor = (
  query: FeedQuery,
  cursor: string,
): CursorResult => {
  let json: unknown;
  try {
    json = JSON.parse(fromBase64Url(cursor));
  } catch {
    return { ok: false, reason: "malformed" };
  }

  // Parsed, not cast. A cursor arrives from the URL bar, so its contents are as
  // untrusted as any other query parameter, and `as CursorPayload` would hand
  // the service a `sortKey` that is whatever JSON happened to hold.
  const version = cursorVersionSchema.safeParse(json);
  if (!version.success) return { ok: false, reason: "malformed" };
  if (version.data.v !== VERSION) return { ok: false, reason: "version" };

  const payload = cursorPayloadSchema.safeParse(json);
  if (!payload.success) return { ok: false, reason: "malformed" };
  const { k, f, s, i } = payload.data;

  // The kind is checked through the hash as well, but separately too: a mismatch
  // there is a different mistake from a filter change, and saying so makes a
  // 400 debuggable.
  if (k !== query.kind) return { ok: false, reason: "filters" };
  if (f !== filterHash(query)) return { ok: false, reason: "filters" };

  return { ok: true, cursor: { sortKey: s, id: i } };
};
