/**
 * Nothing, which is what the `@modal` slot renders on every route that is not an
 * intercepted photo.
 *
 * A parallel slot with no match falls back to this file, and without it Next
 * 404s the *whole page* on a hard navigation to any other route — the feed
 * included. So this empty default is what makes the rest of the app keep
 * working, which is the opposite of how it reads.
 */
export default function NoModal() {
  return null;
}
