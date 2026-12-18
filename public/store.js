// Storage: Firestore when firebase-config.js is filled in, otherwise this browser only.
// firebase-config.js is gitignored (copy firebase-config.example.js). If it is missing the app runs in demo mode.
// One document per section: sections/{longRandomId}. Anyone with the link can open and edit it.
// Both stores have the same shape. update() runs `mutate` on the latest saved copy, bumps
// `rev` and returns { result, doc } with the copy it wrote. sync.js builds the optimistic,
// retrying save queue on top of this.
const config = await import("./firebase-config.js").catch(() => ({}));
const firebaseConfig = config.firebaseConfig ?? {};
export const reportToDefault = config.reportToDefault ?? "";

const SDK = "13.2.0"; // Firebase JS SDK version loaded from Google's CDN
const clean = (v) => JSON.parse(JSON.stringify(v)); // Firestore rejects undefined values
const missing = () => Object.assign(new Error("This section no longer exists."), { code: "not-found" });

export async function openStore() {
  if (firebaseConfig.apiKey) {
    try { return await firestoreStore(); }
    catch (e) { console.error("Firebase failed to load, using local mode", e); }
  }
  return localStore();
}

async function firestoreStore() {
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${SDK}/firebase-app.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${SDK}/firebase-firestore.js`);
  const app = initializeApp(firebaseConfig);
  let db;
  try {
    // Offline persistence: sections open from the on-device cache and survive a reload on bad Wi-Fi.
    db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  } catch (e) {
    console.warn("Firestore offline cache unavailable, using memory cache", e);
    db = fs.getFirestore(app);
  }
  const ref = (id) => fs.doc(db, "sections", id);
  return {
    mode: "cloud",
    create: (id, data) => fs.setDoc(ref(id), clean(data)),
    subscribe(id, onData, onError) {
      return fs.onSnapshot(ref(id), (snap) => {
        // Offline with nothing cached isn't proof the section is gone; wait for the server.
        if (!snap.exists() && snap.metadata.fromCache) return;
        onData(snap.exists() ? snap.data() : null);
      }, onError);
    },
    // Runs `mutate` on the latest saved copy, so two people editing at once never overwrite each other.
    async update(id, mutate) {
      let result, written;
      await fs.runTransaction(db, async (tx) => {
        const snap = await tx.get(ref(id));
        if (!snap.exists()) throw missing();
        const doc = structuredClone(snap.data());
        result = mutate(doc);
        doc.updatedAt = Date.now();
        doc.rev = (doc.rev || 0) + 1;
        written = clean(doc);
        tx.set(ref(id), written);
      });
      return { result, doc: written };
    },
  };
}

function localStore() {
  const mem = new Map();
  const read = (id) => {
    try { const raw = localStorage.getItem("np:section:" + id); if (raw) return JSON.parse(raw); } catch {}
    return mem.has(id) ? structuredClone(mem.get(id)) : null;
  };
  const write = (id, doc) => {
    mem.set(id, clean(doc));
    try { localStorage.setItem("np:section:" + id, JSON.stringify(doc)); } catch {}
  };
  const listeners = new Map();
  const emit = (id) => (listeners.get(id) || []).forEach((fn) => fn(read(id)));
  try {
    addEventListener("storage", (e) => {
      if (e.key && e.key.startsWith("np:section:")) emit(e.key.slice(11));
    });
  } catch {}
  return {
    mode: "local",
    async create(id, data) { write(id, data); emit(id); },
    subscribe(id, onData) {
      const list = listeners.get(id) || [];
      list.push(onData); listeners.set(id, list);
      queueMicrotask(() => onData(read(id)));
      return () => listeners.set(id, (listeners.get(id) || []).filter((f) => f !== onData));
    },
    async update(id, mutate) {
      // Developer aid for rehearsing slow or failing saves in demo mode, from the browser console:
      //   npSimulate = { delayMs: 800 }   or   npSimulate = { fail: true }   (npSimulate = null to stop)
      const sim = globalThis.npSimulate;
      if (sim?.delayMs) await new Promise((r) => setTimeout(r, sim.delayMs));
      if (sim?.fail) throw Object.assign(new Error("Simulated save failure (demo mode)"), { code: "unavailable" });
      const doc = read(id);
      if (!doc) throw missing();
      const result = mutate(doc);
      doc.updatedAt = Date.now();
      doc.rev = (doc.rev || 0) + 1;
      write(id, doc); emit(id);
      return { result, doc: clean(doc) };
    },
  };
}

// Sections opened in this browser, so they are one click away next time.
export const recent = {
  list() {
    try { return JSON.parse(localStorage.getItem("np:recent") || "[]"); } catch { return []; }
  },
  // `meta` is an optional summary shown on the home cards: { students, rounds, lastRound: "YYYY-MM-DD" }.
  remember(id, name, meta) {
    try {
      const all = recent.list(), prev = all.find((s) => s.id === id);
      const list = all.filter((s) => s.id !== id);
      list.unshift({ id, name, at: Date.now(), ...((meta || prev?.meta) ? { meta: meta || prev.meta } : {}) });
      localStorage.setItem("np:recent", JSON.stringify(list.slice(0, 20)));
    } catch {}
  },
  forget(id) {
    try { localStorage.setItem("np:recent", JSON.stringify(recent.list().filter((s) => s.id !== id))); } catch {}
  },
};

export function newId(len = 20) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}
