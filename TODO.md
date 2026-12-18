# Before handoff to Prof. Sanchez-Burks

Work through the phases in order. Check items off here as they're done.

## Phase 1: Reliability (do first)

- [x] **Instant roll-call taps (optimistic updates).** Today every Here/Absent tap waits for a Firestore transaction before the screen updates. On slow classroom Wi-Fi that feels laggy, and a failed save blocks roll call.
  - Apply the change to local state and re-render right away, then save in the background.
  - Queue saves so rapid taps apply in order. Each queued save should still run as a transaction on the latest server copy (`store.update` already does this).
  - If a save fails, keep the local change, show a clear but quiet "Not saved, retrying…" status in the header, and retry with backoff. When it recovers, show "Saved."
  - Never let an incoming Firestore snapshot overwrite local changes that haven't saved yet.
  - Turn on Firestore offline persistence (`persistentLocalCache`) if it fits cleanly.
  - Demo mode (localStorage) should behave the same way.
- [x] **"Didn't run" rounds.** If class is cancelled after groups are made, that round shouldn't count toward "already faced."
  - Add a per-round flag (`skipped: true`). The setting goes on the round's own controls and in History.
  - `others()` and anything that builds history must leave skipped rounds out.
  - History still shows skipped rounds, but marked and greyed out.
  - Add an engine test showing that a skipped round's opponents can be paired again.

## Phase 2: Redesign (see DESIGN.md)

- [x] Full visual redesign per **DESIGN.md**. (Gold `#E6BF3D` is the median of the gold fingerprint on the hero's *Human Mode* cover. The site itself blocks automated fetches, so check it against the live banner by eye.)
- [x] Sample-data seed script (`?seed` / `?seed=reset`). No UI for it. It works on the live site too; every sample section is named "(sample)". See DESIGN.md.
- [x] **Phone layout.** On a phone, 40 roll-call rows currently come before the groups. Use a two-tab switch (Roll call / Groups) under 900px, keeping the live counts visible on both tabs.
- [x] **Finding sections on a new computer.** The home list only remembers sections opened in that browser. Make each section's link easy to bookmark: show it on the Roster tab with a Copy button, and tell users to bookmark it. Explain this in the README too.

## Phase 2.5: Polish after first deploy

- [x] Home page: centered first-visit column with the New section form as the main action. Returning visitors see section cards (students, rounds, last round) beside the New section form. "Open a link" is an expandable text link. Content is capped at 1200px, body text is at least 16px and hints at least 14px, and the dark-mode band is distinct from the page.
- [x] `?seed` runs on the live site (cloud mode) as well as locally.
- [x] Readable URL: Hosting site `negotiation-pairs` → https://negotiation-pairs.web.app.

## Phase 3: Deploy and test (Emmaline, with Claude Code's help)

- [ ] **Test cloud mode for real.** Deployed Dec 5, 2026. Live at https://negotiation-pairs.web.app (the default https://single-odyssey-515018-v8.web.app still serves the first deploy). One browser has been smoke-tested; the two-device and Wi-Fi checks below are still to do.
  - [x] Create the Firebase project, fill in `firebase-config.js`, and `firebase deploy`. (Project `single-odyssey-515018-v8`, Firestore `(default)` in nam5, web app "Negotiation Pairs".)
  - [x] Confirm the Firebase SDK version in `store.js` loads from gstatic, and update it if needed. (13.2.0 loads and exports everything `store.js` uses; 13.4.0 is the latest.)
  - [x] Smoke test on the live site: created a section, added 6 names, made groups, marked one absent, then deleted the round. Each change showed up in Firestore when read back through the REST API, and listing sections is denied as intended. The empty test section "Deploy test (safe to delete)" is still in Firestore.
  - [ ] Open one section on two devices and run a full roll call with absences, a late arrival, and a swap. Both screens should stay in sync.
  - [ ] Turn Wi-Fi off mid-roll-call and back on to test the Phase 1 retry behavior.
- [ ] **Test on the professor's setup.** Testing so far was only in Chrome.
  - Check Safari (desktop and iPad). The redesign no longer uses `light-dark()` or `color-mix()`, so older Safari should be fine, but this is untested. `:has()` (Safari 15.4+) only styles the selected radio option and degrades harmlessly.
  - Check the projector view at the classroom's resolution (1920×1080 and 1280×720).

## Known risks, accepted for now (not required)

These were reviewed and deliberately left out of scope. Revisit them if the situation changes.

- **The section link is the edit key.** Anyone who sees the URL (for example on a projected address bar) can edit the section. Mitigation for now: go fullscreen when projecting, and don't share links with students. A future fix is a read-only projector link, or sign-in for editors.
- **No backups.** Firestore's free plan has no point-in-time recovery, so a bad edit can't be rolled back on the server. A future fix is Export/Import JSON, or an automatic download after each class.
- **Undo can overwrite a co-editor.** Undo restores a saved copy of the whole round. If two people edit the same round at once, one person's Undo can erase the other's changes. A future fix is to disable Undo when the round has changed since that snapshot.
