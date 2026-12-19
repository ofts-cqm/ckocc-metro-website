import type { PublishedAttachment } from "@/lib/attachments";
import { verifiedAuthor } from "@/server/operations/attribution";
import type { IssueSummary, IssueDetail, IssueComment } from "@/lib/contracts";
import { requestSchema, commentSchema } from "@/lib/schemas";
import { query, transaction } from "@/server/db";
import { github, repositoryConfig, expectedBotLogin } from "./client";
import { requestTemplate, commentTemplate } from "./templates";
import { PipelineError } from "@/server/operations/errors";
import type { Operation } from "@/server/operations/store";

type Issue = Awaited<
  ReturnType<Awaited<ReturnType<typeof github>>["rest"]["issues"]["get"]>
>["data"];
const labels = (issue: Issue) =>
  issue.labels.map((l) => (typeof l === "string" ? l : l.name || ""));
export const eligible = (issue: Issue) =>
  !issue.pull_request && labels(issue).includes("metro-request");
function summary(issue: Issue): IssueSummary {
  const tags = labels(issue);
  return {
    number: issue.number,
    title: issue.title,
    state: issue.state === "closed" ? "closed" : "open",
    kind: tags.includes("type:general")
      ? "general"
      : tags.includes("type:line-update")
        ? "line-update"
        : "unknown",
    gameName: null,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    commentsCount: issue.comments,
    labels: tags,
    url: issue.html_url,
    locked: !!issue.locked,
  };
}

function operationMarker(body: string | null | undefined): string | null {
  return (
    body?.match(
      /<!-- metro-operation:([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}) -->$/,
    )?.[1] ?? null
  );
}
async function matchingOperations(items: { body?: string | null }[]) {
  const ids = [
    ...new Set(
      items
        .map((i) => operationMarker(i.body))
        .filter((id): id is string => !!id),
    ),
  ];
  if (!ids.length) return new Map<string, Operation>();
  const result = await query<Operation>(
    "SELECT * FROM metro_operations WHERE id=ANY($1::uuid[])",
    [ids],
  );
  return new Map(result.rows.map((op) => [op.id, op]));
}
function storedAttachments(op: Operation): PublishedAttachment[] {
  return (op.checkpoint.discussionAttachments ?? []) as PublishedAttachment[];
}
async function visibleAttachments(
  op: Operation | undefined,
): Promise<PublishedAttachment[]> {
  if (!op || !storedAttachments(op).length) return [];
  const { getOperationAttachments } =
    await import("@/server/attachments/store");
  return getOperationAttachments(op.id);
}
function trustedRequest(issue: Issue, operations: Map<string, Operation>) {
  if (issue.user?.login !== expectedBotLogin()) return null;
  const id = operationMarker(issue.body);
  const op = id ? operations.get(id) : undefined;
  if (!op || op.kind !== "request" || op.result.number !== issue.number)
    return null;
  const parsed = requestSchema.safeParse(op.payload);
  if (
    !parsed.success ||
    requestTemplate(parsed.data, op.id, storedAttachments(op)).body !==
      issue.body
  )
    return null;
  return parsed.data;
}

async function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
  const namespaced = `${repositoryConfig().key}:${key}`;
  const hit = await query<{ payload: T }>(
    "SELECT payload FROM metro_github_cache WHERE cache_key=$1 AND fetched_at > now()-interval '60 seconds'",
    [namespaced],
  );
  if (hit.rows[0]) return hit.rows[0].payload;
  // Lock protects the bounded read refresh from a stampede across serverless instances.
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `cache:${namespaced}`,
    ]);
    const again = await client.query<{ payload: T }>(
      "SELECT payload FROM metro_github_cache WHERE cache_key=$1 AND fetched_at > now()-interval '60 seconds'",
      [namespaced],
    );
    if (again.rows[0]) return again.rows[0].payload;
    const payload = await read();
    await client.query(
      "INSERT INTO metro_github_cache(cache_key,payload) VALUES($1,$2) ON CONFLICT(cache_key) DO UPDATE SET payload=$2,fetched_at=now()",
      [namespaced, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function assertEligibleIssue(
  number: number,
  writable = false,
): Promise<Issue> {
  if (!Number.isSafeInteger(number) || number < 1)
    throw new PipelineError("issue_not_found", 404);
  const client = await github();
  const { owner, repo } = repositoryConfig();
  const issue = (
    await client.rest.issues.get({ owner, repo, issue_number: number })
  ).data;
  if (!eligible(issue)) throw new PipelineError("issue_not_found", 404);
  if (writable && (issue.state !== "open" || issue.locked))
    throw new PipelineError("issue_read_only", 409);
  return issue;
}

export async function assertReplyTarget(number: number, commentId: number) {
  const issue = await assertEligibleIssue(number, true);
  if (!Number.isSafeInteger(commentId) || commentId < 1)
    throw new PipelineError("reply_target_not_found", 404);
  const client = await github();
  const { owner, repo } = repositoryConfig();
  try {
    const comment = (
      await client.rest.issues.getComment({
        owner,
        repo,
        comment_id: commentId,
      })
    ).data;
    if (comment.issue_url !== issue.url)
      throw new PipelineError("reply_target_not_found", 404);
  } catch (error) {
    if ((error as { status?: number }).status === 404)
      throw new PipelineError("reply_target_not_found", 404);
    throw error;
  }
}

export async function listIssues(
  page: number,
  state: "open" | "closed",
  kind?: "general" | "line-update",
) {
  const result = await cached(
    `issues:${state}:${kind || "all"}:${page}`,
    async () => {
      const client = await github();
      const { owner, repo } = repositoryConfig();
      const result = await client.rest.issues.listForRepo({
        owner,
        repo,
        state,
        labels: `metro-request${kind ? `,type:${kind}` : ""}`,
        page,
        per_page: 30,
        sort: "updated",
        direction: "desc",
      });
      return {
        raw: result.data.filter(eligible),
        hasMore: /rel="next"/.test(result.headers.link || ""),
      };
    },
  );
  const operations = await matchingOperations(result.raw);
  return {
    issues: result.raw.map((issue) => ({
      ...summary(issue),
      gameName: trustedRequest(issue, operations)?.gameName ?? null,
    })),
    page,
    hasMore: result.hasMore,
  };
}

export async function issueDetail(number: number): Promise<IssueDetail> {
  // Eligibility is always fresh. A removed public label cannot survive a cached body.
  const issue = await assertEligibleIssue(number);
  const operations = await matchingOperations([issue]);
  const request = trustedRequest(issue, operations);
  const op = operations.get(operationMarker(issue.body) ?? "");
  return {
    ...summary(issue),
    gameName: request?.gameName ?? null,
    body: issue.body || "",
    request,
    attachments: request ? await visibleAttachments(op) : [],
  };
}

export async function issueComments(number: number, page: number) {
  const issue = await assertEligibleIssue(number);
  const result = await cached(`comments:${number}:${page}`, async () => {
    const client = await github();
    const { owner, repo } = repositoryConfig();
    const response = await client.rest.issues.listComments({
      owner,
      repo,
      issue_number: number,
      page,
      per_page: 30,
    });
    return {
      raw: response.data,
      hasMore: /rel="next"/.test(response.headers.link || ""),
    };
  });
  const operations = await matchingOperations(result.raw);
  const comments: IssueComment[] = await Promise.all(
    result.raw.map(async (c) => {
      const marker = operationMarker(c.body);
      const op = marker ? operations.get(marker) : undefined;
      const parsed = commentSchema.safeParse(
        op
          ? {
              gameName: op.payload.gameName,
              comment: op.payload.comment,
              locale: op.payload.locale,
              replyToCommentId: op.payload.replyToCommentId,
              mentions: op.payload.mentions,
              attachments: op.payload.attachments,
              attachmentDraftId: op.payload.attachmentDraftId,
            }
          : {},
      );
      const trusted =
        c.user?.login === expectedBotLogin() &&
        op?.kind === "comment" &&
        op.result.commentId === c.id &&
        op.payload.issueNumber === number &&
        parsed.success &&
        (commentTemplate(
          parsed.data,
          op.id,
          verifiedAuthor(op),
          issue.html_url,
          storedAttachments(op),
        ) === c.body ||
          (verifiedAuthor(op) &&
            commentTemplate(
              parsed.data,
              op.id,
              false,
              issue.html_url,
              storedAttachments(op),
            ) === c.body));
      const verified = !!trusted && !!op && verifiedAuthor(op);
      return {
        id: c.id,
        attachments: trusted ? await visibleAttachments(op) : [],
        body:
          verified && parsed.success && op
            ? commentTemplate(
                parsed.data,
                op.id,
                true,
                issue.html_url,
                storedAttachments(op),
              )
            : c.body || "",
        gameName: trusted && parsed.success ? parsed.data.gameName : null,
        author: c.user?.login || "GitHub",
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        nameVerification: trusted
          ? verified
            ? "verified"
            : "unverified"
          : null,
        replyToCommentId:
          trusted && parsed.success ? parsed.data.replyToCommentId : undefined,
      };
    }),
  );
  return { comments, page, hasMore: result.hasMore };
}

export async function invalidateIssues() {
  await query("DELETE FROM metro_github_cache WHERE cache_key LIKE $1", [
    `${repositoryConfig().key}:%`,
  ]);
}
