/* Firebase Auth (Google Sign-In) + Firestore Cloud Saves & Global Leaderboard.
 * Loaded as an ES module and exposed on window.PokeCloud. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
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

const SAME_ORIGIN_AUTH_HOSTS = new Set([
  'pokepack-battles.cloud.run',
  'pokepack-battles-761524173062.us-east1.run.app',
  'pokepack-battles-eyhefmyg3a-ue.a.run.app',
]);

let app = null;
let auth = null;
let db = null;
let ready = false;
let currentUser = null;
let authListeners = [];
let lbUnsub = null;

function isSessionStorageAvailable() {
  try {
    const k = '__ppb_auth_probe__';
    window.sessionStorage.setItem(k, '1');
    window.sessionStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

function isRestrictedInAppBrowser() {
  const ua = String(navigator?.userAgent || '');
  return /\b(FBAN|FBAV|Instagram|Messenger|Line\/|MicroMessenger|Snapchat|BytedanceWebview|TikTok|Musical\.ly|Discord)\b/i.test(ua);
}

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
    const res = await fetch('/firebase-config.json', { cache: 'no-store' });
    const cfg = await res.json();
    if (!cfg || !cfg.apiKey || !cfg.projectId || !cfg.firestoreDatabaseId) {
      return false;
    }
    // Guarantee first-party same-origin authDomain on Cloud Run so iOS Safari ITP & mobile browsers never drop OAuth initial state!
    const curHost = String(window.location.hostname || '').toLowerCase();
    if (SAME_ORIGIN_AUTH_HOSTS.has(curHost)) {
      cfg.authDomain = curHost;
    }
    app = initializeApp(cfg);
    auth = getAuth(app);
    try {
      await setPersistence(auth, browserLocalPersistence);
    } catch {
      try { await setPersistence(auth, browserSessionPersistence); }
      catch { try { await setPersistence(auth, inMemoryPersistence); } catch {} }
    }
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
  if (isRestrictedInAppBrowser() || !isSessionStorageAvailable()) {
    const e = new Error('In-app browser blocks Google Sign-In storage.');
    e.code = 'auth/in-app-webview';
    e.openTabUrl = standaloneUrl.toString();
    e.userMessage = '📱 In-app link previews (Messenger, Instagram, etc.) block Google Sign-In storage ("missing initial state"). Tap 🧭 / ⋯ → Open in Safari or Chrome, or tap Copy Link below!';
    throw e;
  }
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const res = await signInWithPopup(auth, provider);
    return res.user;
  } catch (err) {
    const code = err?.code || '';
    const msg = String(err?.message || '');
    const isInitialStateOrStorage =
      /missing initial state|sessionStorage|web-storage-unsupported|disallowed_useragent/i.test(msg) ||
      code === 'auth/web-storage-unsupported' ||
      code === 'auth/internal-error';
    const needOpenTab =
      isInitialStateOrStorage ||
      window.self !== window.top ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    const e = new Error(msg || 'Sign-in failed');
    e.code = code;
    e.openTabUrl = needOpenTab ? standaloneUrl.toString() : null;
    if (isInitialStateOrStorage) {
      e.userMessage = '📱 Browser blocked Sign-In session state (often caused by an in-app chat/social link preview or Private Browsing). Open this link directly in Safari or Chrome to sign in!';
    }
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
        last: data.updatedAt?.toMillis?.() || 0,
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

async function syncAll({ displayName, bankroll, badges, stats, binder, dirtyKeys, deletedKeys, netWorth, luckPct, title = '', trophies = [], showcase = [] }) {
  if (!ready || !currentUser) return { ok: false, committedWrites: [], committedDeletes: [], errors: ['Not signed in'] };
  const uid = currentUser.uid;
  const cleanName = safeStr(displayName || currentUser.displayName || 'Trainer', 40) || 'Trainer';
  const cleanBadges = Array.isArray(badges) ? [...new Set(badges.map((b) => safeStr(b, 32)).filter(Boolean))].slice(0, 12) : [];
  const cleanTitle = safeStr(title || '', 48);
  const cleanTrophies = Array.isArray(trophies) ? [...new Set(trophies.map((t) => safeStr(t, 60)).filter(Boolean))].slice(0, 12) : [];
  const allowedTiers = new Set(['common', 'uncommon', 'rare', 'holo', 'double', 'ultra', 'illustration', 'special']);
  const allowedGraders = new Set(['', 'PSA', 'BGS', 'CGC', 'TAG']);
  const safeUrl = (u) => {
    const s = safeStr(u || '', 512).trim();
    return (!s || /^https?:\/\/[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$/.test(s)) ? s : '';
  };
  const cleanShowcase = Array.isArray(showcase)
    ? showcase.slice(0, 6).map((c) => {
        const tier = allowedTiers.has(c?.tier) ? c.tier : 'rare';
        const rawGrader = safeStr(c?.grader || '', 12).toUpperCase();
        const grader = allowedGraders.has(rawGrader) ? rawGrader : '';
        const out = {
          name: safeStr(c?.name || 'Card', 120) || 'Card',
          set: safeStr(c?.set || '', 120),
          number: safeStr(c?.number || '', 32),
          rarity: safeStr(c?.rarity || '', 80),
          variant: safeStr(c?.variant || '', 60),
          tier,
          reverse: !!c?.reverse,
          price: +safeNum(c?.price || 0, 0, 1000000).toFixed(2),
          grade: Math.floor(safeNum(c?.grade || 0, 0, 10)),
          grader,
          disp: safeStr(c?.disp || '', 12),
          pristine: !!c?.pristine,
          blackLabel: !!c?.blackLabel,
          tagScore: Math.floor(safeNum(c?.tagScore || 0, 0, 1000)),
          img: safeUrl(c?.img || ''),
          large: safeUrl(c?.large || ''),
        };
        return out;
      })
    : [];
  const rawWins = Math.floor(safeNum(stats.wins, 0, 1000000));
  const rawLosses = Math.floor(safeNum(stats.losses, 0, 1000000));
  const rawTies = Math.floor(safeNum(stats.ties, 0, 1000000));
  const rawBattles = Math.max(Math.floor(safeNum(stats.battles, 0, 1000000)), rawWins + rawLosses + rawTies);
  const cleanStats = {
    battles: Math.min(1000000, rawBattles),
    wins: Math.min(rawWins, rawBattles),
    losses: Math.min(rawLosses, Math.max(0, rawBattles - rawWins)),
    ties: Math.min(rawTies, Math.max(0, rawBattles - rawWins - rawLosses)),
    spent: +safeNum(stats.spent, 0, 100000000).toFixed(2),
    pulledValue: +safeNum(stats.pulledValue, 0, 100000000).toFixed(2),
    wonValue: +safeNum(stats.wonValue, 0, 100000000).toFixed(2),
    expectedValue: +safeNum(stats.expectedValue, 0, 100000000).toFixed(2),
    packs: Math.floor(safeNum(stats.packs, 0, 1000000)),
    streak: Math.floor(safeNum(stats.streak, -100000, 100000)),
    bestStreak: Math.floor(safeNum(stats.bestStreak, 0, 100000)),
    bestPullName: safeStr(stats.bestPull?.name || '', 120),
    bestPullPrice: +safeNum(stats.bestPull?.price || 0, 0, 1000000).toFixed(2),
    bestPullImg: safeUrl(stats.bestPull?.img || ''),
    bestPullSet: safeStr(stats.bestPull?.set || '', 120),
    bestPullRarity: safeStr(stats.bestPull?.rarity || '', 80),
  };

  const committedWrites = [];
  const committedDeletes = [];
  const errors = [];

  // 1) Sync dirty binder entries & deletions FIRST so pulled cards are never blocked by profile/leaderboard errors!
  const keysToWrite = dirtyKeys ? [...dirtyKeys] : Object.keys(binder || {});
  const keysToDelete = deletedKeys ? [...deletedKeys] : [];
  const buildCardPayload = (rawKey, e) => ({
    uid,
    cardId: safeStr(e.cardId || e.id || rawKey, 64) || 'card',
    name: safeStr(e.name || 'Card', 120) || 'Card',
    number: safeStr(e.number || '', 32),
    set: safeStr(e.set || '', 120),
    rarity: safeStr(e.rarity || '', 80),
    variant: safeStr(e.variant || '', 60),
    reverse: !!e.reverse,
    tier: allowedTiers.has(e.tier) ? e.tier : 'common',
    price: +safeNum(e.price, 0, 1000000).toFixed(2),
    basePrice: +safeNum(e.basePrice ?? e.price, 0, 1000000).toFixed(2),
    grade: Math.floor(safeNum(e.grade || 0, 0, 10)),
    qty: Math.floor(safeNum(e.qty || 1, 1, 9999)),
    img: safeUrl(e.img || ''),
    large: safeUrl(e.large || ''),
    tcgUrl: safeUrl(e.tcgUrl || ''),
    updatedAt: serverTimestamp(),
  });

  if (keysToWrite.length || keysToDelete.length) {
    const writeChunks = [];
    for (let i = 0; i < keysToWrite.length; i += 250) writeChunks.push(keysToWrite.slice(i, i + 250));
    for (const chunk of writeChunks) {
      const batch = writeBatch(db);
      const validInChunk = [];
      for (const rawKey of chunk) {
        const e = binder[rawKey];
        if (!e) { committedWrites.push(rawKey); continue; }
        const docKey = safeCardKey(rawKey);
        batch.set(doc(db, 'profiles', uid, 'binder', docKey), buildCardPayload(rawKey, e));
        validInChunk.push({ rawKey, docKey, e });
      }
      if (!validInChunk.length) continue;
      try {
        await batch.commit();
        for (const item of validInChunk) committedWrites.push(item.rawKey);
      } catch (batchErr) {
        // Fallback: save each card individually so 1 bad card can NEVER drop an entire pack!
        console.warn('Binder batch failed, retrying per-card:', batchErr);
        for (const item of validInChunk) {
          try {
            await setDoc(doc(db, 'profiles', uid, 'binder', item.docKey), buildCardPayload(item.rawKey, item.e));
            committedWrites.push(item.rawKey);
          } catch (cardErr) {
            errors.push(`binder/${item.docKey}: ${cardErr?.message || cardErr}`);
          }
        }
      }
    }

    const delChunks = [];
    for (let i = 0; i < keysToDelete.length; i += 250) delChunks.push(keysToDelete.slice(i, i + 250));
    for (const chunk of delChunks) {
      const batch = writeBatch(db);
      for (const rawKey of chunk) {
        batch.delete(doc(db, 'profiles', uid, 'binder', safeCardKey(rawKey)));
      }
      try {
        await batch.commit();
        for (const rawKey of chunk) committedDeletes.push(rawKey);
      } catch (delErr) {
        for (const rawKey of chunk) {
          try {
            await deleteDoc(doc(db, 'profiles', uid, 'binder', safeCardKey(rawKey)));
            committedDeletes.push(rawKey);
          } catch (singleErr) {
            errors.push(`delete/${rawKey}: ${singleErr?.message || singleErr}`);
          }
        }
      }
    }
  }

  // 2) Write profile document independently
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
    errors.push(`profiles/${uid}: ${err?.message || err}`);
    console.warn('Profile cloud sync failed:', err);
  }

  // 3) Write public leaderboard independently (omit showcase/trophies arrays so Firestore rules stay <400/1000 expressions!)
  const baseLbDoc = {
    uid,
    displayName: cleanName,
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
  };
  const fullLbDoc = {
    ...baseLbDoc,
    photoURL: safeUrl(currentUser.photoURL || ''),
    title: cleanTitle,
    ...(cleanBadges.length ? { badges: cleanBadges } : {}),
  };
  try {
    await setDoc(doc(db, 'leaderboard', uid), fullLbDoc);
  } catch (err) {
    console.warn('Full leaderboard write failed, retrying core leaderboard fields:', err);
    try {
      await setDoc(doc(db, 'leaderboard', uid), {
        ...baseLbDoc,
        bestPullImg: '',
        badgesCount: 0,
      });
    } catch (err2) {
      errors.push(`leaderboard/${uid}: ${err2?.message || err2}`);
      console.warn('Leaderboard cloud sync failed:', err2);
    }
  }

  return { ok: errors.length === 0, committedWrites, committedDeletes, errors };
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

async function getPublicProfile(uid) {
  if (!ready || !currentUser || !uid) return null;
  try {
    const snap = await getDoc(doc(db, 'leaderboard', String(uid).slice(0, 128)));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `leaderboard/${uid}`);
    return null;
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
  getPublicProfile,
  watchLeaderboard,
};
