# Negotiation Pairs

A small web app for running in-class negotiations:

- Keep a roster for each class section (paste names or upload a Canvas/spreadsheet CSV).
- Make groups for a round: any group size, any number of sides (pairs, 2 vs 2 teams, three-party, and so on).
- Nobody faces someone they already faced in an earlier round. Former opponents can be teammates.
- Everyone starts as "here." During roll call, flip a name to **Out** and the stranded partner is re-matched on the spot. A second stranded student breaks up the temporary trio into two clean pairs. Groups nobody touched stay put.
- **What changed** lists every move ("Ben Ito: Group 3 → Group 7, Side B") so it can be read aloud.
- Undo, late arrivals, manual swaps, a big-screen view (by group, or a "find your name" index), copy to clipboard, and per-student history.
- Each group is drawn as a negotiating table with the names seated along its edges. Gold marks what just changed.
- Taps are instant. Changes show right away and save in the background, in order. If the Wi-Fi drops, the header says "Not saved, retrying…", your changes stay on screen, and they save when the connection returns ("Saved").
- If class is cancelled after groups are made, mark the round **Didn't run**. It stays in History (greyed out) but doesn't count toward who has faced whom.

## Stack

- Plain HTML, CSS and JavaScript modules in `public/`. No build step and no npm packages.
- **Firebase Hosting** serves the files. **Cloud Firestore** stores one document per section.
- The Firebase JS SDK loads from Google's CDN (version set in `public/store.js`).
- Neither Firebase Hosting nor Firestore pauses idle projects, and this app fits easily in the free Spark plan.

### How access works (no login)

Each section has a long random ID that only appears in its link (`…/?s=k7Qx2mP9vLr4…`). `firestore.rules` lets anyone with the exact link read and edit that section, and blocks listing sections. It works like a Google Doc shared as "anyone with the link can edit." Share links only with people who should edit.

## Files

| File | What it does |
| --- | --- |
| `public/engine.js` | Pairing logic: group sizes, no-repeat optimizer, live repair after absences, roster parsing. No DOM. |
| `public/app.js` | The interface and all user actions. |
| `public/store.js` | Saves to Firestore, or to this browser only when Firebase isn't configured. |
| `public/sync.js` | Instant (optimistic) edits and the ordered, retrying save queue. No DOM. |
| `public/firebase-config.example.js` | Template for `public/firebase-config.js` (gitignored), which holds your Firebase web config and the default absence-report email. |
| `public/styles.css` | Styles, light and dark (look and colors explained in DESIGN.md). |
| `public/seed.js` | Sample data, loaded only by `?seed` (see *Sample data*). Never linked in the app. |
| `firestore.rules` | Database security rules. |
| `tests/engine.test.mjs` | Tests for the pairing logic (`npm test`, needs Node 20+). |
| `tests/sync.test.mjs` | Tests for the save queue: ordering, retries, snapshots never overwriting unsaved edits. |

## Try it locally first

The app runs in **demo mode** (data saved in your browser only) until you add Firebase settings.

```bash
npm run dev          # serves public/ at http://localhost:5173 (uses npx serve)
# or, with no Node:
python3 -m http.server 5173 -d public
```

Open the page from the server, not by double-clicking `index.html`. Browsers block JS modules on `file://`.

### Sample data (local or live)

Add **`?seed`** to the app's URL to load realistic sample data, for example https://negotiation-pairs.web.app/?seed or http://localhost:5173/?seed. It creates two sections and opens the first:

- **Negotiation, Section 2 (sample):** 40 students and four past rounds (pairs, pairs with absences, 2 vs 2 Buyer/Seller teams, three-party groups). It also has today's Round 5 with three absences, a late arrival and a manual swap, so *What changed* has entries and a trio is visible.
- **Negotiation, Section 3 (sample):** empty, for testing first-run setup.

Plain `?seed` reopens the sample sections already on this browser's home list, or creates them if there are none. **`?seed=reset`** creates fresh sample sections and removes the old sample sections from this browser's home list. On the live site the old copies stay in Firestore, because the rules don't allow deletes. They're unlisted, so nobody can find them without their link. In demo mode the old copies are deleted.

It works in demo mode and on the live site. Every sample section has "(sample)" in its name. There's no button for it in the app, so the professor never sees it. Anyone who knows to add `?seed` can create sample sections in the live database. That's harmless clutter, but it does count toward Firestore's free quota.

To rehearse slow or failing saves in demo mode, type this in the browser console: `npSimulate = { delayMs: 1500 }` (slow) or `npSimulate = { fail: true }` (offline). Use `npSimulate = null` to go back to normal.

## Deploy to Firebase (about 10 minutes)

1. **Create the project.** In the [Firebase console](https://console.firebase.google.com), click *Create a project*. Google Analytics isn't needed.
2. **Turn on Firestore.** *Build → Firestore Database → Create database.* Pick a US location (for example `nam5`) and start in **production mode**. The rules in this repo replace the defaults when you deploy.
3. **Register a web app.** *Project settings (gear icon) → General → Your apps →* the `</>` icon. Give it a nickname and register it. Copy `public/firebase-config.example.js` to `public/firebase-config.js` and paste the `firebaseConfig` values into it. That file is gitignored, so it stays out of the repo, but `firebase deploy` still uploads it.
4. **Install the Firebase CLI and log in.**
   ```bash
   npm install -g firebase-tools
   firebase login
   ```
5. **Point this folder at your project.** Put your project ID in `.firebaserc` in place of `YOUR-FIREBASE-PROJECT-ID`, or run `firebase use --add`.
6. **Deploy.**
   ```bash
   firebase deploy
   ```
   This publishes the site and the Firestore rules. The site goes to the Hosting site named in `firebase.json` (`"site": "negotiation-pairs"`, so https://negotiation-pairs.web.app). If you use your own project, create a site with `npx firebase-tools hosting:sites:create <name>` and put that name in `firebase.json`. Or delete the `"site"` line to use the default `https://YOUR-PROJECT-ID.web.app`.

To ship a change later, edit the files and run `firebase deploy` again. To push only the site or only the rules: `firebase deploy --only hosting` or `firebase deploy --only firestore:rules`.

If you link your Google Cloud billing account (the Blaze plan) to use credits, set a budget alert in the Google Cloud console. Normal use of this app should stay within the free quotas.

## Using it in class

1. **Create a section** on the home page, then paste the roster on the Roster tab.
   **Bookmark the section link** shown at the top of the Roster tab (there's a Copy button). The home page only lists sections opened in that browser, so on a new computer the bookmark (or the link, pasted into *Open a link*) is how you get back to the section.
2. **Today → Make groups.** Choose people per group and sides per group. Side names (Buyer, Seller) are optional.
3. **Show on screen** to put the groups on the projector.
4. **Take roll.** Flip the *Here / Out* switch next to a name to mark them out. Their partner is re-matched right away: the moved name card slides into its new seat, that table gets a gold edge, and the move is listed in *What changed*. Flip the switch back if they walk in late. On a phone, use the *Roll call / Groups* switch to go between the two. The *Here · Out* counts stay at the top of both.
5. Tap a name, then another, to swap two people. Or tap a name and then *Move here* on a side.
6. If class gets cancelled, tap **Mark as didn't run** under the groups (or on the round in History). Those matchups can then happen in a later round. Tap **Mark as ran** to undo it.
7. Next class, use **New round**. History keeps every round and per-student matchups.

### Uneven numbers

By default, leftovers make some groups one person smaller, but only if every side still has at least one person. Otherwise some groups become one person larger. For example, with pairs and 37 students you get 17 pairs and a trio (2 vs 1). With 2 vs 2 teams and 38 students you get 8 groups of 4 and 2 groups of 3. You can choose "one person larger" instead when setting up the round.

## How the matching works

- Every pair of people who sat on **opposite sides** of a group in another round counts as "faced." Rounds marked "didn't run" are left out. Facing someone again costs far more than anything else, so it only happens when no clean option exists. The round shows a warning if it does.
- Repeat teammates have a small cost, so the tool still mixes people.
- The optimizer starts from random arrangements and improves them by swapping people. That keeps rounds random while honoring the rules, and it takes milliseconds for a 40-person section.
- **Live fixes** (absences, late arrivals, Rebalance) touch only groups that are short, patched or broken. Those people are regrouped with a preference for keeping them together and on the same side.
- Tests cover 10 rounds of pairs for 40 students with no repeats, mixed formats, chains of absences and late arrivals, and roster parsing.

## Status and known limits

The work plan before handoff is in [TODO.md](TODO.md). In short:

- Live at **https://negotiation-pairs.web.app** (Firebase project `single-odyssey-515018-v8`, hosting site `negotiation-pairs`). The project's original default URL, https://single-odyssey-515018-v8.web.app, still serves the first deploy and no longer gets updates. It has been smoke-tested in one browser: edits save to Firestore and read back. It hasn't yet been tested across two devices.
- The instant-save and retry behavior is tested in demo mode and with unit tests, but not yet against live Firestore (planned in Phase 3, including a Wi-Fi-off test). Firestore offline persistence is turned on but also untested live.
- If two people edit the same section while one is offline, the offline person's changes are applied on top of the latest copy when they reconnect. Their screen may then reshuffle slightly to match.
- Accepted risks for now: the section link is also the edit key (go fullscreen when projecting), there are no server-side backups, and Undo can overwrite a co-editor's simultaneous changes.
