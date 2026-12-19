# Map publication and synchronization

The public map changes only after approved default-branch content has been validated and its images are available. A final head check and last-good pointer prevent stale or failed background work from replacing the visible map; durable repair recovers missed launches.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                                                    | What it establishes                                                        |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [src/server/maps/publication.ts](../src/server/maps/publication.ts)       | Current-head synchronization, atomic pointer/events and PR reconciliation. |
| [src/server/storage/staging.ts](../src/server/storage/staging.ts)         | Immutable public original and overview images.                             |
| [src/server/operations/handlers.ts](../src/server/operations/handlers.ts) | Webhook validation, read-triggered sync and repair.                        |
| [src/server/operations/outbox.ts](../src/server/operations/outbox.ts)     | Durable workflow launch recovery.                                          |
| [src/server/security/index.ts](../src/server/security/index.ts)           | Expired-record pruning.                                                    |
| [vercel.json](../vercel.json)                                             | Daily repair schedule at 04:23 UTC.                                        |
| [tests/map-publication.test.ts](../tests/map-publication.test.ts)         | Publication regression cases.                                              |

## Publication, synchronization, and recovery

### Current behavior

Signed GitHub webhooks for Push, Pull request, Issues, and Issue comment events validate raw-body HMAC and configured repository/installation, deduplicate delivery IDs, persist work, and reconcile current state. Never trust event arrival order as publication order.

Publication reads all three files at one default-branch commit, validates them, and writes immutable public original/overview PNGs. A per-repository lock and final branch recheck prevent older work overwriting newer publication. The database current pointer changes only when assets are ready. Failures preserve the last good map and distinguish merged/publication-pending from published; publication retries do not merge again. An approved rollback is another normal validated publication.

Before first publication, the viewer shows the approved bootstrap reference snapshot. The initial display uses a bounded overview (up to 2,400 × 2,400); the original remains separately available. Deep zoom currently enlarges the overview. Source download is authorized and commit-pinned; public image delivery uses CDN URLs, not a large function response.

Issue caches and read-triggered reconciliation reduce stale state without blocking map metadata/saved history on background work. Without public Blob configuration, refresh can inspect PR status but skips publication. Outbox/repair recovers missed launches and performs cleanup. Expired rate/session/verification records are removed; expired invitations have a 30-day grace period, and account audit records older than 180 days are removed except persistent inbox read markers. Normal jobs launch immediately; `vercel.json` schedules repair at 04:23 UTC daily. Manual admin retry/sync can recover sooner.

### Recorded implementation and deployment history

**Implemented and deployed.** Last-good publication, immutable originals/overviews, bootstrap fallback, webhook ingestion, daily repair, and admin recovery are present. Image tiling remains a future enhancement if visual review establishes a need for sharper in-viewer deep zoom.

### Historical testing evidence and remaining acceptance

On 2026-10-06, a real Workflow initial-publication failure exposed incorrect Blob-not-found detection. Switching to the SDK error class fixed it; Workflow retry stored the test publication and its overview returned HTTP 200. The [2026-10-10 merge/rollback record](github-operations.md#historical-testing-evidence-and-remaining-acceptance) covered publication recovery at worker level. Unit tests cover publication/map actions. Repeat acceptance includes duplicate/missed/out-of-order webhooks, concurrent edits, unmerged PR closure, preserved last-good image, and authenticated repair; hosted dispatch evidence is separate.
