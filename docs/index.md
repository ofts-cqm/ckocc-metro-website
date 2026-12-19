# Maintainer documentation

CKOCC Metro centralizes player requests, line discussion, reviewed map updates, and maintenance that became difficult to coordinate in group chat. These documents describe the implementation and the reasons behind its choices. The visitor-facing project introduction remains in the root README.

## Feature and module documentation

| Document                                                      | What it covers                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [Architecture and persistence](architecture.md)               | Ownership of GitHub/PostgreSQL state, runtime services, migrations, local database, and current boundaries.  |
| [Interface, localization, and gallery](interface.md)          | Ministry identity, light/dark themes, language selection, draft preservation, and static screenshot gallery. |
| [Accounts, roles, and deletion](accounts.md)                  | Sessions, invitations, subscribers, public-write controls, role changes, and permanent account deletion.     |
| [Requests and discussions](discussions.md)                    | General thoughts, structured line requests, replies, mentions, and trusted image attribution.                |
| [Discussion image attachments](discussion-attachments.md)     | Signed-in image composition, validation, quotas, durable publication, moderation, and provider evidence.     |
| [Map editing, uploads, and recovery](map-editing.md)          | RMP formats, approved edit bases, private staging, quotas, and failed-update recovery.                       |
| [GitHub operations and review](github-operations.md)          | Durable writes, merge/rollback, maintenance catch-up, close/edit/delete, and reconciliation.                 |
| [Map repository validation and setup](map-repository.md)      | Trusted validation template, repository permissions, installation, and manual rollback.                      |
| [Map publication and synchronization](publication.md)         | Last-good image publication, webhooks, current-map pointer, caches, and repair.                              |
| [Website inbox and email](notifications.md)                   | Derived inbox/read markers, consent, map/discussion mail, daily quotas, SES/SNS, suppression, and recovery.  |
| [API reference](api.md)                                       | Route surfaces, authorization boundaries, payload sources, and error behavior.                               |
| [Deployment and testing procedures](../DEPLOYMENT_TESTING.md) | Environment configuration, operator commands, acceptance procedures, and maintenance.                        |

## Active delivery specifications

No active delivery specifications. Discussion image attachments completed local and authorized isolated-provider acceptance on 2026-12-18; current behavior and evidence are in the feature document above. Hosted deployment smoke checks remain an operator step.

Implementation documentation lives here; intended new deliveries live in `specs/`. A spec defines locked, temporary, and proposed decisions, remains static during implementation, and is removed only after its delivery and required acceptance are complete. The feature document then preserves current behavior, original purpose, final decisions and their rationale, and actual evidence. Unresolved hosted acceptance stays explicitly recorded; normalization does not turn it into a passing result or an invented new delivery.

## Source comparison and evidence scope

On 2026-12-18 the combined legacy specification was compared with current routes, schemas, services, migrations, UI components, tests, scripts, and the map validation template. Its implemented behavior and historical evidence were moved into the feature documents above; the attachment plan became a standalone spec, subsequently retired after implementation and local/provider acceptance. Each feature document links the relevant implementation and verification entry points. This was a source/documentation comparison, not a fresh execution of the application or historical tests.

The owner confirmed deployment on 2026-10-21. Later records explicitly describe local changes, so that confirmation cannot establish the current deployment. Historical results retain their dates, environments, failures and limitations. Current hosted credentials, database migrations, rulesets, provider configuration, runtime capacity, and live behavior were not inspected in this pass.

### Corrections from the comparison

| Legacy statement or ambiguity                                                           | Current source and documentation treatment                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map-head API available to any active account.                                           | [`getMapHead`](../src/server/operations/handlers.ts) calls `requireCollaborator`; the API reference now says collaborator/admin.                                                                                                 |
| Mentions and inbox combined under one access description.                               | [Mention suggestions](../src/app/api/mentions/route.ts) allow an optional session; [inbox access](../src/app/api/notifications/route.ts) requires collaborator/admin. Documented separately.                                     |
| Administrator in-place PR editing listed as future work despite an implemented section. | [`beginUpdateEdit`](../src/server/operations/manage-updates.ts) and [`processEditUpdate`](../src/server/operations/edit-update.ts) implement it. Removed from the undelivered list; original live-acceptance limitations remain. |
| Blanket deployed labels applied to tables including later local features.               | Current source presence and dated deployment history are separate. No current deployment claim is inferred from a source file or old confirmation.                                                                               |
| Final daily-limit email described as always linking to the inbox.                       | [Email templates](../src/server/email/templates.ts) choose an inbox link for discussion mail and a home/map link for map mail. Updated the current behavior.                                                                     |
| Every 429 described as a rate limit with retry information.                             | [Staging](../src/server/storage/staging.ts) also returns a storage-quota 429 without a retry time. The API reference distinguishes it.                                                                                           |
| Public participation controls could be read as guest-only.                              | [Request/comment handlers](../src/server/operations/handlers.ts) invoke the public-write controls for all roles; only guest/subscriber selected mentions use the extra daily mention allowance. Made explicit.                   |
| Image plan mixed into implemented behavior.                                             | The planning pass separated image requirements from existing behavior. The completed feature is now documented in discussion attachments, with runtime limits and dated acceptance evidence.                                     |
| Validation template installation could be read as completed pinning.                    | The [checked-in workflow](../data-repository-template/.github/workflows/validate-map.yml) uses `actions/checkout@v7` tags. Pinning is retained as an installation task; deployed pinning was not checked.                        |

### Verification of this documentation change

The documentation checks passed across 16 Markdown files: 180 local links/anchors, source/script references, all 46 API route modules and their exported methods, 13 operator npm commands, and preservation of all 14 legacy testing sections (apart from relocated cross-references and formatting). Obsolete specification references were removed. Markdown formatting and `git diff --check` passed. Runtime tests, migrations, provider writes, deployment, and visual UI acceptance are not part of this documentation-only change. Historical unresolved browser/provider checks remain in their feature documents and operator acceptance procedures.
