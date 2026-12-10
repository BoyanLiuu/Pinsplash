/**
 * Talking to the collections routes, and the one distinction that matters:
 * **signed out is not an error** (M10a).
 *
 * Every one of these endpoints answers `401` to a visitor with no account, and
 * that is an ordinary, expected outcome — browsing needs no account, so most
 * readers who reach `/boards` are in exactly that state. Treating it as a
 * failure would put `ux-15`'s error panel where `ux-17`'s invitation belongs,
 * and would make TanStack Query retry it.
 *
 * So a `401` resolves to `SIGNED_OUT` rather than throwing, and every other
 * non-OK status throws — which is what gets the error state, and what
 * `ux-33`'s rollback hangs off.
 */

/** What a collections read returns when there is no account behind it. */
export const SIGNED_OUT = Symbol("signed-out");

export type SignedOut = typeof SIGNED_OUT;

/** A failure the reader can be told about. 4xx is not retried; 5xx is. */
export class CollectionsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CollectionsError";
  }
}

const readError = async (response: Response) => {
  // The routes send `{ error }` for the cases a reader can act on — a board
  // with no name, an artwork that has left the library — and nothing for the
  // rest. A missing body must not become "undefined" on screen.
  const body = await response
    .json()
    .catch(() => null as { error?: string } | null);
  return new CollectionsError(
    response.status,
    body?.error ?? `the request failed (${response.status})`,
  );
};

/**
 * A read. `401` becomes `SIGNED_OUT`; anything else non-OK throws.
 *
 * The `signal` comes from TanStack Query, so a query whose key changes aborts
 * the request nobody is waiting for any more.
 */
export const readCollection = async <T>(
  url: string,
  signal?: AbortSignal,
): Promise<T | SignedOut> => {
  const response = await fetch(url, { signal });
  if (response.status === 401) return SIGNED_OUT;
  if (!response.ok) throw await readError(response);
  return (await response.json()) as T;
};

/**
 * A write. **`401` throws here**, unlike a read.
 *
 * A reader who presses Save while signed out is not in an ordinary state to be
 * rendered — they have asked for something that needs an account, and `ux-16`'s
 * gate is the answer. The mutation's `onError` is what shows it, which is the
 * same path a real failure takes.
 */
export const writeCollection = async <T>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<T> => {
  const response = await fetch(url, {
    method,
    ...(body === undefined
      ? {}
      : {
          // The routes read JSON; `sendBeacon`'s Blob trick is for `/api/counts`
          // alone, where nothing waits for the answer.
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (!response.ok) throw await readError(response);
  // `204` from a delete has no body, and `json()` on an empty one throws.
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
};
