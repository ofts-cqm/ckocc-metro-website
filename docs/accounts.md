# Accounts, roles, and deletion

Public participation stays simple while privileged map/account changes require explicitly granted roles. Mailbox verification enables subscriptions without claiming Minecraft identity ownership. Permanent deletion removes login access while preserving shared contributions and unresolved delivery evidence.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                                                                                    | What it establishes                                             |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [src/server/auth/authorize.ts](../src/server/auth/authorize.ts)                                           | Active database-backed role and fresh-admin checks.             |
| [src/server/auth/config.ts](../src/server/auth/config.ts)                                                 | Restricted signup, session lifetime and credential-bound login. |
| [src/server/auth/invitations.ts](../src/server/auth/invitations.ts)                                       | Privileged invitations and subscriber-only public activation.   |
| [src/app/api/subscriptions/route.ts](../src/app/api/subscriptions/route.ts)                               | Challenge, limits and explicit invitation delivery outcomes.    |
| [src/app/api/admin/accounts/[id]/[action]/route.ts](../src/app/api/admin/accounts/[id]/[action]/route.ts) | Role changes, last-admin guards and deletion confirmation.      |
| [src/server/auth/delete-account.ts](../src/server/auth/delete-account.ts)                                 | Busy-state rejection and detached historical records.           |
| [src/server/security/index.ts](../src/server/security/index.ts)                                           | Origin/challenge checks and persistent rate limits.             |
| [tests/account-deletion.test.ts](../tests/account-deletion.test.ts)                                       | Deletion regression cases.                                      |
| [scripts/test-subscribers.ts](../scripts/test-subscribers.ts)                                             | Isolated subscriber/account acceptance.                         |

## Accounts, authorization, and abuse controls

### Current behavior

Accounts use email/password login plus an in-game display name. Administrators create privileged invitations and reset links; public registration is restricted to email-verified subscribers. Public bootstrap remains disabled. Invitation secrets are single-use, email/role-bound, hashed in storage, and expire after 24 hours; reset links expire after one hour. Bootstrap is an interactive operator command and refuses if an administrator already exists.

Passwords contain 8–128 characters, including spaces, and are never trimmed or logged. Argon2id uses independent salts with a baseline of 19 MiB, two iterations, parallelism one, and login rehashing when parameters change. Better Auth manages seven-day sessions with 15-minute freshness for administrative mutations. HTTPS cookies are secure, HttpOnly, and SameSite; state-changing browser requests require the configured origin. Disabling accounts and resetting passwords revoke sessions; authorization rechecks active profile and role, including queued work and upload access.

Map-update fresh-authentication prompts return the user to the localized Updates page after sign-in. Submission-form prompts and actions in **My updates** target `#my-updates`; actions in **Updates from others** target `#other-updates`. The page scrolls to the section after the draft and history load, below the sticky header. These are fixed, allowlisted login destinations; existing ordinary login, administrator, settings, and notification destinations retain their behavior. Signing in does not automatically replay a rejected action; the user reviews and retries it.

| Actor                    | Capabilities                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Visitor                  | Read the approved map/eligible discussions and submit protected requests/comments.                                                                                                                                             |
| Subscriber               | Visitor capabilities with the same public-write controls, account-fixed unverified name, email settings and optional map-update emails. No mention-target eligibility, website inbox, discussion emails or collaborator tools. |
| Active collaborator      | Visitor capabilities, close public requests, download source, create edit sessions/uploads/PR submissions, view own operations, delete own inactive updates.                                                                   |
| Website administrator    | Collaborator capabilities, invitations/accounts, public-write pause, diagnostics/retry/sync, review/merge/close, edit any open update PR, recover others' failed updates, delete inactive updates, and rollback controls.      |
| Repository administrator | Repository rules, validation installation, direct GitHub review/moderation and merges.                                                                                                                                         |

Signed-in submissions use the profile's in-game name in both UI and API. The field is visibly disabled. Guests and subscribers cannot impersonate collaborator/admin names. Subscriber names do not reserve names against guests. Comment `nameVerification` is computed at read time from persisted submission-time role attribution, including supported legacy recovery; promotion does not verify old subscriber comments and demotion does not remove trust from earlier privileged comments; it is not a database column and does not verify Minecraft identity ownership.

Turnstile verification checks hostname/action for public submissions; retries of accepted operations do not replay a consumed challenge. Persistent rate limits use atomic fixed windows and keyed IP digests. Production trusts only Vercel's overwritten IP header when both `VERCEL=1` and `TRUST_PROXY=vercel`; unsupported production proxy configuration fails closed. Development uses one shared IP bucket.

| Limit                               | Default                                    |
| ----------------------------------- | ------------------------------------------ |
| New requests per IP                 | 3/hour, 10/day                             |
| New comments per IP                 | 10/hour, 30/day                            |
| Selected guest mentions per IP      | 3/day                                      |
| Login                               | 5/account-IP pair and 30/IP per 15 minutes |
| Public writes globally              | 60/hour                                    |
| Update submissions per collaborator | 5/hour                                     |

Request/comment and guest-mention limits are configurable positive integers; invalid values fall back to defaults. `DISABLE_RATE_LIMITS=true` works only in development/test. It does not bypass authentication, Turnstile, or the public-write pause. Protect submitted text and GitHub Markdown: escape untrusted content, neutralize unintended mentions/closing directives, restrict public issue eligibility, and do not render raw HTML or arbitrary tracking images. Logs exclude credentials, raw IPs, private URLs, and token links.

### Recorded implementation and deployment history

**Implemented and deployed.** The eight-character minimum supersedes the original twelve-character proposal. Website administrator confirmation now supports merging in addition to direct GitHub review. No migration was introduced for computed name verification.

**2026-10-22 reauthentication return navigation:** Implemented locally; not deployed. Map-update prompts use a section-scoped destination, including errors displayed by nested operation progress. Authentication requirements remain enforced by the existing server handlers.

### Historical testing evidence and remaining acceptance

**2026-10-22 reauthentication return navigation:** All 38 focused mocked browser cases passed across focused runs: create/merge/close returns in all three locales, draft preservation, delayed authentication/history loading, no automatic mutation replay, existing login destinations, administrator fallback, and existing invitation/map-action/update-management behavior. Desktop and mobile return-section screenshots were inspected. The 19 unit-test files, typecheck, production build, formatting, and `git diff --check` passed. These are local UI checks; no hosted authentication or GitHub writes were exercised.

Existing unit/browser coverage includes password primitives, bootstrap errors, invitation/settings flows, collaborator restrictions, and account-name enforcement. The 2026-10-06 record established focused login/service connectivity, not a full account acceptance pass. Repeatable acceptance must include invite/reset races, disabled-session and upload revocation, role/public-signup bypass rejection, distinct salted hashes, real challenge success/rejection, and production cookie/origin behavior; see the operator guide. Later 2026-10-21 suite results appear in the [email documentation](notifications.md#email-notifications) and do not establish every hosted scenario.

## Subscriber registration and role management

### Current behavior

The main page under the map and the login page expose **Subscribe to map updates**, localized in all three languages. Both entry points use a pale-green callout, a solid primary button and a localized invitation: “See the network grow. Follow our progress with map updates delivered to your inbox.” The callout wraps on narrow screens. Guests enter their email and display name and complete the public request challenge. The form explicitly records the intended subscription; there is no generic public privileged-account signup. Signed-in users manage their subscription through email settings.

The public endpoint assigns only `subscriber`, uses same-origin and public-write protection plus address/global limits, and reports explicit email/name conflicts after those checks pass. An existing email directs the visitor to sign in; only collaborator/admin names are protected, so subscriber-only names remain available. Existing accounts cannot create another account. A matching pending subscriber invitation reuses the same delivery record; a pending invitation with different details is reported explicitly without replacement. Pending invitations expire after 24 hours; resubmission during that window does not regenerate a token. The request attempts only its own durable invitation delivery and shows “Invitation sent” only after provider acceptance and its message ID are persisted. Queued/in-progress delivery, definite send failure (including suppression or provider rejection), and uncertain outcomes have distinct localized messages; timeout/network failure never means success. Provider acceptance is not proof of inbox delivery. Durable delivery preserves suppression and uncertain-send outcomes without automatic duplicate sends. A link GET does not activate an account. Successful single-use redemption sets a password, creates a verified subscriber, records map consent, and attempts automatic sign-in; if session creation fails, the account remains usable through ordinary email/password login. Administrator-issued invitations retain their existing unverified-address semantics.

Email verification is separate from name trust. Subscriber submissions use the account name but remain unverified. They retain guest public-write and mention quotas. Protected-name conflicts prevent subscription activation or promotion. The role-change form accepts an optional corrected display name, validated and applied atomically with the role; historical submissions retain their original names and trust. Administrators select a target role (`subscriber`, `collaborator`, `admin`) in a dropdown, explicitly save and confirm; the server requires fresh authentication, audits the change, and revokes affected sessions. The last active administrator cannot be demoted; self-demotion is permitted when another active administrator remains. Role changes preserve map consent and email verification and never silently enable discussion mail. A demoted subscriber with an unverified address must verify it before subscriber features; verification access remains available.

### Recorded implementation and deployment history

**2026-10-31: Implemented locally; not deployed.** Migrations 005/006 are required before running the new account/email paths. Subscription entry points, activation, role-aware navigation/settings and administrator role selection are implemented. No production migrations or provider writes have been performed for this change.

### Historical testing evidence and remaining acceptance

**2026-10-31:** All 202 unit tests passed. Checks also passed: typecheck and production build (including the publication-email workflow), and isolated PostgreSQL account/job/quota acceptance scripts updated to include migrations 005/006. `scripts/test-subscribers.ts` applied all migrations in a disposable local schema and verified concurrent invitation issuance/redemption, verified activation and consent, pre-subscription publication exclusion, recipient deduplication, discussion-email exclusion and map opt-out. These checks sent no external emails. All eight subscriber browser scenarios passed: localized entry points, consent/challenge submission, activation and restricted navigation, independent email preferences, unverified settings recovery, and administrator cancellation/name correction/promotion/self-demotion. Across the broader browser suite and focused reruns, 81 of 82 scenarios passed; the existing map-check polling-after-expansion test in `tests/browser/map-actions.spec.ts` still timed out on a focused rerun. Its cause remains unresolved, so this is not a clean full-browser pass. Desktop/mobile homepage, login, subscription/settings and corrected administrator-role screenshots were inspected. Final production build, typecheck and `git diff --check` passed. Real SES delivery, hosted authentication/Workflow dispatch, and production migration/deployment acceptance remain unverified.

**2026-10-31 callout emphasis:** Added the localized progress invitation, pale-green panel and solid primary subscription button on the homepage and login page. All three localized entry-point browser checks, typecheck and `git diff --check` passed. Desktop homepage/login and narrow mobile homepage screenshots were inspected; the checked layouts had no horizontal overflow. Browser checks mocked APIs; no subscription delivery or deployment was performed for this presentation-only change.

**2026-10-31 explicit subscription feedback:** Existing-email and protected-name conflicts now produce explicit form errors after input/challenge/rate checks; matching pending invitations reuse their delivery record. The request sends only its own invitation and confirms success only after recording provider acceptance. Pending, rejected/suppressed, and uncertain sends are distinct; repeated requests do not resend submitted or uncertain invitations. All 219 unit tests, all 11 subscriber browser scenarios across focused runs, typecheck, production build and `git diff --check` passed. The isolated PostgreSQL subscriber script also exercised actual targeted-claim/status SQL, provider-receipt persistence, and uncertain-send reuse with a mocked SES client. Mobile existing-email, uncertain-send and confirmed-send screenshots were inspected. No external emails, deployment or new schema changes were performed; real provider acceptance and inbox placement remain unverified.

## Permanent account deletion

### Current behavior

Administrators can choose **Delete permanently** on another account's card. Confirmation names the account and email and explains that login, sessions and email settings are removed while shared contributions and delivery evidence remain. The same-origin API requires fresh administrator authentication and a confirmation bound to the target account ID, then rechecks the administrator inside the identity transaction. Self-deletion and deletion of the last active administrator are rejected. Repeating deletion of the same missing ID is harmless and cannot delete a later replacement account.

Deletion removes the user, credentials, profile, sessions, preferences and scoped tokens. It revokes invitations for the account/email, cancels safe queued work and pending mail, and expires edit/upload access. Live operation leases, open review/publication work, unresolved external writes and currently sending email block deletion until completion or reconciliation. Existing completed requests, comments, map history, staged-object metadata, audits, email delivery/uncertainty records and quota reservations remain detached from the deleted account. Historical contribution names and submission-time verification do not change, and historical event timestamps are not advanced. Detached operations cannot be retried or processed as anonymous writes; detached mail cannot send. Cleanup retains its existing responsibility for staged objects; deletion itself makes no GitHub, storage or email-provider writes.

The email can register a fresh account with a new ID, verification and consent; old sessions, activation/reset/verification/unsubscribe links cannot control that replacement. Address suppression and registration abuse limits are preserved: deletion is not a reset for bounces, complaints, uncertain delivery or rate limits. This is permanent account removal, not erasure of shared contributions or operational evidence.

### Recorded implementation and deployment history

**2026-10-31: Implemented locally; not deployed.** Migration 007 changes historical foreign keys to detach rather than cascade/delete or block account removal. Apply it with the full migration runner before using the delete action. No application/production accounts have been deleted. After a reported deletion HTTP 500, migrations 005–007 were applied to the confirmed local `ckocc_metro_dev` database on 2026-10-31; the production database was not changed.

### Historical testing evidence and remaining acceptance

Local isolated-schema acceptance applied migrations 001–007 and verified deletion with completed/queued contributions, upload metadata and uncertain email history; preserved suppression/quota evidence and event timestamps; session/credential removal; rejection of unresolved work; harmless repeated deletion; and fresh registration using the same email with a different user ID. Old reset and unsubscribe links were rejected. Email account/job/quota acceptance scripts also passed with migration 007 and mocked provider sends. The full unit suite passed (233 tests), including deleted-account worker/email rejection. The focused subscriber browser suite passed (14 scenarios), including deletion confirmation/cancellation, self-deletion controls and busy-state handling in all three locales. The mobile account-list screenshot was visually inspected without overflow. Typecheck, production build, focused formatting checks and `git diff --check` passed. Browser APIs were mocked; database acceptance used disposable local schemas and mocked providers. Follow-up on 2026-10-31: the configured local application database had only migrations 001–004, leaving the subscriber tables and deletion foreign keys missing. Applied 005–007 and confirmed zero pending migrations; repeated isolated-schema deletion/email-reuse acceptance passed with zero external sends. The user's account deletion was not replayed. Hosted deletion and real-provider behavior remain unverified.
