/* Firebase Auth (Google Sign-In) + Firestore Cloud Saves & Global Leaderboard.
 * Loaded as an ES module and exposed on window.PokeCloud. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  orderBy,
  limit,
  onSnapshot,
  writeBatch,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

let app = null;
let auth = null;
let db = null;
let ready = false;
let currentUser = null;
let authListeners = [];
let lbUnsub = null;

function handleFirestoreError(error, operationType, path) {
  const u = auth?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid ?? null,
      email: u?.email ?? null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId ?? null,
      providerInfo: u?.providerData?.map((p) => ({ providerId: p.providerId, email: p.email })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function safeStr(v, max) {
  return String(v ?? '').slice(0, max);
}
function safeNum(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}
function safeCardKey(k) {
  return String(k || 'card').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

async function init() {
  try {
    const res = await fetch('/firebase-config.json');
    const cfg = await res.json();
    if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.firestoreDatabaseId) {
      return false;
    }
    app = initializeApp(cfg);
    auth = getAuth(app);
    db = getFirestore(app, cfg.firestoreDatabaseId);
    ready = true;
    onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      if (!user && lbUnsub) {
        lbUnsub();
        lbUnsub = null;
      }
      authListeners.forEach((fn) => {
        try { fn(currentUser); } catch (e) { console.error(e); }
      });
    });
    return true;
  } catch (e) {
    console.warn('Cloud init skipped:', e);
    return false;
  }
}

async function signIn() {
  if (!ready || !auth) throw new Error('Cloud sync is not configured.');
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return null;
  }
  try {
    const provider = new GoogleAuthProvider();
    const res = await signInWithPopup(auth, provider);
    return res.user;
  } catch (err) {
    const code = err?.code || '';
    const needOpenTab =
      window.self !== window.top ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    const e = new Error(err?.message || 'Sign-in failed');
    e.code = code;
    e.openTabUrl = needOpenTab ? standaloneUrl.toString() : null;
    throw e;
  }
}

async function signOut() {
  if (lbUnsub) { lbUnsub(); lbUnsub = null; }
  if (auth) await fbSignOut(auth);
}

async function loadCloudState() {
  if (!ready || !currentUser) return null;
  const uid = currentUser.uid;
  const profilePath = `profiles/${uid}`;
  const binderPath = `profiles/${uid}/binder`;
  try {
    const pSnap = await getDoc(doc(db, 'profiles', uid));
    const bSnap = await getDocs(collection(db, 'profiles', uid, 'binder'));
    const binder = {};
    bSnap.forEach((d) => {
      const data = d.data();
      binder[d.id] = {
        id: d.id,
        cardId: data.cardId,
        name: data.name,
        number: data.number || '',
        set: data.set,
        rarity: data.rarity || '',
        variant: data.variant || '',
        reverse: !!data.reverse,
        tier: data.tier || 'common',
        price: Number(data.price) || 0,
        basePrice: Number(data.basePrice) || Number(data.price) || 0,
        grade: Number(data.grade) || 0,
        qty: Number(data.qty) || 1,
        img: data.img || '',
        large: data.large || '',
        tcgUrl: data.tcgUrl || '',
        last: data.updatedAt?.toMillis?.() || Date.now(),
      };
    });
    return {
      profile: pSnap.exists() ? pSnap.data() : null,
      binder,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, profilePath + ' / ' + binderPath);
  }
}

async function syncAll({ displayName, bankroll, badges, stats, binder, dirtyKeys, deletedKeys, netWorth, luckPct }) {
  if (!ready || !currentUser) return;
  const uid = currentUser.uid;
  const cleanName = safeStr(displayName || currentUser.displayName || 'Trainer', 40) || 'Trainer';
  const cleanBadges = Array.isArray(badges) ? [...new Set(badges.map((b) => safeStr(b, 32)))].slice(0, 12) : [];
  const cleanStats = {
    battles: Math.floor(safeNum(stats.battles, 0, 1000000)),
    wins: Math.floor(safeNum(stats.wins, 0, 1000000)),
    losses: Math.floor(safeNum(stats.losses, 0, 1000000)),
    ties: Math.floor(safeNum(stats.ties, 0, 1000000)),
    spent: +safeNum(stats.spent, 0, 100000000).toFixed(2),
    pulledValue: +safeNum(stats.pulledValue, 0, 100000000).toFixed(2),
    wonValue: +safeNum(stats.wonValue, 0, 100000000).toFixed(2),
    expectedValue: +safeNum(stats.expectedValue, 0, 100000000).toFixed(2),
    packs: Math.floor(safeNum(stats.packs, 0, 1000000)),
    streak: Math.floor(safeNum(stats.streak, -100000, 100000)),
    bestStreak: Math.floor(safeNum(stats.bestStreak, 0, 100000)),
    bestPullName: safeStr(stats.bestPull?.name || '', 120),
    bestPullPrice: +safeNum(stats.bestPull?.price || 0, 0, 1000000).toFixed(2),
    bestPullImg: safeStr(stats.bestPull?.img || '', 512),
    bestPullSet: safeStr(stats.bestPull?.set || '', 120),
    bestPullRarity: safeStr(stats.bestPull?.rarity || '', 80),
  };

  try {
    await setDoc(doc(db, 'profiles', uid), {
      uid,
      displayName: cleanName,
      bankroll: +safeNum(bankroll, 0, 100000000).toFixed(2),
      badges: cleanBadges,
      stats: cleanStats,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `profiles/${uid}`);
  }

  try {
    await setDoc(doc(db, 'leaderboard', uid), {
      uid,
      displayName: cleanName,
      photoURL: safeStr(currentUser.photoURL || '', 512),
      netWorth: +safeNum(netWorth, 0, 100000000).toFixed(2),
      bestPullPrice: cleanStats.bestPullPrice,
      bestPullName: cleanStats.bestPullName,
      bestPullImg: cleanStats.bestPullImg,
      bestPullSet: cleanStats.bestPullSet,
      luckPct: +safeNum(luckPct, -100, 100000).toFixed(1),
      wins: cleanStats.wins,
      battles: cleanStats.battles,
      bestStreak: cleanStats.bestStreak,
      badgesCount: cleanBadges.length,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `leaderboard/${uid}`);
  }

  // Sync dirty binder entries & deletions in batches of 400.
  const keysToWrite = dirtyKeys ? [...dirtyKeys] : Object.keys(binder || {});
  const keysToDelete = deletedKeys ? [...deletedKeys] : [];
  if (!keysToWrite.length && !keysToDelete.length) return;

  try {
    let ops = 0;
    let batch = writeBatch(db);
    const flush = async () => {
      if (ops > 0) { await batch.commit(); batch = writeBatch(db); ops = 0; }
    };
    for (const rawKey of keysToWrite) {
      const e = binder[rawKey];
      if (!e) continue;
      const docKey = safeCardKey(rawKey);
      batch.set(doc(db, 'profiles', uid, 'binder', docKey), {
        uid,
        cardId: safeStr(e.cardId || e.id || rawKey, 64),
        name: safeStr(e.name, 120),
        number: safeStr(e.number || '', 32),
        set: safeStr(e.set || '', 120),
        rarity: safeStr(e.rarity || '', 80),
        variant: safeStr(e.variant || '', 60),
        reverse: !!e.reverse,
        tier: safeStr(e.tier || 'common', 32),
        price: +safeNum(e.price, 0, 1000000).toFixed(2),
        basePrice: +safeNum(e.basePrice ?? e.price, 0, 1000000).toFixed(2),
        grade: Math.floor(safeNum(e.grade || 0, 0, 10)),
        qty: Math.floor(safeNum(e.qty || 1, 1, 9999)),
        img: safeStr(e.img || '', 512),
        large: safeStr(e.large || '', 512),
        tcgUrl: safeStr(e.tcgUrl || '', 512),
        updatedAt: serverTimestamp(),
      });
      ops++;
      if (ops >= 400) await flush();
    }
    for (const rawKey of keysToDelete) {
      batch.delete(doc(db, 'profiles', uid, 'binder', safeCardKey(rawKey)));
      ops++;
      if (ops >= 400) await flush();
    }
    await flush();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `profiles/${uid}/binder`);
  }
}

async function clearCloudBinder(keys) {
  if (!ready || !currentUser || !keys?.length) return;
  const uid = currentUser.uid;
  try {
    let ops = 0;
    let batch = writeBatch(db);
    for (const k of keys) {
      batch.delete(doc(db, 'profiles', uid, 'binder', safeCardKey(k)));
      ops++;
      if (ops >= 400) { await batch.commit(); batch = writeBatch(db); ops = 0; }
    }
    if (ops > 0) await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `profiles/${uid}/binder`);
  }
}

function watchLeaderboard(metric, onData, onErr) {
  if (lbUnsub) { lbUnsub(); lbUnsub = null; }
  if (!ready || !currentUser) return () => {};
  const allowed = ['netWorth', 'bestPullPrice', 'luckPct', 'wins'];
  const field = allowed.includes(metric) ? metric : 'netWorth';
  const q = query(collection(db, 'leaderboard'), orderBy(field, 'desc'), limit(25));
  lbUnsub = onSnapshot(
    q,
    (snap) => {
      const rows = [];
      snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
      onData(rows);
    },
    (err) => {
      try { handleFirestoreError(err, OperationType.LIST, 'leaderboard'); } catch (wrapped) {
        if (onErr) onErr(wrapped);
      }
    }
  );
  return () => { if (lbUnsub) { lbUnsub(); lbUnsub = null; } };
}

window.PokeCloud = {
  initPromise: init(),
  isReady: () => ready,
  getUser: () => currentUser,
  onAuth: (fn) => {
    authListeners.push(fn);
    if (ready) fn(currentUser);
  },
  signIn,
  signOut,
  loadCloudState,
  syncAll,
  clearCloudBinder,
  watchLeaderboard,
};
