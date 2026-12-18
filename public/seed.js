// Developer sample data. Never linked from the UI: it runs only when someone adds ?seed to the URL.
// Works in demo mode and in cloud mode (the live site), on any host.
//   ?seed        open the sample sections already in this browser's list, or create them if there are none
//   ?seed=reset  create fresh sample sections and drop the old ones from this browser's home list.
//                In cloud mode the old documents stay in Firestore (the rules don't allow deletes);
//                in demo mode they are deleted from this browser's storage.
// Every sample section has "(sample)" in its name, so it's never mistaken for a real class.
import { generateGroups, repairGroups, repeatOpponents, diffSeats, makeRng } from "./engine.js";
import { recent, newId } from "./store.js";

const SAMPLE_NAMES = ["Negotiation, Section 2 (sample)", "Negotiation, Section 3 (sample)"];
const SAMPLE_KEY = "np:samples"; // ids of the sample sections this browser created
const LETTERS = "ABCDEF";

// Canvas-style roster order: alphabetical by last name.
const NAMES = [
  "Amara Adeyemi", "Lucas Almeida", "Priya Balasubramanian", "Jonah Becker", "Sofia Castellanos",
  "Wei Chen", "Hannah Cohen", "Mateo Delgado", "Aisha Diallo", "Liam Doherty",
  "Yuki Fujimoto", "Camila Garza", "Daniel Goldberg", "Ji-woo Han", "Omar Haddad",
  "Grace Holloway", "Arjun Iyer", "Nadia Jabbar", "Ethan Kim", "Zoe Kowalski",
  "Rohan Kulkarni", "Isabella Lombardi", "Kwame Mensah", "Elena Morozova", "Diego Navarro",
  "Chioma Nwosu", "Ryan O'Connell", "Fatima Qureshi", "Marcus Reed", "Ana Rodrigues",
  "Tariq Saleh", "Mei Lin Tan", "Noah Thompson", "Linh Tran", "Gabriel Vargas",
  "Olivia Walsh", "Kenji Watanabe", "Samira Yousef", "Jacob Zielinski", "Leah Zimmerman",
];

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(9, 0, 0, 0); return d; };
const present = (r) => r.members.filter((id) => !r.absent.includes(id));
const counted = (rounds, r) => rounds.filter((x) => x.id !== r.id && !x.skipped);

function buildSection2() {
  const rng = makeRng(20261205);
  const roster = NAMES.map((name, i) => ({ id: "s" + (i + 1), name, active: true }));
  const nameOf = (id) => roster.find((s) => s.id === id)?.name || id;
  const ids = roster.map((s) => s.id);
  const rounds = [];

  const sideName = (r, i) => r.sideNames[i] || `Side ${LETTERS[i]}`;
  const moves = (r, diff) => diff.map(({ id, from, to }) => {
    const where = `Group ${to.no}${r.sides > 1 ? `, ${sideName(r, to.side)}` : ""}`;
    if (!from) return `${nameOf(id)} seated in ${where}.`;
    if (from.no === to.no) return `${nameOf(id)} switched to ${sideName(r, to.side)} in Group ${to.no}.`;
    return `${nameOf(id)}: Group ${from.no} → ${where}.`;
  }).join(" ");

  function round(no, title, opts, ago) {
    const at = daysAgo(ago).getTime();
    const r = {
      id: "r" + no, no, title, date: ymd(daysAgo(ago)),
      groupSize: opts.groupSize, sides: opts.sides, sideNames: (opts.sideNames || []).slice(0, opts.sides),
      leftover: "smaller", members: ids.slice(), absent: [], groups: [], base: [], log: [],
    };
    r.groups = generateGroups(ids, r, rounds, rng);
    r.base = r.groups;
    r.log.push({ at, text: `Made ${r.groups.length} groups for ${ids.length} students.` });
    rounds.push(r);
    r._t = at;
    return r;
  }
  function attend(r, id, absent, minutes) {
    const before = r.groups;
    const wasNo = before.find((g) => g.sides.some((s) => s.ids.includes(id)))?.no;
    if (absent) r.absent.push(id); else r.absent = r.absent.filter((x) => x !== id);
    r.groups = repairGroups(r, present(r), counted(rounds, r), rng);
    const diff = diffSeats(before, r.groups);
    r._touched = [...(r._touched || []), id, ...diff.map((d) => d.id)];
    const head = absent ? `${nameOf(id)} is absent${wasNo ? ` (was Group ${wasNo})` : ""}.` : "";
    const text = [head, moves(r, diff)].filter(Boolean).join(" ") || "No changes needed.";
    r.log.push({ at: r._t + minutes * 60000, text });
  }
  // Pick someone at random from a full group nobody has touched yet, so each absence strands a partner.
  const inFullGroup = (r) => {
    const touched = new Set([...r.absent, ...(r._touched || [])]);
    const full = r.groups.filter((x) => x.sides.reduce((n, s) => n + s.ids.length, 0) === r.groupSize
      && x.sides.every((s) => s.ids.every((id) => !touched.has(id))));
    const g = full[Math.floor(rng() * full.length)];
    const ids = g.sides.flatMap((s) => s.ids);
    return ids[Math.floor(rng() * ids.length)];
  };

  // Round 1: pairs, everyone here.
  round(1, "Used car", { groupSize: 2, sides: 2 }, 28);

  // Round 2: pairs, 2 absent. The first absence patches the stranded partner into a trio;
  // the second strands another partner, which breaks the trio back into two clean pairs.
  const r2 = round(2, "Salary negotiation", { groupSize: 2, sides: 2 }, 21);
  attend(r2, inFullGroup(r2), true, 2);
  attend(r2, inFullGroup(r2), true, 4);

  // Round 3: 2 vs 2 teams, Buyer and Seller, 1 absent (one group becomes 2 vs 1).
  const r3 = round(3, "Oil pricing", { groupSize: 4, sides: 2, sideNames: ["Buyer", "Seller"] }, 14);
  attend(r3, inFullGroup(r3), true, 3);

  // Round 4: three-party groups of 3, everyone here.
  round(4, "Joint venture", { groupSize: 3, sides: 3 }, 7);

  // Round 5 (today): pairs, 4 marked absent, one of them walks in late, then a manual swap.
  const r5 = round(5, "Startup term sheet", { groupSize: 2, sides: 2 }, 0);
  r5._t = Date.now() - 12 * 60000;
  r5.log[0].at = r5._t;
  const late = inFullGroup(r5);
  attend(r5, late, true, 1);
  attend(r5, inFullGroup(r5), true, 2);
  attend(r5, inFullGroup(r5), true, 3);
  attend(r5, inFullGroup(r5), true, 5);
  attend(r5, late, false, 9);
  // Swap two Side A people between pairs, choosing a swap that creates no repeat opponents.
  const pairs = r5.groups.filter((g) => g.sides.every((s) => s.ids.length === 1)).reverse();
  let a, b;
  outer: for (const ga of pairs) for (const gb of pairs) {
    if (ga === gb) continue;
    [a, b] = [ga.sides[0].ids[0], gb.sides[0].ids[0]];
    ga.sides[0].ids[0] = b; gb.sides[0].ids[0] = a;
    if (!repeatOpponents(r5, counted(rounds, r5)).length) break outer;
    ga.sides[0].ids[0] = a; gb.sides[0].ids[0] = b;
  }
  r5.log.push({ at: r5._t + 11 * 60000, text: `Swapped ${nameOf(a)} and ${nameOf(b)}.` });

  rounds.forEach((r) => { delete r._t; delete r._touched; });
  const now = Date.now();
  return { name: SAMPLE_NAMES[0], createdAt: now, updatedAt: now, seq: roster.length, roster, rounds };
}

function buildSection3() {
  const now = Date.now();
  return { name: SAMPLE_NAMES[1], createdAt: now, updatedAt: now, seq: 0, roster: [], rounds: [] };
}

const isSample = (name) => /\(sample\)/i.test(name || "");
const meta = (d) => ({
  students: d.roster.filter((x) => x.active).length,
  rounds: d.rounds.length,
  lastRound: d.rounds.reduce((m, r) => (r.date > m ? r.date : m), "") || null,
});
function savedIds() { try { return JSON.parse(localStorage.getItem(SAMPLE_KEY) || "[]"); } catch { return []; } }

/** Writes the sample sections and returns the id to open first (Section 2). */
export async function seed(store, { reset = false } = {}) {
  const listed = recent.list();
  const known = savedIds().filter((id) => listed.some((s) => s.id === id));
  if (!reset && known.length) return known[0];

  // Drop old sample sections from this browser's home list: ones we created, plus any
  // listed section whose name says "(sample)", such as those from older seed versions.
  const old = new Set([...savedIds(), ...listed.filter((s) => isSample(s.name)).map((s) => s.id)]);
  for (const id of old) {
    recent.forget(id);
    if (store.mode === "local") { try { localStorage.removeItem("np:section:" + id); } catch {} }
  }

  const docs = [buildSection2(), buildSection3()];
  if (!docs.every((d) => isSample(d.name))) throw new Error('Sample section names must include "(sample)".');
  const ids = docs.map(() => newId());
  // Create in reverse so Section 2 ends up at the top of the home list.
  for (let i = docs.length - 1; i >= 0; i--) {
    await store.create(ids[i], docs[i]);
    recent.remember(ids[i], docs[i].name, meta(docs[i]));
  }
  try { localStorage.setItem(SAMPLE_KEY, JSON.stringify(ids)); } catch {}
  return ids[0];
}
