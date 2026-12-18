# Negotiation Pairs

Classroom tool for Prof. Sanchez-Burks's Ross MBA negotiation course. It makes random groups with no repeat opponents and re-matches students live during roll call. See README.md for features and deployment, DESIGN.md for the visual redesign brief, and **TODO.md for the work plan (do the phases in order and check items off as you finish them)**.

## Stack

- Plain HTML, CSS and ES modules in `public/`. No build step, no npm dependencies.
- Firebase Hosting plus Cloud Firestore (one doc per section at `sections/{randomId}`). The Firebase JS SDK loads from the gstatic CDN in `public/store.js`.
- Demo mode (localStorage) runs automatically when `public/firebase-config.js` is missing or has an empty `apiKey`.
- `public/firebase-config.js` is gitignored (it holds the Firebase key and personal defaults like the report email). Never commit it; keep `public/firebase-config.example.js` in sync with its exports.

## Commands

- `npm test`: engine and save-queue tests (Node 20+, `node --test`)
- `npm run dev`: serve `public/` at http://localhost:5173
- `firebase deploy`: publish the site and Firestore rules

## Rules

- `public/engine.js` is pure logic with no DOM. Change it only with a matching test in `tests/engine.test.mjs`, and keep `npm test` green.
- Only opponents (people on different sides of the same group) count as repeats. Teammates may repeat.
- Firestore can't store an array directly inside an array. Groups are stored as `{ no, sides: [{ ids: [] }] }` for that reason, so keep that shape.
- All names come from user data. Escape them (`esc()`) or set them with `textContent`, and never insert raw strings as HTML.
- Keep `firestore.rules` key whitelists in sync if you add top-level fields to a section doc.
- Every edit goes through `commit(fn)` in `app.js`. `fn` runs immediately on the local copy and again later on the server copy when it saves (see `public/sync.js`), so it must be deterministic. Create seeds (`newSeed()` → `makeRng(seed)`), ids and `Date.now()` before calling `commit`, never inside `fn`.
- Rounds with `skipped: true` ("didn't run") must not count toward history. `buildHistory()` and `others()` already skip them.
