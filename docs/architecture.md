# Architecture and persistence

GitHub owns shared map/discussion history while PostgreSQL owns accounts and durable work. This separation keeps map contributions reviewable without placing application credentials or executable website code in the map repository.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                        | What it establishes                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [package.json](../package.json)               | Runtime dependencies and available checks.                                                                     |
| [migrations](../migrations)                   | Ten additive migrations covering accounts, pipeline, email, subscribers, deletion, and discussion attachments. |
| [scripts/migrate.ts](../scripts/migrate.ts)   | Direct-connection migration lock and separate email-only target.                                               |
| [scripts/local-db.ts](../scripts/local-db.ts) | Persistent local database and port 5433 default.                                                               |

## Architecture and persistence

### Current behavior

Next.js and TypeScript run on the Node.js runtime on Vercel. PostgreSQL stores Better Auth accounts/sessions, profiles, permissions, edit sessions, durable operations/outboxes, rate counters, publication metadata, discussion attachment ownership/accounting/checkpoints, and email state. Octokit accesses GitHub; Vercel Blob stores staged and published images; Vercel Workflows runs durable operations. Versions are pinned through `package-lock.json`.

GitHub is authoritative for map history, issue/comment bodies, and PR status. PostgreSQL is authoritative for website accounts and workflow state. Keep website source and map data in separate repositories; map changes must not execute website code or receive application secrets. No mutable application state depends on a serverless filesystem or an in-memory counter.

```mermaid
flowchart LR
  P[Players and collaborators] --> W[Next.js website and API]
  P -->|Scoped direct uploads| S[Private Blob staging]
  W --> D[(PostgreSQL)]
  W --> J[Vercel Workflows]
  J --> S
  J --> G[GitHub map repository]
  A[Administrator review] --> W
  A --> G
  G -->|Signed webhook| W
  J --> B[Public Blob maps and discussion images]
  P --> B
  J --> E[Amazon SES]
  E --> N[SNS feedback]
  N --> W
```

| Migration                     | Responsibility                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `001_accounts.sql`            | Auth tables, profiles, invitations/resets, rate limits, settings, account audit.                            |
| `002_pipeline.sql`            | Edit sessions, uploads, operations, outbox, publications, webhook deliveries, GitHub cache, pipeline audit. |
| `003_email_notifications.sql` | Preferences, verification/unsubscribe tokens, email jobs/outbox, feedback, suppressions, launch cutoff.     |
| `004_email_daily_limit.sql`   | Durable per-account daily reservations and pending-job content enrichment.                                  |
| `005_subscriber_accounts.sql` | Subscriber roles, activation invitations and durable invitation delivery.                                   |
| `006_map_subscriptions.sql`   | Map subscription consent, publication events and recipient job identity.                                    |
| `007_account_deletion.sql`    | Detachable historical ownership and email evidence for permanent account deletion.                          |

Discussion attachment migrations add `008_discussion_attachments.sql` (ownership, draft/readiness, accounting and lifecycle), `009_attachment_publication_checkpoints.sql` (separate original/preview write intent), and `010_attachment_camo_cleanup.sql` (persisted GitHub proxy URLs and repair of earlier deleted records). Each object needs its own checkpoint so recovery can distinguish a never-attempted preview from an uncertain original write. Durable removal remains charged until public Blob URLs and GitHub image proxies return 404; this prevents a completed database deletion from hiding cached publication. See [attachment lifecycle](discussion-attachments.md).

Migrations record SHA-256 checksums and use a session advisory lock spanning transactions, requiring a direct database connection. Applied files are immutable. The email-only production command checks baseline 001/002 and all four checksums before applying only 003/004; it never falls back to the app database URL. Each migration commits separately, so a rerun resumes after the last successful one. HTTP requests never create schema.

| Code area                                                                             | Responsibility                                                                                      |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `src/app`, `src/components`, `src/lib/i18n`                                           | Routes, public/collaborator/admin interfaces, locale catalogs.                                      |
| `src/lib/contracts.ts`, `src/lib/schemas.ts`                                          | Shared types and authoritative input validation.                                                    |
| `src/server/auth`, `src/server/security`, `src/server/db`                             | Accounts, authorization, abuse controls, persistence.                                               |
| `src/server/github`, `src/server/maps`, `src/server/storage`, `src/server/operations` | GitHub integration, file validation, staging, idempotent operations, publication.                   |
| `src/server/attachments`                                                              | Discussion image validation, independent quotas, private staging, publication and removal recovery. |
| `src/server/email`, `src/workflows`                                                   | Email delivery/feedback and durable workflow entry points.                                          |
| `migrations`, `scripts`, `tests`, `public/maps`                                       | Schema, operator/acceptance tools, tests, approved bootstrap map.                                   |

### Recorded implementation and deployment history

**Implemented and deployed.** The local PostgreSQL helper provides persistent loopback-only development storage, a non-superuser application role, and a private peer-authenticated administrator socket. Its files live under ignored `.local/postgres/`; it starts manually after reboot. Database backups must include account and operation state; GitHub cannot restore these.

### Historical testing evidence and remaining acceptance

The 2026-10-06 local database setup verified migration hashes, the then-current 18 tables, role permissions, UTF-8, loopback listening, advisory locks, and write/read/rollback. That table count predates email migrations. Later email validation is recorded in [email documentation](notifications.md#email-notifications). `scripts/test-email-migrations.ts` exercises the production migration command against isolated local schemas, including target isolation and prerequisite/checksum guards; its existence alone is not a recorded passing run.

## Current boundaries

The website uses external RMP editing and human reconciliation. Embedded map editing, automatic JSON document merging/rendering, route planning, a normalized station search database, Minecraft identity proof, and map tiling are not delivered features. The old list also mentioned shared invitation codes or a moderation queue as possibilities; neither is an agreed delivery. Administrator in-place PR editing is already implemented and is documented under [GitHub operations](github-operations.md). New work belongs in a separate delivery spec after design agreement.

## Provider references

These links provide background for the existing integration contracts; service-console setup is in the operator guide.

- [GitHub installation authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app), [merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request), and [repository rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).
- [RMP save format](https://github.com/railmapgen/rmp/blob/main/src/util/save.ts), [Blob direct uploads](https://vercel.com/docs/vercel-blob/client-upload), and [Vercel Workflows](https://vercel.com/docs/workflows).
- [SES credentials](https://docs.aws.amazon.com/ses/latest/dg/send-email-concepts-credentials.html), [SDK credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials.html), [DKIM identities](https://docs.aws.amazon.com/ses/latest/dg/creating-identities.html), [MAIL FROM](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html), and [DMARC](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dmarc.html).
- [SES SNS configuration](https://docs.aws.amazon.com/ses/latest/dg/configure-sns-notifications.html), [feedback payloads](https://docs.aws.amazon.com/ses/latest/dg/notification-contents.html), [SNS signatures](https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html), [suppression](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list.html), [simulator](https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html), and [production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html).
