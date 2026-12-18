// Optimistic edits with an ordered, retrying save queue. No DOM.
//
// apply(sid, fn) runs `fn` on a copy of the section right away and returns its result, so the
// screen updates without waiting for the network. The same `fn` is queued and replayed later
// inside store.update, a transaction on the latest server copy. `fn` must be deterministic:
// take randomness (a seed), new ids and timestamps from its closure, never from
// Math.random() or Date.now() inside it. Then the replay matches what the screen showed.
//
// Saves run in order. Queued edits for one section go up together in one transaction.
// A failed save keeps the local change and retries with backoff (1s, 2s, 4s … 15s).
// While a section has unsaved edits, incoming snapshots never replace them: the newest server
// copy is held and shown once that section's queue is empty. Snapshots older than a copy we
// already have (by `rev`, which store.update bumps on every save) are ignored.
//
// Errors that retrying can't fix (rules rejected the write, the section is gone, or `fn`
// threw on the server copy) drop those edits, rebuild the screen from the server copy plus
// any edits still queued, and are reported through onDropped.

const PERMANENT = new Set(["permission-denied", "invalid-argument", "not-found", "out-of-range", "unimplemented"]);

class EditFailed extends Error {
  constructor(op, cause) { super(cause?.message || String(cause)); this.op = op; this.cause = cause; }
}

const rev = (d) => (d && d.rev) || 0;

// Stable JSON with sorted keys, ignoring save bookkeeping, to tell whether two copies differ.
function canon(v) {
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).filter((k) => k !== "rev" && k !== "updatedAt" && v[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  }
  return JSON.stringify(v ?? null);
}

export function createSync(store, { baseDelay = 1000, maxDelay = 15000, onStatus, onDropped } = {}) {
  const queue = [];          // { sid, fn }, oldest first
  const server = new Map();  // sid -> newest server copy seen (or null if missing)
  const local = new Map();   // sid -> what the screen shows: server copy plus queued edits
  const subs = new Map();    // sid -> Set of onDoc listeners
  let busy = false, timer = null, delay = 0, failing = false, recovering = false, state = "idle";

  const pendingFor = (sid) => queue.some((op) => op.sid === sid);

  function setState(next) {
    if (next === state) return;
    state = next;
    if (onStatus) onStatus(state);
  }
  const refreshState = () => setState(failing ? "retrying" : queue.length ? "saving" : "idle");

  function emit(sid) {
    const d = local.get(sid) ?? null;
    for (const fn of subs.get(sid) || []) fn(d);
  }

  // Show a server copy, notifying listeners only if it differs from what's on screen.
  function show(sid, d) {
    const prev = local.get(sid);
    if (prev !== undefined && (prev === null) === (d === null) && (d === null || canon(prev) === canon(d))) return;
    local.set(sid, d ? structuredClone(d) : null);
    emit(sid);
  }

  function receive(sid, data) {
    const known = server.get(sid);
    if (data && known && rev(data) < rev(known)) return; // older than a copy we already have
    server.set(sid, data);
    if (!pendingFor(sid)) show(sid, data);
  }

  // Server copy plus every queued edit for this section, dropping edits that no longer apply.
  function rebuild(sid) {
    let d = server.has(sid) ? structuredClone(server.get(sid)) : null;
    const bad = new Set();
    for (const op of queue) {
      if (op.sid !== sid) continue;
      if (!d) { bad.add(op); continue; }
      try { const next = structuredClone(d); op.fn(next); d = next; } catch { bad.add(op); }
    }
    if (bad.size) for (let i = queue.length - 1; i >= 0; i--) if (bad.has(queue[i])) queue.splice(i, 1);
    local.set(sid, d);
    emit(sid);
  }

  async function kick() {
    if (busy || timer || !queue.length) return;
    busy = true;
    const sid = queue[0].sid, batch = [];
    for (const op of queue) { if (op.sid !== sid) break; batch.push(op); }
    try {
      const { doc: written } = await store.update(sid, (d) => {
        for (const op of batch) {
          try { op.fn(d); } catch (e) { throw new EditFailed(op, e); }
        }
      });
      queue.splice(0, batch.length); // only kick() removes from the head, so the batch is still there
      if (!server.get(sid) || rev(written) >= rev(server.get(sid))) server.set(sid, written);
      failing = false; delay = 0;
      if (!pendingFor(sid)) show(sid, server.get(sid));
    } catch (e) {
      if (e instanceof EditFailed || PERMANENT.has(e?.code)) {
        // Retrying won't help. Drop the edit that failed (or all of this section's edits if the
        // write itself was refused), and show what the server has plus anything still queued.
        const drop = e instanceof EditFailed ? new Set([e.op]) : new Set(queue.filter((op) => op.sid === sid));
        for (let i = queue.length - 1; i >= 0; i--) if (drop.has(queue[i])) queue.splice(i, 1);
        failing = false; recovering = false; delay = 0;
        rebuild(sid);
        if (onDropped) onDropped(e instanceof EditFailed ? e.cause : e, sid);
      } else {
        failing = true; recovering = true;
        delay = delay ? Math.min(maxDelay, delay * 2) : baseDelay;
        timer = setTimeout(() => { timer = null; kick(); }, delay);
      }
    } finally {
      busy = false;
    }
    if (!queue.length && recovering && !failing) { recovering = false; state = "idle"; setState("saved"); }
    else refreshState();
    if (!timer) kick();
  }

  return {
    /** Listen to a section. onDoc gets the on-screen copy (or null if the section doesn't exist). */
    open(sid, onDoc, onError) {
      let set = subs.get(sid);
      if (!set) subs.set(sid, (set = new Set()));
      set.add(onDoc);
      if (local.has(sid)) queueMicrotask(() => { if (set.has(onDoc)) onDoc(local.get(sid)); });
      const unsub = store.subscribe(sid, (data) => receive(sid, data), onError);
      return () => { set.delete(onDoc); unsub(); };
    },
    /** The copy to show for a section, including unsaved edits. */
    view: (sid) => local.get(sid) ?? null,
    /** Apply an edit now and queue it to save. Returns fn's result. Throws (and queues nothing) if fn throws. */
    apply(sid, fn) {
      const cur = local.get(sid);
      if (!cur) throw new Error("This section hasn't loaded yet.");
      const draft = structuredClone(cur);
      const result = fn(draft);
      local.set(sid, draft);
      queue.push({ sid, fn });
      refreshState();
      kick();
      return result;
    },
    /** Skip the backoff wait and try now (for example when the browser comes back online). */
    retryNow() {
      if (!timer) return;
      clearTimeout(timer); timer = null;
      kick();
    },
    pending: () => queue.length,
    status: () => state,
  };
}
