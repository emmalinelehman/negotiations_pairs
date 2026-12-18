import {
  generateGroups, repairGroups, repeatOpponents, diffSeats, personHistory,
  parseRoster, planSizes, splitSides, makeRng, pairUp, needsPartner,
} from "./engine.js";
import { openStore, recent, newId, reportToDefault } from "./store.js";
import { createSync } from "./sync.js";

{
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app"), topRight = $("#top-right"), bandMain = $("#band-main");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const clock = (t) => { const d = new Date(t); return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); };
const niceDate = (s) => { if (!s) return ""; const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString([], { month: "short", day: "numeric" }); };
const LETTERS = "ABCDEF";

let store = null, sync = null, sid = null, doc = null, unsub = null, loadError = null;
const ui = {
  tab: "today", setup: false, sel: null, changed: new Set(), moved: new Set(), animate: null,
  pane: "roll", // phone only (under 900px): which half of Today is showing, "roll" or "groups"
  present: null, filter: "", lookup: "", armed: null, draft: null, paste: "", homeName: "",
  openHist: new Set(), // History rounds the user has expanded, kept open across re-renders
  openLink: false,      // home page: "Open a link someone shared" expanded
  importOpen: false,    // roster: "Import list" panel open
  addOne: "",           // roster: the inline "Add a student" field
  editRoles: false,     // Today: role-name editor open
  moreOpen: false,      // Today: "More" menu open
  absOpen: false,       // Today: absences panel open
  logOpen: false,       // Today: full change log open
  zoom: 1,              // projector board: +/- on top of fit-to-screen
  tapMode: "out",       // Today board: tapping a name marks it out, or selects it for a swap
};
const undoStack = [];

/* ---------- small helpers ---------- */
const current = () => (doc && doc.rounds.length ? doc.rounds[doc.rounds.length - 1] : null);
// Rounds that count toward "already faced": every other round except ones marked "didn't run".
const others = (d, r) => d.rounds.filter((x) => x.id !== r.id && !x.skipped);
const presentIds = (r) => r.members.filter((id) => !r.absent.includes(id));
const nameMap = (d = doc) => new Map((d?.roster || []).map((s) => [s.id, s.name]));
const nameOf = (id, d = doc) => nameMap(d).get(id) || "Removed student";
const sideName = (r, i) => (r.sideNames && r.sideNames[i]) || `Side ${LETTERS[i]}`;
const roleName = (r, i) => r.sideNames?.[i]?.trim() || `Role ${LETTERS[i]}`;
const fmtLabel = (r) => {
  if (r.sides === 1) return `Teams of ${r.groupSize}`;
  if (r.groupSize === 2 && r.sides === 2) return "Pairs";
  return `Groups of ${r.groupSize} (${splitSides(r.groupSize, r.sides).join(" vs ")})`;
};
const lastName = (n) => n.trim().split(/\s+/).slice(-1)[0].toLowerCase();
// Summary kept in this browser's section list, for the home page cards.
const sectionMeta = (d) => ({
  students: (d.roster || []).filter((s) => s.active).length,
  rounds: (d.rounds || []).length,
  lastRound: (d.rounds || []).reduce((m, r) => (r.date && r.date > m ? r.date : m), "") || null,
});

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600);
}

// Apply an edit to the screen now and save it in the background (see sync.js).
// `fn` runs once here and again on the server copy when it saves, so it must be deterministic:
// pass seeds, ids and timestamps in from outside (newSeed(), newId(), Date.now() before calling).
function commit(fn, after) {
  let res;
  try { res = sync.apply(sid, fn); }
  catch (e) { console.error(e); toast(e.message || "Could not make that change."); return; }
  doc = sync.view(sid);
  if (after) after(res);
  render();
}
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

/* ---------- save status in the header ---------- */
// Quiet by default: nothing shows for normal quick saves. "Saving…" appears only if a save takes
// over 2 seconds, "Not saved, retrying…" while saves are failing, then "Saved" once they go through.
let slowT = 0, clearT = 0;
function showSaveState(state) {
  const el = $("#save-status"), was = el.dataset.state || "";
  const set = (text, cls, ms) => {
    clearTimeout(clearT);
    el.textContent = text; el.dataset.state = cls;
    el.title = cls === "retrying" ? "Your changes are kept on this device and will save when the connection comes back." : "";
    if (ms) clearT = setTimeout(() => set("", ""), ms);
  };
  clearTimeout(slowT);
  if (state === "retrying") set("Not saved, retrying…", "retrying");
  else if (state === "saved") set("Saved", "saved", 3000);
  else if (state === "saving") {
    if (was === "retrying" || was === "saving") set("Saving…", "saving");
    else slowT = setTimeout(() => set("Saving…", "saving"), 2000);
  } else if (was === "saving") set("Saved", "saved", 2000);
  else if (was !== "saved") set("", "");
}

function arm(key) {
  if (ui.armed === key) { ui.armed = null; return true; }
  ui.armed = key; render();
  clearTimeout(arm.t); arm.t = setTimeout(() => { ui.armed = null; render(); }, 4000);
  return false;
}

function snap(r) { return structuredClone({ groups: r.groups, base: r.base || r.groups, absent: r.absent, members: r.members, log: r.log, away: r.away || {} }); }
function pushUndo(label, roundId, s) { undoStack.push({ sid, roundId, label, s }); if (undoStack.length > 40) undoStack.shift(); }
function lastUndo() { const r = current(); const u = undoStack[undoStack.length - 1]; return u && r && u.sid === sid && u.roundId === r.id ? u : null; }

function markChanged(before, after, extraNos = []) {
  const diff = diffSeats(before, after);
  ui.changed = new Set([...diff.map((d) => d.to.no), ...extraNos]);
  ui.moved = new Set(diff.map((d) => d.id));
  ui.animate = new Set(ui.moved); // the next render slides these name cards into their new seats
  return diff;
}

function describeMoves(diff, r, d) {
  return diff.map(({ id, from, to }) => {
    const where = `Group ${to.no}${r.sides > 1 ? `, ${sideName(r, to.side)}` : ""}`;
    if (!from) return `${nameOf(id, d)} seated in ${where}.`;
    if (from.no === to.no) return `${nameOf(id, d)} switched to ${sideName(r, to.side)} in Group ${to.no}.`;
    return `${nameOf(id, d)}: Group ${from.no} → ${where}.`;
  }).join(" ");
}

/* ---------- actions ---------- */
function createRound(opts) {
  const rid = newId(10), date = today(), at = Date.now(), seed = newSeed();
  commit((d) => {
    const members = d.roster.filter((s) => s.active).map((s) => s.id);
    const groups = generateGroups(members, opts, d.rounds, makeRng(seed)); // skips "didn't run" rounds
    const no = d.rounds.reduce((m, r) => Math.max(m, r.no || 0), 0) + 1;
    d.rounds.push({
      id: rid, no, title: opts.title.trim(), date,
      groupSize: opts.groupSize, sides: opts.sides, sideNames: opts.sideNames.slice(0, opts.sides), leftover: opts.leftover,
      members, absent: [], groups, base: groups,
      log: [{ at, text: `Made ${groups.length} groups for ${members.length} students.` }],
    });
  }, () => { ui.setup = false; ui.changed = new Set(); ui.moved = new Set(); ui.sel = null; toast("Groups are ready. Mark anyone absent as you take roll."); });
}

// Roll call: marking someone out just takes them off their table. Nobody else moves until
// "Pair up", so the rows stay put while the professor is calling them. Marking someone back
// in returns them to the seat they left, if it's still there.
function setAbsent(id, absent) {
  const r0 = current(); if (!r0) return;
  const at = Date.now();
  commit((d) => {
    const r = d.rounds.find((x) => x.id === r0.id); if (!r) return null;
    const s = snap(r), before = structuredClone(r.groups);
    r.away ||= {};
    let wasNo = null;
    if (absent) {
      if (!r.absent.includes(id)) r.absent.push(id);
      for (const g of r.groups) g.sides.forEach((sd, si) => {
        if (sd.ids.includes(id)) { wasNo = g.no; r.away[id] = { no: g.no, side: si }; sd.ids = sd.ids.filter((x) => x !== id); }
      });
      r.groups = r.groups.filter((g) => g.sides.some((sd) => sd.ids.length));
    } else {
      r.absent = r.absent.filter((x) => x !== id);
      if (!r.members.includes(id)) r.members.push(id);
      const back = r.away[id], g = back && r.groups.find((x) => x.no === back.no);
      if (g && g.sides[back.side] && !g.sides.some((sd) => sd.ids.includes(id))) { g.sides[back.side].ids.push(id); wasNo = g.no; }
      delete r.away[id];
    }
    const nm = nameOf(id, d);
    r.log.push({ at, text: absent ? `${nm} is out${wasNo ? ` (Group ${wasNo})` : ""}.` : `${nm} is here${wasNo ? `, back in Group ${wasNo}` : ""}.` });
    return { s, before, after: r.groups, wasNo };
  }, (res) => {
    if (!res) return;
    pushUndo(absent ? `out: ${nameOf(id)}` : `here: ${nameOf(id)}`, r0.id, res.s);
    markChanged(res.before, res.after, res.wasNo ? [res.wasNo] : []);
    toast(absent ? `${nameOf(id)} marked out.` : `${nameOf(id)} is here.`);
  });
}

// After roll call: pair everyone who lost a partner, avoiding anyone they've faced before.
function pairUpNow() {
  const seed = newSeed();
  editRound("pair up", (r, d, at) => {
    const before = r.groups;
    r.groups = pairUp(r, presentIds(r), others(d, r), makeRng(seed));
    const moves = describeMoves(diffSeats(before, r.groups), r, d);
    r.log.push({ at, text: moves ? `Paired up. ${moves}` : "Paired up: nothing needed to change." });
  });
}

// `edit(r, d, at)` changes the current round and may return { nos } of extra groups to highlight.
function editRound(label, edit) {
  const r0 = current(); if (!r0) return;
  const at = Date.now();
  commit((d) => {
    const r = d.rounds.find((x) => x.id === r0.id); if (!r) return null;
    // Clone: swap and move edit the groups in place, so "before" must be a separate copy.
    const s = snap(r), before = structuredClone(r.groups);
    const info = edit(r, d, at);
    return { s, before, after: r.groups, info };
  }, (res) => {
    ui.sel = null;
    if (!res) return;
    pushUndo(label, r0.id, res.s);
    markChanged(res.before, res.after, res.info?.nos || []);
  });
}

function swap(a, b) {
  editRound("swap", (r, d, at) => {
    let pa, pb;
    r.groups.forEach((g) => g.sides.forEach((s) => s.ids.forEach((id, i) => {
      if (id === a) pa = [s, i]; if (id === b) pb = [s, i];
    })));
    if (!pa || !pb) return;
    pa[0].ids[pa[1]] = b; pb[0].ids[pb[1]] = a;
    r.log.push({ at, text: `Swapped ${nameOf(a, d)} and ${nameOf(b, d)}.` });
  });
}

function moveTo(id, no, side) {
  editRound("move", (r, d, at) => {
    const g = r.groups.find((x) => x.no === no);
    if (!g || !g.sides[side]) return; // a co-editor changed the groups first
    let from = null;
    for (const x of r.groups) x.sides.forEach((s) => { if (s.ids.includes(id)) { from = x.no; s.ids = s.ids.filter((y) => y !== id); } });
    g.sides[side].ids.push(id);
    r.groups = r.groups.filter((x) => x.sides.some((s) => s.ids.length));
    const text = `Moved ${nameOf(id, d)} to Group ${no}${r.sides > 1 ? `, ${sideName(r, side)}` : ""}.`;
    r.log.push({ at, text });
    return { nos: from != null ? [from] : [] };
  });
}

function rebalance() {
  const seed = newSeed();
  editRound("rebalance", (r, d, at) => {
    const before = r.groups;
    r.groups = repairGroups(r, presentIds(r), others(d, r), makeRng(seed));
    const moves = describeMoves(diffSeats(before, r.groups), r, d);
    r.log.push({ at, text: moves ? `Rebalanced. ${moves}` : "Rebalanced: nothing needed to change." });
  });
}

function reshuffle() {
  const seed = newSeed();
  editRound("reshuffle", (r, d, at) => {
    r.groups = generateGroups(presentIds(r), r, others(d, r), makeRng(seed));
    r.base = r.groups;
    r.log.push({ at, text: `Reshuffled everyone: ${r.groups.length} new groups for ${presentIds(r).length} students.` });
  });
}

function undo() {
  const u = lastUndo(); if (!u) return;
  undoStack.pop();
  commit((d) => {
    const r = d.rounds.find((x) => x.id === u.roundId); if (!r) return null;
    const before = r.groups;
    Object.assign(r, structuredClone(u.s));
    return { before, after: r.groups };
  }, (res) => { if (res) markChanged(res.before, res.after); toast(`Undid ${u.label}.`); });
}

function deleteRound(id) {
  ui.openHist.delete(id);
  commit((d) => { d.rounds = d.rounds.filter((r) => r.id !== id); }, () => toast("Round deleted."));
}

// "Didn't run": the round stays in History but doesn't count toward who has faced whom.
function setSkipped(id, skipped) {
  const at = Date.now();
  commit((d) => {
    const r = d.rounds.find((x) => x.id === id); if (!r) return null;
    if (skipped) r.skipped = true; else delete r.skipped;
    r.log.push({ at, text: skipped ? "Marked as didn't run. This round no longer counts toward who has faced whom." : "Marked as ran. This round counts again." });
    return r.no;
  }, (no) => {
    if (no == null) return;
    toast(skipped ? `Round ${no} marked as didn't run. Its matchups can happen again.` : `Round ${no} counts again.`);
  });
}

function addNames(list) {
  if (!list.length) { toast("No names found."); return; }
  commit((d) => {
    let added = 0, restored = 0;
    const byName = new Map(d.roster.map((s) => [s.name.toLowerCase(), s]));
    for (const n of list) {
      const hit = byName.get(n.toLowerCase());
      if (hit) { if (!hit.active) { hit.active = true; restored++; } continue; }
      d.seq = (d.seq || 0) + 1;
      const s = { id: "s" + d.seq, name: n, active: true };
      d.roster.push(s); byName.set(n.toLowerCase(), s); added++;
    }
    return { added, restored };
  }, ({ added, restored }) => {
    ui.paste = "";
    if (!added && !restored) toast(list.length === 1 ? `${list[0]} is already on the roster.` : "Everyone in that list is already on the roster.");
    else toast(`Added ${added} student${added === 1 ? "" : "s"}${restored ? `, restored ${restored}` : ""}.`);
  });
}

// The swap tip shows until someone uses it once (per browser).
const swapHintSeen = () => { try { return localStorage.getItem("np:swap-tip") === "1"; } catch { return false; } };
const markSwapHintSeen = () => { try { localStorage.setItem("np:swap-tip", "1"); } catch {} };

/* ---------- copy ---------- */
function roundText(r) {
  const lines = [`Round ${r.no}${r.title ? `: ${r.title}` : ""} (${niceDate(r.date)})`];
  for (const g of r.groups) {
    const parts = g.sides.map((s, i) => (r.sides > 1 ? `${sideName(r, i)}: ` : "") + s.ids.map((id) => nameOf(id)).join(", "));
    lines.push(`Group ${g.no}  ${parts.join("  |  ")}`);
  }
  if (r.absent.length) lines.push(`Absent: ${r.absent.map((id) => nameOf(id)).join(", ")}`);
  return lines.join("\n");
}

async function copy(text, msg = "Copied.") {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch {
    const ta = document.createElement("textarea"); ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand("copy"); toast(msg); } catch { toast("Copy blocked. Select the text and copy it."); }
    ta.remove();
  }
}


/* ---------- rendering ---------- */
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function render() {
  const focus = document.activeElement?.id;
  const sel = focus && document.activeElement.selectionStart != null ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  // Re-rendering replaces the HTML, so remember inner scroll positions and where name cards sat.
  const scrolls = [...document.querySelectorAll("[data-keep-scroll]")].map((el) => [el.dataset.keepScroll, el.scrollTop]);
  const rects = ui.animate && !reducedMotion() ? seatRects() : null;

  topRight.innerHTML = renderTop();
  bandMain.innerHTML = renderBand();
  if (!store) app.innerHTML = `<p class="loading">Loading…</p>`;
  else if (!sid) app.innerHTML = renderHome();
  else if (loadError) app.innerHTML = `<div class="sheet stack"><h2 class="h">Couldn't open this section</h2><p>${esc(loadError)}</p><div><a class="btn" href="./" data-act="home">Back to sections</a></div></div>`;
  else if (!doc) app.innerHTML = `<p class="loading">Opening section…</p>`;
  else app.innerHTML = renderSection();

  for (const [k, top] of scrolls) { const el = document.querySelector(`[data-keep-scroll="${k}"]`); if (el) el.scrollTop = top; }
  if (focus) {
    const el = document.getElementById(focus);
    if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) try { el.setSelectionRange(...sel); } catch {} }
  }
  applyFilter();
  if (ui.present === "groups") fitBoard();
  if (rects) slideSeats(rects, ui.animate);
  ui.animate = null;
}

// FLIP: each moved name card starts where it used to sit and glides to its new seat.
const seatKey = (el) => (el.closest(".present") ? "p:" : "") + el.dataset.seat;
function seatRects() {
  const m = new Map();
  document.querySelectorAll("[data-seat]").forEach((el) => { if (el.offsetParent) m.set(seatKey(el), el.getBoundingClientRect()); });
  return m;
}
function slideSeats(rects, ids) {
  document.querySelectorAll("[data-seat]").forEach((el) => {
    if (!ids.has(el.dataset.seat) || !el.offsetParent || !el.animate) return;
    const old = rects.get(seatKey(el)), now = el.getBoundingClientRect();
    const opts = { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)" };
    if (old) {
      const dx = old.left - now.left, dy = old.top - now.top;
      if (Math.abs(dx) + Math.abs(dy) < 2) return;
      el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], opts);
    } else {
      el.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], opts);
    }
  });
}

function renderTop() {
  if (!store) return "";
  const mode = store.mode === "cloud" ? "" : `<span class="tag on-band" title="Data is saved only in this browser">Demo mode</span>`;
  return mode;
}

function renderBand() {
  if (!store) return "";
  if (!sid) return recent.list().length ? `<h1 class="title sec-title">Your sections</h1>` : "";
  if (!doc) return "";
  const active = doc.roster.filter((s) => s.active).length;
  const tabs = [["today", "Today", ""], ["roster", "Roster", active], ["history", "History", doc.rounds.length]];
  return `<button class="back" data-act="home">← All sections</button>
  <h1 class="title sec-title">${esc(doc.name)}</h1>
  <nav class="tabs" role="tablist" aria-label="Section">${tabs.map(([k, l, n]) =>
    `<button class="tab" role="tab" aria-selected="${ui.tab === k}" data-act="tab" data-tab="${k}">${esc(l)}${n ? `<span class="n">${n}</span>` : ""}</button>`).join("")}</nav>`;
}

function renderHome() {
  const list = recent.list();
  const demo = store.mode === "local" ? `<p class="note">Demo mode: sections are saved only in this browser. Add your Firebase settings to <b>firebase-config.js</b> to save them online and share them.</p>` : "";
  const create = (label) => `
    <form class="create" data-form="create">
      <label class="f">${label}<input id="home-name" type="text" required maxlength="80" placeholder="Negotiation, Section 2" autocomplete="off" value="${esc(ui.homeName)}"></label>
      <button class="btn primary big wide">Create section</button>
    </form>`;
  const openLink = `
    <div class="open-link">
      <button type="button" class="textlink" data-act="toggle-open-link" aria-expanded="${ui.openLink}" aria-controls="open-form">Open a link someone shared</button>
      ${ui.openLink ? `<form id="open-form" class="stack" data-form="open">
        <label class="f">Section link
          <span class="link-row"><input id="home-link" type="text" placeholder="https://…/?s=…" autocomplete="off"><button class="btn">Open</button></span></label>
      </form>` : ""}
    </div>`;

  // First visit: one centered column that leads straight to making a section.
  if (!list.length) return `
  <div class="welcome">
    ${demo}
    <h1 class="hero">Negotiation Pairs</h1>
    <p class="lede">Create a section for each class, then make groups and take roll.</p>
    ${create("Name your first section")}
    ${openLink}
  </div>`;

  // Returning: one centered column. Sections as a list of rows, then a one-line "new section" form.
  const row = (s) => {
    const m = s.meta;
    const bits = m
      ? [plural(m.students, "student"), plural(m.rounds, "round"), ...(m.lastRound ? [`last round ${esc(niceDate(m.lastRound))}`] : [])]
      : [`opened ${esc(new Date(s.at).toLocaleDateString([], { month: "short", day: "numeric" }))}`];
    return `<li><button class="sec-row" data-act="open" data-id="${esc(s.id)}"><span class="sr-name">${esc(s.name)}</span><span class="sr-meta">${bits.join(" · ")}</span><span class="sr-go" aria-hidden="true">→</span></button></li>`;
  };
  return `
  <div class="home">
    ${demo}
    <ul class="sec-list">${list.map(row).join("")}</ul>
    <form class="new-row" data-form="create">
      <label class="f">New section
        <span class="link-row"><input id="home-name" type="text" required maxlength="80" placeholder="Negotiation, Section 2" autocomplete="off" value="${esc(ui.homeName)}"><button class="btn primary">Create</button></span></label>
    </form>
    ${openLink}
  </div>`;
}

function renderSection() {
  let body = "";
  if (ui.tab === "roster") body = renderRoster();
  else if (ui.tab === "history") body = renderHistory();
  else body = ui.setup || !current() ? renderSetup() : renderToday();
  return `${body}${ui.present && current() ? renderPresent() : ""}`;
}

function defaultDraft() {
  const r = current();
  return {
    title: "", groupSize: r?.groupSize || 2, sides: r?.sides || 2,
    sideNames: r?.sideNames?.length ? [...r.sideNames] : [], leftover: r?.leftover || "smaller",
  };
}

// A tiny table drawing for the setup preview: seats as dots around a table top.
function miniTable(size, sides) {
  const split = splitSides(size, sides), pos = ["a", "b", "c", "d"];
  const dots = split.map((n, i) => `<span class="m-${pos[i] || "x"}">${"<i></i>".repeat(n)}</span>`).join("");
  return `<div class="mini n${Math.min(sides, 4)}" title="Group of ${size}">${dots}<span class="m-t"></span></div>`;
}

function renderSetup() {
  const active = doc.roster.filter((s) => s.active).length;
  if (!ui.draft) ui.draft = defaultDraft();
  const dr = ui.draft;
  if (active < 2) return `<div class="sheet stack narrow"><h2 class="h">Add your roster first</h2><p>Paste names or upload a CSV on the Roster tab, then come back to make groups.</p><div><button class="btn primary" data-act="tab" data-tab="roster">Go to roster</button></div></div>`;
  const sizes = planSizes(active, dr.groupSize, dr.sides, dr.leftover);
  const counts = [...sizes.reduce((m, s) => m.set(s, (m.get(s) || 0) + 1), new Map())].sort((a, b) => b[0] - a[0]);
  const summary = counts.map(([s, n]) => s === 2 && dr.sides === 2 ? plural(n, "pair")
    : `${plural(n, "group")} of ${s}${dr.sides > 1 ? ` (${splitSides(s, dr.sides).join(" vs ")})` : ""}`).join(" and ");
  const sideInputs = Array.from({ length: dr.sides }, (_, i) =>
    `<input id="side-${i}" type="text" data-draft="side" data-i="${i}" maxlength="30" placeholder="Role ${LETTERS[i]}" value="${esc(dr.sideNames[i] || "")}" aria-label="Name for role ${LETTERS[i]}">`).join("");
  return `
  <div class="round-head">
    <h2 class="h">New round</h2>
    ${current() ? `<button class="btn" data-act="cancel-setup">Cancel</button>` : ""}
  </div>
  <div class="setup">
    <div class="sheet stack">
      <label class="f">Case (optional)<input id="draft-title" type="text" data-draft="title" maxlength="80" placeholder="e.g. Oil pricing" value="${esc(dr.title)}"></label>
      <div class="row steppers">
        <div class="f"><span>People per group</span><div class="stepper"><button type="button" data-act="step" data-k="groupSize" data-d="-1" aria-label="Fewer people per group">−</button><output>${dr.groupSize}</output><button type="button" data-act="step" data-k="groupSize" data-d="1" aria-label="More people per group">+</button></div></div>
        <div class="f"><span>Roles per group</span><div class="stepper"><button type="button" data-act="step" data-k="sides" data-d="-1" aria-label="Fewer roles">−</button><output>${dr.sides}</output><button type="button" data-act="step" data-k="sides" data-d="1" aria-label="More roles">+</button></div></div>
      </div>
      ${dr.sides > 1 ? `<div class="f"><span>Role names (optional)</span><div class="row side-names">${sideInputs}</div></div>` : ""}
      <fieldset class="f"><legend>Odd numbers</legend>
        <label class="radio"><input type="radio" name="lo" data-act="leftover" value="smaller" ${dr.leftover !== "larger" ? "checked" : ""}><span>Smaller groups</span></label>
        <label class="radio"><input type="radio" name="lo" data-act="leftover" value="larger" ${dr.leftover === "larger" ? "checked" : ""}><span>Larger groups</span></label>
      </fieldset>
    </div>
    <div class="paper stack">
      <p class="preview">${active} students: ${esc(summary)}</p>
      <div><button class="btn primary big" data-act="make">Make groups</button></div>
    </div>
  </div>`;
}

function setupHistoryHint() {
  const ran = doc.rounds.filter((r) => !r.skipped).length, skipped = doc.rounds.length - ran;
  const note = skipped ? ` ${plural(skipped, "round")} marked "didn't run" ${skipped === 1 ? "is" : "are"} ignored.` : "";
  if (!ran) return (doc.rounds.length ? "No earlier rounds count yet, so any match is new." : "This is the first round, so any match is new.") + note;
  return `Avoids anyone facing someone they faced in the ${ran} earlier round${ran === 1 ? "" : "s"}.${note}`;
}

function roundKicker(r) {
  return `Round ${r.no} · ${esc(niceDate(r.date))} · ${esc(fmtLabel(r))}`;
}

function renderToday() {
  const r = current();
  const here = presentIds(r).length;
  const reps = repeatOpponents(r, others(doc, r));
  const rollIds = doc.roster.filter((s) => s.active || r.members.includes(s.id)).map((s) => s.id);
  const u = lastUndo();
  const lonely = needsPartner(r, presentIds(r));

  return `
  <div class="round-head">
    <h2 class="h">${r.title ? esc(r.title) : `Round ${r.no}`}</h2>
    <span class="meta">Round ${r.no} · ${esc(niceDate(r.date))}${r.skipped ? " · didn't run" : ""}</span>
  </div>
  <div class="toolbar">
    <button class="btn primary not-phone" data-act="present" title="Full-screen view of the groups for the classroom projector">Project groups</button>
    <button class="btn" data-act="abs" aria-expanded="${!!ui.absOpen}"><span class="not-phone">Send absences</span><span class="po">Absences</span>${r.absent.length ? ` <span class="n">${r.absent.length}</span>` : ""}</button>
    <button class="btn" data-act="new-round">New round</button>
    <span class="tb-end">
      <button class="btn quiet" data-act="undo" ${u ? "" : "disabled"} title="${u ? esc("Undo " + u.label) : "Nothing to undo"}">Undo</button>
      <span class="more">
        <button class="btn quiet" data-act="more" aria-expanded="${!!ui.moreOpen}" aria-haspopup="true">More</button>
        ${ui.moreOpen ? `<span class="menu" role="menu">
          <button role="menuitem" class="phone-only" data-act="present">Project groups</button>
          ${r.sides > 1 ? `<button role="menuitem" data-act="edit-roles">Name roles</button>` : ""}
          <button role="menuitem" data-act="copy-round">Copy groups</button>
          <button role="menuitem" data-act="log">${ui.logOpen ? "Hide changes" : "Show changes"}</button>
          <button role="menuitem" class="${ui.armed === "reshuffle" ? "armed" : ""}" data-act="reshuffle">${ui.armed === "reshuffle" ? "Tap again to reshuffle" : "Reshuffle everyone"}</button>
          <button role="menuitem" data-act="skip" data-id="${esc(r.id)}" data-on="${r.skipped ? 0 : 1}">${r.skipped ? "Mark as ran" : "Mark as didn't run"}</button>
          <button role="menuitem" class="danger ${ui.armed === "del-" + r.id ? "armed" : ""}" data-act="delete-round" data-id="${esc(r.id)}">${ui.armed === "del-" + r.id ? "Tap again to delete" : "Delete round"}</button>
        </span>` : ""}
      </span>
    </span>
  </div>
  ${ui.absOpen ? renderAbsences(r) : ""}
  ${ui.editRoles && r.sides > 1 ? `<form class="sheet roles-edit" data-form="roles" data-id="${esc(r.id)}">
    <div class="row side-names">${Array.from({ length: r.sides }, (_, i) =>
      `<input id="role-${i}" type="text" name="role" maxlength="30" placeholder="Role ${LETTERS[i]}" value="${esc(r.sideNames?.[i] || "")}" aria-label="Name for role ${LETTERS[i]}">`).join("")}</div>
    <div class="row"><button class="btn primary">Save roles</button><button type="button" class="btn quiet" data-act="edit-roles">Cancel</button></div>
  </form>` : ""}
  ${ui.logOpen ? `<ol class="changes">${r.log.slice().reverse().map((l) => `<li><time>${esc(clock(l.at))}</time><span>${esc(l.text)}</span></li>`).join("")}</ol>` : ""}
  ${reps.length ? `<p class="note">No fully new matchups were possible, so ${reps.length === 1 ? "one pair has" : `${reps.length} pairs have`} met before (marked !).</p>` : ""}
  ${lonely.length ? `<div class="pairbar"><span><b>${lonely.length}</b> ${lonely.length === 1 ? "student needs" : "students need"} a partner</span><button class="btn primary" data-act="pairup">Pair up</button></div>` : ""}
  ${ui.sel ? `<p class="selbar"><span>Tap another name to swap with <b>${esc(nameOf(ui.sel))}</b>, or + to move them.</span> <button class="btn small" data-act="clear-sel">Cancel</button></p>` : ""}
  <div class="pane-switch" role="tablist" aria-label="Show">
    <button role="tab" aria-selected="${ui.pane === "roll"}" data-act="pane" data-pane="roll">Roll call</button>
    <button role="tab" aria-selected="${ui.pane === "groups"}" data-act="pane" data-pane="groups">Groups</button>
  </div>
  <div class="today" data-pane="${ui.pane}">
    <aside class="ledger" aria-label="Roll call">
      <div class="ledger-head">
        <span class="count">${here} here · ${r.absent.length} out</span>
        <input id="roll-filter" type="search" placeholder="Find a name" value="${esc(ui.filter)}" aria-label="Find a name">
      </div>
      <div class="roll-list" data-keep-scroll="roll">${rollIds.map((id) => {
        const out = r.absent.includes(id), isNew = !out && !r.members.includes(id), nm = nameOf(id);
        return `<div class="rc ${out ? "out" : ""}" data-name="${esc(nm.toLowerCase())}">
          <span class="nm">${esc(nm)}</span>
          ${isNew
            ? `<button id="sw-${esc(id)}" class="btn small" data-act="seat" data-id="${esc(id)}">Seat</button>`
            : `<button id="sw-${esc(id)}" class="sw" role="switch" aria-checked="${!out}" aria-label="${esc(nm)} is here" data-act="toggle" data-id="${esc(id)}">${out ? "Out" : "Here"}</button>`}
        </div>`;
      }).join("")}</div>
    </aside>
    <section class="groups-pane" aria-label="Groups">
      <div class="tapmode" role="radiogroup" aria-label="Tap a name to">
        <span>Tap a name to</span>
        <button role="radio" aria-checked="${ui.tapMode !== "swap"}" data-act="tapmode" data-m="out">Mark out</button>
        <button role="radio" aria-checked="${ui.tapMode === "swap"}" data-act="tapmode" data-m="swap">Swap seats</button>
      </div>
      ${renderBoard(r, "live", reps)}
    </section>
  </div>`;
}

// The board: Group | Role A | Role B, one coloured column per role (blue, then gold).
// Used on Today ("live": tap names to swap or move) and on the projector ("screen").
function renderBoard(r, mode, reps = []) {
  const live = mode === "live";
  const cols = Math.max(1, r.sides);
  const col = (i) => `c${Math.min(i, 3)}`;
  const repNos = new Set(reps.map((x) => x.group));
  const head = `<div class="bh bno">#</div>` + Array.from({ length: cols }, (_, i) =>
    `<div class="bh ${col(i)}">${esc(r.sides > 1 ? roleName(r, i) : "Team")}</div>`).join("");
  const name = (id) => live
    ? (ui.tapMode === "swap"
      ? `<button class="bnm ${ui.sel === id ? "sel" : ""} ${ui.moved.has(id) ? "moved" : ""}" data-act="chip" data-id="${esc(id)}" data-seat="${esc(id)}" aria-pressed="${ui.sel === id}" title="Tap to swap or move">${esc(nameOf(id))}</button>`
      : `<button class="bnm ${ui.moved.has(id) ? "moved" : ""}" data-act="tap-out" data-id="${esc(id)}" data-seat="${esc(id)}" title="Tap to mark out">${esc(nameOf(id))}</button>`)
    : `<span class="bnm ${ui.moved.has(id) ? "moved" : ""}" data-seat="${esc(id)}">${esc(nameOf(id))}</span>`;
  const rows = r.groups.map((g) => {
    const flag = repNos.has(g.no) ? `<span class="rep" title="Some people here have faced each other before">!</span>` : "";
    return `<div class="bno ${ui.changed.has(g.no) ? "changed" : ""}">${g.no}${flag}</div>` +
      g.sides.map((s, i) => `<div class="bc ${col(i)}">${s.ids.map(name).join("") || `<span class="bnm empty" aria-label="No one">—</span>`}${
        live && ui.sel && !s.ids.includes(ui.sel) ? `<button class="drop" data-act="drop" data-no="${g.no}" data-side="${i}" aria-label="Move ${esc(nameOf(ui.sel))} to group ${g.no}, ${esc(roleName(r, i))}">+</button>` : ""}</div>`).join("");
  }).join("");
  return `<div class="board ${live ? "live" : ""}" style="--cols:${cols}">${head}${rows}</div>`;
}

// After class: who was out, ready to email to the TAs or paste anywhere.
const REPORT_KEY = "np:report-to";
const reportTo = () => { try { return localStorage.getItem(REPORT_KEY) ?? reportToDefault; } catch { return reportToDefault; } };
function absenceText(r) {
  const out = r.absent.map((id) => nameOf(id)).sort((a, b) => lastName(a).localeCompare(lastName(b)) || a.localeCompare(b));
  return [
    `${doc.name}: absences`,
    `Round ${r.no}${r.title ? ` (${r.title})` : ""}, ${niceDate(r.date)}`,
    out.length ? `Absent (${out.length}): ${out.join(", ")}` : "No one was absent.",
  ].join("\n");
}
function renderAbsences(r) {
  return `<section class="sheet abs" aria-label="Absences">
    <div class="row spread"><h3 class="h3 plain">Send today's absences</h3><button class="btn quiet small" data-act="abs">Close</button></div>
    <pre class="abs-text">${esc(absenceText(r))}</pre>
    <label class="f">Send to
      <input id="report-to" type="text" data-draft="reportTo" inputmode="email" autocomplete="off" value="${esc(reportTo())}" placeholder="you@umich.edu, ta@umich.edu"></label>
    <div class="row"><button class="btn primary" data-act="email-abs">Email</button><button class="btn" data-act="copy-abs">Copy</button></div>
  </section>`;
}

function skipButton(r) {
  return r.skipped
    ? `<button class="btn" data-act="skip" data-id="${esc(r.id)}" data-on="0" title="Count this round toward who has faced whom again">Mark as ran</button>`
    : `<button class="btn" data-act="skip" data-id="${esc(r.id)}" data-on="1" title="Class was cancelled: don't count these matchups">Mark as didn't run</button>`;
}

// Projector. "By group" is a board: one row per group, one coloured column per role
// (blue, then gold), so students can see which role they have and which side of the
// room their printed role sheet is on. The board sizes itself to fit the screen.
function renderPresent() {
  const r = current();
  const people = [...seatList(r)].sort((a, b) => a.name.localeCompare(b.name));
  const blocks = new Map();
  for (const p of people) {
    const L = p.name.trim().charAt(0).toUpperCase();
    blocks.set(L, (blocks.get(L) || "") + `<div class="ix"><span class="ix-name">${esc(p.name)}</span><span class="lead" aria-hidden="true"></span><span class="ix-seat">Group ${p.no}${r.sides > 1 ? ` · ${esc(roleName(r, p.side))}` : ""}</span></div>`);
  }
  const index = [...blocks].map(([L, html]) => `<div class="ix-block"><h3 class="ix-letter">${esc(L)}</h3>${html}</div>`).join("");
  return `<div class="present" role="dialog" aria-modal="true" aria-label="Groups on screen" data-keep-scroll="present">
    <div class="present-head">
      <div><div class="kicker">${roundKicker(r)}</div><h2>${r.title ? esc(r.title) : `Round ${r.no}`}</h2></div>
      <div class="row">
        <button class="btn on-band" aria-pressed="${ui.present === "groups"}" data-act="present-mode" data-m="groups">By group</button>
        <button class="btn on-band" aria-pressed="${ui.present === "names"}" data-act="present-mode" data-m="names">Find your name</button>
        ${ui.present === "groups" ? `<span class="zoom"><button class="btn on-band" data-act="zoom" data-d="-1" aria-label="Smaller">−</button><button class="btn on-band" data-act="zoom" data-d="1" aria-label="Bigger">+</button></span>` : ""}
        <button class="btn on-band" data-act="present-close">Close</button>
      </div>
    </div>
    ${ui.present === "names"
      ? `<div class="index">${index}</div>`
      : renderBoard(r, "screen")}
  </div>`;
}

// Largest type that fits every row on screen, then the +/- zoom on top of that.
function fitBoard() {
  const b = $(".present .board"); if (!b) return;
  const pane = b.closest(".present");
  const avail = pane.clientHeight - (b.getBoundingClientRect().top - pane.getBoundingClientRect().top) - 24;
  const fitsAt = (px) => { b.style.setProperty("--fs", px + "px"); return b.scrollHeight <= avail && b.scrollWidth <= b.clientWidth + 1; };
  let lo = 12, hi = 56;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fitsAt(mid)) lo = mid; else hi = mid; }
  b.style.setProperty("--fs", Math.round(lo * ui.zoom) + "px");
}
addEventListener("resize", () => { if (ui.present === "groups") fitBoard(); });

function* seatList(r) {
  for (const g of r.groups) for (let i = 0; i < g.sides.length; i++) for (const id of g.sides[i].ids) yield { id, name: nameOf(id), no: g.no, side: i };
}

function renderRoster() {
  const active = doc.roster.filter((s) => s.active), removed = doc.roster.filter((s) => !s.active);
  const importOpen = ui.importOpen || !active.length;
  const importPanel = `
      <form class="sheet stack import" data-form="paste">
        <div class="row spread"><h3 class="h3 plain">Import a list</h3>${active.length ? `<button type="button" class="btn quiet small" data-act="toggle-import">Close</button>` : ""}</div>
        <label class="f">Paste names, one per line, or a Canvas export
          <textarea id="paste" data-draft="paste" placeholder="Ana Diaz&#10;Ito, Ben&#10;Cara Lee">${esc(ui.paste)}</textarea></label>
        <div class="row"><button class="btn primary">Add these names</button>
          <label class="btn" for="csv">Upload CSV</label><input id="csv" type="file" accept=".csv,.txt,text/csv,text/plain" class="sr"></div>
      </form>`;
  return `
  <div class="roster">
    <section class="stack">
      <div class="row spread list-head"><h2 class="h">${active.length ? plural(active.length, "student") : "Add your students"}</h2>
        <div class="row">
          ${active.length > 1 ? `<button class="btn" data-act="sort">Sort by last name</button>` : ""}
          ${active.length ? `<button class="btn" data-act="toggle-import" aria-expanded="${importOpen}">Import list</button>` : ""}
        </div></div>
      ${importOpen ? importPanel : ""}
      <div class="names paper-list">
        <form class="nrow add-row" data-form="add-one"><span class="i">+</span><input id="add-one" type="text" data-draft="addOne" maxlength="80" placeholder="Add a student" aria-label="Add a student" value="${esc(ui.addOne || "")}" autocomplete="off"><button class="btn small primary">Add</button></form>
        ${active.map((s, i) => `
        <div class="nrow"><span class="i">${i + 1}</span><input id="n-${esc(s.id)}" type="text" data-act="rename" data-id="${esc(s.id)}" value="${esc(s.name)}" aria-label="Name"><button class="x" data-act="remove" data-id="${esc(s.id)}" aria-label="Remove ${esc(s.name)}" title="Remove">×</button></div>`).join("")}
      </div>
      ${removed.length ? `<details class="sheet"><summary>Removed (${removed.length})</summary><div class="names">${removed.map((s) => `
        <div class="nrow"><span class="i"></span><span>${esc(s.name)}</span><button class="btn quiet small" data-act="restore" data-id="${esc(s.id)}">Restore</button></div>`).join("")}</div></details>` : ""}
    </section>
    <aside class="stack side-col">
      <div class="sheet stack">
        <h3 class="h3 plain">Section</h3>
        <label class="f">Name <input id="sec-name" type="text" data-act="rename-section" maxlength="80" value="${esc(doc.name)}"></label>
        <div class="f"><span>Link</span>
          <div class="link-row">
            <input id="sec-link" type="text" readonly value="${esc(sectionLink())}" aria-label="Section link" data-act="select-link">
            <button class="btn" data-act="copy-link">Copy</button>
          </div>
          <small>Bookmark it. Anyone with it can edit.</small>
        </div>
        <div><button class="btn quiet small ${ui.armed === "forget" ? "armed" : ""}" data-act="forget">${ui.armed === "forget" ? "Tap again to remove from this computer" : "Remove from my list"}</button></div>
      </div>
    </aside>
  </div>`;
}

function renderHistory() {
  if (!doc.rounds.length) return `<p class="empty">No rounds yet. Rounds you make on the Today tab are listed here.</p>`;
  const people = doc.roster.slice().sort((a, b) => a.name.localeCompare(b.name));
  let lookup = "";
  if (ui.lookup) {
    const h = personHistory(ui.lookup, doc.rounds);
    const ran = h.filter((x) => !x.round.skipped);
    const faced = new Set(ran.flatMap((x) => x.opponents));
    lookup = `<p>${esc(nameOf(ui.lookup))} has faced <b>${faced.size}</b> different ${faced.size === 1 ? "person" : "people"} in ${plural(ran.length, "round")}.${ran.length < h.length ? ` Rounds marked "didn't run" are greyed out and don't count.` : ""}</p>
    <div class="scroll"><table class="stack-t"><thead><tr><th>Round</th><th>Group</th><th>Teammates</th><th>Opponents</th></tr></thead><tbody>
    ${h.map((x) => `<tr class="${x.round.skipped ? "skipped" : ""}"><td data-l="Round"><span class="num">${x.round.no}</span>${x.round.title ? ` ${esc(x.round.title)}` : ""}${x.round.skipped ? ` <span class="tag">Didn't run</span>` : ""}</td><td data-l="Group"><span class="num">${x.group}</span>${x.round.sides > 1 ? ` · ${esc(sideName(x.round, x.side))}` : ""}</td>
      <td data-l="Teammates">${esc(x.mates.map((id) => nameOf(id)).join(", ")) || "–"}</td><td data-l="Opponents">${esc(x.opponents.map((id) => nameOf(id)).join(", ")) || "–"}</td></tr>`).join("")}
    </tbody></table></div>`;
  }
  return `
  <div class="history">
    <section class="sheet stack lookup">
      <h2 class="h">Look up a student</h2>
      <label class="f"><span class="sr">Student</span><select id="lookup" data-act="lookup"><option value="">Choose a student</option>${people.map((s) => `<option value="${esc(s.id)}" ${ui.lookup === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
      ${lookup}
    </section>
    <section>
      <h2 class="h">Rounds</h2>
      <div class="hist">${doc.rounds.slice().reverse().map((r) => `
      <details class="hround ${r.skipped ? "skipped" : ""}" data-round="${esc(r.id)}" ${ui.openHist.has(r.id) ? "open" : ""}>
        <summary><span class="hno">${r.no}</span><span class="ht"><b>${r.title ? esc(r.title) : `Round ${r.no}`}</b><span class="meta">${esc(niceDate(r.date))} · ${esc(fmtLabel(r))} · ${presentIds(r).length} here${r.absent.length ? `, ${r.absent.length} out` : ""}</span></span>${r.skipped ? `<span class="tag">Didn't run</span>` : ""}
          <button class="btn quiet small hdel ${ui.armed === "del-" + r.id ? "armed" : ""}" data-act="delete-round" data-id="${esc(r.id)}" aria-label="Delete round ${r.no}">${ui.armed === "del-" + r.id ? "Tap again to delete" : "Delete"}</button></summary>
        <div class="body stack">
          ${renderBoard(r, "static")}
          ${r.absent.length ? `<p class="hint">Out: ${esc(r.absent.map((id) => nameOf(id)).join(", "))}</p>` : ""}
          <div class="row"><button class="btn" data-act="copy-any" data-id="${esc(r.id)}">Copy</button>
          ${skipButton(r)}</div>
        </div>
      </details>`).join("")}</div>
    </section>
  </div>`;
}

function applyFilter() {
  const f = ui.filter.trim().toLowerCase();
  document.querySelectorAll(".rc").forEach((el) => { el.hidden = !!f && !el.dataset.name.includes(f); });
}

/* ---------- navigation ---------- */
function openSection(id) {
  if (unsub) unsub();
  sid = id; doc = null; loadError = null;
  ui.tab = "today"; ui.setup = false; ui.sel = null; ui.draft = null; ui.changed = new Set(); ui.moved = new Set(); ui.present = null; ui.lookup = ""; ui.openHist = new Set(); ui.pane = "roll"; ui.filter = "";
  try { history.pushState(null, "", "?s=" + encodeURIComponent(id)); } catch {}
  render();
  // sync.open shows the server copy plus any edits still waiting to save; it never lets a
  // snapshot replace unsaved edits.
  unsub = sync.open(id, (data) => {
    if (sid !== id) return;
    const prev = current();
    if (!data) { loadError = "This link doesn't match a section. Check that you copied the whole link."; doc = null; }
    else { loadError = null; doc = data; doc.roster ||= []; doc.rounds ||= []; recent.remember(id, doc.name, sectionMeta(doc)); }
    // A co-editor (or the other screen) moved people: highlight and slide those cards here too.
    const now = current();
    if (prev && now && prev.id === now.id && prev.groups !== now.groups && diffSeats(prev.groups, now.groups).length) markChanged(prev.groups, now.groups);
    render();
  }, (e) => { loadError = e.message; render(); });
}

function goHome() {
  if (unsub) unsub(); unsub = null;
  sid = null; doc = null; loadError = null; ui.present = null;
  try { history.pushState(null, "", location.pathname); } catch {}
  render();
}

function sectionLink() {
  try { const u = new URL(location.href); u.search = "?s=" + sid; u.hash = ""; return u.toString(); }
  catch { return sid; }
}

/* ---------- events ---------- */
function onClick(e) {
  const t = e.target.closest("[data-act]");
  if (!t) { if (ui.moreOpen && !e.target.closest(".more")) { ui.moreOpen = false; render(); } return; }
  const act = t.dataset.act, id = t.dataset.id;
  if (t.tagName === "A" || (t.closest("summary") && t.tagName === "BUTTON")) e.preventDefault(); // a button in a round's header shouldn't open or close it
  if (ui.moreOpen && !["more", "reshuffle", "delete-round"].includes(act)) ui.moreOpen = false;
  if (["leftover", "lookup", "rename", "rename-section"].includes(act)) return;
  switch (act) {
    case "home": goHome(); break;
    case "open": openSection(id); break;
    case "tab": ui.tab = t.dataset.tab; ui.sel = null; render(); break;
    case "pane": ui.pane = t.dataset.pane; render(); break;
    case "make": createRound({ ...ui.draft, sideNames: ui.draft.sideNames.map((s) => (s || "").trim()) }); break;
    case "cancel-setup": ui.setup = false; render(); break;
    case "new-round": ui.setup = true; ui.draft = defaultDraft(); render(); break;
    case "step": {
      const k = t.dataset.k, d = Number(t.dataset.d), dr = ui.draft;
      if (k === "groupSize") dr.groupSize = Math.max(2, Math.min(12, dr.groupSize + d));
      else dr.sides = Math.max(1, Math.min(6, dr.sides + d));
      dr.sides = Math.min(dr.sides, dr.groupSize);
      render(); break;
    }
    case "toggle": setAbsent(id, t.getAttribute("aria-checked") === "true"); break;
    case "seat": setAbsent(id, false); break;
    case "tap-out": setAbsent(id, true); break;
    case "pairup": pairUpNow(); break;
    case "tapmode": ui.tapMode = t.dataset.m; ui.sel = null; render(); break;
    case "chip":
      markSwapHintSeen();
      if (!ui.sel) { ui.sel = id; render(); }
      else if (ui.sel === id) { ui.sel = null; render(); }
      else swap(ui.sel, id);
      break;
    case "clear-sel": ui.sel = null; render(); break;
    case "drop": moveTo(ui.sel, Number(t.dataset.no), Number(t.dataset.side)); break;
    case "undo": undo(); break;
    case "rebalance": rebalance(); break;
    case "reshuffle": if (arm("reshuffle")) { ui.moreOpen = false; reshuffle(); } break;
    case "delete-round": if (arm("del-" + id)) { ui.moreOpen = false; ui.absOpen = false; deleteRound(id); } break;
    case "skip": setSkipped(id, t.dataset.on === "1"); break;
    case "present": ui.present = "groups"; ui.zoom = 1; render(); $(".present [data-act=present-close]")?.focus(); break;
    case "present-mode": ui.present = t.dataset.m; render(); break;
    case "zoom": ui.zoom = Math.max(0.6, Math.min(2, +(ui.zoom + 0.1 * Number(t.dataset.d)).toFixed(2))); fitBoard(); break;
    case "present-close": ui.present = null; render(); $("[data-act=present]")?.focus(); break;
    case "copy-round": copy(roundText(current()), "Groups copied."); break;
    case "copy-any": copy(roundText(doc.rounds.find((r) => r.id === id)), "Groups copied."); break;
    case "copy-link": copy(sectionLink(), "Section link copied. Bookmark it to find this section on another computer."); break;
    case "select-link": t.select(); break;
    case "edit-roles": ui.editRoles = !ui.editRoles; ui.moreOpen = false; render(); if (ui.editRoles) $("#role-0")?.focus(); break;
    case "more": ui.moreOpen = !ui.moreOpen; render(); break;
    case "log": ui.logOpen = !ui.logOpen; render(); break;
    case "abs": ui.absOpen = !ui.absOpen; render(); break;
    case "copy-abs": copy(absenceText(current()), "Absences copied."); break;
    case "email-abs": {
      const r = current(), to = reportTo().split(/[,;\s]+/).filter(Boolean).join(",");
      const subject = `Absences: ${doc.name}, ${niceDate(r.date)}`;
      location.href = `mailto:${encodeURI(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(absenceText(r))}`;
      break;
    }
    case "toggle-import": ui.importOpen = !ui.importOpen; render(); if (ui.importOpen) $("#paste")?.focus(); break;
    case "toggle-open-link": ui.openLink = !ui.openLink; render(); if (ui.openLink) $("#home-link")?.focus(); break;
    case "sort": commit((d) => { const act = d.roster.filter((s) => s.active).sort((a, b) => lastName(a.name).localeCompare(lastName(b.name)) || a.name.localeCompare(b.name)); d.roster = [...act, ...d.roster.filter((s) => !s.active)]; }); break;
    case "remove": commit((d) => { const s = d.roster.find((x) => x.id === id); if (s) s.active = false; }, () => toast(`${nameOf(id)} removed. Past rounds keep them.`)); break;
    case "restore": commit((d) => { const s = d.roster.find((x) => x.id === id); if (s) s.active = true; }); break;
    case "forget": if (arm("forget")) { recent.forget(sid); goHome(); } break;
  }
}
app.addEventListener("click", onClick);
$(".band").addEventListener("click", onClick);

app.addEventListener("toggle", (e) => {
  const id = e.target.dataset?.round; if (!id) return;
  if (e.target.open) ui.openHist.add(id); else ui.openHist.delete(id);
}, true);

app.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "roll-filter") { ui.filter = t.value; applyFilter(); return; }
  if (t.id === "home-name") { ui.homeName = t.value; return; }
  const k = t.dataset.draft; if (!k) return;
  if (k === "paste") ui.paste = t.value;
  else if (k === "addOne") ui.addOne = t.value;
  else if (k === "reportTo") { try { localStorage.setItem(REPORT_KEY, t.value); } catch {} }
  else if (k === "title") ui.draft.title = t.value;
  else if (k === "side") ui.draft.sideNames[Number(t.dataset.i)] = t.value;
});

app.addEventListener("change", (e) => {
  const t = e.target, act = t.dataset.act;
  if (act === "leftover") { ui.draft.leftover = t.value; render(); }
  else if (act === "lookup") { ui.lookup = t.value; render(); }
  else if (act === "rename") {
    const v = t.value.trim(), id = t.dataset.id;
    if (v) commit((d) => { const s = d.roster.find((x) => x.id === id); if (s) s.name = v; });
  } else if (act === "rename-section") {
    const v = t.value.trim();
    if (v) commit((d) => { d.name = v; }, () => recent.remember(sid, v, sectionMeta(doc)));
  } else if (t.id === "csv" && t.files?.[0]) {
    t.files[0].text().then((txt) => addNames(parseRoster(txt)));
    t.value = "";
  }
});

app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target.dataset.form;
  if (f === "create") {
    const name = $("#home-name").value.trim(); if (!name) return;
    const id = newId();
    try {
      await store.create(id, { name, createdAt: Date.now(), updatedAt: Date.now(), seq: 0, roster: [], rounds: [] });
      recent.remember(id, name, { students: 0, rounds: 0, lastRound: null }); ui.homeName = ""; openSection(id); ui.tab = "roster"; render();
    } catch (err) { toast(err.message || "Could not create the section."); }
  } else if (f === "open") {
    const v = $("#home-link").value.trim();
    const m = v.match(/[?&]s=([A-Za-z0-9]+)/) || v.match(/^([A-Za-z0-9]{12,})$/);
    if (m) openSection(m[1]); else toast("That doesn't look like a section link.");
  } else if (f === "paste") {
    const names = parseRoster(ui.paste);
    addNames(names);
    if (names.length) ui.importOpen = false;
  } else if (f === "roles") {
    const rid = e.target.dataset.id;
    const names = [...e.target.querySelectorAll("input[name=role]")].map((i) => i.value.replace(/\s+/g, " ").trim());
    ui.editRoles = false;
    commit((d) => {
      const r = d.rounds.find((x) => x.id === rid); if (!r) return;
      r.sideNames = names;
      // New rounds start with the same role names.
    }, () => toast(names.some(Boolean) ? `Roles: ${names.map((n, i) => n || LETTERS[i]).join(" vs ")}.` : "Roles reset to A and B."));
  } else if (f === "add-one") {
    const name = (ui.addOne || "").replace(/\s+/g, " ").trim();
    if (!name) return;
    ui.addOne = "";
    addNames([name]);
    $("#add-one")?.focus();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (ui.moreOpen) { ui.moreOpen = false; render(); $("[data-act=more]")?.focus(); }
    else if (ui.present) { ui.present = null; render(); $("[data-act=present]")?.focus(); }
    else if (ui.sel) { ui.sel = null; render(); }
  }
});
addEventListener("popstate", () => {
  const id = new URLSearchParams(location.search).get("s");
  if (id && id !== sid) openSection(id); else if (!id && sid) goHome();
});

/* ---------- start ---------- */
// Sample data: ?seed or ?seed=reset (see seed.js). Works in demo and cloud mode. Never linked in the UI.
async function maybeSeed() {
  const q = new URLSearchParams(location.search);
  if (!q.has("seed")) return null;
  const { seed } = await import("./seed.js");
  const first = await seed(store, { reset: q.get("seed") === "reset" });
  q.delete("seed");
  try { history.replaceState(null, "", location.pathname + (q.size ? "?" + q : "")); } catch {}
  return first;
}

render();
openStore().then(async (s) => {
  store = s;
  sync = createSync(store, {
    onStatus: showSaveState,
    onDropped: (e, at) => {
      console.error(e);
      if (at === sid) doc = sync.view(sid);
      toast(`Couldn't save a change: ${e.message || e}. It was undone.`);
      render();
    },
  });
  addEventListener("online", () => sync.retryNow());
  addEventListener("beforeunload", (e) => { if (sync.pending()) { e.preventDefault(); e.returnValue = ""; } });
  let seeded = null;
  try { seeded = await maybeSeed(); } catch (e) { console.error("Seeding failed", e); toast(`Couldn't create the sample sections: ${e.message || e}`); }
  const id = seeded || new URLSearchParams(location.search).get("s");
  if (id) openSection(id); else render();
});
}
