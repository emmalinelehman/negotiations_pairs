import test from "node:test";
import assert from "node:assert/strict";
import { createSync } from "../public/sync.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error("timed out"); await tick(2); }
}

// In-memory stand-in for store.js. `failNext` makes that many saves fail; `latency` delays each save;
// `snapshotFirst` delivers the new snapshot before update() resolves (Firestore can do either).
function fakeStore(initial) {
  const docs = new Map(Object.entries(initial));
  const subs = new Map();
  const s = {
    failNext: 0, failCode: "unavailable", latency: 5, snapshotFirst: true, saves: 0,
    emit(id) { s.deliver(id, docs.get(id) ?? null); },
    deliver(id, d) { for (const fn of subs.get(id) || []) fn(structuredClone(d)); },
    subscribe(id, onData) {
      subs.set(id, [...(subs.get(id) || []), onData]);
      queueMicrotask(() => onData(structuredClone(docs.get(id) ?? null)));
      return () => subs.set(id, subs.get(id).filter((f) => f !== onData));
    },
    async update(id, mutate) {
      await tick(s.latency);
      if (s.failNext > 0) { s.failNext--; throw Object.assign(new Error("offline"), { code: s.failCode }); }
      const doc = structuredClone(docs.get(id));
      if (!doc) throw Object.assign(new Error("gone"), { code: "not-found" });
      const result = mutate(doc);
      doc.rev = (doc.rev || 0) + 1;
      docs.set(id, doc); s.saves++;
      if (s.snapshotFirst) s.emit(id); else setTimeout(() => s.emit(id), 1);
      return { result, doc: structuredClone(doc) };
    },
    // A co-editor's save, straight to the server.
    external(id, mutate) { const d = structuredClone(docs.get(id)); mutate(d); d.rev = (d.rev || 0) + 1; docs.set(id, d); s.emit(id); },
    get: (id) => docs.get(id),
  };
  return s;
}

const push = (x) => (d) => { d.list.push(x); return d.list.length; };

async function setup(opts = {}) {
  const store = fakeStore({ a: { rev: 1, list: [], note: "" } });
  const states = [], dropped = [], seen = [];
  const sync = createSync(store, { baseDelay: 10, maxDelay: 40, onStatus: (s) => states.push(s), onDropped: (e) => dropped.push(e), ...opts });
  sync.open("a", (d) => seen.push(d));
  await until(() => sync.view("a"));
  return { store, sync, states, dropped, seen };
}

test("edits show instantly and save in order", async () => {
  const { store, sync } = await setup();
  for (let i = 1; i <= 10; i++) {
    assert.equal(sync.apply("a", push(i)), i, "fn result comes back right away");
    assert.deepEqual(sync.view("a").list.length, i, "view updates before any save finishes");
  }
  assert.equal(store.get("a").list.length, 0, "nothing saved yet");
  await until(() => !sync.pending());
  assert.deepEqual(store.get("a").list, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(sync.view("a").list, store.get("a").list);
  assert.ok(store.saves < 10, `queued edits are batched (${store.saves} saves for 10 edits)`);
});

test("a snapshot never overwrites edits that haven't saved", async () => {
  for (const snapshotFirst of [true, false]) {
    const { store, sync } = await setup();
    store.snapshotFirst = snapshotFirst;
    store.failNext = 2; // keep our edits unsaved for a while
    sync.apply("a", push("mine-1"));
    sync.apply("a", push("mine-2"));
    store.external("a", (d) => { d.note = "co-editor"; });
    await tick(1);
    assert.deepEqual(sync.view("a").list, ["mine-1", "mine-2"], "local edits still showing after a snapshot");
    await until(() => !sync.pending());
    await tick(5);
    assert.deepEqual(store.get("a").list, ["mine-1", "mine-2"], "saved once each, in order");
    assert.equal(store.get("a").note, "co-editor", "co-editor change kept on the server");
    assert.deepEqual(sync.view("a"), store.get("a"), `screen matches server (snapshotFirst=${snapshotFirst})`);
  }
});

test("failed saves keep the change, retry with backoff, then report saved", async () => {
  const { store, sync, states } = await setup();
  store.failNext = 3;
  sync.apply("a", push("x"));
  await until(() => states.includes("retrying"));
  assert.deepEqual(sync.view("a").list, ["x"], "local change kept while failing");
  assert.equal(sync.status(), "retrying");
  sync.apply("a", push("y")); // tapping keeps working while offline
  await until(() => !sync.pending());
  assert.equal(states.at(-1), "saved");
  assert.deepEqual(store.get("a").list, ["x", "y"]);
});

test("retryNow skips the backoff wait", async () => {
  const { store, sync } = await setup({ baseDelay: 5000, maxDelay: 5000 });
  store.failNext = 1;
  sync.apply("a", push("x"));
  await until(() => sync.status() === "retrying");
  sync.retryNow();
  await until(() => !sync.pending(), 500);
  assert.deepEqual(store.get("a").list, ["x"]);
});

test("out-of-date snapshots are ignored", async () => {
  const { store, sync } = await setup();
  const stale = structuredClone(store.get("a")); // rev 1
  sync.apply("a", push(1));
  await until(() => !sync.pending());
  assert.equal(store.get("a").rev, 2);
  store.deliver("a", stale); // a late snapshot from before our save
  assert.deepEqual(sync.view("a").list, [1], "stale snapshot did not roll the screen back");
  store.external("a", (d) => { d.note = "newer"; }); // newer snapshots still come through
  assert.equal(sync.view("a").note, "newer");
});

test("an edit that can't apply on the server is dropped and reported", async () => {
  const { store, sync, dropped } = await setup();
  store.failNext = 1;
  sync.apply("a", push("ok-1"));
  sync.apply("a", (d) => { if (d.note === "locked") throw new Error("round was deleted"); d.list.push("bad"); });
  sync.apply("a", push("ok-2"));
  store.external("a", (d) => { d.note = "locked"; });
  await until(() => !sync.pending());
  await tick(5);
  assert.equal(dropped.length, 1);
  assert.match(dropped[0].message, /round was deleted/);
  assert.deepEqual(store.get("a").list, ["ok-1", "ok-2"]);
  assert.deepEqual(sync.view("a").list, ["ok-1", "ok-2"]);
});

test("a refused write (permission-denied) is not retried forever", async () => {
  const { store, sync, dropped, states } = await setup();
  store.failNext = 1; store.failCode = "permission-denied";
  sync.apply("a", push("too-big"));
  await until(() => !sync.pending());
  assert.equal(dropped.length, 1);
  assert.deepEqual(sync.view("a").list, [], "screen rolls back to the server copy");
  assert.notEqual(states.at(-1), "saved");
});
