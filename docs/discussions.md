# Requests and discussions

Requests and chronological replies replace coordination lost in group chat. Structured line requests preserve the complete proposed station order, while account-selected mentions and server-bound names give administrators useful attribution without treating a typed game name as identity proof.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                                                        | What it establishes                                                |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [src/lib/schemas.ts](../src/lib/schemas.ts)                                   | Strict general/line/comment payloads and text bounds.              |
| [src/components/public-forms.tsx](../src/components/public-forms.tsx)         | Request/reply forms, mentions and draft preservation.              |
| [src/components/discussion.tsx](../src/components/discussion.tsx)             | Structured request display and image-suppressing Markdown.         |
| [src/server/github/templates.ts](../src/server/github/templates.ts)           | Escaped GitHub text and operation markers.                         |
| [src/server/github/issues.ts](../src/server/github/issues.ts)                 | Eligible discussions and stored-operation/template correspondence. |
| [src/server/operations/discussion.ts](../src/server/operations/discussion.ts) | Queued issue/comment writes and uncertain-response lookup.         |
| [tests/request-access.test.ts](../tests/request-access.test.ts)               | Issue eligibility regression cases.                                |
| [tests/comment-mentions.test.ts](../tests/comment-mentions.test.ts)           | Mention/reply regression cases.                                    |

## Requests and discussions

### Current behavior

Discussion attachment uploads are not implemented. The schemas contain text/mention fields, GitHub templates escape user-entered Markdown, and `SafeMarkdown` replaces image nodes with text. The agreed future delivery is in the [discussion image attachments spec](../specs/discussion-image-attachments.md). Map uploads are a separate collaborator-only workflow.

All roles submitting requests/comments pass the existing public-write pause, challenge and per-IP controls. Only guests/subscribers consume the additional selected-mention allowance.

General thoughts contain an in-game name and comment. Line requests contain Add/Update, optional line name and **string** line number, line type, an ordered station list, optional notes, and `notifyAdmins` defaulting to true. Station lists represent the complete proposed ordering. Line types are double/single-track blue ice, double/single-track rail, or other.

| Input              | Contract                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| In-game name       | Required; up to 64 Unicode characters; signed-in identity enforced server-side.                                        |
| Line name / number | Optional; up to 120 / 32 characters; values such as `01`, `2A`, `7.5` remain strings.                                  |
| Stations           | 1–200 ordered entries; Chinese name required, English optional, each up to 120 characters.                             |
| Coordinates        | Signed safe-integer X/Z; no Y or invented world boundary.                                                              |
| Dimension          | Free text, up to 128 characters; missing/blank defaults to literal `overworld`. Preserve case, spaces, and namespaces. |
| Comments / notes   | Up to 5,000 Unicode characters; comments required, notes optional.                                                     |
| Selected mentions  | Up to 20 account selections with validated text offsets.                                                               |

Names/dimensions trim surrounding whitespace; absent optional names/identifiers become null. Unknown write fields are rejected by strict schemas where defined. The editor JSON format is separate from these station request schemas.

Issues use server-selected `metro-request`, `type:general`, `type:line-update`, and `operation:add`/`operation:update` labels, a stable operation marker, and a human-readable template. Public issue access excludes PRs and unrelated/unlabeled issues. Comments are chronological and paginated; only open, unlocked eligible issues accept new comments, rechecked before writing. Replies must target a comment in the same discussion. Direct GitHub administrator replies remain visible.

Replies and account mentions apply consistently to comments and general thoughts. Plain `@` text is not an account selection. Each distinct selected guest mention consumes its separate daily allowance. Entering a name alone never grants edit/delete/close permissions. Active collaborators/admins can close public requests.

### Recorded implementation and deployment history

**Implemented and deployed.** Replies/mentions use existing operation payloads, guest allowance uses `metro_rate_limits`, and identity labels are computed; these features did not require new migrations.

### Historical testing evidence and remaining acceptance

Unit coverage includes schemas, request eligibility/closing, reply target and mention validation, rate limits, and safe GitHub templates. Browser coverage includes discussion and collaborator access. Acceptance includes Chinese text, missing English names/line identifiers, string line numbers, custom/default dimensions, closed/locked/unlabeled discussions, chronological pagination, spoofed names, script/Markdown injection, selected versus plain-text mentions, and draft preservation on failure. Do not interpret old unexecuted checklists as passing evidence.
