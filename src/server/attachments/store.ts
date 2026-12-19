import "server-only";
import type { PoolClient } from "pg";
import { query, transaction } from "@/server/db";
import { AppError } from "@/server/http";
import { getActiveUser } from "@/server/auth/authorize";
import { attachmentBudgets, attachmentLimits } from "./config";
import type {
  AttachmentLimits,
  AttachmentReference,
  PublishedAttachment,
} from "@/lib/attachments";
export interface AttachmentRow {
  id: string;
  owner_id: string | null;
  draft_id: string;
  operation_id: string | null;
  position: number | null;
  caption: string;
  status:
    "reserved" | "ready" | "publishing" | "published" | "removed" | "deleted";
  pathname: string;
  content_type: string;
  reserved_bytes: string;
  charged_bytes: string;
  daily_bytes: string;
  size: string | null;
  width: number | null;
  height: number | null;
  policy: AttachmentLimits;
  image_url: string | null;
  preview_url: string | null;
  publication_intent: boolean;
  image_write_intent: boolean;
  preview_write_intent: boolean;
  publication_unknown: boolean;
  expires_at: Date;
  upload_until: Date | null;
}
export function attachmentId(id: unknown): string {
  if (typeof id !== "string" || !/^[1-9][0-9]{0,18}$/.test(id))
    throw new AppError(
      "attachment_not_found",
      "This image is unavailable. Upload it again.",
      404,
    );
  return id;
}
export function validDraft(id: unknown): string {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id))
    throw new AppError(
      "attachment_draft",
      "The image draft is invalid. Reload the composer.",
      422,
    );
  return id;
}
export async function attachmentRecord(id: string, client?: PoolClient) {
  const result = client
    ? await client.query<AttachmentRow>(
        "SELECT * FROM metro_attachments WHERE id=$1",
        [attachmentId(id)],
      )
    : await query<AttachmentRow>(
        "SELECT * FROM metro_attachments WHERE id=$1",
        [attachmentId(id)],
      );
  if (!result.rows[0])
    throw new AppError(
      "attachment_not_found",
      "This image is unavailable. Upload it again.",
      404,
    );
  return result.rows[0];
}
export async function ownedAttachment(id: string, ownerId: string) {
  await getActiveUser(ownerId);
  const row = await attachmentRecord(id);
  if (row.owner_id !== ownerId)
    throw new AppError(
      "attachment_not_found",
      "This image is unavailable. Upload it again.",
      404,
    );
  return row;
}
export async function reserveAttachment(
  ownerId: string,
  draftId: string,
  bytes: number,
  contentType: string,
) {
  await getActiveUser(ownerId);
  validDraft(draftId);
  const policy = attachmentLimits(),
    budget = attachmentBudgets();
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > policy.maxBytes)
    throw new AppError(
      "attachment_bytes",
      "The image exceeds the size limit. Choose a smaller image.",
      413,
    );
  if (!["image/png", "image/jpeg", "image/webp"].includes(contentType))
    throw new AppError(
      "attachment_format",
      "Choose a PNG, JPEG, or static WebP image.",
      422,
    );
  // Reserve the full admitted size for staging and full resolution plus a bounded preview.
  const reserve = bytes * 2 + 2 * 1024 * 1024;
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(824917)");
    const active = await client.query(
      "SELECT 1 FROM metro_profiles WHERE user_id=$1 AND active FOR SHARE",
      [ownerId],
    );
    if (!active.rowCount)
      throw new AppError(
        "unauthorized",
        "Sign in with an active account.",
        401,
      );
    const counts = await client.query<{
      total: string;
      daily: string;
      count: string;
    }>(
      `SELECT COALESCE(sum(charged_bytes) FILTER(WHERE status<>'deleted'),0)::text total,
   COALESCE(sum(daily_bytes) FILTER(WHERE owner_id=$1 AND created_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),0)::text daily,
   count(*) FILTER(WHERE owner_id=$1 AND draft_id=$2 AND status NOT IN ('deleted','removed'))::text count FROM metro_attachments`,
      [ownerId, draftId],
    );
    const c = counts.rows[0];
    if (Number(c.count) >= policy.maxImages)
      throw new AppError(
        "attachment_count",
        `A post can contain ${policy.maxImages} images. Remove an image first.`,
        422,
      );
    if (Number(c.total) + reserve > budget.storageBytes)
      throw new AppError(
        "attachment_storage_quota",
        "Image storage is full. Contact an administrator or submit without images.",
        429,
      );
    if (Number(c.daily) + bytes > budget.dailyBytes)
      throw new AppError(
        "attachment_daily_quota",
        "Your daily image allowance is used. Remove this image or upload it after the next UTC day starts.",
        429,
      );
    const result = await client.query<AttachmentRow>(
      `INSERT INTO metro_attachments(owner_id,draft_id,pathname,content_type,reserved_bytes,charged_bytes,daily_bytes,policy)
   VALUES($1,$2,'pending/'||nextval('metro_attachment_paths'),$3,$4,$4,$5,$6) RETURNING *`,
      [ownerId, draftId, contentType, reserve, bytes, JSON.stringify(policy)],
    );
    const row = result.rows[0];
    const pathname = `attachments/staging/${row.id}/image`;
    await client.query("UPDATE metro_attachments SET pathname=$2 WHERE id=$1", [
      row.id,
      pathname,
    ]);
    return { ...row, pathname };
  });
}
export async function admitDiscussionAttachments(
  client: PoolClient,
  opId: string,
  actorId: string | undefined | null,
  refs: AttachmentReference[] = [],
  draftId?: string,
) {
  const policy = attachmentLimits();
  if (!refs.length) return policy;
  if (!actorId)
    throw new AppError("unauthorized", "Sign in to attach images.", 401);
  validDraft(draftId);
  if (
    refs.length > policy.maxImages ||
    new Set(refs.map((r) => r.id)).size !== refs.length
  )
    throw new AppError(
      "attachment_count",
      `Choose at most ${policy.maxImages} distinct images.`,
      422,
    );
  const active = await client.query(
    "SELECT 1 FROM metro_profiles WHERE user_id=$1 AND active FOR SHARE",
    [actorId],
  );
  if (!active.rowCount)
    throw new AppError("unauthorized", "Sign in with an active account.", 401);
  for (const [position, ref] of refs.entries()) {
    attachmentId(ref.id);
    const result = await client.query<AttachmentRow>(
      "SELECT * FROM metro_attachments WHERE id=$1 FOR UPDATE",
      [ref.id],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.owner_id !== actorId ||
      row.draft_id !== draftId ||
      row.operation_id ||
      row.status !== "ready" ||
      new Date(row.expires_at).getTime() <= Date.now()
    )
      throw new AppError(
        "attachment_not_ready",
        "An image has expired or is not ready. Retry its upload or remove it before submitting. Your text is preserved.",
        409,
      );
    if (
      Number(row.size) > policy.maxBytes ||
      Number(row.width) * Number(row.height) > policy.maxPixels
    )
      throw new AppError(
        "attachment_policy_changed",
        "Image limits have changed. Resize or remove the affected image before submitting. Your text is preserved.",
        422,
      );
    await client.query(
      "UPDATE metro_attachments SET operation_id=$2,position=$3,caption=$4,policy=$5 WHERE id=$1",
      [ref.id, opId, position, ref.caption ?? "", JSON.stringify(policy)],
    );
  }
  return policy;
}
export function publishedMetadata(row: AttachmentRow): PublishedAttachment {
  if (!row.image_url || !row.preview_url || !row.width || !row.height)
    throw new AppError(
      "attachment_not_ready",
      "Image publication is incomplete. The operation needs recovery.",
      409,
    );
  return {
    id: row.id,
    caption: row.caption,
    imageUrl: row.image_url,
    previewUrl: row.preview_url,
    width: row.width,
    height: row.height,
  };
}
export async function getOperationAttachments(operationId: string) {
  const result = await query<AttachmentRow>(
    "SELECT * FROM metro_attachments WHERE operation_id=$1 AND status='published' ORDER BY position",
    [operationId],
  );
  return result.rows.map(publishedMetadata);
}
export async function removedAttachmentIds(ids: string[]) {
  if (!ids.length) return [];
  const result = await query<{ id: string }>(
    "SELECT id FROM metro_attachments WHERE id=ANY($1::bigint[]) AND status IN ('removed','deleted')",
    [ids],
  );
  return result.rows.map((r) => r.id);
}
