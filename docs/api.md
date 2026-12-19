# API reference

The API separates public participation, account settings, collaborator map work, administrator review, and provider callbacks. This reference makes those boundaries explicit for maintainers; authoritative payload and authorization behavior lives in the route and service code.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                                                    | What it establishes                   |
| ------------------------------------------------------------------------- | ------------------------------------- |
| [src/app/api](../src/app/api)                                             | Route methods and paths.              |
| [src/lib/contracts.ts](../src/lib/contracts.ts)                           | Shared browser/server types.          |
| [src/lib/schemas.ts](../src/lib/schemas.ts)                               | Request schemas.                      |
| [src/server/http.ts](../src/server/http.ts)                               | JSON bounds and safe error responses. |
| [src/server/operations/handlers.ts](../src/server/operations/handlers.ts) | Pipeline route implementations.       |
| [src/server/auth/authorize.ts](../src/server/auth/authorize.ts)           | Role and freshness helpers.           |

## API reference

### Current behavior

Shared types/schemas live in `src/lib/contracts.ts` and `src/lib/schemas.ts`; routes are under `src/app/api`. Accepted durable writes return HTTP 202 operation receipts. Stale-base/key conflicts use 409, oversized request/file bytes use 413; schema validation uses 422. Rate-limit responses use 429 with retry information when available; upload storage quotas also use 429 with a distinct storage error and no retry time. Validation errors use safe codes and field details as defined by each route; do not replace them with raw exceptions.

| Surface                                                                              | Access and purpose                                                                                            |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `GET /api/map`                                                                       | Public approved-map metadata.                                                                                 |
| `GET /api/map/head`                                                                  | Active collaborator/admin; current default-branch head/freshness.                                             |
| `GET /api/issues`, `/api/issues/[number]`, `/comments`                               | Public eligible discussions and paginated comments.                                                           |
| `POST /api/requests`, `/api/issues/[number]/comments`                                | Public controls, typed payload, idempotency and receipt credentials.                                          |
| `POST /api/issues/[number]/close`                                                    | Active collaborator/admin closes an eligible request.                                                         |
| `/api/auth/*`, `/api/invitations`, `/api/invitations/redeem`, `/api/subscriptions`   | Restricted auth and invitation flows.                                                                         |
| `/api/edit-sessions`, `/api/edit-sessions/[id]`, `/source`, `/preview`               | Authorized, owner-scoped drafts and pinned source/preview.                                                    |
| `POST /api/operations/[id]/revise`                                                   | Owner/admin recovery of safe failed or closed-unmerged updates; admin mutations require fresh authentication. |
| `/api/uploads/reserve`, `/token`, `/complete`                                        | Authorized direct-upload reservation and trusted completion verification.                                     |
| `/api/updates`, `/api/operations/[id]`                                               | Submission/history and authorized operation receipts.                                                         |
| `DELETE /api/updates/[id]`                                                           | Owner/admin removal of an inactive update from history; retains audit and publication.                        |
| `POST /api/admin/updates/[id]/close`                                                 | Fresh admin, `Idempotency-Key`, HTTP 202 durable close receipt.                                               |
| `POST /api/admin/updates/[id]/edit`                                                  | Fresh admin starts/resumes a draft for in-place PR editing; submit through `POST /api/updates`.               |
| `GET /api/admin/updates/[id]`                                                        | Administrator review of website operation identity; does not require fresh authentication.                    |
| `POST /api/admin/updates/[id]/merge`, `/rollback`                                    | Fresh admin, `Idempotency-Key`, pinned `baseCommit`; merge also pins `headSha`; HTTP 202 receipt.             |
| `GET /api/mentions`, `GET/POST /api/notifications`                                   | Public mention suggestions (optional session); collaborator/admin-only inbox and read markers.                |
| `/api/email/preferences`, `/verification`, `/verify`, `/unsubscribe`                 | Authenticated preferences/verification requests and scoped-token confirmation.                                |
| `POST /api/email/feedback`                                                           | Signed SNS envelopes with exact topic validation.                                                             |
| `/api/admin/accounts`, `/invitations`, `/operations`, `/settings`, `/sync`, `/email` | Role/freshness-protected management and diagnostics as required by each route.                                |
| `POST /api/webhooks/github`, `GET/POST /api/internal/repair`                         | Signed GitHub ingestion and bearer-authenticated scheduled repair.                                            |

### Discussion attachment endpoints

| Endpoint                            | Access and purpose                                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/attachments/config`       | Public effective nonsecret count/byte/pixel limits; invalid configuration returns 503.                                                                |
| `GET /api/attachments?draftId=…`    | Active account; own draft attachment state for restoration.                                                                                           |
| `POST /api/attachments/reserve`     | Active account; `{draftId, bytes, contentType}`, atomic quota reservation; returns 201 with decimal `id` and private `pathname`.                      |
| `POST /api/attachments/token`       | Active owner for Blob client-token requests; signed Blob callbacks enter the same trusted completion validator.                                       |
| `POST /api/attachments/complete`    | Active owner; `{id}`; explicit validation/reconciliation after upload.                                                                                |
| `GET /api/attachments/[id]/preview` | Active owner; private validated draft preview.                                                                                                        |
| `DELETE /api/attachments/[id]`      | Active owner for unsubmitted draft images; fresh administrator for submitted images. Returns `{removed: true, cleanupPending}` after durable removal. |

Mutation handlers enforce same-origin controls for browser requests. Token callback authentication is supplied by Blob. Guests cannot reserve, upload, restore private drafts or submit image references. These endpoints have independent attachment quotas rather than the map-upload allowances.

Discussion request/reply payloads optionally include `attachmentDraftId` and ordered `attachments: [{id, caption}]`. Attachment IDs are decimal strings; captions allow up to 500 Unicode characters. Client-supplied image URLs and extra attachment fields are rejected. Guest attachment references are rejected; signed-in admission checks ready ownership, draft association, expiry and current policy transactionally. Repeating an already accepted operation retains its admitted policy. Issue detail and comment responses expose trusted visible images separately as `attachments` (`id`, `caption`, `imageUrl`, `previewUrl`, `width`, `height`), so arbitrary GitHub Markdown does not authorize external-image rendering. See [attachment lifecycle and endpoints](discussion-attachments.md).

Merge/rollback IDs are website operation IDs, not arbitrary PR/repository identifiers. Receipt responses expose minimal authorized projections. Browser and server share validation, but server authorization remains decisive.

### Recorded implementation and deployment history

The legacy record described this table as deployed. Current source contains the listed interfaces, but that historical label does not establish deployment of later account/update features. See each feature document for dated evidence.

### Historical testing evidence and remaining acceptance

Cross-check route-specific methods/auth/body shapes in source before writing a client. Unit/browser suites and the [feature acceptance records](index.md) cover these interfaces at different levels; no claim of exhaustive hosted API testing is made.

## Route inventory

These 46 route modules and their exported methods were cross-checked on 2026-12-18. The authorization summary above and linked handlers describe their access rules; an exported auth catch-all still restricts supported auth actions.

| Path                                | Methods    | Source                                                        |
| ----------------------------------- | ---------- | ------------------------------------------------------------- |
| `/api/admin/accounts/[id]/[action]` | POST       | [route](../src/app/api/admin/accounts/[id]/[action]/route.ts) |
| `/api/admin/accounts`               | GET        | [route](../src/app/api/admin/accounts/route.ts)               |
| `/api/admin/email`                  | GET        | [route](../src/app/api/admin/email/route.ts)                  |
| `/api/admin/invitations/[id]`       | DELETE     | [route](../src/app/api/admin/invitations/[id]/route.ts)       |
| `/api/admin/invitations`            | GET, POST  | [route](../src/app/api/admin/invitations/route.ts)            |
| `/api/admin/operations/[id]/retry`  | POST       | [route](../src/app/api/admin/operations/[id]/retry/route.ts)  |
| `/api/admin/operations`             | GET        | [route](../src/app/api/admin/operations/route.ts)             |
| `/api/admin/settings`               | GET, PATCH | [route](../src/app/api/admin/settings/route.ts)               |
| `/api/admin/sync`                   | POST       | [route](../src/app/api/admin/sync/route.ts)                   |
| `/api/admin/updates/[id]/close`     | POST       | [route](../src/app/api/admin/updates/[id]/close/route.ts)     |
| `/api/admin/updates/[id]/edit`      | POST       | [route](../src/app/api/admin/updates/[id]/edit/route.ts)      |
| `/api/admin/updates/[id]/merge`     | POST       | [route](../src/app/api/admin/updates/[id]/merge/route.ts)     |
| `/api/admin/updates/[id]/rollback`  | POST       | [route](../src/app/api/admin/updates/[id]/rollback/route.ts)  |
| `/api/admin/updates/[id]`           | GET        | [route](../src/app/api/admin/updates/[id]/route.ts)           |
| `/api/auth/[...all]`                | GET, POST  | [route](../src/app/api/auth/[...all]/route.ts)                |
| `/api/auth/session`                 | GET        | [route](../src/app/api/auth/session/route.ts)                 |
| `/api/edit-sessions/[id]/preview`   | GET        | [route](../src/app/api/edit-sessions/[id]/preview/route.ts)   |
| `/api/edit-sessions/[id]`           | GET        | [route](../src/app/api/edit-sessions/[id]/route.ts)           |
| `/api/edit-sessions/[id]/source`    | GET        | [route](../src/app/api/edit-sessions/[id]/source/route.ts)    |
| `/api/edit-sessions`                | POST       | [route](../src/app/api/edit-sessions/route.ts)                |
| `/api/email/feedback`               | POST       | [route](../src/app/api/email/feedback/route.ts)               |
| `/api/email/preferences`            | GET, POST  | [route](../src/app/api/email/preferences/route.ts)            |
| `/api/email/unsubscribe`            | POST       | [route](../src/app/api/email/unsubscribe/route.ts)            |
| `/api/email/verification`           | POST       | [route](../src/app/api/email/verification/route.ts)           |
| `/api/email/verify`                 | POST       | [route](../src/app/api/email/verify/route.ts)                 |
| `/api/internal/repair`              | GET, POST  | [route](../src/app/api/internal/repair/route.ts)              |
| `/api/invitations/redeem`           | POST       | [route](../src/app/api/invitations/redeem/route.ts)           |
| `/api/invitations`                  | GET        | [route](../src/app/api/invitations/route.ts)                  |
| `/api/issues/[number]/close`        | POST       | [route](../src/app/api/issues/[number]/close/route.ts)        |
| `/api/issues/[number]/comments`     | GET, POST  | [route](../src/app/api/issues/[number]/comments/route.ts)     |
| `/api/issues/[number]`              | GET        | [route](../src/app/api/issues/[number]/route.ts)              |
| `/api/issues`                       | GET        | [route](../src/app/api/issues/route.ts)                       |
| `/api/map/head`                     | GET        | [route](../src/app/api/map/head/route.ts)                     |
| `/api/map`                          | GET        | [route](../src/app/api/map/route.ts)                          |
| `/api/mentions`                     | GET        | [route](../src/app/api/mentions/route.ts)                     |
| `/api/notifications`                | GET, POST  | [route](../src/app/api/notifications/route.ts)                |
| `/api/operations/[id]/revise`       | POST       | [route](../src/app/api/operations/[id]/revise/route.ts)       |
| `/api/operations/[id]`              | GET        | [route](../src/app/api/operations/[id]/route.ts)              |
| `/api/requests`                     | POST       | [route](../src/app/api/requests/route.ts)                     |
| `/api/subscriptions`                | POST       | [route](../src/app/api/subscriptions/route.ts)                |
| `/api/updates/[id]`                 | DELETE     | [route](../src/app/api/updates/[id]/route.ts)                 |
| `/api/updates`                      | GET, POST  | [route](../src/app/api/updates/route.ts)                      |
| `/api/uploads/complete`             | POST       | [route](../src/app/api/uploads/complete/route.ts)             |
| `/api/uploads/reserve`              | POST       | [route](../src/app/api/uploads/reserve/route.ts)              |
| `/api/uploads/token`                | POST       | [route](../src/app/api/uploads/token/route.ts)                |
| `/api/webhooks/github`              | POST       | [route](../src/app/api/webhooks/github/route.ts)              |
