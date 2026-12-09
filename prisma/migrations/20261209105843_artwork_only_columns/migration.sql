-- Project 31 · pinsplash · museum artwork only. ARCHITECTURE Appendix D.1.
--
-- The library became the Art Institute of Chicago's public domain on
-- 9 December 2026 (Boyan: "we just need to use art work data"), and three groups
-- of columns stopped describing anything:
--
--   * `unsplash_base_url` — there is no Unsplash row to hotlink.
--   * `download_trigger_url` — Unsplash's terms require pinging their endpoint
--     on every download of their photographs. Nothing here is theirs, so nobody
--     is owed a notification, and the three-state capability the service
--     computed from this column is gone with it.
--   * the EXIF six — camera, lens, exposure, aperture, ISO and a text location.
--     Written for photographs; a painting has none of them.
--
-- What a reader of a painting wants instead is the museum's label, so three
-- text columns replace them. **Text, not a date and two numbers**: the museum's
-- own strings say more than a parse would keep — "1880s" and "c. 1500/10" are
-- real values of `date_display`, and `physical_dimensions` carries two unit
-- systems and sometimes the frame measured separately.
--
-- DROPPING COLUMNS IS SAFE HERE AND WILL NOT BE AGAIN. `photos` is empty: M9
-- created it on 9 December and the ingest runs at M10, after this. A later
-- migration dropping a populated column would need a backfill plan and a
-- deploy order; this one needs neither, which is why it is worth doing now
-- rather than leaving six dead columns in the schema.
--
-- The `CHECK` constraints are REPLACED rather than edited: a constraint cannot
-- be altered in place, and `photos_source_shape` names `unsplash` in its own
-- definition.

SET search_path TO "pinsplash";

-- The source shape, without Unsplash. An artwork has an IIIF id; an upload has
-- neither that nor anything else, because its bytes are ours and addressed by
-- `cdn_key` alone (M11a).
ALTER TABLE "photos" DROP CONSTRAINT "photos_source_shape";

ALTER TABLE "photos" ADD CONSTRAINT "photos_source_shape" CHECK (
  ("source" = 'aic' AND "aic_image_id" IS NOT NULL)
  OR
  ("source" = 'upload' AND "aic_image_id" IS NULL)
);

-- DropColumn
ALTER TABLE "photos"
  DROP COLUMN "unsplash_base_url",
  DROP COLUMN "download_trigger_url",
  DROP COLUMN "camera",
  DROP COLUMN "lens",
  DROP COLUMN "exposure",
  DROP COLUMN "aperture",
  DROP COLUMN "iso",
  DROP COLUMN "location";

-- AddColumn — the museum label.
ALTER TABLE "photos"
  ADD COLUMN "date_display" TEXT,
  ADD COLUMN "medium" TEXT,
  ADD COLUMN "physical_dimensions" TEXT;
