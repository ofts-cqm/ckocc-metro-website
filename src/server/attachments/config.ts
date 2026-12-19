import "server-only";
import { AppError } from "@/server/http";
import type { AttachmentLimits } from "@/lib/attachments";
export const MIB = 1_048_576;
function positive(name: string, fallback?: number): number {
  const raw = process.env[name];
  const value =
    raw === undefined || raw === ""
      ? fallback
      : /^\d+$/.test(raw)
        ? Number(raw)
        : NaN;
  if (!Number.isSafeInteger(value) || Number(value) < 1)
    throw new AppError(
      "attachment_configuration",
      `Image uploads are unavailable: the operator must configure ${name} as a positive integer.`,
      503,
    );
  return value!;
}
function mib(name: string, fallback?: number) {
  const bytes = positive(name, fallback) * MIB;
  if (!Number.isSafeInteger(bytes))
    throw new AppError(
      "attachment_configuration",
      `Image uploads are unavailable: ${name} is too large. Contact the operator.`,
      503,
    );
  return bytes;
}
export function attachmentLimits(): AttachmentLimits {
  const maxBytes = mib("ATTACHMENTS_MAX_IMAGE_MIB", 10);
  if (!Number.isSafeInteger(maxBytes * 2 + 2 * MIB))
    throw new AppError(
      "attachment_configuration",
      "Image uploads are unavailable: ATTACHMENTS_MAX_IMAGE_MIB is too large for storage accounting. Contact the operator.",
      503,
    );
  return {
    maxImages: positive("ATTACHMENTS_MAX_IMAGES_PER_POST", 5),
    maxBytes,
    maxPixels: positive("ATTACHMENTS_MAX_IMAGE_PIXELS", 32_000_000),
  };
}
export function attachmentBudgets() {
  return {
    dailyBytes: mib("ATTACHMENTS_DAILY_ACCOUNT_MIB", 50),
    storageBytes: mib("ATTACHMENTS_STORAGE_BUDGET_MIB", 256),
  };
}
