# Interface, localization, and gallery

The Ministry crest supplies a consistent visual identity. System-aware themes, locale-preserving navigation and drafts, and a curated screenshot gallery make the site usable across player devices and languages without adding an upload backend for the static gallery.

Current behavior was compared with repository source on 2026-12-18. This was a documentation review, with no runtime tests, provider writes, or deployment checks. Dated implementation/deployment notes and test results below are retained historical evidence, not a fresh claim about the hosted service.

See the [documentation index](index.md) and [operator procedures](../DEPLOYMENT_TESTING.md).

## Source comparison

| Source                                                            | What it establishes                                                  |
| ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| [src/app/layout.tsx](../src/app/layout.tsx)                       | Server-rendered locale and saved theme.                              |
| [src/components/ui.tsx](../src/components/ui.tsx)                 | Header, theme selector, locale navigation and session draft storage. |
| [src/components/gallery.tsx](../src/components/gallery.tsx)       | Client shuffle, six-second rotation, pause and responsive images.    |
| [src/lib/gallery.ts](../src/lib/gallery.ts)                       | Fixed localized gallery catalog.                                     |
| [src/proxy.ts](../src/proxy.ts)                                   | URL/cookie/browser locale precedence.                                |
| [tests/browser/theme.spec.ts](../tests/browser/theme.spec.ts)     | Theme regression cases.                                              |
| [tests/browser/gallery.spec.ts](../tests/browser/gallery.spec.ts) | Gallery regression cases.                                            |

## Website identity and theme

### Current behavior

The shared header displays the owner-supplied Ministry of Railways crest beside the localized website name. The home link retains its localized accessible name; the adjacent crest is decorative to avoid repeating the link label. Preserve the full image composition and aspect ratio, with a 64-pixel desktop and 44-pixel narrow-mobile footprint. Store the original PNG at `public/brand/logo.png` and use Next.js image optimization for responsive delivery.

The interface draws from the crest: navy headings, red primary actions and active navigation accents, gold decorative rules, and cool white/blue surfaces. Gold is decorative; text uses darker colors. Status indicators and map route colors retain their functional meaning. Navigation, translations, and participation workflows retain their existing behavior. The theme defaults to the device preference and follows subsequent system changes. A localized System / Light / Dark selector appears in the desktop header and mobile navigation. Explicit choices persist in a one-year `metro-theme` cookie; the server renders the saved preference on the root element before paint. Dark mode uses burgundy-black surfaces, deep red actions, pale text/link colors, and muted gold details. Forms, menus, cards, tables, notices, and focus indicators adapt via CSS color-scheme and light-dark colors. Original map imagery stays on white, and logo/gallery pixels are not filtered.

### Recorded implementation and deployment history

**Implemented locally; not deployed.** The header uses the supplied crest, shared theme tokens use the new palette, and homepage rail artwork and participation callouts match it. System/light/dark selection and shared dark styles are implemented locally.

### Historical testing evidence and remaining acceptance

**2026-11-08:** Typecheck and production build passed. Local Chromium checks confirmed the logo loads and no horizontal page overflow at 1440, 800, 390, and 320 pixels across English, Simplified Chinese, and Traditional Chinese routes. Desktop English and narrow Traditional Chinese screenshots were visually inspected. All seven existing gallery browser tests passed against the local production build (a temporary Playwright server override avoided the development server's blocked registry lookup). Formatting and `git diff --check` passed. APIs were mocked; these checks do not establish hosted behavior or authenticated-page visual acceptance.

**2026-11-08 dark theme:** Typecheck, production build, formatting, and all 11 focused theme/gallery browser checks passed locally with mocked APIs. Theme checks cover live system-preference changes, explicit light/dark override, reset to system, cookie persistence in server-rendered HTML, a white map canvas, and the mobile control in all three locales at 320 pixels. Dark homepage, request form, and sign-in screenshots were inspected at desktop/tablet widths and the narrow mobile header was checked; an English header overflow at 320 pixels was fixed by hiding the secondary tagline at very narrow widths. Success/warning text retains green/gold distinctions. No provider writes or deployment were performed; authenticated admin/collaborator pages and third-party challenge styling were not visually accepted.

## Public photo gallery

### Current behavior

The homepage places a single-photo gallery below the network map, caption and map-subscription entry point, before the community board. Each homepage visit shuffles a copy of the collection after client hydration, randomizing the starting photo and the sequence without changing the dedicated gallery order. All photos appear once before the sequence repeats; previous/next controls follow that same sequence for the visit. It advances every six seconds, wraps in both directions, and provides previous, next, and pause/resume controls. Hovering or focusing the carousel and hiding the browser tab suspend automatic changes. Reduced-motion preferences disable automatic rotation. Clicking the photo or **View all photos** opens the locale-preserving `/[locale]/gallery` page, with all photos in a responsive two-column grid (one column on narrow screens) and a return link to the homepage gallery.

Photos retain their full composition and have localized captions and alternative text. The initial collection contains all 17 owner-supplied screenshots from `../gallery`. Static WebP derivatives at 640 and 1600 pixels wide live in `public/gallery`; the original PNGs remain in the source folder. `src/lib/gallery.ts` controls order and captions. Responsive image selection and lazy loading limit transfer size. This is a repository-managed collection; no upload service, provider writes, or database changes are required.

### Recorded implementation and deployment history

**2026-10-23: Implemented locally; not deployed.** Homepage slideshow, full gallery route, keyboard-accessible controls, reduced-motion handling, and English, Simplified Chinese, and Hong Kong Traditional Chinese copy are implemented. The 34 web images total approximately 3.6 MiB. The homepage now uses a fresh Fisher–Yates shuffle on each mount; the full gallery continues to use the fixed catalog order.

### Historical testing evidence and remaining acceptance

**2026-10-23 shuffle update:** All seven gallery browser scenarios passed across focused runs. A seeded-randomness browser check verified different starting photos and sequences for two visits, all 17 photos exactly once per cycle, wraparound and reverse navigation, and the full gallery's unchanged catalog order. The existing rotation check also verifies that returning to the previous slide restores the same photo. Typecheck, production build, changed-source formatting, and `git diff --check` passed. These were local checks with mocked APIs, not hosted acceptance.

**2026-10-23:** All six focused Playwright scenarios passed across local runs: six-second rotation, manual wraparound, hover/focus/pause behavior, reduced motion and keyboard controls, localized photo navigation and all 17 image loads in each language, return navigation, and mobile layout. Desktop and mobile carousel/gallery screenshots were inspected. The 20 unit-test files, typecheck, production build, changed-source formatting, and `git diff --check` passed. Browser checks used mocked APIs and real static images; no provider writes or hosted acceptance were performed. The first cold development navigation exceeded the default five-second assertion timeout; the navigation check now allows fifteen seconds for on-demand compilation.

## Interface and localization

### Current behavior

Support `en-US` (`/en-us`), `zh-CN` (`/zh-cn`), and `zh-HK` (`/zh-hk`) across public, collaborator, administrator, and email flows. Explicit URL locale wins, followed by saved preference, supported browser language, and English fallback. Browser Simplified Chinese variants map to `zh-CN`; Traditional variants to `zh-HK`; unspecified Chinese maps to `zh-CN`. API/webhook paths have no locale prefix.

Use complete stable-key catalogs, localized dates/counts/document language, accessible controls, and Hong Kong wording. Preserve drafts, station order, edit sessions, staged references, and submitted text across locale changes. Missing English station names fall back to Chinese; the map image retains its embedded labels. GitHub templates use consistent English structure with original content and submission locale. Show safe stable error codes, not raw provider messages.

### Discussion image interface

Signed-in subscribers, collaborators and administrators use the same image composer on general requests, line requests and replies. Selection, file drop and clipboard paste use runtime server limits. Captions, ordered completed references and upload states are saved separately from text, under account-scoped session keys, so locale changes and failed submissions retain completed work without storing image binaries. On restoration, references are checked against the server before submission becomes available; unfinished or expired images must be reselected or explicitly removed. Configuration failures affect image intake while text-only participation remains available.

The website displays only attachment metadata returned through trusted discussion reads. Ordinary Markdown images remain suppressed, preserving the existing restriction on external image sources. Small previews open full-resolution images in a native dialog; Escape and focus restoration follow browser dialog behavior, and an original-size toggle allows horizontal/vertical scrolling to read station labels on mobile. Administrators can remove published images, with the existing localized fresh-authentication flow when needed. A successful durable removal hides the image immediately; if external cleanup is pending, localized guidance explains that public deletion is still being checked. User-facing attachment errors and guidance have English, Simplified Chinese and Hong Kong Traditional Chinese copy.

Sources: [composer and viewer](../src/components/discussion-attachments.tsx), [attachment messages](../src/lib/attachment-messages.ts), and [discussion attachment behavior](discussion-attachments.md). This shared composer exists to keep the three posting surfaces consistent while preserving their existing text, station and mention handling.

**2026-12-18 local evidence:** Typecheck passed. Seven existing discussion browser checks passed after their signed-in API fixture added runtime configuration. Thirteen attachment browser scenarios passed across focused runs: completed-reference/caption restoration with alternate runtime limits and a failed submission; expired-reference blocking and explicit removal preserving text; full-resolution viewer opening, Escape close and focus restoration; selection/drop/paste, progress, captions, count enforcement and restoration in all three locales; completion retry without another upload and session-expiry recovery; line station order/notes across locale changes and reload; reply mentions/captions across locale changes and failure; administrator fresh-authentication rejection followed by immediate removal and pending-cleanup guidance in all three locales; and original-size mobile label viewing. These checks intercept API/provider calls and use repository gallery images plus a generated labelled diagram. Desktop (1440 px) and mobile (390 px) composer/viewer screenshots were visually inspected in all three locales; native-size diagram labels were also inspected on mobile. Live provider acceptance, CDN cache behavior and near-limit runtime evidence are recorded separately in [discussion attachments](discussion-attachments.md). A full 103-test browser run passed 95 checks; seven older collaborator fixtures required the new runtime-config response and all seven passed on focused rerun. The remaining map-accordion polling check (`map-actions.spec.ts:408`) also failed against isolated baseline `4b2db19`: native details visibility preceded the queued toggle event and React polling-effect lifecycle, so immediate fake-clock jumps raced interval cleanup/registration. A test-only correction runs one second of simulated time normally after each visibility transition before the larger jumps, retaining the assertions of no polling over thirty collapsed seconds and resumed polling after fifteen expanded seconds. It passed three baseline repeats and the current-tree focused run; map runtime files stayed unchanged. Thus every scenario from the original 103-test run was observed passing after focused fixes, with the two additional localized moderation cases also passing. This was not a second complete-suite run.

### Recorded implementation and deployment history

**Implemented and deployed.** Desktop/touch/keyboard map controls, paginated request/discussion/update views, validation/progress states, and account/admin/settings pages are present.

### Historical testing evidence and remaining acceptance

Browser suites cover collaborator access, discussion, invitation/settings, map versions/actions, email settings and inbox links. The 2026-10-21 recorded suite passed 30 browser tests; the later content/cap update separately records 13 browser tests. Neither count establishes complete visual acceptance in every locale. Review one narrow mobile viewport, keyboard/touch map use, long translated labels, Hong Kong wording, and language switching with unsaved drafts.
