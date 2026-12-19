import type { PublishedAttachment } from "@/lib/attachments";
import type { RequestPayload, CommentPayload } from "@/lib/contracts";
import type { MapManifest } from "@/server/maps/validate";
import { PipelineError } from "@/server/operations/errors";

/** Entity-encode every punctuation character with Markdown, mention, HTML or reference meaning. */
export function plainText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/[<>@#\\`*_{}\[\]()!|~:+.\-]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}
const cell = (s: string) => plainText(s).replaceAll("\n", " ");
export const marker = (id: string) => `<!-- metro-operation:${id} -->`;
function bounded(body: string): string {
  if (Buffer.byteLength(body, "utf8") > 60_000)
    throw new PipelineError("generated_body_too_large", 422);
  return body;
}
function excerpt(value: string, limit = 100): string {
  return Array.from(value.replace(/[\r\n\t]/g, " ").replace(/[@#]/g, ""))
    .slice(0, limit)
    .join("");
}
/** Metadata is resolved by the server, never from URLs supplied in a form. */
export function attachmentMarkdown(attachments: PublishedAttachment[] = []) {
  if (!attachments.length) return "";
  return `\n\n## Images\n\n${attachments
    .map((image) => {
      // URL delimiters must not escape a generated Markdown destination.
      const original = new URL(image.imageUrl);
      const preview = new URL(image.previewUrl);
      if (original.protocol !== "https:" || preview.protocol !== "https:")
        throw new PipelineError("invalid_attachment_url", 422);
      const url = (value: URL) =>
        value.href.replaceAll("(", "%28").replaceAll(")", "%29");
      return `[![Image ${image.id}](${url(preview)})](${url(original)})${image.caption ? `\n\n${plainText(image.caption)}` : ""}`;
    })
    .join("\n\n")}`;
}
export function requestTemplate(
  payload: RequestPayload,
  id: string,
  attachments: PublishedAttachment[] = [],
) {
  const heading = `Submitted in-game name (unverified): ${plainText(payload.gameName)}\n\nLocale: ${payload.locale}`;
  if (payload.kind === "general")
    return {
      title: `Request: ${excerpt(payload.comment)}`,
      body: bounded(
        `## General thought\n\n${heading}\n\n${plainText(payload.comment)}${attachmentMarkdown(attachments)}\n\n${marker(id)}`,
      ),
      labels: ["metro-request", "type:general"],
    };
  const name =
    payload.lineName ||
    payload.lineNumber ||
    `${payload.stations[0].chineseName} – ${payload.stations.at(-1)!.chineseName}`;
  const rows = payload.stations
    .map(
      (s, i) =>
        `| ${i + 1} | ${cell(s.chineseName)} | ${cell(s.englishName ?? "")} | ${s.x} | ${s.z} | ${cell(s.dimension)} |`,
    )
    .join("\n");
  return {
    title: `${payload.operation === "add" ? "Add" : "Update"} line: ${excerpt(name)}`,
    body: bounded(
      `## Line ${payload.operation}\n\n${heading}\n\nLine name: ${plainText(payload.lineName ?? "Not supplied")}\n\nLine number: ${plainText(payload.lineNumber ?? "Not supplied")}\n\nLine type: ${payload.lineType}\n\nThe following is the proposed complete station order.\n\n| Order | Chinese name | English name | X | Z | Dimension |\n| --- | --- | --- | --- | --- | --- |\n${rows}\n\n## Notes\n\n${plainText(payload.notes)}${attachmentMarkdown(attachments)}\n\n${marker(id)}`,
    ),
    labels: [
      "metro-request",
      "type:line-update",
      `operation:${payload.operation}`,
    ],
  };
}
export function commentTemplate(
  payload: CommentPayload,
  id: string,
  verified = false,
  issueUrl?: string,
  attachments: PublishedAttachment[] = [],
) {
  const reply = payload.replyToCommentId
    ? `In reply to [comment #${payload.replyToCommentId}](${issueUrl || ""}#issuecomment-${payload.replyToCommentId})\n\n`
    : "";
  return bounded(
    `Submitted in-game name (${verified ? "verified" : "unverified"}): ${plainText(payload.gameName)}\n\nLocale: ${payload.locale}\n\n${reply}${plainText(payload.comment)}${attachmentMarkdown(attachments)}\n\n${marker(id)}`,
  );
}
export function pullRequestTemplate(manifest: MapManifest, details: string) {
  return bounded(
    `## Map update\n\nContributor: ${plainText(manifest.contributor_display_name)}\n\n${plainText(manifest.summary)}\n\n${plainText(details)}\n\nBase map revision: \`${manifest.base_map_revision}\`\n\nMap revision: \`${manifest.map_revision}\`\n\nJSON SHA-256: \`${manifest.files.json.sha256}\`\n\nPNG SHA-256: \`${manifest.files.png.sha256}\`\n\nPlease review the image, reopen the JSON in Rail Map Painter, and confirm the base revision before merging.\n\n${manifest.selected_issue_numbers.map((n) => `Closes #${n}`).join("\n")}\n\n${marker(manifest.operation_id)}`,
  );
}
