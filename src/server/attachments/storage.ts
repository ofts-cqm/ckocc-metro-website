import "server-only";
import { get, head, put, del, BlobNotFoundError } from "@vercel/blob";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { query, transaction } from "@/server/db";
import { AppError } from "@/server/http";
import { getActiveUser, requireUser } from "@/server/auth/authorize";
import { enforceSameOrigin } from "@/server/security";
import { attachmentLimits } from "./config";
import {
  attachmentRecord,
  ownedAttachment,
  publishedMetadata,
  type AttachmentRow,
} from "./store";
import { validateAttachment } from "./validate";
import { discoverCamoUrls, originsUnavailable, purgeCamoUrls } from "./camo";
function token(published = false) {
  const value =
    process.env[
      published ? "PUBLISHED_BLOB_READ_WRITE_TOKEN" : "BLOB_READ_WRITE_TOKEN"
    ];
  if (!value || (published && value === process.env.BLOB_READ_WRITE_TOKEN))
    throw new AppError(
      "attachment_storage_configuration",
      "Image storage is unavailable. Contact the site operator.",
      503,
    );
  return value;
}
function paths(row: AttachmentRow) {
  return {
    image: `attachments/published/${row.id}/image`,
    preview: `attachments/published/${row.id}/preview.webp`,
  };
}
export async function readAttachment(row: AttachmentRow) {
  const response = await get(row.pathname, {
    access: "private",
    token: token(),
  });
  if (!response || response.statusCode !== 200 || !response.stream)
    throw new AppError(
      "attachment_upload_missing",
      "The image upload has not completed. Retry the upload or remove it.",
      409,
    );
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = response.stream.getReader();
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > Number(row.daily_bytes)) {
      await reader.cancel();
      throw new AppError(
        "attachment_bytes",
        "The uploaded image exceeds its reserved size. Upload a smaller image.",
        413,
      );
    }
    chunks.push(Buffer.from(next.value));
  }
  return Buffer.concat(chunks);
}
export async function completeAttachment(id: string, ownerId?: string) {
  const row = await attachmentRecord(id);
  if (!row.owner_id)
    throw new AppError(
      "unauthorized",
      "This account is no longer active.",
      401,
    );
  if (ownerId && row.owner_id !== ownerId)
    throw new AppError(
      "attachment_not_found",
      "This image is unavailable.",
      404,
    );
  await getActiveUser(row.owner_id);
  if (row.status === "ready") return row;
  if (
    row.status !== "reserved" ||
    new Date(row.expires_at).getTime() <= Date.now()
  )
    throw new AppError(
      "attachment_expired",
      "This image draft expired. Upload the image again.",
      409,
    );
  const metadata = await head(row.pathname, { token: token() });
  if (metadata.size > Number(row.daily_bytes))
    throw new AppError(
      "attachment_bytes",
      "The image exceeds its reserved upload size.",
      413,
    );
  const bytes = await readAttachment(row);
  const validated = await validateAttachment(bytes, row.policy);
  if (validated.preview.length > 2 * 1024 * 1024)
    throw new AppError(
      "attachment_preview",
      "The image preview is too large. Export a smaller image and upload it again.",
      422,
    );
  // Full resolution bytes are retained; preview is reproducible and only stored at publication.
  const result = await query<AttachmentRow>(
    `UPDATE metro_attachments SET status='ready',size=$2,width=$3,height=$4,content_type=$5,
 charged_bytes=$6,daily_bytes=$2 WHERE id=$1 AND status='reserved' AND EXISTS(SELECT 1 FROM metro_profiles p WHERE p.user_id=metro_attachments.owner_id AND p.active) RETURNING *`,
    [
      id,
      bytes.length,
      validated.width,
      validated.height,
      validated.contentType,
      bytes.length * 2 + validated.preview.length,
    ],
  );
  if (!result.rows[0])
    throw new AppError(
      "attachment_changed",
      "This image was removed while uploading. Choose it again if needed.",
      409,
    );
  return result.rows[0];
}
export async function handleAttachmentUpload(
  request: Request,
  body: HandleUploadBody,
) {
  return handleUpload({
    request,
    body,
    token: token(),
    onBeforeGenerateToken: async (pathname, payload) => {
      enforceSameOrigin(request);
      const user = await requireUser(request);
      let id: string;
      try {
        id = JSON.parse(payload || "{}").id;
      } catch {
        throw new AppError(
          "attachment_invalid",
          "The image upload request is invalid.",
          422,
        );
      }
      const row = await ownedAttachment(id, user.id),
        limits = attachmentLimits();
      if (
        row.pathname !== pathname ||
        row.status !== "reserved" ||
        new Date(row.expires_at).getTime() <= Date.now()
      )
        throw new AppError(
          "attachment_expired",
          "This image draft expired or was removed. Upload the image again.",
          409,
        );
      if (Number(row.daily_bytes) > limits.maxBytes)
        throw new AppError(
          "attachment_policy_changed",
          "Image limits changed. Choose a smaller image and upload it again.",
          422,
        );
      const until = Date.now() + 15 * 60_000;
      const issued = await query(
        "UPDATE metro_attachments SET upload_until=$2 WHERE id=$1 AND status='reserved' AND EXISTS(SELECT 1 FROM metro_profiles p WHERE p.user_id=metro_attachments.owner_id AND p.active)",
        [row.id, new Date(until)],
      );
      if (!issued.rowCount)
        throw new AppError(
          "attachment_changed",
          "The image was removed. Upload it again.",
          409,
        );
      return {
        allowedContentTypes: [row.content_type],
        maximumSizeInBytes: Number(row.daily_bytes),
        addRandomSuffix: false,
        allowOverwrite: false,
        validUntil: until,
        tokenPayload: JSON.stringify({ id: row.id }),
      };
    },
    onUploadCompleted: async ({ tokenPayload }) => {
      const { id } = JSON.parse(tokenPayload || "{}");
      await completeAttachment(id);
    },
  });
}
async function publishObject(
  id: string,
  kind: "image" | "preview",
  data: Buffer,
  contentType: string,
) {
  // Each object gets its own durable intent before its external write. Only the
  // worker that claimed this first attempt may put without a prior checkpoint.
  const intent = `${kind}_write_intent`;
  const url = `${kind}_url` as const;
  const claim = await query(
    `UPDATE metro_attachments SET ${intent}=true,publication_unknown=true
     WHERE id=$1 AND status='publishing' AND ${intent}=false RETURNING id`,
    [id],
  );
  return transaction(async (client) => {
    const result = await client.query<AttachmentRow>(
      "SELECT * FROM metro_attachments WHERE id=$1 FOR UPDATE",
      [id],
    );
    const row = result.rows[0];
    if (row.status === "removed" || row.status === "deleted") return;
    if (row[url]) return;
    if (row.status !== "publishing" || !row.owner_id)
      throw new AppError(
        "attachment_not_ready",
        "This image cannot be published. Review the operation.",
        409,
      );
    const active = await client.query(
      "SELECT 1 FROM metro_profiles WHERE user_id=$1 AND active FOR SHARE",
      [row.owner_id],
    );
    if (!active.rowCount)
      throw new AppError(
        "unauthorized",
        "This account is no longer active.",
        401,
      );
    const path = paths(row)[kind];
    let object;
    if (claim.rowCount) {
      object = await put(path, data, {
        access: "public",
        token: token(true),
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType,
        cacheControlMaxAge: 60,
      });
    } else {
      try {
        object = await head(path, { token: token(true) });
      } catch (error) {
        if (!(error instanceof BlobNotFoundError)) throw error;
        // An absent head cannot exclude an earlier request still completing.
        // Preserve that uncertainty; never replay an unconfirmed write.
        throw new AppError(
          "attachment_outcome_unknown",
          "An earlier image publication has an uncertain outcome. An operator must reconcile storage before retrying.",
          409,
        );
      }
    }
    await client.query(
      `UPDATE metro_attachments SET ${url}=$2,
       publication_unknown=(CASE WHEN $3='image' THEN preview_write_intent AND preview_url IS NULL
         ELSE image_write_intent AND image_url IS NULL END) WHERE id=$1`,
      [id, object.url, kind],
    );
  });
}
async function publishOne(id: string) {
  await query(
    "UPDATE metro_attachments SET publication_intent=true,status='publishing' WHERE id=$1 AND status='ready'",
    [id],
  );
  const row = await attachmentRecord(id);
  if (["published", "removed", "deleted"].includes(row.status))
    return row.image_url && row.preview_url ? publishedMetadata(row) : null;
  if (row.status !== "publishing" || !row.owner_id)
    throw new AppError(
      "attachment_not_ready",
      "This image cannot be published. Review the operation.",
      409,
    );
  await getActiveUser(row.owner_id);
  // Read/decode failures happen before any object write intent. Recovery uses
  // the admitted policy, even when current limits have since been lowered.
  const bytes = await readAttachment(row);
  const validated = await validateAttachment(bytes, row.policy);
  await publishObject(id, "image", bytes, validated.contentType);
  await publishObject(id, "preview", validated.preview, "image/webp");
  const result = await query<AttachmentRow>(
    `UPDATE metro_attachments SET status='published',publication_unknown=false
     WHERE id=$1 AND status='publishing' AND image_url IS NOT NULL AND preview_url IS NOT NULL RETURNING *`,
    [id],
  );
  const completed = result.rows[0] ?? (await attachmentRecord(id));
  // Keep previously published metadata stable for GitHub attribution after removal.
  return completed.image_url && completed.preview_url
    ? publishedMetadata(completed)
    : null;
}
export async function publishDiscussionAttachments(op: {
  id: string;
  actor_id: string | null;
}) {
  const result = await query<AttachmentRow>(
    "SELECT * FROM metro_attachments WHERE operation_id=$1 ORDER BY position",
    [op.id],
  );
  if (result.rows.length && op.actor_id) await getActiveUser(op.actor_id);
  const output = [];
  for (const row of result.rows) {
    const item = await publishOne(row.id);
    if (item) output.push(item);
  }
  return output;
}
export async function removeAttachment(id: string) {
  await query(
    "UPDATE metro_attachments SET status='removed',removed_at=COALESCE(removed_at,now()) WHERE id=$1 AND status<>'deleted'",
    [id],
  );
  try {
    return await deleteRemovedAttachment(id);
  } catch (error) {
    // Removal is already durable. Provider failure must not report that hiding
    // the image failed; repair keeps the pending cleanup and its quota charge.
    console.error("Attachment cleanup pending", {
      attachmentId: id,
      errorType: error instanceof Error ? error.name : "UnknownError",
      stack:
        error instanceof Error
          ? error.stack?.split("\n").slice(1).join("\n")
          : undefined,
      status:
        typeof error === "object" && error !== null && "status" in error
          ? Number(error.status)
          : undefined,
    });
    return false;
  }
}
export async function deleteRemovedAttachment(id: string) {
  const removed = await transaction(async (client) => {
    const result = await client.query<AttachmentRow>(
      "SELECT * FROM metro_attachments WHERE id=$1 FOR UPDATE",
      [id],
    );
    const row = result.rows[0];
    if (!row || row.status !== "removed") return false;
    // Existing scoped tokens can still arrive: keep the charge and retry after expiry.
    if (row.upload_until && new Date(row.upload_until).getTime() > Date.now())
      return false;
    if (row.publication_intent) {
      const p = paths(row);
      await del([p.image, p.preview], { token: token(true) });
      for (const path of [p.image, p.preview]) {
        try {
          await head(path, { token: token(true) });
          return false;
        } catch (error) {
          if (!(error instanceof BlobNotFoundError)) throw error;
        }
      }
    }
    await del(row.pathname, { token: token() });
    try {
      await head(row.pathname, { token: token() });
      return false;
    } catch (error) {
      if (!(error instanceof BlobNotFoundError)) throw error;
    }
    // Repeated cleanup removes late-arriving uncertain writes, but cannot yet release their reservation.
    if (row.publication_unknown) return false;
    return row;
  });
  if (!removed) return false;
  const origins = [removed.image_url, removed.preview_url].filter(
    (url): url is string => Boolean(url),
  );
  if (origins.length) {
    // Do not purge while the origin CDN still serves bytes: that would recache
    // the removed image. Retain quota until all controlled references are gone.
    if (!(await originsUnavailable(origins))) return false;
    const checkpoint = await query<{ github_camo_urls: string[] | null }>(
      "SELECT github_camo_urls FROM metro_attachments WHERE id=$1",
      [id],
    );
    let proxies = checkpoint.rows[0].github_camo_urls;
    if (!proxies) {
      proxies = await discoverCamoUrls(origins);
      await query(
        "UPDATE metro_attachments SET github_camo_urls=$2 WHERE id=$1 AND status='removed'",
        [id, proxies],
      );
    }
    if (!(await purgeCamoUrls(proxies))) return false;
  }
  const completed = await query(
    "UPDATE metro_attachments SET status='deleted',charged_bytes=0 WHERE id=$1 AND status='removed' AND NOT publication_unknown",
    [id],
  );
  return Boolean(completed.rowCount);
}
export async function cleanupAttachments() {
  const rows = await query<{
    id: string;
  }>(`SELECT id FROM metro_attachments a WHERE status='removed' OR
  (status IN ('reserved','ready') AND operation_id IS NULL AND (expires_at<now() OR owner_id IS NULL)) ORDER BY id LIMIT 50`);
  let deleted = 0;
  for (const row of rows.rows) {
    await query(
      "UPDATE metro_attachments SET status='removed',removed_at=COALESCE(removed_at,now()) WHERE id=$1 AND operation_id IS NULL AND status IN ('reserved','ready')",
      [row.id],
    );
    if (await deleteRemovedAttachment(row.id)) deleted++;
  }
  return deleted;
}
