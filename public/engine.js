// Pairing engine: pure functions, no DOM, no storage.
// A round's groups look like: [{ no: 1, sides: [{ ids: ["s1"] }, { ids: ["s2"] }] }]
// Only people on opposite sides of the same group count as "faced" (repeat opponents).
// Teammates may repeat; it is a small soft penalty so the tool still mixes people.

const W_OPP = 1000;   // facing someone you already faced
const W_MATE = 3;     // teaming with someone you already teamed with
const W_KEEP = 2;     // reward for keeping people together during a live fix
const W_BASE = 6;     // extra reward when they were together in the round's original groups

export function makeRng(seed) {
  if (seed == null) return Math.random;
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const key = (a, b) => (a < b ? a + "|" + b : b + "|" + a);

/** Smallest workable group: every side needs at least one person. */
export function minGroupSize(size, sides) {
  return Math.max(sides, size >= 2 ? 2 : 1);
}

function balanced(n, g) {
  const base = Math.floor(n / g), extra = n % g;
  return Array.from({ length: g }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Group sizes for n people. When n does not divide evenly:
 *  - "smaller" (default): add a group, so some groups are one short,
 *    as long as each short group can still fill every side.
 *  - "larger": keep the group count, so some groups get one extra person.
 */
export function planSizes(n, size, sides, leftover = "smaller") {
  if (n <= 0) return [];
  const min = minGroupSize(size, sides);
  if (n <= size || n < min * 2) return [n];
  if (n % size === 0) return balanced(n, n / size);
  const up = Math.ceil(n / size), down = Math.max(1, Math.floor(n / size));
  if (leftover !== "larger" && Math.floor(n / up) >= min) return balanced(n, up);
  return balanced(n, down);
}

/** Split a group of `size` across `sides` as evenly as possible, larger sides first. */
export function splitSides(size, sides) {
  return balanced(size, Math.min(sides, Math.max(size, 1))).concat(
    Array(Math.max(0, sides - size)).fill(0)
  );
}

/** Count past opponents and teammates from a list of rounds. Rounds marked `skipped` ("didn't run") don't count. */
export function buildHistory(rounds) {
  const opp = new Map(), mate = new Map();
  for (const r of rounds || []) {
    if (r.skipped) continue;
    for (const g of r.groups || []) {
      const sides = g.sides.map((s) => s.ids);
      for (let i = 0; i < sides.length; i++) {
        for (const a of sides[i]) {
          for (const b of sides[i]) if (a < b) mate.set(key(a, b), (mate.get(key(a, b)) || 0) + 1);
          for (let j = i + 1; j < sides.length; j++)
            for (const b of sides[j]) opp.set(key(a, b), (opp.get(key(a, b)) || 0) + 1);
        }
      }
    }
  }
  return { opp, mate };
}

function groupCost(sides, ctx) {
  const rel = ctx.together;
  let c = 0;
  for (let i = 0; i < sides.length; i++) {
    const si = sides[i];
    for (let x = 0; x < si.length; x++) {
      const a = si[x];
      for (let y = x + 1; y < si.length; y++) {
        const k = key(a, si[y]);
        c += W_MATE * (ctx.mate.get(k) || 0);
        if (rel && rel.has(k)) { const t = rel.get(k); c -= t.rel === "same" ? t.w : t.w / 2; }
      }
      for (let j = i + 1; j < sides.length; j++) {
        for (const b of sides[j]) {
          const k = key(a, b);
          c += W_OPP * (ctx.opp.get(k) || 0);
          if (rel && rel.has(k)) { const t = rel.get(k); c -= t.rel === "opp" ? t.w : t.w / 2; }
        }
      }
    }
  }
  return c;
}

/**
 * Put `ids` into groups of the given sizes, minimising repeat opponents.
 * Random restarts plus swap-based local search; returns an array of groups,
 * each an array of sides, each an array of ids.
 */
export function optimize(ids, sizes, sides, ctx, rng = Math.random, effort = 1) {
  const shapes = sizes.map((s) => splitSides(s, sides));
  const slots = [];
  shapes.forEach((sh, g) => sh.forEach((cap, s) => { for (let i = 0; i < cap; i++) slots.push([g, s]); }));
  if (slots.length !== ids.length) throw new Error("sizes do not match people");
  if (!ids.length) return [];

  let best = null, bestCost = Infinity;
  let floor = 0; // best possible score
  if (ctx.together) for (const t of ctx.together.values()) floor -= t.w;
  const restarts = Math.max(3, Math.round(10 * effort));
  const iters = Math.max(400, Math.round(ids.length * 120 * effort));

  for (let r = 0; r < restarts && bestCost > floor; r++) {
    const order = shuffle(ids, rng);
    const groups = shapes.map((sh) => sh.map(() => []));
    const where = new Map();
    order.forEach((id, i) => {
      const [g, s] = slots[i];
      where.set(id, [g, s, groups[g][s].length]);
      groups[g][s].push(id);
    });
    const gc = groups.map((g) => groupCost(g, ctx));
    let total = gc.reduce((a, b) => a + b, 0);
    let temp = 6;

    for (let it = 0; it < iters && total > floor; it++) {
      const a = order[Math.floor(rng() * order.length)];
      const b = order[Math.floor(rng() * order.length)];
      const [ga, sa, ia] = where.get(a), [gb, sb, ib] = where.get(b);
      if (ga === gb && sa === sb) continue;
      groups[ga][sa][ia] = b; groups[gb][sb][ib] = a;
      const na = groupCost(groups[ga], ctx);
      const nb = ga === gb ? na : groupCost(groups[gb], ctx);
      const delta = ga === gb ? na - gc[ga] : na + nb - gc[ga] - gc[gb];
      if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
        gc[ga] = na; if (ga !== gb) gc[gb] = nb;
        total += delta;
        where.set(a, [gb, sb, ib]); where.set(b, [ga, sa, ia]);
      } else {
        groups[ga][sa][ia] = a; groups[gb][sb][ib] = b;
      }
      temp = Math.max(0.05, temp * 0.999);
    }
    if (total < bestCost) { bestCost = total; best = groups.map((g) => g.map((s) => s.slice())); }
  }
  return best;
}

/** Pairs in a round who already faced each other in another round. */
export function repeatOpponents(round, otherRounds) {
  const { opp } = buildHistory(otherRounds);
  const out = [];
  for (const g of round.groups) {
    const sides = g.sides.map((s) => s.ids);
    for (let i = 0; i < sides.length; i++)
      for (let j = i + 1; j < sides.length; j++)
        for (const a of sides[i]) for (const b of sides[j])
          if (opp.get(key(a, b))) out.push({ group: g.no, a, b });
  }
  return out;
}

const toGroups = (arr, nos) =>
  arr.map((sides, i) => ({ no: nos[i], sides: sides.map((ids) => ({ ids })) }));

/** Make a new round's groups for the present people. */
export function generateGroups(presentIds, opts, otherRounds, rng = Math.random) {
  const { groupSize, sides, leftover } = opts;
  const sizes = planSizes(presentIds.length, groupSize, sides, leftover);
  const ctx = buildHistory(otherRounds);
  const arr = optimize(presentIds, sizes, sides, ctx, rng, 1.5);
  return toGroups(arr, arr.map((_, i) => i + 1));
}

function isComplete(g, round) {
  const min = minGroupSize(round.groupSize, round.sides);
  const size = g.sides.reduce((n, s) => n + s.ids.length, 0);
  if (round.sides > 1 && g.sides.some((s) => s.ids.length === 0)) return false;
  return size >= min && size === round.groupSize;
}

/**
 * Live fix after attendance changes. `presentIds` is everyone who should be in
 * the round now. Groups that are still full and untouched stay exactly as they are.
 * Everyone else (stranded partners, late arrivals, short or patched groups)
 * is regrouped, keeping people together where possible and avoiding repeat opponents.
 */
export function repairGroups(round, presentIds, otherRounds, rng = Math.random, force = null) {
  const present = new Set(presentIds);
  const leftover = round.leftover || "smaller";
  const groups = round.groups.map((g) => ({
    no: g.no,
    sides: g.sides.map((s) => ({ ids: s.ids.filter((id) => present.has(id)) })),
  }));
  const placed = new Set(groups.flatMap((g) => g.sides.flatMap((s) => s.ids)));
  const unplaced = presentIds.filter((id) => !placed.has(id));

  const keep = [], pool = [...unplaced], freedNos = [], together = new Map();
  const relations = (gs, fn) => gs.forEach((g) => g.sides.forEach((s, i) => g.sides.forEach((t, j) => {
    for (const a of s.ids) for (const b of t.ids) if (a < b) fn(key(a, b), i === j ? "same" : "opp");
  })));
  const baseRel = new Map();
  relations(round.base || [], (k, rel) => baseRel.set(k, rel));
  for (const g of groups) {
    const ids = g.sides.flatMap((s) => s.ids);
    if (ids.length && isComplete(g, round) && !(force && force.has(g.no))) { keep.push(g); continue; }
    freedNos.push(g.no);
    relations([g], (k, rel) => together.set(k, { rel, w: W_KEEP + (baseRel.get(k) === rel ? W_BASE : 0) }));
    pool.push(...ids);
  }
  if (!pool.length) return groups.filter((g) => g.sides.some((s) => s.ids.length));

  const ctx = { ...buildHistory(otherRounds), together };
  const min = minGroupSize(round.groupSize, round.sides);

  // Too few loose people to form a group: slot each into the best full group.
  if (pool.length < min && keep.length) {
    for (const id of pool) {
      let bestG = null, bestS = 0, bestCost = Infinity;
      for (const g of shuffle(keep, rng)) {
        const size = g.sides.reduce((n, s) => n + s.ids.length, 0);
        const small = Math.min(...g.sides.map((s) => s.ids.length));
        g.sides.forEach((s, si) => {
          if (s.ids.length !== small) return;
          const trial = g.sides.map((x, xi) => (xi === si ? [...x.ids, id] : x.ids));
          const c = groupCost(trial, ctx) - groupCost(g.sides.map((x) => x.ids), ctx) + size * 2;
          if (c < bestCost) { bestCost = c; bestG = g; bestS = si; }
        });
      }
      bestG.sides[bestS].ids.push(id);
    }
    return keep.sort((a, b) => a.no - b.no);
  }

  const sizes = planSizes(pool.length, round.groupSize, round.sides, leftover);
  const prevSide = new Map();
  for (const g of round.groups) g.sides.forEach((s, i) => s.ids.forEach((id) => prevSide.set(id, i)));
  const arr = optimize(pool, sizes, round.sides, ctx, rng, 1).map((sides) => keepSideLabels(sides, prevSide));

  // Reuse group numbers: give each new group the freed number it overlaps most.
  const oldMembers = new Map(
    round.groups.filter((g) => freedNos.includes(g.no)).map((g) => [g.no, new Set(g.sides.flatMap((s) => s.ids))])
  );
  const used = new Set(keep.map((g) => g.no));
  const nos = arr.map(() => null);
  const pairs = [];
  arr.forEach((sides, i) => {
    const ids = sides.flat();
    for (const [no, set] of oldMembers) pairs.push([ids.filter((id) => set.has(id)).length, i, no]);
  });
  pairs.sort((a, b) => b[0] - a[0] || a[2] - b[2]);
  for (const [overlap, i, no] of pairs) {
    if (overlap === 0 || nos[i] != null || used.has(no)) continue;
    nos[i] = no; used.add(no);
  }
  let next = 1;
  for (let i = 0; i < nos.length; i++) {
    if (nos[i] != null) continue;
    const spare = freedNos.filter((n) => !used.has(n)).sort((a, b) => a - b)[0];
    if (spare != null) nos[i] = spare;
    else { while (used.has(next)) next++; nos[i] = next; }
    used.add(nos[i]);
  }
  return [...keep, ...toGroups(arr, nos)].sort((a, b) => a.no - b.no);
}

// Sides are labels (Side A, Side B). After regrouping, order a group's sides so
// as many people as possible keep the side they were already on.
function keepSideLabels(sides, prevSide) {
  let best = sides, bestScore = -1;
  for (const perm of permutations(sides.map((_, i) => i))) {
    const cand = perm.map((i) => sides[i]);
    const score = cand.reduce((n, ids, i) => n + ids.filter((id) => prevSide.get(id) === i).length, 0);
    if (score > bestScore) { bestScore = score; best = cand; }
  }
  return best;
}

function permutations(a) {
  if (a.length <= 1) return [a];
  if (a.length > 5) return [a];
  return a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
}

/** Where each person sits: id -> { no, side }. */
export function seatMap(groups) {
  const m = new Map();
  for (const g of groups) g.sides.forEach((s, si) => s.ids.forEach((id) => m.set(id, { no: g.no, side: si })));
  return m;
}

/** People whose group or side changed between two versions of a round. */
export function diffSeats(before, after) {
  const a = seatMap(before), b = seatMap(after), out = [];
  for (const [id, to] of b) {
    const from = a.get(id);
    if (!from || from.no !== to.no || from.side !== to.side) out.push({ id, from: from || null, to });
  }
  return out;
}

/** Everyone a person has faced or teamed with, round by round. */
export function personHistory(id, rounds) {
  const out = [];
  for (const r of rounds) {
    for (const g of r.groups) {
      const si = g.sides.findIndex((s) => s.ids.includes(id));
      if (si < 0) continue;
      out.push({
        round: r,
        group: g.no,
        side: si,
        mates: g.sides[si].ids.filter((x) => x !== id),
        opponents: g.sides.filter((_, i) => i !== si).flatMap((s) => s.ids),
      });
    }
  }
  return out;
}

/** Parse a pasted or uploaded roster: one name per line, "Last, First", or a CSV with a name column. */
export function parseRoster(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const rows = lines.map(splitRow);
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (re) => header.findIndex((h) => re.test(h));
  const first = col(/^(first|first name|preferred name|given name)$/);
  const last = col(/^(last|last name|surname|family name)$/);
  const full = col(/^(name|student|student name|full name|sortable name)$/);
  let names;
  if (first >= 0 && last >= 0) names = rows.slice(1).map((r) => `${r[first] || ""} ${r[last] || ""}`);
  else if (full >= 0 && rows[0].length > 1) names = rows.slice(1).map((r) => flipName(r[full] || ""));
  else if (lines.every((l) => !l.includes("\t") && (l.match(/,/g) || []).length <= 1)) names = lines.map(flipName);
  else names = rows.map((r) => flipName(r[0] || ""));
  const seen = new Set(), out = [];
  for (let n of names) {
    n = n.replace(/^\s*\d+[.)]\s*/, "").replace(/\s+/g, " ").trim();
    if (!n || /^(name|student|points possible|test student)\b/i.test(n)) continue;
    const k = n.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); out.push(n);
  }
  return out;
}

function flipName(n) {
  const m = n.trim().match(/^([^,]+),\s*(.+)$/);
  return m ? `${m[2].trim()} ${m[1].trim()}` : n;
}

function splitRow(line) {
  if (line.includes("\t")) return line.split("\t");
  const cells = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { cells.push(cur); cur = ""; }
    else cur += ch;
  }
  cells.push(cur);
  return cells;
}

/** Opponent pairs inside `groups` who already faced each other in `opp` (from buildHistory). */
function countRepeats(groups, opp) {
  let n = 0;
  for (const g of groups) {
    const sides = g.sides.map((s) => s.ids);
    for (let i = 0; i < sides.length; i++)
      for (let j = i + 1; j < sides.length; j++)
        for (const a of sides[i]) for (const b of sides[j]) if (opp.get(key(a, b))) n++;
  }
  return n;
}

/**
 * "Pair up" after roll call: regroup everyone who lost a partner (and anyone not seated).
 * If that would put two people who already faced each other together, it also tries
 * pulling one to three nearby full groups into the shuffle to find a fully new matchup,
 * changing as few seats as possible.
 */
export function pairUp(round, presentIds, otherRounds, rng = Math.random) {
  const { opp } = buildHistory(otherRounds);
  const score = (groups) => [countRepeats(groups, opp), diffSeats(round.groups, groups).length];
  let best = repairGroups(round, presentIds, otherRounds, rng);
  let [bestRep, bestMoved] = score(best);
  if (!bestRep) return best;
  const present = new Set(presentIds);
  const full = round.groups
    .filter((g) => isComplete({ ...g, sides: g.sides.map((s) => ({ ids: s.ids.filter((id) => present.has(id)) })) }, round))
    .map((g) => g.no);
  for (let t = 0; t < 60 && bestRep && full.length; t++) {
    const k = 1 + (t % 3);
    const force = new Set(shuffle(full, rng).slice(0, k));
    const cand = repairGroups(round, presentIds, otherRounds, rng, force);
    const [rep, moved] = score(cand);
    if (rep < bestRep || (rep === bestRep && moved < bestMoved)) { best = cand; bestRep = rep; bestMoved = moved; }
  }
  return best;
}

/** People who are here but have nobody to negotiate against: alone on a table, or not seated. */
export function needsPartner(round, presentIds) {
  const seated = new Set(round.groups.flatMap((g) => g.sides.flatMap((s) => s.ids)));
  const out = presentIds.filter((id) => !seated.has(id));
  const min = minGroupSize(round.groupSize, round.sides);
  for (const g of round.groups) {
    const ids = g.sides.flatMap((s) => s.ids);
    const broken = round.sides > 1 ? g.sides.some((s) => !s.ids.length) : ids.length < min;
    if (ids.length && broken) out.push(...ids);
  }
  return out;
}
