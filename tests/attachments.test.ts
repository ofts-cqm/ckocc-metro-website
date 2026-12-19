import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  attachmentLimits,
  attachmentBudgets,
} from "../src/server/attachments/config";
import { validateAttachment } from "../src/server/attachments/validate";
import { AppError } from "../src/server/http";
const code = (name: string) => (error: unknown) =>
  error instanceof AppError && error.code === name;
const policy = { maxImages: 5, maxBytes: 10485760, maxPixels: 32000000 };
test("attachment configuration defaults, runtime changes, units, and invalid settings", () => {
  const keys = [
    "ATTACHMENTS_MAX_IMAGES_PER_POST",
    "ATTACHMENTS_MAX_IMAGE_MIB",
    "ATTACHMENTS_MAX_IMAGE_PIXELS",
    "ATTACHMENTS_DAILY_ACCOUNT_MIB",
    "ATTACHMENTS_STORAGE_BUDGET_MIB",
  ];
  const old = keys.map((k) => process.env[k]);
  try {
    keys.forEach((k) => delete process.env[k]);
    assert.deepEqual(attachmentLimits(), policy);
    process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "2";
    process.env.ATTACHMENTS_MAX_IMAGE_MIB = "3";
    process.env.ATTACHMENTS_MAX_IMAGE_PIXELS = "500";
    assert.deepEqual(attachmentLimits(), {
      maxImages: 2,
      maxBytes: 3 * 1048576,
      maxPixels: 500,
    });
    for (const invalid of ["0", "-1", "1.5", "Infinity", "9007199254740992"]) {
      process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = invalid;
      assert.throws(attachmentLimits, code("attachment_configuration"));
    }
    process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "1";
    process.env.ATTACHMENTS_MAX_IMAGE_MIB = "9007199254740991";
    assert.throws(attachmentLimits, code("attachment_configuration"));
    // Unit conversion alone is safe here, but staging + original + preview is not.
    process.env.ATTACHMENTS_MAX_IMAGE_MIB = "4294967295";
    assert.throws(attachmentLimits, code("attachment_configuration"));
    assert.deepEqual(attachmentBudgets(), {
      dailyBytes: 50 * 1048576,
      storageBytes: 256 * 1048576,
    });
    process.env.ATTACHMENTS_DAILY_ACCOUNT_MIB = "50";
    process.env.ATTACHMENTS_STORAGE_BUDGET_MIB = "100";
    assert.deepEqual(attachmentBudgets(), {
      dailyBytes: 50 * 1048576,
      storageBytes: 100 * 1048576,
    });
    for (const key of keys.slice(3)) {
      for (const invalid of [
        "0",
        "-1",
        "1.5",
        "Infinity",
        "9007199254740991",
      ]) {
        process.env[key] = invalid;
        assert.throws(attachmentBudgets, code("attachment_configuration"));
      }
      delete process.env[key];
    }
  } finally {
    keys.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
  }
});
test("actual PNG JPEG static WebP validation and full resolution dimensions", async () => {
  for (const format of ["png", "jpeg", "webp"] as const) {
    const bytes = await sharp({
      create: { width: 1200, height: 600, channels: 3, background: "#386e38" },
    })
      [format]()
      .toBuffer();
    const result = await validateAttachment(bytes, policy);
    assert.equal(result.width, 1200);
    assert.equal(result.height, 600);
    assert.equal(result.contentType, `image/${format}`);
    const preview = await sharp(result.preview).metadata();
    assert.equal(preview.width, 960);
    assert.equal(preview.height, 480);
  }
});
test("actual content rejects SVG GIF corrupt and APNG even with a PNG declaration", async () => {
  for (const bytes of [
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"></svg>',
    ),
    Buffer.from("not an image"),
    await sharp({
      create: { width: 5, height: 5, channels: 3, background: "red" },
    })
      .gif()
      .toBuffer(),
  ])
    await assert.rejects(
      validateAttachment(bytes, policy),
      (e) => e instanceof AppError,
    );
  const png = await sharp({
    create: { width: 5, height: 5, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  // An APNG animation-control chunk is rejected even by decoders that only expose its first frame.
  const chunk = Buffer.alloc(20);
  chunk.writeUInt32BE(8, 0);
  chunk.write("acTL", 4);
  chunk.writeUInt32BE(2, 8);
  const animated = Buffer.concat([
    png.subarray(0, 33),
    chunk,
    png.subarray(33),
  ]);
  await assert.rejects(
    validateAttachment(animated, policy),
    (e) => e instanceof AppError,
  );
});
test("byte and decoded-pixel boundaries are enforced by server decoder", async () => {
  const bytes = await sharp({
    create: { width: 10, height: 10, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  await validateAttachment(bytes, {
    ...policy,
    maxBytes: bytes.length,
    maxPixels: 100,
  });
  await assert.rejects(
    validateAttachment(bytes, { ...policy, maxBytes: bytes.length - 1 }),
    code("attachment_bytes"),
  );
  await assert.rejects(
    validateAttachment(bytes, { ...policy, maxPixels: 99 }),
    (e) => e instanceof AppError,
  );
  await assert.rejects(
    validateAttachment(bytes.subarray(0, bytes.length - 20), policy),
    (e) => e instanceof AppError,
  );
});

test("animated WebP is rejected using decoded frame count", async () => {
  const pixels = Buffer.concat([
    Buffer.alloc(10 * 10 * 3, 0),
    Buffer.alloc(10 * 10 * 3, 255),
  ]);
  const bytes = await sharp(pixels, {
    raw: { width: 10, height: 20, channels: 3, pageHeight: 10 },
  })
    .webp({ delay: [100, 100], loop: 0 })
    .toBuffer();
  assert.equal((await sharp(bytes, { animated: true }).metadata()).pages, 2);
  await assert.rejects(
    validateAttachment(bytes, policy),
    code("attachment_format"),
  );
});
