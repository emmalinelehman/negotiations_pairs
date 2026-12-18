import test from "node:test";
import assert from "node:assert/strict";
import {
  planSizes, splitSides, generateGroups, repairGroups, repeatOpponents,
  makeRng, parseRoster, diffSeats, pairUp, needsPartner,
} from "../public/engine.js";

const people = (n) => Array.from({ length: n }, (_, i) => "p" + String(i + 1).padStart(2, "0"));
const ids = (groups) => groups.flatMap((g) => g.sides.flatMap((s) => s.ids));
const sizes = (groups) => groups.map((g) => g.sides.reduce((n, s) => n + s.ids.length, 0)).sort();
const round = (groups, opts, base) => ({ ...opts, groups, base: base || groups });

function assertValid(groups, present, sides) {
  const placed = ids(groups);
  assert.equal(placed.length, new Set(placed).size, "someone placed twice");
  assert.deepEqual([...placed].sort(), [...present].sort(), "placed != present");
  if (sides > 1) for (const g of groups) assert.ok(g.sides.every((s) => s.ids.length > 0), `group ${g.no} has an empty side`);
  const nos = groups.map((g) => g.no);
  assert.equal(nos.length, new Set(nos).size, "duplicate group numbers");
}

test("planSizes handles even, odd and team splits", () => {
  assert.deepEqual(planSizes(40, 2, 2), Array(20).fill(2));
  assert.deepEqual(planSizes(37, 2, 2).sort(), [...Array(17).fill(2), 3].sort());
  assert.deepEqual(planSizes(38, 4, 2).sort(), [...Array(8).fill(4), 3, 3].sort());
  assert.deepEqual(planSizes(38, 4, 2, "larger").sort(), [...Array(7).fill(4), 5, 5].sort());
  assert.deepEqual(planSizes(3, 2, 2), [3]);
  assert.deepEqual(planSizes(5, 4, 2).sort(), [2, 3]);
  assert.deepEqual(planSizes(5, 4, 2, "larger"), [5]);
  assert.deepEqual(splitSides(3, 2), [2, 1]);
  assert.deepEqual(splitSides(5, 2), [3, 2]);
});

test("10 rounds of pairs for 40 students never repeat an opponent", () => {
  const rng = makeRng(1), rounds = [], opts = { groupSize: 2, sides: 2 };
  for (let r = 0; r < 10; r++) {
    const g = generateGroups(people(40), opts, rounds, rng);
    assertValid(g, people(40), 2);
    const rd = round(g, opts);
    assert.equal(repeatOpponents(rd, rounds).length, 0, `repeat in round ${r + 1}`);
    rounds.push(rd);
  }
});

test("mixed formats (pairs and 2v2 teams) still avoid repeat opponents", () => {
  const rng = makeRng(2), rounds = [];
  const formats = [[2, 2], [2, 2], [4, 2], [2, 2], [4, 2], [2, 2], [2, 2], [4, 2]];
  for (const [groupSize, sides] of formats) {
    const opts = { groupSize, sides };
    const present = people(40).filter(() => rng() > 0.08);
    const g = generateGroups(present, opts, rounds, rng);
    assertValid(g, present, sides);
    const rd = round(g, opts);
    assert.equal(repeatOpponents(rd, rounds).length, 0);
    rounds.push(rd);
  }
});

test("one absence: partner joins a trio, every other pair is untouched", () => {
  const rng = makeRng(3), opts = { groupSize: 2, sides: 2 };
  const all = people(40);
  const start = generateGroups(all, opts, [], rng);
  const victim = start[4].sides[0].ids[0], partner = start[4].sides[1].ids[0];
  const present = all.filter((x) => x !== victim);
  const fixed = repairGroups(round(start, opts), present, [], rng);
  assertValid(fixed, present, 2);
  assert.deepEqual(sizes(fixed), [...Array(18).fill(2), 3].sort());
  const moved = diffSeats(start, fixed);
  assert.deepEqual(moved.map((m) => m.id), [partner], "only the stranded partner moves");
});

test("second absence breaks up the trio into two clean pairs", () => {
  const rng = makeRng(4), opts = { groupSize: 2, sides: 2 };
  const all = people(40);
  const start = generateGroups(all, opts, [], rng);
  let present = all.filter((x) => x !== start[0].sides[0].ids[0]);
  const one = repairGroups(round(start, opts), present, [], rng);
  const trio = one.find((g) => g.sides.flatMap((s) => s.ids).length === 3);
  const other = one.find((g) => g !== trio && g.no !== start[0].no);
  present = present.filter((x) => x !== other.sides[0].ids[0]);
  const two = repairGroups(round(one, opts, start), present, [], rng);
  assertValid(two, present, 2);
  assert.deepEqual(sizes(two), Array(19).fill(2));
  // The original pair inside the trio stays together.
  const orig = trio.sides.flatMap((s) => s.ids).filter((id) => start.some((g) => g.no === trio.no && ids([g]).includes(id)));
  assert.ok(two.some((g) => orig.every((id) => ids([g]).includes(id))), "original pair kept");
});

test("the original pair inside a patched trio is kept (many seeds)", () => {
  const opts = { groupSize: 2, sides: 2 }, all = people(40);
  for (let seed = 100; seed < 160; seed++) {
    const rng = makeRng(seed);
    const start = generateGroups(all, opts, [], rng);
    let present = all.filter((x) => x !== start[0].sides[0].ids[0]);
    const one = repairGroups(round(start, opts), present, [], rng);
    const trio = one.find((g) => ids([g]).length === 3);
    const origPair = ids(start.filter((g) => g.no === trio.no));
    const other = one.find((g) => g !== trio && ids([g]).length === 2 && g.no !== start[0].no);
    present = present.filter((x) => x !== other.sides[0].ids[0]);
    const two = repairGroups(round(one, opts, start), present, [], rng);
    assert.ok(two.some((g) => origPair.every((id) => ids([g]).includes(id))), `seed ${seed}: original pair split`);
  }
});

test("late arrival rejoins and rebalances", () => {
  const rng = makeRng(5), opts = { groupSize: 2, sides: 2 };
  const all = people(40), late = "p07";
  const present = all.filter((x) => x !== late);
  const start = generateGroups(present, opts, [], rng); // 39: one trio
  const fixed = repairGroups(round(start, opts), all, [], rng);
  assertValid(fixed, all, 2);
  assert.deepEqual(sizes(fixed), Array(20).fill(2));
});

test("2v2 team losing one member keeps the rest on their sides", () => {
  const rng = makeRng(6), opts = { groupSize: 4, sides: 2 };
  const all = people(40);
  const start = generateGroups(all, opts, [], rng);
  const g = start[2];
  const gone = g.sides[0].ids[0], stays = g.sides[0].ids[1];
  const present = all.filter((x) => x !== gone);
  const fixed = repairGroups(round(start, opts), present, [], rng);
  assertValid(fixed, present, 2);
  const ng = fixed.find((x) => x.no === g.no);
  assert.deepEqual(ng.sides[0].ids, [stays]);
  assert.deepEqual([...ng.sides[1].ids].sort(), [...g.sides[1].ids].sort());
  assert.equal(diffSeats(start, fixed).length, 0);
});

test("fixes avoid repeat opponents when there is a clean option", () => {
  const rng = makeRng(7), opts = { groupSize: 2, sides: 2 }, all = people(40), rounds = [];
  for (let r = 0; r < 6; r++) rounds.push(round(generateGroups(all, opts, rounds, rng), opts));
  let cur = round(generateGroups(all, opts, rounds, rng), opts);
  let present = all.slice();
  for (let k = 0; k < 7; k++) {
    const gone = present[Math.floor(rng() * present.length)];
    present = present.filter((x) => x !== gone);
    cur = round(repairGroups(cur, present, rounds, rng), opts);
    assertValid(cur.groups, present, 2);
    assert.equal(repeatOpponents(cur, rounds).length, 0, `repeat after absence ${k + 1}`);
  }
});

test("random absences and late arrivals keep every round valid", () => {
  const rng = makeRng(8);
  for (let trial = 0; trial < 60; trial++) {
    const groupSize = [2, 2, 3, 4, 6][trial % 5], sides = groupSize === 3 ? 3 : 2;
    const opts = { groupSize, sides, leftover: trial % 2 ? "larger" : "smaller" };
    const all = people(30 + (trial % 12));
    let present = all.filter(() => rng() > 0.1);
    let cur = round(generateGroups(present, opts, [], rng), opts);
    assertValid(cur.groups, present, sides);
    for (let step = 0; step < 10; step++) {
      const absent = all.filter((x) => !present.includes(x));
      if (absent.length && rng() < 0.3) present = [...present, absent[Math.floor(rng() * absent.length)]];
      else present = present.filter((x) => x !== present[Math.floor(rng() * present.length)]);
      cur = round(repairGroups(cur, present, [], rng), opts);
      assertValid(cur.groups, present, sides);
    }
  }
});

test("a skipped (didn't run) round's opponents can be paired again", () => {
  // Four people have exactly three ways to pair up. Rounds 2 and 3 use two of them.
  // Round 1 used the third, so with every round counted, any pairing is a repeat.
  const opts = { groupSize: 2, sides: 2 };
  const g = (...pairs) => pairs.map(([a, b], i) => ({ no: i + 1, sides: [{ ids: [a] }, { ids: [b] }] }));
  const r1 = round(g(["p1", "p2"], ["p3", "p4"]), opts);
  const r2 = round(g(["p1", "p3"], ["p2", "p4"]), opts);
  const r3 = round(g(["p1", "p4"], ["p2", "p3"]), opts);
  const all = ["p1", "p2", "p3", "p4"];
  const pairsOf = (groups) => groups.map((x) => ids([x]).sort().join("-")).sort();

  assert.ok(repeatOpponents(round(generateGroups(all, opts, [r1, r2, r3], makeRng(1)), opts), [r1, r2, r3]).length > 0,
    "with all rounds counted, a repeat is unavoidable");

  const skipped = { ...r1, skipped: true };
  assert.equal(repeatOpponents(r1, [skipped]).length, 0, "skipped round's matchups are not repeats");
  for (let seed = 1; seed <= 20; seed++) {
    const next = generateGroups(all, opts, [skipped, r2, r3], makeRng(seed));
    assert.deepEqual(pairsOf(next), ["p1-p2", "p3-p4"], `seed ${seed}: should reuse the skipped round's pairs`);
    assert.equal(repeatOpponents(round(next, opts), [skipped, r2, r3]).length, 0);
  }

  // Live fixes ignore skipped rounds too: p2 is absent, so p1 and p3/p4 regroup.
  // p3 faced p1 in round 2 (counted); p1 and p4 faced in round 3 (skipped now), so p4 may join p1.
  const cur = round(g(["p1", "p2"], ["p3", "p4"]), opts);
  const forced = repairGroups(cur, ["p1", "p3", "p4"], [r2, r3], makeRng(2));
  assert.ok(repeatOpponents(round(forced, opts), [r2, r3]).length > 0, "counted: p1 must face p3 or p4 again");
  const fixed = repairGroups(cur, ["p1", "p3", "p4"], [r2, { ...r3, skipped: true }], makeRng(2));
  assert.equal(repeatOpponents(round(fixed, opts), [r2, { ...r3, skipped: true }]).length, 0);
});

test("parseRoster reads lists, 'Last, First' and Canvas-style CSV", () => {
  assert.deepEqual(parseRoster("Ana Diaz\n\n2. Ben Ito\nana diaz\n"), ["Ana Diaz", "Ben Ito"]);
  assert.deepEqual(parseRoster("Diaz, Ana\nIto, Ben"), ["Ana Diaz", "Ben Ito"]);
  const csv = 'Student,ID,SIS User ID,Section\n    Points Possible,,,\n"Diaz, Ana",101,ana,NEG 1\n"Ito, Ben",102,ben,NEG 1\n';
  assert.deepEqual(parseRoster(csv), ["Ana Diaz", "Ben Ito"]);
  assert.deepEqual(parseRoster("First Name,Last Name\nAna,Diaz\nBen,Ito"), ["Ana Diaz", "Ben Ito"]);
});


// Roll call the professor's way: mark people out without reshuffling, then "Pair up" once at the end.
const markOut = (groups, gone) => groups
  .map((g) => ({ ...g, sides: g.sides.map((s) => ({ ids: s.ids.filter((id) => !gone.includes(id)) })) }))
  .filter((g) => g.sides.some((s) => s.ids.length));

test("pair up: absences in row 2 and row 14 pair the two leftovers, nothing else moves", () => {
  const rng = makeRng(21), opts = { groupSize: 2, sides: 2 }, all = people(40);
  const start = generateGroups(all, opts, [], rng);
  const g2 = start.find((g) => g.no === 2), g14 = start.find((g) => g.no === 14);
  const gone = [g2.sides[0].ids[0], g14.sides[1].ids[0]];
  const left = [g2.sides[1].ids[0], g14.sides[0].ids[0]];
  const present = all.filter((x) => !gone.includes(x));
  const during = round(markOut(start, gone), opts, start);
  assert.deepEqual(needsPartner(during, present).sort(), left.sort());
  const after = pairUp(during, present, [], rng);
  assertValid(after, present, 2);
  assert.deepEqual(sizes(after), Array(19).fill(2));
  assert.ok(after.some((g) => left.every((id) => ids([g]).includes(id))), "the two leftovers are paired together");
  assert.deepEqual(diffSeats(start, after).map((d) => d.id).filter((id) => !left.includes(id)), [], "nobody else moved");
  assert.deepEqual(needsPartner(round(after, opts), present), []);
});

test("pair up: if the two leftovers already faced each other, it finds a new matchup instead", () => {
  const rng = makeRng(22), opts = { groupSize: 2, sides: 2 }, all = people(40);
  const start = generateGroups(all, opts, [], rng);
  const g2 = start.find((g) => g.no === 2), g14 = start.find((g) => g.no === 14);
  const gone = [g2.sides[0].ids[0], g14.sides[1].ids[0]];
  const a = g2.sides[1].ids[0], b = g14.sides[0].ids[0];
  const history = [round([{ no: 1, sides: [{ ids: [a] }, { ids: [b] }] }], opts)]; // a and b met before
  const present = all.filter((x) => !gone.includes(x));
  const after = pairUp(round(markOut(start, gone), opts, start), present, history, rng);
  assertValid(after, present, 2);
  assert.equal(repeatOpponents(round(after, opts), history).length, 0, "no repeat matchup");
  assert.ok(diffSeats(start, after).length <= 4, "only a few seats change");
});

test("pair up: three leftovers become one trio", () => {
  const rng = makeRng(23), opts = { groupSize: 2, sides: 2 }, all = people(40);
  const start = generateGroups(all, opts, [], rng);
  const gone = [3, 9, 17].map((no) => start.find((g) => g.no === no).sides[0].ids[0]);
  const present = all.filter((x) => !gone.includes(x));
  const after = pairUp(round(markOut(start, gone), opts, start), present, [], rng);
  assertValid(after, present, 2);
  assert.deepEqual(sizes(after), [...Array(17).fill(2), 3].sort());
});

test("pair up: 2 vs 2 teams missing one person stay as 2 vs 1, no pairing needed", () => {
  const rng = makeRng(24), opts = { groupSize: 4, sides: 2 }, all = people(40);
  const start = generateGroups(all, opts, [], rng);
  const gone = [start[0].sides[0].ids[0]];
  const present = all.filter((x) => !gone.includes(x));
  assert.deepEqual(needsPartner(round(markOut(start, gone), opts, start), present), []);
});
