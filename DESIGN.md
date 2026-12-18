# Design brief: Negotiation Pairs redesign

The goal is a tool that looks designed, not generated. It borrows its look from Prof. Sanchez-Burks's site (jeffreysanchezburks.com, the *Human Mode* book) and adds some flair of its own.

## What to borrow from his site

These values were read from the live site's computed styles on Dec 5, 2026:

| Role | Value |
| --- | --- |
| Typeface (all text) | **Sofia Sans** (Google Fonts). Headlines are bold, 700, uppercase. Body is 400. |
| Primary ink and bands | Deep teal-navy `#1C4B61` |
| Buttons and darkest surfaces | `#123445`, with cream text `#F1F1E2`, a 3px radius, 1px letter-spacing, weight 600 |
| Light grounds | Ivory `#FFFFF0` and warm cream `#F1F1E2`. Card borders in pale blue-grey `#D4DDE2` |
| Signature accent | The **textured gold** of his hero banner, a warm mustard gold. Sample the exact tone from the site's hero image. Use it as the one bright accent. |
| Body text | Grey `#666666` on white. Use the teal-navy for anything important. |

The mood is confident, warm and editorial, like a business book cover rather than a SaaS dashboard. The headlines are short, bold and uppercase ("HUMANITY IS YOUR GREATEST STRENGTH."). His site has very little decoration. The confidence comes from type and color.

## Where to add flair

- **The tables are the hero.** Draw each group as a real negotiating table seen from above: a rounded rectangle "table," with each side's names seated along its long edges like place cards. Side names (Buyer and Seller) are printed on the table edge. A trio sits as two people on one side and one on the other, so the imbalance is visible at a glance.
- **Gold means "just changed."** When a stranded student is re-matched, the moved name card slides into place with a short, smooth animation, and that table gets a gold edge until the next change. Nothing else uses gold, so the eye goes straight to it during roll call.
- **Roll call as a ledger.** Use a cream "paper" column, names in roster order, and a clean Here/Absent switch. An absent name gets a crisp strikethrough, not a red pill. Show live tallies in big numerals at the top ("37 HERE · 3 OUT").
- **Projector mode in deep teal.** Use full-bleed `#1C4B61` with cream type, oversized group numbers, and gold side labels. Add a "Find your name" view: an alphabetical index set like a book's index, three columns, with leader dots between the name and the "Group 7 · Buyer" seat.
- **Book-inspired details, but subtle.** Use bold uppercase section headings with a short gold rule under them. Optionally add a faint fingerprint-line texture in the header band, a nod to the *Human Mode* cover. Draw it as an original SVG pattern. Don't copy the cover art.
- **Numbers.** Use tabular numerals for group numbers, counts and times in the "What changed" log.

## Avoid (the "vibe-coded" tells)

- shadcn-style components with a soft shadow on every card, purple or blue gradients, glassmorphism, and emoji icons
- Pill badges everywhere, oversized border radius, and gray-on-gray cards
- Generic hero sections or marketing copy. This is a working tool, and it should open straight to the work.
- More than one accent color. Gold is the only one.

## Must keep working

- Every feature in the current app: sections, roster paste/CSV, round setup (group size, sides, side names, leftover rule), roll call with live repair, undo, swaps and moves, Rebalance/Reshuffle, "What changed," projector views, Copy, history and student lookup.
- `public/engine.js` stays as-is. The UI only calls it. `npm test` must still pass.
- Light and dark modes both look intentional. Dark mode is the same design at night: deep teal ground, cream ink, gold accent.
- It works at 375px wide (roll call, then tables) and on a projector at 1920px.
- 44px tap targets, visible focus, `prefers-reduced-motion` respected.

## Sample data for testing (never in the UI)

Do **not** add any button, link or menu item for sample data. The professor should never see it.

`public/seed.js` is loaded by `app.js` only when the URL has `?seed` (or `?seed=reset`). It works on any host and in both modes: demo mode (localStorage) and cloud mode (the live Firestore site). So it can be used to show off or test the deployed app.

- Every section it creates has **"(sample)"** in its name, so it can't be mistaken for a real class. `seed()` refuses to run otherwise.
- `?seed` opens the sample sections already in this browser's home list. If there are none, it creates them.
- `?seed=reset` creates fresh sample sections with new random ids. It removes the old sample sections (the ones it created, plus any listed section named "(sample)") from this browser's home list. In cloud mode the old documents stay in Firestore, because the rules don't allow deletes. In demo mode they are deleted from this browser's storage.
- Afterwards it strips `?seed` from the URL and opens Section 2. Document this in README under "Local testing."

It creates:

1. **"Negotiation, Section 2 (sample)"** with 40 realistic, diverse fake names in roster order (Canvas-style alphabetical by last name).
2. **Four past rounds**, built with `generateGroups` so they're valid and have no repeats:
   - Round 1: pairs, "Used car," all 40 present
   - Round 2: pairs, "Salary negotiation," 2 absent. The first absence patches a stranded partner into a trio, and the second breaks it back into pairs.
   - Round 3: 2 vs 2 teams, sides named Buyer and Seller, "Oil pricing," 1 absent
   - Round 4: three-party groups of 3 (3 sides), "Joint venture," all present
3. **Today's round (Round 5):** pairs, "Startup term sheet," with 3 absences already marked through `repairGroups`, one late arrival seated back in, and a manual swap. That way "What changed" has real entries and a trio is visible.
4. A second, empty section, **"Negotiation, Section 3 (sample)"**, to test the first-run setup.
