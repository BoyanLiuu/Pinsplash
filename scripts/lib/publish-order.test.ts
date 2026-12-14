import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

import { LADDER_FORMATS } from "../../src/lib/images/widths";

import { prefixFor, publishArtwork } from "./publish";

/**
 * The order one artwork is published in (M12).
 *
 * **The only thing worth testing here is the sequence**, because every other way
 * of getting this wrong is loud. A failed download throws, a failed upload
 * throws, a bad `Content-Type` throws. Writing `cdn_key` too early throws
 * nothing: the run reports success, and the artwork's tile shows its Retry state
 * for ever behind a one-year `immutable` cache that no reload can clear.
 *
 * So these tests kill the run at each point it can be killed and assert what the
 * row is left holding.
 */

const source = async (): Promise<Buffer> => {
  const width = 600;
  const height = 400;
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 7;
  for (let index = 0; index < pixels.length; index += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    pixels[index] = seed & 0xff;
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
};

const target = {
  id: "aic:27992",
  aicImageId: "2d484387-2509",
  nativeWidth: 600,
  nativeHeight: 400,
};

describe("publishing one artwork", () => {
  it("writes cdn_key once, after every upload has resolved", async () => {
    const order: string[] = [];
    const bytes = await source();

    const result = await publishArtwork(
      {
        download: async () => {
          order.push("download");
          return bytes;
        },
        upload: async (key) => {
          order.push(`upload:${key.split("/").pop()}`);
        },
        setCdnKey: async () => {
          order.push("setCdnKey");
        },
      },
      target,
    );

    expect(order[0]).toBe("download");
    expect(order.at(-1)).toBe("setCdnKey");
    // Exactly one claim, however many files it covers.
    expect(order.filter((step) => step === "setCdnKey")).toHaveLength(1);
    // 600 px wide: 236 and 474 fit, 600 is its own widest rung, in two formats.
    expect(result.variants).toBe(3 * LADDER_FORMATS.length);
    expect(order).toHaveLength(2 + result.variants);
  });

  it("leaves cdn_key unwritten when an upload fails partway", async () => {
    /**
     * **The failure this file exists for.** Five files in the bucket and a sixth
     * that failed is a recoverable state — the next run rewrites the same keys,
     * because they are the hash of the source. Five files and a written
     * `cdn_key` is not: the resolver would advertise eight rungs, three of them
     * 403, and the row would never be picked up again because the script only
     * looks at `cdn_key IS NULL`.
     */
    const setCdnKey = vi.fn();
    const bytes = await source();
    let uploads = 0;

    await expect(
      publishArtwork(
        {
          download: async () => bytes,
          upload: async () => {
            uploads += 1;
            if (uploads === 3) throw new Error("connection reset");
          },
          setCdnKey,
        },
        target,
      ),
    ).rejects.toThrow("connection reset");

    expect(setCdnKey).not.toHaveBeenCalled();
    // And it stopped there rather than carrying on with the rest.
    expect(uploads).toBe(3);
  });

  it("leaves cdn_key unwritten when the download fails", async () => {
    const setCdnKey = vi.fn();
    const upload = vi.fn();

    await expect(
      publishArtwork(
        {
          download: async () => {
            throw new Error("403 from the museum");
          },
          upload,
          setCdnKey,
        },
        target,
      ),
    ).rejects.toThrow("403");

    expect(upload).not.toHaveBeenCalled();
    expect(setCdnKey).not.toHaveBeenCalled();
  });

  it("claims the prefix the resolver reads, not a single file's key", async () => {
    /**
     * **`cdn_key` means two different things by `source`, and this is the
     * artwork half.** An upload stores the full key of its one file; an artwork
     * stores the prefix its eight variants live under, and `resolve-images.ts`
     * appends `/<width>.<format>`. A full key here would resolve to
     * `images/<sha>/236.webp/236.webp`.
     *
     * The asymmetry is deliberate rather than overlooked: unifying it would mean
     * changing what M11a writes and what M11b's delete path reads, where
     * `DeleteObject` needs a key and not a prefix. The two readings are selected
     * by `source`, which the resolver branches on two lines earlier.
     */
    let written: string | undefined;
    const bytes = await source();

    const result = await publishArtwork(
      {
        download: async () => bytes,
        upload: async () => {},
        setCdnKey: async (_id, cdnKey) => {
          written = cdnKey;
        },
      },
      target,
    );

    expect(written).toMatch(/^images\/[0-9a-f]{64}$/);
    expect(written).toBe(result.cdnKey);
    expect(written).not.toMatch(/\.(webp|avif)$/);
  });

  it("stores each format under its own Content-Type", async () => {
    /**
     * **S3 serves what it was told, and CloudFront passes it through.** An AVIF
     * stored as `image/webp` is a file every browser rejects — and `<picture>`
     * would still offer it, because the `<source type>` describes what we claim
     * rather than what the object says. Both would be wrong together, which is
     * why this is asserted against the key's own extension.
     */
    const seen = new Map<string, string>();
    const bytes = await source();

    await publishArtwork(
      {
        download: async () => bytes,
        upload: async (key, _body, contentType) => {
          seen.set(key, contentType);
        },
        setCdnKey: async () => {},
      },
      target,
    );

    for (const [key, contentType] of seen) {
      expect(contentType).toBe(`image/${key.split(".").pop()}`);
    }
    expect([...new Set(seen.values())].sort()).toEqual([
      "image/avif",
      "image/webp",
    ]);
  });

  it("puts every file under the prefix the row claims", async () => {
    /**
     * The claim and the files have to agree, and they come from different lines.
     * A key built from a re-hash of a variant's bytes rather than the source's
     * would scatter eight files under eight prefixes, each one 403 behind a
     * `cdn_key` pointing at the first.
     */
    const keys: string[] = [];
    const bytes = await source();

    const { cdnKey } = await publishArtwork(
      {
        download: async () => bytes,
        upload: async (key) => {
          keys.push(key);
        },
        setCdnKey: async () => {},
      },
      target,
    );

    expect(keys).toHaveLength(6);
    for (const key of keys) {
      expect(key.startsWith(`${cdnKey}/`)).toBe(true);
    }
    expect(cdnKey).toBe(prefixFor(cdnKey.split("/")[1]));
  });
});
