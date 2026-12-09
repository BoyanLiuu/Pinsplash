-- Project 31 · pinsplash · the schema. ARCHITECTURE Appendix D, M9.
--
-- ONE SHARED SUPABASE PROJECT, ONE SCHEMA PER APP. This creates `pinsplash` and
-- touches nothing in `cadence`, `paste`, `tiny_url`, `hacker_news_clone`,
-- `livepoll` or `public`. Every statement below is inside this schema, and
-- `SET search_path` is what guarantees it: `prisma migrate diff` emits
-- unqualified DDL, so pinning the path once makes every unqualified CREATE land
-- here deterministically, whatever the connection is configured with — one line
-- to audit instead of a prefix on forty objects to get right.
--
-- MOST OF THIS FILE IS HAND-WRITTEN, which is why it exists rather than a
-- generated one. Prisma's schema DSL cannot express: the source `CHECK`, GIN
-- indexes, a `tsvector` trigger and its weight bands, `text_pattern_ops`, a
-- DEFERRABLE unique constraint, or row-level security. Declaring the index half
-- in the schema instead would produce plain B-trees — objects that pass every
-- test and are wrong in the way that costs, because a containment query on an
-- array simply never uses one.
--
-- `prisma db push` and `prisma migrate dev` are therefore both unsafe here: each
-- diffs the schema against the database and would drop everything below the
-- "HAND-WRITTEN" banner. Use `pnpm db:migrate` (deploy) to apply and
-- `pnpm db:diff` to see what Prisma thinks is missing.
--
-- AN APPLIED MIGRATION IS FROZEN. Prisma records a checksum per migration;
-- editing this file afterwards — even a comment — fails the check. Fix anything
-- here with a new migration.

CREATE SCHEMA IF NOT EXISTS "pinsplash";

SET search_path TO "pinsplash";

-- `pg_trgm` for the title suggestions that stand in for an empty search state
-- (Appendix D.1). Already present on this project — Supabase installs
-- extensions into `extensions`, so this is a no-op here and the index below
-- qualifies the operator class rather than trusting the role's `search_path`.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateTable
--
-- `width`, `height` and `dominant_color` are NOT NULL because the layout
-- divides by them to reserve a tile's space before the image loads: a row that
-- cannot be laid out must not be able to exist (N1 as a constraint).
--
-- `id` has no database default: it is `source:externalId`, built by the ingest.
CREATE TABLE "photos" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "dominant_color" TEXT NOT NULL,
    "alt_text" TEXT NOT NULL,
    "title" TEXT,
    "creator_name" TEXT,
    "creator_url" TEXT,
    "source_url" TEXT NOT NULL,
    "unsplash_base_url" TEXT,
    "aic_image_id" TEXT,
    "cdn_key" TEXT,
    "orientation" TEXT NOT NULL,
    "color_bucket" TEXT NOT NULL,
    "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "feed_rank" INTEGER NOT NULL,
    "search_tsv" tsvector,
    "views" INTEGER NOT NULL DEFAULT 0,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "download_trigger_url" TEXT,
    "camera" TEXT,
    "lens" TEXT,
    "exposure" TEXT,
    "aperture" TEXT,
    "iso" INTEGER,
    "location" TEXT,
    "owner_id" TEXT,
    "ingested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "photos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "photos_feed_rank_key" ON "photos"("feed_rank");

-- CreateTable — the tag vocabulary, for the upload form's typeahead (D.1a).
CREATE TABLE "tags" (
    "name" TEXT NOT NULL,
    "uses" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tags_pkey" PRIMARY KEY ("name")
);

-- CreateTable — boards and likes, account-owned since 8 December 2026.
CREATE TABLE "boards" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "boards_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "boards_owner_id_updated_at_idx" ON "boards"("owner_id", "updated_at" DESC);

CREATE TABLE "board_items" (
    "board_id" TEXT NOT NULL,
    "photo_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "board_items_pkey" PRIMARY KEY ("board_id", "photo_id")
);

CREATE TABLE "likes" (
    "owner_id" TEXT NOT NULL,
    "photo_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "likes_pkey" PRIMARY KEY ("owner_id", "photo_id")
);

CREATE INDEX "likes_owner_id_created_at_idx" ON "likes"("owner_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "board_items" ADD CONSTRAINT "board_items_board_id_fkey"
  FOREIGN KEY ("board_id") REFERENCES "boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "board_items" ADD CONSTRAINT "board_items_photo_id_fkey"
  FOREIGN KEY ("photo_id") REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "likes" ADD CONSTRAINT "likes_photo_id_fkey"
  FOREIGN KEY ("photo_id") REFERENCES "photos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- HAND-WRITTEN FROM HERE. Everything below is invisible to `schema.prisma`,
-- which is why `db push` would drop it.
-- ---------------------------------------------------------------------------

-- The source `CHECK` (Appendix D.1): an `unsplash` row has a hotlink base and
-- no IIIF id, an `aic` row the reverse, and an upload has neither because its
-- bytes are ours and addressed by `cdn_key` alone (M11a).
--
-- It is one constraint rather than three columns of NOT NULL because the rule is
-- about the *combination*: the failure it prevents is an `aic` row that resolves
-- through Unsplash's CDN, which no per-column constraint can see.
ALTER TABLE "photos" ADD CONSTRAINT "photos_source_shape" CHECK (
  ("source" = 'unsplash' AND "unsplash_base_url" IS NOT NULL AND "aic_image_id" IS NULL)
  OR
  ("source" = 'aic' AND "aic_image_id" IS NOT NULL AND "unsplash_base_url" IS NULL)
  OR
  ("source" = 'upload' AND "unsplash_base_url" IS NULL AND "aic_image_id" IS NULL)
);

-- An upload is owned and the ingested sources are not, which is the other half
-- of the same idea: `owner_id` is not free-form nullability.
ALTER TABLE "photos" ADD CONSTRAINT "photos_owner_shape" CHECK (
  ("source" = 'upload') = ("owner_id" IS NOT NULL)
);

-- Tags are normalised on write by `lib/uploads/tags.ts` — lowercased, trimmed,
-- whitespace collapsed, capped at ten. The cap is enforced here as well,
-- because the normaliser runs in one process and this is the only place that
-- cannot be bypassed.
ALTER TABLE "photos" ADD CONSTRAINT "photos_tags_capped" CHECK (
  array_length("tags", 1) IS NULL OR array_length("tags", 1) <= 10
);

-- The four indexes of Appendix D.1.
--
-- `photos_tags` is the one the array shape was chosen for: a topic tab is
-- `WHERE tags @> ARRAY['coast']` and the keyset cursor keeps its shape —
-- `AND (feed_rank, id) > ($rank, $id)` reads exactly as it did against the old
-- `topic` column. A join table would have put that cursor behind an aggregate
-- for no benefit at 2,000 rows.
CREATE INDEX "photos_tsv" ON "photos" USING GIN ("search_tsv");
CREATE INDEX "photos_tags" ON "photos" USING GIN ("tags");
CREATE INDEX "photos_title_trgm" ON "photos" USING GIN ("title" extensions.gin_trgm_ops);
CREATE INDEX "photos_filters" ON "photos" ("orientation", "color_bucket", "feed_rank");

-- Prefix matching for the typeahead: `WHERE name LIKE 'co%'` can only use an
-- index built with `text_pattern_ops`, because the database's collation is not
-- `C` and a default B-tree orders by collation rather than by byte.
CREATE INDEX "tags_prefix" ON "tags" ("name" text_pattern_ops);

-- `board_items.position` is an order the reader owns, and the unique constraint
-- is **DEFERRABLE INITIALLY DEFERRED** on purpose: a reorder renumbers several
-- rows inside one transaction, and a non-deferrable unique would trip
-- mid-statement on a swap that is perfectly valid once committed. This is M8b's
-- `pinIds` array arithmetic, moved into SQL with its invariant intact.
ALTER TABLE "board_items" ADD CONSTRAINT "board_items_board_id_position_key"
  UNIQUE ("board_id", "position") DEFERRABLE INITIALLY DEFERRED;

-- The search vector, in four weight bands (Appendix D.1).
--
--   A  title       what a reader is most likely typing
--   B  tags        a deliberate statement about the subject, and what a tag
--                  chip on the detail page links to
--   C  creator     findable by name without crowding subject matches
--   D  alt text    prose about the image, usually the longest and vaguest
--
-- **Tags are band B, not C** (Boyan, 9 December 2026). They stopped being a
-- hidden column when the detail page started showing them as chips: a chip for a
-- non-topic tag links to `/search?q=<tag>`, and below alt text those links
-- matched almost nothing. `searchScore` in `lib/server/feed-service.ts` is the
-- same order — title 4, tags 3, creator 2, alt 1 — because the whole point of
-- that function is that the fixture and this vector rank alike.
--
-- `array_to_string(tags, ' ')` rather than `to_tsvector(tags)`: `tsvector` has
-- no array input, and joining with a space is what makes a two-word tag two
-- lexemes, which is what a reader typing one of those words needs.
--
-- `'english'` for every band, matching `words()` in the fixture service closely
-- enough that the M10 swap does not change what search returns. The stemmer is
-- the one real difference and it is in our favour: "forests" will find "forest".
CREATE FUNCTION "photos_search_tsv_update"() RETURNS trigger AS $$
BEGIN
  NEW."search_tsv" :=
    setweight(to_tsvector('english', coalesce(NEW."title", '')), 'A') ||
    setweight(to_tsvector('english', array_to_string(NEW."tags", ' ')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW."creator_name", '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW."alt_text", '')), 'D');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- A trigger rather than a generated column, because `setweight(... || ...)` is
-- not immutable enough for `GENERATED ALWAYS AS` across every Postgres version,
-- and a trigger is also what lets the weights change in a later migration
-- without rewriting every row by hand.
CREATE TRIGGER "photos_search_tsv_trigger"
  BEFORE INSERT OR UPDATE OF "title", "tags", "creator_name", "alt_text"
  ON "photos"
  FOR EACH ROW EXECUTE FUNCTION "photos_search_tsv_update"();

-- Row-level security, enabled with NO POLICIES on every table.
--
-- **This is what makes a leaked anon key read nothing.** The Prisma role owns
-- these tables and bypasses RLS, so the app is unaffected; Supabase's anon and
-- authenticated roles are not owners, and with RLS on and no policy the answer
-- to every select is zero rows rather than an error. `rls.test.ts` is the check,
-- because "no policies" is exactly the state that looks like nothing was done.
ALTER TABLE "photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "boards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "board_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "likes" ENABLE ROW LEVEL SECURITY;
