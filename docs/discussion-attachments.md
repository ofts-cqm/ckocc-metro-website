# Discussion image attachments

## Purpose and scope

Players can attach screenshots and diagrams to general thoughts, add/update line requests, and discussion replies. This keeps supporting evidence alongside the conversation without requiring players to find another image host. Active signed-in subscribers, collaborators, and administrators can upload; guests retain text participation. Website account attribution continues to follow the existing [discussion rules](discussions.md).

The composer accepts file selection, drag/drop, and clipboard images. Authors can add captions and remove images before submission. Draft restoration retains text and completed attachment references without storing image binaries in browser storage. The website displays compact previews and an enlarged full-resolution view. Generated GitHub issues and replies use the same image order and captions, with each preview linking to its original. Remote image importing, animated images, documents, and video are outside this feature.

Discussion images reuse the existing private staging and public published Blob stores. Their paths, database records, allowances, and cleanup are separate from RMP maps because a discussion image has a different lifecycle and does not need the map export's byte-identity validation contract.

## Limits and accounting

| Setting                           | Default    | Meaning                                             |
| --------------------------------- | ---------- | --------------------------------------------------- |
| `ATTACHMENTS_MAX_IMAGES_PER_POST` | `5`        | Images in a request or reply                        |
| `ATTACHMENTS_MAX_IMAGE_MIB`       | `10`       | Maximum bytes per image; one MiB is 1,048,576 bytes |
| `ATTACHMENTS_MAX_IMAGE_PIXELS`    | `32000000` | Decoded width multiplied by height                  |
| `ATTACHMENTS_DAILY_ACCOUNT_MIB`   | `50`       | Daily admitted upload bytes per account             |
| `ATTACHMENTS_STORAGE_BUDGET_MIB`  | `256`      | Aggregate attachment reservation/storage budget     |

Configuration is server-owned and available to the browser through the attachment configuration endpoint. Positive, safely representable integer values are required; invalid configuration disables admission with an operator-actionable error. Restart/redeploy after changing environment values. Current limits govern new upload tokens and submissions. Accepted operations retain their admitted policy so a later reduction cannot invalidate queued work or historical rendering.

The 50 MiB account allowance permits five maximum-size images in a day. The 256 MiB aggregate budget conservatively leaves capacity for maps and other store contents under the owner's existing free-plan usage. It is an attachment reservation limit across private originals, public originals, and previews, rather than a measurement of all objects in either shared store. Operators must also monitor total provider storage and transfer usage. Provider capacity and configuration procedures belong in [deployment/testing](../DEPLOYMENT_TESTING.md).

Reservations cover both copies of the submitted bytes plus a bounded preview allowance before upload authorization. Validation replaces this provisional charge with actual original and preview sizes. Database locking prevents concurrent reservations from exceeding the account or aggregate allowance. Cleanup releases storage accounting only after controlled objects and relevant GitHub image proxies are unavailable; uncertain publication retains its charge. Daily upload accounting is independent of later storage reclamation.

## Upload and publication lifecycle

1. The active account reserves capacity for its draft. The server supplies an attachment identifier and a private `attachments/staging/<id>/image` path.
2. The server authorizes a short-lived direct Blob upload for that reservation. Ownership, active account status, path, content type, bytes, and current admission policy are checked when issuing the token. Blob's signed completion callback and the explicit completion endpoint both use the same validator.
3. Validation decodes actual content. Only PNG, JPEG, and static WebP are accepted. Unsupported formats, animation, corrupt content, oversized bytes, and excessive decoded pixels cannot become ready attachments. A WebP preview fits within 960 by 960 pixels at quality 85; accepted original bytes retain their full resolution.
4. Submission binds only ready images owned by that account and draft to the durable operation. Captions and order are persisted. Pending or failed images require retry or removal rather than being silently omitted.
5. Publication creates `attachments/published/<id>/image` and `attachments/published/<id>/preview.webp`. Each object has a durable write-intent checkpoint before its provider write. A retry first reads provider state; an uncertain write that cannot be resolved remains uncertain instead of being repeated blindly.
6. GitHub Markdown is generated from server-owned metadata and ordinary text remains escaped. Request/comment attribution checks preserve historical templates and attachment metadata. A GitHub write with unknown outcome retains its images for reconciliation.

Private staging prevents an unfinished draft from becoming publicly readable. A submission can publish assets before its GitHub write succeeds; persistent operation and attachment records make that intermediate state recoverable. Account disablement/deletion is checked at admission and execution, and published operation metadata remains usable after an author's account is removed according to the existing account-deletion policy.

Unsubmitted reservations and ready images expire after seven days. Cleanup skips pending or uncertain submitted operations. Issued upload tokens may still complete until their short-lived authorization expires, so deletion retains the reservation during that window. See [GitHub operations](github-operations.md) for operation reconciliation.

## Moderation and cache removal

An administrator with the existing fresh-authentication requirement can remove a published image. The website hides its removed attachment record immediately. Storage cleanup deletes its controlled private/public objects and verifies their absence. It preserves unrelated GitHub issue/comment edits.

Blob metadata absence alone does not establish that a cached image has stopped serving. Acceptance found publicly fetched bytes still available briefly after deletion, and GitHub's separate Camo image cache could retain them longer. Cleanup therefore waits for the exact public original/preview URLs to return 404 before purging GitHub's copies; purging earlier could cause GitHub to fetch and cache the still-available origin again.

The GitHub Markdown rendering API supplies the proxy URLs for the controlled image URLs. Those URLs are persisted before GitHub's documented `PURGE` requests. A later cleanup reads each proxy first, allowing a lost successful purge response to be reconciled. Removal reaches `deleted` and releases storage accounting only after public origins and the proxy copies return 404. Until then the durable `removed` record remains eligible for cleanup. This mechanism follows [GitHub's supported image-cache removal procedure](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-anonymized-urls#removing-an-image-from-camos-cache).

Previously completed removals are returned to cleanup by migration `010_attachment_camo_cleanup.sql` when their published URLs still need cache reconciliation. Apply additive migrations rather than modifying previously applied files.

## Acceptance evidence

The following provider checks ran on 2026-12-18 America/Toronto (2026-12-19 UTC) against the explicitly authorized `ofts-cqm/ckocc-metro-map-test` repository and two isolated development Blob stores. Each run used its own PostgreSQL schema and timestamp-start attachment identifiers to avoid touching existing Blob paths. Test issues were closed, owned Blob objects were confirmed absent, and schemas were dropped.

The live harness uses real account login and the actual HTTP attachment handlers in a small local HTTP bridge, exposed to Blob callbacks through a temporary tunnel. Blob uploads, signed callbacks, GitHub writes, Markdown rendering, and Chromium visits use real providers. The standalone Node harness supplies an ESM-compatible real Octokit App adapter; it does not simulate provider responses. This is local provider acceptance rather than a hosted Next.js deployment test.

| Sample                                  | Original         | Dimensions  | Direct upload through callback readiness |
| --------------------------------------- | ---------------- | ----------- | ---------------------------------------- |
| Repository Minecraft station screenshot | 184,586 bytes    | 1600 × 865  | 1.426 seconds                            |
| Labeled station diagram                 | 260,841 bytes    | 8000 × 4000 | 1.377 seconds                            |
| Noisy JPEG near byte/pixel limits       | 10,382,958 bytes | 8000 × 4000 | 7.107 seconds                            |

All three private image URLs returned 403 before publication. Published originals and previews returned 200. Test issue 25 and reply 7859249345 were read back unchanged from generated Markdown. Chromium loaded all six issue/reply images; actual visual inspection confirmed Minecraft content, diagram labels, captions, and ordering. The boundary JPEG is synthetic runtime evidence, while the station screenshot is representative project content.

Fresh local processes running the actual [image validator](../src/server/attachments/validate.ts) measured the 32-megapixel labeled diagram at 216 ms with peak RSS 286 MiB, and the 10,382,958-byte JPEG at 348 ms with peak RSS 254 MiB. Their preview sizes were 6,578 and 95,436 bytes respectively. These measurements exclude fixture construction and do not establish hosted function memory headroom or throughput under concurrent load. The default count/byte/pixel limits remain unchanged; operator tuning should use actual deployment load and representative uploads.

Initial moderation runs made controlled public URLs unavailable after 21.894–32.036 seconds with ten-second polling, while some GitHub proxy copies still returned 200 several minutes later. A supported purge of the three test proxies returned 200 and subsequent reads returned 404. This finding prompted the durable Camo cleanup described above. The focused final run, using test issue 27 and reply 7859336278, loaded both GitHub images in Chromium and then exercised administrator removal plus durable cleanup. Both controlled URLs and both GitHub proxy references returned 404 after 1.760 seconds, the attachment reached `deleted`, storage accounting was released, and the issue body was unchanged. The owned objects were confirmed absent, the issue was closed, and the isolated schema was dropped. Cache timing is an observation of these runs, not a fixed propagation guarantee.

The [isolated provider harness](../scripts/test-discussion-attachments-live.mts) is replayable with:

```bash
node --experimental-test-module-mocks --env-file-if-exists=.env --env-file-if-exists=.env.local --conditions=react-server --import tsx scripts/test-discussion-attachments-live.mts --live --publish
```

Append `--small` for the focused screenshot/publication/moderation regression after the boundary samples have already been accepted. The script records safe identifiers and measured results in `/tmp/attachments_live_<run>.json`; screenshots and generated boundary fixtures use the same run prefix. Keep the report and any retained isolated schema when cleanup is inconclusive. The harness expires only its own stored upload guard to exercise immediate moderation rather than waiting fifteen minutes; normal application cleanup waits for token expiry.

On the same date, the integration checks passed 250 unit tests, 11 isolated PostgreSQL recovery scenarios, 13 quota/account scenarios, typecheck, production build, and `git diff --check`. The PostgreSQL recovery scenarios include origin-CDN delay, persisted proxy discovery, uncertain purge reconciliation, retained accounting, and removal without resurrection; provider responses in those fault tests are controlled. The real-provider runs above establish the complementary provider behavior. Browser-locale coverage is recorded in the interface documentation and final handoff. No production deployment or production writes were performed for this delivery.
