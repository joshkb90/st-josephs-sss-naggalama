# Portal UI Refinement Report — St. Joseph's SSS Naggalama

Date: 19 December 2026
Scope: final portal interface corrections and verification only. No deployment, GitHub push, live-service change, or production-data change was done.

## 1. Login page changes

`admin/login.html` was redesigned into a vertically split staff sign-in page.

- Left section: school identity over the school photograph, with the crest, the full school name, and the motto "Disciplined We Succeed". The school name and motto are the only prominent text in this section.
- Right section: all login wording and controls — "Staff Portal" heading, welcome message, email field, password field, password visibility control, Sign in button, "Forgot password?" link, "Back to public website" link, access notice, error notice, and loading/success feedback.
- Existing authentication still uses the real `assets/js/firebase/auth-service.mjs` through `admin/assets/admin.js`. No fake login or replacement authentication logic was added.
- `admin/assets/admin.js` now provides:
  - Email and empty-password validation before calling Firebase.
  - Show/hide password toggle with `aria-pressed` and changing `aria-label`.
  - Loading state ("Signing in…", button disabled) and success state ("Signed in. Opening portal…") before navigation.
  - Clear messages for invalid credentials, too many attempts, network failure, and disabled accounts.
  - Existing deactivated/missing-profile handling now signs out and returns to the login page.
- The existing password reset page (`admin/activate.html`) was not redesigned. It still opens from "Forgot password?" and keeps its existing validation and feedback.

Files changed: `admin/login.html`, `admin/assets/admin.css`, `admin/assets/admin.js`.

## 2. School image asset reused

The left section uses the same school image as the homepage hero:

- Asset: `assets/img/web/Arial-View.jpg` (600 × 338 px).
- On the homepage, `assets/css/styles.css` sets the hero default to `var(--hero-image, url('../img/web/Arial-View.jpg'))`, so this is the static homepage hero image.
- On the login page it is used as an `<img>` with `object-fit: cover` and `object-position: center 42%` on desktop, so it crops without distortion. An overlay gradient keeps the name and motto readable.
- No replacement or generated image was used.

## 3. Sidebar sections implemented

The sidebar was rebuilt in `admin/assets/admin.js` with grouped navigation and consistent inline SVG icons. All links point to existing pages in `admin/`.

| Group | Links | Visible to |
| --- | --- | --- |
| Overview | Dashboard, Notifications | Teacher and Administrator |
| Content | Articles, Gallery, Albums, Announcements | Teacher and Administrator |
| Administration (labelled "Admin only") | Content Approvals, Contact Enquiries, Staff Management, Activity Logs, Website Settings | Administrator only |
| Account | My Profile, View Public Website | Teacher and Administrator |

Sidebar also includes:

- School branding: crest, "St. Joseph's SSS Naggalama", and "Staff Portal · <role>".
- Signed-in user name, email, and initial avatar.
- Clear "Log out" action in the footer.
- Active-page highlighting with `aria-current="page"`.
- A scrollable navigation area (`.sidebar-scroll`) so long lists remain usable while Log out stays visible.
- All 12 existing portal pages plus the public website link are covered. No non-existent section was added.

The active-state mapping was corrected for pages whose old icon key did not match the page key (Approvals, Enquiries, Activity, Settings, Profile). All 12 pages now highlight exactly one correct item.

On mobile, the sidebar becomes an off-canvas drawer. A 44 × 44 px menu button is added to the page header, with a backdrop, Escape-to-close, focus return, body scroll lock, and automatic close after selecting a page. Navigation links have 44 px minimum touch height.

## 4. Role-specific navigation

- Teachers see only Overview, Content, and Account groups. They do not see the Administration group or any administrator-only link.
- Administrators see all groups, including the "Admin only" group.
- Role comes from the verified session profile returned by the real `getSession()` flow and `fs.getOwnTeacherProfile()`.
- Client-side page guard remains: a teacher opening an administrator-only page sees the restricted notice and is redirected to the dashboard. The page controller does not start.
- Server-side enforcement remains in `firestore.rules`; the emulator suite passed 17/17. No rule file was changed in this assignment.

## 5. Responsive behaviour

Login page:

- Desktop (tested 1440 × 900): two vertical sections; image/identity left, login right; no horizontal overflow; image loaded and cover-cropped; name and motto visible.
- Tablet (tested 900 × 900 and 768 × 1024): split layout preserved; form widths remained comfortable (420 px at 900 px, 350.9 px at 768 px); no horizontal overflow.
- Mobile (tested 390 × 844): single column; school banner is 250 px tall, keeping the form near the top (email field starts around y = 459 px). All inputs and the button fit inside the viewport width; no horizontal scrolling; name, motto, and image stay visible.

Portal sidebar:

- Desktop (1440 × 900): sidebar is 264 px wide, sticky, and the main area starts at x = 264 px with no overlap. Menu button is hidden.
- Short desktop (1280 × 600): navigation scrolls inside the sidebar, the last link remains reachable, and Log out stays visible.
- Mobile (390 × 844): menu button is visible (44 × 44 px), drawer is hidden off-screen until opened, drawer width is 288 px (under 84vw plus cap), backdrop appears, body is locked, and selecting Notifications navigates and leaves the drawer closed. Backdrop click and Escape close the drawer and return focus to the menu button.
- Navigation links tested at 44 px height on mobile.

Visual screenshots were inspected for desktop login, tablet login, mobile login, desktop dashboard sidebar, mobile sidebar closed, and mobile sidebar open. Long mobile navigation scrolls within the navigation area; the user/logout footer stays fixed.

## 6. Authentication verification

All authentication checks used the real `assets/js/firebase/auth-service.mjs` and `admin/assets/admin.js` in headless Chrome against a local HTTP server. Firebase Auth, Firestore, Cloudinary, and Worker modules were local test doubles. **This is local mock verification, not live Firebase verification.**

Verified results:

1. **Signed-out redirect:** opening `/admin/index.html` while signed out redirected to `/admin/login.html`. A signed-out protected article page also redirected to login.
2. **Restoring session not treated as signed out:** with the mock delaying session restoration by 2500 ms, the probe confirmed `authStateReady()` was called while `auth.currentUser` was still null. The page stayed on `/admin/index.html`, then rendered the sidebar as Teacher after restoration. This exercises the `getSession()` fix that waits for `authStateReady()`.
3. **Restored session before role checks:** an administrator session with a 1500 ms restore delay opened `/admin/profile.html`; after restoration the page stayed on profile, role showed Administrator, email populated, and active navigation was My Profile.
4. **Unauthorized user blocked from administrator-only pages:** a teacher was redirected to `/admin/index.html` from all five pages: `settings.html`, `staff.html`, `approvals.html`, `enquiries.html`, and `activity.html`. The sidebar was not rendered on those restricted pages before redirect.
5. **Logout:** clicking Log out cleared the stored session, redirected to `/admin/login.html`, and a later request to `/admin/index.html` redirected to login again.

Also verified: visiting `login.html` with an existing staff session redirects to the dashboard; successful sign-in with a mock teacher account opens the dashboard with the Teacher sidebar; password reset navigation, reset-page validation, and reset feedback still work.

No live Firebase Authentication, real token claims, email delivery, Firestore deployment, or Worker authorization was tested.

## 7. Browser test results

- Tool: headless Chrome driven through the DevTools Protocol using a temporary Node script.
- Environment: local HTTP server (not `file://`), project served under `/sub/`.
- Test doubles: local modules for `firebase-app.mjs`, `firestore-service.mjs`, `cloudinary-service.mjs`, and `backend-service.mjs`. Real `auth-service.mjs`, `admin.js`, `gallery.js`, `admin/login.html`, and all admin HTML pages were served from the project.
- External Google Fonts requests were answered by the temporary test server with empty CSS to remove network timing variance. Rendering used fallback fonts; therefore actual Google Fonts rendering was not verified in this run.
- Viewports tested: 1440 × 900, 1280 × 800, 1280 × 600, 900 × 900, 768 × 1024, 390 × 844 (mobile emulation).
- Final result: **93 checks passed, 0 failed** (`SUMMARY: 93 checks, 93 passed, 0 failed`).
- Browser console errors: 0; failed local requests: 0 in the final run.
- Checked: login layouts at all listed widths; image asset and crop; school name/motto visibility; password visibility toggle; empty/invalid email/missing password validation; authentication error; loading state; successful sign-in; forgot-password navigation; reset-page validation/feedback; signed-out redirect; delayed session restoration; administrator role page; teacher restrictions; teacher and administrator sidebar contents; every sidebar link HTTP 200; active highlighting on all 12 admin pages; logout; desktop sidebar no-overlap and short-viewport scrolling; mobile drawer open/close/backdrop/Escape/navigation; touch targets; internal login page links.
- Earlier temporary harness runs had timing failures and a test-server `/favicon.ico` 404 artifact; these were corrected in the temporary harness only, not by weakening product assertions. Final run passed cleanly.
- The temporary browser script, screenshots, and logs were removed after verification.

## 8. Regression test results

- Full Node suite (`node --test`): **65 tests — 48 passed, 0 failed, 17 skipped**.
  - The 17 skipped items are the Firestore emulator suite when run without the emulator.
- Firestore Emulator suite (`tests/firestore-rules.emulator.test.mjs` against the local Firestore Emulator): **17 tests — 17 passed, 0 failed, 0 skipped**.
- Syntax checks (`node --check`) passed for:
  - `admin/assets/admin.js`
  - `admin/assets/gallery.js`
  - `assets/js/firebase/auth-service.mjs`
  - `assets/js/firebase/public-site.js`
- Existing tests were not weakened or removed.

Audit corrections preserved and not reverted:

- `.env.example` template cleanup.
- Migration setting ID corrections and migration test expectations.
- Bootstrap administrator rollback/fail-closed behavior.
- Worker invitation/update role validation and service-account requirement.
- Duplicate-email handling in the Worker.
- Gallery cleanup pagination over all records.
- Static social-link fallback only with an existing `socials` setting document.
- Article save toast remains "Article saved." and dynamic import paths remain `../../assets/...`.
- `assets/js/firebase/auth-service.mjs` `getSession()` still waits for `authStateReady()` before reading `auth.currentUser`; it was verified, not changed.

## 9. Remaining defects, if any

No new defects were found in the tested local UI and mocked-authentication scope.

Remaining verification limits (not defects confirmed in this run):

- Live Firebase Authentication session restoration, role claims, password reset email delivery, Firestore rules deployment, and Cloudinary/Worker endpoints were not tested; all browser auth checks used local mocks.
- The Firestore rules were verified only against the local emulator.
- Google Fonts were stubbed during browser layout tests; real font loading was not verified.
- Previously documented live-deployment blockers and non-UI audit findings remain as recorded in `docs/FINAL_INDEPENDENT_AUDIT.md` (Worker URL empty, unconfirmed Firebase Auth settings, rules/indexes deployment, Worker secrets/D1, first admin creation, hosting 404, backup/restore and migration not run against live services).
- The portal UI still depends on JavaScript for sidebar rendering and login form behavior; this is the existing architecture and was not changed.
