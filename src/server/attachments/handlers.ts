import { z } from "zod";
import type { HandleUploadBody } from "@vercel/blob/client";
import { requireUser, requireAdmin } from "@/server/auth/authorize";
import { query } from "@/server/db";
import { enforceSameOrigin } from "@/server/security";
import { AppError, apiError, json, readJson } from "@/server/http";
import { attachmentLimits } from "./config";
import {
  attachmentRecord,
  ownedAttachment,
  reserveAttachment,
  validDraft,
  type AttachmentRow,
} from "./store";
import {
  completeAttachment,
  handleAttachmentUpload,
  readAttachment,
  removeAttachment,
} from "./storage";
import { validateAttachment } from "./validate";
function view(row: AttachmentRow) {
  return {
    id: row.id,
    status: row.status,
    width: row.width,
    height: row.height,
    previewUrl: `/api/attachments/${row.id}/preview`,
    expiresAt: row.expires_at,
  };
}
export async function getConfig() {
  try {
    return json(attachmentLimits());
  } catch (e) {
    return apiError(e);
  }
}
export async function postReserve(request: Request) {
  try {
    enforceSameOrigin(request);
    const user = await requireUser(request);
    const body = z
      .object({
        draftId: z.string(),
        bytes: z.number().int().positive(),
        contentType: z.string(),
      })
      .strict()
      .parse(await readJson(request));
    const row = await reserveAttachment(
      user.id,
      body.draftId,
      body.bytes,
      body.contentType,
    );
    return json({ id: row.id, pathname: row.pathname }, 201);
  } catch (e) {
    return apiError(e);
  }
}
export async function postToken(request: Request) {
  try {
    return json(
      await handleAttachmentUpload(
        request,
        (await readJson(request)) as HandleUploadBody,
      ),
    );
  } catch (e) {
    return apiError(e);
  }
}
export async function postComplete(request: Request) {
  try {
    enforceSameOrigin(request);
    const user = await requireUser(request);
    const { id } = z
      .object({ id: z.string() })
      .strict()
      .parse(await readJson(request));
    return json(view(await completeAttachment(id, user.id)));
  } catch (e) {
    return apiError(e);
  }
}
export async function getDraft(request: Request) {
  try {
    const user = await requireUser(request);
    const draftId = validDraft(
      new URL(request.url).searchParams.get("draftId"),
    );
    const result = await query<AttachmentRow>(
      "SELECT * FROM metro_attachments WHERE owner_id=$1 AND draft_id=$2 ORDER BY id",
      [user.id, draftId],
    );
    return json({ attachments: result.rows.map(view) });
  } catch (e) {
    return apiError(e);
  }
}
export async function deleteImage(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    enforceSameOrigin(request);
    const user = await requireUser(request);
    const { id } = await params;
    const row = await attachmentRecord(id);
    if (row.operation_id) await requireAdmin(request);
    else if (row.owner_id !== user.id)
      throw new AppError(
        "attachment_not_found",
        "This image is unavailable.",
        404,
      );
    const cleaned = await removeAttachment(id);
    return json({ removed: true, cleanupPending: !cleaned });
  } catch (e) {
    return apiError(e);
  }
}
export async function getPreview(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireUser(request);
    const row = await ownedAttachment((await params).id, user.id);
    if (row.status !== "ready")
      throw new AppError(
        "attachment_not_ready",
        "This image is unavailable. Upload it again.",
        409,
      );
    const bytes = await readAttachment(row);
    const { preview } = await validateAttachment(bytes, row.policy);
    return new Response(new Uint8Array(preview), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return apiError(e);
  }
}
