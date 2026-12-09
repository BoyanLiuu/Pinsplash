import { auth } from "@clerk/nextjs/server";

/**
 * The account behind a request, or a 401 (M10a).
 *
 * **Every collections route begins here, and that is the whole gate.** The
 * middleware in `proxy.ts` makes `auth()` work on these paths; it does not
 * demand a session, because `clerkMiddleware()` takes no callback. So the
 * authorization is this call plus the `ownerId` filter in
 * `collections-service.ts` — and a route that forgot to make it would serve or
 * write somebody's collection to anyone. Writing it once, here, is what stops
 * that being a per-route decision.
 *
 * **It returns a `Response` to hand straight back, not a thrown error.** A
 * thrown one would become Next's HTML 500 page — the wrong status, the wrong
 * body, and no `no-store` — and a `try/catch` in every handler is the kind of
 * boilerplate that gets dropped from the eleventh route.
 *
 * `401`, not `403`: the caller has not identified themselves rather than been
 * refused, and the client turns it into the sign-in gate (`ux-16`).
 */

/** No answer here may be cached: every one of them is about one reader. */
export const PRIVATE = { "Cache-Control": "private, no-store" } as const;

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: PRIVATE });

export const empty = (status: number) =>
  new Response(null, { status, headers: PRIVATE });

export type Owner = { ownerId: string; deny?: never };
export type Denied = { ownerId?: never; deny: Response };

export const requireOwner = async (): Promise<Owner | Denied> => {
  /**
   * `auth()` throws where `clerkMiddleware()` has not run. On these routes it
   * has — they are in the matcher — so an exception here means the matcher and
   * the route have drifted apart, and answering 401 would hide that. It is left
   * to propagate.
   */
  const { userId } = await auth();
  if (!userId) {
    return {
      deny: Response.json(
        { error: "sign in to use boards and likes" },
        { status: 401, headers: PRIVATE },
      ),
    };
  }
  return { ownerId: userId };
};
