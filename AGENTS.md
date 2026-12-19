# Contributor guidance

## Purpose

CKOCC is a Minecraft SMP server. Its Ministry of Railways has built metro systems since 2024. This website centralizes requests, line updates, discussion, and maintenance that became difficult to coordinate in a growing group chat. Keep player participation simple and administrator review explicit.

## Documentation ownership

- `README.md` is for visitors: project introduction and user-facing features only.
- [`docs/index.md`](docs/index.md) indexes dedicated feature/module documentation. Document current behavior, why the design exists, operating constraints, and actual dated test evidence. Distinguish source inspection, local tests, provider acceptance, and deployment; scan affected documentation after changing a feature.
- `specs/` holds pre-implementation delivery specs, one independently accepted delivery per file. Follow the explicitly invoked planning skill: preserve original intent, define locked/temporary/proposed decisions and their authority, and include boundaries, milestones, acceptance/resources, and documentation handoff. Discuss unresolved design before writing a spec.
- Specs remain static during implementation. Record implementation findings and permitted temporary/proposed refinements in feature documentation; changes to locked decisions require explicit user agreement. After required acceptance, preserve purpose/decisions/evidence in documentation, remove the completed spec, and update references. Keep incomplete specs until acceptance is complete.
- `DEPLOYMENT_TESTING.md` contains concise operator instructions: what to do, how, and why. Keep feature explanations in `docs/` and environment names/defaults aligned with `.env.example`.
- Keep this file short and always applicable; link detailed guidance instead of duplicating it. README files contain introductions and essential entry points, not implementation documentation or plans.

The owner confirmed on 2026-10-21 that the current repository was the latest deployed version. Preserve dated evidence without treating that deployment baseline as proof of every hosted acceptance scenario.

## Implementation constraints

- Collaborator/admin accounts are administrator-invited or explicitly promoted; public registration is limited to email-verified subscribers. No public bootstrap. Enforce active account, role, and required fresh authentication on the server, including queued mutations and uploads.
- Signed-in in-game names come from the account, are visibly disabled in forms, and cannot be overridden through APIs. Protect collaborator/admin names from guest/subscriber impersonation; subscriber names remain unverified and do not reserve names against guests. Website attribution does not prove Minecraft identity ownership.
- Preserve public participation controls and consistent replies/mentions for both comments and general thoughts. Keep chronological paginated comments. Line numbers are strings; English station names/line identifiers are optional; dimensions are free text defaulting to `overworld`.
- Preserve original RMP JSON/PNG bytes and commit them with the manifest atomically at the three fixed map paths. Record edit bases, reject stale changes, and require human reconciliation/review; never relabel an unknown export as current or automatically merge whole map documents.
- Keep required trusted map validation and branch freshness effective without runtime-bot bypass. Runtime credentials must not gain Workflows/Administration access. Publishing follows approved default-branch state and preserves the last good map on failure.
- Persist intent/outbox/checkpoints around external writes. Reconcile uncertain responses before another write; preserve `outcome_unknown` when evidence is inconclusive. Email suppression and uncertainty must not be cleared by automatic retry or preference changes.
- Applied migrations are immutable: add a new migration. Use a direct connection for migration locks. Inbox markers/payloads and email persistence have different roles; consult [architecture](docs/architecture.md) and [notifications](docs/notifications.md) before changing the data model.
- Keep development/test/preview resources separate from production writes. Never commit/log environment secrets, keys, receipt/invite/reset tokens, private storage URLs, or raw IPs. Use narrow credentials and safe operation IDs for diagnosis.

## Verification

Use checks proportionate to the change and record their actual limits. For runtime work, use [the testing procedures](DEPLOYMENT_TESTING.md#testing): unit/browser checks, typecheck/build, and relevant integration/provider acceptance. Mocks and compilation cannot prove hosted behavior; visual claims require actual UI inspection. Run `git diff --check` after edits. Documentation-only changes need link/command/source consistency checks, not provider writes or migrations.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
