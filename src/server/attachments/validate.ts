import sharp from "sharp";
import { AppError } from "@/server/http";
import type { AttachmentLimits } from "@/lib/attachments";
function animatedPng(bytes: Buffer) {
  if (
    !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString("ascii", offset + 4, offset + 8) === "acTL") return true;
    offset += length + 12;
  }
  return false;
}
export async function validateAttachment(
  bytes: Buffer,
  policy: AttachmentLimits,
) {
  if (!bytes.length || bytes.length > policy.maxBytes)
    throw new AppError(
      "attachment_bytes",
      "This image exceeds the upload size limit. Choose a smaller image.",
      413,
    );
  try {
    const image = sharp(bytes, {
      animated: true,
      limitInputPixels: policy.maxPixels,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (
      animatedPng(bytes) ||
      !["png", "jpeg", "webp"].includes(metadata.format || "") ||
      (metadata.pages ?? 1) !== 1
    )
      throw new AppError(
        "attachment_format",
        "Choose a PNG, JPEG, or static WebP image. Animated images are not supported.",
        422,
      );
    const width = metadata.width ?? 0,
      height = metadata.height ?? 0;
    if (!width || !height || width * height > policy.maxPixels)
      throw new AppError(
        "attachment_pixels",
        "This image has too many pixels. Resize it and upload again.",
        422,
      );
    // Decode the complete image, including trailing image data, before accepting it.
    await image.clone().raw().toBuffer();
    const preview = await image
      .clone()
      .rotate()
      .resize({
        width: 960,
        height: 960,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer();
    return {
      width,
      height,
      preview,
      contentType: `image/${metadata.format === "jpeg" ? "jpeg" : metadata.format}`,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    const failure = new AppError(
      "attachment_invalid",
      "The image could not be decoded within the pixel limit. Export it as a static PNG, JPEG, or WebP and upload again.",
      422,
    );
    failure.cause = error;
    throw failure;
  }
}
