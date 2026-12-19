# Website inbox and email

The website inbox is derived from completed operations, while external email needs its own consent, quota, delivery and feedback state. Keeping those responsibilities separate preserves inbox history when mail is suppressed or uncertain and prevents automatic duplicate sends after ambiguous provider responses.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                                                                      | What it establishes                                                   |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [src/server/operations/notifications.ts](../src/server/operations/notifications.ts)         | Role-filtered inbox predicates and audit read markers.                |
| [src/server/email/accounts.ts](../src/server/email/accounts.ts)                             | Separate discussion/map consent and verification/address changes.     |
| [src/server/email/jobs.ts](../src/server/email/jobs.ts)                                     | Delivery checks, publication recipient batching, leases and recovery. |
| [src/server/email/quota.ts](../src/server/email/quota.ts)                                   | Default five-per-UTC-day persistent reservations.                     |
| [src/server/email/templates.ts](../src/server/email/templates.ts)                           | Localized content and category-specific final-email links.            |
| [src/server/email/feedback.ts](../src/server/email/feedback.ts)                             | SNS envelope validation and suppression.                              |
| [src/server/email/subscriber-invitations.ts](../src/server/email/subscriber-invitations.ts) | Durable subscriber invitation delivery.                               |
| [src/workflows/map-emails.ts](../src/workflows/map-emails.ts)                               | Publication email drain workflow.                                     |
| [tests/map-publication-email.test.ts](../tests/map-publication-email.test.ts)               | Map event/recipient regression cases.                                 |
| [scripts/test-email-jobs.ts](../scripts/test-email-jobs.ts)                                 | Isolated email delivery acceptance.                                   |

## Website inbox

### Current behavior

Successful operations are durable inbox events; notifications are derived from `metro_operations`, and read-through markers are `notifications.viewed` entries in `metro_audit`. There is no independently editable website notification-delivery table. Active collaborator/admin accounts receive relevant replies, selected mentions, and administrator line-request alerts when requested. Subscribers have no website inbox. Exclude self-notifications; reply classification takes precedence over mention for the same source/recipient. Read markers affect only website unread state.

### Recorded implementation and deployment history

**Implemented and deployed.** Inbox/replies/mentions use existing pipeline/account tables without a migration. Email persistence below is separate, and neither email suppression nor failure removes an inbox item or marks it read.

### Historical testing evidence and remaining acceptance

Discussion/mention tests cover source and recipient validation; email job tests reuse the same recipient predicates. Acceptance includes reply-plus-mention deduplication, inactive/self exclusion, administrator opt-in on line requests, and inbox read persistence across sessions.

## Email notifications

### Current behavior

One explicit discussion opt-in covers replies, mentions, and applicable administrator alerts for collaborators/admins. A separate map-update preference is available to every account role and survives role changes; subscriber activation explicitly enables it. Preferences and proof of mailbox ownership are both required. Administrator-entered addresses are initially unverified. Successful source operations enqueue one durable job per recipient using inbox predicates; failed/self/historical operations do not. Migration 003 records the launch cutoff and leaves existing users opted out; historical notifications are not backfilled.

Successful publication of a changed visible map records a durable event in the same transaction as the current-map pointer. A workflow batches recipient jobs immediately, with repair as recovery. PR creation/merge alone, failed publication and maintenance commits with unchanged map content do not notify. Duplicate publication retries produce no new event; a later rollback to older map bytes is a new visible transition. Recipient/event uniqueness prevents duplicate jobs, and consent timing excludes updates published before subscription. Map emails share the existing daily notification quota; over-limit jobs are skipped permanently without next-day replay. Unsubscribe links disable both notification categories.

Settings supports verification and password-protected address replacement. The old login address remains until the new one is verified, then sessions are revoked. Opt-out/address changes invalidate queued notifications; active account, address snapshot, verification, preference, and suppression are rechecked before sending.

Verification links expire after one hour; unsubscribe links after one year. Scoped tokens travel in URL fragments, are removed by confirmation pages, and require a confirmation POST to change state. Only token hashes are stored; a domain-separated HMAC reconstructs tokens for sending. `EMAIL_TOKEN_SECRET` can separate signing from the auth secret; changing it invalidates pending links.

Messages use one recipient, localized escaped HTML and plain text, original reply/mention text or request details, and site/preferences links. `APP_URL` supplies the exact origin and must be HTTPS in production. SDK credential-chain authentication and narrowly scoped SES sending rights stay server-side; SMTP credentials are not used. SES verifies the regional sending domain; Easy DKIM authenticates messages and can supply DMARC alignment without custom MAIL FROM. A dedicated MAIL FROM subdomain additionally supports relaxed SPF alignment and SES envelope/bounce routing. It does not replace the root domain's mailbox MX or provision a human mailbox. Reply-To directs human replies to a separately provided mailbox. The sender needs only narrowly scoped `ses:SendEmail` for the verified identity/From address; DNS, suppression-list management, and topic provisioning use separate administrative credentials. SES production access is regional and permits arbitrary recipients; sandbox validation is limited to verified recipients and simulator addresses. See the operator guide for setup.

`EMAIL_NOTIFICATIONS_PER_DAY` defaults to five per account per UTC calendar day, across categories/roles/address changes. Migration 004 durably reserves a slot before SES submission; retries reuse the same day's reservation, and failed/uncertain sends retain it. Ineligible recipients consume no slot. The last allowed email includes a localized limit notice and a category-appropriate link (website inbox for discussion mail, home/map for map-update mail); further jobs permanently skip with `daily_email_limit`, without next-day replay. Verification mail has separate abuse limits. Migration 004 also counts already submitted/uncertain notification jobs and enriches pending jobs with source content.

Workflows launch after commit, with a dedicated email outbox and repair path. `EMAIL_NOTIFICATIONS_ENABLED=false` blocks sending, including verification, but does not disable feedback. SDK retries are disabled. Confirmed preparation/throttling failures use bounded exponential backoff (up to five attempts); an expired sending lease becomes `outcome_unknown` and is never automatically resent. `submitted` means SES API acceptance, not inbox delivery. Admin diagnostics expose job/SES IDs, attempts, bounded errors, and feedback.

SES identity bounce/complaint events flow through a regional SNS Standard topic to `POST /api/email/feedback`, with raw delivery disabled. The handler bounds/parses SNS envelopes including `text/plain`, verifies signatures and the exact topic, restricts certificate/confirmation URLs, and confirms only authenticated subscriptions. No interactive login or challenge blocks SNS. Feedback and suppression commit atomically with deduplication; temporary persistence errors return retriable failures. Unknown extra fields and early/out-of-order feedback are tolerated; invalid messages cannot mutate delivery state.

| Feedback                        | Effect                                                                |
| ------------------------------- | --------------------------------------------------------------------- |
| Permanent bounce                | Suppress affected address.                                            |
| Complaint                       | Suppress affected address.                                            |
| Transient / undetermined bounce | Record for review; do not permanently suppress or immediately resend. |
| Delivery                        | Record if supplied; never clear suppression.                          |

Suppression is address-specific and independent of account preference; delayed feedback for an old address cannot suppress its replacement. Sending and suppression share an address lock; SES IDs correlate feedback even when it arrives early. Verification, preference toggling, and successful delivery never clear suppression. Recovery requires provider evidence and a reviewed operator procedure.

### Recorded implementation and deployment history

**Implemented and deployed**, including migrations 003/004, content-rich email, daily cap, verification/change-email/unsubscribe, durable jobs, signed feedback, suppression, and diagnostics. Sending still depends on the environment gate and SES regional access; deployment alone does not demonstrate real-mailbox authentication or placement. **2026-10-31 subscriber/map-email additions are local only**, require migrations 005/006, and are covered by the [subscriber implementation/testing record](accounts.md#subscriber-registration-and-role-management); the historical deployment statement does not include them.

### Historical testing evidence and remaining acceptance

The following is the retained **2026-10-21 local validation record**, not a fresh hosted test:

- Content/daily-cap update: migration 004 applied locally; 17 focused sender/template
  tests, the full unit suite, three isolated PostgreSQL acceptance scripts, 13
  browser tests, typecheck, formatting, and production build passed. Concurrent
  seven-job testing admitted five notifications, added one final-email notice,
  and skipped two. UTC rollover, retry reuse, account isolation, and login-to-inbox
  links were verified. These checks used mocked SES and sent no external email.
- Passed 109 unit tests across 15 files, 30 browser tests, isolated PostgreSQL
  account and delivery acceptance scripts, typecheck, and production build.
- Applied migration 003 to the development database. The public tunnel reached
  `/api/email/feedback` and the handler rejected malformed feedback with HTTP 400.
  Live local account/admin routes rejected unauthenticated requests.
- The initial live send was rejected with HTTP 403 `AccessDeniedException`. After
  the IAM correction, the application successfully submitted all three simulator
  messages (success, bounce, complaint) and persisted their SES message IDs.
- SNS subscription confirmation was recorded at 21:29:19 UTC. After confirmation,
  a fresh bounce simulator job (`7b6290bb-9269-47ab-a7fb-b5df4bbde8a9`) was submitted
  through the application worker. Signed permanent-bounce feedback arrived at
  21:32:07 UTC and durably suppressed the simulator address. A subsequent job
  (`3eb70b41-54fe-4ea2-b9f1-1b594730fe6a`) was skipped with `address_suppressed`
  and no SES submission. The real bounce path passed end to end.
- A fresh complaint simulator job (`eeb174c6-e2c2-4127-8f03-3dda8d6c5fe8`) was
  submitted through the application worker after confirmation. Signed complaint
  feedback arrived at 21:33:56 UTC and durably suppressed the simulator address
  with reason `complaint`. A subsequent job
  (`3df21a8b-d3ec-4de4-ac15-45e8ab1f809d`) was skipped with `address_suppressed`
  and no SES submission. Both real bounce and complaint paths passed end to end.

Remaining acceptance must distinguish simulator success from real mailbox delivery: inspect a controlled recipient's SPF/DKIM/DMARC, content and links, and inbox placement separately. Unit/integration acceptance also covers forged signatures/topics/URLs, duplicates and ordering, early feedback, persistence retries, opt-out/address changes, UTC rollover, concurrent quota allocation, and ambiguous send outcomes. Simulator fixtures remain local; no production verification bypass is installed.
