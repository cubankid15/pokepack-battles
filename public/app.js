/* PokéPack Battles 2.0 — Bankroll, Gym Ladder, PSA Grading, Chaos Draft, Highest Hit,
 * God Packs, Drag-to-Tear Packs, Corner Peek, Confetti, Online Friend Rooms & Cloud Sync. */
(() => {
  'use strict';

  const P = window.PokePacks;
  const SPEEDS = {
    slow: { card: 460, rare: 1200, between: 1900 },
    normal: { card: 220, rare: 820, between: 1350 },
    fast: { card: 70, rare: 280, between: 800 },
  };
  const BIG_HIT_USD = 20;
  const START_BANKROLL = 100;

  // ---------------- state ----------------
  const S = {
    sets: [],
    set: null,
    prep: null,
    prepCache: new Map(), // setId -> prepared set (for Chaos Draft & Ladder)
    cfg: { mode: 'cpu', rule: 'total', stakes: 'bankroll', packs: 3, cost: 5, wager: 0, flipMode: 'manual', speed: 'normal', chaos: false },
    battle: null,
    busy: false,
    auto: false,
    lbMetric: 'netWorth',
    lbUnsub: null,
    binderSet: 'all',
    binderFilter: 'all',
    binderQuery: '',
    binderShowMissing: false,
    binderSelectMode: false,
    binderSelected: new Set(),
    binderKeepOne: false,
    massSellMaxPrice: 5,
    massSellType: 'raw',      // 'raw' | 'slabs' | 'both'
    massSellSlabMode: 'non10', // 'non10' | 'all'
    massSellProtectShowcase: true,
    binderNinePocket: false,
    binderPage: 0,
    binderPageTurnDir: '',
    chasesExpanded: false,
    lastChases: null,
    modeChasesExpanded: false,
    ladderSub: 'gym',
    cupRule: 'total',
    cup: null,
    battleSub: 'packs',
    stackMode: true,
    fastRip: false,
    stackCursor: 0,
    stackAutoTimer: null,
    clashSelected: [],
    trade: { code: null, playerId: null, es: null, state: null, appliedCode: '' },
    party: { code: null, playerId: null, es: null, state: null, cfgPacks: 3, cfgStakes: 'free', chargedRound: 0, addedPacks: new Set() },
    modes: { sub: 'box', stakes: 'bankroll', setId: 'sv3pt5', prep: null, box: null, activeRip: null, boxStackTimer: null, singleRipCount: 0, hunt: null, hunting: false },
    dirtyBinder: new Set(),
    deletedBinder: new Set(),
    keyVer: new Map(), // cardKey -> local mutation counter so in-flight syncs never drop newer pulls
    syncTimer: null,
    syncRetryTimer: null,
    syncRetryMs: 3000,
    syncInFlight: false,
    syncQueued: false,
    cloudHydrated: false,
    localMutatedBeforeHydrate: false,
    binderLimit: 80,
    net: {
      code: null, playerId: null, es: null, poll: null, room: null,
      renderedKey: '', oppRenderedKey: '', pendingFlips: new Set(),
      flipTimer: null, lastHitId: null, finishedMatchKey: '',
    },
  };

  // ---------------- utils ----------------
  const $ = (sel) => document.querySelector(sel);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const money = (n) => '$' + (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const KNOWN_IMG_FIX = {
    'https://assets.tcgdex.net/en/me/30th/B/low.webp': 'https://product-images.tcgplayer.com/fit-in/437x437/717609.jpg',
    'https://assets.tcgdex.net/en/me/30th/B/high.webp': 'https://tcgplayer-cdn.tcgplayer.com/product/717609_in_1000x1000.jpg',
    'https://assets.tcgdex.net/en/me/30th/G/low.webp': 'https://product-images.tcgplayer.com/fit-in/437x437/717608.jpg',
    'https://assets.tcgdex.net/en/me/30th/G/high.webp': 'https://tcgplayer-cdn.tcgplayer.com/product/717608_in_1000x1000.jpg',
    'https://assets.tcgdex.net/en/me/30th/R/low.webp': 'https://product-images.tcgplayer.com/fit-in/437x437/717607.jpg',
    'https://assets.tcgdex.net/en/me/30th/R/high.webp': 'https://tcgplayer-cdn.tcgplayer.com/product/717607_in_1000x1000.jpg',
  };
  const fallbackImgMap = new Map();
  const hdDowngradeMap = new Map();
  const img = (u) => {
    if (!u || typeof u !== 'string') return '';
    const trimmed = u.trim();
    if (KNOWN_IMG_FIX[trimmed]) return KNOWN_IMG_FIX[trimmed];
    if (/^\/(img|foils)\/[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$/.test(trimmed)) return trimmed;
    if (!/^https?:\/\/[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$/.test(trimmed)) return '';
    return trimmed.replace('https://images.pokemontcg.io/', '/img/');
  };
  // Upgrades 245px card thumbnails to razor-sharp 734x1024 (_hires.png / high.webp / 1000x1000) with zero-404 auto-fallback!
  const hdImg = (u, fallbackSmall = '') => {
    const base = img(u);
    const sm = fallbackSmall ? img(fallbackSmall) : base;
    if (!base) return sm || '';
    if (/_hires\.png$/i.test(base) || /\/high\.webp$/i.test(base) || /_in_1000x1000\.jpg$/i.test(base)) {
      if (sm && sm !== base) hdDowngradeMap.set(base, sm);
      return base;
    }
    const pokemontcgMatch = base.match(/^(\/img\/[^/]+\/)([^/?#]+)\.png$/i);
    if (pokemontcgMatch && !/^(logo|symbol)$/i.test(pokemontcgMatch[2])) {
      const hi = `${pokemontcgMatch[1]}${pokemontcgMatch[2]}_hires.png`;
      hdDowngradeMap.set(hi, sm || base);
      return hi;
    }
    if (/^https:\/\/assets\.tcgdex\.net\/.+\/low\.webp$/i.test(base)) {
      const hi = base.replace(/\/low\.webp$/i, '/high.webp');
      const fixedHi = KNOWN_IMG_FIX[hi] || hi;
      hdDowngradeMap.set(fixedHi, sm || base);
      return fixedHi;
    }
    const tcgpMatch = base.match(/^https:\/\/product-images\.tcgplayer\.com\/fit-in\/437x437\/(\d+)\.jpg$/i);
    if (tcgpMatch) {
      const hi = `https://tcgplayer-cdn.tcgplayer.com/product/${tcgpMatch[1]}_in_1000x1000.jpg`;
      hdDowngradeMap.set(hi, sm || base);
      return hi;
    }
    return base;
  };
  function registerCardFallbacks(cards) {
    if (!Array.isArray(cards)) return;
    for (const c of cards) {
      const pid = (c.tcgUrl || c.tcgplayer?.url || '').match(/\/product\/(\d+)/)?.[1];
      if (!pid) continue;
      const sm = img(c.images?.small);
      const lg = img(c.images?.large);
      const hd = hdImg(c.images?.large || c.images?.small, c.images?.small);
      const fbSm = `https://product-images.tcgplayer.com/fit-in/437x437/${pid}.jpg`;
      const fbLg = `https://tcgplayer-cdn.tcgplayer.com/product/${pid}_in_1000x1000.jpg`;
      if (sm && sm !== fbSm) fallbackImgMap.set(sm, fbSm);
      if (lg && lg !== fbLg) fallbackImgMap.set(lg, fbLg);
      if (hd && hd !== fbLg) fallbackImgMap.set(hd, fbLg);
    }
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Season 1 Fresh-Start Epoch: wipes pre-Season-1 localStorage progress once per device so old binders/bankrolls never re-upload after a global wipe!
  const SEASON_EPOCH = 's1_fresh_20261227';
  const SEASON_EPOCH_TS = Date.UTC(2026, 11, 27, 20, 48, 30);
  let didSeasonFreshReset = false;
  (function enforceSeasonEpoch() {
    try {
      const cur = localStorage.getItem('ppb_season_epoch');
      if (cur === SEASON_EPOCH) return;
      const hadPriorData = localStorage.getItem('ppb_bankroll') !== null || localStorage.getItem('ppb_binder') !== null;
      const RESET_KEYS = [
        'ppb_achievements', 'ppb_badges', 'ppb_bailout_ts', 'ppb_bankroll',
        'ppb_binder', 'ppb_binder_skin', 'ppb_cosmetics', 'ppb_daily',
        'ppb_deleted_binder', 'ppb_dirty_binder', 'ppb_era_claimed',
        'ppb_guess_stats', 'ppb_hitfeed', 'ppb_locked', 'ppb_master_sets',
        'ppb_nw_hist', 'ppb_oak_gift_v1', 'ppb_pity', 'ppb_sealed_vault',
        'ppb_showcase', 'ppb_stats', 'ppb_weekly_state', 'ppb_wishlist',
      ];
      for (const k of RESET_KEYS) localStorage.removeItem(k);
      try { sessionStorage.removeItem('ppb_room'); } catch {}
      localStorage.setItem('ppb_season_epoch', SEASON_EPOCH);
      if (hadPriorData) didSeasonFreshReset = true;
    } catch {}
  })();

  // Write-through memory cache avoids re-parsing multi-MB ppb_binder JSON 10x per pack!
  const memStore = new Map();
  function compactBinderMap(b) {
    if (!b || typeof b !== 'object') return {};
    for (const e of Object.values(b)) {
      if (!e || typeof e !== 'object') continue;
      if (e.breakdown !== undefined) delete e.breakdown;
      if (e.source !== undefined) delete e.source;
      if (e.updatedAt !== undefined) delete e.updatedAt;
      if (e.large && e.large === e.img) delete e.large;
    }
    return b;
  }
  const load = (k, d) => {
    if (memStore.has(k)) {
      const cached = memStore.get(k);
      return cached === undefined ? d : cached;
    }
    try {
      const raw = localStorage.getItem(k);
      if (raw == null) { memStore.set(k, undefined); return d; }
      const parsed = JSON.parse(raw);
      memStore.set(k, parsed);
      return parsed ?? d;
    } catch {
      return d;
    }
  };
  const removeSaved = (k) => {
    memStore.delete(k);
    try { localStorage.removeItem(k); } catch {}
  };
  let quotaWarned = false;
  const save = (k, v) => {
    const val = k === 'ppb_binder' ? compactBinderMap(v) : v;
    memStore.set(k, val);
    try {
      localStorage.setItem(k, JSON.stringify(val));
      return true;
    } catch (err) {
      // Auto-recover from browser localStorage quota limits so pulled cards NEVER vanish!
      try {
        const hf = load('ppb_hitfeed', []);
        if (Array.isArray(hf) && hf.length > 20) {
          const trimmed = hf.slice(0, 20);
          memStore.set('ppb_hitfeed', trimmed);
          localStorage.setItem('ppb_hitfeed', JSON.stringify(trimmed));
        }
        const nw = load('ppb_nw_hist', []);
        if (Array.isArray(nw) && nw.length > 15) {
          const trimmed = nw.slice(-15);
          memStore.set('ppb_nw_hist', trimmed);
          localStorage.setItem('ppb_nw_hist', JSON.stringify(trimmed));
        }
        const b = memStore.get('ppb_binder');
        if (b && typeof b === 'object') {
          compactBinderMap(b);
          localStorage.setItem('ppb_binder', JSON.stringify(b));
        }
        localStorage.setItem(k, JSON.stringify(val));
        return true;
      } catch (err2) {
        console.warn('localStorage quota hit for', k, err2);
        if (!quotaWarned) {
          quotaWarned = true;
          showToast('⚠️ Browser storage is nearly full — syncing cards directly to your Cloud Profile!', 'warn');
        }
        return false;
      }
    }
  };

  // Restore any unsynced cloud queue left over from a previous reload / tab close
  try {
    const savedDirty = load('ppb_dirty_binder', []);
    if (Array.isArray(savedDirty)) savedDirty.forEach((k) => { if (k) S.dirtyBinder.add(String(k)); });
    const savedDel = load('ppb_deleted_binder', []);
    if (Array.isArray(savedDel)) savedDel.forEach((k) => { if (k) S.deletedBinder.add(String(k)); });
  } catch {}

  function persistSyncQueue() {
    save('ppb_dirty_binder', [...S.dirtyBinder].slice(0, 4000));
    save('ppb_deleted_binder', [...S.deletedBinder].slice(0, 2000));
  }
  function markBinderDirty(key) {
    if (!key) return;
    const k = String(key);
    S.dirtyBinder.add(k);
    S.deletedBinder.delete(k);
  }
  function markBinderDeleted(key) {
    if (!key) return;
    const k = String(key);
    S.dirtyBinder.delete(k);
    S.deletedBinder.add(k);
  }
  {
    const rawDirtyAdd = S.dirtyBinder.add.bind(S.dirtyBinder);
    S.dirtyBinder.add = (k) => {
      const key = String(k || '');
      if (!key) return S.dirtyBinder;
      S.keyVer.set(key, (S.keyVer.get(key) || 0) + 1);
      if (!S.cloudHydrated) S.localMutatedBeforeHydrate = true;
      return rawDirtyAdd(key);
    };
    const rawDelAdd = S.deletedBinder.add.bind(S.deletedBinder);
    S.deletedBinder.add = (k) => {
      const key = String(k || '');
      if (!key) return S.deletedBinder;
      S.keyVer.set(key, (S.keyVer.get(key) || 0) + 1);
      if (!S.cloudHydrated) S.localMutatedBeforeHydrate = true;
      return rawDelAdd(key);
    };
  }

  const QUICK_SETS = [
    { id: 'sv3pt5', label: '🔥 151' },
    { id: 'sv8pt5', label: '✨ Prismatic' },
    { id: 'swsh12pt5', label: '👑 Crown Zenith' },
    { id: 'sv8', label: '⚡ Surging Sparks' },
    { id: 'sv10', label: '🚀 Destined Rivals' },
    { id: 'swsh7', label: '🐉 Evolving Skies' },
    { id: 'me6', label: '💎 Delta Reign' },
    { id: 'base1', label: '🏛️ Base Set' },
    { id: 'chaos', label: '🎲 Chaos Draft', battleOnly: true },
  ];

  function showToast(msg, type = 'info') {
    const stack = $('#toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function updateBinderBadge() {
    const badge = $('#binderTabBadge');
    if (!badge) return;
    const binder = load('ppb_binder', {});
    const count = Object.values(binder).reduce((a, e) => a + (e.qty || 0), 0);
    badge.textContent = count > 999 ? '999+' : String(count);
    badge.classList.toggle('hidden', count === 0);
    if (typeof updateBinderMarketBadges === 'function') updateBinderMarketBadges(binder);
  }

  function updateScoreMeter(ys, cs, youName = 'You', oppName = 'Rival') {
    const mYou = $('#meterYou'), mCpu = $('#meterCpu'), mDiff = $('#meterDiff');
    if (!mYou || !mCpu || !mDiff) return;
    const sum = (ys || 0) + (cs || 0);
    const pctYou = sum > 0 ? Math.max(4, Math.min(96, (ys / sum) * 100)) : 50;
    mYou.style.width = pctYou.toFixed(1) + '%';
    mCpu.style.width = (100 - pctYou).toFixed(1) + '%';
    const diff = (ys || 0) - (cs || 0);
    mDiff.classList.remove('lead-you', 'lead-cpu');
    if (sum === 0) {
      mDiff.textContent = 'Even — Rip your pack to score!';
    } else if (Math.abs(diff) < 0.005) {
      mDiff.textContent = 'Dead even!';
    } else if (diff > 0) {
      mDiff.classList.add('lead-you');
      mDiff.textContent = `${youName} leading by +${money(diff)}`;
    } else {
      mDiff.classList.add('lead-cpu');
      mDiff.textContent = `${oppName} ahead by +${money(Math.abs(diff))}`;
    }
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  // ---------------- bankroll & badges ----------------
  function getBankroll() {
    const v = load('ppb_bankroll', null);
    return typeof v === 'number' && Number.isFinite(v) ? v : START_BANKROLL;
  }
  function setBankroll(val) {
    const clean = Math.max(0, +(Number(val) || 0).toFixed(2));
    save('ppb_bankroll', clean);
    renderBankroll();
    if (typeof recordNetWorthPoint === 'function') recordNetWorthPoint();
    scheduleCloudSync();
  }
  function addBankroll(delta) { setBankroll(getBankroll() + delta); }
  function getBadges() { return load('ppb_badges', []); }
  function addBadge(id) {
    const b = getBadges();
    if (!b.includes(id)) { b.push(id); save('ppb_badges', b); scheduleCloudSync(); return true; }
    return false;
  }
  function renderBankroll() {
    const br = getBankroll();
    $('#bankrollVal').textContent = money(br);
    const binderEmpty = Object.keys(load('ppb_binder', {})).length === 0;
    $('#stipendBtn').classList.toggle('hidden', !(br < 5 && binderEmpty));
    const sp = $('#streakPill');
    if (sp) {
      const st = loadStats();
      const s = st?.streak || 0;
      if (s >= 2) {
        const pct = s >= 5 ? 50 : s >= 3 ? 30 : 15;
        sp.textContent = `🔥 ${s}W (+${pct}%)`;
        sp.classList.remove('hidden');
      } else {
        sp.classList.add('hidden');
      }
    }
    updateCostReadout();
    renderPityMeter();
  }

  // ---------------- Hot Pack Pity Meter (Cold-Streak Protection: 5 dry packs -> Guaranteed Ultra+ Hit!) ----------------
  const PITY_MAX = 5;
  function getPity() { return Math.max(0, Math.min(PITY_MAX, Number(load('ppb_pity', 0)) || 0)); }
  function setPity(v) {
    save('ppb_pity', Math.max(0, Math.min(PITY_MAX, Math.floor(v))));
    renderPityMeter();
  }
  function renderPityMeter() {
    const p = getPity();
    const pct = Math.round((p / PITY_MAX) * 100);
    const hot = p >= PITY_MAX;
    for (const [barSel, txtSel, subSel, fillSel] of [
      ['#pityBar', '#pityText', '#pitySub', '#pityFill'],
      ['#modePityBar', '#modePityText', '#modePitySub', '#modePityFill'],
    ]) {
      const bar = $(barSel);
      if (!bar) continue;
      bar.classList.toggle('hot-ready', hot);
      const txt = $(txtSel), sub = $(subSel), fill = $(fillSel);
      if (txt) txt.textContent = hot ? `🔥 HOT PACK READY! (${PITY_MAX} / ${PITY_MAX})` : `🔥 Hot Pack Meter: ${p} / ${PITY_MAX}`;
      if (sub) sub.textContent = hot ? 'Next real-stakes pack guarantees an Ultra+ Hit!' : `${PITY_MAX - p} dry pack${PITY_MAX - p === 1 ? '' : 's'} left to guaranteed Ultra+ Hit`;
      if (fill) fill.style.width = `${pct}%`;
    }
  }
  function openPackWithPity(prep, isFree) {
    if (isFree) return { pulls: P.openPack(prep), triggeredHot: false };
    const p = getPity();
    if (p >= PITY_MAX) {
      setPity(0);
      const pulls = P.openPack(prep, { hotPack: true });
      showToast('🔥 HOT PACK TRIGGERED! Guaranteed Ultra, Illustration, or Secret Hit inside!', 'win');
      return { pulls, triggeredHot: true };
    }
    const pulls = P.openPack(prep);
    const hasHit = pulls.some((c) => ['ultra', 'illustration', 'special'].includes(c.tier) || c.price >= 10 || c.godPack);
    setPity(hasHit ? 0 : p + 1);
    return { pulls, triggeredHot: false };
  }

  // ---------------- Live 10-Min Flash Deals & 20-Min Dynamic TCG Market Movers ----------------
  let lastFlashSlot = -1;
  let lastMarketSlot = -1;
  function getFlashDeal() {
    return P.currentFlashDeal(Date.now());
  }
  function getMarketMovers() {
    return P.currentMarketMovers ? P.currentMarketMovers(Date.now()) : null;
  }
  function isSetInDip(setOrPrep) {
    const mv = getMarketMovers();
    const setObj = setOrPrep?.set || setOrPrep;
    if (!mv?.dip || !setObj) return null;
    return P.isSetInMarketEvent(setObj, mv.dip) ? mv.dip : null;
  }
  function isSetInBoom(setOrPrep) {
    const mv = getMarketMovers();
    const setObj = setOrPrep?.set || setOrPrep;
    if (!mv?.boom || !setObj) return null;
    return P.isSetInMarketEvent(setObj, mv.boom) ? mv.boom : null;
  }
  // Unified per-set market signal used across all dropdowns, quick-pick chips, Battle setup, Shop, and Binder set tabs!
  function setMarketSignal(setOrPrep) {
    const setObj = setOrPrep?.set || setOrPrep;
    if (!setObj || setObj.id === 'chaos') return null;
    const fd = getFlashDeal();
    const dip = isSetInDip(setObj);
    const boom = isSetInBoom(setObj);
    const isFlashSale = fd?.discountSet?.id === setObj.id;
    const isHotBuyback = fd?.buybackSet?.id === setObj.id || String(setObj.name || '').toLowerCase() === String(fd?.buybackSet?.name || '').toLowerCase();

    let dipPct = 0;
    let dipSource = '';
    if (dip && dip.pct > dipPct) { dipPct = dip.pct; dipSource = `${dip.emoji} ${dip.short}`; }
    if (isFlashSale && fd.discountPct > dipPct) { dipPct = fd.discountPct; dipSource = '⚡ Flash Sale'; }

    let boomPct = 0;
    let boomSource = '';
    if (boom && boom.pct > boomPct) { boomPct = boom.pct; boomSource = `${boom.emoji} ${boom.short}`; }
    if (isHotBuyback && 25 > boomPct) { boomPct = 25; boomSource = '🔥 Hot Buyback'; }

    if (!dipPct && !boomPct) return null;
    return {
      dipPct,
      dipSource,
      boomPct,
      boomSource,
      isDipPrimary: dipPct >= boomPct && dipPct > 0,
      optSuffix: dipPct > 0 && boomPct > 0
        ? ` · 📉 -${dipPct}% DIP / 📈 +${boomPct}%`
        : dipPct > 0
          ? ` · 📉 -${dipPct}% DIP (Cheap Rip)`
          : ` · 📈 +${boomPct}% SPIKE (Sell +%)`,
    };
  }
  function effectivePackCost(prep) {
    if (!prep) return 5;
    const base = prep.suggestedCost || 5;
    const fd = getFlashDeal();
    let bestDisc = fd.discountSet?.id === prep.set?.id ? fd.discountPct : 0;
    const dip = isSetInDip(prep);
    if (dip && dip.pct > bestDisc) bestDisc = dip.pct;
    if (bestDisc > 0) {
      return +(Math.round(base * (1 - bestDisc / 100) * 2) / 2).toFixed(2);
    }
    return base;
  }
  function isHotBuybackEntry(entry) {
    if (!entry) return false;
    const fd = getFlashDeal();
    const s = String(entry.set || '').toLowerCase();
    const cid = String(entry.cardId || entry.id || '').toLowerCase();
    return s === fd.buybackSet.name.toLowerCase() || cid.startsWith(fd.buybackSet.id.toLowerCase() + '-');
  }
  function resolveEntrySetObj(entry) {
    if (!entry) return null;
    const cid = String(entry.cardId || entry.id || '').split('-')[0].toLowerCase();
    return S.sets.find((s) => s.name === entry.set || s.id === cid) || { id: cid, name: entry.set || '' };
  }
  function marketSellBonusInfo(entry) {
    if (!entry) return null;
    const mv = getMarketMovers();
    let bestPct = 0;
    let tag = '';
    let reason = '';
    if (isHotBuybackEntry(entry)) {
      bestPct = 25;
      tag = '🔥 +25% · SELL';
      reason = 'Card Shop Hot Buyback (+25% cash out now!)';
    }
    if (mv) {
      const setObj = resolveEntrySetObj(entry);
      if (setObj && P.isSetInMarketEvent(setObj, mv.boom) && mv.boom.pct > bestPct) {
        bestPct = mv.boom.pct;
        tag = `📈 +${mv.boom.pct}% · SELL`;
        reason = `${mv.boom.emoji} ${mv.boom.short} (+${mv.boom.pct}% Market Spike — cash out higher right now!)`;
      }
      if ((Number(entry.grade) || 0) > 0 && mv.slabWave) {
        const sm = typeof slabMeta === 'function' ? slabMeta(entry) : null;
        const gr = entry.grader || sm?.grader || '';
        if (gr === mv.slabWave.grader && mv.slabWave.pct > bestPct) {
          bestPct = mv.slabWave.pct;
          tag = `${mv.slabWave.emoji} +${mv.slabWave.pct}% · SELL`;
          reason = `${mv.slabWave.short} (+${mv.slabWave.pct}% on ${gr} Slabs right now!)`;
        }
      }
    }
    return bestPct > 0 ? { pct: bestPct, tag, reason } : null;
  }
  // Full Sell-vs-Hold advice for any owned card/slab in Binder, Bulk-Sell, and Zoom Modal!
  function cardMarketAdvice(entry) {
    if (!entry || entry.missing) return null;
    const bonus = marketSellBonusInfo(entry);
    if (bonus) {
      return { kind: 'sell', pct: bonus.pct, tag: bonus.tag, reason: bonus.reason };
    }
    const setObj = resolveEntrySetObj(entry);
    const sig = setObj ? setMarketSignal(setObj) : null;
    if (sig && sig.dipPct > 0) {
      return {
        kind: 'hold',
        pct: sig.dipPct,
        tag: '🛡️ DIP · HOLD',
        reason: `${sig.dipSource}: ${entry.set || setObj?.name || 'Set'} packs are -${sig.dipPct}% off right now — HOLD cards until a +34%..+44% Market Boom!`,
      };
    }
    return null;
  }
  function effectiveSellPrice(entry) {
    const base = Number(entry?.price) || 0;
    const bonus = marketSellBonusInfo(entry);
    if (bonus) return +(base * (1 + bonus.pct / 100)).toFixed(2);
    return base;
  }
  function isEntryWorthGrading(entry) {
    if (!entry || entry.grade || entry.missing || !P.gradeEvSummary) return false;
    const rawP = Number(entry.basePrice ?? entry.price) || 0;
    if (rawP < 8) return false; // fast-path: cards under $8 are always negative EV vs $12+ fee
    const setObj = resolveEntrySetObj(entry);
    const era = P.eraOfSet ? P.eraOfSet(setObj || entry.set || '') : 'modern';
    const cent = P.centeringMeta ? P.centeringMeta(entry) : null;
    return P.gradeEvSummary(rawP, era, cent?.id)?.verdict === 'yes';
  }
  function updateBinderMarketBadges(binderOpt = null) {
    const spikeEl = $('#binderSpikeBadge');
    const dipEl = $('#binderDipBadge');
    const evEl = $('#binderGradeEvBadge');
    if (!spikeEl && !dipEl && !evEl) return;
    const b = binderOpt || load('ppb_binder', {});
    let spikeCnt = 0, dipCnt = 0, evCnt = 0;
    for (const e of Object.values(b)) {
      if (!e || typeof e !== 'object') continue;
      const adv = cardMarketAdvice(e);
      if (adv?.kind === 'sell') spikeCnt++;
      else if (adv?.kind === 'hold') dipCnt++;
      if (isEntryWorthGrading(e)) evCnt++;
    }
    if (spikeEl) {
      spikeEl.textContent = String(spikeCnt);
      spikeEl.classList.toggle('hidden', spikeCnt <= 0);
    }
    if (dipEl) {
      dipEl.textContent = String(dipCnt);
      dipEl.classList.toggle('hidden', dipCnt <= 0);
    }
    if (evEl) {
      evEl.textContent = String(evCnt);
      evEl.classList.toggle('hidden', evCnt <= 0);
    }
  }
  function renderMarketTicker() {
    const el = $('#marketTicker');
    const mv = getMarketMovers();
    if (!el || !mv) return;
    const secs = Math.max(0, Math.floor(mv.msLeft / 1000));
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    if (lastMarketSlot !== mv.slot) {
      lastMarketSlot = mv.slot;
      el.innerHTML = `
        <div class="ft-items">
          <button type="button" class="ft-chip hot-buy" id="mtBoomBtn" title="${esc(mv.boom.headline)}">${mv.boom.emoji} BOOM +${mv.boom.pct}%: ${esc(mv.boom.short)}</button>
          <button type="button" class="ft-chip flash-sale" id="mtDipBtn" title="${esc(mv.dip.headline)}">📉 DIP -${mv.dip.pct}%: ${esc(mv.dip.short)}</button>
          <button type="button" class="ft-chip" id="mtTerminalBtn" title="Open full TCG Market Movers Terminal">📊 Market Board · ${mv.slabWave.emoji} ${esc(mv.slabWave.grader)} +${mv.slabWave.pct}%</button>
        </div>
        <span class="ft-timer" id="mtTimer">${mm}:${ss}</span>`;
      $('#mtBoomBtn')?.addEventListener('click', openMarketModal);
      $('#mtDipBtn')?.addEventListener('click', openMarketModal);
      $('#mtTerminalBtn')?.addEventListener('click', openMarketModal);
      if (typeof refreshAllSetPickers === 'function' && S.sets.length) refreshAllSetPickers();
      updateBinderMarketBadges();
      if (S.prep) {
        S.cfg.cost = effectivePackCost(S.prep);
        updateCostReadout();
      }
      if ($('#view-binder')?.classList.contains('active')) renderBinder();
      if ($('#view-modes')?.classList.contains('active') && S.modes.sub === 'box') renderBoxUI({ preserveRipDOM: true });
    } else {
      const tm = $('#mtTimer');
      if (tm) tm.textContent = `${mm}:${ss}`;
    }
  }
  function renderFlashTicker() {
    const el = $('#flashTicker');
    renderMarketTicker();
    if (!el) return;
    const fd = getFlashDeal();
    const secs = Math.max(0, Math.floor(fd.msLeft / 1000));
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    if (lastFlashSlot !== fd.slot) {
      lastFlashSlot = fd.slot;
      const saleWish = hasWishlistInSet(fd.discountSet.name, fd.discountSet.id);
      const mv = getMarketMovers();
      el.innerHTML = `
        <div class="ft-items">
          <button type="button" class="ft-chip flash-sale" id="ftSaleBtn" title="Jump to this discounted set!">⚡ 25% OFF ${esc(fd.discountSet.name)} Packs${saleWish ? ' · ⭐ WISHLIST!' : ''}</button>
          <button type="button" class="ft-chip hot-buy" id="ftBuyBtn" title="Open Binder to sell with +25% bonus!">🔥 +25% Buyback: ${esc(fd.buybackSet.name)}</button>
          ${mv ? `<button type="button" class="ft-chip market-pill-chip" id="ftMktBtn" title="Open TCG Market Movers Terminal">📈 ${mv.boom.emoji} +${mv.boom.pct}% Boom / -${mv.dip.pct}% Dip</button>` : ''}
        </div>
        <span class="ft-timer" id="ftTimer">${mm}:${ss}</span>`;
      $('#ftSaleBtn')?.addEventListener('click', () => {
        switchTab('battle');
        setBattleSubUI('packs');
        const sel = $('#setSelect');
        if (sel && S.sets.some((s) => s.id === fd.discountSet.id)) {
          sel.value = fd.discountSet.id;
          selectSet(fd.discountSet.id);
        }
      });
      $('#ftBuyBtn')?.addEventListener('click', () => {
        S.binderFilter = 'spiking';
        $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'spiking'));
        switchTab('binder');
      });
      $('#ftMktBtn')?.addEventListener('click', openMarketModal);
      if (typeof refreshAllSetPickers === 'function' && S.sets.length) refreshAllSetPickers();
      updateBinderMarketBadges();
      if (S.prep) {
        S.cfg.cost = effectivePackCost(S.prep);
        updateCostReadout();
      }
      if ($('#view-binder')?.classList.contains('active')) renderBinder();
    } else {
      const tm = $('#ftTimer');
      if (tm) tm.textContent = `${mm}:${ss}`;
    }
    tickSealedMarketTimer();
  }

  // ---------------- Collector Achievements & Equippable Leaderboard Titles ----------------
  function getAchState() {
    return load('ppb_achievements', { unlocked: {}, claimed: {}, equipped: '' });
  }
  function getEquippedTitle() {
    const st = getAchState();
    const a = P.ACHIEVEMENTS.find((x) => x.id === st.equipped);
    return a ? `${a.emoji} ${a.title}` : '';
  }
  function unlockAchievement(id) {
    const def = P.ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return false;
    const st = getAchState();
    if (st.unlocked[id]) return false;
    st.unlocked[id] = Date.now();
    save('ppb_achievements', st);
    showToast(`🎖️ Achievement Unlocked: ${def.emoji} ${def.title} — claim +${money(def.reward)} in Stats!`, 'win');
    if ($('#view-leaderboard')?.classList.contains('active') && !$('#view-stats')?.classList.contains('hidden')) renderAchievements();
    return true;
  }
  function claimAchievement(id) {
    const def = P.ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    const st = getAchState();
    if (!st.unlocked[id] || st.claimed[id]) return;
    st.claimed[id] = Date.now();
    if (!st.equipped) st.equipped = id;
    save('ppb_achievements', st);
    addBankroll(def.reward);
    SFX.cash();
    Confetti.burst(70);
    showToast(`🎖️ Claimed +${money(def.reward)} & unlocked title "${def.emoji} ${def.title}"!`, 'win');
    renderAchievements();
    scheduleCloudSync();
  }
  function equipAchievementTitle(id) {
    const st = getAchState();
    if (!st.unlocked[id]) return;
    st.equipped = st.equipped === id ? '' : id;
    save('ppb_achievements', st);
    renderAchievements();
    scheduleCloudSync();
    showToast(st.equipped ? `Equipped Leaderboard Title: ${getEquippedTitle()}` : 'Unequipped title', 'info');
  }
  function checkGlobalAchievements() {
    const binder = load('ppb_binder', {});
    const entries = Object.values(binder);
    const nw = totalNetWorth();
    if (entries.length >= 50) unlockAchievement('binder_50');
    if (nw >= 1000) unlockAchievement('whale_1k');
    if (entries.some((e) => e.grade >= 10)) unlockAchievement('slab_10');
    if (entries.some((e) => e.blackLabel)) unlockAchievement('black_label');
    if (entries.some((e) => !e.grade && (e.price || 0) >= 100)) unlockAchievement('grail_pull');
    const st = loadStats();
    if (st.wins >= 1) unlockAchievement('first_win');
    if (st.bestStreak >= 5) unlockAchievement('hot_streak');
  }
  function renderAchievements() {
    const grid = $('#achievementsGrid');
    if (!grid) return;
    const st = getAchState();
    const eq = $('#equippedTitleBadge');
    const eqTxt = getEquippedTitle();
    if (eq) eq.innerHTML = eqTxt ? `Equipped Title: <b style="color:var(--yellow)">${esc(eqTxt)}</b>` : 'Unlock &amp; equip a title to flex on Ranks!';
    grid.innerHTML = P.ACHIEVEMENTS.map((a) => {
      const unlocked = !!st.unlocked[a.id];
      const claimed = !!st.claimed[a.id];
      const equipped = st.equipped === a.id;
      return `<div class="ach-card ${unlocked ? 'unlocked' : ''} ${equipped ? 'equipped' : ''}">
        <div class="ach-top">
          <div class="ach-title">${a.emoji} ${esc(a.title)}</div>
          <span class="muted small" style="font-weight:800;color:${unlocked ? 'var(--win)' : 'var(--muted)'}">+${money(a.reward)}</span>
        </div>
        <div class="muted small">${esc(a.desc)}</div>
        <div class="ach-actions">
          ${!unlocked
            ? '<span class="muted small">🔒 Locked</span>'
            : !claimed
              ? `<button type="button" class="btn green xs" data-ach-claim="${a.id}">Claim +${money(a.reward)}</button>`
              : `<button type="button" class="btn xs ${equipped ? 'primary' : 'ghost'}" data-ach-equip="${a.id}">${equipped ? '✓ Equipped' : 'Equip Title'}</button>`}
        </div>
      </div>`;
    }).join('');
    grid.querySelectorAll('[data-ach-claim]').forEach((b) => { b.onclick = () => claimAchievement(b.dataset.achClaim); });
    grid.querySelectorAll('[data-ach-equip]').forEach((b) => { b.onclick = () => equipAchievementTitle(b.dataset.achEquip); });
  }

  function binderValue() {
    const b = Object.values(load('ppb_binder', {}));
    return b.reduce((a, e) => a + (e.price || 0) * (e.qty || 1), 0);
  }
  function getSealedVault() {
    const arr = load('ppb_sealed_vault', []);
    if (!Array.isArray(arr)) return [];
    let fixed = false;
    for (let i = 0; i < arr.length; i++) {
      const it = arr[i];
      if (it && typeof it === 'object' && !it.uid) {
        it.uid = it.id || `sv_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`;
        fixed = true;
      }
    }
    if (fixed) save('ppb_sealed_vault', arr);
    return arr;
  }
  function updateSealedBadges() {
    const n = getSealedVault().length;
    ['#shopSealedBadge', '#binderSealedBadge'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.textContent = String(n);
      el.classList.toggle('hidden', n <= 0);
    });
  }
  function saveSealedVault(arr) {
    save('ppb_sealed_vault', Array.isArray(arr) ? arr : []);
    updateSealedBadges();
  }
  function sealedVaultValue() {
    return getSealedVault().reduce((sum, item) => {
      const q = P.sealedMarketQuote(item.setId, item.basePrice);
      return sum + (q?.currentPrice || item.paid || 0);
    }, 0);
  }
  function totalNetWorth() {
    return getBankroll() + binderValue() + sealedVaultValue();
  }
  function currentLuckPct() {
    const st = loadStats();
    if (!st.expectedValue || st.expectedValue <= 0) return 0;
    return ((st.pulledValue / st.expectedValue) - 1) * 100;
  }
  function currentTrainerName() {
    return ($('#playerName')?.value || '').trim() || window.PokeCloud?.getUser()?.displayName || 'Trainer';
  }

  // ---------------- 🏅 Master Set Completion Trophies & Cash Payouts ----------------
  function getMasterSetClaims() {
    const c = load('ppb_master_sets', {});
    return (c && typeof c === 'object') ? c : {};
  }
  function getEarnedTrophiesList() {
    const claims = getMasterSetClaims();
    const bySet = new Map();
    for (const k of Object.keys(claims)) {
      const idx = k.lastIndexOf(':');
      if (idx <= 0) continue;
      const setName = k.slice(0, idx);
      const pct = Number(k.slice(idx + 1)) || 0;
      if (!bySet.has(setName) || pct > bySet.get(setName)) bySet.set(setName, pct);
    }
    return [...bySet.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 12)
      .map(([setName, pct]) => {
        const m = (P.MASTER_SET_MILESTONES || []).find((x) => x.pct === pct) || { emoji: '🏅' };
        return `${m.emoji} ${setName} (${pct}%)`.slice(0, 60);
      });
  }
  function claimMasterMilestone(setName, pct) {
    const m = (P.MASTER_SET_MILESTONES || []).find((x) => x.pct === Number(pct));
    if (!m || !setName) return;
    const claims = getMasterSetClaims();
    const key = `${setName}:${m.pct}`;
    if (claims[key]) {
      showToast(`${m.emoji} ${setName} ${m.pct}% reward already claimed!`, 'info');
      return;
    }
    const norm = (s) => String(s || '').trim().toLowerCase();
    const meta = S.sets.find((s) => s.name === setName) || S.sets.find((s) => norm(s.name) === norm(setName));
    const totalInSet = meta?.total || 0;
    if (!totalInSet) {
      showToast(`Still loading set totals for ${setName} — try again in a second!`, 'info');
      return;
    }
    const binder = load('ppb_binder', {});
    const uniqueIds = new Set(
      Object.values(binder)
        .filter((e) => norm(e.set) === norm(setName))
        .map((e) => e.cardId || String(e.id || '').split('-')[0])
    ).size;
    const curPct = Math.min(100, Math.round((uniqueIds / totalInSet) * 100));
    if (curPct < m.pct) {
      showToast(`Reach ${m.pct}% of ${setName} first (currently ${curPct}%).`, 'info');
      return;
    }
    claims[key] = Date.now();
    save('ppb_master_sets', claims);
    addBankroll(m.reward);
    SFX.cash();
    Confetti.burst(m.pct >= 75 ? 120 : 75);
    recordNetWorthPoint();
    checkGlobalAchievements();
    scheduleCloudSync(true);
    showToast(`${m.emoji} ${setName} ${m.tier} Set Trophy (${m.pct}%) claimed! +${money(m.reward)}`, 'win');
    if ($('#view-binder')?.classList.contains('active')) renderBinder();
    if ($('#view-leaderboard')?.classList.contains('active') && !$('#view-stats')?.classList.contains('hidden')) renderStats();
  }

  // ---------------- 📚 Era Organization & Visual Set Browser (130+ Sets) ----------------
  const ERA_BUCKETS = [
    { id: 'all', label: 'All Eras' },
    { id: 'mega', label: '✨ Mega' },
    { id: 'sv', label: '🔥 Scarlet & Violet' },
    { id: 'swsh', label: '⚔️ Sword & Shield' },
    { id: 'sm', label: '☀️ Sun & Moon' },
    { id: 'xy', label: '🧬 XY' },
    { id: 'bw', label: '⚡ Black & White' },
    { id: 'exdp', label: '💎 EX / DP / HGSS' },
    { id: 'vintage', label: '🏛️ Vintage' },
  ];
  function eraBucketOf(series) {
    const s = String(series || '').toLowerCase();
    if (/mega/.test(s)) return 'mega';
    if (/scarlet|violet/.test(s)) return 'sv';
    if (/sword|shield/.test(s)) return 'swsh';
    if (/sun|moon/.test(s)) return 'sm';
    if (/^xy$/.test(s) || /\bxy\b/.test(s)) return 'xy';
    if (/black|white/.test(s)) return 'bw';
    if (/ex|diamond|pearl|platinum|heartgold|soulsilver|call of legends/.test(s)) return 'exdp';
    return 'vintage';
  }

  let setBrowserTarget = 'battle';
  let setBrowserEra = 'all';
  function openSetBrowser(target = 'battle') {
    setBrowserTarget = target;
    setBrowserEra = 'all';
    const inp = $('#setBrowserSearch');
    if (inp) inp.value = '';
    renderSetBrowser();
    $('#setBrowserModal')?.classList.remove('hidden');
    setTimeout(() => inp?.focus(), 60);
  }
  function renderSetBrowser() {
    const erasEl = $('#setBrowserEras');
    const gridEl = $('#setBrowserGrid');
    const dealsEl = $('#setBrowserDealsStrip');
    if (!erasEl || !gridEl) return;
    const q = ($('#setBrowserSearch')?.value || '').trim().toLowerCase();
    const curId = setBrowserTarget === 'modes' ? ($('#modeSetSelect')?.value || S.modes.setId) : ($('#setSelect')?.value || S.set?.id);

    const mv = getMarketMovers();
    const fd = getFlashDeal();
    const pickSetFromBrowser = (sid) => {
      if (!sid) return;
      $('#setBrowserModal')?.classList.add('hidden');
      if (setBrowserTarget === 'modes') {
        const ms = $('#modeSetSelect');
        if (ms) ms.value = sid;
        S.modes.setId = sid;
        initModesView();
      } else {
        const sel = $('#setSelect');
        if (sel) sel.value = sid;
        selectSet(sid);
      }
    };

    const setDealInfo = (s) => {
      const dip = mv?.dip && P.isSetInMarketEvent(s, mv.dip) ? mv.dip : null;
      const boom = mv?.boom && P.isSetInMarketEvent(s, mv.boom) ? mv.boom : null;
      const isFlash = fd?.discountSet?.id === s.id;
      const isBuyback = fd?.buybackSet?.id === s.id;
      const discPct = Math.max(dip ? dip.pct : 0, isFlash ? (fd.discountPct || 25) : 0);
      const baseCost = P.suggestPackCost(s, 5, 0);
      const effCost = discPct > 0 ? +(Math.round(baseCost * (1 - discPct / 100) * 2) / 2).toFixed(2) : baseCost;
      const wished = hasWishlistInSet(s.name, s.id);
      return { dip, boom, isFlash, isBuyback, discPct, baseCost, effCost, wished, isMover: !!(dip || boom || isFlash || isBuyback) };
    };

    if (dealsEl) {
      const dipSets = mv?.dip ? S.sets.filter((s) => P.isSetInMarketEvent(s, mv.dip)).slice(0, 3) : [];
      const boomSets = mv?.boom ? S.sets.filter((s) => P.isSetInMarketEvent(s, mv.boom)).slice(0, 2) : [];
      const flashSet = S.sets.find((s) => s.id === fd?.discountSet?.id);
      const chips = [];
      if (flashSet) {
        chips.push(`<button type="button" class="sb-deal-chip sale" data-sb-quick="${esc(flashSet.id)}">⚡ -25% Flash: <b>${esc(flashSet.name)}</b></button>`);
      }
      for (const ds of dipSets) {
        if (ds.id === flashSet?.id) continue;
        chips.push(`<button type="button" class="sb-deal-chip dip" data-sb-quick="${esc(ds.id)}">📉 -${mv.dip.pct}% Dip: <b>${esc(ds.name)}</b></button>`);
      }
      for (const bs of boomSets) {
        chips.push(`<button type="button" class="sb-deal-chip boom" data-sb-quick="${esc(bs.id)}">📈 +${mv.boom.pct}% Boom: <b>${esc(bs.name)}</b></button>`);
      }
      dealsEl.innerHTML = chips.length
        ? `<span class="sb-deals-lbl">🔥 Active Movers:</span>${chips.join('')}`
        : '';
      dealsEl.classList.toggle('hidden', !chips.length);
      dealsEl.querySelectorAll('[data-sb-quick]').forEach((btn) => {
        btn.onclick = () => pickSetFromBrowser(btn.dataset.sbQuick);
      });
    }

    // Compute live Binder unique counts per set name for Master Set progress bars
    const binder = load('ppb_binder', {});
    const ownedBySet = new Map();
    for (const e of Object.values(binder)) {
      const sName = e?.set || '';
      if (!sName) continue;
      if (!ownedBySet.has(sName)) ownedBySet.set(sName, new Set());
      ownedBySet.get(sName).add(e.cardId || String(e.id || '').split('-')[0]);
    }

    const eraCounts = { all: S.sets.length, deals: 0 };
    for (const s of S.sets) {
      const b = eraBucketOf(s.series);
      eraCounts[b] = (eraCounts[b] || 0) + 1;
      if (setDealInfo(s).isMover) eraCounts.deals += 1;
    }
    const dealsFilterBtn = eraCounts.deals > 0
      ? `<button type="button" class="era-chip sb-era-deals ${setBrowserEra === 'deals' ? 'on' : ''}" data-sb-era="deals">🔥 Deals &amp; Booms (${eraCounts.deals})</button>`
      : '';
    erasEl.innerHTML = dealsFilterBtn + ERA_BUCKETS
      .filter((eb) => eb.id === 'all' || (eraCounts[eb.id] || 0) > 0)
      .map((eb) => `<button type="button" class="era-chip ${setBrowserEra === eb.id ? 'on' : ''}" data-sb-era="${eb.id}">${eb.label} (${eraCounts[eb.id] || 0})</button>`)
      .join('');
    erasEl.querySelectorAll('[data-sb-era]').forEach((btn) => {
      btn.onclick = () => { setBrowserEra = btn.dataset.sbEra; renderSetBrowser(); };
    });

    const filtered = S.sets.filter((s) => {
      if (setBrowserEra === 'deals') {
        if (!setDealInfo(s).isMover) return false;
      } else if (setBrowserEra !== 'all' && eraBucketOf(s.series) !== setBrowserEra) {
        return false;
      }
      if (q && !`${s.name} ${s.series} ${(s.releaseDate || '').slice(0, 4)}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!filtered.length) {
      gridEl.innerHTML = '<div class="empty" style="grid-column:1/-1">No sets match your search.</div>';
      return;
    }
    gridEl.innerHTML = filtered.map((s) => {
      const owned = ownedBySet.get(s.name)?.size || 0;
      const tot = s.total || 0;
      const pct = tot ? Math.min(100, Math.round((owned / tot) * 100)) : 0;
      const di = setDealInfo(s);
      const badges = [];
      if (di.dip) badges.push(`<span class="sb-badge dip">📉 -${di.dip.pct}% DIP</span>`);
      else if (di.isFlash) badges.push(`<span class="sb-badge dip">⚡ -25% SALE</span>`);
      if (di.boom) badges.push(`<span class="sb-badge boom">📈 +${di.boom.pct}% BOOM</span>`);
      else if (di.isBuyback) badges.push(`<span class="sb-badge boom">🔥 +25% BUYBACK</span>`);
      if (di.wished) badges.push(`<span class="sb-badge wish">⭐ WISHLIST</span>`);
      const priceHtml = di.discPct > 0
        ? `<span><s class="muted" style="font-size:10px">${money(di.baseCost)}</s> <b style="color:var(--win)">${money(di.effCost)}/pk</b></span>`
        : `<b style="color:var(--yellow)">${money(di.baseCost)}/pk</b>`;
      return `<button type="button" class="sb-item ${s.id === curId ? 'active' : ''} ${di.discPct > 0 ? 'has-dip' : di.boom ? 'has-boom' : ''}" data-sb-pick="${esc(s.id)}">
        ${badges.length ? `<div class="sb-badges-row">${badges.join('')}</div>` : ''}
        <div class="sb-logo-box">${s.images?.logo ? `<img src="${esc(img(s.images.logo))}" alt="${esc(s.name)}" loading="lazy">` : `<b>${esc(s.name)}</b>`}</div>
        <div class="sb-name" title="${esc(s.name)}">${esc(s.name)}</div>
        <div class="sb-meta"><span>${esc((s.releaseDate || '').slice(0, 4))} · ${tot} cards</span>${priceHtml}</div>
        <div class="st-prog" title="${owned}/${tot} (${pct}% Master Set)"><div class="st-prog-fill" style="width:${pct}%"></div></div>
        <div class="sb-meta"><span>${owned ? `${owned}/${tot} (${pct}%)` : 'Not started'}</span><span>${esc(s.series || '')}</span></div>
      </button>`;
    }).join('');
    gridEl.querySelectorAll('[data-sb-pick]').forEach((btn) => {
      btn.onclick = () => pickSetFromBrowser(btn.dataset.sbPick);
    });
  }
  function renderMasterTrophiesStats() {
    const grid = $('#masterTrophiesGrid');
    if (!grid) return;
    const list = getEarnedTrophiesList();
    if (!list.length) {
      grid.innerHTML = '<div class="muted small">No Master Set Trophies claimed yet — collect 25%, 50%, 75%, or 100% of any set in your <b>Binder</b> to claim up to <b>+$925</b> per set!</div>';
      return;
    }
    grid.innerHTML = list.map((t) => `<span class="trophy-pill">${esc(t)}</span>`).join('');
  }

  // ---------------- 📣 Live Global "Big Hit" News Ticker & Feed Modal (SSE) ----------------
  let globalHits = [];
  let hitFeedES = null;
  let unreadLiveHits = 0;
  let liveHitsModalFilter = 'live';

  function formatRelativeHitTime(ts, longForm = false) {
    const t = Number(ts) || 0;
    if (!t) return '';
    const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (sec < 60) return longForm ? 'Just now' : 'now';
    const min = Math.floor(sec / 60);
    if (min < 60) return longForm ? `${min}m ago` : `${min}m`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return longForm ? `${hr}h ago` : `${hr}h`;
    const d = Math.floor(hr / 24);
    return longForm ? `${d}d ago` : `${d}d`;
  }

  function hitActionVerb(h) {
    const act = h?.action || (h?.grade > 0 ? 'graded' : 'pulled');
    if (act === 'graded') return { icon: '🏆', word: 'graded' };
    if (act === 'forged') return { icon: '🔥', word: 'forged' };
    if (act === 'won') return { icon: '🔨', word: 'won' };
    return { icon: '🃏', word: 'pulled' };
  }

  function syncUnreadHitBadge() {
    const el = $('#liveHitUnread');
    if (!el) return;
    if (unreadLiveHits > 0) {
      el.textContent = `+${unreadLiveHits > 9 ? '9+' : unreadLiveHits}`;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function inspectHitRecord(h, fallbackSource = 'Live Hits Feed') {
    if (!h) return;
    const isSlab = (Number(h.grade) || 0) > 0 && h.grader;
    const sm = isSlab ? slabMeta(h) : null;
    openZoomCard({
      imgUrl: h.large || h.img,
      smallUrl: h.img || h.large || '',
      name: h.name,
      rarity: h.rarity || '',
      variant: sm ? sm.fullLabel : (h.badge || (h.godPack ? '✨ God Pack Pull' : '')),
      price: h.price,
      setName: h.set || '',
      source: h.trainer ? `${fallbackSource} · ${h.trainer}` : fallbackSource,
      grade: h.grade || 0,
      slabLabel: sm?.fullLabel || '',
      slabObj: sm ? { ...sm, tagScore: h.tagScore || null } : null,
    });
  }

  function wireHorizontalWheelAndDrag(trackEl, onScrollCb = null) {
    if (!trackEl || trackEl.dataset.pcScrollWired === '1') return;
    trackEl.dataset.pcScrollWired = '1';

    trackEl.addEventListener('wheel', (e) => {
      if (trackEl.scrollWidth <= trackEl.clientWidth + 2) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!delta) return;
      const atStart = trackEl.scrollLeft <= 0 && delta < 0;
      const atEnd = trackEl.scrollLeft + trackEl.clientWidth >= trackEl.scrollWidth - 1 && delta > 0;
      if (atStart || atEnd) return;
      e.preventDefault();
      trackEl.scrollLeft += delta;
      if (onScrollCb) onScrollCb();
    }, { passive: false });

    let dragStartX = 0;
    let startScrollLeft = 0;
    let dragging = false;
    let movedPx = 0;

    trackEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      dragging = true;
      movedPx = 0;
      dragStartX = e.clientX;
      startScrollLeft = trackEl.scrollLeft;
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragStartX;
      movedPx = Math.max(movedPx, Math.abs(dx));
      if (movedPx > 5) {
        trackEl.classList.add('is-dragging');
        trackEl.scrollLeft = startScrollLeft - dx;
        if (onScrollCb) onScrollCb();
      }
    });

    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      trackEl.classList.remove('is-dragging');
      if (movedPx > 6) {
        trackEl.dataset.suppressClickUntil = String(Date.now() + 180);
      }
    };
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);

    trackEl.addEventListener('click', (e) => {
      if (Date.now() < Number(trackEl.dataset.suppressClickUntil || 0)) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    if (onScrollCb) {
      trackEl.addEventListener('scroll', onScrollCb, { passive: true });
    }
  }

  function broadcastGlobalHit({ name, set, rarity, tier, price, img: imgUrl, large, badge, godPack, isPop1, action, kind, grader, grade, disp, blackLabel, pristine, tagScore }) {
    if (!name) return;
    const myUid = window.PokeCloud?.getUser()?.uid || '';
    const payload = {
      trainer: currentTrainerName(),
      trainerUid: String(myUid || '').slice(0, 128),
      action: String(action || '').slice(0, 16),
      kind: String(kind || '').slice(0, 16),
      name: String(name).slice(0, 90),
      set: String(set || '').slice(0, 80),
      rarity: String(rarity || '').slice(0, 60),
      tier: tier || 'special',
      price: +(Number(price) || 0).toFixed(2),
      img: String(imgUrl || '').slice(0, 400),
      large: String(large || imgUrl || '').slice(0, 400),
      badge: String(badge || '').slice(0, 32),
      godPack: !!godPack,
      isPop1: !!isPop1,
      grader: String(grader || '').slice(0, 12),
      grade: Number(grade) || 0,
      disp: String(disp || '').slice(0, 12),
      blackLabel: !!blackLabel,
      pristine: !!pristine,
      tagScore: Number(tagScore) || 0,
    };
    fetch('/api/hitfeed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  function setLiveBarMode(mode) {
    const bar = $('#liveBar');
    if (!bar) return;
    const m = mode === 'hits' ? 'hits' : mode === 'market' ? 'market' : 'deals';
    const prev = bar.dataset.mode || 'deals';
    if (m === 'hits' && prev === 'hits') {
      openLiveHitsModal('live');
      return;
    }
    bar.dataset.mode = m;
    bar.querySelectorAll('.lb-tab').forEach((b) => b.classList.toggle('on', b.dataset.lbm === m));
    $('#flashTicker')?.classList.toggle('hidden', m !== 'deals');
    $('#marketTicker')?.classList.toggle('hidden', m !== 'market');
    $('#globalHitTicker')?.classList.toggle('hidden', m !== 'hits');
    if (m === 'hits') {
      unreadLiveHits = 0;
      syncUnreadHitBadge();
      renderGlobalHitTicker();
    } else if (m === 'market') {
      renderMarketTicker();
    }
    bar.querySelectorAll('.ft-items').forEach((el) => wireHorizontalWheelAndDrag(el));
  }

  function renderGlobalHitTicker() {
    const wrap = $('#globalHitTicker');
    if (!wrap) return;
    const cnt = $('#liveHitCount');
    if (cnt) cnt.textContent = globalHits.length ? `(${globalHits.length})` : '';
    const bar = $('#liveBar');
    if (bar) wrap.classList.toggle('hidden', bar.dataset.mode !== 'hits');
    const prevScroll = wrap.querySelector('.hit-ticker-track')?.scrollLeft || 0;

    if (!globalHits.length) {
      wrap.innerHTML = `
        <div class="hit-ticker-track"><span class="muted small">Pull a <b>$12+ Hit</b>, <b>Ultra/Illustration Rare</b>, <b>✨ God Pack</b>, or <b>Gem 10 Slab</b> to broadcast live!</span></div>
        <button type="button" class="hit-open-feed-btn" id="openLiveHitsBtn" title="View your personal hits &amp; live family feed">📋 Feed</button>`;
      $('#openLiveHitsBtn')?.addEventListener('click', () => openLiveHitsModal('mine'));
      return;
    }

    const now = Date.now();
    wrap.innerHTML = `
      <button type="button" class="hit-nav-btn" id="hitPrevBtn" title="Scroll live hits left" aria-label="Scroll live hits left">‹</button>
      <div class="hit-ticker-track" id="hitTickerTrack">
        ${globalHits.slice(0, 35).map((h, i) => {
          const isMega = h.godPack || h.blackLabel || h.pristine || h.isPop1 || h.price >= 100;
          const isFresh = (now - (Number(h.t) || 0)) < 90000;
          const verb = hitActionVerb(h);
          const pillText = h.isPop1 ? '🏆 POP 1' : (h.badge || (h.godPack ? '✨ GOD PACK' : ''));
          const rel = formatRelativeHitTime(h.t, false);
          return `<button type="button" class="hit-chip ${isMega ? 'is-mega' : ''} ${isFresh ? 'is-fresh' : ''}" data-gh-idx="${i}" title="${esc(h.trainer)} ${verb.word} ${esc(h.name)}${h.set ? ' (' + esc(h.set) + ')' : ''} · ${money(h.price)} — click to inspect in 3D">
            ${h.img ? `<img src="${img(h.img)}" alt="">` : ''}
            <span class="hc-who">${esc(h.trainer)}</span>
            <span>${verb.icon} <b>${esc(h.name)}</b></span>
            ${pillText ? `<span class="hc-badge">${esc(pillText)}</span>` : (h.set ? `<span class="hc-set">${esc(h.set)}</span>` : '')}
            <span class="hc-price">${money(h.price)}</span>
            ${rel ? `<span class="hc-time">${esc(rel)}</span>` : ''}
          </button>`;
        }).join('')}
      </div>
      <button type="button" class="hit-nav-btn" id="hitNextBtn" title="Scroll live hits right" aria-label="Scroll live hits right">›</button>
      <button type="button" class="hit-open-feed-btn" id="openLiveHitsBtn" title="Open full scrollable Live Pulls &amp; Grails Feed">📋 All (${globalHits.length})</button>`;

    const track = $('#hitTickerTrack');
    const prevBtn = $('#hitPrevBtn');
    const nextBtn = $('#hitNextBtn');
    const syncNavBtns = () => {
      if (!track || !prevBtn || !nextBtn) return;
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      const hasOverflow = maxScroll > 4;
      prevBtn.classList.toggle('hidden', !hasOverflow);
      nextBtn.classList.toggle('hidden', !hasOverflow);
      prevBtn.disabled = track.scrollLeft <= 2;
      nextBtn.disabled = track.scrollLeft >= maxScroll - 2;
    };
    if (track) {
      if (prevScroll > 0) track.scrollLeft = prevScroll;
      wireHorizontalWheelAndDrag(track, syncNavBtns);
      requestAnimationFrame(syncNavBtns);
    }
    prevBtn?.addEventListener('click', () => {
      if (!track) return;
      track.scrollBy({ left: -Math.max(240, Math.round(track.clientWidth * 0.68)), behavior: 'smooth' });
      setTimeout(syncNavBtns, 260);
    });
    nextBtn?.addEventListener('click', () => {
      if (!track) return;
      track.scrollBy({ left: Math.max(240, Math.round(track.clientWidth * 0.68)), behavior: 'smooth' });
      setTimeout(syncNavBtns, 260);
    });
    $('#openLiveHitsBtn')?.addEventListener('click', () => openLiveHitsModal('live'));

    wrap.querySelectorAll('[data-gh-idx]').forEach((btn) => {
      btn.onclick = () => inspectHitRecord(globalHits[Number(btn.dataset.ghIdx)], 'Live Hit');
    });
  }

  function openLiveHitsModal(filter = 'live') {
    liveHitsModalFilter = ['live', 'top', 'mine'].includes(filter) ? filter : 'live';
    unreadLiveHits = 0;
    syncUnreadHitBadge();
    const modal = $('#liveHitsModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    renderLiveHitsModal();
  }

  function renderLiveHitsModal() {
    const modal = $('#liveHitsModal');
    const body = $('#liveHitsModalBody');
    const subCnt = $('#liveHitsSubCount');
    if (!modal || !body) return;
    $('#liveHitsFilterSeg')?.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', b.dataset.lhf === liveHitsModalFilter);
    });

    let items = [];
    if (liveHitsModalFilter === 'mine') {
      const me = currentTrainerName();
      const myUid = window.PokeCloud?.getUser()?.uid || '';
      items = load('ppb_hitfeed', []).map((h, i) => ({
        ...h,
        id: `mine-${i}`,
        trainer: me,
        trainerUid: myUid,
        action: h.grade > 0 ? 'graded' : 'pulled',
      }));
    } else if (liveHitsModalFilter === 'top') {
      items = globalHits.slice().sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0) || ((Number(b.t) || 0) - (Number(a.t) || 0)));
    } else {
      items = globalHits.slice();
    }

    if (subCnt) {
      subCnt.textContent = items.length
        ? `${items.length} ${liveHitsModalFilter === 'top' ? 'top grails' : liveHitsModalFilter === 'mine' ? 'personal hits' : 'recent live pulls'}`
        : '';
    }

    if (!items.length) {
      body.innerHTML = liveHitsModalFilter === 'mine'
        ? '<div class="empty">No personal hits recorded yet — rip packs, hit a $10+ pull, Ultra/Illustration Rare, or grade a slab to fill your Hit Feed!</div>'
        : '<div class="empty">No live family hits yet — rip a $12+ Hit, Ultra/Illustration Rare, ✨ God Pack, or Gem 10 Slab to light up the Live Feed!</div>';
      return;
    }

    body.innerHTML = items.map((h, idx) => {
      const isMega = h.godPack || h.blackLabel || h.pristine || h.isPop1 || (Number(h.price) || 0) >= 100;
      const verb = hitActionVerb(h);
      const rel = formatRelativeHitTime(h.t, true);
      const badge = h.badge || (h.godPack ? '✨ GOD PACK' : '');
      const hasProfile = !!(h.trainerUid && !String(h.trainerUid).startsWith('qa_') && typeof openPublicProfile === 'function');
      return `<div class="lhm-row ${isMega ? 'is-mega' : ''}" data-lhm-idx="${idx}">
        ${h.img ? `<img class="lhm-thumb" src="${img(h.img)}" alt="${esc(h.name)}">` : '<div class="lhm-thumb"></div>'}
        <div class="lhm-main">
          <div class="lhm-top">
            ${hasProfile
              ? `<button type="button" class="lhm-trainer-btn" data-lhm-uid="${esc(h.trainerUid)}" title="View ${esc(h.trainer)}'s 3D Trophy Showcase">👤 ${esc(h.trainer)}</button>`
              : `<span class="lhm-trainer">${esc(h.trainer || 'Trainer')}</span>`}
            <span class="lhm-verb">${verb.icon} ${verb.word}</span>
            ${rel ? `<span class="lhm-time">· ${esc(rel)}</span>` : ''}
          </div>
          <div class="lhm-card-line">${esc(h.name)}</div>
          <div class="lhm-sub">
            ${h.set ? `<span>${esc(h.set)}</span>` : ''}
            ${h.rarity ? `<span>· ${esc(h.rarity)}</span>` : ''}
            ${badge ? `<span class="lhm-pill">${esc(badge)}</span>` : ''}
            ${h.isPop1 ? `<span class="lhm-pill pop1">🏆 POP 1</span>` : ''}
          </div>
        </div>
        <div class="lhm-right">
          <span class="lhm-price">${money(h.price)}</span>
          <span class="lhm-inspect-hint">🔍 3D Inspect</span>
        </div>
      </div>`;
    }).join('');

    body.querySelectorAll('[data-lhm-uid]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const uid = btn.dataset.lhmUid;
        if (uid && typeof openPublicProfile === 'function') {
          modal.classList.add('hidden');
          openPublicProfile(uid);
        }
      });
    });

    body.querySelectorAll('[data-lhm-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        const h = items[Number(row.dataset.lhmIdx)];
        if (h) inspectHitRecord(h, liveHitsModalFilter === 'mine' ? 'My Hit Feed' : 'Live Family Feed');
      });
    });
  }

  function connectGlobalHitFeed() {
    renderGlobalHitTicker();
    if (hitFeedES) { try { hitFeedES.close(); } catch {} hitFeedES = null; }
    try {
      const es = new EventSource('/api/hitfeed/events');
      hitFeedES = es;
      es.addEventListener('init', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (Array.isArray(data.hits)) {
            globalHits = data.hits.slice(0, 60);
            renderGlobalHitTicker();
            if (!$('#liveHitsModal')?.classList.contains('hidden')) renderLiveHitsModal();
            if ($('#view-leaderboard')?.classList.contains('active')) {
              const u = window.PokeCloud?.getUser();
              renderWeeklyFamilyAwards(u ? mergeLeaderboardRows(lbRawRows, u) : []);
            }
          }
        } catch {}
      });
      es.addEventListener('hit', (ev) => {
        try {
          const item = JSON.parse(ev.data);
          if (!item || !item.id) return;
          const isNew = !globalHits.some((x) => x.id === item.id);
          globalHits = [item, ...globalHits.filter((x) => x.id !== item.id)].slice(0, 60);
          renderGlobalHitTicker();
          if (!$('#liveHitsModal')?.classList.contains('hidden')) renderLiveHitsModal();
          if ($('#view-leaderboard')?.classList.contains('active')) {
            const u = window.PokeCloud?.getUser();
            renderWeeklyFamilyAwards(u ? mergeLeaderboardRows(lbRawRows, u) : []);
          }
          if (isNew) {
            const myUid = window.PokeCloud?.getUser()?.uid || '';
            const fromMe = (myUid && item.trainerUid === myUid)
              || String(item.trainer || '').toLowerCase() === currentTrainerName().toLowerCase();
            if (!fromMe && $('#liveBar')?.dataset.mode !== 'hits') {
              unreadLiveHits++;
              syncUnreadHitBadge();
            }
          }
        } catch {}
      });
      es.onerror = () => {};
    } catch {}
  }

  // ---------------- 🏆 Public Trainer Profile & 3D Display Case ----------------
  let activeProfileUid = '';
  function sealedItemToShowcaseEntry(it) {
    if (!it) return null;
    const q = P.sealedMarketQuote(it.setId, it.basePrice);
    const kind = it.kind === 'box' ? 'box' : it.kind === 'bundle' ? 'bundle' : 'pack';
    const label = sealedKindLabel(kind);
    const photo = sealedProductPhotoUrl(it.setId, kind) || (P.realPackArtUrl ? P.realPackArtUrl(it.setId, 0) : '');
    const safeUrl = /^https?:\/\//i.test(photo) ? photo : '';
    return {
      id: it.uid,
      name: `${it.setName || 'Pokémon'} ${label}`.slice(0, 120),
      set: (it.setName || '').slice(0, 120),
      number: `SEALED:${String(it.setId || '').slice(0, 16)}:${kind}`.slice(0, 32),
      rarity: `Sealed ${label}`.slice(0, 80),
      variant: 'Sealed Collector Vault',
      tier: 'special',
      reverse: false,
      price: +(Number(q?.currentPrice || it.paid || 0)).toFixed(2),
      grade: 0,
      grader: '',
      disp: '',
      pristine: false,
      blackLabel: false,
      tagScore: 0,
      img: safeUrl,
      large: safeUrl,
    };
  }
  function parseSealedShowcaseMeta(c) {
    const num = String(c?.number || '');
    if (!num.startsWith('SEALED:')) return null;
    const parts = num.split(':');
    return { setId: parts[1] || '', kind: parts[2] || 'box' };
  }
  function buildMyShowcasePayload() {
    const binder = load('ppb_binder', {});
    const sealedMap = new Map(getSealedVault().map((it) => [it.uid, it]));
    const pinned = getShowcaseIds().map((id) => {
      if (binder[id]) return binder[id];
      if (sealedMap.has(id)) return sealedItemToShowcaseEntry(sealedMap.get(id));
      return null;
    }).filter(Boolean);
    const chosen = [...pinned];
    const usedIds = new Set(chosen.map((c) => c.id));
    if (chosen.length < 6) {
      const top = Object.values(binder)
        .filter((e) => e && !usedIds.has(e.id))
        .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0) || (Number(b.grade) || 0) - (Number(a.grade) || 0));
      for (const e of top) {
        if (chosen.length >= 6) break;
        chosen.push(e);
      }
    }
    return chosen.slice(0, 6).map((e) => ({
      name: e.name || 'Card',
      set: e.set || '',
      number: e.number || '',
      rarity: e.rarity || '',
      variant: e.variant || '',
      tier: e.tier || P.tierOf(e.rarity) || 'rare',
      reverse: !!e.reverse,
      price: +(Number(e.price) || 0).toFixed(2),
      grade: Number(e.grade) || 0,
      grader: e.grader || (e.grade ? 'PSA' : ''),
      disp: e.disp || (e.grade ? String(e.grade) : ''),
      pristine: !!e.pristine,
      blackLabel: !!e.blackLabel,
      tagScore: Number(e.tagScore) || 0,
      img: e.img || '',
      large: e.large || e.img || '',
    }));
  }
  function syncProfileThemeToServer() {
    const user = window.PokeCloud?.getUser();
    if (!user?.uid) return;
    const c = getCosmeticsState();
    const info = P.xpLevelInfo(c.xp);
    fetch('/api/profile-theme', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: user.uid,
        playmat: c.playmat || 'default',
        level: info.level,
        xp: info.xp,
        rankName: info.rankName,
      }),
    }).catch(() => {});
  }
  function buildLocalProfileData() {
    const user = window.PokeCloud?.getUser();
    const st = loadStats();
    const c = getCosmeticsState();
    const info = P.xpLevelInfo(c.xp);
    return {
      uid: user?.uid || 'local',
      displayName: currentTrainerName(),
      photoURL: user?.photoURL || '',
      title: getEquippedTitle(),
      badges: getBadges(),
      trophies: getEarnedTrophiesList(),
      showcase: buildMyShowcasePayload(),
      netWorth: totalNetWorth(),
      wins: st.wins || 0,
      battles: st.battles || 0,
      bestStreak: st.bestStreak || 0,
      luckPct: currentLuckPct(),
      bestPullName: st.bestPull?.name || '',
      bestPullPrice: st.bestPull?.price || 0,
      bestPullImg: st.bestPull?.img || '',
      bestPullSet: st.bestPull?.set || '',
      playmat: c.playmat || 'default',
      collectorLevel: info.level,
      collectorRank: info.rankName,
      isLocal: true,
    };
  }
  async function openPublicProfile(prof) {
    const modal = $('#profileModal');
    const body = $('#profileContent');
    if (!modal || !body || !prof) return;
    const me = window.PokeCloud?.getUser();
    const isMe = !prof.uid || prof.uid === 'local' || (me && prof.uid === me.uid);
    const data = isMe ? { ...prof, ...buildLocalProfileData() } : { ...prof };
    activeProfileUid = (data.uid && data.uid !== 'local') ? data.uid : (me?.uid || '');

    if (!isMe && data.uid) {
      let trMeta = S.lbMetaMap?.[data.uid] || null;
      try {
        const res = await fetch('/api/mail/leaderboard-meta', { cache: 'no-store' });
        if (res.ok) {
          const j = await res.json();
          if (j?.trainers && typeof j.trainers === 'object') {
            S.lbMetaMap = j.trainers;
            trMeta = j.trainers[data.uid] || trMeta;
          }
        }
      } catch {}
      if (trMeta) {
        if ((!Array.isArray(data.showcase) || !data.showcase.length) && Array.isArray(trMeta.showcase) && trMeta.showcase.length) {
          data.showcase = trMeta.showcase;
        }
        if ((!Array.isArray(data.trophies) || !data.trophies.length) && Array.isArray(trMeta.trophies) && trMeta.trophies.length) {
          data.trophies = trMeta.trophies;
        }
        if ((!Array.isArray(data.badges) || !data.badges.length) && Array.isArray(trMeta.badges) && trMeta.badges.length) {
          data.badges = trMeta.badges;
          data.badgesCount = trMeta.badges.length;
        }
        if (!data.title && trMeta.title) data.title = trMeta.title;
        if (!data.playmat && trMeta.playmat) data.playmat = trMeta.playmat;
        if (!data.collectorLevel && trMeta.level) data.collectorLevel = trMeta.level;
        if (!data.collectorRank && trMeta.rankName) data.collectorRank = trMeta.rankName;
        if ((trMeta.battles || 0) > (data.battles || 0) || (!data.bestPullName && trMeta.bestPullName)) {
          if (typeof trMeta.netWorth === 'number') data.netWorth = trMeta.netWorth;
          if (typeof trMeta.bestPullPrice === 'number') data.bestPullPrice = trMeta.bestPullPrice;
          if (trMeta.bestPullName) data.bestPullName = trMeta.bestPullName;
          if (trMeta.bestPullImg) data.bestPullImg = trMeta.bestPullImg;
          if (trMeta.bestPullSet) data.bestPullSet = trMeta.bestPullSet;
          if (typeof trMeta.luckPct === 'number') data.luckPct = trMeta.luckPct;
          if (typeof trMeta.wins === 'number') data.wins = trMeta.wins;
          if (typeof trMeta.battles === 'number') data.battles = trMeta.battles;
          if (typeof trMeta.bestStreak === 'number') data.bestStreak = trMeta.bestStreak;
        }
      }
      if (!data.playmat) {
        try {
          const res = await fetch(`/api/profile-theme/${encodeURIComponent(data.uid)}`);
          if (res.ok) {
            const j = await res.json();
            if (j?.theme) {
              data.playmat = j.theme.playmat || 'default';
              data.collectorLevel = j.theme.level || 1;
              data.collectorRank = j.theme.rankName || 'Rookie Ripper';
            }
          }
        } catch {}
      }
    }

    const copyBtn = $('#profileCopyLinkBtn');
    if (copyBtn) {
      copyBtn.textContent = activeProfileUid ? '🔗 Share Profile' : '🔗 Sign In to Share';
    }
    const giftBtn = $('#profileGiftBtn');
    if (giftBtn) {
      const canGiftOther = !isMe && !!data.uid && data.uid !== 'local';
      giftBtn.classList.toggle('hidden', !canGiftOther);
      if (canGiftOther) {
        giftBtn.onclick = () => {
          $('#profileModal')?.classList.add('hidden');
          openMailModal('send', {
            uid: data.uid,
            name: data.displayName || 'Trainer',
            photoURL: data.photoURL || '',
            showcase: Array.isArray(data.showcase) ? data.showcase : [],
          });
        };
      }
    }
    const nameStr = data.displayName || 'Trainer';
    const avHtml = data.photoURL
      ? `<img class="profile-av" src="${esc(data.photoURL)}" alt="${esc(nameStr)}">`
      : `<div class="profile-av">${esc(nameStr.slice(0, 1).toUpperCase())}</div>`;
    const titleHtml = data.title ? `<span class="lb-title-pill">${esc(data.title)}</span>` : '';
    const matObj = (P.PLAYMATS || []).find((m) => m.id === (data.playmat || 'default')) || (P.PLAYMATS || [])[0] || { id: 'default', emoji: '🏟️', name: 'Midnight Stadium', wallpaper: '', accent: '#6ea8ff', pokemon: [] };
    const lvHtml = data.collectorLevel
      ? `<span class="profile-lv-pill" title="Collector Level &amp; Equipped Wallpaper">${matObj.emoji} Lv.${data.collectorLevel} · ${esc(data.collectorRank || 'Collector')}</span>`
      : '';
    const luck = Number(data.luckPct) || 0;
    const showcase = Array.isArray(data.showcase) ? data.showcase.slice(0, 6) : [];
    const badges = Array.isArray(data.badges) ? data.badges : [];
    const trophies = Array.isArray(data.trophies) ? data.trophies : [];

    const profCard = modal.querySelector('.profile-card');
    if (profCard) {
      profCard.classList.toggle('has-prof-wp', !!matObj.wallpaper);
      profCard.style.setProperty('--prof-accent', matObj.accent || '#6ea8ff');
    }

    const badgeLookup = new Map([
      ...(P.LADDER || []).map((g) => [g.id, `${g.emoji} ${g.badge}`]),
      ...(P.CUP_TIERS || []).map((c) => [c.id, `${c.emoji} ${c.badge}`]),
    ]);

    const slotsHtml = showcase.length
      ? showcase.map((c, idx) => {
          const sealedMeta = parseSealedShowcaseMeta(c);
          const sm = (!sealedMeta && c.grade > 0) ? slabMeta(c) : null;
          let visual = '';
          if (sealedMeta) {
            const setObj = S.sets.find((s) => s.id === sealedMeta.setId || s.name === c.set);
            const logoImg = setObj?.images?.logo || '';
            const packImg = (sealedMeta.setId && P.realPackArtUrl) ? P.realPackArtUrl(sealedMeta.setId, 0) : (c.img || '');
            if (sealedMeta.kind === 'box' || sealedMeta.kind === 'bundle') {
              visual = `<div class="profile-slot-sealed foil-tilt">${boosterBoxArtHTML(c.set, logoImg, packImg, sealedMeta.setId, sealedMeta.kind, true)}</div>`;
            } else {
              visual = `<div class="profile-slot-raw foil-tilt holo-secret"><img src="${esc(img(packImg || logoImg))}" alt="${esc(c.name)}"></div>`;
            }
          } else if (sm) {
            visual = realSlabHTML({
              imgUrl: c.large || c.img,
              smallUrl: c.img || '',
              name: c.name,
              set: c.set,
              number: c.number,
              grader: sm.grader,
              disp: sm.disp,
              blackLabel: sm.blackLabel,
              pristine: sm.pristine,
              tagScore: c.tagScore || null,
            });
          } else {
            const rawHolo = holoTierClass(c.price, c.tier || P.tierOf(c.rarity), !!c.reverse, c.set);
            const revS = c.reverse ? resolveRevStyle(c) : null;
            const revCls = (revS && !rawHolo) ? `rev-foil rev-${esc(revS.id)}` : '';
            visual = `<div class="profile-slot-raw foil-tilt ${rawHolo || revCls}">
              ${revS ? revOverlayHTML(revS) : ''}
              <img src="${esc(hdImg(c.large || c.img, c.img))}" alt="${esc(c.name)}">
            </div>`;
          }
          return `<div class="profile-slot" data-prof-slot="${idx}" title="Tap to inspect in 3D">
            ${visual}
            <div class="profile-slot-meta">
              <div class="ps-name">${esc(c.name)}</div>
              <div class="muted small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(sealedMeta ? `Sealed ${sealedKindLabel(sealedMeta.kind)}` : sm ? sm.shortLabel : (c.set || ''))}</div>
              <div class="ps-price">${money(c.price)}</div>
            </div>
          </div>`;
        }).join('')
      : `<div class="empty" style="grid-column:1/-1;padding:18px">No showcase items yet — pull cards or pin favorites (★) in your Binder or Sealed Shelf to fill this 6-slot glass display case!</div>`;

    const badgesHtml = badges.length
      ? badges.map((id) => `<span class="pill" style="background:rgba(110,168,255,.16);border:1px solid rgba(110,168,255,.4);color:#cde2ff">${esc(badgeLookup.get(id) || id)}</span>`).join('')
      : '<span class="muted small">No Gym Badges or Cup Trophies yet</span>';

    const trophiesHtml = trophies.length
      ? trophies.map((t) => `<span class="trophy-pill" style="padding:4px 9px;font-size:11.5px">${esc(t)}</span>`).join('')
      : '<span class="muted small">No Master Set Trophies claimed yet</span>';

    const bestPullHtml = data.bestPullName
      ? `<div class="profile-hero" id="profileBestPullBtn" style="cursor:pointer;margin-bottom:0;margin-top:12px" title="Tap to inspect #1 Biggest Pull">
          <div class="profile-id">
            ${data.bestPullImg ? `<img src="${esc(img(data.bestPullImg))}" style="width:48px;border-radius:6px" alt="">` : ''}
            <div>
              <div class="k" style="color:var(--yellow)">⭐ #1 ALL-TIME BIGGEST PULL</div>
              <div style="font-weight:900;font-size:16px">${esc(data.bestPullName)}</div>
              <div class="muted small">${esc(data.bestPullSet || 'Pokémon TCG')}</div>
            </div>
          </div>
          <div style="font-size:22px;font-weight:900;color:var(--win)">${money(data.bestPullPrice)}</div>
        </div>`
      : '';

    const profWpBannerHtml = matObj.wallpaper
      ? `<div class="profile-wp-banner" style="background-image:linear-gradient(180deg, rgba(8,11,24,.24), rgba(10,14,32,.92)), url('${esc(matObj.wallpaper)}')">
          <div class="profile-wp-mons">${(matObj.pokemon || []).slice(0, 3).map((p, idx) => `<img class="prof-wp-mon m${idx}" src="${esc(p.img)}" alt="${esc(p.name)}" onerror="this.remove()">`).join('')}</div>
          <div class="profile-wp-tag">${matObj.emoji} ${esc(matObj.name)} Wallpaper</div>
        </div>`
      : '';

    body.innerHTML = `
      ${profWpBannerHtml}
      <div class="profile-hero ${matObj.wallpaper ? 'over-banner' : ''}">
        <div class="profile-id">
          ${avHtml}
          <div style="min-width:0">
            <div style="font-size:19px;font-weight:900;display:flex;align-items:center;flex-wrap:wrap;gap:6px">${esc(nameStr)}${isMe ? ' <span class="muted small">(You)</span>' : ''}${lvHtml}${titleHtml}</div>
            <div class="muted small" style="margin-top:2px">${badges.length} Badges &amp; Cups · ${trophies.length} Set Trophies</div>
          </div>
        </div>
        <div style="text-align:right">
          <div class="k">Net Worth</div>
          <div style="font-size:22px;font-weight:900;color:var(--win)">${money(data.netWorth)}</div>
        </div>
      </div>

      <div class="profile-stats-row">
        <div class="profile-stat"><span class="k">Record</span><b>${data.wins || 0}W / ${data.battles || 0}B</b></div>
        <div class="profile-stat"><span class="k">Best Streak</span><b>${data.bestStreak || 0}W 🔥</b></div>
        <div class="profile-stat"><span class="k">Lifetime Luck</span><b style="color:${luck >= 0 ? 'var(--win)' : '#ff7b7b'}">${luck >= 0 ? '+' : ''}${luck.toFixed(1)}%</b></div>
        <div class="profile-stat"><span class="k">Showcase Value</span><b style="color:var(--yellow)">${money(showcase.reduce((a, c) => a + (Number(c.price) || 0), 0))}</b></div>
      </div>

      <div class="profile-case-wrap ${matObj.wallpaper ? 'themed-case' : ''}" ${matObj.wallpaper ? `style="background-image:linear-gradient(180deg, rgba(11,16,38,.84), rgba(10,14,30,.92)), url('${esc(matObj.wallpaper)}')"` : ''}>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="k" style="color:#bfe4ff">✨ 3D GLASS DISPLAY CASE (${showcase.length} / 6)</span>
          <span class="muted small">Tap any card, slab, or sealed box to inspect in 3D</span>
        </div>
        <div class="profile-showcase-grid">${slotsHtml}</div>
      </div>

      <div style="margin-bottom:10px">
        <div class="k">🏅 Gym Badges &amp; Cup Trophies</div>
        <div class="profile-badges-row">${badgesHtml}</div>
      </div>

      <div>
        <div class="k">👑 Master Set Trophies</div>
        <div class="profile-trophies-row">${trophiesHtml}</div>
      </div>

      ${bestPullHtml}
    `;

    body.querySelectorAll('[data-prof-slot]').forEach((el) => {
      el.onclick = () => {
        const c = showcase[Number(el.dataset.profSlot)];
        if (!c) return;
        const sealedMeta = parseSealedShowcaseMeta(c);
        if (sealedMeta) {
          const setObj = S.sets.find((s) => s.id === sealedMeta.setId || s.name === c.set);
          const fallbackLogo = setObj?.images?.logo || '';
          openZoomCard({
            imgUrl: c.large || c.img || fallbackLogo,
            name: c.name,
            number: '',
            rarity: c.rarity,
            variant: 'Sealed Collector Vault',
            price: c.price,
            setName: c.set,
            source: `${nameStr}'s Sealed Display Case`,
            grade: 0,
          });
          return;
        }
        const sm = c.grade > 0 ? slabMeta(c) : null;
        openZoomCard({
          imgUrl: c.large || c.img,
          name: c.name,
          number: c.number,
          rarity: c.rarity,
          variant: sm ? sm.fullLabel : (c.variant || (c.reverse ? 'Reverse Holo' : '')),
          price: c.price,
          setName: c.set,
          source: `${nameStr}'s Display Case`,
          grade: c.grade || 0,
          slabLabel: sm?.fullLabel || '',
          slabObj: sm ? { ...sm, tagScore: c.tagScore || null } : null,
        });
      };
    });
    $('#profileBestPullBtn')?.addEventListener('click', () => {
      openZoomCard({
        imgUrl: data.bestPullImg,
        name: data.bestPullName,
        setName: data.bestPullSet || '',
        price: data.bestPullPrice || 0,
        source: `#1 Pull by ${nameStr}`,
      });
    });

    modal.classList.remove('hidden');
  }
  async function openProfileByUid(uid) {
    const clean = String(uid || '').trim();
    if (!clean) return;
    const me = window.PokeCloud?.getUser();
    if (me && me.uid === clean) {
      openPublicProfile(buildLocalProfileData());
      return;
    }
    if (!me) {
      showToast('Sign in with Google to view other trainers’ Public Display Cases!', 'info');
      switchTab('leaderboard');
      return;
    }
    try {
      const prof = await window.PokeCloud.getPublicProfile(clean);
      if (!prof) {
        showToast('Trainer profile not found yet.', 'info');
        return;
      }
      openPublicProfile(prof);
    } catch (e) {
      showToast('Could not load trainer profile: ' + (e.message || e), 'loss');
    }
  }

  // ---------------- 💼 Sealed Collector Vault (Hold & Invest or Crack Open!) ----------------
  const SEALED_FEATURED_IDS = ['sv3pt5', 'sv8pt5', 'me55', 'sv8', 'sv10', 'swsh7', 'xy12', 'base1', 'base6'];
  let lastSealedSlot = -1;
  let sealedMktFilter = 'featured'; // 'featured' | 'dips' | 'hot' | 'budget'
  function sealedKindLabel(kind) {
    if (kind === 'box') return '36-Pack Booster Box';
    if (kind === 'bundle') return '6-Pack Booster Bundle';
    return 'Booster Pack';
  }
  function sealedBasePrices(set) {
    const packBase = P.suggestPackCost(set, 5, 0);
    const bundleBase = +(packBase * 6 * 0.92).toFixed(2);
    const boxBase = +(packBase * 36 * 0.85).toFixed(2);
    return { packBase, bundleBase, boxBase };
  }
  function sealedProductPhotoUrl(setId, kind) {
    if (!setId) return '';
    if (kind === 'box' && P.realBoosterBoxUrl) return P.realBoosterBoxUrl(setId);
    if (kind === 'bundle' && P.realBoosterBundleUrl) return P.realBoosterBundleUrl(setId);
    if (kind === 'pack' && P.realPackArtUrl) return P.realPackArtUrl(setId, 0);
    return '';
  }
  function tickSealedMarketTimer() {
    const q = P.sealedMarketQuote('sv3pt5', 11);
    const stage = $('#sealedStage');
    if (!stage || stage.classList.contains('hidden')) {
      lastSealedSlot = q.slot;
      return;
    }
    const secs = Math.max(0, Math.floor(q.msLeft / 1000));
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    const cd = $('#sealedTickCountdown');
    if (cd) cd.textContent = `${mm}:${ss}`;
    if (lastSealedSlot !== -1 && lastSealedSlot !== q.slot) {
      lastSealedSlot = q.slot;
      renderSealedVaultUI();
      showToast('📈 Sealed Collector Market prices just ticked!', 'info');
    } else {
      lastSealedSlot = q.slot;
    }
  }
  function updateSealedCustomQuote() {
    const sel = $('#sealedSetSelect');
    const qEl = $('#sealedCustomQuote');
    const buyPk = $('#sealedBuyPackBtn');
    const buyBd = $('#sealedBuyBundleBtn');
    const buyBx = $('#sealedBuyBoxBtn');
    if (!sel || !S.sets.length) return;
    const set = S.sets.find((s) => s.id === sel.value) || S.sets[0];
    if (!set) return;
    const { packBase, bundleBase, boxBase } = sealedBasePrices(set);
    const pq = P.sealedMarketQuote(set.id, packBase);
    const bdq = P.sealedMarketQuote(set.id, bundleBase);
    const bq = P.sealedMarketQuote(set.id, boxBase);
    const sign = pq.pct >= 0 ? '+' : '';
    if (qEl) {
      qEl.innerHTML = `<span class="mkt-pct ${pq.pct >= 0 ? 'up' : 'down'}">${pq.hot ? '🔥 ' : pq.dip ? '💎 DIP ' : ''}${sign}${pq.pct}%</span> vs retail`;
    }
    if (buyPk) buyPk.textContent = `Buy Pack (${money(pq.currentPrice)})`;
    if (buyBd) buyBd.textContent = `Buy 6-Pk Bundle (${money(bdq.currentPrice)})`;
    if (buyBx) buyBx.textContent = `Buy 36-Pk Box (${money(bq.currentPrice)})`;
  }
  function renderSealedVaultUI() {
    const mktGrid = $('#sealedMarketGrid');
    const shelfGrid = $('#sealedShelfGrid');
    if (!mktGrid || !shelfGrid) return;
    const qSample = P.sealedMarketQuote('sv3pt5', 11);
    lastSealedSlot = qSample.slot;
    const secs = Math.max(0, Math.floor(qSample.msLeft / 1000));
    if ($('#sealedTickCountdown')) {
      $('#sealedTickCountdown').textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    }

    let mktSets = [];
    if (sealedMktFilter === 'dips') {
      mktSets = S.sets.slice()
        .map((s) => ({ s, pct: P.sealedMarketQuote(s.id, 10).pct }))
        .sort((a, b) => a.pct - b.pct)
        .slice(0, 9)
        .map((x) => x.s);
    } else if (sealedMktFilter === 'hot') {
      mktSets = S.sets.slice()
        .map((s) => ({ s, pct: P.sealedMarketQuote(s.id, 10).pct }))
        .sort((a, b) => b.pct - a.pct)
        .slice(0, 9)
        .map((x) => x.s);
    } else if (sealedMktFilter === 'budget') {
      mktSets = S.sets.slice()
        .map((s) => {
          const { bundleBase } = sealedBasePrices(s);
          const bq = P.sealedMarketQuote(s.id, bundleBase);
          return { s, price: bq.currentPrice, pct: bq.pct };
        })
        .filter((x) => x.price <= 50)
        .sort((a, b) => a.pct - b.pct || a.price - b.price)
        .slice(0, 9)
        .map((x) => x.s);
      if (!mktSets.length) mktSets = S.sets.slice(0, 9);
    } else {
      const featured = SEALED_FEATURED_IDS.map((id) => S.sets.find((s) => s.id === id)).filter(Boolean);
      mktSets = featured.length ? featured : S.sets.slice(0, 9);
    }

    mktGrid.innerHTML = mktSets.map((set) => {
      const { packBase, bundleBase, boxBase } = sealedBasePrices(set);
      const pq = P.sealedMarketQuote(set.id, packBase);
      const bdq = P.sealedMarketQuote(set.id, bundleBase);
      const bq = P.sealedMarketQuote(set.id, boxBase);
      const sign = pq.pct >= 0 ? '+' : '';
      const boxPhoto = P.realBoosterBoxUrl ? P.realBoosterBoxUrl(set.id) : '';
      const packImg = P.realPackArtUrl ? P.realPackArtUrl(set.id, 0) : '';
      const thumbImg = boxPhoto || packImg;
      const hasWish = hasWishlistInSet(set.name, set.id);
      return `<div class="sealed-mkt-card ${pq.hot ? 'hot' : pq.dip ? 'dip' : ''}">
        <div class="sealed-mkt-top">
          <div style="display:flex;align-items:center;gap:8px;min-width:0">
            ${thumbImg ? `<img class="sm-pack-art ${boxPhoto ? 'is-box-photo' : ''}" src="${esc(img(thumbImg))}" alt="${esc(set.name)}" loading="lazy" onerror="this.remove()">` : ''}
            <div style="min-width:0">
              ${set.images?.logo ? `<img class="sealed-mkt-logo" src="${img(set.images.logo)}" alt="${esc(set.name)}">` : `<b>${esc(set.name)}</b>`}
              ${hasWish ? `<div style="margin-top:4px"><span class="wish-alert-pill">⭐ WISHLIST SET</span></div>` : ''}
            </div>
          </div>
          <span class="mkt-pct ${pq.pct >= 0 ? 'up' : 'down'}">${pq.hot ? '🔥 ' : pq.dip ? '📉 ' : ''}${sign}${pq.pct}%</span>
        </div>
        <div class="muted small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(set.name)} · Base ${money(packBase)}/pk</div>
        <div class="sealed-mkt-prices three">
          <button type="button" class="sealed-mkt-btn" data-sealed-buy="${esc(set.id)}" data-sealed-kind="pack">
            <span>1 Pack</span>
            <b>${money(pq.currentPrice)}</b>
          </button>
          <button type="button" class="sealed-mkt-btn" data-sealed-buy="${esc(set.id)}" data-sealed-kind="bundle" title="6-Pack Booster Bundle (8% Bundle Discount)">
            <span>6-Pk Bundle</span>
            <b>${money(bdq.currentPrice)}</b>
          </button>
          <button type="button" class="sealed-mkt-btn" data-sealed-buy="${esc(set.id)}" data-sealed-kind="box" title="36-Pack Booster Box (15% Box Discount)">
            <span>36-Pk Box</span>
            <b>${money(bq.currentPrice)}</b>
          </button>
        </div>
      </div>`;
    }).join('');
    mktGrid.querySelectorAll('[data-sealed-buy]').forEach((btn) => {
      btn.onclick = () => buySealedProduct(btn.dataset.sealedBuy, btn.dataset.sealedKind);
    });
    updateSealedCustomQuote();

    const items = getSealedVault();
    const totalPaid = items.reduce((a, x) => a + (Number(x.paid) || 0), 0);
    const totalNow = items.reduce((a, x) => a + P.sealedMarketQuote(x.setId, x.basePrice).currentPrice, 0);
    const totalPL = totalNow - totalPaid;
    const sumEl = $('#sealedShelfSummary');
    if (sumEl) {
      sumEl.innerHTML = items.length
        ? `(${items.length} held · Market <b style="color:var(--yellow)">${money(totalNow)}</b> · P/L <b style="color:${totalPL >= 0 ? 'var(--win)' : '#ff7b7b'}">${totalPL >= 0 ? '+' : '-'}${money(Math.abs(totalPL))}</b>)`
        : '(Empty — buy a Pack, 6-Pack Bundle, or 36-Pack Box below to start investing!)';
    }
    renderSealedVaultUI_shelf(shelfGrid, items);
  }
  function boosterBoxArtHTML(setName, logoImg, packImg, setId = '', kind = 'box', large = false) {
    const isBundle = kind === 'bundle';
    const countLabel = isBundle ? '6 PACKS' : '36 PACKS';
    const realPhoto = isBundle
      ? (setId && P.realBoosterBundleUrl ? P.realBoosterBundleUrl(setId) : '')
      : (setId && P.realBoosterBoxUrl ? P.realBoosterBoxUrl(setId) : '');
    const safeName = esc(setName || (isBundle ? 'Booster Bundle' : 'Booster Box'));
    const packSlot = packImg
      ? `<img src="${esc(img(packImg))}" alt="" loading="lazy" onerror="this.style.display='none'">`
      : '<span class="bbox-pack-fallback">🃏</span>';
    const logoSlot = logoImg
      ? `<img class="bbox-logo" src="${esc(img(logoImg))}" alt="${safeName}" loading="lazy" onerror="this.style.display='none'">`
      : `<span class="bbox-title-fallback">${safeName}</span>`;
    const fallback3d = `<div class="booster-box-3d ${isBundle ? 'is-bundle' : ''} ${large ? 'is-lg' : ''} ${realPhoto ? 'hidden' : ''}" title="${safeName} · ${countLabel}">
      <div class="bbox-header">${logoSlot}</div>
      <div class="bbox-packs-row">
        <div class="bbox-pack p1">${packSlot}</div>
        <div class="bbox-pack p2">${packSlot}</div>
        ${isBundle ? '' : `<div class="bbox-pack p3">${packSlot}</div>`}
      </div>
      <div class="bbox-base"><span>${countLabel}</span></div>
      <div class="bbox-wrap-sheen"></div>
    </div>`;
    if (realPhoto) {
      return `<div class="bbox-photo-frame ${isBundle ? 'is-bundle' : ''} ${large ? 'is-lg' : ''}" title="${safeName} · ${countLabel}">
        <img class="bbox-real-img" src="${esc(img(realPhoto))}" alt="${safeName} ${countLabel}" loading="lazy" onerror="this.parentElement.classList.add('hidden');this.parentElement.nextElementSibling?.classList.remove('hidden')">
        <span class="sealed-box-badge">${countLabel}</span>
      </div>${fallback3d}`;
    }
    return fallback3d;
  }
  const crackingSealedUids = new Set();

  function prefetchHeldSealedSets() {
    if (!S.sets.length) return;
    const seen = new Set();
    for (const it of getSealedVault()) {
      if (!it?.setId || seen.has(it.setId) || S.prepCache.has(it.setId)) continue;
      seen.add(it.setId);
      if (seen.size > 6) break;
    }
    let delay = 40;
    for (const sid of seen) {
      setTimeout(() => { getPreparedSet(sid).catch(() => {}); }, delay);
      delay += 160;
    }
  }

  function renderSealedShelfCardsHTML(items) {
    const pinnedSet = new Set(getShowcaseIds());
    return items.map((it) => {
      const q = P.sealedMarketQuote(it.setId, it.basePrice);
      const pl = q.currentPrice - it.paid;
      const plPct = it.paid > 0 ? ((pl / it.paid) * 100) : 0;
      const isBox = it.kind === 'box';
      const isBundle = it.kind === 'bundle';
      const isPinned = pinnedSet.has(it.uid);
      const isCracking = crackingSealedUids.has(it.uid);
      const setObj = S.sets.find((s) => s.id === it.setId);
      const packImg = (it.setId && P.realPackArtUrl) ? P.realPackArtUrl(it.setId, 0) : '';
      const logoImg = it.logo || setObj?.images?.logo || '';
      const artHTML = (isBox || isBundle)
        ? boosterBoxArtHTML(it.setName, logoImg, packImg, it.setId, it.kind)
        : packImg
          ? `<img class="sealed-item-art" src="${esc(img(packImg))}" alt="${esc(it.setName)} pack" loading="lazy" onerror="this.style.display='none';this.nextElementSibling?.classList.remove('hidden')"><div class="sealed-item-ico hidden">🃏</div>`
          : logoImg
            ? `<img class="sealed-item-art is-logo" src="${esc(img(logoImg))}" alt="${esc(it.setName)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling?.classList.remove('hidden')"><div class="sealed-item-ico hidden">🃏</div>`
            : '<div class="sealed-item-ico">🃏</div>';
      const crackLabel = isCracking
        ? '<span class="spinner"></span> Opening…'
        : (isBox || isBundle) ? '✂️ Open Box Tray' : '✂️ Crack Pack';
      const mktPill = plPct >= 10
        ? ' <span class="mkt-inline-pill boom">📈 SPIKE · SELL</span>'
        : plPct <= -5
          ? ' <span class="mkt-inline-pill dip">📉 DIP · HOLD</span>'
          : '';
      return `<div class="sealed-item-card ${isBox ? 'is-box' : isBundle ? 'is-bundle' : ''}">
        <div class="sealed-item-head">
          <div class="sealed-item-art-wrap ${isBox ? 'is-box' : ''}">
            ${artHTML}
          </div>
          <div style="min-width:0;flex:1">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
              ${logoImg ? `<img class="sealed-mkt-logo" src="${esc(img(logoImg))}" alt="${esc(it.setName)}" style="margin-bottom:3px">` : '<span></span>'}
              <button type="button" class="sealed-pin-btn ${isPinned ? 'on' : ''}" data-sealed-pin="${esc(it.uid)}" title="${isPinned ? 'Unpin from 3D Showcase' : 'Pin Sealed Product to 3D Trophy Showcase'}">★</button>
            </div>
            <div style="font-weight:900;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.setName)}</div>
            <div class="muted small">Sealed ${sealedKindLabel(it.kind)} · Paid ${money(it.paid)}</div>
          </div>
        </div>
        <div class="sealed-item-pl">
          <span>Market: <b style="color:var(--yellow)">${money(q.currentPrice)}</b>${mktPill}</span>
          <b style="color:${pl >= 0 ? 'var(--win)' : '#ff7b7b'}">${pl >= 0 ? '+' : '-'}${money(Math.abs(pl))} (${plPct >= 0 ? '+' : ''}${plPct.toFixed(1)}%)</b>
        </div>
        <div class="sealed-item-actions">
          <button type="button" class="btn green small" data-sealed-sell="${esc(it.uid)}" ${isCracking ? 'disabled' : ''}>💰 Sell ${money(q.currentPrice)}</button>
          <button type="button" class="btn primary small" data-sealed-crack="${esc(it.uid)}" ${isCracking ? 'disabled' : ''}>${crackLabel}</button>
        </div>
      </div>`;
    }).join('');
  }
  function bindSealedShelfEvents(container, revealTarget = null) {
    if (!container) return;
    prefetchHeldSealedSets();
    container.querySelectorAll('[data-sealed-sell]').forEach((b) => {
      b.onclick = () => sellSealedProduct(b.dataset.sealedSell);
    });
    container.querySelectorAll('[data-sealed-crack]').forEach((b) => {
      b.onclick = () => crackSealedProduct(b.dataset.sealedCrack, revealTarget, b);
    });
    container.querySelectorAll('[data-sealed-pin]').forEach((b) => {
      b.onclick = () => {
        toggleShowcasePin(b.dataset.sealedPin);
        renderSealedVaultUI();
      };
    });
  }
  function renderSealedVaultUI_shelf(shelfGrid, items) {
    if (!items.length) {
      shelfGrid.innerHTML = '<div class="empty" style="grid-column:1/-1">Your Sealed Collector Shelf is empty! Buy a Single Pack, 6-Pack Booster Bundle (8% off), or 36-Pack Booster Box (15% off) below when prices dip, pin sealed boxes to your 3D Profile Showcase, sell for profit on spikes, or crack open anytime!</div>';
      return;
    }
    shelfGrid.innerHTML = renderSealedShelfCardsHTML(items);
    bindSealedShelfEvents(shelfGrid, $('#sealedRevealWrap'));
  }
  function buySealedProduct(setId, kind = 'pack') {
    const set = S.sets.find((s) => s.id === setId);
    if (!set) return;
    const { packBase, bundleBase, boxBase } = sealedBasePrices(set);
    const normKind = kind === 'box' ? 'box' : kind === 'bundle' ? 'bundle' : 'pack';
    const basePrice = normKind === 'box' ? boxBase : normKind === 'bundle' ? bundleBase : packBase;
    const quote = P.sealedMarketQuote(set.id, basePrice);
    const label = sealedKindLabel(normKind);
    if (getBankroll() < quote.currentPrice) {
      showToast(`Need ${money(quote.currentPrice)} to buy this sealed ${label}!`, 'loss');
      return;
    }
    addBankroll(-quote.currentPrice);
    const vault = getSealedVault();
    vault.unshift({
      uid: `sv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      setId: set.id,
      setName: set.name,
      logo: set.images?.logo || '',
      kind: normKind,
      basePrice,
      paid: quote.currentPrice,
      boughtAt: Date.now(),
    });
    saveSealedVault(vault);
    getPreparedSet(set.id).catch(() => {});
    SFX.cash();
    recordNetWorthPoint();
    scheduleCloudSync();
    showToast(`💼 Added ${set.name} ${label} to Your Sealed Shelf (also in Binder → 💼 Sealed)!`, 'win');
    renderSealedVaultUI();
    const shelf = $('#sealedShelfGrid');
    if (shelf) {
      shelf.classList.remove('shelf-pulse');
      void shelf.offsetWidth;
      shelf.classList.add('shelf-pulse');
      shelf.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
  function sellSealedProduct(uid) {
    if (crackingSealedUids.has(uid)) return;
    const vault = getSealedVault();
    const idx = vault.findIndex((x) => x.uid === uid);
    if (idx === -1) return;
    const item = vault[idx];
    const quote = P.sealedMarketQuote(item.setId, item.basePrice);
    const pl = quote.currentPrice - item.paid;
    vault.splice(idx, 1);
    saveSealedVault(vault);
    if (getShowcaseIds().includes(uid)) {
      save('ppb_showcase', getShowcaseIds().filter((x) => x !== uid));
    }
    addBankroll(quote.currentPrice);
    SFX.cash();
    recordNetWorthPoint();
    checkGlobalAchievements();
    scheduleCloudSync();
    showToast(`💰 Sold sealed ${item.setName} ${sealedKindLabel(item.kind)} for ${money(quote.currentPrice)} (${pl >= 0 ? '+' : '-'}${money(Math.abs(pl))} P/L)!`, pl >= 0 ? 'win' : 'info');
    renderSealedVaultUI();
    if ($('#view-binder')?.classList.contains('active')) renderBinder();
  }
  async function crackSealedProduct(uid, revealTarget = null, btnEl = null) {
    if (crackingSealedUids.has(uid)) return;
    const vault = getSealedVault();
    const idx = vault.findIndex((x) => x.uid === uid);
    if (idx === -1) return;
    const item = vault[idx];
    const isMultiBox = item.kind === 'box' || item.kind === 'bundle';
    const hasOpenPaidBox = S.modes.box && !S.modes.box.isFree && S.modes.box.opened < (S.modes.box.totalPacks || 36);
    if (isMultiBox && hasOpenPaidBox) {
      showToast(`Finish ripping your open ${S.modes.box.setName} box in Shop → Packs & Boxes first!`, 'warn');
      switchTab('modes');
      S.modes.sub = 'box';
      $('#subModePick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sm === 'box'));
      renderModesUI();
      setTimeout(() => $('#boxBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
      return;
    }

    crackingSealedUids.add(uid);
    const origBtnHtml = btnEl ? btnEl.innerHTML : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerHTML = '<span class="spinner"></span> Opening…';
    }
    const rev = revealTarget || ($('#view-binder')?.classList.contains('active') ? $('#binderSealedRevealWrap') : $('#sealedRevealWrap'));
    if (rev && !isMultiBox && !S.prepCache.has(item.setId)) {
      rev.classList.remove('hidden');
      rev.innerHTML = `<div class="empty"><span class="spinner"></span>Preparing your sealed <b>${esc(item.setName)}</b> ${sealedKindLabel(item.kind)}…</div>`;
      setTimeout(() => rev.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
    }

    try {
      const prep = await getPreparedSet(item.setId);
      const curVault = getSealedVault();
      const curIdx = curVault.findIndex((x) => x.uid === uid);
      if (curIdx === -1) return;
      curVault.splice(curIdx, 1);
      saveSealedVault(curVault);
      if (getShowcaseIds().includes(uid)) {
        save('ppb_showcase', getShowcaseIds().filter((x) => x !== uid));
      }
      crackingSealedUids.delete(uid);
      renderSealedVaultUI();
      if ($('#view-binder')?.classList.contains('active')) renderBinder();

      if (isMultiBox) {
        const totalPacks = item.kind === 'bundle' ? 6 : 36;
        const packs = item.kind === 'bundle'
          ? Array.from({ length: 6 }, () => P.openPack(prep))
          : P.openBoosterBox(prep);
        S.modes.prep = prep;
        S.modes.setId = prep.set.id;
        if ($('#modeSetSelect') && S.sets.some((s) => s.id === item.setId)) {
          $('#modeSetSelect').value = item.setId;
        }
        syncQuickSetActive('#modeQuickSets', prep.set.id);
        clearBoxStackTimer();
        S.modes.activeRip = null;
        S.modes.box = {
          setId: prep.set.id,
          setName: prep.set.name,
          totalPacks,
          kind: item.kind,
          costPaid: item.paid,
          isFree: false,
          fromSealed: true,
          unitCost: +(item.paid / totalPacks).toFixed(2),
          packs,
          openedIndices: new Set(),
          opened: 0,
          totalVal: 0,
          hits: [],
          packVals: [],
          packMap: {},
          lastPack: null,
          lastPackSlot: -1,
          lastPackNum: 0,
        };
        SFX.rip();
        scheduleCloudSync();
        switchTab('modes');
        S.modes.sub = 'box';
        $('#subModePick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sm === 'box'));
        renderModesUI();
        showToast(`✂️ Unsealed ${item.setName} ${sealedKindLabel(item.kind)}! Click ✂️ Rip Next Pack or any pack in the tray!`, 'win');
        setTimeout(() => $('#boxBar')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      } else {
        const pack = P.openPack(prep);
        const totalVal = pack.reduce((a, p) => a + (Number(p.price) || 0), 0);
        recordQuest('packs', 1);
        for (const p of pack) { if (p.price >= 10) recordQuest('hit10', 1); }
        addToBinder(pack, item.setName);
        recordHitFeed(pack, item.setName);
        const st = loadStats();
        st.packs += 1;
        st.pulledValue = +(st.pulledValue + totalVal).toFixed(2);
        st.expectedValue = +(st.expectedValue + prep.ev).toFixed(2);
        const best = pack.slice().sort((a, b) => b.price - a.price)[0];
        if (best && (!st.bestPull || best.price > st.bestPull.price)) {
          st.bestPull = { name: best.card.name, price: best.price, set: item.setName, rarity: best.card.rarity, img: best.card.images?.small };
        }
        save('ppb_stats', st);
        addCollectorXP(15, 'Cracked Sealed Booster Pack');
        recordNetWorthPoint();
        checkGlobalAchievements();
        scheduleCloudSync();

        // Re-query the active reveal container in case renderBinder() just refreshed the DOM!
        const liveRev = $('#view-binder')?.classList.contains('active')
          ? ($('#binderSealedRevealWrap') || rev)
          : ($('#sealedRevealWrap') || rev);

        if (liveRev) {
          liveRev.classList.remove('hidden');
          const findNextPack = () => getSealedVault().find((x) => x.kind === 'pack');
          mountWheelPackRip(liveRev, {
            packs: [{ pulls: pack, prep }],
            prizeTitle: `💼 Unsealed ${item.setName} Booster Pack`,
            costBasis: item.paid,
            costLabel: 'Paid',
            forceTactile: true,
            replayLabelFn: () => {
              const nxt = findNextPack();
              const rem = getSealedVault().filter((x) => x.kind === 'pack').length;
              return nxt ? `✂️ Crack Next Pack (${nxt.setName}${rem > 1 ? ` · ${rem} left` : ''})` : '';
            },
            canReplayFn: () => !!findNextPack(),
            onReplay: () => {
              const nxt = findNextPack();
              if (nxt) crackSealedProduct(nxt.uid, liveRev);
            },
            onClose: () => liveRev.classList.add('hidden'),
          });
          showToast(`✂️ Ready to rip your ${item.setName} Booster Pack! Click/swipe to tear or tap ⚡ Skip Open!`, 'win');
          setTimeout(() => liveRev.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
          return;
        }
      }
    } catch (e) {
      if (btnEl && document.body.contains(btnEl)) {
        btnEl.disabled = false;
        btnEl.innerHTML = origBtnHtml || '✂️ Retry Open';
      }
      showToast('Could not open sealed item: ' + (e.message || 'Network error'), 'warn');
      if (rev) {
        rev.classList.remove('hidden');
        rev.innerHTML = `<div class="empty">Could not open sealed item: ${esc(e.message)}</div>`;
      }
    } finally {
      crackingSealedUids.delete(uid);
    }
  }

  // ---------------- synthesized sound effects ----------------
  const SFX = (() => {
    let ctx = null;
    let enabled = load('ppb_sound', true);
    function ensure() {
      if (!enabled) return null;
      if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) ctx = new AC(); }
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }
    function tone(freq, dur, type = 'sine', gain = 0.08, delay = 0) {
      const c = ensure(); if (!c) return;
      const t = c.currentTime + delay;
      const o = c.createOscillator(); const g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(c.destination);
      o.start(t); o.stop(t + dur + 0.02);
    }
    function triggerHitFlash(tier, price) {
      const el = $('#hitFlash');
      if (!el) return;
      const isSecret = tier === 'special' || price >= BIG_HIT_USD;
      const isUltra = !isSecret && (tier === 'ultra' || tier === 'illustration');
      if (!isSecret && !isUltra) return;
      el.className = `hit-flash ${isSecret ? 'hit-flash--secret' : 'hit-flash--ultra'}`;
      void el.offsetWidth;
      el.classList.add('active');
      clearTimeout(triggerHitFlash._t);
      triggerHitFlash._t = setTimeout(() => { el.className = 'hit-flash hidden'; }, isSecret ? 950 : 620);
    }
    return {
      isOn: () => enabled,
      toggle() { enabled = !enabled; save('ppb_sound', enabled); return enabled; },
      rip() {
        const c = ensure(); if (!c) return;
        const len = Math.floor(c.sampleRate * 0.24);
        const buf = c.createBuffer(1, len, c.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          const env = i < len * 0.18 ? (i / (len * 0.18)) : Math.pow(1 - (i - len * 0.18) / (len * 0.82), 1.3);
          d[i] = (Math.random() * 2 - 1) * env;
        }
        const src = c.createBufferSource(); src.buffer = buf;
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
        f.frequency.setValueAtTime(1400, c.currentTime);
        f.frequency.exponentialRampToValueAtTime(3400, c.currentTime + 0.22);
        const g = c.createGain(); g.gain.value = 0.15;
        src.connect(f); f.connect(g); g.connect(c.destination); src.start();
        tone(220, 0.06, 'triangle', 0.05, 0.02);
      },
      flip() {
        const c = ensure();
        if (c) {
          const len = Math.floor(c.sampleRate * 0.055);
          const buf = c.createBuffer(1, len, c.sampleRate);
          const d = buf.getChannelData(0);
          for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
          const src = c.createBufferSource(); src.buffer = buf;
          const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1600;
          const g = c.createGain(); g.gain.value = 0.065;
          src.connect(f); f.connect(g); g.connect(c.destination); src.start();
        }
        tone(460, 0.045, 'triangle', 0.045);
      },
      pageTurn() {
        const c = ensure();
        if (!c) return;
        const len = Math.floor(c.sampleRate * 0.14);
        const buf = c.createBuffer(1, len, c.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          const env = Math.sin(Math.PI * t) * (1 - t * 0.45);
          d[i] = (Math.random() * 2 - 1) * env;
        }
        const src = c.createBufferSource(); src.buffer = buf;
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1;
        f.frequency.setValueAtTime(680, c.currentTime);
        f.frequency.exponentialRampToValueAtTime(1950, c.currentTime + 0.13);
        const g = c.createGain(); g.gain.value = 0.11;
        src.connect(f); f.connect(g); g.connect(c.destination); src.start();
        tone(310, 0.04, 'sine', 0.035, 0.01);
      },
      heartbeat(intensity = 1) {
        const c = ensure(); if (!c) return;
        const lv = Math.max(0.6, Math.min(1.6, Number(intensity) || 1));
        const thump = (delay, startHz, endHz, vol) => {
          const t = c.currentTime + delay;
          const o = c.createOscillator();
          const g = c.createGain();
          o.type = 'sine';
          o.frequency.setValueAtTime(startHz, t);
          o.frequency.exponentialRampToValueAtTime(endHz, t + 0.11);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(vol * lv, t + 0.018);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
          o.connect(g); g.connect(c.destination);
          o.start(t); o.stop(t + 0.16);
        };
        thump(0, 74, 36, 0.16);
        thump(0.155, 64, 34, 0.12);
      },
      cash() { tone(880, 0.09, 'sine', 0.06, 0); tone(1320, 0.14, 'sine', 0.06, 0.07); },
      crack() {
        const c = ensure(); if (!c) return;
        const len = Math.floor(c.sampleRate * 0.12);
        const buf = c.createBuffer(1, len, c.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
        const src = c.createBufferSource(); src.buffer = buf;
        const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2600;
        const g = c.createGain(); g.gain.value = 0.18;
        src.connect(f); f.connect(g); g.connect(c.destination); src.start();
        tone(320, 0.07, 'sawtooth', 0.05, 0.02);
      },
      drama() {
        [261.6, 329.6, 392.0, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.42, 'triangle', 0.085, i * 0.085));
      },
      bigHit() {
        triggerHitFlash('special', BIG_HIT_USD);
        [523, 659, 784, 1047, 1318].forEach((f, i) => tone(f, 0.28, 'triangle', 0.09, i * 0.065));
      },
      hit(tier, price) {
        triggerHitFlash(tier, price);
        if (tier === 'special' || price >= BIG_HIT_USD) {
          [523, 659, 784, 1047, 1318].forEach((f, i) => tone(f, 0.28, 'triangle', 0.09, i * 0.065));
        } else if (tier === 'ultra' || tier === 'illustration') {
          [440, 554, 659, 880].forEach((f, i) => tone(f, 0.2, 'triangle', 0.07, i * 0.055));
        } else if (tier === 'holo' || tier === 'double') {
          tone(660, 0.14, 'sine', 0.06);
        }
      },
    };
  })();

  // ---------------- confetti & screen shake ----------------
  const Confetti = (() => {
    const canvas = $('#confettiCanvas');
    const ctx = canvas.getContext('2d');
    let parts = [];
    let raf = null;
    const COLORS = ['#ffcb05', '#35d07f', '#ff6fd8', '#59d4ff', '#ee3b3b', '#ffffff'];
    function resize() { canvas.width = window.innerWidth; canvas.height = window.innerHeight; }
    window.addEventListener('resize', resize); resize();

    function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      parts = parts.filter((p) => p.life > 0);
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.vy += 0.26; p.rot += p.vr; p.life -= 1;
        ctx.save();
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = Math.min(1, p.life / 25);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (parts.length) raf = requestAnimationFrame(tick);
      else { raf = null; ctx.clearRect(0, 0, canvas.width, canvas.height); }
    }
    return {
      burst(count = 75) {
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight * 0.36;
        for (let i = 0; i < count; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 4 + Math.random() * 11;
          parts.push({
            x: cx, y: cy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 4,
            w: 6 + Math.random() * 6, h: 4 + Math.random() * 5,
            rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
            color: COLORS[i % COLORS.length], life: 60 + Math.random() * 45,
          });
        }
        if (!raf) raf = requestAnimationFrame(tick);
      },
      shake() {
        document.body.classList.remove('shake-screen');
        void document.body.offsetWidth;
        document.body.classList.add('shake-screen');
      },
    };
  })();

  // ---------------- image loading helpers ----------------
  function loadImage(src) {
    return new Promise((res) => { const im = new Image(); im.onload = () => res(true); im.onerror = () => res(false); im.src = src; });
  }
  async function preloadAll(srcs, concurrency = 4) {
    const queue = [...new Set(srcs.filter(Boolean))];
    const worker = async () => {
      while (queue.length) {
        const src = queue.shift();
        if (!(await loadImage(src))) { await sleep(500); await loadImage(src); }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
  function preloadPulls(pulls) {
    return Promise.race([
      preloadAll(pulls.map((p) => hdImg(p.card?.images?.large || p.card?.images?.small, p.card?.images?.small))),
      sleep(4500),
    ]);
  }

  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLImageElement) || !el.getAttribute('src')) return;
    const rawSrc = el.getAttribute('src');
    const baseSrc = rawSrc.split('?')[0];
    // 1. If an upgraded 1024p HD URL (_hires.png / high.webp / _in_1000x1000.jpg) isn't hosted for a promo, seamlessly step down to standard res!
    if (!el.dataset.hdFallback) {
      const down = hdDowngradeMap.get(baseSrc)
        || (/_hires\.png$/i.test(baseSrc) ? baseSrc.replace(/_hires\.png$/i, '.png')
          : /\/high\.webp$/i.test(baseSrc) ? baseSrc.replace(/\/high\.webp$/i, '/low.webp') : '');
      if (down && down !== baseSrc) {
        el.dataset.hdFallback = '1';
        el.src = down;
        return;
      }
    }
    const tcgFb = fallbackImgMap.get(baseSrc);
    if (tcgFb && !el.dataset.tcgFallback && baseSrc !== tcgFb) {
      el.dataset.tcgFallback = '1';
      el.src = tcgFb;
      return;
    }
    if (!el.dataset.retried) {
      el.dataset.retried = '1';
      setTimeout(() => { el.src = rawSrc + (rawSrc.includes('?') ? '&' : '?') + 'r=' + Date.now(); }, 700);
    } else {
      el.style.visibility = 'hidden';
    }
  }, true);

  // ---------------- cloud sync & auth UI ----------------
  function showAuthBanner(text, openTabUrl) {
    $('#authBannerText').textContent = text;
    const link = $('#authOpenTab');
    const copyBtn = $('#authCopyLink');
    if (openTabUrl) {
      link.href = openTabUrl;
      link.classList.remove('hidden');
      if (copyBtn) {
        copyBtn.classList.remove('hidden');
        copyBtn.textContent = '📋 Copy Link';
        copyBtn.onclick = async () => {
          try {
            await navigator.clipboard.writeText(openTabUrl);
            copyBtn.textContent = '✓ Copied! Paste in Safari/Chrome';
            showToast('✓ Link copied! Paste it into Safari or Chrome to sign in.', 'win');
          } catch {
            prompt('Copy this link and open it in Safari or Chrome:', openTabUrl);
          }
        };
      }
    } else {
      link.classList.add('hidden');
      copyBtn?.classList.add('hidden');
    }
    $('#authBanner').classList.remove('hidden');
  }

  function setSyncIndicator(state, detail = '') {
    const dot = $('#cloudSyncDot');
    if (!dot) return;
    if (state === 'saving') {
      dot.textContent = '⏳';
      dot.title = 'Saving pulls to Cloud Profile…';
      dot.style.opacity = '1';
    } else if (state === 'error') {
      dot.textContent = '⚠️';
      dot.title = detail || 'Cloud save retrying — tap to sync now';
      dot.style.opacity = '1';
    } else {
      dot.textContent = '☁️';
      dot.title = detail || 'Cloud Profile synced';
      dot.style.opacity = '.85';
    }
  }

  function renderAuthUI(user) {
    const area = $('#authArea');
    if (user) {
      const pic = user.photoURL ? `<img src="${esc(user.photoURL)}" alt="">` : '';
      area.innerHTML = `<div class="user-chip" title="${esc(user.displayName || 'Trainer')}">${pic}<span>${esc(user.displayName || 'Trainer')}</span><button type="button" id="cloudSyncDot" title="Cloud Profile synced" style="background:none;border:0;padding:0 2px;cursor:pointer;font-size:12px;line-height:1;flex-shrink:0">☁️</button></div><button id="signOutBtn" class="btn ghost xs">Sign out</button>`;
      $('#signOutBtn').onclick = () => window.PokeCloud?.signOut();
      $('#cloudSyncDot').onclick = () => {
        showToast('☁️ Syncing your binder & profile to Cloud…', 'info');
        scheduleCloudSync(true);
      };
      if (!$('#playerName').value && user.displayName) {
        $('#playerName').value = user.displayName.split(' ')[0].slice(0, 20);
      }
    } else {
      S.cloudHydrated = false;
      area.innerHTML = `<button id="signInBtn" class="btn small">Sign in</button>`;
      $('#signInBtn').onclick = doSignIn;
    }
    if ($('#view-leaderboard').classList.contains('active')) renderLeaderboardView();
  }

  async function doSignIn() {
    if (!window.PokeCloud) return;
    try {
      await window.PokeCloud.initPromise;
      await window.PokeCloud.signIn();
      $('#authBanner').classList.add('hidden');
    } catch (e) {
      showAuthBanner(
        e.userMessage || (e.openTabUrl ? 'Google Sign-In popup was blocked or opened inside an in-app preview. Open in Safari or Chrome to sign in!' : (e.message || 'Sign-in failed.')),
        e.openTabUrl
      );
    }
  }

  async function hydrateFromCloud(user) {
    if (!user || !window.PokeCloud) return;
    setSyncIndicator('saving', 'Loading Cloud Profile…');
    try {
      const cloud = await window.PokeCloud.loadCloudState();
      if (!cloud) { S.cloudHydrated = true; setSyncIndicator('synced'); return; }
      const localStats = loadStats();
      const localBinder = load('ppb_binder', {});
      const localBank = getBankroll();
      const localBadges = getBadges();
      const hadLocalSessionEdits = S.localMutatedBeforeHydrate || S.dirtyBinder.size > 0 || S.deletedBinder.size > 0;

      const cpUpdatedMs = cloud.profile?.updatedAt?.toMillis?.() || 0;
      const isStalePreSeasonCloud = cpUpdatedMs > 0 && cpUpdatedMs < SEASON_EPOCH_TS;
      if (isStalePreSeasonCloud) {
        for (const k of Object.keys(cloud.binder || {})) S.deletedBinder.add(String(k));
        cloud.profile = null;
        cloud.binder = {};
      }

      if (cloud.profile) {
        const cp = cloud.profile;
        const cStats = cp.stats || {};
        // Merge stats safely — NEVER clobber packs/pulls opened locally while cloud was loading!
        const cloudMoreProgress = !hadLocalSessionEdits && (
          (cStats.battles || 0) > (localStats.battles || 0)
          || ((cStats.battles || 0) === (localStats.battles || 0) && (cStats.packs || 0) >= (localStats.packs || 0))
        );
        if (cloudMoreProgress) {
          const merged = {
            ...localStats,
            battles: Math.max(cStats.battles || 0, localStats.battles || 0),
            wins: Math.max(cStats.wins || 0, localStats.wins || 0),
            losses: Math.max(cStats.losses || 0, localStats.losses || 0),
            ties: Math.max(cStats.ties || 0, localStats.ties || 0),
            spent: Math.max(cStats.spent || 0, localStats.spent || 0),
            pulledValue: Math.max(cStats.pulledValue || 0, localStats.pulledValue || 0),
            wonValue: Math.max(cStats.wonValue || 0, localStats.wonValue || 0),
            expectedValue: Math.max(cStats.expectedValue || 0, localStats.expectedValue || 0),
            packs: Math.max(cStats.packs || 0, localStats.packs || 0),
            streak: cStats.streak || 0,
            bestStreak: Math.max(cStats.bestStreak || 0, localStats.bestStreak || 0),
          };
          if ((cStats.bestPullPrice || 0) > (localStats.bestPull?.price || 0)) {
            merged.bestPull = { name: cStats.bestPullName, price: cStats.bestPullPrice, img: cStats.bestPullImg, set: cStats.bestPullSet, rarity: cStats.bestPullRarity };
          }
          save('ppb_stats', merged);
          if (typeof cp.bankroll === 'number') save('ppb_bankroll', cp.bankroll);
        } else {
          // Local session has newer activity: keep higher stats & keep local bankroll if mutated this session
          const merged = {
            ...localStats,
            battles: Math.max(cStats.battles || 0, localStats.battles || 0),
            wins: Math.max(cStats.wins || 0, localStats.wins || 0),
            losses: Math.max(cStats.losses || 0, localStats.losses || 0),
            ties: Math.max(cStats.ties || 0, localStats.ties || 0),
            packs: Math.max(cStats.packs || 0, localStats.packs || 0),
            bestStreak: Math.max(cStats.bestStreak || 0, localStats.bestStreak || 0),
          };
          if ((cStats.bestPullPrice || 0) > (localStats.bestPull?.price || 0)) {
            merged.bestPull = { name: cStats.bestPullName, price: cStats.bestPullPrice, img: cStats.bestPullImg, set: cStats.bestPullSet, rarity: cStats.bestPullRarity };
          }
          save('ppb_stats', merged);
          if (!hadLocalSessionEdits) {
            save('ppb_bankroll', Math.max(localBank, Number(cp.bankroll) || 0));
          }
        }
        const mergedBadges = [...new Set([...localBadges, ...(cp.badges || [])])];
        save('ppb_badges', mergedBadges);

        // Merge binder WITHOUT ever losing locally pulled or unsynced cards!
        const mergedBinder = {};
        for (const [k, cv] of Object.entries(cloud.binder || {})) {
          if (S.deletedBinder.has(k)) continue; // respect local delete pending cloud sync
          mergedBinder[k] = cv;
        }
        for (const [k, lv] of Object.entries(localBinder)) {
          const cv = mergedBinder[k];
          if (!cv) {
            mergedBinder[k] = lv;
            markBinderDirty(k);
          } else if (S.dirtyBinder.has(k)) {
            // Local unsynced pull/edit ALWAYS wins over stale cloud snapshot!
            mergedBinder[k] = { ...cv, ...lv, qty: Math.max(lv.qty || 1, cv.qty || 1) };
            markBinderDirty(k);
          } else if ((lv.last || 0) > (cv.last || 0) || (lv.qty || 1) > (cv.qty || 1)) {
            mergedBinder[k] = { ...cv, ...lv, qty: Math.max(lv.qty || 1, cv.qty || 1) };
            markBinderDirty(k);
          }
        }
        save('ppb_binder', mergedBinder);
        syncMispricedGrailsInBinder(true);
        persistSyncQueue();
        updateBinderBadge();
        renderBankroll();
        if ($('#view-binder').classList.contains('active')) renderBinder();
        if ($('#view-ladder').classList.contains('active')) renderLadder();
        if ($('#view-leaderboard')?.classList.contains('active') && !$('#view-stats')?.classList.contains('hidden')) renderStats();
      } else {
        // First time syncing this account: upload entire local binder + profile.
        syncMispricedGrailsInBinder(true);
        Object.keys(localBinder).forEach((k) => markBinderDirty(k));
        persistSyncQueue();
      }
      S.cloudHydrated = true;
      S.localMutatedBeforeHydrate = false;
      scheduleCloudSync(true);
    } catch (e) {
      S.cloudHydrated = true;
      console.warn('Cloud load error:', e);
      setSyncIndicator('error', 'Cloud load failed — tap to retry');
    }
  }

  function syncMispricedGrailsInBinder(silentIfNone = true) {
    const floors = P.VINTAGE_GRAIL_PRICE_FLOORS;
    if (!floors) return 0;
    const binder = load('ppb_binder', {});
    let updatedCount = 0;
    const upgradedNames = [];
    for (const [k, e] of Object.entries(binder)) {
      if (!e || typeof e !== 'object') continue;
      const baseId = String(e.cardId || k.replace(/-(?:rev|psa|bgs|cgc|tag).*$/i, '')).toLowerCase();
      const fl = floors[baseId];
      if (!fl) continue;
      const isSlab = (Number(e.grade) || 0) > 0;
      if (!isSlab) {
        if ((Number(e.price) || 0) < fl.price * 0.4) {
          const oldP = Number(e.price) || 0;
          e.price = fl.price;
          e.rarity = fl.rarity;
          e.tier = fl.tier;
          e.source = 'Verified Vintage Market';
          e.last = Date.now();
          markBinderDirty(k);
          updatedCount++;
          upgradedNames.push(`${e.name} (${money(oldP)} → ${money(fl.price)})`);
        }
      } else {
        const curBase = Number(e.basePrice) || 0;
        if (curBase < fl.price * 0.4) {
          const oldP = Number(e.price) || 0;
          const graderId = (e.grader || 'PSA').toUpperCase();
          const era = P.eraOfSet(e.set || '');
          const tiers = (P.GRADERS[graderId] || P.GRADERS.PSA).eras[era] || P.GRADERS.PSA.eras.vintage;
          const row = tiers.find((t) =>
            (e.blackLabel ? !!t.blackLabel : !t.blackLabel)
            && (e.pristine ? !!t.pristine : !t.pristine)
            && String(t.disp) === String(e.disp || e.grade)
          ) || tiers.find((t) => t.grade === Number(e.grade)) || tiers[tiers.length - 1];
          e.basePrice = fl.price;
          e.price = P.calcSlabPrice ? P.calcSlabPrice(fl.price, row) : +(fl.price * (row?.mult || 1)).toFixed(2);
          e.rarity = fl.rarity;
          e.tier = fl.tier;
          e.last = Date.now();
          markBinderDirty(k);
          updatedCount++;
          upgradedNames.push(`${e.name} Slab (${money(oldP)} → ${money(e.price)})`);
        }
      }
    }
    if (updatedCount > 0) {
      save('ppb_binder', binder);
      const st = loadStats();
      for (const e of Object.values(binder)) {
        if (!e || e.grade) continue;
        if (!st.bestPull || (Number(e.price) || 0) > (Number(st.bestPull.price) || 0)) {
          st.bestPull = { name: e.name, price: e.price, set: e.set, rarity: e.rarity, img: e.img };
        }
      }
      save('ppb_stats', st);
      updateBinderBadge();
      recordNetWorthPoint();
      if ($('#view-binder')?.classList.contains('active')) renderBinder();
      if (!silentIfNone) scheduleCloudSync(true);
      showToast(`✨ Updated vintage market price: ${upgradedNames.slice(0, 2).join(', ')}!`, 'win');
    }
    return updatedCount;
  }

  async function flushCloudSyncNow() {
    const user = window.PokeCloud?.getUser();
    if (!user) return;
    if (S.syncInFlight) {
      S.syncQueued = true;
      return;
    }
    S.syncInFlight = true;
    S.syncQueued = false;
    setSyncIndicator('saving');

    // Snapshot dirty/deleted keys + their current mutation version (NEVER clear before commit!)
    const dirtySnap = new Map();
    for (const k of S.dirtyBinder) dirtySnap.set(k, S.keyVer.get(k) || 0);
    const deletedSnap = new Map();
    for (const k of S.deletedBinder) deletedSnap.set(k, S.keyVer.get(k) || 0);
    const binder = load('ppb_binder', {});

    try {
      const curStats = loadStats();
      const showcaseList = buildMyShowcasePayload();
      const statsForSync = { ...curStats };
      if ((!statsForSync.bestPull || !statsForSync.bestPull.name) && showcaseList.length) {
        const topC = showcaseList[0];
        statsForSync.bestPull = {
          name: topC.name || '',
          price: Number(topC.price) || 0,
          img: topC.img || '',
          set: topC.set || '',
          rarity: topC.rarity || '',
        };
      }
      const res = await window.PokeCloud.syncAll({
        displayName: ($('#playerName').value || '').trim() || user.displayName || 'Trainer',
        bankroll: getBankroll(),
        badges: getBadges(),
        stats: statsForSync,
        binder,
        dirtyKeys: new Set(dirtySnap.keys()),
        deletedKeys: new Set(deletedSnap.keys()),
        netWorth: totalNetWorth(),
        luckPct: currentLuckPct(),
        title: getEquippedTitle(),
        trophies: getEarnedTrophiesList(),
        showcase: showcaseList,
      });

      if (typeof registerMyMailDirectory === 'function') registerMyMailDirectory();

      // Only clear keys that ACTUALLY committed AND were not modified again while syncing!
      for (const k of (res?.committedWrites || [])) {
        if ((S.keyVer.get(k) || 0) === dirtySnap.get(k)) S.dirtyBinder.delete(k);
      }
      for (const k of (res?.committedDeletes || [])) {
        if ((S.keyVer.get(k) || 0) === deletedSnap.get(k)) S.deletedBinder.delete(k);
      }
      persistSyncQueue();

      const hasLeftovers = S.dirtyBinder.size > 0 || S.deletedBinder.size > 0 || (res && !res.ok);
      if (hasLeftovers) {
        setSyncIndicator('error', `Retrying cloud save (${S.dirtyBinder.size} pending)…`);
        if (S.syncRetryTimer) clearTimeout(S.syncRetryTimer);
        S.syncRetryTimer = setTimeout(() => {
          S.syncRetryTimer = null;
          S.syncRetryMs = Math.min(30000, Math.round(S.syncRetryMs * 1.8));
          flushCloudSyncNow();
        }, S.syncRetryMs);
      } else {
        S.syncRetryMs = 3000;
        setSyncIndicator('synced');
      }
    } catch (e) {
      console.warn('Cloud sync failed (will retry automatically):', e);
      persistSyncQueue();
      setSyncIndicator('error', 'Offline or busy — will auto-retry cloud save');
      if (S.syncRetryTimer) clearTimeout(S.syncRetryTimer);
      S.syncRetryTimer = setTimeout(() => {
        S.syncRetryTimer = null;
        S.syncRetryMs = Math.min(30000, Math.round(S.syncRetryMs * 1.8));
        flushCloudSyncNow();
      }, S.syncRetryMs);
    } finally {
      S.syncInFlight = false;
      if (S.syncQueued) {
        S.syncQueued = false;
        setTimeout(() => flushCloudSyncNow(), 80);
      }
    }
  }

  function scheduleCloudSync(immediate = false) {
    if (!S.cloudHydrated) S.localMutatedBeforeHydrate = true;
    persistSyncQueue();
    if (!window.PokeCloud?.getUser()) return;
    if (S.syncTimer) clearTimeout(S.syncTimer);
    S.syncTimer = setTimeout(() => {
      S.syncTimer = null;
      flushCloudSyncNow();
    }, immediate ? 80 : 600);
  }

  // ---------------- set loading, Chaos Draft & Top 5 Chases ----------------
  const prepInFlight = new Map();
  async function getPreparedSet(setId) {
    if (S.prepCache.has(setId)) return S.prepCache.get(setId);
    if (prepInFlight.has(setId)) return prepInFlight.get(setId);
    const set = S.sets.find((s) => s.id === setId);
    if (!set) throw new Error(`Set ${setId} not found`);
    const job = (async () => {
      const raw = await api('/api/cards/' + encodeURIComponent(setId));
      if (!raw.length) throw new Error('No cards in set');
      const prep = P.prepareSet(set, raw);
      registerCardFallbacks(prep.cards);
      S.prepCache.set(setId, prep);
      return prep;
    })().finally(() => {
      prepInFlight.delete(setId);
    });
    prepInFlight.set(setId, job);
    return job;
  }

  async function loadSets() {
    const status = $('#setStatus');
    status.innerHTML = '<span class="spinner"></span>Loading sets from the Pokémon TCG API…';
    try {
      const sets = await api('/api/sets');
      S.sets = sets
        .filter((s) => (s.total || 0) >= 20 && !/promo|energies|trainer gallery|galarian gallery|shiny vault|radiant collection|classic collection|trainer kit|mcdonald/i.test(s.name))
        .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''));
      const sel = $('#setSelect');
      const remembered = load('ppb_lastSet', 'sv3pt5');
      const initBattleId = (remembered === 'chaos' || S.sets.some((s) => s.id === remembered)) ? remembered : (S.sets[0]?.id || '');
      const initShopId = S.sets.some((s) => s.id === 'sv3pt5') ? 'sv3pt5' : (S.sets[0]?.id || '');
      S.modes.setId = initShopId;

      refreshAllSetPickers({
        battleVal: initBattleId,
        modeVal: initShopId,
        sealedVal: initShopId,
        cupVal: S.sets.some((s) => s.id === 'sv3pt5') ? 'sv3pt5' : 'chaos',
        partyVal: initShopId,
      });
      sel.disabled = false;
      if ($('#sealedSetSelect')) updateSealedCustomQuote();
      updateEraPassportBadge();
      updateBinderMarketBadges();
      status.textContent = '';
      await selectSet(sel.value);
      renderLadder();
      syncMispricedGrailsInBinder(false);
      setTimeout(prefetchHeldSealedSets, 350);
    } catch (e) {
      status.innerHTML = `Couldn't load sets (${esc(e.message)}). <a href="#" id="retrySets" style="color:var(--yellow)">Retry</a>`;
      $('#retrySets').onclick = (ev) => { ev.preventDefault(); loadSets(); };
    }
  }

  function buildSetSelectOptionsHTML() {
    const groups = new Map();
    const movers = [];
    for (const s of S.sets) {
      if (!groups.has(s.series)) groups.set(s.series, []);
      groups.get(s.series).push(s);
      const sig = setMarketSignal(s);
      if (sig) movers.push({ s, sig });
    }
    // Sort top movers: Dips (cheapest rips) first, then Spikes (highest card sell bonuses)
    movers.sort((a, b) => (b.sig.dipPct - a.sig.dipPct) || (b.sig.boomPct - a.sig.boomPct));
    const moversOpt = movers.length
      ? `<optgroup label="🔥 Live Market Movers (Dip = Cheap Rip · Spike = Sell +%)">${movers.slice(0, 12).map(({ s, sig }) => {
          const lead = sig.dipPct > 0
            ? `📉 -${sig.dipPct}% DIP · ${s.name}`
            : `📈 +${sig.boomPct}% SPIKE · ${s.name}`;
          const extra = (sig.dipPct > 0 && sig.boomPct > 0) ? ` (+${sig.boomPct}% Sell)` : (sig.dipPct > 0 ? ' (Cheap Packs!)' : ' (Cards Sell Higher!)');
          return `<option value="${esc(s.id)}">${esc(lead + extra)}</option>`;
        }).join('')}</optgroup>`
      : '';
    const eraOpts = [...groups].map(([series, list]) =>
      `<optgroup label="${esc(series)}">${list.map((s) => {
        const sig = setMarketSignal(s);
        const yr = (s.releaseDate || '').slice(0, 4);
        return `<option value="${esc(s.id)}">${esc(s.name)} (${yr})${sig ? esc(sig.optSuffix) : ''}</option>`;
      }).join('')}</optgroup>`
    ).join('');
    return moversOpt + eraOpts;
  }

  function refreshAllSetPickers(defaults = {}) {
    if (!S.sets.length) return;
    const chaosOpt = `<optgroup label="Special Draft"><option value="chaos">🎲 Chaos Draft (Random Era Every Pack!)</option></optgroup>`;
    const optsHtml = buildSetSelectOptionsHTML();
    const applySel = (selector, withChaos, fallbackVal) => {
      const el = $(selector);
      if (!el) return;
      const keepVal = defaults[selector] || el.value || fallbackVal;
      el.innerHTML = (withChaos ? chaosOpt : '') + optsHtml;
      if (keepVal && (keepVal === 'chaos' ? withChaos : S.sets.some((s) => s.id === keepVal))) {
        el.value = keepVal;
      } else if (fallbackVal) {
        el.value = fallbackVal;
      }
    };
    applySel('#setSelect', true, defaults.battleVal || S.set?.id || 'sv3pt5');
    applySel('#modeSetSelect', false, defaults.modeVal || S.modes.setId || 'sv3pt5');
    applySel('#sealedSetSelect', false, defaults.sealedVal || 'sv3pt5');
    applySel('#cupSetSelect', true, defaults.cupVal || 'sv3pt5');
    applySel('#partySetSelect', false, defaults.partyVal || 'sv3pt5');

    const sel = $('#setSelect');
    if (sel) {
      renderQuickSetChips('#quickSets', sel.value, true, (id) => { sel.value = id; selectSet(id); });
    }
    renderQuickSetChips('#modeQuickSets', $('#modeSetSelect')?.value || S.modes.setId, false, (id) => {
      const ms = $('#modeSetSelect');
      if (ms) ms.value = id;
      S.modes.setId = id;
      initModesView();
    });
  }

  function renderQuickSetChips(containerSel, activeId, includeBattleOnly, onPick) {
    const el = $(containerSel);
    if (!el) return;
    const baseItems = QUICK_SETS.filter((q) => (includeBattleOnly || !q.battleOnly) && (q.id === 'chaos' || S.sets.some((s) => s.id === q.id)));
    const baseIds = new Set(baseItems.map((q) => q.id));

    // Prepend up to 2 live Dipping sets (Cheap Rip!) and 2 Spiking sets (Cards Worth +%) that aren't already in QUICK_SETS
    const extraMoveChips = [];
    const dipExtras = S.sets.filter((s) => !baseIds.has(s.id) && (setMarketSignal(s)?.dipPct || 0) > 0).slice(0, 2);
    const boomExtras = S.sets.filter((s) => !baseIds.has(s.id) && (setMarketSignal(s)?.boomPct || 0) > 0 && !(setMarketSignal(s)?.dipPct > 0)).slice(0, 2);
    for (const s of [...dipExtras, ...boomExtras]) {
      extraMoveChips.push({ id: s.id, label: esc(s.name), isDynamicMover: true });
    }

    const allChips = [
      ...(includeBattleOnly ? baseItems.filter((q) => q.id === 'chaos') : []),
      ...extraMoveChips,
      ...baseItems.filter((q) => q.id !== 'chaos'),
    ];

    el.innerHTML = allChips.map((q) => {
      const sObj = q.id !== 'chaos' ? S.sets.find((s) => s.id === q.id) : null;
      const sig = sObj ? setMarketSignal(sObj) : null;
      let cls = q.id === activeId ? ' on' : '';
      let badgeHtml = '';
      let tip = sObj ? sObj.name : 'Chaos Draft';
      if (sig?.dipPct > 0) {
        cls += ' qchip-dip';
        badgeHtml = `<span class="qchip-tag dip">📉 -${sig.dipPct}%</span>`;
        tip = `${sObj.name} — ${sig.dipSource}: Packs -${sig.dipPct}% OFF (Cheap to Rip & Battle!)`;
      } else if (sig?.boomPct > 0) {
        cls += ' qchip-boom';
        badgeHtml = `<span class="qchip-tag boom">📈 +${sig.boomPct}%</span>`;
        tip = `${sObj.name} — ${sig.boomSource}: Pulled cards sell for +${sig.boomPct}% more!`;
      }
      return `<button type="button" class="qchip${cls}" data-qid="${esc(q.id)}" title="${esc(tip)}">${q.label}${badgeHtml}</button>`;
    }).join('');
    el.querySelectorAll('.qchip').forEach((btn) => {
      btn.onclick = () => onPick(btn.dataset.qid);
    });
  }

  function syncQuickSetActive(containerSel, activeId) {
    const el = $(containerSel);
    if (!el) return;
    el.querySelectorAll('.qchip').forEach((btn) => btn.classList.toggle('on', btn.dataset.qid === activeId));
  }

  let selectToken = 0;
  async function selectSet(id) {
    const token = ++selectToken;
    save('ppb_lastSet', id);
    syncQuickSetActive('#quickSets', id);
    $('#startBtn').disabled = true;
    $('#setInfo').innerHTML = '';
    $('#chasesWrap').classList.add('hidden');

    if (id === 'chaos') {
      S.cfg.chaos = true;
      S.set = { id: 'chaos', name: 'Chaos Draft', series: 'Multi-Era', images: S.sets.find((s) => s.id === 'sv3pt5')?.images };
      S.prep = null;
      $('#setLogo').src = img(S.set.images?.logo);
      $('#setStatus').innerHTML = '<span class="spinner"></span>Preparing Chaos Draft pool (Base, Evolving Skies, 151, Prismatic, Mega)…';
      try {
        const preps = [];
        for (const cid of P.CHAOS_SET_IDS) {
          if (S.sets.some((s) => s.id === cid)) preps.push(await getPreparedSet(cid));
        }
        if (token !== selectToken) return;
        const avgEv = preps.reduce((a, p) => a + p.ev, 0) / preps.length;
        S.cfg.cost = 18;
        $('#setInfo').innerHTML = `
          <div><div class="k">Pool</div><div class="v">${preps.length} Iconic Sets</div></div>
          <div><div class="k">Era Mix</div><div class="v">1999–2026</div></div>
          <div><div class="k">Avg Expected</div><div class="v">${money(avgEv)}</div></div>`;
        const combinedChases = preps.flatMap((p) => p.topChases.slice(0, 3).map((ch) => ({ ...ch, setName: p.set.name })))
          .sort((a, b) => b.price - a.price).slice(0, 10);
        S.chasesExpanded = false;
        S.lastChases = { chases: combinedChases, dateLabel: 'Multi-Era Top Chases', title: 'Top Chases (Multi-Era Market)' };
        renderBattleChases();
        updateCostReadout();
        $('#setStatus').textContent = '';
        $('#startBtn').disabled = false;
      } catch (e) {
        if (token !== selectToken) return;
        $('#setStatus').textContent = 'Could not load Chaos Draft: ' + e.message;
      }
      return;
    }

    S.cfg.chaos = false;
    const set = S.sets.find((s) => s.id === id);
    if (!set) return;
    S.set = set; S.prep = null;
    $('#setLogo').src = img(set.images?.logo);
    $('#setStatus').innerHTML = '<span class="spinner"></span>Loading cards &amp; TCGplayer prices…';
    try {
      const prep = await getPreparedSet(id);
      if (token !== selectToken) return;
      S.prep = prep;
      S.cfg.cost = effectivePackCost(prep);
      const L = prep.layout;
      const packSize = L.c + L.u + L.rev + L.r;
      const risk = P.setRiskProfile(prep);
      const top1 = prep.topChases?.[0];
      const sig = setMarketSignal(prep);
      const trendHead = sig?.dipPct > 0
        ? `📉 -${sig.dipPct}% Dip Active`
        : sig?.boomPct > 0
          ? `📈 +${sig.boomPct}% Card Spike`
          : 'Top Chase';
      $('#setInfo').innerHTML = `
        <div><div class="k">Cards</div><div class="v">${prep.cards.length}</div></div>
        <div><div class="k">Pack size</div><div class="v">${packSize}</div></div>
        <div><div class="k">${esc(trendHead)}</div><div class="v" style="color:${sig?.dipPct > 0 ? 'var(--win)' : 'var(--yellow)'}">${top1 ? `${money(top1.price)} (${risk.mult}×)` : '—'}</div></div>`;
      const rp = $('#riskPill');
      if (rp) {
        rp.textContent = `${risk.badge} · Up to ${risk.mult}×`;
        rp.className = `pill risk-pill risk-${risk.tier}`;
        rp.classList.remove('hidden');
      }
      const hasPrices = (prep.pricedCount ?? 1) > 0;
      const chases = prep.topChases.slice(0, 10).map((ch) => ({ ...ch, setName: prep.set.name }));
      S.chasesExpanded = false;
      S.lastChases = {
        chases,
        title: hasPrices ? `Top Chases — ${prep.set.name}` : `Top Chases — ${prep.set.name} (Est. Prices)`,
        dateLabel: hasPrices ? (prep.updatedAt ? `TCGplayer ${prep.updatedAt}` : 'TCGplayer Market') : 'Estimated (API prices pending)',
      };
      renderBattleChases();
      updateCostReadout();
      $('#setStatus').textContent = '';
      $('#startBtn').disabled = false;
    } catch (e) {
      if (token !== selectToken) return;
      $('#setStatus').innerHTML = `Couldn't load this set (${esc(e.message)}). <a href="#" id="retrySet" style="color:var(--yellow)">Try again</a>`;
      $('#retrySet').onclick = (ev) => { ev.preventDefault(); selectSet(id); };
    }
  }

  function updateBattleRulesSummary() {
    const el = $('#battleRulesSummary');
    if (!el) return;
    const pks = `${S.cfg.packs} Pack${S.cfg.packs === 1 ? '' : 's'}`;
    const stk = S.cfg.stakes === 'free' ? 'Free Play' : 'Bankroll';
    const rl = S.cfg.rule === 'highest' ? 'Highest Hit' : 'Total Value';
    const flp = S.cfg.mode === 'cpu' && S.cfg.flipMode === 'auto' ? ' · Auto-Flip' : '';
    el.textContent = `${pks} · ${stk} · ${rl}${flp}`;
  }

  function updateCostReadout() {
    const cost = S.cfg.cost || 5;
    const total = S.cfg.stakes === 'free' ? 0 : cost * S.cfg.packs;
    const prep = !S.cfg.chaos ? S.prep : null;
    const sig = prep ? setMarketSignal(prep) : null;
    const baseCost = prep?.suggestedCost || cost;
    if (sig?.dipPct > 0 && baseCost > cost) {
      $('#packCostReadout').innerHTML = `<s class="mkt-old-p">${money(baseCost)}</s><b style="color:var(--win)">${money(cost)}</b><span class="mkt-inline-pill dip">📉 -${sig.dipPct}% DIP · CHEAP RIP</span>`;
    } else if (sig?.boomPct > 0) {
      $('#packCostReadout').innerHTML = `${money(cost)}<span class="mkt-inline-pill boom">📈 +${sig.boomPct}% SELL SPIKE</span>`;
    } else {
      $('#packCostReadout').textContent = money(cost);
    }
    $('#entryTotalReadout').textContent = S.cfg.stakes === 'free' ? 'Free Play (Practice — cards not kept)' : money(total);
    if (S.cfg.mode === 'cpu' && S.cfg.stakes === 'bankroll' && total > getBankroll()) {
      $('#entryTotalReadout').innerHTML = `<span style="color:#ff7b7b">${money(total)} (need ${money(total - getBankroll())} more — sell binder cards or switch to Free Play)</span>`;
    }
    updateBattleRulesSummary();
  }

  function renderChasesInto({ wrapSel, titleSel, dateSel, toggleSel, gridSel, chases, title, dateLabel, expanded, targetId, onSelect }) {
    const wrap = $(wrapSel);
    if (!chases || !chases.length) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    if (titleSel) $(titleSel).textContent = title || 'Top Chases (TCGplayer Market)';
    if (dateSel) $(dateSel).textContent = dateLabel || '';
    const canExpand = chases.length > 5;
    const btn = $(toggleSel);
    if (btn) {
      btn.classList.toggle('hidden', !canExpand);
      btn.textContent = expanded ? 'Show Top 5' : `Show Top ${Math.min(10, chases.length)}`;
    }
    const visible = expanded ? chases.slice(0, 10) : chases.slice(0, 5);
    const grid = $(gridSel);
    grid.classList.toggle('expanded', !!expanded);
    grid.innerHTML = visible.map((ch, i) => {
      const isTarget = !!targetId && ch.card.id === targetId;
      const rawHc = holoTierClass(ch.price, ch.card.tier, !!ch.reverse, ch.setName || S.set?.name);
      const hc = rawHc.startsWith('art-holo') ? '' : rawHc;
      const wished = isWishlisted(ch.card.id);
      const cls = `chase-card rank-${i + 1}${hc ? ' foil-tilt ' + hc : ''}${onSelect ? ' hunt-pick' : ''}${isTarget ? ' target-on' : ''}`;
      return `
        <div class="${cls}" data-i="${i}">
          <div class="chase-top">
            <span class="chase-rank">#${i + 1}</span>
            ${isTarget ? '<span class="chase-target-tag">🎯 TARGET</span>' : ''}
            <button type="button" class="wish-star ${wished ? 'on' : ''}" data-wish-i="${i}" style="position:static;width:22px;height:22px;font-size:11px;margin-left:auto" title="${wished ? 'Remove from Wishlist' : 'Add to Chase Wishlist'}">${wished ? '★' : '☆'}</button>
          </div>
          <img src="${img(ch.card.images?.small)}" alt="${esc(ch.card.name)}" loading="lazy">
          <div class="cn" title="${esc(ch.card.name)}">#${esc(ch.card.number)} ${esc(ch.card.name)}</div>
          <div class="cp">${money(ch.price)}</div>
          <div class="cr">${esc(ch.card.displayRarity)}</div>
        </div>`;
    }).join('');
    grid.querySelectorAll('[data-wish-i]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const ch = visible[+btn.dataset.wishI];
        if (!ch) return;
        const on = toggleWishlistCard({
          id: ch.card.id,
          name: ch.card.name,
          number: ch.card.number,
          set: ch.setName || S.set?.name || '',
          setId: S.set?.id || '',
          price: ch.price,
          rarity: ch.card.displayRarity || '',
          img: ch.card.images?.small || '',
          large: ch.card.images?.large || ch.card.images?.small || '',
        });
        btn.classList.toggle('on', on);
        btn.textContent = on ? '★' : '☆';
      };
    });
    grid.querySelectorAll('.chase-card').forEach((el) => {
      el.onclick = () => {
        const ch = visible[+el.dataset.i];
        if (!ch) return;
        if (onSelect) { onSelect(ch); return; }
        openZoomCard({
          imgUrl: ch.card.images?.large || ch.card.images?.small,
          name: ch.card.name, number: ch.card.number, rarity: ch.card.displayRarity,
          variant: ch.info.variant, price: ch.price, source: ch.info.source,
          breakdown: ch.info.breakdown, updatedAt: ch.card.updatedAt, tcgUrl: ch.card.tcgUrl,
          setName: ch.setName || S.set?.name,
        });
      };
    });
  }

  function renderBattleChases() {
    if (!S.lastChases) return;
    $('#oddsBtn')?.classList.toggle('hidden', !S.prep || S.cfg.chaos);
    renderChasesInto({
      wrapSel: '#chasesWrap',
      titleSel: '#chasesTitle',
      dateSel: '#priceDate',
      toggleSel: '#chasesToggleBtn',
      gridSel: '#chasesGrid',
      chases: S.lastChases.chases,
      title: S.lastChases.title,
      dateLabel: S.lastChases.dateLabel,
      expanded: S.chasesExpanded,
    });
  }

  function renderModeChases() {
    const prep = S.modes.prep;
    $('#modeOddsBtn')?.classList.toggle('hidden', !prep);
    if (!prep) { $('#modeChasesWrap')?.classList.add('hidden'); return; }
    const isHunt = S.modes.sub === 'hunt';
    const hasPrices = (prep.pricedCount ?? 1) > 0;
    const chases = prep.topChases.slice(0, 10).map((ch) => ({ ...ch, setName: prep.set.name }));
    const dateBase = hasPrices ? (prep.updatedAt ? `Updated ${prep.updatedAt}` : 'TCGplayer Market') : 'Est. Prices';
    renderChasesInto({
      wrapSel: '#modeChasesWrap',
      titleSel: '#modeChasesTitle',
      dateSel: '#modeChasesDate',
      toggleSel: '#modeChasesToggleBtn',
      gridSel: '#modeChasesGrid',
      chases,
      title: isHunt ? `Top Chases — ${prep.set.name} (Tap any card to Hunt)` : `Top Chases — ${prep.set.name}`,
      dateLabel: dateBase,
      expanded: S.modeChasesExpanded,
      targetId: isHunt ? S.modes.hunt?.target?.card?.id : null,
      onSelect: isHunt ? (ch) => {
        $('#huntTargetSelect').value = ch.card.id;
        resetHuntState();
        showToast(`🎯 Hunt target set to ${ch.card.name} (${money(ch.price)})`, 'info');
      } : null,
    });
  }

  // ---------------- Set Odds & Pull Rates Modal ----------------
  function openOddsModal(prep) {
    if (!prep) return;
    const o = P.setOddsSummary(prep);
    if (!o) return;
    $('#oddsTitle').textContent = `📊 ${prep.set.name} — Pull Rates & Odds`;
    $('#oddsSub').textContent = `${prep.cards.length} cards · ${o.packSize} cards/pack · Live TCGplayer Market EV`;
    const stat = (k, v, style = '') => `<div class="stat"><div class="k">${k}</div><div class="v" style="font-size:19px;${style}">${v}</div></div>`;
    const tierColors = {
      special: 'var(--t-special)', illustration: 'var(--t-illustration)', ultra: 'var(--t-ultra)',
      double: 'var(--t-double)', holo: 'var(--t-holo)', rare: 'var(--t-rare)',
    };
    const rows = o.tiers.map((t) => `
      <div class="odds-row">
        <div class="odds-row-top">
          <span style="color:${tierColors[t.tier] || 'var(--text)'}">${esc(t.label)}</span>
          <span><b>1 in ${t.oneIn}</b> packs (${t.pct}%)</span>
        </div>
        <div class="odds-row-sub">
          <span>${t.count} cards in pool</span>
          <span>Avg card value: <b style="color:var(--win)">${money(t.avgPrice)}</b></span>
        </div>
        <div class="odds-bar"><div class="odds-bar-fill" style="width:${Math.max(3, Math.min(100, t.pct))}%;background:${tierColors[t.tier] || 'var(--yellow)'}"></div></div>
      </div>`).join('');

    $('#oddsBody').innerHTML = `
      <div class="odds-summary">
        ${stat('Pack EV / Cost', `${money(o.ev)} / ${money(o.suggestedCost)}`, `color:${o.roiPct >= 95 ? 'var(--win)' : 'var(--text)'}`)}
        ${stat('36-Pack Box EV', `${money(o.boxEv)}`, 'color:var(--win)')}
        ${stat('Box Cost (15% off)', `${money(o.boxCost)} (${o.boxRoiPct}% EV)`)}
        ${stat('God Pack Odds', o.godPackActive ? `1 in ${o.godPackOneIn}` : 'Standard Set', 'color:var(--yellow)')}
      </div>
      ${o.revCount > 0 && o.revStyle ? `<div class="cost-bar" style="margin-bottom:10px;border-color:rgba(145,195,255,.45)">
        <span class="small">${esc(o.revStyle.tag)} <b>2nd-to-Last Slot:</b> ${o.revCount}× guaranteed <b>${esc(o.revStyle.label)}</b> per pack (includes Rare Holos!).</span>
      </div>` : ''}
      ${o.revBonusPct > 0 ? `<div class="cost-bar" style="margin-bottom:10px;border-color:rgba(50,220,134,.4)">
        <span class="small">✨ <b>Double-Hit Packs Active:</b> 2nd Reverse slot has a <b style="color:var(--win)">${o.revBonusPct}%</b> chance for a bonus Illustration Rare!</span>
      </div>` : ''}
      ${o.top1Name ? `<div class="cost-bar" style="margin-bottom:12px">
        <span class="small">👑 <b>#1 Chase:</b> ${esc(o.top1Name)} (<b style="color:var(--win)">${money(o.top1Price)}</b>)</span>
        <span class="pill god-pill">${o.top1OneIn ? `~1 in ${o.top1OneIn.toLocaleString()} packs` : 'Secret Hit'}</span>
      </div>` : ''}
      <div class="odds-table">${rows}</div>`;
    $('#oddsModal').classList.remove('hidden');
  }

  function vibrate(pat) {
    try { navigator.vibrate?.(pat); } catch {}
  }

  function recordHitFeed(pulls, fallbackSetName, opts = {}) {
    if (!pulls || !pulls.length) return;
    const feed = load('ppb_hitfeed', []);
    let changed = false;
    let bestGlobal = null;
    for (const p of pulls) {
      const price = +(Number(p.price) || 0).toFixed(2);
      const isNotableTier = ['ultra', 'illustration', 'special'].includes(p.tier);
      if (price >= 10 || isNotableTier || p.godPack) {
        feed.unshift({
          t: Date.now(),
          name: p.card.name,
          set: p.card.setName || fallbackSetName || '',
          rarity: p.card.rarity || '',
          price,
          img: p.card.images?.small || '',
          large: p.card.images?.large || '',
          tier: p.tier || 'rare',
          godPack: !!p.godPack,
        });
        changed = true;
      }
      const qualifiesLive = price >= 15 || p.godPack || (isNotableTier && price >= 8);
      if (!opts.skipBroadcast && qualifiesLive && (!bestGlobal || price > bestGlobal.price)) {
        bestGlobal = { p, price };
      }
    }
    if (changed) save('ppb_hitfeed', feed.slice(0, 50));
    if (bestGlobal && !opts.skipBroadcast) {
      const { p, price } = bestGlobal;
      broadcastGlobalHit({
        action: 'pulled',
        name: p.card.name,
        set: p.card.setName || fallbackSetName || '',
        rarity: p.card.rarity || '',
        tier: p.tier || 'special',
        price,
        img: p.card.images?.small || '',
        large: p.card.images?.large || p.card.images?.small || '',
        godPack: !!p.godPack,
        badge: p.godPack ? '✨ GOD PACK' : '',
      });
    }
  }

  function recordNetWorthPoint() {
    const hist = load('ppb_nw_hist', []);
    const nw = +totalNetWorth().toFixed(2);
    const last = hist[hist.length - 1];
    if (!last || Math.abs(last.v - nw) >= 0.5) {
      hist.push({ t: Date.now(), v: nw });
      save('ppb_nw_hist', hist.slice(-40));
    }
  }

  // Two-tier holographic shine: ONLY Ultra/Illustration Rares (holo-ultra) and Secret Rares (holo-secret) shine!
  function holoTierClass(_price, tier, isReverse = false, setOrName = '') {
    if (isReverse) return '';
    if (tier === 'special') return 'holo-secret';
    if (tier === 'ultra' || tier === 'illustration') return 'holo-ultra';
    if (tier === 'holo') {
      const setObj = (setOrName && typeof setOrName === 'object')
        ? setOrName
        : (S.sets.find((s) => s.name === setOrName) || (setOrName ? { name: setOrName } : (S.set || {})));
      const style = P.holoStyleOf ? P.holoStyleOf(setObj) : 'modern';
      return `art-holo art-holo-${style}`;
    }
    return '';
  }

  // Ultra-authentic PSA / BGS / CGC / TAG physical sonic-welded acrylic graded slabs (front + optional 3D reverse + UV security watermarks)
  function realSlabHTML({ imgUrl, smallUrl = '', name, set, number, grader = 'PSA', disp = '10', blackLabel = false, pristine = false, tagScore = null, cert = '', subgrades = null, withBack = false }) {
    const g = String(grader || 'PSA').toUpperCase();
    const d = String(disp || '10');
    const certNum = String(cert || '84920144');
    const cardTitle = esc(name || 'Pokémon Card');
    const cardSub = `${esc(set || 'Pokémon TCG')}${number ? ' #' + esc(number) : ''}`;
    const gradeWord = blackLabel ? 'BLACK LABEL' : pristine ? 'PRISTINE' : (d === '10' || d === '9.5') ? 'GEM MT' : d === '9' ? 'MINT' : 'NM-MT';
    const artSrc = esc(hdImg(imgUrl || smallUrl, smallUrl || imgUrl));
    const centeringOverlay = `<div class="zoom-centering-grid hidden" aria-hidden="true"><span class="cg-box cg-outer"></span><span class="cg-box cg-55"></span><span class="cg-box cg-50"></span><span class="cg-cross-h"></span><span class="cg-cross-v"></span><span class="cg-tag">50/50 · 55/45 LOUPE</span></div>`;
    const wellHtml = `<div class="rs-well">
      <span class="rs-rail top"></span><span class="rs-rail bot"></span>
      <span class="rs-tab tl"></span><span class="rs-tab tr"></span><span class="rs-tab bl"></span><span class="rs-tab br"></span>
      <div class="rs-sleeve"><img src="${artSrc}" alt="${cardTitle}">${centeringOverlay}</div>
      <div class="rs-glass-sheen"></div>
    </div>`;
    const uvHtml = `<div class="rs-uv-layer" aria-hidden="true">
      <div class="rs-uv-band">${esc(g)} UV AUTHENTIC · ${esc(g)} ${esc(d)} · CERT #${esc(certNum)}</div>
      <div class="rs-uv-seal"><span>🔦 365nm UV VERIFIED</span><b>${esc(g)} · #${esc(certNum)}</b></div>
      <div class="rs-uv-band bot">OFFICIAL SONIC-WELDED CASE · ${esc(g)} SECURITY</div>
    </div>`;
    const bottomEtch = `<div class="rs-bottom-etch"><span class="rs-etch-left">SONIC-WELDED · #${esc(certNum)}</span><span class="rs-etch-brand">${esc(g === 'BGS' ? 'BECKETT' : g)}</span></div>`;

    let cls = '';
    let labelHtml = '';
    if (g === 'PSA') {
      cls = `rs-psa${d === '10' ? ' rs-gem' : ''}`;
      labelHtml = `<div class="rs-label rs-label-psa">
        <div class="rs-psa-holo-bar"><span>PSA</span><span>AUTHENTIC · LIGHTHOUSE FOIL</span><span>PSA</span></div>
        <div class="rs-psa-body">
          <div class="rs-psa-left">
            <div class="rs-l-sub">${cardSub}</div>
            <div class="rs-l-title">${cardTitle}</div>
            <div class="rs-l-cert"><span class="rs-barcode"></span><span>${esc(certNum)}</span></div>
          </div>
          <div class="rs-psa-mid"><span class="rs-psa-emblem">PSA</span></div>
          <div class="rs-psa-right">
            <div class="rs-grade-txt">${gradeWord}</div>
            <div class="rs-grade-num">${esc(d)}</div>
          </div>
        </div>
      </div>`;
    } else if (g === 'BGS') {
      cls = blackLabel ? 'rs-bgs-bl' : (d === '10' || d === '9.5') ? 'rs-bgs-gold' : 'rs-bgs';
      const s = subgrades || { centering: d, corners: d, edges: d, surface: d };
      labelHtml = `<div class="rs-label rs-label-bgs">
        <div class="rs-bgs-left">
          <div class="rs-bgs-brand">BECKETT GRADING SERVICES</div>
          <div class="rs-l-title">${cardTitle}</div>
          <div class="rs-l-sub">${cardSub} · #${esc(certNum)}</div>
          <div class="rs-bgs-subs">
            <span><b>CENTERING</b> ${esc(s.centering)}</span>
            <span><b>CORNERS</b> ${esc(s.corners)}</span>
            <span><b>EDGES</b> ${esc(s.edges)}</span>
            <span><b>SURFACE</b> ${esc(s.surface)}</span>
          </div>
        </div>
        <div class="rs-bgs-grade">
          <div class="rs-grade-num">${esc(d)}</div>
          <div class="rs-grade-txt">${gradeWord}</div>
        </div>
      </div>`;
    } else if (g === 'CGC') {
      cls = pristine ? 'rs-cgc-pristine' : 'rs-cgc';
      labelHtml = `<div class="rs-label rs-label-cgc">
        <div class="rs-cgc-left">
          <div class="rs-cgc-top"><span class="rs-cgc-logo">CGC</span><span class="rs-cgc-tag">${pristine ? '★ PRISTINE 10 ★' : 'CARDS · CERTIFIED'}</span></div>
          <div class="rs-l-title">${cardTitle}</div>
          <div class="rs-l-sub">${cardSub}</div>
          <div class="rs-l-cert"><span class="rs-barcode"></span><span>${esc(certNum)}</span></div>
        </div>
        <div class="rs-cgc-grade">
          <div class="rs-grade-num">${esc(d)}</div>
          <div class="rs-grade-txt">${gradeWord}</div>
        </div>
      </div>`;
    } else {
      cls = `rs-tag${pristine ? ' rs-tag-pristine' : ''}`;
      const pts = tagScore || (pristine ? 994 : d === '10' ? 968 : 922);
      labelHtml = `<div class="rs-label rs-label-tag">
        <div class="rs-tag-left">
          <div class="rs-tag-top"><span class="rs-tag-logo">TAG</span><span class="rs-tag-dig">DIG ${esc(pts)}/1000</span></div>
          <div class="rs-l-title">${cardTitle}</div>
          <div class="rs-l-sub">${cardSub}</div>
          <div class="rs-l-cert"><span class="rs-qr"></span><span>CERT ${esc(certNum)}</span></div>
        </div>
        <div class="rs-tag-grade">
          <div class="rs-grade-txt">${gradeWord}</div>
          <div class="rs-grade-num">${esc(d)}</div>
        </div>
      </div>`;
    }

    const frontSlab = `<div class="real-slab ${withBack ? '' : 'foil-tilt '}${cls}">
      ${labelHtml}
      ${wellHtml}
      ${bottomEtch}
      ${uvHtml}
    </div>`;

    if (!withBack) return frontSlab;

    const s = subgrades || { centering: d, corners: d, edges: d, surface: d };
    const pts = tagScore || (pristine ? 994 : d === '10' ? 968 : 922);
    const backMetaLine = g === 'BGS'
      ? `QUAD SUBS: C ${esc(s.centering)} · Co ${esc(s.corners)} · E ${esc(s.edges)} · S ${esc(s.surface)}`
      : g === 'TAG'
        ? `1000-PT LASER DIG SCORE: ${esc(pts)} / 1000`
        : `${esc(g)} CERTIFIED · ${gradeWord} ${esc(d)}`;

    const backSlab = `<div class="real-slab real-slab-back ${cls}">
      <div class="rs-back-label">
        <div class="rs-back-holo"><span>${esc(g)}</span><span>OFFICIAL SECURITY HOLOGRAM</span><span>✓ VERIFIED</span></div>
        <div class="rs-back-row">
          <div class="rs-back-qr-box"><span class="rs-qr big"></span></div>
          <div class="rs-back-meta">
            <div class="rs-back-cert">CERT #${esc(certNum)}</div>
            <div class="rs-back-sub">${cardTitle} · ${cardSub}</div>
            <div class="rs-back-sub">${backMetaLine}</div>
          </div>
          <span class="rs-psa-emblem">${esc(g)}</span>
        </div>
      </div>
      <div class="rs-well rs-back-well">
        <span class="rs-tab tl"></span><span class="rs-tab tr"></span><span class="rs-tab bl"></span><span class="rs-tab br"></span>
        <div class="zoom-card-back-art">
          <div class="zcb-ring"><div class="zcb-pokeball"></div></div>
          <span class="zcb-brand">POKÉMON TCG</span>
        </div>
        <div class="rs-glass-sheen"></div>
      </div>
      ${bottomEtch}
      ${uvHtml}
    </div>`;

    return `<div class="zoom-flip-stage foil-tilt" id="zoomFlipStage">
      <div class="zoom-flip-inner">
        <div class="zoom-flip-face front">${frontSlab}</div>
        <div class="zoom-flip-face back">${backSlab}</div>
      </div>
    </div>`;
  }

  function compactSlabHeaderHTML(sm, entry = null) {
    if (!sm) return '';
    const g = sm.grader;
    const cls = g === 'PSA' ? (sm.disp === '10' ? 'bsh-psa10' : 'bsh-psa')
      : g === 'BGS' ? (sm.blackLabel ? 'bsh-bgs-bl' : (sm.disp === '10' || sm.disp === '9.5') ? 'bsh-bgs-gold' : 'bsh-bgs')
        : g === 'CGC' ? (sm.pristine ? 'bsh-cgc-p' : 'bsh-cgc')
          : (sm.pristine ? 'bsh-tag-p' : 'bsh-tag');
    const certShort = String(entry?.cert || sm.cert || '84920144').slice(-8);
    const gradeWord = sm.blackLabel ? 'BLACK LBL' : sm.pristine ? 'PRISTINE' : (sm.disp === '10' || sm.disp === '9.5') ? 'GEM MT' : sm.disp === '9' ? 'MINT' : 'NM-MT';
    const titleTxt = esc((entry?.name || g + ' Certified').slice(0, 22));
    if (g === 'PSA') {
      return `<div class="bcard-slab-head ${cls}">
        <div class="bsh-psa-strip"><span>PSA</span><span>AUTHENTIC</span></div>
        <div class="bsh-main">
          <div class="bsh-left">
            <span class="bsh-title">${titleTxt}</span>
            <span class="bsh-cert"><i class="bsh-bar"></i>#${esc(certShort)}</span>
          </div>
          <span class="bsh-psa-shield">PSA</span>
          <div class="bsh-grade-col"><span class="bsh-gw">${gradeWord}</span><span class="bsh-gn">${esc(sm.disp)}</span></div>
        </div>
      </div>`;
    }
    if (g === 'BGS') {
      const s = entry?.subgrades || { centering: sm.disp, corners: sm.disp, edges: sm.disp, surface: sm.disp };
      return `<div class="bcard-slab-head ${cls}">
        <div class="bsh-main">
          <div class="bsh-left">
            <span class="bsh-brand">BECKETT</span>
            <span class="bsh-bgs-quad"><b>C</b>${esc(s.centering)} <b>O</b>${esc(s.corners)} <b>E</b>${esc(s.edges)} <b>S</b>${esc(s.surface)}</span>
          </div>
          <div class="bsh-bgs-box"><span class="bsh-gn">${esc(sm.disp)}</span><span class="bsh-gw">${sm.blackLabel ? 'BL' : gradeWord}</span></div>
        </div>
      </div>`;
    }
    if (g === 'CGC') {
      return `<div class="bcard-slab-head ${cls}">
        <div class="bsh-main">
          <div class="bsh-left">
            <span class="bsh-cgc-row"><b class="bsh-cgc-pill">CGC</b><span>${sm.pristine ? 'PRISTINE' : 'CERTIFIED'}</span></span>
            <span class="bsh-cert"><i class="bsh-bar"></i>#${esc(certShort)}</span>
          </div>
          <div class="bsh-cgc-box"><span class="bsh-gn">${esc(sm.disp)}</span></div>
        </div>
      </div>`;
    }
    const pts = sm.tagScore || entry?.tagScore || (sm.pristine ? 994 : sm.disp === '10' ? 968 : 922);
    return `<div class="bcard-slab-head ${cls}">
      <div class="bsh-main">
        <div class="bsh-left">
          <span class="bsh-tag-row"><b>TAG</b><span class="bsh-dig">${esc(pts)}</span></span>
          <span class="bsh-cert"><i class="bsh-qr"></i>#${esc(certShort.slice(-6))}</span>
        </div>
        <div class="bsh-grade-col"><span class="bsh-gw">${gradeWord}</span><span class="bsh-gn">${esc(sm.disp)}</span></div>
      </div>
    </div>`;
  }

  // ---------------- Dramatic $50+ Hit Slow-Roll ----------------
  function triggerDramaReveal() {
    vibrate([45, 30, 90]);
    const ov = $('#dramaOverlay');
    if (!ov) return;
    ov.classList.remove('hidden');
    ov.style.animation = 'none';
    void ov.offsetWidth;
    ov.style.animation = '';
    SFX.drama();
    Confetti.burst(150);
    Confetti.shake();
    setTimeout(() => ov.classList.add('hidden'), 1180);
  }

  // ---------------- card markup & tactile gestures (NO accidental zoom popups!) ----------------
  const ERA_FOIL_LABELS = {
    vintage: 'WOTC VINTAGE FOIL',
    mid: 'CLASSIC HOLO FOIL',
    swsh: 'SWSH CHROME FOIL',
    sv: 'TERA PRISMATIC FOIL',
    mega: 'MEGA EVOLUTION FOIL',
    chaos: 'CHAOS MULTI-ERA FOIL',
  };

  function packWrapperHTML(logo, rippable, label, theme = 'sv', packArt = null, setId = '', variantIdx = 0) {
    const themeCls = `pack-${theme || 'sv'}`;
    const eraTag = ERA_FOIL_LABELS[theme] || 'BOOSTER PACK';
    const artBg = packArt?.img
      ? `<img class="pack-art-bg" src="${img(packArt.img)}" alt=""><div class="pack-art-vignette"></div>`
      : '';
    const artName = packArt?.name ? `${packArt.name} Art · ` : '';
    const realUrl = (setId && P.realPackArtUrl) ? P.realPackArtUrl(setId, variantIdx) : '';
    if (realUrl) {
      const fbInner = `<div class="pack-real-fallback">${artBg}<img class="pack-art-logo" src="${logo}" alt=""><span class="pack-era-tag">${eraTag}</span><span class="pack-art-footer">${esc(artName)}10 Game Cards</span></div>`;
      if (!rippable) {
        return `<div class="pack ${themeCls} has-real-art">
          <img class="pack-real-photo" src="${esc(img(realUrl))}" alt="Official Booster Pack" onerror="this.closest('.pack')?.classList.add('pack-fallback-active')">
          <div class="pack-foil-sheen"></div>
          ${fbInner}
          <span class="rip-cue">${esc(label || 'Sealed pack')}</span>
        </div>`;
      }
      return `<div class="pack ${themeCls} has-real-art rippable">
        <img class="pack-real-photo" src="${esc(img(realUrl))}" alt="Official Booster Pack" onerror="this.closest('.pack')?.classList.add('pack-fallback-active')">
        <div class="pack-foil-sheen"></div>
        <div class="tear-strip"><div class="tear-progress"></div><span>✂ CLICK OR SWIPE TO TEAR</span></div>
        ${fbInner}
        <span class="rip-cue">Click or drag seal to rip</span>
      </div>`;
    }
    if (!rippable) {
      return `<div class="pack ${themeCls}">${artBg}<img class="pack-art-logo" src="${logo}" alt=""><span class="pack-era-tag">${eraTag}</span><span class="rip-cue">${esc(label || 'Sealed pack')}</span><span class="pack-art-footer">${esc(artName)}10 Game Cards</span></div>`;
    }
    return `<div class="pack ${themeCls} rippable">
      ${artBg}
      <div class="tear-strip"><div class="tear-progress"></div><span>✂ CLICK OR SWIPE TO TEAR</span></div>
      <img class="pack-art-logo" src="${logo}" alt="">
      <span class="pack-era-tag">${eraTag}</span>
      <span class="rip-cue">Click or drag seal to rip</span>
      <span class="pack-art-footer">${esc(artName)}10 Additional Game Cards</span>
    </div>`;
  }

  function resolveRevStyle(pOrEntry, fallbackSetName = '') {
    if (!pOrEntry?.reverse) return null;
    if (pOrEntry.revStyle && pOrEntry.revStyle.id) {
      if (pOrEntry.revStyle.id === 'stamped' && !pOrEntry.revStyle.stampLogo) {
        const setName = pOrEntry.card?.setName || pOrEntry.set || fallbackSetName;
        const found = S.sets.find((s) => s.name === setName);
        if (found?.images?.logo) return { ...pOrEntry.revStyle, stampLogo: found.images.logo };
      }
      return pOrEntry.revStyle;
    }
    const setName = pOrEntry.card?.setName || pOrEntry.set || fallbackSetName;
    const found = S.sets.find((s) => s.name === setName) || { name: setName };
    return P.reverseStyleOf ? P.reverseStyleOf(found) : { id: 'reverse', label: 'Reverse Holo', tag: 'REVERSE', stampLogo: '' };
  }

  function revOverlayHTML(rs) {
    if (!rs) return '';
    const stamp = rs.id === 'stamped' && rs.stampLogo
      ? `<img class="rev-stamp-logo" src="${img(rs.stampLogo)}" alt="${esc(rs.label)}">`
      : '';
    return `<span class="rev rev-${esc(rs.id)}">${esc(rs.tag || 'REVERSE')}</span>${stamp}`;
  }

  function getOwnedCardIdSet() {
    const binder = load('ppb_binder', {});
    const owned = new Set();
    for (const e of Object.values(binder)) {
      if (!e) continue;
      const cid = e.cardId || String(e.id || '').split('-')[0];
      if (cid) owned.add(cid);
    }
    return owned;
  }

  function markNewPulls(pulls, extraSeenSet = null) {
    if (!Array.isArray(pulls) || !pulls.length) return 0;
    const owned = getOwnedCardIdSet();
    let newCount = 0;
    for (const p of pulls) {
      const cid = p?.card?.id;
      if (!cid) continue;
      if (p.isNew === true) {
        newCount++;
        if (extraSeenSet) extraSeenSet.add(cid);
        owned.add(cid);
        continue;
      }
      if (!owned.has(cid) && (!extraSeenSet || !extraSeenSet.has(cid))) {
        p.isNew = true;
        newCount++;
        owned.add(cid);
        if (extraSeenSet) extraSeenSet.add(cid);
      } else if (p.isNew == null) {
        p.isNew = false;
      }
    }
    return newCount;
  }

  function newBadgeHTML(p) {
    return p?.isNew ? '<span class="new-badge" title="New card for your Master Set!">✨ NEW</span>' : '';
  }

  function cardHTML(p, i) {
    const hidden = !!p.hidden;
    const isRare = !!p.rareSlot;
    const flipped = !!p.flipped;
    const tierCls = hidden ? '' : `t-${p.tier}`;
    const holoCls = (!hidden && flipped) ? holoTierClass(p.price, p.tier, !!p.reverse, p.card?.setName) : '';
    const rs = (!hidden && p.reverse) ? resolveRevStyle(p) : null;
    const revCls = (flipped && rs && !holoCls) ? `foil-tilt rev-foil rev-${esc(rs.id)}` : '';
    const bigCls = (!hidden && flipped && p.price >= BIG_HIT_USD) ? 'big-hit' : '';
    const isHotFinal = !hidden && isRare && (p.price >= 10 || ['ultra', 'illustration', 'special'].includes(p.tier));
    const suspenseTier = (!hidden && isRare && !flipped)
      ? ((p.price >= 200) ? 'prismatic' : (p.price >= 50 || p.tier === 'special') ? 'gold' : '')
      : '';
    const suspenseCls = suspenseTier ? `peel-suspense-${suspenseTier}` : '';
    const cardSrc = !hidden ? hdImg(p.card?.images?.large || p.card?.images?.small, p.card?.images?.small) : '';
    const peelUnder = (!hidden && isRare && !flipped)
      ? `<div class="peel-front"><div class="peel-rim"></div>${suspenseTier ? `<div class="peel-heat-pill">${suspenseTier === 'prismatic' ? '🌈 MEGA GRAIL AURA…' : '✨ GOLD BORDER HEAT…'}</div>` : ''}<img src="${cardSrc}" alt=""></div>`
      : '';
    return `<div class="card ${tierCls} ${isRare ? 'rare-slot' : ''} ${isHotFinal ? 'final-hit-aura' : ''} ${suspenseCls} ${flipped ? 'flipped' : ''} ${bigCls}" data-i="${i}"${suspenseTier ? ` data-suspense="${suspenseTier}"` : ''}>
      <div class="inner">
        ${peelUnder}
        <div class="face back">${isRare ? '<span class="hit-badge">★ FINAL HIT · SLIDE TO PEEL</span>' : ''}</div>
        <div class="face front ${holoCls ? 'foil-tilt ' + holoCls : revCls}">
          ${hidden ? '' : `${revOverlayHTML(rs)}${newBadgeHTML(p)}<div class="fallback"><b>${esc(p.card.name)}</b><span>${esc(p.card.rarity || '')}</span></div><img class="cimg" src="${cardSrc}" alt="${esc(p.card.name)}" loading="eager">`}
        </div>
      </div>
      <div class="tag">${hidden ? '&nbsp;' : `<div class="tag-top"><span>${money(p.price)}</span><button class="inspect-btn" data-inspect="${i}" title="Inspect card &amp; TCGplayer price">🔍</button></div><span class="r">${esc(p.card.rarity || '—')}</span>`}</div>
    </div>`;
  }

  function onSlowPeelProgress(pc, pct) {
    if (!pc?.el) return;
    const susp = pc.el.dataset.suspense || '';
    if (!susp) return;
    const isPrism = susp === 'prismatic';
    const marks = isPrism ? [7, 24, 42, 58] : [10, 32, 54];
    const stage = pc.beatStage || 0;
    if (stage < marks.length && pct >= marks[stage]) {
      pc.beatStage = stage + 1;
      SFX.heartbeat(isPrism ? (1.1 + stage * 0.12) : (0.9 + stage * 0.1));
      vibrate(isPrism ? [16, 45, 22] : [12, 40, 14]);
      pc.el.classList.remove('peel-thump');
      void pc.el.offsetWidth;
      pc.el.classList.add('peel-thump');
    }
  }

  function applyCardRevealDOM(el, p, i) {
    if (!el || !p || p.hidden) return;
    el.classList.remove('peeking', 'peeling-slow');
    el.style.removeProperty('--peel');
    el.querySelector('.peel-front')?.remove();
    el.classList.add(`t-${p.tier}`, 'flipped');
    const front = el.querySelector('.front');
    const rs = p.reverse ? resolveRevStyle(p) : null;
    const cardSrc = hdImg(p.card?.images?.large || p.card?.images?.small, p.card?.images?.small);
    if (front && !front.querySelector('img.cimg')) {
      front.innerHTML = `${revOverlayHTML(rs)}${newBadgeHTML(p)}<div class="fallback"><b>${esc(p.card.name)}</b><span>${esc(p.card.rarity || '')}</span></div><img class="cimg" src="${cardSrc}" alt="${esc(p.card.name)}" loading="eager">`;
    } else if (front && p.isNew && !front.querySelector('.new-badge')) {
      front.insertAdjacentHTML('afterbegin', newBadgeHTML(p));
    }
    const tag = el.querySelector('.tag');
    if (tag) tag.innerHTML = `<div class="tag-top"><span>${money(p.price)}</span><button class="inspect-btn" data-inspect="${i}" title="Inspect card &amp; TCGplayer price">🔍</button></div><span class="r">${esc(p.card.rarity || '—')}</span>`;
    const holoCls = holoTierClass(p.price, p.tier, !!p.reverse, p.card?.setName);
    if (holoCls && front) {
      front.classList.add('foil-tilt', ...holoCls.split(' ').filter(Boolean));
    } else if (rs && front) {
      front.classList.add('foil-tilt', 'rev-foil', `rev-${rs.id}`);
    }
    if (p.price >= BIG_HIT_USD) el.classList.add('big-hit');
  }

  // Tactile gestures:
  // 1) Drag-to-tear across the pack foil seal (or simple tap)
  // 2) Tap or swipe finger/mouse across cards to flip (NEVER opens zoom modal by accident!)
  // 3) Slow Border Peel on the golden ★ FINAL HIT slot: slide down/across to peek at border & art, or tap to flip!
  // 4) Explicit 🔍 button opens the TCGplayer inspect modal.
  function setupGestures() {
    const lane = $('#youCards');
    let swipeFlipping = false;
    let tearState = null; // { packEl, startX, width, torn, moved }
    let peekCard = null;  // { el, idx, startY, startX, h, maxPct, peeled }
    let stackDrag = null; // { el, idx, startX, dx, wasFlipped }

    const startFinalPeel = (cardEl, idx, e) => {
      const rect = cardEl.getBoundingClientRect();
      peekCard = {
        el: cardEl, idx,
        startY: e.clientY, startX: e.clientX,
        h: Math.max(140, rect.height),
        pct: 0, moved: 0,
      };
    };

    lane.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.inspect-btn')) return;

      // 1. Sealed pack drag-to-tear or tap
      const packEl = e.target.closest('.pack.rippable');
      if (packEl) {
        e.preventDefault();
        const rect = packEl.getBoundingClientRect();
        tearState = { packEl, startX: e.clientX, width: Math.max(120, rect.width), torn: false, moved: 0, pct: 0, pointerType: e.pointerType || 'mouse' };
        return;
      }

      // 2. TCG Pocket Stack Pull mode: drag or tap top card to flip & flick off!
      if (S.stackMode && lane.classList.contains('stack-mode')) {
        const topEl = e.target.closest('.card.stack-top');
        if (!topEl) return;
        e.preventDefault();
        const idx = Number(topEl.dataset.i);
        if (!Number.isInteger(idx)) return;
        const wasFlipped = topEl.classList.contains('flipped');
        if (!wasFlipped && topEl.classList.contains('rare-slot')) {
          startFinalPeel(topEl, idx, e);
          return;
        }
        topEl.classList.add('dragging');
        stackDrag = { el: topEl, idx, startX: e.clientX, dx: 0, wasFlipped };
        return;
      }

      // 3. Grid mode: unflipped card
      const cardEl = e.target.closest('.card:not(.flipped)');
      if (!cardEl) return;
      e.preventDefault();
      const idx = Number(cardEl.dataset.i);
      if (!Number.isInteger(idx)) return;

      if (cardEl.classList.contains('rare-slot')) {
        startFinalPeel(cardEl, idx, e);
        return;
      }

      swipeFlipping = true;
      handleManualFlip(idx);
    });

    window.addEventListener('pointermove', (e) => {
      if (tearState && !tearState.torn) {
        const dx = Math.abs(e.clientX - tearState.startX);
        tearState.moved = Math.max(tearState.moved, dx);
        const pct = Math.min(100, (dx / (tearState.width * 0.55)) * 100);
        tearState.pct = Math.max(tearState.pct || 0, pct);
        const bar = tearState.packEl.querySelector('.tear-progress');
        if (bar) bar.style.width = pct + '%';
        if (pct >= 62) {
          tearState.torn = true;
          tearState.packEl.classList.add('torn');
          triggerPackRip();
        }
        return;
      }
      if (peekCard) {
        const dist = Math.max(e.clientY - peekCard.startY, Math.abs(e.clientX - peekCard.startX) * 0.85, 0);
        peekCard.moved = Math.max(peekCard.moved, dist);
        const pct = Math.min(100, (dist / (peekCard.h * 0.72)) * 100);
        peekCard.pct = pct;
        if (pct > 3) {
          peekCard.el.classList.add('peeling-slow');
          peekCard.el.style.setProperty('--peel', pct.toFixed(1) + '%');
          onSlowPeelProgress(peekCard, pct);
        }
        if (pct >= 70) {
          const pc = peekCard;
          peekCard = null;
          pc.el.classList.remove('peeling-slow');
          pc.el.style.removeProperty('--peel');
          handleManualFlip(pc.idx);
        }
        return;
      }
      if (stackDrag) {
        const dx = e.clientX - stackDrag.startX;
        stackDrag.dx = dx;
        stackDrag.el.style.transform = `translateX(${dx}px) rotate(${(dx * 0.065).toFixed(1)}deg) scale(1.05)`;
        return;
      }
      if (swipeFlipping) {
        const target = document.elementFromPoint(e.clientX, e.clientY);
        const cardEl = target?.closest?.('#youCards .card:not(.flipped)');
        if (cardEl) handleManualFlip(Number(cardEl.dataset.i));
      }
    });

    const onPointerEnd = () => {
      if (tearState) {
        const ts = tearState;
        tearState = null;
        if (!ts.torn) {
          if (ts.moved < 32 || (ts.pct || 0) >= 24 || ts.pointerType === 'mouse') {
            ts.packEl.classList.add('torn');
            triggerPackRip();
          } else {
            const bar = ts.packEl.querySelector('.tear-progress');
            if (bar) bar.style.width = '0%';
          }
        }
      }
      if (stackDrag) {
        const sd = stackDrag;
        stackDrag = null;
        sd.el.classList.remove('dragging');
        sd.el.style.transform = '';
        if (sd.wasFlipped) {
          advanceStackCard(sd.idx);
        } else {
          handleManualFlip(sd.idx);
        }
      }
      if (peekCard) {
        const pc = peekCard;
        peekCard = null;
        pc.el.classList.remove('peeling-slow', 'peeking');
        pc.el.style.removeProperty('--peel');
        // Quick tap/click OR dragged past 22% reveals the final hit; gentle tease (<22%) snaps back!
        if (pc.moved < 28 || pc.pct >= 22) {
          handleManualFlip(pc.idx);
        }
      }
      swipeFlipping = false;
    };
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', () => {
      if (peekCard) { peekCard.el.classList.remove('peeling-slow', 'peeking'); peekCard.el.style.removeProperty('--peel'); peekCard = null; }
      if (stackDrag) { stackDrag.el.classList.remove('dragging'); stackDrag.el.style.transform = ''; stackDrag = null; }
      tearState = null;
      swipeFlipping = false;
    });

    // ONLY clicking the explicit 🔍 button inspects a card in the Battle Arena!
    lane.addEventListener('click', (e) => {
      const btn = e.target.closest('.inspect-btn');
      if (!btn) return;
      const pull = getYouPullAt(Number(btn.dataset.inspect));
      if (pull && !pull.hidden) openZoomPull(pull, pull.card.setName || currentSetName());
    });
    $('#cpuCards').addEventListener('click', (e) => {
      const btn = e.target.closest('.inspect-btn');
      if (!btn) return;
      const pull = getOppPullAt(Number(btn.dataset.inspect));
      if (pull && !pull.hidden) openZoomPull(pull, pull.card.setName || currentSetName());
    });
  }

  function currentSetName() { return S.net.room ? (S.net.room.set?.name || '') : (S.battle?.roundSetName || S.set?.name || ''); }
  function getYouPullAt(i) { return S.net.room ? S.net.room.players[S.net.room.youIndex]?.currentPack?.[i] : S.battle?.curYou?.[i]; }
  function getOppPullAt(i) { return S.net.room ? S.net.room.players[S.net.room.youIndex === 0 ? 1 : 0]?.currentPack?.[i] : S.battle?.curCpu?.[i]; }
  function triggerPackRip() { if (S.net.room) onlineRipPack(); else if (S.battle && !S.battle.done) soloRipRound(); }
  function handleManualFlip(i) { if (S.net.room) onlineFlipCards([i]); else if (S.battle && !S.battle.done) soloFlipCard(i); }

  // ---------------- GYM LEADER LADDER & 8-TRAINER KNOCKOUT CUP ----------------
  function renderLadder() {
    const earned = getBadges();
    const gymChips = P.LADDER.map((g) => `
      <span class="badge-chip ${earned.includes(g.id) ? 'earned' : ''}" title="${esc(g.badge)}">${g.emoji} ${esc(g.badge)}</span>
    `);
    const cupChips = P.CUP_TIERS.map((c) => `
      <span class="badge-chip ${earned.includes(c.id) ? 'earned' : ''}" title="${esc(c.name)} Trophy">${c.emoji} ${esc(c.name)}</span>
    `);
    $('#badgeCase').innerHTML = [...gymChips, ...cupChips].join('');

    $('#gymStage').classList.toggle('hidden', S.ladderSub !== 'gym');
    $('#cupStage').classList.toggle('hidden', S.ladderSub !== 'cup');

    const br = getBankroll();
    $('#ladderGrid').innerHTML = P.LADDER.map((g) => {
      const beaten = earned.includes(g.id);
      const canAfford = br >= g.entryFee;
      return `<div class="lcard ${beaten ? 'beaten' : ''}">
        <div class="lcard-top">
          <div class="lcard-avatar">${g.emoji}</div>
          <div>
            <div class="lcard-title">${esc(g.name)} ${beaten ? '<span style="color:var(--win)">✓</span>' : ''}</div>
            <div class="lcard-sub">${esc(g.title)} · ${esc(g.badge)}</div>
          </div>
        </div>
        <div class="muted small">${esc(g.tagline)}</div>
        <div class="lcard-meta">
          <span>📦 ${esc(g.setLabel)}</span>
          <span>🃏 ${g.packs} pack${g.packs > 1 ? 's' : ''}</span>
          <span>🏆 ${g.rule === 'highest' ? 'Highest Hit' : 'Total Value'}</span>
          <span>💵 Entry ${money(g.entryFee)}</span>
        </div>
        <div class="lcard-foot">
          <span class="lcard-reward">Win: +${money(g.reward)} &amp; all cards</span>
          <button class="btn primary small" data-gym="${esc(g.id)}" ${!canAfford ? 'disabled title="Need more bankroll"' : ''}>
            ${beaten ? 'Rematch' : 'Challenge'}
          </button>
        </div>
      </div>`;
    }).join('');

    $('#ladderGrid').querySelectorAll('button[data-gym]').forEach((btn) => {
      btn.onclick = () => startGymBattle(btn.dataset.gym);
    });
    renderCupUI();
  }

  function renderCupUI() {
    const setupEl = $('#cupSetup'), activeEl = $('#cupActive');
    if (!setupEl || !activeEl) return;
    if (!S.cup) {
      setupEl.classList.remove('hidden');
      activeEl.classList.add('hidden');
      const br = getBankroll();
      const earned = getBadges();
      $('#cupTierGrid').innerHTML = P.CUP_TIERS.map((c) => {
        const wonBefore = earned.includes(c.id);
        const canAfford = br >= c.entryFee;
        return `<div class="lcard ${wonBefore ? 'beaten' : ''}">
          <div class="lcard-top">
            <div class="lcard-avatar">${c.emoji}</div>
            <div>
              <div class="lcard-title">${esc(c.name)} ${wonBefore ? '<span style="color:var(--win)">✓</span>' : ''}</div>
              <div class="lcard-sub">8-Trainer Knockout · 3 Rounds</div>
            </div>
          </div>
          <div class="muted small">${esc(c.tagline)}</div>
          <div class="lcard-meta">
            <span>🃏 Rounds: ${c.packsPerRound.join(' → ')} packs</span>
            <span>💵 Entry ${money(c.entryFee)}</span>
          </div>
          <div class="lcard-foot">
            <span class="lcard-reward">Champion: +${money(c.prize)}</span>
            <button class="btn primary small" data-cup="${esc(c.id)}" ${!canAfford ? 'disabled' : ''}>Enter Cup</button>
          </div>
        </div>`;
      }).join('');
      $('#cupTierGrid').querySelectorAll('button[data-cup]').forEach((btn) => {
        btn.onclick = () => enterCup(btn.dataset.cup);
      });
      return;
    }

    setupEl.classList.add('hidden');
    activeEl.classList.remove('hidden');
    const c = S.cup;
    const roundNames = ['Quarterfinals', 'Semifinals', 'Championship Final'];
    const curName = c.status === 'champion' ? '🏆 CUP CHAMPION!' : c.status === 'eliminated' ? 'Eliminated' : roundNames[c.round];
    $('#cupBar').innerHTML = `
      <div>
        <b>${c.tier.emoji} ${esc(c.tier.name)}</b> · ${esc(c.setName)} · <span style="color:var(--yellow)">${curName}</span>
        <div class="muted small">Prize Pool: <b style="color:var(--win)">${money(c.tier.prize)}</b> · Rule: ${c.rule === 'highest' ? 'Highest Hit' : 'Total Value'}</div>
      </div>
      <div class="mode-btns">
        ${c.status === 'active' ? `<button id="playCupMatchBtn" class="btn primary">⚔️ Play ${roundNames[c.round]} (${c.tier.packsPerRound[c.round]} pk)</button>` : ''}
        <button id="exitCupBtn" class="btn ghost">${c.status === 'active' ? 'Forfeit Cup' : 'New Cup'}</button>
      </div>`;
    $('#playCupMatchBtn')?.addEventListener('click', playCupMatch);
    $('#exitCupBtn')?.addEventListener('click', () => { S.cup = null; renderCupUI(); });

    const renderMatch = (m, isActive) => {
      const slot = (p, sc, isWin, isLose) => {
        if (!p) return `<div class="br-slot"><span class="muted">TBD</span></div>`;
        return `<div class="br-slot ${p.isYou ? 'me' : ''} ${isWin ? 'win' : ''} ${isLose ? 'lose' : ''}">
          <span>${p.emoji} ${esc(p.name)}</span>
          ${sc != null ? `<span class="br-sc">${money(sc)}</span>` : ''}
        </div>`;
      };
      return `<div class="br-match ${isActive ? 'active-match' : ''}">
        ${slot(m.a, m.sa, m.winner === 'a', m.winner === 'b')}
        ${slot(m.b, m.sb, m.winner === 'b', m.winner === 'a')}
      </div>`;
    };
    $('#cupBracket').innerHTML = `
      <div class="br-col"><div class="br-col-title">Quarterfinals (${c.tier.packsPerRound[0]} pk)</div>${c.qf.map((m, i) => renderMatch(m, c.status === 'active' && c.round === 0 && i === 0)).join('')}</div>
      <div class="br-col"><div class="br-col-title">Semifinals (${c.tier.packsPerRound[1]} pk)</div>${c.sf.map((m, i) => renderMatch(m, c.status === 'active' && c.round === 1 && i === 0)).join('')}</div>
      <div class="br-col"><div class="br-col-title">Championship Final (${c.tier.packsPerRound[2]} pk)</div>${renderMatch(c.final, c.status === 'active' && c.round === 2)}</div>`;
  }

  function enterCup(tierId) {
    const tier = P.CUP_TIERS.find((t) => t.id === tierId);
    if (!tier) return;
    if (getBankroll() < tier.entryFee) {
      showToast(`Need ${money(tier.entryFee)} bankroll to enter ${tier.name}!`, 'warn');
      return;
    }
    const setId = $('#cupSetSelect')?.value || 'sv3pt5';
    const setName = setId === 'chaos' ? 'Chaos Draft' : (S.sets.find((s) => s.id === setId)?.name || setId);
    addBankroll(-tier.entryFee);
    const rivals = P.CUP_RIVALS.slice().sort(() => Math.random() - 0.5).slice(0, 7);
    const you = { name: ($('#playerName')?.value || '').trim() || 'You', emoji: '⭐', isYou: true };
    S.cup = {
      tier, setId, setName, rule: S.cupRule, round: 0, status: 'active',
      qf: [
        { a: you, b: rivals[0], sa: null, sb: null, winner: null },
        { a: rivals[1], b: rivals[2], sa: null, sb: null, winner: null },
        { a: rivals[3], b: rivals[4], sa: null, sb: null, winner: null },
        { a: rivals[5], b: rivals[6], sa: null, sb: null, winner: null },
      ],
      sf: [
        { a: null, b: null, sa: null, sb: null, winner: null },
        { a: null, b: null, sa: null, sb: null, winner: null },
      ],
      final: { a: null, b: null, sa: null, sb: null, winner: null },
    };
    showToast(`Entered ${tier.name} (${setName})! Good luck!`, 'info');
    renderCupUI();
  }

  async function playCupMatch() {
    const c = S.cup;
    if (!c || c.status !== 'active') return;
    const match = c.round === 0 ? c.qf[0] : c.round === 1 ? c.sf[0] : c.final;
    const opp = match.b;
    const packs = c.tier.packsPerRound[c.round];
    switchTab('battle');
    $('#setStatus').innerHTML = `<span class="spinner"></span>Loading ${esc(c.tier.name)} vs ${esc(opp.name)}…`;
    try {
      const roundPreps = [];
      if (c.setId === 'chaos') {
        const pool = [];
        for (const cid of P.CHAOS_SET_IDS) {
          if (S.sets.some((s) => s.id === cid)) pool.push(await getPreparedSet(cid));
        }
        for (let r = 0; r < packs; r++) roundPreps.push(pool[Math.floor(Math.random() * pool.length)]);
      } else {
        const prep = await getPreparedSet(c.setId);
        for (let r = 0; r < packs; r++) roundPreps.push(prep);
      }
      $('#setStatus').textContent = '';
      launchSoloBattle({
        packs, rule: c.rule, cost: 0, paidEntry: 0,
        oppName: opp.name, roundPreps,
        titleSetName: `${c.tier.name} (${c.setName})`,
        gym: null,
        cupRound: c.round,
      });
    } catch (e) {
      $('#setStatus').textContent = 'Could not load Cup match: ' + e.message;
    }
  }

  function advanceCupRound(won, youScore, oppScore) {
    const c = S.cup;
    if (!c || c.status !== 'active') return { cupPrize: 0, cupChamp: false };
    const simOther = (m, baseEv, packs) => {
      const sA = +(Math.max(1.2, baseEv * packs * (0.45 + Math.random() * 1.45))).toFixed(2);
      const sB = +(Math.max(1.2, baseEv * packs * (0.45 + Math.random() * 1.45))).toFixed(2);
      m.sa = sA; m.sb = sB;
      m.winner = sA >= sB ? 'a' : 'b';
      return m.winner === 'a' ? m.a : m.b;
    };
    const baseEv = Math.max(5, S.battle?.avgEv || 8);
    const packs = c.tier.packsPerRound[c.round];

    if (c.round === 0) {
      c.qf[0].sa = +youScore.toFixed(2);
      c.qf[0].sb = +oppScore.toFixed(2);
      c.qf[0].winner = won ? 'a' : 'b';
      const w0 = won ? c.qf[0].a : c.qf[0].b;
      const w1 = simOther(c.qf[1], baseEv, packs);
      const w2 = simOther(c.qf[2], baseEv, packs);
      const w3 = simOther(c.qf[3], baseEv, packs);
      c.sf[0].a = w0; c.sf[0].b = w1;
      c.sf[1].a = w2; c.sf[1].b = w3;
      if (!won) { c.status = 'eliminated'; renderCupUI(); return { cupPrize: 0, cupChamp: false }; }
      c.round = 1;
      renderCupUI();
      showToast(`Advanced to Semifinals vs ${w1.name}!`, 'win');
      return { cupPrize: 0, cupChamp: false };
    }
    if (c.round === 1) {
      c.sf[0].sa = +youScore.toFixed(2);
      c.sf[0].sb = +oppScore.toFixed(2);
      c.sf[0].winner = won ? 'a' : 'b';
      const w0 = won ? c.sf[0].a : c.sf[0].b;
      const w1 = simOther(c.sf[1], baseEv, packs);
      c.final.a = w0; c.final.b = w1;
      if (!won) { c.status = 'eliminated'; renderCupUI(); return { cupPrize: 0, cupChamp: false }; }
      c.round = 2;
      renderCupUI();
      showToast(`Advanced to the CHAMPIONSHIP FINAL vs ${w1.name}!`, 'win');
      return { cupPrize: 0, cupChamp: false };
    }
    // Championship Final!
    c.final.sa = +youScore.toFixed(2);
    c.final.sb = +oppScore.toFixed(2);
    c.final.winner = won ? 'a' : 'b';
    if (!won) { c.status = 'eliminated'; renderCupUI(); return { cupPrize: 0, cupChamp: false }; }
    c.status = 'champion';
    addBankroll(c.tier.prize);
    addBadge(c.tier.id);
    renderLadder();
    showToast(`🏆 CHAMPION! Won ${c.tier.name} (+${money(c.tier.prize)})!`, 'win');
    return { cupPrize: c.tier.prize, cupChamp: true };
  }

  async function startGymBattle(gymId) {
    const gym = P.LADDER.find((g) => g.id === gymId);
    if (!gym) return;
    if (getBankroll() < gym.entryFee) { showToast('Not enough bankroll! Sell cards in your Binder or claim a stipend.', 'warn'); return; }
    // Switch to Battle tab and preload required set(s)
    switchTab('battle');
    $('#setStatus').innerHTML = `<span class="spinner"></span>Loading ${esc(gym.name)}'s battle…`;
    try {
      const roundPreps = [];
      if (gym.setId === 'chaos') {
        const pool = [];
        for (const cid of P.CHAOS_SET_IDS) {
          if (S.sets.some((s) => s.id === cid)) pool.push(await getPreparedSet(cid));
        }
        for (let r = 0; r < gym.packs; r++) roundPreps.push(pool[Math.floor(Math.random() * pool.length)]);
      } else {
        const prep = await getPreparedSet(gym.setId);
        for (let r = 0; r < gym.packs; r++) roundPreps.push(prep);
      }
      $('#setStatus').textContent = '';
      addBankroll(-gym.entryFee);
      launchSoloBattle({
        packs: gym.packs,
        rule: gym.rule,
        cost: gym.entryFee / gym.packs,
        paidEntry: gym.entryFee,
        oppName: gym.name,
        roundPreps,
        titleSetName: gym.setLabel,
        gym,
      });
    } catch (e) {
      $('#setStatus').textContent = 'Could not start gym battle: ' + e.message;
    }
  }

  // ---------------- SOLO VS CPU BATTLE ----------------
  async function startCustomSoloBattle() {
    const isChaos = S.cfg.chaos;
    if (!isChaos && !S.prep) return;
    const paidEntry = S.cfg.stakes === 'bankroll' ? +(S.cfg.cost * S.cfg.packs).toFixed(2) : 0;
    if (paidEntry > getBankroll()) {
      $('#setStatus').textContent = `Need ${money(paidEntry)} in bankroll! Sell cards in your Binder, pick fewer packs, or switch to Free Play.`;
      return;
    }
    const roundPreps = [];
    if (isChaos) {
      const pool = [];
      for (const cid of P.CHAOS_SET_IDS) {
        if (S.sets.some((s) => s.id === cid)) pool.push(await getPreparedSet(cid));
      }
      for (let r = 0; r < S.cfg.packs; r++) roundPreps.push(pool[Math.floor(Math.random() * pool.length)]);
    } else {
      for (let r = 0; r < S.cfg.packs; r++) roundPreps.push(S.prep);
    }
    if (paidEntry > 0) addBankroll(-paidEntry);
    launchSoloBattle({
      packs: S.cfg.packs,
      rule: S.cfg.rule,
      cost: S.cfg.cost,
      paidEntry,
      isFree: S.cfg.stakes === 'free',
      oppName: 'Rival',
      roundPreps,
      titleSetName: isChaos ? 'Chaos Draft' : S.set.name,
      gym: null,
    });
  }

  function launchSoloBattle({ packs, rule, cost, paidEntry, isFree = false, oppName, roundPreps, titleSetName, gym, cupRound = null }) {
    const avgEv = roundPreps.reduce((a, p) => a + p.ev, 0) / roundPreps.length;
    S.battle = {
      round: 0, packs, rule, cost, paidEntry, isFree: !!isFree, oppName, roundPreps, titleSetName, gym, cupRound, avgEv,
      roundSetName: roundPreps[0].set.name,
      you: { total: 0, best: 0, pulls: [] },
      cpu: { total: 0, best: 0, pulls: [] },
      curYou: null, curCpu: null, flippedYou: new Set(), flippedCpu: new Set(),
      ripped: false, done: false, roundFinished: false,
    };
    S.auto = false;
    $('#setup').classList.add('hidden');
    $('#lobby').classList.add('hidden');
    $('#arena').classList.remove('hidden');
    $('#youNameLabel').textContent = 'You';
    $('#oppNameLabel').textContent = oppName;
    $('#youLaneLabel').textContent = 'Your pack';
    $('#oppLaneLabel').textContent = `${oppName}'s pack`;
    $('#ruleBadge').textContent = rule === 'highest' ? '🏆 Highest Hit Wins' : '💰 Total Value';
    $('#autoBtn').classList.remove('hidden');
    $('#autoBtn').textContent = 'Auto-rip all';
    updateSoloScores();
    showSoloWrappers();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showSoloWrappers() {
    const b = S.battle;
    const prep = b.roundPreps[b.round];
    b.roundSetName = prep.set.name;
    b.curYou = null; b.curCpu = null;
    b.flippedYou = new Set(); b.flippedCpu = new Set();
    b.ripped = false; b.roundFinished = false;
    const logo = img(prep.set.images?.logo);
    const theme = P.packThemeOf(prep.set);
    const arts = P.packArtsOf(prep);
    const youArt = arts.length ? arts[b.round % arts.length] : null;
    const cpuArt = arts.length ? arts[(b.round + 1) % arts.length] : youArt;
    $('#roundLabel').textContent = `Pack ${b.round + 1} / ${b.packs}`;
    $('#arenaLogo').src = logo;
    $('#evLabel').textContent = `${prep.set.name} · Expected ${money(prep.ev)} / pack`;
    $('#youCards').classList.remove('stack-mode');
    $('#youCards').innerHTML = packWrapperHTML(logo, true, null, theme, youArt, prep.set.id, b.round);
    $('#cpuCards').innerHTML = packWrapperHTML(logo, false, `${b.oppName}'s pack`, theme, cpuArt, prep.set.id, b.round + 1);
    $('#youPackVal').textContent = ''; $('#cpuPackVal').textContent = '';
    $('#youProgress').textContent = ''; $('#oppProgress').textContent = '';
    $('#ripBtn').disabled = false; $('#ripBtn').textContent = 'Rip Pack!';
    $('#ripBtn').classList.remove('hidden');
    $('#flipNextBtn').classList.add('hidden');
    $('#flipAllBtn').classList.add('hidden');
    $('#arenaHint').textContent = 'Drag across the top seal (or tap pack) to tear it open!';
  }

  function clearStackTimer() {
    if (S.stackAutoTimer) { clearTimeout(S.stackAutoTimer); S.stackAutoTimer = null; }
  }

  function advanceStackCard(expectedIdx = null) {
    clearStackTimer();
    const container = $('#youCards');
    if (!container) return;
    const cards = [...container.querySelectorAll('.card')];
    if (!cards.length) return;
    if (expectedIdx != null && S.stackCursor !== expectedIdx) return;
    S.stackCursor = Math.min(cards.length, S.stackCursor + 1);
    syncStackClasses();
  }

  function syncStackClasses() {
    const container = $('#youCards');
    if (!container) return;
    const cards = [...container.querySelectorAll('.card')];
    const oldHud = container.querySelector('.stack-hud');
    if (!cards.length) {
      if (oldHud) oldHud.remove();
      container.classList.remove('stack-mode');
      return;
    }
    if (!S.stackMode || S.stackCursor >= cards.length) {
      if (oldHud) oldHud.remove();
      container.classList.remove('stack-mode');
      cards.forEach((c) => c.classList.remove('stack-done', 'stack-top', 'stack-next', 'stack-back', 'stack-far', 'stack-final-suspense'));
      return;
    }
    container.classList.add('stack-mode');
    const cur = Math.max(0, Math.min(cards.length - 1, S.stackCursor));
    const isLast = cur === cards.length - 1;
    const topCard = cards[cur];
    const topFlipped = topCard?.classList.contains('flipped');
    cards.forEach((c, i) => {
      c.classList.remove('stack-done', 'stack-top', 'stack-next', 'stack-back', 'stack-far', 'stack-final-suspense');
      if (i < cur) c.classList.add('stack-done');
      else if (i === cur) {
        c.classList.add('stack-top');
        if (isLast && !topFlipped) c.classList.add('stack-final-suspense');
      } else if (i === cur + 1) c.classList.add('stack-next');
      else if (i === cur + 2) c.classList.add('stack-back');
      else c.classList.add('stack-far');
    });
    let hud = oldHud;
    if (!hud) {
      hud = document.createElement('div');
      hud.className = 'stack-hud';
      container.prepend(hud);
    }
    if (isLast && !topFlipped) {
      hud.innerHTML = `<span class="sh-final">★ FINAL CARD (${cards.length}/${cards.length}) · Hold to peek or tap to reveal!</span>`;
    } else if (topFlipped) {
      hud.innerHTML = `<span>Card ${cur + 1} / ${cards.length} · <b>Tap or swipe card off →</b></span>`;
    } else {
      hud.innerHTML = `<span>Card ${cur + 1} / ${cards.length} · Tap or swipe to pull!</span>`;
    }
  }

  async function soloRipRound() {
    const b = S.battle;
    if (S.busy || !b || b.done) return;
    if (b.ripped && b.roundFinished) { showSoloWrappers(); return; }
    if (b.ripped) return;

    clearStackTimer();
    S.stackCursor = 0;
    S.busy = true;
    $('#ripBtn').disabled = true;
    $('#ripBtn').textContent = 'Opening…';
    SFX.rip();
    vibrate(25);
    if (!b.isFree) recordQuest('packs', 1);
    document.querySelectorAll('.pack').forEach((el) => el.classList.add('shake'));

    const prep = b.roundPreps[b.round];
    const { pulls: you, triggeredHot } = openPackWithPity(prep, b.isFree);
    const cpu = P.openPack(prep);
    if (!b.seenNewIds) b.seenNewIds = new Set();
    markNewPulls(you, b.seenNewIds);
    b.curYou = you; b.curCpu = cpu;
    b.flippedYou = new Set(); b.flippedCpu = new Set();
    b.ripped = true; b.roundFinished = false;

    await Promise.all([preloadPulls([...you, ...cpu]), sleep(340)]);

    $('#youCards').innerHTML = you.map((p, i) => cardHTML(p, i)).join('');
    $('#cpuCards').innerHTML = cpu.map((p, i) => cardHTML(p, i)).join('');
    syncStackClasses();
    $('#youProgress').textContent = `0 / ${you.length} flipped`;
    $('#oppProgress').textContent = `0 / ${cpu.length} flipped`;

    if (you[0]?.godPack) {
      if (!b.isFree) unlockAchievement('god_pack');
      showHitBanner('✨ GOD PACK!! ✨', { card: { name: 'Every single card is a HIT!' }, tier: 'special', price: you.reduce((a, p) => a + p.price, 0) });
      triggerDramaReveal();
    } else if (triggeredHot) {
      showHitBanner('🔥 HOT PACK!!', { card: { name: 'Pity Meter Full — Guaranteed Ultra+ Hit!' }, tier: 'ultra', price: you[you.length - 1]?.price || 0 });
    }

    if (S.cfg.flipMode === 'auto' || S.auto) {
      $('#flipNextBtn').classList.add('hidden');
      $('#flipAllBtn').classList.add('hidden');
      $('#arenaHint').textContent = 'Revealing cards…';
      await soloAutoRevealPack();
    } else {
      S.busy = false;
      $('#ripBtn').classList.add('hidden');
      $('#flipNextBtn').classList.remove('hidden'); $('#flipNextBtn').disabled = false;
      $('#flipAllBtn').classList.remove('hidden'); $('#flipAllBtn').disabled = false;
      $('#arenaHint').textContent = S.stackMode
        ? 'Tap or swipe each card off the stack one-by-one — final card is the ★ HIT!'
        : 'Tap or swipe cards to flip! Hold ★ HIT to peek, or tap 🔍 for TCGplayer price.';
    }
  }

  function soloFlipCard(i, skipOppDelay = false) {
    const b = S.battle;
    if (!b || !b.ripped || !b.curYou || b.flippedYou.has(i) || i < 0 || i >= b.curYou.length) return;
    b.flippedYou.add(i);
    const yp = b.curYou[i];
    applyCardRevealDOM(document.querySelector(`#youCards .card[data-i="${i}"]`), yp, i);

    if (S.stackMode) {
      clearStackTimer();
      S.stackCursor = i;
      syncStackClasses();
      const isLast = i === b.curYou.length - 1;
      const isHit = yp.price >= 3 || ['holo', 'double', 'ultra', 'illustration', 'special'].includes(yp.tier);
      if (skipOppDelay) {
        // Auto-flip / Flip All smoothly advances through stack and fans out at the end
        S.stackCursor = i + 1;
        setTimeout(syncStackClasses, 180);
      } else if (isLast) {
        // Climax reveal on the final card, then fan out to admire the whole pack!
        S.stackAutoTimer = setTimeout(() => advanceStackCard(i), isHit ? 1500 : 950);
      } else if (!isHit) {
        // Bulk common/uncommon glides off smoothly so ripping feels snappy like TCG Pocket!
        S.stackAutoTimer = setTimeout(() => advanceStackCard(i), 620);
      } else {
        // Hit card pauses in your hand so you can tilt & admire the holo, then tap/swipe off!
        $('#arenaHint').textContent = '✨ Nice pull! Tilt to see the holo, then tap or swipe card off →';
      }
    }

    b.you.total += yp.price;
    if (yp.price > b.you.best) b.you.best = yp.price;
    if (!b.isFree && yp.price >= 10) recordQuest('hit10', 1);
    SFX.flip();
    if (yp.price >= 50 || yp.tier === 'special') {
      showHitBanner('🔥 MASSIVE HIT!!', yp);
      triggerDramaReveal();
    } else {
      SFX.hit(yp.tier, yp.price);
      if (isBigHit(yp)) {
        showHitBanner('You pulled', yp);
        if (yp.price >= BIG_HIT_USD) { Confetti.burst(85); Confetti.shake(); }
      }
    }
    updateSoloPackVals();
    updateSoloScores();

    const flipCpu = () => {
      if (!S.battle || S.battle !== b || !b.curCpu || b.flippedCpu.has(i)) return;
      b.flippedCpu.add(i);
      const cp = b.curCpu[i];
      if (cp) {
        applyCardRevealDOM(document.querySelector(`#cpuCards .card[data-i="${i}"]`), cp, i);
        b.cpu.total += cp.price;
        if (cp.price > b.cpu.best) b.cpu.best = cp.price;
        if (isBigHit(cp)) showHitBanner(`${b.oppName} pulled`, cp);
      }
      updateSoloPackVals();
      updateSoloScores();
      checkSoloRoundComplete();
    };
    if (skipOppDelay) flipCpu();
    else setTimeout(flipCpu, 150);
  }

  async function soloFlipRemaining() {
    const b = S.battle;
    if (!b || !b.ripped || b.roundFinished || S.busy) return;
    clearStackTimer();
    S.busy = true;
    $('#flipNextBtn').disabled = true; $('#flipAllBtn').disabled = true;
    const remaining = b.curYou.map((_, i) => i).filter((i) => !b.flippedYou.has(i));
    for (let k = 0; k < remaining.length; k++) {
      const idx = remaining[k];
      if (idx === b.curYou.length - 1 && remaining.length > 1) await sleep(260);
      soloFlipCard(idx, true);
      if (k < remaining.length - 1) await sleep(70);
    }
    S.stackCursor = b.curYou.length;
    syncStackClasses();
    S.busy = false;
  }

  async function soloAutoRevealPack() {
    const b = S.battle;
    const sp = SPEEDS[S.cfg.speed];
    clearStackTimer();
    for (let i = 0; i < b.curYou.length; i++) {
      if (!S.battle || S.battle !== b) { S.busy = false; return; }
      const last = i === b.curYou.length - 1;
      if (last) await sleep(sp.rare);
      soloFlipCard(i, true);
      if (!last) await sleep(sp.card);
    }
    S.stackCursor = b.curYou.length;
    syncStackClasses();
    S.busy = false;
  }

  function updateSoloPackVals() {
    const b = S.battle; if (!b || !b.curYou) return;
    let yv = 0, cv = 0;
    b.flippedYou.forEach((i) => { yv += b.curYou[i]?.price || 0; });
    b.flippedCpu.forEach((i) => { cv += b.curCpu[i]?.price || 0; });
    const cost = b.cost || 0;
    if (cost > 0 && b.flippedYou.size > 0) {
      const diff = yv - cost;
      const cls = diff >= 0 ? 'profit-pos' : 'profit-neg';
      const tag = diff >= 0 ? `+${money(diff)} 🔥` : `-${money(Math.abs(diff))}`;
      $('#youPackVal').innerHTML = `${money(yv)} <span class="pack-profit ${cls}">${tag}</span>`;
    } else {
      $('#youPackVal').textContent = money(yv);
    }
    $('#cpuPackVal').textContent = money(cv);
    $('#youProgress').textContent = `${b.flippedYou.size} / ${b.curYou.length} flipped`;
    $('#oppProgress').textContent = `${b.flippedCpu.size} / ${b.curCpu.length} flipped`;
  }

  function updateSoloScores() {
    const b = S.battle; if (!b) return;
    const ys = b.rule === 'highest' ? b.you.best : b.you.total;
    const cs = b.rule === 'highest' ? b.cpu.best : b.cpu.total;
    $('#youTotal').textContent = money(ys);
    $('#cpuTotal').textContent = money(cs);
    const r = b.round || 0;
    $('#youLuck').innerHTML = b.rule === 'highest'
      ? `Total pulled: ${money(b.you.total)}`
      : luckHTML(b.you.total, r, b.avgEv);
    $('#cpuLuck').innerHTML = b.rule === 'highest'
      ? `Total pulled: ${money(b.cpu.total)}`
      : luckHTML(b.cpu.total, r, b.avgEv);
    document.querySelector('.side-score.you').classList.toggle('leading', ys > cs);
    document.querySelector('.side-score.cpu').classList.toggle('leading', cs > ys);
    updateScoreMeter(ys, cs, 'You', b.oppName || 'Rival');
  }

  function checkSoloRoundComplete() {
    const b = S.battle;
    if (!b || b.roundFinished || !b.curYou) return;
    if (b.flippedYou.size < b.curYou.length || b.flippedCpu.size < b.curCpu.length) return;
    b.roundFinished = true;
    b.you.pulls.push(...b.curYou);
    b.cpu.pulls.push(...b.curCpu);
    b.round++;
    updateSoloScores();

    $('#flipNextBtn').classList.add('hidden');
    $('#flipAllBtn').classList.add('hidden');
    $('#ripBtn').classList.remove('hidden');

    if (b.round >= b.packs) {
      b.done = true;
      $('#ripBtn').disabled = true; $('#ripBtn').textContent = 'Battle over';
      $('#arenaHint').textContent = 'Tallying final results…';
      setTimeout(() => {
        if (S.battle !== b) return;
        const yScore = P.scorePulls(b.you.pulls, b.rule);
        const cScore = P.scorePulls(b.cpu.pulls, b.rule);
        const didWin = yScore > cScore + 0.004;
        if (didWin && !b.isFree) recordQuest('wins', 1);
        let gymBonus = 0;
        let newBadge = null;
        if (b.gym && didWin) {
          gymBonus = b.gym.reward;
          addBankroll(gymBonus);
          if (addBadge(b.gym.id)) newBadge = b.gym;
          renderLadder();
        }
        if (b.cupRound != null) {
          const cupRes = advanceCupRound(didWin, yScore, cScore);
          if (cupRes.cupPrize) gymBonus += cupRes.cupPrize;
        }
        finishBattleModal({
          setName: b.titleSetName, packs: b.packs, rule: b.rule,
          cost: b.cost, ev: b.avgEv, youName: 'You', oppName: b.oppName,
          youScore: yScore, oppScore: cScore,
          youTotal: b.you.total, oppTotal: b.cpu.total,
          youPulls: b.you.pulls, oppPulls: b.cpu.pulls,
          isOnline: false, isFree: !!b.isFree, gymBonus, newBadge,
        });
      }, 850);
      return;
    }

    $('#ripBtn').disabled = false;
    $('#ripBtn').textContent = `Next Pack (${b.round + 1}/${b.packs})`;
    $('#arenaHint').textContent = 'Tap 🔍 on any card to verify TCGplayer price, or open Next Pack.';
    if (S.auto) {
      setTimeout(() => {
        if (S.auto && S.battle === b && !b.done) { showSoloWrappers(); setTimeout(() => soloRipRound(), 200); }
      }, SPEEDS[S.cfg.speed].between);
    }
  }

  // ---------------- ONLINE VS FRIEND BATTLE ----------------
  function playerNameValue() {
    const v = ($('#playerName').value || '').trim();
    if (v) save('ppb_name', v);
    return v || window.PokeCloud?.getUser()?.displayName?.split(' ')[0] || 'Trainer';
  }

  async function createFriendRoom() {
    if (!S.set) return;
    $('#startBtn').disabled = true;
    $('#setStatus').innerHTML = '<span class="spinner"></span>Creating live room…';
    try {
      const data = await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: playerNameValue(),
          setId: S.cfg.chaos ? 'chaos' : S.set.id,
          chaos: S.cfg.chaos,
          rule: S.cfg.rule,
          wager: S.cfg.wager || 0,
          packs: S.cfg.packs,
          cost: S.cfg.cost,
        }),
      });
      enterRoom(data.code, data.playerId, data.room);
      $('#setStatus').textContent = '';
    } catch (e) {
      $('#setStatus').textContent = 'Could not create room: ' + e.message;
    } finally {
      $('#startBtn').disabled = false;
    }
  }

  async function joinFriendRoom(codeRaw, existingPlayerId = null) {
    const code = String(codeRaw || '').trim().toUpperCase();
    if (!code) { $('#setStatus').textContent = 'Enter a 4-letter room code first.'; return; }
    $('#joinRoomBtn').disabled = true;
    $('#setStatus').innerHTML = `<span class="spinner"></span>Joining room ${esc(code)}…`;
    try {
      const data = await api(`/api/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        body: JSON.stringify({ name: playerNameValue(), playerId: existingPlayerId || undefined }),
      });
      enterRoom(data.code, data.playerId, data.room);
      $('#setStatus').textContent = '';
    } catch (e) {
      $('#setStatus').textContent = e.message;
    } finally {
      $('#joinRoomBtn').disabled = false;
    }
  }

  function enterRoom(code, playerId, room) {
    closeRoomStream();
    S.net.code = code; S.net.playerId = playerId;
    S.net.renderedKey = ''; S.net.oppRenderedKey = '';
    S.net.finishedMatchKey = ''; S.net.lastHitId = null;
    sessionStorage.setItem('ppb_room', JSON.stringify({ code, playerId }));
    const u = new URL(location.href); u.searchParams.set('room', code);
    history.replaceState(null, '', u.toString());
    connectRoomStream();
    applyRoomState(room);
  }

  function connectRoomStream() {
    closeRoomStream();
    const { code, playerId } = S.net;
    if (!code || !playerId) return;
    const es = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events?playerId=${encodeURIComponent(playerId)}`);
    S.net.es = es;
    es.addEventListener('state', (ev) => { try { applyRoomState(JSON.parse(ev.data)); } catch {} });
    es.onerror = () => {
      if (!S.net.poll) {
        S.net.poll = setInterval(async () => {
          if (!S.net.code) return;
          try {
            const d = await api(`/api/rooms/${encodeURIComponent(S.net.code)}?playerId=${encodeURIComponent(S.net.playerId)}`);
            applyRoomState(d.room);
          } catch {}
        }, 3000);
      }
    };
    es.onopen = () => { if (S.net.poll) { clearInterval(S.net.poll); S.net.poll = null; } };
  }

  function closeRoomStream() {
    if (S.net.es) { S.net.es.close(); S.net.es = null; }
    if (S.net.poll) { clearInterval(S.net.poll); S.net.poll = null; }
  }

  function leaveRoom() {
    closeRoomStream();
    S.net.code = null; S.net.playerId = null; S.net.room = null;
    sessionStorage.removeItem('ppb_room');
    const u = new URL(location.href); u.searchParams.delete('room');
    history.replaceState(null, '', u.toString());
    $('#resultModal').classList.add('hidden');
    $('#lobby').classList.add('hidden');
    $('#arena').classList.add('hidden');
    $('#setup').classList.remove('hidden');
  }

  function applyRoomState(room) {
    S.net.room = room;
    if (room.status === 'lobby') {
      $('#resultModal').classList.add('hidden');
      $('#setup').classList.add('hidden');
      $('#arena').classList.add('hidden');
      $('#lobby').classList.remove('hidden');
      renderLobby(room);
      return;
    }
    if (room.status === 'playing') $('#resultModal').classList.add('hidden');
    $('#setup').classList.add('hidden');
    $('#lobby').classList.add('hidden');
    $('#arena').classList.remove('hidden');
    renderOnlineArena(room);
  }

  function renderLobby(room) {
    const isHost = room.youIndex === 0;
    const p0 = room.players[0], p1 = room.players[1];
    const me = room.players[room.youIndex];
    $('#lobbyCode').textContent = room.code;
    $('#lobbyLogo').src = img(room.set?.images?.logo);
    $('#lobbyTitle').textContent = p1 ? 'Friend joined — ready to battle!' : 'Waiting for friend…';
    $('#lobbySub').textContent = p1
      ? (isHost ? 'Tap Start Battle whenever you are ready.' : `Waiting for ${p0.name} to start the battle.`)
      : 'Send the invite link or room code so your friend can join on their phone or computer.';
    if (navigator.share) $('#shareLinkBtn').classList.remove('hidden');

    $('#lobbyPlayers').innerHTML = `
      <div class="lplayer joined"><div><div class="k">Host</div><div class="pname">${esc(p0?.name || 'Host')}</div></div><span class="pbadge">● Ready</span></div>
      <div class="lplayer ${p1 ? 'joined' : 'waiting'}"><div><div class="k">Challenger</div><div class="pname">${esc(p1?.name || 'Waiting for friend…')}</div></div><span class="pbadge">${p1 ? '● Joined' : '…'}</span></div>`;

    const anteSlot = (label, p) => {
      const a = p?.ante;
      if (!a) return `<div class="ante-slot"><div class="muted small"><b>${esc(label)}:</b> No card staked</div></div>`;
      const sm = slabMeta(a);
      return `<div class="ante-slot staked"><img src="${img(a.img)}" alt=""><div><div class="k">${esc(label)}</div><div style="font-weight:800;font-size:13px">${esc(a.name)}${sm ? ' · ' + esc(sm.short) : ''}</div><div style="color:var(--win);font-weight:800;font-size:12px">${money(a.price)}</div></div></div>`;
    };
    const wagerTxt = room.wager > 0 ? `💵 Cash Wager: ${money(room.wager)} each` : 'Friendly ($0 cash wager)';
    $('#lobbyAnte').innerHTML = `
      <div class="ante-head">
        <div><span class="k">⚔️ High-Stakes Ante</span> · <span class="small" style="color:var(--yellow);font-weight:700">${wagerTxt}</span></div>
        <button id="openAnteBtn" class="btn small">${me?.ante ? 'Change My Ante' : '+ Put Card/Slab on the Line'}</button>
      </div>
      <div class="ante-grid">
        ${anteSlot((p0?.name || 'Host') + "'s Ante", p0)}
        ${anteSlot((p1?.name || 'Friend') + "'s Ante", p1)}
      </div>`;
    $('#openAnteBtn').onclick = openAntePicker;

    $('#lobbyMeta').textContent = `${room.baseSet?.name || room.set?.name || ''} · ${room.packs} pack${room.packs > 1 ? 's' : ''} each · ${room.rule === 'highest' ? 'Highest Hit Wins' : 'Total Value'}`;

    const btn = $('#lobbyStartBtn');
    if (isHost) { btn.disabled = !p1; btn.textContent = p1 ? 'Start Head-to-Head Battle!' : 'Waiting for friend to join…'; }
    else { btn.disabled = true; btn.textContent = `Waiting for ${p0?.name || 'host'} to start…`; }
  }

  function openAntePicker() {
    const cards = Object.values(load('ppb_binder', {})).sort((a, b) => b.price - a.price);
    const grid = $('#antePickerGrid');
    if (!cards.length) {
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1">Your Binder is empty — win a battle first to stake cards!</div>';
    } else {
      grid.innerHTML = cards.slice(0, 40).map((e) => {
        const sm = slabMeta(e);
        return `<div class="bcard ${sm?.cardCls || ''}" style="cursor:pointer" data-ante-id="${esc(e.id)}">
          <div class="bframe">${sm ? `<span class="slab-badge ${sm.badgeCls}">${esc(sm.short)}</span>` : ''}<img src="${img(e.img)}" alt="${esc(e.name)}"></div>
          <div class="meta"><span class="n">${esc(e.name)}</span><span class="p">${money(e.price)}</span></div>
        </div>`;
      }).join('');
      grid.querySelectorAll('[data-ante-id]').forEach((el) => {
        el.onclick = () => {
          const binder = load('ppb_binder', {});
          const card = binder[el.dataset.anteId];
          if (card) setRoomAnte(card);
        };
      });
    }
    $('#anteModal').classList.remove('hidden');
  }

  async function setRoomAnte(card) {
    $('#anteModal').classList.add('hidden');
    if (!S.net.code || !S.net.playerId) return;
    try {
      const d = await api(`/api/rooms/${encodeURIComponent(S.net.code)}/ante`, {
        method: 'POST',
        body: JSON.stringify({ playerId: S.net.playerId, card }),
      });
      applyRoomState(d.room);
    } catch (e) { showToast(e.message, 'warn'); }
  }

  function renderOnlineArena(room) {
    const yi = room.youIndex, oi = yi === 0 ? 1 : 0;
    const me = room.players[yi], opp = room.players[oi];
    const logo = img(room.set?.images?.logo);

    $('#youNameLabel').textContent = me.name;
    $('#oppNameLabel').textContent = opp.name;
    $('#youLaneLabel').textContent = `${me.name}'s pack`;
    $('#oppLaneLabel').textContent = `${opp.name}'s pack`;
    $('#arenaLogo').src = logo;
    $('#roundLabel').textContent = `Pack ${room.round + 1} / ${room.packs}`;
    $('#ruleBadge').textContent = room.rule === 'highest' ? '🏆 Highest Hit Wins' : '💰 Total Value';
    $('#evLabel').textContent = `Room ${room.code} · ${room.set?.name || ''} · Exp ${money(room.ev)}/pk`;
    $('#autoBtn').classList.add('hidden');

    $('#youTotal').textContent = money(me.score);
    $('#cpuTotal').textContent = money(opp.score);
    const rMe = room.round + (me.doneRound ? 1 : 0);
    const rOpp = room.round + (opp.doneRound ? 1 : 0);
    $('#youLuck').innerHTML = room.rule === 'highest' ? `Total: ${money(me.total)}` : luckHTML(me.total, rMe, room.ev);
    $('#cpuLuck').innerHTML = room.rule === 'highest' ? `Total: ${money(opp.total)}` : luckHTML(opp.total, rOpp, room.ev);
    document.querySelector('.side-score.you').classList.toggle('leading', me.score > opp.score);
    document.querySelector('.side-score.cpu').classList.toggle('leading', opp.score > me.score);
    updateScoreMeter(me.score, opp.score, me.name, opp.name);

    $('#youPackVal').textContent = me.ripped ? money(me.packTotal) : '';
    $('#cpuPackVal').textContent = opp.ripped ? money(opp.packTotal) : '';
    $('#youProgress').textContent = me.ripped ? `${me.flippedCount} / ${me.packSize} flipped` : 'Pack sealed';
    $('#oppProgress').textContent = opp.ripped ? (opp.doneRound ? 'Done!' : `${opp.flippedCount} / ${opp.packSize} flipped`) : 'Pack sealed';

    if (room.lastHit && room.lastHit.id !== S.net.lastHitId) {
      S.net.lastHitId = room.lastHit.id;
      const who = room.lastHit.playerIdx === yi ? 'You pulled' : `${room.lastHit.playerName} pulled`;
      showHitBanner(who, { card: { name: room.lastHit.cardName }, tier: room.lastHit.tier, price: room.lastHit.price });
      SFX.hit(room.lastHit.tier, room.lastHit.price);
      if (room.lastHit.tier === 'special' || room.lastHit.price >= BIG_HIT_USD) Confetti.burst(80);
    }

    const youKey = `${room.code}-${room.round}-${me.ripped}-${room.status === 'finished' ? 'f' : 'p'}`;
    if (S.net.renderedKey !== youKey) {
      S.net.renderedKey = youKey;
      if (!me.ripped && room.status !== 'finished') {
        $('#youCards').innerHTML = packWrapperHTML(logo, true, null, P.packThemeOf(room.set), null, room.set?.id || '', room.round || 0);
      } else {
        markNewPulls(me.currentPack);
        $('#youCards').innerHTML = me.currentPack.map((p, i) => cardHTML(p, i)).join('');
        preloadPulls(me.currentPack);
        if (me.isGodPack) {
          showHitBanner('✨ GOD PACK!! ✨', { card: { name: 'Every card is a HIT!' }, tier: 'special', price: me.currentPack.reduce((a, p) => a + p.price, 0) });
          Confetti.burst(130); Confetti.shake();
        }
      }
    } else if (me.ripped) {
      markNewPulls(me.currentPack);
      me.currentPack.forEach((p, i) => {
        if (p.flipped) {
          const el = document.querySelector(`#youCards .card[data-i="${i}"]`);
          if (el && !el.classList.contains('flipped')) applyCardRevealDOM(el, p, i);
        }
      });
    }

    const oppKey = `${room.code}-${room.round}-${opp.ripped}-${room.status === 'finished' ? 'f' : 'p'}`;
    if (S.net.oppRenderedKey !== oppKey) {
      S.net.oppRenderedKey = oppKey;
      if (!opp.ripped && room.status !== 'finished') {
        $('#cpuCards').innerHTML = packWrapperHTML(logo, false, `${opp.name} hasn't ripped`, P.packThemeOf(room.set), null, room.set?.id || '', (room.round || 0) + 1);
      } else {
        $('#cpuCards').innerHTML = opp.currentPack.map((p, i) => cardHTML(p, i)).join('');
      }
    } else if (opp.ripped) {
      opp.currentPack.forEach((p, i) => {
        if (p.flipped && !p.hidden) {
          const el = document.querySelector(`#cpuCards .card[data-i="${i}"]`);
          if (el && !el.classList.contains('flipped')) { applyCardRevealDOM(el, p, i); SFX.flip(); }
        }
      });
    }

    const ripBtn = $('#ripBtn'), flipNext = $('#flipNextBtn'), flipAll = $('#flipAllBtn');
    if (room.status === 'finished') {
      ripBtn.classList.remove('hidden'); ripBtn.disabled = true; ripBtn.textContent = 'Battle over';
      flipNext.classList.add('hidden'); flipAll.classList.add('hidden');
      $('#arenaHint').textContent = 'Match finished!';
      const matchKey = `${room.code}-${room.packs}-${me.total.toFixed(2)}-${opp.total.toFixed(2)}`;
      if (S.net.finishedMatchKey !== matchKey) {
        S.net.finishedMatchKey = matchKey;
        finishBattleModal({
          setName: room.baseSet?.name || room.set?.name || '',
          packs: room.packs, rule: room.rule, cost: room.cost, ev: room.ev,
          youName: me.name, oppName: opp.name,
          youScore: me.score, oppScore: opp.score,
          youTotal: me.total, oppTotal: opp.total,
          youPulls: me.allPulls || [], oppPulls: opp.allPulls || [],
          isOnline: true,
          wager: room.wager || 0,
          yourAnte: me.ante || null,
          oppAnte: opp.ante || null,
        });
      }
      updateOnlineRematchNote(room);
    } else if (!me.ripped) {
      ripBtn.classList.remove('hidden'); ripBtn.disabled = false; ripBtn.textContent = 'Rip Pack!';
      flipNext.classList.add('hidden'); flipAll.classList.add('hidden');
      $('#arenaHint').textContent = 'Drag across the top seal (or tap pack) to tear it open!';
    } else if (!me.doneRound) {
      ripBtn.classList.add('hidden');
      flipNext.classList.remove('hidden'); flipNext.disabled = false;
      flipAll.classList.remove('hidden'); flipAll.disabled = false;
      $('#arenaHint').textContent = 'Tap or swipe cards to flip! Hold ★ HIT to peek, tap 🔍 to inspect.';
    } else if (!room.bothDoneRound) {
      ripBtn.classList.remove('hidden'); ripBtn.disabled = true; ripBtn.textContent = `Waiting for ${opp.name}…`;
      flipNext.classList.add('hidden'); flipAll.classList.add('hidden');
      $('#arenaHint').textContent = `You finished Pack ${room.round + 1}! Watching ${opp.name} flip…`;
    } else {
      ripBtn.classList.remove('hidden'); flipNext.classList.add('hidden'); flipAll.classList.add('hidden');
      if (me.nextReady) {
        ripBtn.disabled = true; ripBtn.textContent = `Waiting for ${opp.name}…`;
        $('#arenaHint').textContent = `Ready for Pack ${room.round + 2}!`;
      } else {
        ripBtn.disabled = false; ripBtn.textContent = `Next Pack (${room.round + 2}/${room.packs})`;
        $('#arenaHint').textContent = opp.nextReady ? `${opp.name} is ready — tap Next Pack!` : 'Both finished! Tap Next Pack when ready';
      }
    }
  }

  function updateOnlineRematchNote(room) {
    const yi = room.youIndex, me = room.players[yi], opp = room.players[yi === 0 ? 1 : 0];
    const btn = $('#rematchBtn'), note = $('#rematchNote');
    if (me.rematchReady && !opp.rematchReady) {
      btn.disabled = true; btn.textContent = 'Waiting for friend…';
      note.textContent = `Waiting for ${opp.name} to accept rematch…`;
    } else if (!me.rematchReady && opp.rematchReady) {
      btn.disabled = false; btn.textContent = 'Accept Rematch!';
      note.textContent = `${opp.name} wants a rematch!`;
    } else {
      btn.disabled = false; btn.textContent = 'Rematch'; note.textContent = '';
    }
  }

  async function onlineRipPack() {
    const { code, playerId, room } = S.net;
    if (!room) return;
    if (room.bothDoneRound && room.status === 'playing') {
      try {
        const d = await api(`/api/rooms/${encodeURIComponent(code)}/next`, { method: 'POST', body: JSON.stringify({ playerId }) });
        applyRoomState(d.room);
      } catch (e) { $('#arenaHint').textContent = e.message; }
      return;
    }
    const me = room.players[room.youIndex];
    if (me.ripped) return;
    SFX.rip();
    document.querySelectorAll('#youCards .pack').forEach((el) => el.classList.add('shake'));
    $('#ripBtn').disabled = true;
    try {
      const d = await api(`/api/rooms/${encodeURIComponent(code)}/rip`, { method: 'POST', body: JSON.stringify({ playerId }) });
      applyRoomState(d.room);
    } catch (e) { $('#arenaHint').textContent = e.message; $('#ripBtn').disabled = false; }
  }

  function onlineFlipCards(indices) {
    const { room } = S.net;
    if (!room || room.status !== 'playing') return;
    const me = room.players[room.youIndex];
    if (!me?.ripped) return;
    let added = false;
    for (const i of indices) {
      const pull = me.currentPack[i];
      if (!pull || pull.flipped || pull.hidden) continue;
      pull.flipped = true;
      me.flippedCount++;
      me.packTotal += pull.price;
      me.total += pull.price;
      if (pull.price > me.bestCard) me.bestCard = pull.price;
      me.score = room.rule === 'highest' ? me.bestCard : me.total;
      applyCardRevealDOM(document.querySelector(`#youCards .card[data-i="${i}"]`), pull, i);
      SFX.flip(); SFX.hit(pull.tier, pull.price);
      S.net.pendingFlips.add(i);
      added = true;
    }
    if (!added) return;
    $('#youTotal').textContent = money(me.score);
    $('#youPackVal').textContent = money(me.packTotal);
    $('#youProgress').textContent = `${me.flippedCount} / ${me.packSize} flipped`;
    if (S.net.flipTimer) clearTimeout(S.net.flipTimer);
    S.net.flipTimer = setTimeout(flushOnlineFlips, 90);
  }

  async function flushOnlineFlips() {
    S.net.flipTimer = null;
    if (!S.net.pendingFlips.size || !S.net.code) return;
    const indices = [...S.net.pendingFlips]; S.net.pendingFlips.clear();
    try {
      const d = await api(`/api/rooms/${encodeURIComponent(S.net.code)}/flip`, {
        method: 'POST', body: JSON.stringify({ playerId: S.net.playerId, indices }),
      });
      applyRoomState(d.room);
    } catch {}
  }

  // ---------------- results, binder, selling & PSA grading ----------------
  function isBigHit(p) { return p && (['ultra', 'illustration', 'special'].includes(p.tier) || p.price >= BIG_HIT_USD); }

  function showHitBanner(who, cand) {
    const label = P.TIER_LABEL[cand.tier] && !['rare', 'holo', 'double'].includes(cand.tier) ? P.TIER_LABEL[cand.tier] : 'BIG HIT!';
    const el = document.createElement('div');
    el.className = 'hit-banner';
    el.style.color = P.TIER_COLOR[cand.tier] || 'var(--win)';
    el.innerHTML = `${who.includes('GOD PACK') ? who : label}<small>${who.includes('GOD PACK') ? '' : esc(who) + ' '}${esc(cand.card.name)} · ${money(cand.price)}</small>`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2050);
  }

  function luckHTML(total, rounds, ev) {
    if (!rounds || !ev) return '';
    const pct = (total / (ev * rounds) - 1) * 100;
    const cls = pct >= 0 ? 'up' : 'down';
    return `Luck vs odds: <span class="${cls}">${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%</span>`;
  }

  function finishBattleModal({ setName, packs, rule, cost, ev, youName, oppName, youScore, oppScore, youTotal, oppTotal, youPulls, oppPulls, isOnline, isFree = false, gymBonus, newBadge, wager = 0, yourAnte = null, oppAnte = null }) {
    const res = Math.abs(youScore - oppScore) < 0.005 ? 'T' : youScore > oppScore ? 'W' : 'L';
    const spent = isFree ? 0 : packs * cost;
    const topOf = (pulls) => pulls.reduce((a, p) => (p.price > (a?.price || 0) ? p : a), null);
    const yTop = topOf(youPulls), cTop = topOf(oppPulls);

    const won = res === 'W' ? [...youPulls, ...oppPulls] : res === 'T' ? youPulls : [];
    if (!isFree) addToBinder(won, setName);
    const wonValue = won.reduce((a, p) => a + p.price, 0);

    // Settle Friend Cash Wager & Card/Slab Ante!
    let anteMsg = '';
    if (isOnline && res !== 'T') {
      if (wager > 0) {
        if (res === 'W') { addBankroll(wager); SFX.cash(); anteMsg += ` Won +${money(wager)} wager!`; }
        else { addBankroll(-wager); anteMsg += ` Paid -${money(wager)} wager.`; }
      }
      if (res === 'W' && oppAnte) {
        const binder = load('ppb_binder', {});
        const key = oppAnte.id || (oppAnte.cardId + '-ante');
        const entry = binder[key] || { ...oppAnte, id: key, qty: 0, last: Date.now() };
        entry.qty++; entry.last = Date.now();
        binder[key] = entry;
        save('ppb_binder', binder);
        S.dirtyBinder.add(key); S.deletedBinder.delete(key);
        anteMsg += ` Claimed ${oppName}'s ${oppAnte.name} (${money(oppAnte.price)})!`;
      } else if (res === 'L' && yourAnte) {
        const binder = load('ppb_binder', {});
        const key = yourAnte.id;
        if (binder[key]) {
          if (binder[key].qty > 1) { binder[key].qty--; S.dirtyBinder.add(key); }
          else { delete binder[key]; S.dirtyBinder.delete(key); S.deletedBinder.add(key); }
          save('ppb_binder', binder);
        }
        anteMsg += ` Lost your staked ${yourAnte.name} to ${oppName}.`;
      }
    }

    let streakBonus = 0;
    let streakPct = 0;
    let curStreak = 0;
    let lossCashback = 0;
    if (!isFree) {
      const st = loadStats();
      st.battles++; st.spent += spent; st.pulledValue += youTotal; st.wonValue += wonValue;
      st.expectedValue = (st.expectedValue || 0) + ev * packs;
      st.packs += packs;
      if (res === 'W') {
        st.wins++;
        st.streak = Math.max(1, st.streak + 1);
        curStreak = st.streak;
        if (spent > 0 && curStreak >= 2) {
          streakPct = curStreak >= 5 ? 50 : curStreak >= 3 ? 30 : 15;
          streakBonus = +(spent * (streakPct / 100)).toFixed(2);
          addBankroll(streakBonus);
          SFX.cash();
        }
        Confetti.burst(100);
      } else if (res === 'L') {
        st.losses++;
        st.streak = Math.min(-1, st.streak - 1);
        if (spent > 0) {
          lossCashback = +(spent * 0.25).toFixed(2);
          addBankroll(lossCashback);
        }
      }
      else { st.ties++; st.streak = 0; }
      st.bestStreak = Math.max(st.bestStreak, st.streak);
      if (yTop && yTop.price > (st.bestPull?.price || 0)) {
        st.bestPull = { name: yTop.card.name, price: yTop.price, img: yTop.card.images?.small, large: yTop.card.images?.large, rarity: yTop.card.rarity, set: yTop.card.setName || setName, tcgUrl: yTop.card.tcgUrl };
      }
      st.history.unshift({ t: Date.now(), set: setName, packs, rule, you: youScore, cpu: oppScore, opp: oppName, res });
      st.history = st.history.slice(0, 30);
      save('ppb_stats', st);
      checkGlobalAchievements();
      renderBankroll();
      scheduleCloudSync();
    } else if (res === 'W') {
      Confetti.burst(100);
    }

    const title = res === 'W' ? 'YOU WIN!' : res === 'L' ? `${oppName.toUpperCase()} WINS` : 'DRAW';
    let sub = isFree
      ? `Practice Mode (Free Play) — ${res === 'W' ? `you won ${won.length} cards (${money(wonValue)})` : res === 'L' ? `${oppName} won this round` : 'dead even'}! Switch to Bankroll stakes to keep & sell pulls.`
      : res === 'W'
        ? `You take all ${won.length} cards (${money(wonValue)}) into your Binder!`
        : res === 'L' ? `${oppName} takes every card. Ouch.` : 'Dead even — everyone keeps their own cards.';
    if (streakBonus > 0) sub += ` 🔥 ${curStreak}-Win Streak Bonus: +${money(streakBonus)} (+${streakPct}%)!`;
    if (lossCashback > 0) sub += ` 🛡️ Underdog Cashback: +${money(lossCashback)} (25% back)!`;
    if (gymBonus) sub += ` Plus +${money(gymBonus)} Gym reward!`;
    if (newBadge) sub += ` Earned ${newBadge.emoji} ${newBadge.badge}!`;
    if (anteMsg) sub += anteMsg;

    const side = (name, cls, score, total, top, sideKey) => {
      const topSet = top ? (top.card.setName || setName) : '';
      return `
      <div class="result-side">
        <h3 style="color:var(--${cls})">${esc(name)}</h3>
        <div class="big">${money(score)}</div>
        ${rule === 'highest' ? `<div class="row"><span>Total pulled</span><b>${money(total)}</b></div>` : ''}
        <div class="row"><span>Pack value vs cost</span><b style="color:${total - spent >= 0 ? 'var(--win)' : '#ff7b7b'}">${total - spent >= 0 ? '+' : ''}${money(total - spent).replace('$-', '-$')}</b></div>
        <div class="row"><span>Vs expected</span><b>${luckHTML(total, packs, ev).replace('Luck vs odds: ', '') || '—'}</b></div>
        ${top ? `<div class="top-hit" data-res-top="${sideKey}">
          <img src="${img(top.card.images?.small)}" alt="${esc(top.card.name)}">
          <div style="min-width:0">
            <div class="k" style="color:var(--yellow);font-size:10px">⭐ Biggest Pull</div>
            <div style="font-weight:800;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(top.card.name)}</div>
            <div class="muted small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(topSet)}${top.card.rarity ? ' · ' + esc(top.card.rarity) : ''}</div>
            <div style="font-weight:900;color:var(--win);font-size:14px;margin-top:2px">${money(top.price)}</div>
          </div>
        </div>` : ''}
      </div>`;
    };
    $('#resultTitle').textContent = title;
    $('#resultTitle').className = 'result-title ' + (res === 'W' ? 'win' : res === 'L' ? 'lose' : 'tie');
    $('#resultBody').innerHTML = `<p class="muted" style="text-align:center;margin:0">${esc(sub)}</p>
      <div class="result-grid">${side(youName, 'you', youScore, youTotal, yTop, 'you')}${side(oppName, 'cpu', oppScore, oppTotal, cTop, 'opp')}</div>
      <p class="muted small" style="text-align:center">${esc(setName)} · ${packs} pack${packs > 1 ? 's' : ''} · ${rule === 'highest' ? 'Highest Hit Wins' : 'Total Value'} · expected ${money(ev * packs)}/side</p>`;
    $('#resultBody').querySelector('[data-res-top="you"]')?.addEventListener('click', () => yTop && openZoomPull(yTop, yTop.card.setName || setName));
    $('#resultBody').querySelector('[data-res-top="opp"]')?.addEventListener('click', () => cTop && openZoomPull(cTop, cTop.card.setName || setName));
    $('#rematchNote').textContent = '';
    const isCup = S.battle?.cupRound != null;
    $('#rematchBtn').disabled = false;
    $('#rematchBtn').textContent = isCup
      ? (S.cup?.status === 'active' ? 'Next Cup Round' : 'View Bracket')
      : 'Rematch';
    $('#newSetupBtn').textContent = isOnline ? 'Leave Room' : isCup ? 'Back to Bracket' : (S.battle?.gym ? 'Back to Ladder' : 'Change Set');
    $('#resultModal').classList.remove('hidden');
  }

  function backToSetup() {
    if (S.net.room) { leaveRoom(); return; }
    const wasGym = !!S.battle?.gym;
    const wasCup = S.battle?.cupRound != null;
    S.auto = false; S.battle = null; S.busy = false;
    $('#resultModal').classList.add('hidden');
    $('#arena').classList.add('hidden');
    $('#setup').classList.remove('hidden');
    if (wasCup) { S.ladderSub = 'cup'; switchTab('ladder'); }
    else if (wasGym) switchTab('ladder');
  }

  function addToBinder(pulls, fallbackSetName) {
    if (!pulls.length) return;
    markNewPulls(pulls);
    const binder = load('ppb_binder', {});
    const now = Date.now();
    let bestHere = null;
    let gemUpgradeMsg = '';
    for (const p of pulls) {
      if (!bestHere || p.price > bestHere.price) bestHere = p;
      const key = p.card.id + (p.reverse ? '-rev' : '');
      const existed = !!binder[key];
      const e = binder[key] || {
        id: key, cardId: p.card.id, name: p.card.name, number: p.card.number,
        set: p.card.setName || fallbackSetName, img: p.card.images?.small,
        large: p.card.images?.large !== p.card.images?.small ? p.card.images?.large : undefined,
        rarity: p.card.rarity, reverse: p.reverse, variant: p.variant,
        tcgUrl: p.card.tcgUrl,
        price: p.price, basePrice: p.price, grade: 0, qty: 0, tier: p.tier,
        centering: p.centering || 'mint',
        centerDx: typeof p.centerDx === 'number' ? p.centerDx : 0,
        centerDy: typeof p.centerDy === 'number' ? p.centerDy : 0,
      };
      if (p.centering && P.CENTERING_TIERS?.[p.centering]) {
        const curRank = P.CENTERING_TIERS[e.centering]?.rank || 0;
        const newRank = P.CENTERING_TIERS[p.centering]?.rank || 0;
        if (!existed || newRank > curRank) {
          if (existed && p.centering === 'gem' && curRank < 3 && p.price >= 8 && !gemUpgradeMsg) {
            gemUpgradeMsg = `🎯 Pulled a 50/50 Gem-Centered ${p.card.name} (2.2× PSA 10 Odds)!`;
          }
          e.centering = p.centering;
          e.centerDx = typeof p.centerDx === 'number' ? p.centerDx : 0;
          e.centerDy = typeof p.centerDy === 'number' ? p.centerDy : 0;
        }
      }
      e.qty++; e.last = now;
      if (!e.grade) { e.price = p.price; e.basePrice = p.price; }
      if (p.card.tcgUrl) e.tcgUrl = p.card.tcgUrl;
      binder[key] = e;
      markBinderDirty(key);
    }
    save('ppb_binder', binder);
    if (gemUpgradeMsg) showToast(gemUpgradeMsg, 'win');
    // Keep personal Biggest Pull updated across all modes (Battle, Box, Hunt, Daily Pack)
    if (bestHere) {
      const st = loadStats();
      if (bestHere.price > (st.bestPull?.price || 0)) {
        st.bestPull = {
          name: bestHere.card.name, price: bestHere.price,
          img: bestHere.card.images?.small, large: bestHere.card.images?.large,
          rarity: bestHere.card.rarity, set: bestHere.card.setName || fallbackSetName,
          tcgUrl: bestHere.card.tcgUrl,
        };
        save('ppb_stats', st);
      }
    }
    recordHitFeed(pulls, fallbackSetName);
    checkWishlistPullHits(pulls);
    addCollectorXP(Math.min(80, Math.max(12, pulls.length * 2)), 'Ripping cards');
    updateBinderBadge();
    updateEraPassportBadge();
    recordNetWorthPoint();
    checkGlobalAchievements();
    scheduleCloudSync();
  }

  // ---------------- 🔒 Card Lock / Vault Protect & 🌍 Era Completion Passport ----------------
  function getLockedIds() {
    const raw = load('ppb_locked', []);
    return Array.isArray(raw) ? raw : [];
  }
  function getLockedSet() {
    return new Set(getLockedIds());
  }
  function isCardLocked(key) {
    return !!key && getLockedSet().has(key);
  }
  function toggleCardLock(key, silent = false) {
    if (!key) return false;
    const set = getLockedSet();
    let locked;
    if (set.has(key)) { set.delete(key); locked = false; }
    else { set.add(key); locked = true; S.binderSelected.delete(key); }
    save('ppb_locked', [...set]);
    if (!silent) {
      const e = load('ppb_binder', {})[key];
      showToast(locked ? `🔒 Locked ${e?.name || 'card'} — protected from selling & Trade-Ups!` : `🔓 Unlocked ${e?.name || 'card'}.`, locked ? 'win' : 'info');
    }
    if ($('#view-binder')?.classList.contains('active')) renderBinder();
    return locked;
  }

  function getEraPassportClaims() {
    return load('ppb_era_claimed', {});
  }
  function computeEraPassportProgress(binderMap = null) {
    const binder = binderMap || load('ppb_binder', {});
    const setByName = new Map(S.sets.map((s) => [s.name, s]));
    const setById = new Map(S.sets.map((s) => [s.id, s]));
    const eraUniqueMap = new Map((P.ERA_PASSPORT_ERAS || []).map((er) => [er.id, new Set()]));
    const eraValMap = new Map((P.ERA_PASSPORT_ERAS || []).map((er) => [er.id, 0]));
    const eraSetsMap = new Map((P.ERA_PASSPORT_ERAS || []).map((er) => [er.id, new Set()]));
    for (const e of Object.values(binder)) {
      if (!e) continue;
      const cid = e.cardId || String(e.id || '').split('-')[0];
      const setPrefix = String(cid || '').split('-')[0].toLowerCase();
      const setObj = setByName.get(e.set) || setById.get(setPrefix) || { id: setPrefix, name: e.set || '', series: '' };
      const eraId = P.eraPassportIdOf ? P.eraPassportIdOf(setObj) : 'wotc';
      if (!eraUniqueMap.has(eraId)) eraUniqueMap.set(eraId, new Set());
      eraUniqueMap.get(eraId).add(cid || e.id);
      eraValMap.set(eraId, (eraValMap.get(eraId) || 0) + (Number(e.price) || 0) * (e.qty || 1));
      if (e.set) eraSetsMap.get(eraId)?.add(e.set);
    }
    const claims = getEraPassportClaims();
    let totalClaimable = 0;
    const rows = (P.ERA_PASSPORT_ERAS || []).map((er) => {
      const uniqueCount = eraUniqueMap.get(er.id)?.size || 0;
      const totalVal = +(eraValMap.get(er.id) || 0).toFixed(2);
      const ownedSets = eraSetsMap.get(er.id)?.size || 0;
      const milestones = (P.ERA_PASSPORT_MILESTONES || []).map((m) => {
        const key = `${er.id}:${m.count}`;
        const claimed = !!claims[key];
        const ready = !claimed && uniqueCount >= m.count;
        if (ready) totalClaimable++;
        return { ...m, key, claimed, ready };
      });
      return { ...er, uniqueCount, totalVal, ownedSets, milestones };
    });
    return { rows, totalClaimable };
  }
  function updateEraPassportBadge() {
    const badge = $('#binderEraBadge');
    if (!badge) return;
    const { totalClaimable } = computeEraPassportProgress();
    badge.textContent = totalClaimable > 0 ? String(totalClaimable) : '';
    badge.classList.toggle('hidden', totalClaimable <= 0);
  }
  function claimEraMilestone(eraId, count) {
    const { rows } = computeEraPassportProgress();
    const row = rows.find((r) => r.id === eraId);
    const ms = row?.milestones.find((m) => m.count === count);
    if (!row || !ms || ms.claimed || !ms.ready) return;
    const claims = getEraPassportClaims();
    claims[ms.key] = Date.now();
    save('ppb_era_claimed', claims);
    addBankroll(ms.reward);
    addCollectorXP(ms.xp, `${row.name} ${ms.tier} Era Medal`);
    SFX.cash();
    Confetti.burst(110);
    recordNetWorthPoint();
    scheduleCloudSync();
    updateEraPassportBadge();
    showToast(`${ms.emoji} ${row.name} ${ms.tier} Medal claimed! +${money(ms.reward)} & +${ms.xp} Collector XP!`, 'win');
    renderBinder();
  }

  function sellCard(key) {
    const binder = load('ppb_binder', {});
    const e = binder[key];
    if (!e) return;
    if (isCardLocked(key)) {
      showToast(`🔒 ${e.name} is Locked! Tap the lock icon to unlock before selling.`, 'warn');
      return;
    }
    const hot = isHotBuybackEntry(e);
    const payout = effectiveSellPrice(e);
    addBankroll(payout);
    SFX.cash();
    if (e.qty > 1) { e.qty--; e.last = Date.now(); markBinderDirty(key); }
    else { delete binder[key]; markBinderDeleted(key); }
    save('ppb_binder', binder);
    updateBinderBadge();
    renderBinder();
    scheduleCloudSync();
    showToast(`Sold ${e.name} for ${money(payout)}${hot ? ' (🔥 +25% Hot Buyback!)' : ''}`, 'win');
  }

  function sellDuplicates() {
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    let earned = 0, soldCount = 0, skippedLocked = 0;
    const now = Date.now();
    for (const [k, e] of Object.entries(binder)) {
      if ((e.qty || 1) > 1) {
        if (lockedSet.has(k)) { skippedLocked++; continue; }
        const extra = e.qty - 1;
        earned += extra * effectiveSellPrice(e);
        soldCount += extra;
        e.qty = 1;
        e.last = now;
        markBinderDirty(k);
      }
    }
    if (!soldCount) {
      showToast(skippedLocked ? `Only locked duplicates found (${skippedLocked} protected by 🔒).` : 'No duplicate cards to sell!', 'info');
      return;
    }
    save('ppb_binder', binder);
    updateBinderBadge();
    addBankroll(earned);
    SFX.cash();
    renderBinder();
    scheduleCloudSync();
    showToast(`Sold ${soldCount} duplicate card${soldCount > 1 ? 's' : ''} for ${money(earned)}!${skippedLocked ? ` (${skippedLocked} 🔒 kept safe)` : ''}`, 'win');
  }

  function slabMeta(e) {
    if (!e || !e.grade) return null;
    const v = String(e.variant || '');
    const id = String(e.id || '');
    let grader = e.grader || (/^BGS\b/i.test(v) || /-bgs\d/i.test(id) ? 'BGS' : /^CGC\b/i.test(v) || /-cgc\d/i.test(id) ? 'CGC' : /^TAG\b/i.test(v) || /-tag\d/i.test(id) ? 'TAG' : 'PSA');
    let blackLabel = typeof e.blackLabel === 'boolean' ? e.blackLabel : (/BLACK LABEL/i.test(v) || /-bgs10bl/i.test(id));
    let pristine = typeof e.pristine === 'boolean' ? e.pristine : (blackLabel || /PRISTINE/i.test(v) || /-(cgc|tag|bgs)10p/i.test(id));
    let disp = e.disp || (v.match(/\b(9\.5|8\.5|10|9|8|7|6)\b/)?.[1]) || String(e.grade);
    let tagScore = e.tagScore ?? null;
    if (tagScore == null) {
      const m = v.match(/(\d{3,4})\/1000/) || id.match(/-tag\d+p?-(\d{3,4})$/i);
      if (m) tagScore = Number(m[1]);
    }
    const short = blackLabel
      ? 'BGS 10 BL'
      : grader === 'TAG'
        ? `TAG ${disp}${pristine ? '★' : ''}${tagScore ? ' · ' + tagScore : ''}`
        : `${grader} ${disp}${pristine ? '★' : ''}`;
    const fullLabel = e.gradeLabel || (v && /^(PSA|BGS|CGC|TAG)\b/i.test(v) ? v : `${grader} ${disp}${blackLabel ? ' BLACK LABEL' : pristine ? ' PRISTINE' : disp === '10' ? ' GEM MINT' : ''}`);
    let cardCls = '';
    let badgeCls = '';
    if (grader === 'PSA') {
      cardCls = e.grade === 10 ? 'slab-psa-10' : e.grade === 9 ? 'slab-psa-9' : '';
      badgeCls = e.grade === 10 ? 'psa-10' : '';
    } else if (grader === 'BGS') {
      cardCls = blackLabel ? 'slab-bgs-bl' : (e.grade === 10 || disp === '9.5') ? 'slab-bgs-10' : '';
      badgeCls = blackLabel ? 'bgs-bl' : (e.grade === 10 || disp === '9.5') ? 'bgs-gold' : 'bgs';
    } else if (grader === 'CGC') {
      cardCls = pristine ? 'slab-cgc-pristine' : e.grade === 10 ? 'slab-cgc-10' : '';
      badgeCls = pristine ? 'cgc-pristine' : 'cgc';
    } else {
      cardCls = pristine ? 'slab-tag-pristine' : e.grade === 10 ? 'slab-tag-10' : '';
      badgeCls = pristine ? 'tag-pristine' : 'tag';
    }
    return { grader, disp, blackLabel, pristine, tagScore, short, fullLabel, cardCls, badgeCls };
  }

  function openGradePicker(key) {
    const binder = load('ppb_binder', {});
    const e = binder[key];
    if (!e || e.grade) return;
    const basePrice = e.basePrice ?? e.price;
    const br = getBankroll();
    const setMeta = S.sets.find((s) => s.name === e.set);
    const era = P.eraOfSet(setMeta || e.set);
    const eraInfo = P.ERA_META[era];
    const cent = P.centeringMeta ? P.centeringMeta(e) : null;

    $('#gradeTitle').textContent = 'Submit Card for Grading';
    $('#gradeCloseBtn').disabled = false;
    $('#gradeCloseBtn').textContent = 'Cancel';

    const evSum = P.gradeEvSummary ? P.gradeEvSummary(basePrice, era, cent?.id) : null;
    const bestGid = evSum?.best?.grader?.id || 'PSA';
    const fmtEv = (n) => `${n >= 0 ? '+' : '-'}${money(Math.abs(n))}`;

    const opts = ['PSA', 'BGS', 'CGC', 'TAG'].map((gid) => {
      const pv = evSum?.byGrader?.[gid] || P.graderPreview(basePrice, gid, era, cent?.id);
      const canAfford = br >= pv.fee;
      const isBestEv = gid === bestGid && (pv.expectedNetProfit >= -3);
      const evCls = pv.expectedNetProfit >= 2 ? 'pos' : pv.expectedNetProfit >= -3 ? 'mid' : 'neg';
      const topLine = `<b>${pv.topLabel}:</b> ${pv.topMult}x (${money(pv.topValue)})`;
      const second = pv.tiers[1];
      const secLine = second ? `<div><b>${second.short}:</b> ${second.mult}x (${Math.round(second.weight * 100)}%)</div>` : '';
      return `<div class="grader-opt g-${gid.toLowerCase()} ${isBestEv ? 'best-ev' : ''}">
        <div class="grader-name"><span>${pv.grader.name}${isBestEv ? ' <span class="ev-best-tag">⭐ Best EV</span>' : ''}</span><span class="grader-fee">${money(pv.fee)}</span></div>
        <div class="grader-desc">${esc(pv.grader.tagline)}</div>
        <div class="grader-odds">
          <div>${topLine}</div>
          ${secLine}
          <div><b>Gem+ Rate:</b> <span style="color:${cent?.id === 'gem' ? '#56f5ff' : cent?.id === 'oc' ? '#ff8a8a' : 'inherit'};font-weight:800">${pv.gemRatePct}%</span> (${eraInfo.id})</div>
          <div class="grader-ev-line ${evCls}">Avg EV: <b>${fmtEv(pv.expectedNetProfit)}</b> <span class="muted">(avg slab ${money(pv.expectedSlabValue)})</span></div>
        </div>
        <button class="btn primary small" data-submit-grader="${gid}" ${!canAfford ? 'disabled' : ''}>
          ${canAfford ? `Grade w/ ${pv.grader.name} (${money(pv.fee)})` : `Need ${money(pv.fee)}`}
        </button>
      </div>`;
    }).join('');

    const centBadgeHtml = cent
      ? `<span class="era-pill" style="border-color:${cent.color};color:${cent.color};margin-left:4px">🎯 ${esc(cent.label)} · ${esc(cent.tip)}</span>`
      : '';

    const evBannerHtml = evSum ? (() => {
      const b = evSum.best;
      if (evSum.verdict === 'yes') {
        return `<div class="grade-ev-banner yes">✅ <b>Worth Grading!</b> Best EV: <b>${b.grader.name}</b> averages <b style="color:var(--win)">${fmtEv(b.expectedNetProfit)}</b> net profit (${b.gemRatePct}% Gem+ odds).</div>`;
      }
      if (evSum.verdict === 'coinflip') {
        return `<div class="grade-ev-banner mid">⚖️ <b>Toss-Up to Grade:</b> Best EV is <b>${b.grader.name}</b> (${fmtEv(b.expectedNetProfit)} avg) — worth a shot if chasing a ${esc(b.topLabel)}!</div>`;
      }
      return `<div class="grade-ev-banner no">⚠️ <b>Keep Raw:</b> Grading averages <b>${fmtEv(b.expectedNetProfit)}</b> (best: ${b.grader.name}) — grading fee outweighs raw value unless you hit a lucky 10.</div>`;
    })() : '';

    $('#gradeStage').innerHTML = `
      <div class="grade-preview">
        <img src="${hdImg(e.large || e.img, e.img)}" alt="">
        <div>
          <div style="font-weight:900;font-size:16px">${esc(e.name)}</div>
          <div class="muted small">${esc(e.set || '')}${e.number ? ' · #' + esc(e.number) : ''} · ${esc(e.rarity || '')}</div>
          <div class="small" style="margin-top:4px">Raw value: <b style="color:var(--win)">${money(basePrice)}</b> · Bankroll: <b>${money(br)}</b></div>
          <div style="margin-top:5px;display:flex;flex-wrap:wrap;gap:5px"><span class="era-pill">${esc(eraInfo.label)} · ${esc(eraInfo.note)}</span>${centBadgeHtml}</div>
        </div>
      </div>
      ${evBannerHtml}
      <div class="grader-grid">${opts}</div>`;

    $('#gradeStage').querySelectorAll('button[data-submit-grader]').forEach((btn) => {
      btn.onclick = () => submitGrade(key, btn.dataset.submitGrader, era);
    });
    $('#gradeModal').classList.remove('hidden');
  }

  async function submitGrade(key, graderId, era = 'modern') {
    const binder = load('ppb_binder', {});
    const e = binder[key];
    if (!e || e.grade) return;
    const basePrice = e.basePrice ?? e.price;
    const fee = P.gradingFeeFor(basePrice, graderId);
    if (getBankroll() < fee) return;
    const cent = P.centeringMeta ? P.centeringMeta(e) : null;

    addBankroll(-fee);
    if (e.qty > 1) { e.qty--; S.dirtyBinder.add(key); }
    else { delete binder[key]; S.dirtyBinder.delete(key); S.deletedBinder.add(key); }

    const result = P.rollGrade(basePrice, graderId, era, cent?.id);
    if (result.grade === 10 || result.blackLabel || result.pristine) vibrate([35, 30, 80]);
    else vibrate(18);
    const dispClean = String(result.disp).replace('.', '_');
    const suffix = `${graderId.toLowerCase()}${dispClean}${result.blackLabel ? 'bl' : result.pristine ? 'p' : ''}${result.tagScore ? '-' + result.tagScore : ''}`;
    const slabKey = `${key}-${suffix}`.slice(0, 80);
    const variantStr = result.tagScore ? `${result.label} · ${result.tagScore}/1000` : result.label;
    const slab = binder[slabKey] || {
      ...e, id: slabKey, qty: 0,
      grade: result.grade, disp: result.disp, grader: graderId,
      blackLabel: !!result.blackLabel, pristine: !!result.pristine,
      tagScore: result.tagScore || null, cert: result.cert,
      eraLabel: result.eraLabel, gemRatePct: result.gemRatePct,
      subgrades: result.subgrades || null,
      gradeLabel: variantStr,
      variant: variantStr.slice(0, 60),
      basePrice, price: result.gradedPrice, last: Date.now(),
    };
    slab.qty++; slab.last = Date.now(); slab.price = result.gradedPrice;
    binder[slabKey] = slab;
    S.dirtyBinder.add(slabKey);
    S.deletedBinder.delete(slabKey);
    save('ppb_binder', binder);
    scheduleCloudSync();
    addCollectorXP(35, 'Grading a card');
    reportSlabToPopReport(slabKey, slab);
    if (result.grade === 10 || result.pristine || result.blackLabel || result.gradedPrice >= 25) {
      broadcastGlobalHit({
        action: 'graded',
        name: slab.name,
        set: slab.set,
        rarity: slab.rarity,
        tier: slab.tier || 'special',
        price: result.gradedPrice,
        img: slab.img,
        large: slab.large || slab.img,
        badge: result.blackLabel ? '🖤 BGS 10 BL' : result.pristine ? '✨ CGC 10 PRISTINE' : `${graderId} ${result.disp}`,
        grader: graderId,
        grade: result.grade,
        disp: result.disp,
        blackLabel: !!result.blackLabel,
        pristine: !!result.pristine,
        tagScore: result.tagScore || 0,
      });
    }

    const boxCls = graderId === 'BGS' ? 'bgs-gold' : graderId === 'CGC' ? 'cgc-slab' : graderId === 'TAG' ? 'tag-slab' : '';
    $('#gradeTitle').textContent = graderId === 'TAG'
      ? 'Running TAG 1000-pt laser surface scan…'
      : graderId === 'BGS'
        ? 'Scoring Beckett quad subgrades (C/E/Co/S)…'
        : `Inspecting centering, corners & surface (${graderId})…`;
    $('#gradeCloseBtn').disabled = true;
    $('#gradeCloseBtn').textContent = 'Done';
    $('#gradeStage').innerHTML = `<div class="slab-box ${boxCls}"><div class="slab-header">${graderId} GRADING…</div><img src="${hdImg(e.large || e.img, e.img)}" alt=""></div><div class="muted small">Fee paid: ${money(fee)} · ${esc(result.eraLabel)}</div>`;
    await sleep(1100);

    const isBig = result.grade === 10 || result.pristine || result.blackLabel;
    const delta = result.gradedPrice - basePrice - fee;
    const headline = result.blackLabel
      ? '👑 BGS 10 BLACK LABEL!!'
      : result.pristine
        ? `💎 ${result.label}!!`
        : result.grade === 10 ? `🏆 ${result.label}!!` : `${result.label}!`;
    const subReport = result.subgrades
      ? `<div class="tag-report">
          <div><span class="tk">CENTER</span><span class="tv">${result.subgrades.centering}</span></div>
          <div><span class="tk">CORNERS</span><span class="tv">${result.subgrades.corners}</span></div>
          <div><span class="tk">EDGES</span><span class="tv">${result.subgrades.edges}</span></div>
          <div><span class="tk">SURFACE</span><span class="tv">${result.subgrades.surface}</span></div>
        </div>`
      : '';

    $('#gradeTitle').textContent = headline;
    $('#gradeStage').innerHTML = `
      ${realSlabHTML({ imgUrl: e.large || e.img, smallUrl: e.img, name: e.name, set: e.set, number: e.number, grader: graderId, disp: result.disp, blackLabel: !!result.blackLabel, pristine: !!result.pristine, tagScore: result.tagScore, cert: result.cert, subgrades: result.subgrades })}
      ${subReport}
      <div class="cert-line">Cert #${result.cert} · ${esc(result.eraLabel)} · ${result.gemRatePct}% Gem-10 Rate</div>
      <div><b>${esc(e.name)}</b> · Raw ${money(basePrice)} → <b>${money(result.gradedPrice)}</b> (${result.mult}x)</div>
      <div class="grade-delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : '-'}${money(Math.abs(delta))} net after ${money(fee)} fee</div>`;
    $('#gradeCloseBtn').disabled = false;
    recordQuest('grade', 1);
    if (isBig) { Confetti.burst(result.blackLabel ? 220 : result.pristine ? 170 : 120); Confetti.shake(); SFX.hit('special', 100); }
    else if (result.grade === 9 || result.disp === '9.5') { Confetti.burst(45); SFX.hit('ultra', 20); }
    else SFX.flip();
    renderBinder();
  }

  // ---------------- Slab Crack-Out & Crossover Grading ----------------
  function openSlabUpgradeModal(key) {
    const binder = load('ppb_binder', {});
    const e = binder[key];
    if (!e || !e.grade) return;
    const sm = slabMeta(e);
    const basePrice = e.basePrice ?? Math.max(0.5, +(e.price / 2).toFixed(2));
    const br = getBankroll();
    const setMeta = S.sets.find((s) => s.name === e.set);
    const era = P.eraOfSet(setMeta || e.set);
    const eraInfo = P.ERA_META[era];
    const others = ['PSA', 'BGS', 'CGC', 'TAG'].filter((g) => g !== sm.grader);

    $('#gradeTitle').textContent = 'Crack-Out or Crossover Slab';
    $('#gradeCloseBtn').disabled = false;
    $('#gradeCloseBtn').textContent = 'Cancel';

    const opts = others.map((gid) => {
      const pv = P.graderPreview(basePrice, gid, era);
      const canAfford = br >= pv.fee;
      return `<div class="grader-opt g-${gid.toLowerCase()}">
        <div class="grader-name"><span>Cross → ${pv.grader.name}</span><span class="grader-fee">${money(pv.fee)}</span></div>
        <div class="grader-desc">${esc(pv.grader.tagline)}</div>
        <div class="grader-odds">
          <div><b>Top Upside:</b> ${pv.topLabel} (${money(pv.topValue)})</div>
          <div><b>Gem+ Rate:</b> ${pv.gemRatePct}% (${eraInfo.id})</div>
        </div>
        <button class="btn primary small" data-cross-grader="${gid}" ${!canAfford ? 'disabled' : ''}>
          ${canAfford ? `Submit Crossover (${money(pv.fee)})` : `Need ${money(pv.fee)}`}
        </button>
      </div>`;
    }).join('');

    $('#gradeStage').innerHTML = `
      <div class="grade-preview">
        <img src="${hdImg(e.large || e.img, e.img)}" alt="">
        <div>
          <div style="font-weight:900;font-size:16px">${esc(e.name)}</div>
          <div class="muted small">${esc(sm.fullLabel)} · Current value <b style="color:var(--win)">${money(e.price)}</b> (Raw ${money(basePrice)})</div>
          <div style="margin-top:5px"><span class="era-pill">${esc(eraInfo.label)}</span></div>
        </div>
      </div>
      <div class="crack-box">
        <div>
          <div style="font-weight:800;font-size:14px">🔨 Crack Open to Raw (Free)</div>
          <div class="muted small">Break this slab back to a raw card (${money(basePrice)}) so you can re-grade it fresh with any company.</div>
        </div>
        <button id="crackRawBtn" class="btn small">Crack to Raw</button>
      </div>
      <div class="cross-note">🛡️ <b>Min-Value Crossover Protection:</b> Submitting to another company only cracks &amp; re-slabs if the new grade beats or ties ${money(e.price)}. If lower, your ${esc(sm.short)} stays safe!</div>
      <div class="grader-grid">${opts}</div>`;

    $('#crackRawBtn').onclick = () => crackSlabToRaw(key);
    $('#gradeStage').querySelectorAll('button[data-cross-grader]').forEach((btn) => {
      btn.onclick = () => submitCrossover(key, btn.dataset.crossGrader, era);
    });
    $('#gradeModal').classList.remove('hidden');
  }

  function crackSlabToRaw(key) {
    const binder = load('ppb_binder', {});
    const e = binder[key];
    if (!e || !e.grade) return;
    const basePrice = e.basePrice ?? Math.max(0.5, +(e.price / 2).toFixed(2));
    if (e.qty > 1) { e.qty--; S.dirtyBinder.add(key); }
    else { delete binder[key]; S.dirtyBinder.delete(key); S.deletedBinder.add(key); }
    const rawKey = (e.cardId || key.split('-')[0]) + (e.reverse ? '-rev' : '');
    const raw = binder[rawKey] || {
      ...e, id: rawKey, qty: 0, grade: 0, disp: null, grader: null, blackLabel: false, pristine: false,
      tagScore: null, cert: null, subgrades: null, gradeLabel: '', variant: e.reverse ? 'Reverse Holo' : 'Standard',
      price: basePrice, basePrice, last: Date.now(),
    };
    raw.qty++; raw.last = Date.now(); raw.price = basePrice; raw.basePrice = basePrice;
    binder[rawKey] = raw;
    S.dirtyBinder.add(rawKey);
    S.deletedBinder.delete(rawKey);
    save('ppb_binder', binder);
    updateBinderBadge();
    scheduleCloudSync();
    SFX.crack();
    recordQuest('grade', 1);
    $('#gradeModal').classList.add('hidden');
    showToast(`🔨 Cracked ${e.name} open to raw (${money(basePrice)}) — ready to re-grade!`, 'info');
    renderBinder();
  }

  async function submitCrossover(key, targetGraderId, era = 'modern') {
    const binder = load('ppb_binder', {});
    const e = binder[key];
    if (!e || !e.grade) return;
    const oldSm = slabMeta(e);
    const basePrice = e.basePrice ?? Math.max(0.5, +(e.price / 2).toFixed(2));
    const fee = P.gradingFeeFor(basePrice, targetGraderId);
    if (getBankroll() < fee) return;
    addBankroll(-fee);

    const res = P.rollCrossover(basePrice, e.price, targetGraderId, era);
    $('#gradeTitle').textContent = `Evaluating ${oldSm.short} → ${targetGraderId} Crossover…`;
    $('#gradeCloseBtn').disabled = true;
    $('#gradeCloseBtn').textContent = 'Done';
    $('#gradeStage').innerHTML = `<div class="slab-box"><div class="slab-header">${targetGraderId} CROSSOVER REVIEW…</div><img src="${hdImg(e.large || e.img, e.img)}" alt=""></div><div class="muted small">Fee paid: ${money(fee)} · Minimum target value: ${money(e.price)}</div>`;
    await sleep(1100);

    recordQuest('grade', 1);
    if (!res.crossed) {
      $('#gradeTitle').textContent = `Did Not Cross (${res.label})`;
      $('#gradeStage').innerHTML = `
        <div class="slab-box"><div class="slab-header">${esc(oldSm.fullLabel)} (KEPT SAFE)</div><img src="${hdImg(e.large || e.img, e.img)}" alt=""></div>
        <div class="muted small">${targetGraderId} graded it <b>${esc(res.label)}</b> (${money(res.gradedPrice)}), below your current ${esc(oldSm.short)} (${money(e.price)}).</div>
        <div class="grade-delta down">Kept original slab · -${money(fee)} review fee</div>`;
      $('#gradeCloseBtn').disabled = false;
      SFX.flip();
      renderBinder();
      return;
    }

    // Crossover succeeded! Replace one copy of old slab with new slab
    if (e.qty > 1) { e.qty--; S.dirtyBinder.add(key); }
    else { delete binder[key]; S.dirtyBinder.delete(key); S.deletedBinder.add(key); }
    const baseCardKey = (e.cardId || key.split('-')[0]) + (e.reverse ? '-rev' : '');
    const dispClean = String(res.disp).replace('.', '_');
    const suffix = `${targetGraderId.toLowerCase()}${dispClean}${res.blackLabel ? 'bl' : res.pristine ? 'p' : ''}${res.tagScore ? '-' + res.tagScore : ''}`;
    const slabKey = `${baseCardKey}-${suffix}`.slice(0, 80);
    const variantStr = res.tagScore ? `${res.label} · ${res.tagScore}/1000` : res.label;
    const slab = binder[slabKey] || {
      ...e, id: slabKey, qty: 0, grade: res.grade, disp: res.disp, grader: targetGraderId,
      blackLabel: !!res.blackLabel, pristine: !!res.pristine, tagScore: res.tagScore || null,
      cert: res.cert, eraLabel: res.eraLabel, gemRatePct: res.gemRatePct, subgrades: res.subgrades || null,
      gradeLabel: variantStr, variant: variantStr.slice(0, 60), basePrice, price: res.gradedPrice, last: Date.now(),
    };
    slab.qty++; slab.last = Date.now(); slab.price = res.gradedPrice;
    binder[slabKey] = slab;
    S.dirtyBinder.add(slabKey); S.deletedBinder.delete(slabKey);
    save('ppb_binder', binder);
    scheduleCloudSync();

    const gain = res.gradedPrice - e.price - fee;
    $('#gradeTitle').textContent = `🏆 CROSSED OVER TO ${res.label}!!`;
    $('#gradeStage').innerHTML = `
      ${realSlabHTML({ imgUrl: e.large || e.img, smallUrl: e.img, name: e.name, set: e.set, number: e.number, grader: targetGraderId, disp: res.disp, blackLabel: !!res.blackLabel, pristine: !!res.pristine, tagScore: res.tagScore, cert: res.cert, subgrades: res.subgrades })}
      <div><b>${esc(e.name)}</b> · ${esc(oldSm.short)} (${money(e.price)}) → <b style="color:var(--win)">${money(res.gradedPrice)}</b></div>
      <div class="grade-delta ${gain >= 0 ? 'up' : 'down'}">${gain >= 0 ? '+' : '-'}${money(Math.abs(gain))} net after ${money(fee)} fee</div>`;
    $('#gradeCloseBtn').disabled = false;
    SFX.crack();
    Confetti.burst(150); Confetti.shake(); SFX.hit('special', 100);
    renderBinder();
  }

  // ---------------- Trophy Showcase & Singles Shop ----------------
  function getShowcaseIds() {
    const ids = load('ppb_showcase', []);
    return Array.isArray(ids) ? ids.slice(0, 6) : [];
  }

  function toggleShowcasePin(key) {
    let ids = getShowcaseIds();
    if (ids.includes(key)) {
      ids = ids.filter((x) => x !== key);
      save('ppb_showcase', ids);
      showToast('Removed from Trophy Showcase', 'info');
    } else {
      if (ids.length >= 6) ids.shift();
      ids.push(key);
      save('ppb_showcase', ids);
      showToast('⭐ Pinned to your 6-Slot Trophy Showcase & Public Profile!', 'win');
    }
    scheduleCloudSync();
    if ($('#view-binder')?.classList.contains('active')) renderBinder();
  }

  function renderShowcase(binderMap) {
    const wrap = $('#showcaseWrap');
    if (!wrap) return;
    const sealedMap = new Map(getSealedVault().map((it) => [it.uid, it]));
    const ids = getShowcaseIds().filter((id) => binderMap[id] || sealedMap.has(id));
    if (!ids.length) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    wrap.innerHTML = `
      <div class="showcase-head">
        <span class="k" style="color:var(--yellow)">🏆 Trophy Showcase (${ids.length} / 6 Pinned)</span>
        <span class="muted small">Tap ★ on any Binder card, slab, or Sealed Box to customize your 3D display shelf</span>
      </div>
      <div class="showcase-grid">
        ${ids.map((id) => {
          if (sealedMap.has(id)) {
            const it = sealedMap.get(id);
            const q = P.sealedMarketQuote(it.setId, it.basePrice);
            const setObj = S.sets.find((s) => s.id === it.setId);
            const logoImg = it.logo || setObj?.images?.logo || '';
            const packImg = (it.setId && P.realPackArtUrl) ? P.realPackArtUrl(it.setId, 0) : '';
            const isMulti = it.kind === 'box' || it.kind === 'bundle';
            const art = isMulti
              ? boosterBoxArtHTML(it.setName, logoImg, packImg, it.setId, it.kind, true)
              : `<img src="${esc(img(packImg || logoImg))}" alt="${esc(it.setName)}">`;
            return `<div class="bcard is-sealed-pin">
              <div class="bframe foil-tilt sealed-showcase-frame" data-sc-zoom="${esc(id)}">
                <button type="button" class="pin-btn on" data-pin="${esc(id)}" title="Unpin from Showcase">★</button>
                <span class="slab-badge psa10">${it.kind === 'box' ? '36-PK BOX' : it.kind === 'bundle' ? '6-PK BUNDLE' : 'SEALED PK'}</span>
                ${art}
              </div>
              <div class="meta"><span class="n">${esc(it.setName)} ${esc(sealedKindLabel(it.kind))}</span><span class="p">${money(q.currentPrice)}</span></div>
            </div>`;
          }
          const e = binderMap[id];
          const sm = slabMeta(e);
          const slabCaseCls = sm ? `is-slab-card slab-case-${sm.grader.toLowerCase()} ${sm.cardCls || ''}` : '';
          const wellTabs = sm ? '<span class="mini-slab-tab tl"></span><span class="mini-slab-tab tr"></span><span class="mini-slab-tab bl"></span><span class="mini-slab-tab br"></span><span class="mini-slab-sheen"></span>' : '';
          return `<div class="bcard ${slabCaseCls}">
            ${sm ? compactSlabHeaderHTML(sm, e) : ''}
            <div class="bframe ${sm ? 'slab-well ' : ''}foil-tilt" data-sc-zoom="${esc(id)}">
              <button type="button" class="pin-btn on" data-pin="${esc(id)}" title="Unpin from Showcase">★</button>
              ${wellTabs}
              <img src="${hdImg(e.large || e.img, e.img)}" alt="${esc(e.name)}">
            </div>
            <div class="meta"><span class="n">${esc(e.name)}</span><span class="p">${money(e.price)}</span></div>
          </div>`;
        }).join('')}
      </div>`;
    wrap.querySelectorAll('[data-pin]').forEach((btn) => {
      btn.onclick = (ev) => { ev.stopPropagation(); toggleShowcasePin(btn.dataset.pin); };
    });
    wrap.querySelectorAll('[data-sc-zoom]').forEach((el) => {
      el.onclick = () => {
        const key = el.dataset.scZoom;
        if (sealedMap.has(key)) {
          const entry = sealedItemToShowcaseEntry(sealedMap.get(key));
          const setObj = S.sets.find((s) => s.id === sealedMap.get(key).setId);
          if (entry) {
            openZoomCard({
              imgUrl: entry.img || setObj?.images?.logo || '',
              name: entry.name,
              rarity: entry.rarity,
              variant: 'Sealed Collector Vault',
              price: entry.price,
              setName: entry.set,
              source: 'Trophy Showcase (Sealed)',
            });
          }
          return;
        }
        const e = binderMap[key];
        if (!e) return;
        const sm = slabMeta(e);
        openZoomCard({
          imgUrl: e.large || e.img, smallUrl: e.img, name: e.name, number: e.number, rarity: e.rarity,
          variant: sm ? sm.fullLabel : e.variant, price: e.price,
          source: sm ? `${sm.fullLabel}${e.cert ? ' · Cert #' + e.cert : ''} (Raw ${money(e.basePrice ?? e.price)})` : e.source,
          breakdown: e.breakdown, updatedAt: e.updatedAt,
          tcgUrl: e.tcgUrl, setName: e.set, grade: e.grade, slabLabel: sm?.fullLabel || '',
          slabObj: sm ? { ...sm, cert: e.cert, subgrades: e.subgrades } : null,
          binderKey: e.id,
        });
      };
    });
  }

  function buyMissingCard(cardObj) {
    if (!cardObj) return;
    const price = +(Number(cardObj.price) || 0.1).toFixed(2);
    if (getBankroll() < price) {
      showToast(`Need ${money(price)} to buy ${cardObj.name}!`, 'warn');
      return;
    }
    addBankroll(-price);
    const binder = load('ppb_binder', {});
    const key = cardObj.cardId;
    const e = binder[key] || {
      id: key, cardId: cardObj.cardId, name: cardObj.name, number: cardObj.number,
      set: cardObj.set, img: cardObj.img, large: cardObj.large, rarity: cardObj.rarity,
      reverse: false, variant: 'Standard', source: cardObj.source || 'Singles Market',
      breakdown: cardObj.breakdown || null, tcgUrl: cardObj.tcgUrl || '', updatedAt: cardObj.updatedAt || '',
      price, basePrice: price, grade: 0, qty: 0, tier: cardObj.tier || 'rare',
    };
    e.qty++; e.last = Date.now();
    binder[key] = e;
    S.dirtyBinder.add(key); S.deletedBinder.delete(key);
    save('ppb_binder', binder);
    updateBinderBadge();
    scheduleCloudSync();
    SFX.cash();
    recordQuest('buy', 1);
    showToast(`🛒 Bought ${cardObj.name} for ${money(price)} — added to Binder!`, 'win');
    renderBinder();
  }

  let binderLoadToken = 0;
  async function renderBinder() {
    const token = ++binderLoadToken;
    const binderMap = load('ppb_binder', {});
    const allCards = Object.values(binderMap);
    const showcaseSet = new Set(getShowcaseIds());
    renderShowcase(binderMap);
    const total = allCards.reduce((a, e) => a + e.price * e.qty, 0);
    const count = allCards.reduce((a, e) => a + e.qty, 0);
    const dupes = allCards.reduce((a, e) => a + Math.max(0, e.qty - 1), 0);
    const slabsCount = allCards.filter((e) => e.grade > 0).reduce((a, e) => a + e.qty, 0);

    const bySet = new Map();
    for (const e of allCards) {
      const sName = e.set || 'Other Sets';
      if (!bySet.has(sName)) bySet.set(sName, []);
      bySet.get(sName).push(e);
    }
    const msClaimsNow = getMasterSetClaims();
    const setList = [...bySet.entries()].map(([name, cards]) => {
      const val = cards.reduce((a, e) => a + e.price * e.qty, 0);
      const uniqueIdSet = new Set(cards.map((e) => e.cardId || String(e.id || '').split('-')[0]));
      const meta = S.sets.find((s) => s.name === name);
      const totalInSet = meta?.total || 0;
      const pct = totalInSet ? Math.min(100, Math.round((uniqueIdSet.size / totalInSet) * 100)) : 0;
      const unclaimed = totalInSet
        ? (P.MASTER_SET_MILESTONES || []).filter((m) => pct >= m.pct && !msClaimsNow[`${name}:${m.pct}`])
        : [];
      return {
        name,
        id: meta?.id || '',
        series: meta?.series || 'Other',
        era: eraBucketOf(meta?.series),
        releaseDate: meta?.releaseDate || '',
        cards,
        val,
        uniqueIds: uniqueIdSet.size,
        uniqueIdSet,
        totalInSet,
        pct,
        unclaimed,
        logo: meta?.images?.logo || '',
      };
    });

    const setSortMode = S.binderSetSort || 'value';
    setList.sort((a, b) => {
      if (setSortMode === 'pct') return (b.pct - a.pct) || (b.val - a.val);
      if (setSortMode === 'name') return a.name.localeCompare(b.name);
      if (setSortMode === 'newest') return (b.releaseDate || '').localeCompare(a.releaseDate || '') || (b.val - a.val);
      return (b.unclaimed.length - a.unclaimed.length) || (b.val - a.val);
    });

    if (S.binderSet !== 'all' && !bySet.has(S.binderSet)) S.binderSet = 'all';
    if (S.binderShowMissing && S.binderSet === 'all' && setList.length) {
      S.binderSet = setList[0].name;
    }
    $('#showMissingBtn').classList.toggle('on', S.binderShowMissing);
    $('#showMissingBtn').textContent = S.binderShowMissing ? '✓ Hide Missing Checklist' : '🔍 Show Missing & Shop';
    $('#binderMoreBtn')?.classList.toggle('on', S.binderShowMissing);
    $('#binderGridModeBtn')?.classList.toggle('on', !S.binderNinePocket && !S.binderShelfMode);
    $('#binder9PocketBtn')?.classList.toggle('on', !!S.binderNinePocket);
    $('#binderShelfModeBtn')?.classList.toggle('on', !!S.binderShelfMode);

    const svVal = sealedVaultValue();
    $('#binderSummary').textContent = `${count} cards across ${setList.length} set${setList.length === 1 ? '' : 's'} · ${slabsCount} graded slab${slabsCount === 1 ? '' : 's'} · Binder ${money(total)}${svVal > 0 ? ` · Sealed ${money(svVal)}` : ''} · Net worth ${money(totalNetWorth())}`;
    $('#sellDupesBtn').textContent = dupes ? `Sell ${dupes} Dupes` : 'No Dupes';
    $('#sellDupesBtn').disabled = !dupes;

    // 🎁 Top Claimable Master Set Rewards Banner (1-click claim without hunting through sets!)
    const claimsBar = $('#binderClaimsBar');
    const allUnclaimed = setList.flatMap((st) => st.unclaimed.map((m) => ({ setName: st.name, m })));
    if (claimsBar) {
      if (allUnclaimed.length) {
        const totalReward = allUnclaimed.reduce((a, x) => a + x.m.reward, 0);
        claimsBar.classList.remove('hidden');
        claimsBar.innerHTML = `
          <div>
            <b style="color:var(--yellow)">🎁 ${allUnclaimed.length} Master Set Reward${allUnclaimed.length === 1 ? '' : 's'} Ready!</b>
            <span class="muted small"> (${money(totalReward)} waiting to claim)</span>
          </div>
          <div class="binder-claims-btns">
            ${allUnclaimed.slice(0, 6).map((x) => `<button type="button" class="ms-claim-btn" data-top-ms-set="${esc(x.setName)}" data-top-ms-pct="${x.m.pct}">Claim ${x.m.emoji} ${esc(x.setName)} ${x.m.pct}% (+$${x.m.reward})</button>`).join('')}
          </div>`;
        claimsBar.querySelectorAll('[data-top-ms-set]').forEach((btn) => {
          btn.onclick = () => claimMasterMilestone(btn.dataset.topMsSet, Number(btn.dataset.topMsPct));
        });
      } else {
        claimsBar.classList.add('hidden');
        claimsBar.innerHTML = '';
      }
    }

    const shelf = $('#binderSetTabs');
    updateEraPassportBadge();
    if (!setList.length && S.binderFilter !== 'wishlist' && S.binderFilter !== 'sealed' && S.binderFilter !== 'eras') {
      shelf.innerHTML = '';
      shelf.classList.add('hidden');
      $('#binderCoverGrid')?.classList.add('hidden');
      $('#binderSections')?.classList.remove('hidden');
      S.binderSelectMode = false; S.binderSelected.clear();
      $('#selectModeBtn')?.classList.remove('on');
      if ($('#selectModeBtn')) $('#selectModeBtn').textContent = '☑️ Bulk / Grade';
      $('#massSellBar')?.classList.add('hidden');
      if (S.binderNinePocket) {
        renderNinePocketBinderSheet($('#binderSections'), [], 'Collector Ring Binder — Empty Sheet');
      } else {
        $('#binderSections').innerHTML = '<div class="empty">Win a pack battle, open Prof. Oak\'s 💌 Gift Pack, or rip a Booster Box to start filling your Set Binders!</div>';
      }
      return;
    }
    shelf.classList.toggle('hidden', !setList.length);

    // Era filter counts (only show Eras that have owned cards)
    const eraCounts = { all: setList.length };
    for (const st of setList) eraCounts[st.era] = (eraCounts[st.era] || 0) + 1;
    if (!S.binderEra || (S.binderEra !== 'all' && !eraCounts[S.binderEra])) S.binderEra = 'all';
    const eraFilteredSets = S.binderEra === 'all' ? setList : setList.filter((st) => st.era === S.binderEra);

    // Jump-to-Set grouped <select> by Era
    const byEraMap = new Map();
    for (const st of setList) {
      const lbl = ERA_BUCKETS.find((eb) => eb.id === st.era)?.label || st.series;
      if (!byEraMap.has(lbl)) byEraMap.set(lbl, []);
      byEraMap.get(lbl).push(st);
    }
    const setMktTagInfo = (st) => {
      const sObj = S.sets.find((s) => s.id === st.id || s.name === st.name) || { id: st.id || '', name: st.name || '' };
      const sig = setMarketSignal(sObj);
      if (!sig) return null;
      if (sig.boomPct > 0) return { cls: 'boom', txt: `📈 +${sig.boomPct}%`, opt: ` · 📈 +${sig.boomPct}% SELL` };
      if (sig.dipPct > 0) return { cls: 'dip', txt: '🛡️ DIP', opt: ` · 🛡️ -${sig.dipPct}% DIP (HOLD)` };
      return null;
    };

    const jumpOpts = `<option value="all" ${S.binderSet === 'all' ? 'selected' : ''}>📚 All Sets (${setList.length}) · ${money(total)}</option>` +
      [...byEraMap.entries()].map(([eraLbl, list]) =>
        `<optgroup label="${esc(eraLbl)}">${list.map((st) => {
          const mt = setMktTagInfo(st);
          return `<option value="${esc(st.name)}" ${S.binderSet === st.name ? 'selected' : ''}>${st.unclaimed.length ? '🎁 ' : ''}${esc(st.name)} · ${st.uniqueIds}${st.totalInSet ? '/' + st.totalInSet + ' (' + st.pct + '%)' : ''} · ${money(st.val)}${mt ? mt.opt : ''}</option>`;
        }).join('')}</optgroup>`
      ).join('');

    const eraChipsHtml = ERA_BUCKETS
      .filter((eb) => eb.id === 'all' || (eraCounts[eb.id] || 0) > 0)
      .map((eb) => `<button type="button" class="era-chip ${S.binderEra === eb.id ? 'on' : ''}" data-bera="${eb.id}">${eb.label} (${eraCounts[eb.id] || 0})</button>`)
      .join('');

    const stripHtml = `<button class="set-tab ${S.binderSet === 'all' ? 'on' : ''}" data-set="all">
        <div class="st-top"><b>All Sets (${setList.length})</b><span class="st-val">${money(total)}</span></div>
        <div class="muted small">${count} cards total</div>
      </button>` +
      eraFilteredSets.map((st) => {
        const mt = setMktTagInfo(st);
        return `
        <button class="set-tab ${S.binderSet === st.name ? 'on' : ''}" data-set="${esc(st.name)}">
          ${st.unclaimed.length ? `<span class="st-claim-dot" title="Master Set reward ready to claim!">🎁 +$${st.unclaimed.reduce((a, m) => a + m.reward, 0)}</span>` : ''}
          <div class="st-top">
            ${st.logo ? `<img src="${esc(img(st.logo))}" alt="">` : ''}
            <span class="st-val">${money(st.val)}</span>
          </div>
          <div style="font-size:12px;font-weight:800;max-width:168px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(st.name)}${mt ? `<span class="set-mkt-mini ${mt.cls}">${mt.txt}</span>` : ''}</div>
          <div class="muted small" style="font-size:10.5px">${st.uniqueIds}${st.totalInSet ? `/${st.totalInSet} (${st.pct}%)` : ' cards'}</div>
          ${st.totalInSet ? `<div class="st-prog"><div class="st-prog-fill" style="width:${st.pct}%"></div></div>` : ''}
        </button>`;
      }).join('');

    shelf.innerHTML = `
      <div class="binder-org-top">
        <div class="binder-era-chips">${eraChipsHtml}</div>
        <div class="binder-org-selects">
          <select id="binderSetJump" aria-label="Jump to any owned set">${jumpOpts}</select>
          <select id="binderSetSortSel" aria-label="Sort set shelf">
            <option value="value" ${setSortMode === 'value' ? 'selected' : ''}>Sets: Value</option>
            <option value="pct" ${setSortMode === 'pct' ? 'selected' : ''}>Sets: % Complete</option>
            <option value="newest" ${setSortMode === 'newest' ? 'selected' : ''}>Sets: Newest</option>
            <option value="name" ${setSortMode === 'name' ? 'selected' : ''}>Sets: A–Z</option>
          </select>
        </div>
      </div>
      <div class="binder-shelf-strip">${stripHtml}</div>`;

    shelf.querySelectorAll('[data-bera]').forEach((btn) => {
      btn.onclick = () => {
        S.binderEra = btn.dataset.bera;
        renderBinder();
      };
    });
    $('#binderSetJump')?.addEventListener('change', (e) => {
      S.binderSet = e.target.value;
      if (S.binderSet === 'all') S.binderShowMissing = false;
      renderBinder();
    });
    $('#binderSetSortSel')?.addEventListener('change', (e) => {
      S.binderSetSort = e.target.value;
      renderBinder();
    });
    shelf.querySelectorAll('.set-tab').forEach((btn) => {
      btn.onclick = () => {
        S.binderSet = btn.dataset.set;
        S.binderShelfMode = false;
        if (S.binderSet === 'all') S.binderShowMissing = false;
        renderBinder();
      };
    });

    // 📚 Visual Collector Binder Cover Shelf Mode
    const coverGrid = $('#binderCoverGrid');
    const shelfBtn = $('#binderShelfModeBtn');
    if (shelfBtn) {
      shelfBtn.classList.toggle('on', !!S.binderShelfMode);
    }
    if (coverGrid) {
      if (S.binderShelfMode) {
        coverGrid.classList.remove('hidden');
        $('#binderSections').classList.add('hidden');
        $('#massSellBar')?.classList.add('hidden');
        coverGrid.innerHTML = eraFilteredSets.map((st) => {
          const packThumb = (st.id && P.realPackArtUrl) ? P.realPackArtUrl(st.id, 0) : '';
          const claimTotal = st.unclaimed.reduce((a, m) => a + m.reward, 0);
          const mt = setMktTagInfo(st);
          return `<button type="button" class="binder-cover ${claimTotal > 0 ? 'has-claim' : ''}" data-open-cover="${esc(st.name)}">
            <div class="bc-top">
              ${st.logo ? `<img class="bc-logo" src="${esc(img(st.logo))}" alt="${esc(st.name)}" loading="lazy">` : `<b style="font-size:15px">${esc(st.name)}</b>`}
              ${packThumb ? `<img class="bc-pack-peek" src="${esc(img(packThumb))}" alt="" loading="lazy" onerror="this.remove()">` : ''}
            </div>
            <div class="bc-name">${esc(st.name)}${mt ? `<span class="set-mkt-mini ${mt.cls}">${mt.txt}</span>` : ''}</div>
            <div class="bc-stats">
              <span class="muted">${st.uniqueIds}${st.totalInSet ? ` / ${st.totalInSet} (${st.pct}%)` : ' cards'}</span>
              <span class="bc-val">${money(st.val)}</span>
            </div>
            ${st.totalInSet ? `<div class="bc-prog"><div class="bc-prog-fill" style="width:${st.pct}%"></div></div>` : ''}
            ${claimTotal > 0 ? `<span class="bc-claim-tag">🎁 +$${claimTotal} Master Set Reward Ready!</span>` : ''}
          </button>`;
        }).join('') || '<div class="empty" style="grid-column:1/-1">No sets in this era yet!</div>';
        coverGrid.querySelectorAll('[data-open-cover]').forEach((btn) => {
          btn.onclick = () => {
            S.binderSet = btn.dataset.openCover;
            S.binderShelfMode = false;
            renderBinder();
          };
        });
        return;
      }
      coverGrid.classList.add('hidden');
      $('#binderSections').classList.remove('hidden');
    }

    // ⭐ Dedicated Personal Chase Wishlist view
    if (S.binderFilter === 'wishlist') {
      const wl = getWishlist();
      const entries = Object.values(wl).sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
      const ownedIds = getOwnedCardIdSet();
      const secWrap = $('#binderSections');
      renderMassSellBar([], binderMap);
      if (!entries.length) {
        secWrap.innerHTML = '<div class="empty">Your Chase Wishlist is empty! Tap the <b>☆</b> star on any Top Chase card or missing Master Set card to track Grails &amp; get live alerts!</div>';
        return;
      }
      secWrap.innerHTML = `<div class="binder-set-sec">
        <div class="binder-set-head">
          <div class="bset-left"><div><div class="bset-title">⭐ Personal Chase Wishlist (${entries.length})</div><div class="bset-meta">Starred cards trigger live Grail Alerts in Shop Flash Deals, Sealed Market dips &amp; when pulled!</div></div></div>
        </div>
        <div class="binder-grid">
          ${entries.map((w) => {
            const owned = ownedIds.has(w.id);
            return `<div class="bcard ${owned ? 'slab-psa-10' : ''}">
              <div class="bframe" data-wl-zoom="${esc(w.id)}">
                <button type="button" class="wish-star on" data-wl-rm="${esc(w.id)}" title="Remove from Wishlist">★</button>
                <span class="missing-pill" style="color:${owned ? 'var(--win)' : 'var(--yellow)'}">${owned ? '✓ OWNED' : '🎯 HUNTING'}</span>
                <img src="${esc(img(w.img))}" alt="${esc(w.name)}" loading="lazy">
              </div>
              <div class="meta"><span class="n">#${esc(w.number || '')} ${esc(w.name)}</span><span class="p">${money(w.price || 0)}</span></div>
              <div class="meta"><span class="n">${esc(w.set || '')}</span></div>
              <div class="bcard-actions">
                ${w.setId ? `<button type="button" class="btn xs primary" data-wl-hunt="${esc(w.setId)}">Rip Set</button>` : ''}
                <button type="button" class="btn xs ghost" data-wl-rm="${esc(w.id)}">Remove</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
      secWrap.querySelectorAll('[data-wl-rm]').forEach((b) => {
        b.onclick = (ev) => { ev.stopPropagation(); toggleWishlistCard({ id: b.dataset.wlRm }); renderBinder(); };
      });
      secWrap.querySelectorAll('[data-wl-hunt]').forEach((b) => {
        b.onclick = () => {
          const sid = b.dataset.wlHunt;
          switchTab('battle');
          setBattleSubUI('packs');
          if ($('#setSelect') && S.sets.some((s) => s.id === sid)) { $('#setSelect').value = sid; selectSet(sid); }
        };
      });
      secWrap.querySelectorAll('[data-wl-zoom]').forEach((el) => {
        el.onclick = () => {
          const w = wl[el.dataset.wlZoom];
          if (w) openZoomCard({ imgUrl: w.large || w.img, name: w.name, number: w.number, rarity: w.rarity, price: w.price, setName: w.set, source: 'Personal Chase Wishlist' });
        };
      });
      return;
    }

    // 💼 Dedicated Sealed Product Shelf inside Binder
    if (S.binderFilter === 'sealed') {
      const items = getSealedVault();
      const secWrap = $('#binderSections');
      renderMassSellBar([], binderMap);
      const totalPaid = items.reduce((a, x) => a + (Number(x.paid) || 0), 0);
      const totalNow = items.reduce((a, x) => a + P.sealedMarketQuote(x.setId, x.basePrice).currentPrice, 0);
      const totalPL = totalNow - totalPaid;
      secWrap.innerHTML = `<div class="binder-set-sec">
        <div class="binder-set-head">
          <div class="bset-left">
            <div>
              <div class="bset-title">💼 Sealed Product Shelf (${items.length})</div>
              <div class="bset-meta">${items.length ? `Market <b>${money(totalNow)}</b> · P/L <b style="color:${totalPL >= 0 ? 'var(--win)' : '#ff7b7b'}">${totalPL >= 0 ? '+' : '-'}${money(Math.abs(totalPL))}</b> · Sell on a market spike or Crack Open anytime!` : 'No sealed packs or 36-pack boxes held yet.'}</div>
            </div>
          </div>
          <button type="button" class="btn primary small" id="binderGoSealedVaultBtn">🛒 Buy Sealed in Shop</button>
        </div>
        ${items.length ? `<div class="sealed-shelf-grid" id="binderSealedGrid">${renderSealedShelfCardsHTML(items)}</div>` : '<div class="empty">Your Sealed Shelf is empty! Head to <b>Shop → 💼 Sealed Vault</b> to buy sealed Booster Packs or 36-Pack Boxes.</div>'}
        <div id="binderSealedRevealWrap" class="hidden" style="margin-top:14px"></div>
      </div>`;
      $('#binderGoSealedVaultBtn')?.addEventListener('click', () => {
        switchTab('modes');
        S.modes.sub = 'sealed';
        renderModesUI();
      });
      bindSealedShelfEvents($('#binderSealedGrid'), $('#binderSealedRevealWrap'));
      return;
    }

    // 🌍 Era Completion Passport inside Binder
    if (S.binderFilter === 'eras') {
      const { rows, totalClaimable } = computeEraPassportProgress(binderMap);
      const secWrap = $('#binderSections');
      renderMassSellBar([], binderMap);
      const totalMedals = rows.reduce((a, r) => a + r.milestones.filter((m) => m.claimed).length, 0);
      const maxMedals = rows.length * (P.ERA_PASSPORT_MILESTONES?.length || 4);
      const totalUniqueAcross = rows.reduce((a, r) => a + r.uniqueCount, 0);
      secWrap.innerHTML = `<div class="binder-set-sec">
        <div class="binder-set-head">
          <div class="bset-left">
            <div>
              <div class="bset-title">🌍 Collector Era Completion Passport</div>
              <div class="bset-meta"><b>${totalUniqueAcross.toLocaleString()}</b> unique cards collected across 9 Pokémon TCG eras · <b>${totalMedals} / ${maxMedals}</b> Era Medals claimed${totalClaimable ? ` · <b style="color:var(--yellow)">🎁 ${totalClaimable} ready to claim!</b>` : ''}</div>
            </div>
          </div>
        </div>
        <div class="era-passport-grid">
          ${rows.map((r) => {
            const nextMs = r.milestones.find((m) => !m.claimed);
            const target = nextMs ? nextMs.count : 150;
            const pct = Math.min(100, Math.round((r.uniqueCount / target) * 100));
            return `<div class="era-pass-card" style="--era-accent:${esc(r.accent)}">
              <div class="era-pass-head">
                <img class="era-pass-mon" src="${esc(r.mon)}" alt="${esc(r.name)}" loading="lazy" onerror="this.remove()">
                <div style="min-width:0;flex:1">
                  <div class="era-pass-title">${r.emoji} ${esc(r.name)} <span class="muted small" style="font-weight:600">(${esc(r.years)})</span></div>
                  <div class="muted" style="font-size:11px;line-height:1.3">${esc(r.desc)}</div>
                </div>
                <div style="text-align:right;flex-shrink:0">
                  <div style="font-weight:900;font-size:15px;color:var(--yellow)">${r.uniqueCount} <span class="muted" style="font-size:11px;font-weight:600">cards</span></div>
                  <div class="muted" style="font-size:11px">${money(r.totalVal)}</div>
                </div>
              </div>
              <div class="era-prog-track"><div class="era-prog-fill" style="width:${pct}%"></div></div>
              <div class="era-pass-milestones">
                ${r.milestones.map((m) => {
                  if (m.claimed) return `<span class="era-ms-pill claimed">✓ ${m.emoji} ${m.count}</span>`;
                  if (m.ready) return `<button type="button" class="era-ms-claim" data-era-claim="${esc(r.id)}" data-era-cnt="${m.count}">🎁 Claim ${m.emoji} ${m.count} (+$${m.reward} · +${m.xp} XP)</button>`;
                  return `<span class="era-ms-pill" title="Collect ${m.count} unique cards from ${esc(r.name)} for +$${m.reward} & +${m.xp} XP">${m.emoji} ${m.count} · +$${m.reward}</span>`;
                }).join('')}
              </div>
              <div class="era-pass-foot">
                <span class="muted" style="font-size:11px">${r.ownedSets} set${r.ownedSets === 1 ? '' : 's'} started · ${nextMs ? `${Math.max(0, nextMs.count - r.uniqueCount)} more for ${nextMs.emoji} ${nextMs.tier}` : '👑 Era Mastered!'}</span>
                <button type="button" class="btn xs" data-era-rip="${esc(r.sampleSet)}">🃏 Rip Era Set →</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
      secWrap.querySelectorAll('[data-era-claim]').forEach((btn) => {
        btn.onclick = () => claimEraMilestone(btn.dataset.eraClaim, Number(btn.dataset.eraCnt));
      });
      secWrap.querySelectorAll('[data-era-rip]').forEach((btn) => {
        btn.onclick = () => {
          const targetSet = btn.dataset.eraRip;
          switchTab('modes');
          S.modes.sub = 'box';
          $('#subModePick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sm === 'box'));
          if (targetSet && S.sets.some((s) => s.id === targetSet)) {
            S.modes.setId = targetSet;
            if ($('#modeSetSelect')) $('#modeSetSelect').value = targetSet;
          }
          initModesView();
        };
      });
      return;
    }

    const sort = $('#binderSort').value;
    const q = (S.binderQuery || '').trim().toLowerCase();
    const lockedSet = getLockedSet();
    const numPrice = (e) => Number(e?.price) || 0;
    const sortCards = (arr) => arr.slice().sort(
      sort === 'name' ? (a, b) => (a.name || '').localeCompare(b.name || '')
        : sort === 'number' ? (a, b) => (parseInt(a.number, 10) || 9999) - (parseInt(b.number, 10) || 9999) || (a.name || '').localeCompare(b.name || '')
          : sort === 'recent' ? (a, b) => (Number(b.last) || 0) - (Number(a.last) || 0) || numPrice(b) - numPrice(a)
            : sort === 'graded' ? (a, b) => (Number(b.grade) || 0) - (Number(a.grade) || 0) || numPrice(b) - numPrice(a)
              : sort === 'spike' ? (a, b) => ((marketSellBonusInfo(b)?.pct || 0) - (marketSellBonusInfo(a)?.pct || 0)) || (effectiveSellPrice(b) - effectiveSellPrice(a))
                : (a, b) => numPrice(b) - numPrice(a) || (Number(b.grade) || 0) - (Number(a.grade) || 0)
    );
    const matchesFilter = (e) => {
      if (S.binderFilter === 'graded' && (!e.grade || e.missing)) return false;
      if (S.binderFilter === 'raw' && (e.grade || e.missing)) return false;
      if (S.binderFilter === 'locked' && (e.missing || !lockedSet.has(e.id))) return false;
      if (S.binderFilter === 'spiking' && (e.missing || cardMarketAdvice(e)?.kind !== 'sell')) return false;
      if (S.binderFilter === 'dipping' && (e.missing || cardMarketAdvice(e)?.kind !== 'hold')) return false;
      if (S.binderFilter === 'gradeev' && (e.missing || !isEntryWorthGrading(e))) return false;
      if (q && !`${e.name} ${e.set || ''} ${e.number || ''} ${e.rarity || ''} ${e.variant || ''}`.toLowerCase().includes(q)) return false;
      return true;
    };

    let missingCardsForActive = [];
    const activeSetObj = S.binderSet !== 'all' ? setList.find((s) => s.name === S.binderSet) : null;
    if (S.binderShowMissing && activeSetObj && activeSetObj.id) {
      $('#binderSections').innerHTML = '<div class="empty"><span class="spinner"></span>Loading Master Set checklist &amp; Singles Shop…</div>';
      try {
        const prep = await getPreparedSet(activeSetObj.id);
        if (token !== binderLoadToken) return;
        missingCardsForActive = prep.cards
          .filter((c) => !activeSetObj.uniqueIdSet.has(c.id))
          .map((c) => ({
            id: 'missing-' + c.id,
            cardId: c.id,
            missing: true,
            name: c.name,
            number: c.number,
            set: activeSetObj.name,
            setId: activeSetObj.id,
            rarity: c.displayRarity,
            tier: c.tier,
            price: c.pN,
            img: c.images?.small,
            large: c.images?.large,
            tcgUrl: c.tcgUrl,
            breakdown: c.pNInfo?.breakdown,
            source: c.pNInfo?.source,
            updatedAt: c.updatedAt,
            grade: 0,
            qty: 0,
          }));
      } catch {}
    }

    // When "All Sets" is selected and sorting by Value / Spike / Graded / Recent / Name,
    // sort ALL cards across every set together so your highest-value grails truly sit at #1!
    const unifiedAll = S.binderSet === 'all' && sort !== 'number';
    const sortLabels = { value: 'Highest Value', spike: 'Sell Bonus %', graded: 'Highest Grade', recent: 'Most Recent', name: 'Name (A–Z)' };
    let visibleSets;
    if (unifiedAll) {
      const flat = sortCards(allCards.filter(matchesFilter));
      const flatVal = flat.reduce((a, e) => a + numPrice(e) * (e.qty || 1), 0);
      visibleSets = flat.length
        ? [{ name: `All Sets — Sorted by ${sortLabels[sort] || 'Value'}`, id: '', logo: '', uniqueIds: flat.length, totalInSet: 0, val: flatVal, unified: true, visible: flat }]
        : [];
    } else {
      visibleSets = (S.binderSet === 'all' ? setList : setList.filter((s) => s.name === S.binderSet))
        .map((st) => {
          const base = S.binderShowMissing && st.name === S.binderSet ? [...st.cards, ...missingCardsForActive] : st.cards;
          const filtered = sortCards(base.filter(matchesFilter));
          return { ...st, visible: filtered };
        })
        .filter((st) => st.visible.length > 0);
    }

    const secWrap = $('#binderSections');
    if (!visibleSets.length) {
      renderMassSellBar([], binderMap);
      if (S.binderNinePocket) {
        renderNinePocketBinderSheet(secWrap, [], 'Collector Ring Binder — No Matching Cards');
      } else {
        secWrap.innerHTML = S.binderFilter === 'locked'
          ? '<div class="empty">No locked cards yet — tap the 🔓 icon on any card in your Binder to lock &amp; protect it from accidental selling or Trade-Ups!</div>'
          : S.binderFilter === 'spiking'
            ? '<div class="empty">No cards in your Binder are spiking right now — tap <b>📊 Market</b> to see active Boom sets, Slab Waves &amp; Hot Buybacks!</div>'
            : S.binderFilter === 'dipping'
              ? '<div class="empty">None of your Binder cards belong to a set currently in a 📉 Market Dip!</div>'
              : S.binderFilter === 'gradeev'
                ? '<div class="empty">No raw cards currently have positive average Grading EV — pull a higher-value or 50/50 centered chase card!</div>'
                : '<div class="empty">No cards match that filter.</div>';
      }
      return;
    }

    const allVisibleOwned = visibleSets.flatMap((st) => st.visible.filter((e) => !e.missing));
    // Prune any stale or locked selected keys
    for (const k of [...S.binderSelected]) {
      if (!binderMap[k]) S.binderSelected.delete(k);
    }
    $('#selectModeBtn')?.classList.toggle('on', S.binderSelectMode);
    if ($('#selectModeBtn')) $('#selectModeBtn').textContent = S.binderSelectMode ? '✕ Exit Bulk' : '☑️ Bulk / Grade';
    renderMassSellBar(allVisibleOwned, binderMap);

    const cardLookup = new Map();
    const brNow = getBankroll();
    const selMode = S.binderSelectMode;
    const renderBinderCardHTML = (e, isUnified = false) => {
      cardLookup.set(e.id, e);
      if (e.missing) {
        const canBuy = brNow >= e.price;
        const wished = isWishlisted(e.cardId);
        return `<div class="bcard missing">
          <div class="bframe" data-zoom-id="${esc(e.id)}">
            <button type="button" class="wish-star ${wished ? 'on' : ''}" data-wish-miss="${esc(e.id)}" title="${wished ? 'Remove from Wishlist' : 'Add to Chase Wishlist'}">${wished ? '★' : '☆'}</button>
            <span class="missing-pill">MISSING</span>
            <div class="fallback"><b>${esc(e.name)}</b><span>${esc(e.rarity || '')}</span></div>
            <img data-src="${hdImg(e.large || e.img, e.img)}" alt="${esc(e.name)}">
          </div>
          <div class="meta"><span class="n">#${esc(e.number || '')} ${esc(e.name)}</span><span class="p">${money(e.price)}</span></div>
          <div class="meta"><span class="n">${esc(e.rarity || '')}</span></div>
          <div class="bcard-actions">
            <button class="btn xs primary" data-buy-missing="${esc(e.id)}" ${!canBuy ? 'disabled title="Need more bankroll"' : ''}>Buy ${money(e.price)}</button>
          </div>
        </div>`;
      }
      const sm = slabMeta(e);
      const slabCaseCls = sm ? `is-slab-card slab-case-${sm.grader.toLowerCase()} ${sm.cardCls || ''}` : '';
      const wellTabs = sm ? '<span class="mini-slab-tab tl"></span><span class="mini-slab-tab tr"></span><span class="mini-slab-tab bl"></span><span class="mini-slab-tab br"></span><span class="mini-slab-sheen"></span>' : '';
      const rawHolo = !sm ? holoTierClass(e.price, e.tier || P.tierOf(e.rarity), !!e.reverse, e.set) : '';
      const revS = (!sm && e.reverse) ? resolveRevStyle(e) : null;
      const revCls = (revS && !rawHolo) ? `rev-foil rev-${esc(revS.id)}` : '';
      const outerHoloCls = (rawHolo && !rawHolo.startsWith('art-holo')) ? 'raw-' + rawHolo : '';
      const pinned = showcaseSet.has(e.id);
      const locked = lockedSet.has(e.id);
      const isSel = selMode && S.binderSelected.has(e.id);
      const mktBonus = marketSellBonusInfo(e);
      const mktAdv = cardMarketAdvice(e);
      const isHoldDip = !mktBonus && mktAdv?.kind === 'hold';
      const centMeta = (!sm && P.centeringMeta) ? P.centeringMeta(e) : null;
      const showGemCent = !!(centMeta && centMeta.id === 'gem' && (Number(e.price) || 0) >= 4);
      const sellVal = effectiveSellPrice(e);
      const priceLineHtml = (mktBonus && sellVal > e.price)
        ? `<s class="mkt-old-p">${money(e.price)}</s><b class="mkt-up-p">${money(sellVal)}</b>`
        : money(e.price);
      const subMeta = isUnified && e.set
        ? `${esc(e.set)}${e.rarity ? ' · ' + esc(e.rarity) : ''}${e.reverse ? ' · Rev' : ''}`
        : `${esc(e.rarity || '')}${e.reverse ? ` · ${esc(revS?.label || 'Reverse Holo')}` : ''}`;
      return `<div class="bcard ${slabCaseCls} ${outerHoloCls} ${locked ? 'is-locked-card' : ''} ${selMode ? 'selectable' : ''} ${isSel ? 'selected' : ''}" data-card-id="${esc(e.id)}">
        ${selMode ? `<span class="sel-check">${locked ? '🔒' : (isSel ? '✓' : '')}</span>` : ''}
        ${sm ? compactSlabHeaderHTML(sm, e) : ''}
        <div class="bframe ${sm ? 'slab-well ' : ''}${(sm || rawHolo || revS) && !selMode ? 'foil-tilt' : ''} ${rawHolo || revCls}" data-zoom-id="${esc(e.id)}">
          ${!selMode ? `<button type="button" class="pin-btn ${pinned ? 'on' : ''}" data-pin="${esc(e.id)}" title="${pinned ? 'Unpin from Showcase' : 'Pin to Trophy Showcase'}">${pinned ? '★' : '☆'}</button>` : ''}
          ${!selMode ? `<button type="button" class="lock-btn ${locked ? 'on' : ''}" data-lock="${esc(e.id)}" title="${locked ? 'Locked (protected from selling & Trade-Ups) — tap to unlock' : 'Lock card to protect from selling & Trade-Ups'}">${locked ? '🔒' : '🔓'}</button>` : ''}
          ${e.isPop1 ? `<span class="pop1-badge" title="World First POP 1 Graded Slab!">🏆 POP 1</span>` : ''}
          ${showGemCent ? `<span class="gem-center-pill" title="50/50 Pristine Centering — 2.2× PSA 10 &amp; BGS Black Label Odds!">🎯 50/50</span>` : ''}
          ${mktBonus ? `<span class="hot-buyback-pill ${mktBonus.pct >= 30 ? 'market-boom-pill' : ''}" title="${esc(mktBonus.reason)}">${esc(mktBonus.tag)}</span>` : (isHoldDip ? `<span class="hold-dip-pill" title="${esc(mktAdv.reason)}">🛡️ DIP · HOLD</span>` : '')}
          ${wellTabs}
          ${revS ? revOverlayHTML(revS) : ''}
          <div class="fallback"><b>${esc(e.name)}</b><span>${esc(e.rarity || '')}</span></div>
          <img data-src="${hdImg(e.large || e.img, e.img)}" alt="${esc(e.name)}">
        </div>
        ${sm ? `<div class="mini-slab-etch"><span>#${esc(String(e.cert || '84920144').slice(-8))}</span><span>${esc(sm.grader === 'BGS' ? 'BECKETT' : sm.grader)}</span></div>` : ''}
        <div class="meta"><span class="n" title="${esc(e.name)}">${e.number ? '#' + esc(e.number) + ' ' : ''}${esc(e.name)}</span><span class="p">${priceLineHtml}</span></div>
        <div class="meta"><span class="n" title="${subMeta}">${subMeta}</span>${e.qty > 1 ? `<span class="qty">×${e.qty}</span>` : ''}</div>
        ${!selMode ? `<div class="bcard-actions">
          ${locked
            ? `<button class="btn xs ghost" data-lock="${esc(e.id)}" title="Locked — tap to unlock before selling">🔒 Locked</button>`
            : `<button class="btn xs green" data-sell="${esc(e.id)}" title="${mktBonus ? esc(mktBonus.reason) : (isHoldDip ? esc(mktAdv.reason) : 'Sell 1 copy')}">Sell ${money(sellVal)}${mktBonus ? (mktBonus.pct >= 30 ? ' 📈' : ' 🔥') : (isHoldDip ? ' 🛡️' : '')}</button>`}
          ${!e.grade
            ? `<button class="btn xs" data-grade="${esc(e.id)}" title="Grade with PSA, BGS, CGC, or TAG">Grade</button>`
            : `<button class="btn xs" data-upgrade="${esc(e.id)}" title="Crack open to raw or crossover to another company">Crack/Cross</button>`}
        </div>` : `<div class="muted small" style="text-align:center;font-weight:700">${locked ? '🔒 Protected (tap to grade)' : (isSel ? 'Selected ✓' : 'Tap to select')}</div>`}
      </div>`;
    };

    if (S.binderNinePocket) {
      const flatItems = visibleSets.flatMap((st) => st.visible.map((e) => ({ html: '', entry: e, unified: !!st.unified || S.binderSet === 'all' })));
      const heading = S.binderSet === 'all'
        ? `Collector 9-Pocket Ring Binder (${flatItems.length} cards)`
        : `${S.binderSet} — 9-Pocket Ring Binder (${flatItems.length} slots)`;
      renderNinePocketBinderSheet(secWrap, flatItems, heading, renderBinderCardHTML);
    } else {
      secWrap.innerHTML = visibleSets.map((st) => {
        const pct = st.totalInSet ? Math.min(100, Math.round((st.uniqueIds / st.totalInSet) * 100)) : 0;
        const cap = st.unified ? (S.binderLimit || 80) : Math.max(250, S.binderLimit || 80);
        const shownList = st.visible.length > cap ? st.visible.slice(0, cap) : st.visible;
        const hiddenCount = st.visible.length - shownList.length;
        const cardsHtml = shownList.map((e) => renderBinderCardHTML(e, !!st.unified)).join('');

        const msClaims = getMasterSetClaims();
        const milestonesHtml = (!st.unified && st.totalInSet > 0)
          ? `<div class="ms-milestones">${(P.MASTER_SET_MILESTONES || []).map((m) => {
              const claimed = !!msClaims[`${st.name}:${m.pct}`];
              if (claimed) return `<span class="ms-pill claimed" title="${esc(st.name)} ${m.tier} Trophy claimed!">✓ ${m.emoji} ${m.pct}%</span>`;
              if (pct >= m.pct) return `<button type="button" class="ms-claim-btn" data-ms-set="${esc(st.name)}" data-ms-pct="${m.pct}">Claim ${m.emoji} ${m.pct}% (+$${m.reward})</button>`;
              return `<span class="ms-pill" title="Collect ${m.pct}% of ${esc(st.name)} to claim +$${m.reward}">${m.emoji} ${m.pct}% +$${m.reward}</span>`;
            }).join('')}</div>`
          : '';

        const moreBtnHtml = hiddenCount > 0
          ? `<div style="text-align:center;margin-top:12px"><button type="button" class="btn small" data-binder-more="80">Load More Cards (${hiddenCount} more)</button></div>`
          : '';

        return `<div class="binder-set-sec">
          <div class="binder-set-head">
            <div class="bset-left">
              ${st.logo ? `<img class="bset-logo" src="${img(st.logo)}" alt="${esc(st.name)}">` : ''}
              <div>
                <div class="bset-title">${esc(st.name)}</div>
                <div class="bset-meta">${st.unified
                  ? `Showing ${shownList.length} of ${st.visible.length} unique entries across ${setList.length} set${setList.length === 1 ? '' : 's'} (tap 📚 Shelf or any set tab to browse by set)`
                  : `${st.uniqueIds}${st.totalInSet ? ` / ${st.totalInSet} unique (${pct}% Master Set)` : ' unique'} · ${shownList.length} shown`}</div>
                ${milestonesHtml}
              </div>
            </div>
            <div class="bset-right">
              ${st.totalInSet ? `<div class="prog-wrap" title="${pct}% complete"><div class="prog-fill" style="width:${pct}%"></div></div>` : ''}
              <div class="bset-val">${money(st.val)}</div>
            </div>
          </div>
          <div class="binder-grid">${cardsHtml}</div>
          ${moreBtnHtml}
        </div>`;
      }).join('');
    }

    secWrap.querySelectorAll('button[data-binder-more]').forEach((btn) => {
      btn.onclick = () => {
        S.binderLimit = (S.binderLimit || 80) + Number(btn.dataset.binderMore || 80);
        renderBinder();
      };
    });

    secWrap.querySelectorAll('button[data-ms-set]').forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        claimMasterMilestone(btn.dataset.msSet, Number(btn.dataset.msPct));
      };
    });

    if (selMode) {
      secWrap.querySelectorAll('.bcard.selectable').forEach((cardEl) => {
        cardEl.onclick = () => {
          const cid = cardEl.dataset.cardId;
          if (!cid) return;
          const isLocked = isCardLocked(cid);
          const entry = load('ppb_binder', {})[cid];
          if (isLocked && entry?.grade) {
            showToast(`🔒 ${entry.name} is Locked! Unlock it first to sell.`, 'info');
            return;
          }
          if (S.binderSelected.has(cid)) S.binderSelected.delete(cid);
          else S.binderSelected.add(cid);
          const nowSel = S.binderSelected.has(cid);
          cardEl.classList.toggle('selected', nowSel);
          const chk = cardEl.querySelector('.sel-check');
          if (chk) chk.textContent = isLocked ? '🔒' : (nowSel ? '✓' : '');
          const lbl = cardEl.querySelector('.muted.small');
          if (lbl) lbl.textContent = isLocked ? (nowSel ? 'Selected for Grade ✓' : '🔒 Protected (tap to grade)') : (nowSel ? 'Selected ✓' : 'Tap to select');
          renderMassSellBar(allVisibleOwned, load('ppb_binder', {}));
        };
      });
    } else {
      secWrap.querySelectorAll('.bframe').forEach((el) => {
        el.onclick = () => {
          const e = cardLookup.get(el.dataset.zoomId);
          if (!e) return;
          const sm = slabMeta(e);
          openZoomCard({
            imgUrl: e.large || e.img, name: e.name, number: e.number, rarity: e.rarity,
            variant: sm ? sm.fullLabel : (e.variant || (e.reverse ? 'Reverse Holo' : '')), price: e.price,
            source: sm ? `${sm.fullLabel}${e.cert ? ' · Cert #' + e.cert : ''} (Raw ${money(e.basePrice ?? e.price)})` : e.source,
            breakdown: e.breakdown, updatedAt: e.updatedAt, tcgUrl: e.tcgUrl, setName: e.set,
            grade: e.grade, slabLabel: sm?.fullLabel || '',
            slabObj: sm ? { ...sm, cert: e.cert, subgrades: e.subgrades } : null,
            binderKey: e.missing ? '' : e.id,
          });
        };
      });
      secWrap.querySelectorAll('button[data-pin]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); toggleShowcasePin(b.dataset.pin); }; });
      secWrap.querySelectorAll('button[data-lock]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); toggleCardLock(b.dataset.lock); }; });
      secWrap.querySelectorAll('button[data-sell]').forEach((b) => { b.onclick = () => sellCard(b.dataset.sell); });
      secWrap.querySelectorAll('button[data-grade]').forEach((b) => { b.onclick = () => openGradePicker(b.dataset.grade); });
      secWrap.querySelectorAll('button[data-upgrade]').forEach((b) => { b.onclick = () => openSlabUpgradeModal(b.dataset.upgrade); });
    }
    secWrap.querySelectorAll('button[data-buy-missing]').forEach((b) => {
      b.onclick = (ev) => { ev.stopPropagation(); buyMissingCard(cardLookup.get(b.dataset.buyMissing)); };
    });
    secWrap.querySelectorAll('button[data-wish-miss]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const e = cardLookup.get(b.dataset.wishMiss);
        if (!e) return;
        const on = toggleWishlistCard({
          id: e.cardId,
          name: e.name,
          number: e.number,
          set: e.set,
          setId: e.setId || '',
          price: e.price,
          rarity: e.rarity || '',
          img: e.img || '',
          large: e.large || e.img || '',
        });
        b.classList.toggle('on', on);
        b.textContent = on ? '★' : '☆';
      };
    });

    const imgs = [...secWrap.querySelectorAll('img[data-src]')];
    const worker = async () => {
      while (imgs.length && token === binderLoadToken) {
        const el = imgs.shift();
        const src = el.dataset.src; if (!src) continue;
        await new Promise((res) => { el.onload = res; el.onerror = res; el.src = src; });
      }
    };
    for (let i = 0; i < 4; i++) worker();
  }

  function turnBinderPage(delta) {
    if (!S.binderNinePocket) return;
    const total = Math.max(1, S.binderTotalPages || 1);
    const next = Math.max(0, Math.min(total - 1, (S.binderPage || 0) + delta));
    if (next === (S.binderPage || 0)) return;
    S.binderPage = next;
    S.binderPageTurnDir = delta > 0 ? 'next' : 'prev';
    if (SFX.pageTurn) SFX.pageTurn();
    renderBinder();
  }

  function renderNinePocketBinderSheet(secWrap, flatItems, heading, renderCardFn = null) {
    if (!secWrap) return;
    const skins = P.BINDER_SKINS || [
      { id: 'crimson', name: 'Charizard Crimson', emoji: '🔥', leather: 'linear-gradient(145deg, #4b1019, #24070d)', stitch: '#ff9d5c', accent: '#ffcb05' },
    ];
    const savedSkinId = load('ppb_binder_skin', 'crimson');
    const skin = skins.find((x) => x.id === savedSkinId) || skins[0];
    const totalPages = Math.max(1, Math.ceil((flatItems.length || 0) / 9));
    S.binderTotalPages = totalPages;
    S.binderPage = Math.max(0, Math.min(totalPages - 1, Number(S.binderPage) || 0));
    const pageIdx = S.binderPage;
    const startIdx = pageIdx * 9;
    const slice = flatItems.slice(startIdx, startIdx + 9);
    const turnCls = S.binderPageTurnDir ? `turn-${S.binderPageTurnDir}` : '';
    S.binderPageTurnDir = '';

    const pageOpts = Array.from({ length: totalPages }, (_, i) => {
      const a = i * 9 + 1;
      const b = Math.min(Math.max(flatItems.length, 9), (i + 1) * 9);
      return `<option value="${i}" ${i === pageIdx ? 'selected' : ''}>Page ${i + 1} / ${totalPages} (#${String(a).padStart(3, '0')}–#${String(b).padStart(3, '0')})</option>`;
    }).join('');

    const pocketsHtml = Array.from({ length: 9 }, (_, slot) => {
      const slotNum = startIdx + slot + 1;
      const slotTag = `#${String(slotNum).padStart(3, '0')}`;
      const item = slice[slot];
      if (!item || !renderCardFn) {
        return `<div class="nine-pocket-cell empty-pocket">
          <span class="pocket-slot-num">${slotTag}</span>
          <div class="empty-pocket-inner">
            <span class="ep-brand">ULTRA 9-POCKET</span>
            <span class="ep-num">${slotTag}</span>
            <span class="ep-hint">${flatItems.length ? 'Empty Slot' : 'Rip packs or unwrap Prof. Oak\'s 💌 Gift to sleeve hits!'}</span>
          </div>
          <span class="pocket-gloss"></span>
        </div>`;
      }
      return `<div class="nine-pocket-cell filled-pocket">
        <span class="pocket-slot-num">${slotTag}</span>
        ${renderCardFn(item.entry, item.unified)}
        <span class="pocket-gloss"></span>
      </div>`;
    }).join('');

    secWrap.innerHTML = `
      <div class="nine-pocket-binder" style="--np-leather:${skin.leather};--np-stitch:${skin.stitch};--np-accent:${skin.accent}">
        <div class="np-topbar">
          <div class="np-title-wrap">
            <span class="np-leather-badge">${skin.emoji} ${esc(skin.name)}</span>
            <div class="np-heading">${esc(heading)}</div>
          </div>
          <div class="np-skins" role="group" aria-label="Choose leather binder cover">
            ${skins.map((sk) => `<button type="button" class="np-skin-chip ${sk.id === skin.id ? 'on' : ''}" data-binder-skin="${esc(sk.id)}" title="${esc(sk.name)}">${sk.emoji} <span class="np-skin-lbl">${esc(sk.name.split(' ')[0])}</span></button>`).join('')}
          </div>
          <div class="np-pager">
            <button type="button" class="btn small" data-np-nav="-1" ${pageIdx <= 0 ? 'disabled' : ''}>◀ Prev</button>
            <select id="ninePocketPageJump" aria-label="Jump to 9-pocket binder page">${pageOpts}</select>
            <button type="button" class="btn small" data-np-nav="1" ${pageIdx >= totalPages - 1 ? 'disabled' : ''}>Next ▶</button>
          </div>
        </div>
        <div class="np-interior">
          <div class="binder-rings-col" aria-hidden="true">
            <div class="binder-ring"><span class="ring-latch"></span></div>
            <div class="binder-ring"><span class="ring-latch"></span></div>
            <div class="binder-ring"><span class="ring-latch"></span></div>
          </div>
          <div class="nine-pocket-sheet ${turnCls}" id="ninePocketSheet">
            ${pocketsHtml}
          </div>
        </div>
        <div class="np-foot">
          <span class="muted small">💡 Tip: Tap any sleeved card for <b>3D Loupe &amp; Centering</b> · Use <b>◀ / ▶</b> keys or swipe left/right to flip pages!</span>
          <button type="button" class="btn xs ghost" id="npExitGridBtn">☷ Switch to Standard Grid</button>
        </div>
      </div>`;

    secWrap.querySelectorAll('[data-binder-skin]').forEach((btn) => {
      btn.onclick = () => {
        save('ppb_binder_skin', btn.dataset.binderSkin);
        if (SFX.pageTurn) SFX.pageTurn();
        renderBinder();
      };
    });
    secWrap.querySelectorAll('[data-np-nav]').forEach((btn) => {
      btn.onclick = () => turnBinderPage(Number(btn.dataset.npNav));
    });
    $('#ninePocketPageJump')?.addEventListener('change', (ev) => {
      const target = Number(ev.target.value) || 0;
      if (target === S.binderPage) return;
      S.binderPageTurnDir = target > S.binderPage ? 'next' : 'prev';
      S.binderPage = target;
      if (SFX.pageTurn) SFX.pageTurn();
      renderBinder();
    });
    $('#npExitGridBtn')?.addEventListener('click', () => {
      S.binderNinePocket = false;
      renderBinder();
    });

    const sheetEl = $('#ninePocketSheet');
    if (sheetEl && totalPages > 1) {
      let sx = 0, sy = 0;
      sheetEl.addEventListener('touchstart', (ev) => {
        const t = ev.touches?.[0];
        if (!t) return;
        sx = t.clientX;
        sy = t.clientY;
      }, { passive: true });
      sheetEl.addEventListener('touchend', (ev) => {
        const t = ev.changedTouches?.[0];
        if (!t || !sx) return;
        const dx = t.clientX - sx;
        const dy = t.clientY - sy;
        sx = 0;
        if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          turnBinderPage(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }
  }

  function calcMassSellTotals(binderMap) {
    const lockedSet = getLockedSet();
    const protectShowcase = S.massSellProtectShowcase !== false;
    const showcaseSet = protectShowcase ? new Set(getShowcaseIds()) : null;
    let copies = 0, total = 0, unique = 0, rawSelected = 0;
    for (const key of S.binderSelected) {
      const e = binderMap[key];
      if (!e) continue;
      if (!e.grade) rawSelected++;
      if (lockedSet.has(key)) continue;
      if (showcaseSet && showcaseSet.has(key)) continue;
      const qtyToSell = S.binderKeepOne ? Math.max(0, (e.qty || 1) - 1) : (e.qty || 1);
      if (qtyToSell > 0) {
        unique++;
        copies += qtyToSell;
        total += qtyToSell * effectiveSellPrice(e);
      }
    }
    return { unique, copies, total: +total.toFixed(2), rawSelected };
  }

  function renderMassSellBar(visibleOwned, binderMap) {
    const bar = $('#massSellBar');
    if (!bar) return;
    if (!S.binderSelectMode) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const t = calcMassSellTotals(binderMap);
    const maxP = Math.max(0.01, Number(S.massSellMaxPrice) || 5);
    const typeMode = S.massSellType || 'raw';
    const slabMode = S.massSellSlabMode || 'non10';
    const protectShowcase = S.massSellProtectShowcase !== false;
    const skipDip = S.massSellSkipDip !== false;
    const spikingVisible = visibleOwned.filter((e) => cardMarketAdvice(e)?.kind === 'sell').length;
    const rawCount = Math.min(10, t.rawSelected);

    bar.innerHTML = `
      <div class="ms-smart-row">
        <div class="ms-rule-group">
          <span class="k" style="color:var(--yellow)">⚡ Smart Select</span>
          <div class="ms-seg" id="msTypeSeg">
            <button type="button" class="${typeMode === 'raw' ? 'on' : ''}" data-mst="raw">Raw</button>
            <button type="button" class="${typeMode === 'slabs' ? 'on' : ''}" data-mst="slabs">Slabs</button>
            <button type="button" class="${typeMode === 'both' ? 'on' : ''}" data-mst="both">Both</button>
          </div>
          ${typeMode !== 'raw' ? `
            <div class="ms-seg" id="msSlabSeg" title="Keep Gem Mint 10 / Pristine / Black Label slabs safe">
              <button type="button" class="${slabMode === 'non10' ? 'on' : ''}" data-mss="non10">Non-10 Slabs</button>
              <button type="button" class="${slabMode === 'all' ? 'on' : ''}" data-mss="all">All Grades</button>
            </div>` : ''}
          <label class="ms-price-input-wrap" title="Select cards strictly under this dollar value">
            <span>Under $</span>
            <input type="number" id="msMaxPriceInput" min="0.10" max="10000" step="0.5" value="${maxP}" />
          </label>
          <div class="ms-price-chips">
            ${[1, 5, 10, 25, 50].map((v) => `<button type="button" class="ms-chip ${Math.abs(maxP - v) < 0.01 ? 'on' : ''}" data-msp="${v}">$${v}</button>`).join('')}
          </div>
          <button type="button" class="btn xs primary" id="msApplyRuleBtn">✓ Select Matching</button>
          <button type="button" class="btn xs green" id="msSelectSpikingBtn" title="Select every card &amp; slab currently getting a +25%..+44% Market Sell Spike!">📈 Spiking${spikingVisible ? ` (${spikingVisible})` : ''}</button>
          <button type="button" class="btn xs" id="msAllBtn">All Shown (${visibleOwned.length})</button>
          <button type="button" class="btn xs ghost" id="msClearBtn">Clear</button>
        </div>
      </div>
      <div class="ms-action-row">
        <div class="ms-status-line">
          <b style="color:var(--yellow)">${S.binderSelected.size}</b> selected
          <span class="muted small">(${t.copies} sellable · <b style="color:var(--win)">${money(t.total)}</b>${t.rawSelected ? ` · ${t.rawSelected} raw` : ''})</span>
          <label class="keep-one-lbl" title="Keep 1 copy of each selected card for your Master Set">
            <input type="checkbox" id="msKeepOneChk" ${S.binderKeepOne ? 'checked' : ''} /> Keep 1 copy
          </label>
          <label class="keep-one-lbl" title="Automatically skip cards pinned to your Trophy Showcase">
            <input type="checkbox" id="msProtShowcaseChk" ${protectShowcase ? 'checked' : ''} /> Protect ★ Showcase
          </label>
          <label class="keep-one-lbl" title="Automatically skip cards from sets currently in a Market Dip so you hold them for a future Boom!">
            <input type="checkbox" id="msSkipDipChk" ${skipDip ? 'checked' : ''} /> 🛡️ Hold Dipping
          </label>
        </div>
        <div class="ms-action-btns">
          <button type="button" class="btn small" id="msBatchGradeBtn" ${rawCount === 0 ? 'disabled' : ''} title="Send up to 10 selected raw cards to PSA, BGS, CGC, or TAG at once!">
            🏆 Batch Grade${rawCount > 0 ? ` (${rawCount})` : ''}
          </button>
          <button type="button" class="btn green small" id="msSellNowBtn" ${t.copies === 0 ? 'disabled' : ''}>
            💰 Sell ${t.copies} (${money(t.total)})
          </button>
        </div>
      </div>`;

    const isGem10Slab = (e) => (Number(e?.grade) || 0) >= 10 || !!e?.pristine || !!e?.blackLabel;

    const pruneIncompatibleSelections = () => {
      const curBinder = load('ppb_binder', {});
      const lockedSet = getLockedSet();
      const showcaseSet = S.massSellProtectShowcase !== false ? new Set(getShowcaseIds()) : null;
      for (const k of [...S.binderSelected]) {
        const e = curBinder[k];
        if (!e) { S.binderSelected.delete(k); continue; }
        if (lockedSet.has(k) && e.grade) { S.binderSelected.delete(k); continue; }
        if (showcaseSet && showcaseSet.has(k)) { S.binderSelected.delete(k); continue; }
        const isSlab = (Number(e.grade) || 0) > 0;
        if (S.massSellType === 'raw' && isSlab) { S.binderSelected.delete(k); continue; }
        if (S.massSellType === 'slabs' && !isSlab) { S.binderSelected.delete(k); continue; }
        if (isSlab && S.massSellSlabMode === 'non10' && isGem10Slab(e)) { S.binderSelected.delete(k); continue; }
      }
    };

    const applyRuleSelection = (matchAll = false) => {
      const lockedSet = getLockedSet();
      const showcaseSet = new Set(getShowcaseIds());
      const rawVal = Number($('#msMaxPriceInput')?.value);
      const cutoff = (Number.isFinite(rawVal) && rawVal > 0) ? rawVal : Math.max(0.01, S.massSellMaxPrice || 5);
      S.massSellMaxPrice = cutoff;
      // Replace previous selection so tightening $10 -> $1 or switching Raw -> Slabs never leaves stale cards selected
      S.binderSelected.clear();
      let selected = 0, skippedProtected = 0, skippedGem10 = 0, skippedDip = 0;
      for (const e of visibleOwned) {
        if (lockedSet.has(e.id)) { skippedProtected++; continue; }
        if (S.massSellProtectShowcase !== false && showcaseSet.has(e.id)) { skippedProtected++; continue; }
        if (!matchAll) {
          if (S.massSellSkipDip !== false && cardMarketAdvice(e)?.kind === 'hold') { skippedDip++; continue; }
          const isSlab = (Number(e.grade) || 0) > 0;
          if (S.massSellType === 'raw' && isSlab) continue;
          if (S.massSellType === 'slabs' && !isSlab) continue;
          if (isSlab && S.massSellSlabMode === 'non10' && isGem10Slab(e)) { skippedGem10++; continue; }
          if ((Number(e.price) || 0) >= cutoff) continue;
        }
        S.binderSelected.add(e.id);
        selected++;
      }
      renderBinder();
      if (selected > 0) {
        const notes = [];
        if (skippedProtected) notes.push(`${skippedProtected} 🔒/★ protected`);
        if (skippedGem10) notes.push(`${skippedGem10} Gem 10 kept safe`);
        if (skippedDip) notes.push(`${skippedDip} 🛡️ Dipping held`);
        showToast(`Selected ${selected} matching card${selected === 1 ? '' : 's'}${notes.length ? ` (${notes.join(' · ')})` : ''}.`, 'win');
      } else {
        const notes = [];
        if (skippedProtected) notes.push(`${skippedProtected} protected by 🔒/★`);
        if (skippedGem10) notes.push(`${skippedGem10} Gem 10 slabs skipped`);
        if (skippedDip) notes.push(`${skippedDip} 🛡️ Dipping held`);
        showToast(notes.length ? `No eligible matches (${notes.join(' · ')}).` : `No ${S.massSellType === 'slabs' ? 'slabs' : S.massSellType === 'raw' ? 'raw cards' : 'cards'} matched Under ${money(cutoff)}.`, 'info');
      }
    };

    const selectSpikingCards = () => {
      const lockedSet = getLockedSet();
      const showcaseSet = new Set(getShowcaseIds());
      S.binderSelected.clear();
      let selected = 0, skippedProtected = 0, skippedGem10 = 0;
      for (const e of visibleOwned) {
        if (cardMarketAdvice(e)?.kind !== 'sell') continue;
        if (lockedSet.has(e.id)) { skippedProtected++; continue; }
        if (S.massSellProtectShowcase !== false && showcaseSet.has(e.id)) { skippedProtected++; continue; }
        const isSlab = (Number(e.grade) || 0) > 0;
        if (isSlab && S.massSellSlabMode === 'non10' && isGem10Slab(e)) { skippedGem10++; continue; }
        S.binderSelected.add(e.id);
        selected++;
      }
      renderBinder();
      if (selected > 0) {
        const notes = [];
        if (skippedProtected) notes.push(`${skippedProtected} 🔒/★ protected`);
        if (skippedGem10) notes.push(`${skippedGem10} Gem 10 kept safe`);
        showToast(`📈 Selected ${selected} spiking card${selected === 1 ? '' : 's'} (+25%..+44% sell bonus)${notes.length ? ` · ${notes.join(' · ')}` : ''}!`, 'win');
      } else {
        showToast('No unlocked spiking cards in this view right now — tap 📊 Market to check active Boom sets & Slab Waves!', 'info');
      }
    };

    bar.querySelectorAll('[data-mst]').forEach((b) => {
      b.onclick = () => {
        S.massSellType = b.dataset.mst;
        // If current Binder filter hides the chosen card type (e.g., Raw tab while picking Slabs), switch to All
        if ((S.massSellType === 'slabs' && S.binderFilter === 'raw')
          || (S.massSellType === 'raw' && S.binderFilter === 'slabs')
          || (S.massSellType === 'both' && (S.binderFilter === 'raw' || S.binderFilter === 'slabs'))) {
          S.binderFilter = 'all';
          $('#binderFilter')?.querySelectorAll('button').forEach((btn) => btn.classList.toggle('on', btn.dataset.bf === 'all'));
        }
        pruneIncompatibleSelections();
        renderBinder();
      };
    });
    bar.querySelectorAll('[data-mss]').forEach((b) => {
      b.onclick = () => {
        S.massSellSlabMode = b.dataset.mss;
        pruneIncompatibleSelections();
        renderBinder();
      };
    });
    bar.querySelectorAll('[data-msp]').forEach((b) => {
      b.onclick = () => {
        S.massSellMaxPrice = Number(b.dataset.msp);
        const inp = $('#msMaxPriceInput');
        if (inp) inp.value = S.massSellMaxPrice;
        applyRuleSelection(false);
      };
    });
    const maxInput = $('#msMaxPriceInput');
    maxInput?.addEventListener('input', (ev) => {
      const v = Number(ev.target.value);
      if (Number.isFinite(v) && v > 0) S.massSellMaxPrice = v;
    });
    maxInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        applyRuleSelection(false);
      }
    });
    $('#msApplyRuleBtn').onclick = () => applyRuleSelection(false);
    $('#msSelectSpikingBtn').onclick = selectSpikingCards;
    $('#msAllBtn').onclick = () => applyRuleSelection(true);
    $('#msClearBtn').onclick = () => { S.binderSelected.clear(); renderBinder(); };
    $('#msKeepOneChk').onchange = (ev) => { S.binderKeepOne = ev.target.checked; renderMassSellBar(visibleOwned, load('ppb_binder', {})); };
    $('#msProtShowcaseChk').onchange = (ev) => {
      S.massSellProtectShowcase = ev.target.checked;
      if (S.massSellProtectShowcase) {
        const scSet = new Set(getShowcaseIds());
        for (const k of [...S.binderSelected]) {
          if (scSet.has(k)) S.binderSelected.delete(k);
        }
      }
      renderBinder();
    };
    $('#msSkipDipChk').onchange = (ev) => {
      S.massSellSkipDip = ev.target.checked;
      if (S.massSellSkipDip) {
        const curBinder = load('ppb_binder', {});
        for (const k of [...S.binderSelected]) {
          if (cardMarketAdvice(curBinder[k])?.kind === 'hold') S.binderSelected.delete(k);
        }
      }
      renderBinder();
    };
    $('#msBatchGradeBtn').onclick = openBatchGradeModal;
    $('#msSellNowBtn').onclick = sellSelectedCards;
  }

  function sellSelectedCards() {
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const protectShowcase = S.massSellProtectShowcase !== false;
    const showcaseSet = protectShowcase ? new Set(getShowcaseIds()) : null;
    const t = calcMassSellTotals(binder);
    if (!t.copies) { showToast('No sellable unlocked copies selected!', 'info'); return; }
    let soldCopies = 0, earned = 0, skippedProtected = 0;
    const now = Date.now();
    for (const key of [...S.binderSelected]) {
      const e = binder[key];
      if (!e) continue;
      if (lockedSet.has(key) || (showcaseSet && showcaseSet.has(key))) { skippedProtected++; continue; }
      const qtyToSell = S.binderKeepOne ? Math.max(0, (e.qty || 1) - 1) : (e.qty || 1);
      if (qtyToSell <= 0) continue;
      soldCopies += qtyToSell;
      earned += qtyToSell * effectiveSellPrice(e);
      if (qtyToSell >= (e.qty || 1)) {
        delete binder[key];
        markBinderDeleted(key);
      } else {
        e.qty -= qtyToSell;
        e.last = now;
        markBinderDirty(key);
      }
    }
    if (!soldCopies) { showToast('No sellable copies after protection rules!', 'info'); return; }
    S.binderSelected.clear();
    S.binderSelectMode = false;
    save('ppb_binder', binder);
    updateBinderBadge();
    updateEraPassportBadge();
    addBankroll(earned);
    SFX.cash();
    recordNetWorthPoint();
    scheduleCloudSync();
    showToast(`💰 Mass sold ${soldCopies} card${soldCopies === 1 ? '' : 's'} for ${money(earned)}!${skippedProtected ? ` (${skippedProtected} 🔒/★ protected)` : ''}`, 'win');
    renderBinder();
  }

  // ---------------- 🏆 Batch Grading Queue (Up to 10 Raw Cards) & Return Reveal ----------------
  let activeBatchReturn = null;

  function openBatchGradeModal() {
    const binder = load('ppb_binder', {});
    const rawKeys = [...S.binderSelected].filter((k) => binder[k] && !binder[k].grade).slice(0, 10);
    if (!rawKeys.length) {
      showToast('Select 1 to 10 raw cards in Binder to submit a Batch Grade!', 'info');
      return;
    }
    const items = rawKeys.map((k) => {
      const e = binder[k];
      const basePrice = e.basePrice ?? e.price;
      const setMeta = S.sets.find((s) => s.name === e.set);
      const era = P.eraOfSet(setMeta || e.set);
      return { key: k, e, basePrice, era };
    });
    const totalRaw = items.reduce((a, x) => a + x.basePrice, 0);
    const br = getBankroll();

    $('#batchGradeTitle').textContent = `🏆 Batch Grade ${items.length} Card${items.length === 1 ? '' : 's'}`;
    $('#batchGradeSub').textContent = `Pick a grading company — all ${items.length} slabs return face-down so you can reveal each grade one-by-one!`;

    const companyCards = ['PSA', 'BGS', 'CGC', 'TAG'].map((gid) => {
      const g = P.GRADERS[gid];
      const totalFee = items.reduce((a, x) => a + P.gradingFeeFor(x.basePrice, gid), 0);
      const canAfford = br >= totalFee;
      return `<div class="grader-opt g-${gid.toLowerCase()}">
        <div class="grader-name"><span>${g.name}</span><span class="grader-fee">${money(totalFee)}</span></div>
        <div class="grader-desc">${esc(g.tagline)}</div>
        <button type="button" class="btn primary small" data-batch-grader="${gid}" ${!canAfford ? 'disabled' : ''}>
          ${canAfford ? `Submit ${items.length} to ${g.name} (${money(totalFee)})` : `Need ${money(totalFee)}`}
        </button>
      </div>`;
    }).join('');

    const queueThumbs = items.map(({ e, basePrice, era }) => {
      const cent = P.centeringMeta ? P.centeringMeta(e) : null;
      return `
      <div class="bg-queue-item">
        <img src="${esc(img(e.img))}" alt="${esc(e.name)}">
        <div class="bg-qi-meta">
          <div class="bg-qi-name">${esc(e.name)}</div>
          <div class="muted" style="font-size:10.5px">${money(basePrice)} · ${esc(era)}${cent ? ` · <span style="color:${cent.color};font-weight:800">${esc(cent.short)}</span>` : ''}</div>
        </div>
      </div>`;
    }).join('');

    $('#batchGradeStage').innerHTML = `
      <div class="bg-queue-strip">${queueThumbs}</div>
      <div class="muted small" style="margin:8px 0 10px">Batch Raw Value: <b style="color:var(--win)">${money(totalRaw)}</b> · Your Bankroll: <b>${money(br)}</b>${S.binderSelected.size > 10 ? ' · <span style="color:var(--yellow)">Max 10 raw cards per batch</span>' : ''}</div>
      <div class="grader-grid">${companyCards}</div>`;

    $('#batchGradeStage').querySelectorAll('[data-batch-grader]').forEach((btn) => {
      btn.onclick = () => submitBatchGrade(items, btn.dataset.batchGrader);
    });
    $('#batchGradeModal')?.classList.remove('hidden');
  }

  async function submitBatchGrade(items, graderId) {
    const binder = load('ppb_binder', {});
    const valid = items.filter((it) => binder[it.key] && !binder[it.key].grade);
    if (!valid.length) return;
    const totalFee = valid.reduce((a, x) => a + P.gradingFeeFor(x.basePrice, graderId), 0);
    if (getBankroll() < totalFee) {
      showToast(`Need ${money(totalFee)} to submit this ${graderId} batch!`, 'warn');
      return;
    }

    addBankroll(-totalFee);
    const results = [];
    let totalSlabVal = 0;
    let totalRawVal = 0;

    for (const it of valid) {
      const e = binder[it.key];
      const basePrice = e.basePrice ?? e.price;
      const fee = P.gradingFeeFor(basePrice, graderId);
      const cent = P.centeringMeta ? P.centeringMeta(e) : null;
      if (e.qty > 1) { e.qty--; S.dirtyBinder.add(it.key); }
      else { delete binder[it.key]; S.dirtyBinder.delete(it.key); S.deletedBinder.add(it.key); }

      const res = P.rollGrade(basePrice, graderId, it.era, cent?.id);
      const dispClean = String(res.disp).replace('.', '_');
      const suffix = `${graderId.toLowerCase()}${dispClean}${res.blackLabel ? 'bl' : res.pristine ? 'p' : ''}${res.tagScore ? '-' + res.tagScore : ''}`;
      const slabKey = `${it.key}-${suffix}`.slice(0, 80);
      const variantStr = res.tagScore ? `${res.label} · ${res.tagScore}/1000` : res.label;
      const slab = binder[slabKey] || {
        ...e, id: slabKey, qty: 0,
        grade: res.grade, disp: res.disp, grader: graderId,
        blackLabel: !!res.blackLabel, pristine: !!res.pristine,
        tagScore: res.tagScore || null, cert: res.cert,
        eraLabel: res.eraLabel, gemRatePct: res.gemRatePct,
        subgrades: res.subgrades || null,
        gradeLabel: variantStr,
        variant: variantStr.slice(0, 60),
        basePrice, price: res.gradedPrice, last: Date.now(),
      };
      slab.qty++; slab.last = Date.now(); slab.price = res.gradedPrice;
      binder[slabKey] = slab;
      S.dirtyBinder.add(slabKey);
      S.deletedBinder.delete(slabKey);
      S.binderSelected.delete(it.key);
      totalSlabVal += res.gradedPrice;
      totalRawVal += basePrice;
      results.push({ slabKey, slab, result: res, basePrice, fee, revealed: false });
      reportSlabToPopReport(slabKey, slab);
      if (res.grade === 10 || res.pristine || res.blackLabel || res.gradedPrice >= 25) {
        broadcastGlobalHit({
          action: 'graded',
          name: slab.name, set: slab.set, rarity: slab.rarity,
          tier: slab.tier || 'special', price: res.gradedPrice,
          img: slab.img, large: slab.large || slab.img,
          badge: res.blackLabel ? '🖤 BGS 10 BL' : res.pristine ? `✨ ${graderId} 10 PRISTINE` : `${graderId} ${res.disp}`,
          grader: graderId, grade: res.grade, disp: res.disp,
          blackLabel: !!res.blackLabel, pristine: !!res.pristine, tagScore: res.tagScore || 0,
        });
      }
    }

    S.binderSelectMode = false;
    S.binderSelected.clear();
    save('ppb_binder', binder);
    addCollectorXP(valid.length * 32, `Batch Graded ${valid.length} Cards (${graderId})`);
    recordQuest('grade', valid.length);
    updateBinderBadge();
    recordNetWorthPoint();
    checkGlobalAchievements();
    scheduleCloudSync();
    renderBinder();

    activeBatchReturn = { graderId, totalFee, totalRawVal, totalSlabVal, results };
    $('#batchGradeTitle').textContent = `📦 ${graderId} Grading Return Arrived!`;
    $('#batchGradeSub').textContent = `All ${results.length} slabs are saved in your Binder! Tap each sealed sleeve to reveal its grade one-by-one.`;
    SFX.rip();
    renderBatchGradeReturn();
  }

  function renderBatchGradeReturn() {
    const br = activeBatchReturn;
    const stage = $('#batchGradeStage');
    if (!br || !stage) return;
    const revealedCnt = br.results.filter((r) => r.revealed).length;
    const allDone = revealedCnt >= br.results.length;
    const revSlabVal = br.results.reduce((a, r) => a + (r.revealed ? r.result.gradedPrice : 0), 0);
    const revGems = br.results.filter((r) => r.revealed && (r.result.grade === 10 || r.result.pristine || r.result.blackLabel)).length;
    const netDelta = br.totalSlabVal - br.totalRawVal - br.totalFee;

    const cardsHtml = br.results.map((item, idx) => {
      if (!item.revealed) {
        return `<button type="button" class="bg-return-slot sealed" data-bg-rev="${idx}">
          <span class="bg-slot-num">#${idx + 1}</span>
          <div class="bg-slab-cover">${esc(br.graderId)} GRADED SLAB</div>
          <img class="bg-slot-thumb" src="${esc(hdImg(item.slab.large || item.slab.img, item.slab.img))}" alt="${esc(item.slab.name)}">
          <div class="bg-slot-name">${esc(item.slab.name)}</div>
          <span class="bg-tap-cue">👆 Tap to Reveal</span>
        </button>`;
      }
      const sm = slabMeta(item.slab);
      const isBig = item.result.grade === 10 || item.result.pristine || item.result.blackLabel;
      const d = item.result.gradedPrice - item.basePrice - item.fee;
      const caseCls = sm ? `is-slab-card slab-case-${sm.grader.toLowerCase()} ${sm.cardCls || ''}` : '';
      return `<div class="bg-return-slot revealed ${caseCls} ${isBig ? 'is-gem' : ''}" data-bg-zoom="${idx}">
        ${sm ? compactSlabHeaderHTML(sm, item.slab) : ''}
        <div class="bg-slot-img-wrap slab-well">
          <span class="mini-slab-tab tl"></span><span class="mini-slab-tab tr"></span><span class="mini-slab-tab bl"></span><span class="mini-slab-tab br"></span><span class="mini-slab-sheen"></span>
          <img src="${esc(hdImg(item.slab.large || item.slab.img, item.slab.img))}" alt="${esc(item.slab.name)}">
        </div>
        <div class="mini-slab-etch" style="width:100%"><span>#${esc(String(item.slab.cert || '').slice(-8))}</span><span>${esc(br.graderId === 'BGS' ? 'BECKETT' : br.graderId)}</span></div>
        <div class="bg-slot-name">${esc(item.slab.name)}</div>
        <div class="bg-slot-val">${money(item.result.gradedPrice)} <span style="font-size:10.5px;color:${d >= 0 ? 'var(--win)' : '#ff7b7b'}">(${d >= 0 ? '+' : '-'}${money(Math.abs(d))})</span></div>
      </div>`;
    }).join('');

    stage.innerHTML = `
      <div class="bg-return-bar">
        <div class="bg-return-metrics">
          <span>Revealed: <b>${revealedCnt} / ${br.results.length}</b></span>
          <span>Fees Paid: <b>${money(br.totalFee)}</b></span>
          <span>Slab Value: <b style="color:var(--win)">${money(revSlabVal)}</b></span>
          ${revGems ? `<span style="color:var(--yellow)">🏆 <b>${revGems}</b> Gem 10${revGems === 1 ? '' : 's'}!</span>` : ''}
          ${allDone ? `<span style="color:${netDelta >= 0 ? 'var(--win)' : '#ff7b7b'}"><b>Net P/L: ${netDelta >= 0 ? '+' : '-'}${money(Math.abs(netDelta))}</b></span>` : ''}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${!allDone ? `<button type="button" class="btn primary small" id="bgRevealAllBtn">✨ Reveal All (${br.results.length - revealedCnt})</button>` : ''}
          <button type="button" class="btn small ${allDone ? 'green' : 'ghost'}" id="bgDoneBtn">${allDone ? '✓ Done' : 'Close'}</button>
        </div>
      </div>
      <div class="bg-return-grid">${cardsHtml}</div>`;

    stage.querySelectorAll('[data-bg-rev]').forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.bgRev);
        const item = br.results[idx];
        if (!item || item.revealed) return;
        item.revealed = true;
        SFX.flip();
        if (item.result.blackLabel || item.result.pristine) {
          triggerDramaReveal();
          showHitBanner(item.result.blackLabel ? '👑 BGS 10 BLACK LABEL!!' : `💎 ${item.result.label}!!`, { card: { name: item.slab.name }, tier: 'special', price: item.result.gradedPrice });
        } else if (item.result.grade === 10) {
          Confetti.burst(95); Confetti.shake(); SFX.hit('special', item.result.gradedPrice);
        } else {
          SFX.hit(item.result.grade >= 9 ? 'holo' : 'rare', item.result.gradedPrice);
        }
        renderBatchGradeReturn();
      };
    });
    stage.querySelectorAll('[data-bg-zoom]').forEach((el) => {
      el.onclick = () => {
        const item = br.results[Number(el.dataset.bgZoom)];
        if (!item) return;
        const sm = slabMeta(item.slab);
        openZoomCard({
          imgUrl: item.slab.large || item.slab.img, name: item.slab.name, number: item.slab.number,
          rarity: item.slab.rarity, variant: sm?.fullLabel || item.slab.variant, price: item.slab.price,
          source: `${sm?.fullLabel || ''} · Cert #${item.slab.cert || ''}`, setName: item.slab.set,
          grade: item.slab.grade, slabLabel: sm?.fullLabel || '',
          slabObj: sm ? { ...sm, cert: item.slab.cert, subgrades: item.slab.subgrades } : null,
          binderKey: item.slabKey,
        });
      };
    });
    $('#bgRevealAllBtn')?.addEventListener('click', () => {
      let anyGem = false, anyBL = false;
      for (const r of br.results) {
        if (!r.revealed) {
          r.revealed = true;
          if (r.result.blackLabel || r.result.pristine) anyBL = true;
          else if (r.result.grade === 10) anyGem = true;
        }
      }
      if (anyBL) triggerDramaReveal();
      else if (anyGem) { Confetti.burst(110); Confetti.shake(); SFX.hit('special', br.totalSlabVal); }
      else SFX.flip();
      renderBatchGradeReturn();
    });
    $('#bgDoneBtn')?.addEventListener('click', () => {
      $('#batchGradeModal')?.classList.add('hidden');
    });
  }

  // ---------------- leaderboard ----------------
  let lbRawRows = [];
  let lbMetaTimer = null;

  async function refreshLeaderboardMeta() {
    try {
      const res = await fetch('/api/mail/leaderboard-meta', { cache: 'no-store' });
      if (!res.ok) return;
      const j = await res.json();
      if (j?.trainers && typeof j.trainers === 'object') {
        S.lbMetaMap = j.trainers;
        if ($('#view-leaderboard')?.classList.contains('active') && window.PokeCloud?.getUser()) {
          paintLeaderboardRows();
        }
      }
    } catch {}
  }

  function mergeLeaderboardRows(fsRows, user) {
    const metaMap = S.lbMetaMap || {};
    const byUid = new Map();
    for (const r of (fsRows || [])) {
      const uid = r.uid || r.id;
      if (!uid) continue;
      byUid.set(uid, { ...r, uid });
    }
    // Also include any registered trainer in metaMap who hasn't written a Firestore leaderboard doc yet
    for (const [uid, m] of Object.entries(metaMap)) {
      if (!uid || String(uid).startsWith('qa_')) continue;
      if (!byUid.has(uid) && typeof m.netWorth === 'number') {
        byUid.set(uid, {
          uid,
          displayName: m.name || 'Trainer',
          photoURL: m.photoURL || '',
          title: m.title || '',
          badges: Array.isArray(m.badges) ? m.badges : [],
          badgesCount: Array.isArray(m.badges) ? m.badges.length : 0,
          trophies: Array.isArray(m.trophies) ? m.trophies : [],
          showcase: Array.isArray(m.showcase) ? m.showcase : [],
          netWorth: m.netWorth ?? 100,
          bestPullPrice: m.bestPullPrice ?? 0,
          bestPullName: m.bestPullName || '',
          bestPullImg: m.bestPullImg || '',
          bestPullSet: m.bestPullSet || '',
          luckPct: m.luckPct ?? 0,
          wins: m.wins ?? 0,
          battles: m.battles ?? 0,
          bestStreak: m.bestStreak ?? 0,
          collectorLevel: m.level || 1,
          collectorRank: m.rankName || '',
          playmat: m.playmat || 'default',
        });
      }
    }

    const merged = [...byUid.values()].map((row) => {
      const isMe = user && row.uid === user.uid;
      const m = metaMap[row.uid];
      const out = { ...row };
      if (m) {
        if (Array.isArray(m.showcase) && m.showcase.length) out.showcase = m.showcase.slice(0, 6);
        if (Array.isArray(m.trophies) && m.trophies.length) out.trophies = m.trophies;
        if ((!Array.isArray(out.badges) || !out.badges.length) && Array.isArray(m.badges) && m.badges.length) {
          out.badges = m.badges;
          out.badgesCount = m.badges.length;
        }
        if (!out.title && m.title) out.title = m.title;
        if (!out.photoURL && m.photoURL) out.photoURL = m.photoURL;
        if (m.level) out.collectorLevel = m.level;
        if (m.rankName) out.collectorRank = m.rankName;
        if (m.playmat) out.playmat = m.playmat;

        const fsMs = out.updatedAt?.toMillis?.() || 0;
        const metaNewer = (typeof m.battles === 'number' && m.battles > (out.battles || 0))
          || ((m.updatedAt || 0) > fsMs + 4000 && typeof m.netWorth === 'number');
        if (metaNewer && !isMe) {
          if (typeof m.netWorth === 'number') out.netWorth = m.netWorth;
          if (typeof m.bestPullPrice === 'number' && m.bestPullPrice >= (out.bestPullPrice || 0)) {
            out.bestPullPrice = m.bestPullPrice;
            if (m.bestPullName) out.bestPullName = m.bestPullName;
            if (m.bestPullImg) out.bestPullImg = m.bestPullImg;
            if (m.bestPullSet) out.bestPullSet = m.bestPullSet;
          }
          if (typeof m.luckPct === 'number') out.luckPct = m.luckPct;
          if (typeof m.wins === 'number') out.wins = Math.max(out.wins || 0, m.wins);
          if (typeof m.battles === 'number') out.battles = Math.max(out.battles || 0, m.battles);
          if (typeof m.bestStreak === 'number') out.bestStreak = Math.max(out.bestStreak || 0, m.bestStreak);
        } else if (!out.bestPullName && m.showcase?.length) {
          const topS = m.showcase[0];
          out.bestPullName = topS.name || '';
          out.bestPullPrice = Number(topS.price) || 0;
          out.bestPullImg = topS.img || '';
          out.bestPullSet = topS.set || '';
        }
      }
      // For the current signed-in user, always reflect live local state immediately without waiting for roundtrip!
      if (isMe && S.cloudHydrated) {
        const localProf = buildLocalProfileData();
        out.displayName = localProf.displayName || out.displayName;
        out.netWorth = localProf.netWorth;
        out.luckPct = localProf.luckPct;
        out.wins = localProf.wins;
        out.battles = localProf.battles;
        out.bestStreak = localProf.bestStreak;
        out.badges = localProf.badges;
        out.badgesCount = localProf.badgesCount;
        out.trophies = localProf.trophies;
        out.showcase = localProf.showcase;
        out.title = localProf.title || out.title;
        out.collectorLevel = localProf.collectorLevel;
        out.collectorRank = localProf.collectorRank;
        out.playmat = localProf.playmat;
        if (localProf.bestPullName) {
          out.bestPullName = localProf.bestPullName;
          out.bestPullPrice = localProf.bestPullPrice;
          out.bestPullImg = localProf.bestPullImg;
          out.bestPullSet = localProf.bestPullSet;
        } else if (localProf.showcase?.length) {
          const topS = localProf.showcase[0];
          out.bestPullName = topS.name || '';
          out.bestPullPrice = Number(topS.price) || 0;
          out.bestPullImg = topS.img || '';
          out.bestPullSet = topS.set || '';
        }
      }
      return out;
    });

    const metric = ['netWorth', 'bestPullPrice', 'luckPct', 'wins'].includes(S.lbMetric) ? S.lbMetric : 'netWorth';
    merged.sort((a, b) => (Number(b[metric]) || 0) - (Number(a[metric]) || 0) || (Number(b.netWorth) || 0) - (Number(a.netWorth) || 0));
    return merged.slice(0, 25);
  }

  function renderWeeklyFamilyAwards(rows) {
    const wrap = $('#weeklyAwardsWrap');
    if (!wrap) return;
    const list = Array.isArray(rows) ? rows : [];
    const hits = Array.isArray(globalHits) ? globalHits : [];
    const weekCutoff = Date.now() - 7 * 86400000;
    const weekHits = hits.filter((h) => (Number(h.at) || 0) >= weekCutoff);
    const poolHits = weekHits.length ? weekHits : hits;

    // 1. 💎 Pull of the Week (best raw or overall pull)
    let bestPullHit = [...poolHits].sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))[0] || null;
    if (!bestPullHit && list.length) {
      const topR = [...list].filter((r) => r.bestPullName).sort((a, b) => (Number(b.bestPullPrice) || 0) - (Number(a.bestPullPrice) || 0))[0];
      if (topR) {
        bestPullHit = {
          trainer: topR.displayName || 'Trainer',
          name: topR.bestPullName,
          set: topR.bestPullSet || 'Pokémon TCG',
          price: Number(topR.bestPullPrice) || 0,
          img: topR.bestPullImg || '',
          large: topR.bestPullImg || '',
        };
      }
    }

    // 2. 🏆 Best Slab Hit
    let bestSlabHit = [...poolHits]
      .filter((h) => Number(h.grade) > 0 || h.kind === 'slab' || !!h.grader)
      .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))[0] || null;
    if (!bestSlabHit && list.length) {
      let topS = null;
      for (const r of list) {
        for (const sc of (Array.isArray(r.showcase) ? r.showcase : [])) {
          if ((Number(sc.grade) > 0 || sc.grader) && (!topS || (Number(sc.price) || 0) > (Number(topS.price) || 0))) {
            topS = {
              trainer: r.displayName || 'Trainer',
              name: sc.name,
              set: sc.set || 'Pokémon TCG',
              price: Number(sc.price) || 0,
              img: sc.img || '',
              large: sc.large || sc.img || '',
              grader: sc.grader || 'PSA',
              grade: Number(sc.grade) || 10,
              disp: sc.disp || String(sc.grade || 10),
              blackLabel: !!sc.blackLabel,
              pristine: !!sc.pristine,
              tagScore: sc.tagScore || 0,
            };
          }
        }
      }
      bestSlabHit = topS;
    }

    // 3. 🍀 Luckiest Ripper
    const luckiest = [...list]
      .filter((r) => Number.isFinite(Number(r.luckPct)))
      .sort((a, b) => (Number(b.luckPct) || 0) - (Number(a.luckPct) || 0))[0] || null;

    // 4. 📚 Top Collector (Highest Level + Badges/Trophies)
    const topCollector = [...list]
      .sort((a, b) => (Number(b.collectorLevel) || 1) - (Number(a.collectorLevel) || 1)
        || (Number(b.badgesCount) || 0) - (Number(a.badgesCount) || 0)
        || (Number(b.netWorth) || 0) - (Number(a.netWorth) || 0))[0] || null;

    if (!bestPullHit && !bestSlabHit && !luckiest && !topCollector) {
      wrap.classList.add('hidden');
      return;
    }

    const weekLabel = weekHits.length ? 'Last 7 Days · Live' : 'Season 1 · Live';
    const cards = [];

    if (bestPullHit) {
      cards.push(`<button type="button" class="award-card award-pull" data-award="pull">
        <div class="award-kicker">💎 PULL OF THE WEEK</div>
        <div class="award-body">
          ${bestPullHit.img ? `<img class="award-thumb" src="${esc(img(bestPullHit.img))}" alt="">` : '<div class="award-ico">💎</div>'}
          <div class="award-meta">
            <div class="award-winner">${esc(bestPullHit.trainer || 'Trainer')}</div>
            <div class="award-sub">${esc(bestPullHit.name)}</div>
            <div class="award-val">${money(bestPullHit.price)}</div>
          </div>
        </div>
      </button>`);
    }

    if (bestSlabHit) {
      const slabTag = `${bestSlabHit.grader || 'PSA'} ${bestSlabHit.disp || bestSlabHit.grade || 10}${bestSlabHit.blackLabel ? ' BL' : bestSlabHit.pristine ? '★' : ''}`;
      cards.push(`<button type="button" class="award-card award-slab" data-award="slab">
        <div class="award-kicker">🏆 BEST SLAB HIT</div>
        <div class="award-body">
          ${bestSlabHit.img ? `<img class="award-thumb" src="${esc(img(bestSlabHit.img))}" alt="">` : '<div class="award-ico">🏆</div>'}
          <div class="award-meta">
            <div class="award-winner">${esc(bestSlabHit.trainer || 'Trainer')}</div>
            <div class="award-sub">${esc(slabTag)} · ${esc(bestSlabHit.name)}</div>
            <div class="award-val">${money(bestSlabHit.price)}</div>
          </div>
        </div>
      </button>`);
    } else {
      cards.push(`<div class="award-card award-slab award-empty">
        <div class="award-kicker">🏆 BEST SLAB HIT</div>
        <div class="award-body"><div class="award-ico">🏛️</div><div class="award-meta"><div class="award-winner">Up for Grabs!</div><div class="award-sub">Grade a card or open a Vault Slab to claim!</div></div></div>
      </div>`);
    }

    if (luckiest) {
      const lp = Number(luckiest.luckPct) || 0;
      cards.push(`<button type="button" class="award-card award-luck" data-award="luck">
        <div class="award-kicker">🍀 LUCKIEST RIPPER</div>
        <div class="award-body">
          ${luckiest.photoURL ? `<img class="award-avatar" src="${esc(luckiest.photoURL)}" alt="">` : '<div class="award-ico">🍀</div>'}
          <div class="award-meta">
            <div class="award-winner">${esc(luckiest.displayName || 'Trainer')}</div>
            <div class="award-sub">${luckiest.wins || 0}W / ${luckiest.battles || 0} battles</div>
            <div class="award-val">${lp >= 0 ? '+' : ''}${lp.toFixed(1)}% Luck</div>
          </div>
        </div>
      </button>`);
    }

    if (topCollector) {
      const tCount = Array.isArray(topCollector.trophies) ? topCollector.trophies.length : 0;
      cards.push(`<button type="button" class="award-card award-collector" data-award="collector">
        <div class="award-kicker">📚 TOP COLLECTOR</div>
        <div class="award-body">
          ${topCollector.photoURL ? `<img class="award-avatar" src="${esc(topCollector.photoURL)}" alt="">` : '<div class="award-ico">📚</div>'}
          <div class="award-meta">
            <div class="award-winner">${esc(topCollector.displayName || 'Trainer')}</div>
            <div class="award-sub">Lv.${Number(topCollector.collectorLevel) || 1} · ${topCollector.badgesCount || 0} badges${tCount ? ` · ${tCount} 🏆` : ''}</div>
            <div class="award-val">${money(topCollector.netWorth)}</div>
          </div>
        </div>
      </button>`);
    }

    wrap.innerHTML = `<div class="weekly-awards-head">
        <span class="weekly-awards-title">👑 Weekly Family Awards</span>
        <span class="muted small">${esc(weekLabel)}</span>
      </div>
      <div class="weekly-awards-grid">${cards.join('')}</div>`;
    wrap.classList.remove('hidden');

    wrap.querySelector('[data-award="pull"]')?.addEventListener('click', () => {
      if (!bestPullHit) return;
      openZoomCard({
        imgUrl: bestPullHit.large || bestPullHit.img,
        name: bestPullHit.name,
        setName: bestPullHit.set || '',
        price: bestPullHit.price || 0,
        source: `💎 Pull of the Week by ${bestPullHit.trainer || 'Trainer'}`,
      });
    });
    wrap.querySelector('[data-award="slab"]')?.addEventListener('click', () => {
      if (!bestSlabHit) return;
      openZoomCard({
        imgUrl: bestSlabHit.large || bestSlabHit.img,
        name: bestSlabHit.name,
        setName: bestSlabHit.set || '',
        price: bestSlabHit.price || 0,
        grade: bestSlabHit.grade || 10,
        slab: {
          grader: bestSlabHit.grader || 'PSA',
          disp: bestSlabHit.disp || String(bestSlabHit.grade || 10),
          blackLabel: !!bestSlabHit.blackLabel,
          pristine: !!bestSlabHit.pristine,
          tagScore: bestSlabHit.tagScore || 0,
        },
        source: `🏆 Best Slab Hit by ${bestSlabHit.trainer || 'Trainer'}`,
      });
    });
    wrap.querySelector('[data-award="luck"]')?.addEventListener('click', () => {
      if (luckiest) openPublicProfile(luckiest);
    });
    wrap.querySelector('[data-award="collector"]')?.addEventListener('click', () => {
      if (topCollector) openPublicProfile(topCollector);
    });
  }

  function paintLeaderboardRows() {
    const user = window.PokeCloud?.getUser();
    if (!user) {
      renderWeeklyFamilyAwards([]);
      return;
    }
    const rows = mergeLeaderboardRows(lbRawRows, user);
    renderWeeklyFamilyAwards(rows);
    if (!rows.length) {
      $('#lbList').innerHTML = '<div class="empty">No ranked trainers yet — finish a battle to claim #1!</div>';
      return;
    }
    const medals = ['🥇', '🥈', '🥉'];
    $('#lbList').innerHTML = rows.map((r, i) => {
      const isMe = r.uid === user.uid;
      const titleTxt = isMe ? (getEquippedTitle() || r.title || '') : (r.title || '');
      const titleBadge = titleTxt ? `<span class="lb-title-pill">${esc(titleTxt)}</span>` : '';
      const lvBadge = r.collectorLevel ? `<span class="lb-title-pill" style="background:rgba(110,168,255,.16);border-color:rgba(110,168,255,.4);color:#cfe4ff">Lv.${Number(r.collectorLevel) || 1}</span>` : '';
      let valText = money(r.netWorth);
      let sub = `${r.wins || 0}W / ${r.battles || 0} battles · ${r.badgesCount || 0} badges`;
      if (S.lbMetric === 'bestPullPrice') {
        valText = money(r.bestPullPrice);
        sub = `${r.wins || 0}W / ${r.battles || 0} battles · Net worth ${money(r.netWorth)}`;
      } else if (S.lbMetric === 'luckPct') {
        const pct = Number(r.luckPct) || 0;
        valText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
      } else if (S.lbMetric === 'wins') {
        valText = `${r.wins || 0}W`;
        sub = `Best streak: ${r.bestStreak || 0}W · Net worth ${money(r.netWorth)}`;
      }
      const bestPullHtml = r.bestPullName
        ? `<div class="lb-best-pull" data-lb-idx="${i}" title="Inspect ${esc(r.bestPullName)}">
            ${r.bestPullImg ? `<img src="${esc(img(r.bestPullImg))}" alt="${esc(r.bestPullName)}">` : ''}
            <div class="lb-best-meta">
              <div class="lb-best-label">⭐ Biggest Pull</div>
              <div class="lb-best-name">${esc(r.bestPullName)}</div>
              <div class="lb-best-set">${esc(r.bestPullSet || 'Pokémon TCG')} · <b>${money(r.bestPullPrice)}</b></div>
            </div>
          </div>`
        : `<div class="lb-best-pull muted small" style="background:none;border:0;padding:0;cursor:default">No pulls yet</div>`;
      const showcaseThumbs = Array.isArray(r.showcase) && r.showcase.length
        ? r.showcase.slice(0, 6)
        : (isMe ? buildMyShowcasePayload() : []);
      const rowShowcaseHtml = showcaseThumbs.length
        ? `<div class="lb-showcase" title="Tap row to open 3D Display Case">${showcaseThumbs.map((e) => `<img src="${esc(img(e.img))}" alt="${esc(e.name)}">`).join('')}</div>`
        : '';
      return `<div class="lb-row lb-clickable ${isMe ? 'me' : ''}" data-lb-row="${i}" title="Tap to view ${esc(r.displayName || 'Trainer')}'s 3D Display Case">
        <div class="lb-rank">${medals[i] || '#' + (i + 1)}</div>
        <div class="lb-user">
          ${r.photoURL ? `<img src="${esc(r.photoURL)}" alt="">` : ''}
          <div style="min-width:0"><div class="lb-name">${esc(r.displayName || 'Trainer')}${isMe ? ' (You)' : ''}${lvBadge}${titleBadge}</div><div class="lb-sub">${esc(sub)} · <span style="color:var(--yellow)">🏆 View Showcase</span></div>${rowShowcaseHtml}</div>
        </div>
        ${bestPullHtml}
        <div class="lb-val" style="display:flex;align-items:center;gap:8px;justify-content:flex-end">
          ${!isMe ? `<button type="button" class="btn xs ghost lb-gift-quick" data-lb-gift="${i}" title="Send a wrapped Gift Pack/Card or Offline Trade to ${esc(r.displayName || 'Trainer')}">🎁</button>` : ''}
          <span>${valText}</span>
        </div>
      </div>`;
    }).join('');
    $('#lbList').querySelectorAll('[data-lb-row]').forEach((el) => {
      el.onclick = () => {
        const r = rows[+el.dataset.lbRow];
        if (r) openPublicProfile(r);
      };
    });
    $('#lbList').querySelectorAll('[data-lb-gift]').forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const r = rows[+btn.dataset.lbGift];
        if (!r) return;
        openMailModal('send', {
          uid: r.uid,
          name: r.displayName || 'Trainer',
          photoURL: r.photoURL || '',
          showcase: Array.isArray(r.showcase) ? r.showcase : [],
        });
      };
    });
    $('#lbList').querySelectorAll('.lb-best-pull[data-lb-idx]').forEach((el) => {
      el.onclick = (ev) => {
        ev.stopPropagation();
        const r = rows[+el.dataset.lbIdx];
        if (!r || !r.bestPullName) return;
        openZoomCard({
          imgUrl: r.bestPullImg,
          name: r.bestPullName,
          setName: r.bestPullSet || '',
          price: r.bestPullPrice || 0,
          source: `Biggest Pull by ${r.displayName || 'Trainer'}`,
        });
      };
    });
  }

  function renderLeaderboardView() {
    const user = window.PokeCloud?.getUser();
    if (!user) {
      $('#lbGate').classList.remove('hidden');
      $('#lbList').innerHTML = '';
      renderWeeklyFamilyAwards([]);
      if (lbMetaTimer) { clearInterval(lbMetaTimer); lbMetaTimer = null; }
      return;
    }
    $('#lbGate').classList.add('hidden');
    if (!lbRawRows.length) {
      $('#lbList').innerHTML = '<div class="empty"><span class="spinner"></span>Loading live rankings…</div>';
    }
    if (S.cloudHydrated) flushCloudSyncNow();
    refreshLeaderboardMeta();
    if (lbMetaTimer) clearInterval(lbMetaTimer);
    lbMetaTimer = setInterval(() => {
      if ($('#view-leaderboard')?.classList.contains('active') && $('#ranksPanel') && !$('#ranksPanel').classList.contains('hidden')) {
        refreshLeaderboardMeta();
      } else {
        clearInterval(lbMetaTimer);
        lbMetaTimer = null;
      }
    }, 15000);

    if (S.lbUnsub) { S.lbUnsub(); S.lbUnsub = null; }
    S.lbUnsub = window.PokeCloud.watchLeaderboard(S.lbMetric, (rows) => {
      lbRawRows = Array.isArray(rows) ? rows : [];
      paintLeaderboardRows();
    }, (err) => {
      if (Object.keys(S.lbMetaMap || {}).length) {
        paintLeaderboardRows();
      } else {
        $('#lbList').innerHTML = `<div class="empty">Could not load leaderboard: ${esc(err.message)}</div>`;
      }
    });
  }

  // ---------------- stats ----------------
  function loadStats() {
    return { battles: 0, wins: 0, losses: 0, ties: 0, spent: 0, pulledValue: 0, wonValue: 0, expectedValue: 0, packs: 0, streak: 0, bestStreak: 0, bestPull: null, history: [], ...load('ppb_stats', {}) };
  }

  function renderStats() {
    checkGlobalAchievements();
    renderCosmeticsUI();
    renderMasterTrophiesStats();
    renderPopReport();
    renderAchievements();
    const st = loadStats();
    const wr = st.battles ? Math.round((st.wins / st.battles) * 100) + '%' : '—';
    const luck = currentLuckPct();
    const svVal = sealedVaultValue();
    const stat = (k, v, style = '') => `<div class="stat"><div class="k">${k}</div><div class="v" style="${style}">${v}</div></div>`;
    $('#statsGrid').innerHTML = [
      stat('Net Worth', money(totalNetWorth()), 'color:var(--win)'),
      stat('Bankroll', money(getBankroll())),
      stat('Sealed Vault', svVal > 0 ? money(svVal) : '$0.00', svVal > 0 ? 'color:var(--yellow)' : ''),
      stat('Badges & Cups', `${getBadges().length} / ${P.LADDER.length + P.CUP_TIERS.length}`),
      stat('Record (W-L-T)', `${st.wins}-${st.losses}-${st.ties}`),
      stat('Win rate', wr),
      stat('Lifetime Luck', st.expectedValue ? `${luck >= 0 ? '+' : ''}${luck.toFixed(1)}%` : '—', `color:${luck >= 0 ? 'var(--win)' : '#ff7b7b'}`),
      stat('Best win streak', st.bestStreak || '—'),
      stat('Packs ripped', st.packs),
      st.bestPull
        ? `<div class="stat" style="grid-column:1 / -1;display:flex;gap:12px;align-items:center"><img src="${img(st.bestPull.img)}" style="width:60px;border-radius:4px;flex-shrink:0" alt=""><div style="min-width:0"><div class="k">Best pull ever</div><div class="v" style="font-size:18px">${esc(st.bestPull.name)}</div><div class="muted small">${esc(st.bestPull.rarity || '')} · ${esc(st.bestPull.set)} · ${money(st.bestPull.price)}</div></div></div>`
        : stat('Best pull ever', '—'),
    ].join('');

    // Portfolio Net Worth Over Time SVG line chart
    const nwWrap = $('#netWorthChartWrap');
    const hist = load('ppb_nw_hist', []);
    if (nwWrap && hist.length >= 2) {
      nwWrap.classList.remove('hidden');
      const W = 720, H = 136, padX = 16, padY = 16;
      const vals = hist.map((p) => p.v);
      const minV = Math.min(...vals), maxV = Math.max(...vals, minV + 1);
      const pts = hist.map((p, i) => {
        const x = padX + (i / (hist.length - 1)) * (W - padX * 2);
        const y = H - padY - ((p.v - minV) / (maxV - minV)) * (H - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      const areaPts = `${padX},${H - padY} ${pts} ${W - padX},${H - padY}`;
      nwWrap.innerHTML = `
        <div class="box-chart-head">
          <span class="k">📈 Portfolio Net Worth Over Time</span>
          <span class="muted small">Low: <b>${money(minV)}</b> · High: <b style="color:var(--win)">${money(maxV)}</b></span>
        </div>
        <svg class="box-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
          <defs><linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#32dc86" stop-opacity="0.38"/><stop offset="100%" stop-color="#32dc86" stop-opacity="0.02"/></linearGradient></defs>
          <polygon points="${areaPts}" fill="url(#nwGrad)"/>
          <polyline points="${pts}" fill="none" stroke="#32dc86" stroke-width="2.5" stroke-linejoin="round"/>
        </svg>`;
    } else if (nwWrap) {
      nwWrap.classList.add('hidden');
    }

    // Personal Hit Feed (last 50 big pulls)
    const feedEl = $('#hitFeed');
    const feed = load('ppb_hitfeed', []);
    if (feedEl) {
      feedEl.innerHTML = feed.length
        ? feed.map((h, i) => `<div class="hf-item" data-hf="${i}">
            <img src="${img(h.img)}" alt="${esc(h.name)}">
            <div style="min-width:0">
              <div style="font-weight:800;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${h.godPack ? '✨ ' : ''}${esc(h.name)}</div>
              <div class="muted small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(h.set)} · ${esc(h.rarity)}</div>
              <div style="font-weight:900;color:var(--win);font-size:13px">${money(h.price)}</div>
            </div>
          </div>`).join('')
        : '<div class="empty">Pull any $10+ card, Ultra/Illustration/Secret Rare, or God Pack to populate your Hit Feed!</div>';
      feedEl.querySelectorAll('[data-hf]').forEach((el) => {
        el.onclick = () => {
          const h = feed[+el.dataset.hf];
          if (h) openZoomCard({ imgUrl: h.large || h.img, name: h.name, rarity: h.rarity, price: h.price, setName: h.set, source: 'Personal Hit Feed' });
        };
      });
    }

    $('#history').innerHTML = st.history.length
      ? st.history.map((h) => `<div class="hrow"><span class="res ${h.res}">${h.res === 'W' ? 'WIN' : h.res === 'L' ? 'LOSS' : 'DRAW'}</span><span>${esc(h.set)} · ${h.packs} pk${h.rule === 'highest' ? ' · Highest' : ''}${h.opp && h.opp !== 'Rival' ? ` · vs ${esc(h.opp)}` : ''}</span><span>${money(h.you)}</span><span class="muted">vs ${money(h.cpu)}</span></div>`).join('')
      : '<div class="empty">No battles yet.</div>';
  }

  // ---------------- zoom & price verifier modal ----------------
  function openZoomPull(p, setName) {
    const rawKey = (p?.card?.id || '') + (p?.reverse ? '-rev' : '');
    const inBinder = rawKey && load('ppb_binder', {})[rawKey] ? rawKey : '';
    openZoomCard({
      imgUrl: p.card.images?.large || p.card.images?.small,
      smallUrl: p.card.images?.small || '',
      name: p.card.name, number: p.card.number, rarity: p.card.rarity,
      variant: p.variant, price: p.price, source: p.source,
      breakdown: p.breakdown, updatedAt: p.card.updatedAt, tcgUrl: p.card.tcgUrl, setName,
      binderKey: inBinder,
    });
  }

  function openZoomCard({ imgUrl, smallUrl = '', name, number, rarity, variant, price, source, breakdown, updatedAt, tcgUrl, setName, grade, slabLabel, slabObj, binderKey = '' }) {
    const z = $('#zoomImg');
    const slab = $('#zoomSlab');
    const slabWrap = $('#zoomSlabWrap');
    const zoomBox = $('#zoomBox');
    const loupeTip = $('#zoomLoupeTip');
    const flipBtn = $('#zoomFlipBtn');
    const centerBtn = $('#zoomCenterBtn');
    const uvBtn = $('#zoomUvBtn');
    const gradeBtn = $('#zoomGradeBtn');
    const isSealedShowcase = /sealed/i.test(variant || '');
    const isRev = !grade && /reverse/i.test(variant || '');
    const revS = isRev ? resolveRevStyle({ reverse: true, set: setName }) : null;
    const rawHolo = !grade ? holoTierClass(price, P.tierOf(rarity), isRev, setName) : '';
    const tiltHint = $('#zoomTiltHint');

    zoomBox?.classList.remove('uv-blacklight-on');
    loupeTip?.classList.add('hidden');
    if (loupeTip) loupeTip.innerHTML = '';

    const binderEntryForLoupe = binderKey ? load('ppb_binder', {})[binderKey] : null;
    const cardCent = (!grade && !isSealedShowcase && P.centeringMeta)
      ? P.centeringMeta(binderEntryForLoupe || { id: binderKey || `${name || ''}-${number || ''}-${setName || ''}` })
      : null;

    if (grade && slabWrap) {
      z?.classList.add('hidden');
      slab?.classList.add('hidden');
      const s = slabObj || { grader: 'PSA', disp: String(grade), blackLabel: false, pristine: false, tagScore: null, cert: '', subgrades: null };
      slabWrap.innerHTML = realSlabHTML({
        imgUrl, smallUrl, name, set: setName, number,
        grader: s.grader, disp: s.disp, blackLabel: s.blackLabel, pristine: s.pristine,
        tagScore: s.tagScore, cert: s.cert, subgrades: s.subgrades, withBack: true,
      });
      slabWrap.classList.remove('hidden');
      if (tiltHint) { tiltHint.textContent = '👆 Drag slab in 3D'; tiltHint.classList.remove('hidden'); }
    } else if (slabWrap && !isSealedShowcase) {
      z?.classList.add('hidden');
      slab?.classList.add('hidden');
      const foilCls = rawHolo || (revS ? `rev-foil rev-${esc(revS.id)}` : 'crisp-matte-card');
      const crispSrc = esc(hdImg(imgUrl || smallUrl, smallUrl || imgUrl));
      const centStyle = cardCent ? `style="--cent-dx:${cardCent.dx}%;--cent-dy:${cardCent.dy}%"` : '';
      const centTagText = cardCent ? `${cardCent.ratio} · ${cardCent.id === 'gem' ? 'PRISTINE 2.2×' : cardCent.id === 'mint' ? 'MINT 1.0×' : 'OFF-CENTER'}` : '50/50 · 55/45 LOUPE';
      const centeringOverlay = `<div class="zoom-centering-grid hidden" aria-hidden="true"><span class="cg-box cg-outer"></span><span class="cg-box cg-55"></span><span class="cg-box cg-50"></span><span class="cg-cross-h"></span><span class="cg-cross-v"></span><span class="cg-tag">${esc(centTagText)}</span></div>`;
      const frontRaw = `<div class="raw-zoom-card ${foilCls}" ${centStyle}>
        ${revS ? revOverlayHTML(revS) : ''}
        <img class="zoom-art" src="${crispSrc}" alt="${esc(name || '')}">
        ${centeringOverlay}
        <div class="rs-glass-sheen raw-sheen"></div>
      </div>`;
      const backRaw = `<div class="raw-zoom-card raw-zoom-back">
        <div class="zoom-card-back-art">
          <div class="zcb-ring"><div class="zcb-pokeball"></div></div>
          <span class="zcb-brand">POKÉMON TCG</span>
        </div>
        <div class="rs-glass-sheen raw-sheen"></div>
      </div>`;
      slabWrap.innerHTML = `<div class="zoom-flip-stage foil-tilt" id="zoomFlipStage">
        <div class="zoom-flip-inner">
          <div class="zoom-flip-face front">${frontRaw}</div>
          <div class="zoom-flip-face back">${backRaw}</div>
        </div>
      </div>`;
      slabWrap.classList.remove('hidden');
      if (tiltHint) {
        const artLabel = rawHolo.includes('starlight') ? 'Starlight Holo'
          : rawHolo.includes('cosmos') ? 'Cosmos Holo'
            : rawHolo.includes('art-holo') ? 'Artwork Holo'
              : rawHolo ? 'Prismatic Holo' : '3D Card';
        tiltHint.textContent = revS ? `👆 Drag to tilt ${revS.label}` : `👆 Drag to tilt ${artLabel}`;
        tiltHint.classList.remove('hidden');
      }
    } else {
      if (slabWrap) { slabWrap.classList.add('hidden'); slabWrap.innerHTML = ''; }
      if (tiltHint) tiltHint.classList.add('hidden');
      z?.classList.remove('hidden');
      if (z) { z.style.visibility = ''; delete z.dataset.retried; delete z.dataset.hdFallback; z.src = hdImg(imgUrl || smallUrl, smallUrl || imgUrl); }
      if (grade && slab) { slab.textContent = `${slabLabel || ('PSA ' + grade)} SLAB`; slab.classList.remove('hidden'); }
      else slab?.classList.add('hidden');
    }

    // Wire 🔄 Flip Front ⇄ Back
    if (flipBtn) {
      const stageEl = $('#zoomFlipStage');
      flipBtn.classList.toggle('hidden', !stageEl);
      flipBtn.classList.remove('primary');
      flipBtn.textContent = '🔄 Flip Back';
      if (stageEl) {
        flipBtn.onclick = () => {
          const flipped = stageEl.classList.toggle('is-flipped');
          flipBtn.classList.toggle('primary', flipped);
          flipBtn.textContent = flipped ? '🔄 Flip Front' : '🔄 Flip Back';
          SFX.flip();
        };
      }
    }

    // Wire 🎯 Collector's 50/50 & 55/45 Centering Gauge (Raw Cards)
    if (centerBtn) {
      const showCenter = !grade && !isSealedShowcase && !!$('#zoomFlipStage');
      centerBtn.classList.toggle('hidden', !showCenter);
      centerBtn.classList.remove('primary');
      centerBtn.textContent = cardCent ? `🎯 ${cardCent.ratio} Loupe` : '🎯 Centering';
      if (showCenter) {
        centerBtn.onclick = () => {
          const gridEl = slabWrap?.querySelector('.zoom-centering-grid');
          const rawCardEl = slabWrap?.querySelector('.raw-zoom-card');
          if (!gridEl) return;
          $('#zoomFlipStage')?.classList.remove('is-flipped');
          if (flipBtn) { flipBtn.classList.remove('primary'); flipBtn.textContent = '🔄 Flip Back'; }
          const active = !gridEl.classList.toggle('hidden');
          rawCardEl?.classList.toggle('loupe-centering-on', active);
          centerBtn.classList.toggle('primary', active);
          if (loupeTip) {
            if (active) {
              const setMeta = S.sets.find((s) => s.name === setName);
              const era = P.eraOfSet ? P.eraOfSet(setMeta || setName || '') : 'modern';
              const psaPv = P.graderPreview ? P.graderPreview(Math.max(0.25, Number(price) || 1), 'PSA', era, cardCent?.id) : null;
              const bgsPv = P.graderPreview ? P.graderPreview(Math.max(0.25, Number(price) || 1), 'BGS', era, cardCent?.id) : null;
              const verdictHtml = cardCent
                ? `<b style="color:${cardCent.color}">🎯 ${esc(cardCent.label)}:</b> ${esc(cardCent.tip)}`
                : `🎯 <b>Pre-Grade Centering Loupe:</b> Cyan = <b>50/50</b> · Gold = <b>55/45</b>`;
              loupeTip.innerHTML = `${verdictHtml}${psaPv ? ` · PSA 10: <b style="color:var(--win)">${money(psaPv.topValue)}</b> (<b>${psaPv.gemRatePct}%</b> Gem rate)` : ''}${bgsPv ? ` · BGS 10 BL: <b style="color:var(--yellow)">${money(bgsPv.topValue)}</b>` : ''}`;
              loupeTip.classList.remove('hidden');
            } else {
              loupeTip.classList.add('hidden');
            }
          }
        };
      }
    }

    // Wire 🔦 365nm UV Blacklight Security Check (Graded Slabs)
    if (uvBtn) {
      const showUv = !!grade && !!$('#zoomFlipStage');
      uvBtn.classList.toggle('hidden', !showUv);
      uvBtn.classList.remove('primary');
      uvBtn.textContent = '🔦 UV Check';
      if (showUv) {
        uvBtn.onclick = () => {
          const on = zoomBox?.classList.toggle('uv-blacklight-on');
          uvBtn.classList.toggle('primary', !!on);
          uvBtn.textContent = on ? '🔦 UV: ON' : '🔦 UV Check';
          if (loupeTip) {
            if (on) {
              const gName = slabObj?.grader || 'PSA';
              const certN = slabObj?.cert || '84920144';
              loupeTip.innerHTML = `🔦 <b>365nm UV Security Verified:</b> Authentic ${esc(gName)} fluorescent watermark &amp; sonic-weld seal detected (Cert <b>#${esc(certN)}</b>).`;
              loupeTip.classList.remove('hidden');
            } else {
              loupeTip.classList.add('hidden');
            }
          }
        };
      }
    }

    const gyroBtn = $('#zoomGyroBtn');
    const can3d = !!$('#zoomFlipStage');
    if (gyroBtn) {
      gyroBtn.classList.toggle('hidden', !(can3d && typeof window.DeviceOrientationEvent !== 'undefined'));
    }
    const binderEntry = binderKey ? load('ppb_binder', {})[binderKey] : null;
    const probeEntry = binderEntry || (isSealedShowcase ? null : {
      cardId: '',
      set: setName || '',
      price: Number(price) || 0,
      grade: Number(grade) || 0,
      grader: slabObj?.grader || '',
    });
    const zoomMktAdv = probeEntry ? cardMarketAdvice(probeEntry) : null;
    $('#zoomInfo').textContent = `${name}${number ? ' #' + number : ''}${variant ? ' · ' + variant : ''}${rarity ? ' · ' + rarity : ''} · ${money(price)}${setName ? ' · ' + setName : ''}`;
    const chips = [];
    if (breakdown?.market) chips.push(`<span>Market <b>${money(breakdown.market)}</b></span>`);
    if (breakdown?.low) chips.push(`<span>Low <b>${money(breakdown.low)}</b></span>`);
    if (breakdown?.mid) chips.push(`<span>Mid <b>${money(breakdown.mid)}</b></span>`);
    if (breakdown?.high) chips.push(`<span>High <b>${money(breakdown.high)}</b></span>`);
    if (source) chips.push(`<span>${esc(source)}${updatedAt ? ` (${esc(updatedAt)})` : ''}</span>`);
    if (zoomMktAdv?.kind === 'sell') {
      const baseP = Number(binderEntry?.price ?? price) || 0;
      const boostedP = +(baseP * (1 + zoomMktAdv.pct / 100)).toFixed(2);
      chips.push(`<span class="zoom-mkt-callout sell"><b>${esc(zoomMktAdv.tag)}:</b> Sells for <b>${money(boostedP)}</b> (base ${money(baseP)}) — ${esc(zoomMktAdv.reason)}</span>`);
    } else if (zoomMktAdv?.kind === 'hold') {
      chips.push(`<span class="zoom-mkt-callout hold"><b>🛡️ HOLD (SET IN -${zoomMktAdv.pct}% DIP):</b> ${esc(setName || 'This set')} packs are discounted right now — rip cheap &amp; hold cards until a +34%..+44% Market Boom!</span>`);
    }
    if (!grade && !isSealedShowcase && P.gradeEvSummary) {
      const rawP = Number(binderEntry?.basePrice ?? binderEntry?.price ?? price) || 0;
      if (rawP > 0) {
        const setMetaEv = S.sets.find((s) => s.name === setName);
        const eraEv = P.eraOfSet ? P.eraOfSet(setMetaEv || setName || '') : 'modern';
        const ev = P.gradeEvSummary(rawP, eraEv, cardCent?.id);
        const b = ev.best;
        const evSigned = `${b.expectedNetProfit >= 0 ? '+' : '-'}${money(Math.abs(b.expectedNetProfit))}`;
        const centTag = cardCent ? ` · ${esc(cardCent.ratio)}` : '';
        if (ev.verdict === 'yes') {
          chips.push(`<span class="zoom-ev-callout yes"><b>✅ Worth Grading (${evSigned} avg EV):</b> Best via <b>${b.grader.name}</b> (${b.gemRatePct}% Gem+${centTag})</span>`);
        } else if (ev.verdict === 'coinflip') {
          chips.push(`<span class="zoom-ev-callout mid"><b>⚖️ Grading Toss-Up (${evSigned} avg EV):</b> Best via <b>${b.grader.name}</b> (${b.gemRatePct}% Gem+${centTag})</span>`);
        } else {
          chips.push(`<span class="zoom-ev-callout no"><b>⚠️ Keep Raw (${evSigned} avg EV):</b> ${b.grader.name} fee (${money(b.fee)}) outweighs average slab return${centTag}</span>`);
        }
      }
    }
    $('#zoomPrices').innerHTML = chips.join('');
    if (gradeBtn) {
      gradeBtn.classList.toggle('hidden', !binderEntry);
      if (binderEntry) {
        if (binderEntry.grade) {
          gradeBtn.textContent = '🔨 Crack / Crossover';
          gradeBtn.classList.remove('primary');
          gradeBtn.onclick = () => {
            zoomBox?.classList.remove('uv-blacklight-on');
            $('#zoomModal').classList.add('hidden');
            openSlabUpgradeModal(binderKey);
          };
        } else {
          const fee = P.gradingFeeFor ? P.gradingFeeFor(binderEntry.basePrice ?? binderEntry.price, 'CGC') : 12;
          gradeBtn.textContent = `🏆 Grade Card (from ${money(fee)})`;
          gradeBtn.classList.add('primary');
          gradeBtn.onclick = () => {
            zoomBox?.classList.remove('uv-blacklight-on');
            $('#zoomModal').classList.add('hidden');
            openGradePicker(binderKey);
          };
        }
      }
    }

    const lockBtn = $('#zoomLockBtn');
    if (lockBtn) {
      const hasBinderEntry = !!binderEntry;
      lockBtn.classList.toggle('hidden', !hasBinderEntry);
      if (hasBinderEntry) {
        const syncLockBtn = () => {
          const isL = isCardLocked(binderKey);
          lockBtn.textContent = isL ? '🔒 Locked' : '🔓 Lock Card';
          lockBtn.classList.toggle('primary', isL);
        };
        syncLockBtn();
        lockBtn.onclick = () => { toggleCardLock(binderKey); syncLockBtn(); };
      }
    }
    const link = $('#zoomLink');
    if (tcgUrl) { link.href = tcgUrl; link.classList.remove('hidden'); }
    else link.classList.add('hidden');
    $('#zoomModal').classList.remove('hidden');
  }

  // ---------------- PACKS & BOOSTER BOXES (1, 6, OR 36 PACKS), CHASE HUNT & MYSTERY VAULT ----------------
  function clearBoxStackTimer() {
    if (S.modes.boxStackTimer) { clearTimeout(S.modes.boxStackTimer); S.modes.boxStackTimer = null; }
  }

  function isRipFullyRevealed(ar) {
    return !!ar && !!ar.rippedWrapper && ar.flipped instanceof Set && ar.flipped.size >= (ar.pulls?.length || 0);
  }

  function syncFastRipButtons() {
    const on = !!S.fastRip;
    for (const sel of ['#boxFastRipBtn', '#boxFastRipTopBtn']) {
      const btn = $(sel);
      if (!btn) continue;
      btn.classList.toggle('primary', on);
      btn.classList.toggle('ghost', !on);
      btn.textContent = on ? '⚡ Fast Rip: ON' : '⚡ Fast Rip: Off';
    }
  }

  function toggleFastRipMode() {
    S.fastRip = !S.fastRip;
    save('ppb_fast_rip', S.fastRip ? 1 : 0);
    syncFastRipButtons();
    vibrate(14);
    if (S.fastRip && S.modes.activeRip && !isRipFullyRevealed(S.modes.activeRip)) {
      boxFlipRemaining();
    }
    showToast(S.fastRip ? '⚡ Fast Rip ON — packs auto-tear & rapid-flip!' : '⚡ Fast Rip Off — manual foil tear & card peel', 'info');
  }

  function syncAllStackModeButtons() {
    const label = S.stackMode ? '🃏 Grid View' : '🃏 Stack Pull';
    const arenaLabel = S.stackMode ? '🃏 Grid View' : '🃏 Stack';
    if ($('#stackModeBtn')) {
      $('#stackModeBtn').classList.toggle('primary', S.stackMode);
      $('#stackModeBtn').classList.toggle('ghost', !S.stackMode);
      $('#stackModeBtn').textContent = arenaLabel;
    }
    if ($('#boxStackModeBtn')) {
      $('#boxStackModeBtn').classList.toggle('primary', S.stackMode);
      $('#boxStackModeBtn').classList.toggle('ghost', !S.stackMode);
      $('#boxStackModeBtn').textContent = label;
    }
    syncFastRipButtons();
  }

  function mountActiveBoxRip({
    pulls, prep, setObj = null, slotIdx = -1, packNum = 1, totalPacks = 1,
    fromBox = false, fromSealed = false, isFree = false, costPaid = 0,
    triggeredHot = false, tactile = true, variantIdx = 0,
  }) {
    clearBoxStackTimer();
    const set = setObj || prep?.set || S.sets.find((s) => s.id === S.modes.setId) || { id: '', name: '' };
    const logo = img(set.images?.logo);
    const theme = P.packThemeOf ? P.packThemeOf(set) : 'sv';
    const arts = (prep && P.packArtsOf) ? P.packArtsOf(prep) : [];
    const packArt = arts.length ? arts[Math.abs(variantIdx) % arts.length] : null;
    const flipped = tactile ? new Set() : new Set(pulls.map((_, i) => i));
    const ar = {
      uid: 'rip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      pulls,
      setId: set.id,
      setName: set.name,
      logo,
      theme,
      packArt,
      variantIdx,
      slotIdx,
      packNum,
      totalPacks,
      fromBox,
      fromSealed,
      isFree,
      costPaid,
      triggeredHot,
      rippedWrapper: !tactile,
      flipped,
      stackCursor: tactile ? 0 : pulls.length,
    };
    S.modes.activeRip = ar;
    if (tactile && S.fastRip) {
      setTimeout(() => {
        if (S.modes.activeRip === ar && S.fastRip && !isRipFullyRevealed(ar)) {
          boxFlipRemaining();
        }
      }, 150);
    }
  }

  function syncBoxStackClasses() {
    const container = $('#boxLastCards');
    const ar = S.modes.activeRip;
    if (!container) return;
    const cards = [...container.querySelectorAll('.card')];
    const oldHud = container.querySelector('.stack-hud');
    if (!cards.length || !ar || !ar.rippedWrapper) {
      if (oldHud) oldHud.remove();
      container.classList.remove('stack-mode');
      return;
    }
    if (!S.stackMode || ar.stackCursor >= cards.length || isRipFullyRevealed(ar) && ar.stackCursor >= cards.length) {
      if (oldHud) oldHud.remove();
      container.classList.remove('stack-mode');
      cards.forEach((c) => c.classList.remove('stack-done', 'stack-top', 'stack-next', 'stack-back', 'stack-far', 'stack-final-suspense'));
      return;
    }
    container.classList.add('stack-mode');
    const cur = Math.max(0, Math.min(cards.length - 1, ar.stackCursor));
    const isLast = cur === cards.length - 1;
    const topCard = cards[cur];
    const topFlipped = topCard?.classList.contains('flipped');
    cards.forEach((c, i) => {
      c.classList.remove('stack-done', 'stack-top', 'stack-next', 'stack-back', 'stack-far', 'stack-final-suspense');
      if (i < cur) c.classList.add('stack-done');
      else if (i === cur) {
        c.classList.add('stack-top');
        if (isLast && !topFlipped) c.classList.add('stack-final-suspense');
      } else if (i === cur + 1) c.classList.add('stack-next');
      else if (i === cur + 2) c.classList.add('stack-back');
      else c.classList.add('stack-far');
    });
    let hud = oldHud;
    if (!hud) {
      hud = document.createElement('div');
      hud.className = 'stack-hud';
      container.prepend(hud);
    }
    if (isLast && !topFlipped) {
      hud.innerHTML = `<span class="sh-final">★ FINAL CARD (${cards.length}/${cards.length}) · Slide to peel or tap to reveal!</span>`;
    } else if (topFlipped) {
      hud.innerHTML = `<span>Card ${cur + 1} / ${cards.length} · <b>Tap or swipe card off →</b></span>`;
    } else {
      hud.innerHTML = `<span>Card ${cur + 1} / ${cards.length} · Tap or swipe to pull!</span>`;
    }
  }

  function advanceBoxStackCard(expectedIdx = null) {
    clearBoxStackTimer();
    const ar = S.modes.activeRip;
    const container = $('#boxLastCards');
    if (!ar || !container) return;
    const cards = [...container.querySelectorAll('.card')];
    if (!cards.length) return;
    if (expectedIdx != null && ar.stackCursor !== expectedIdx) return;
    ar.stackCursor = Math.min(cards.length, ar.stackCursor + 1);
    syncBoxStackClasses();
  }

  function tearBoxPackWrapper() {
    const ar = S.modes.activeRip;
    if (!ar || ar.rippedWrapper) return;
    clearBoxStackTimer();
    ar.rippedWrapper = true;
    ar.stackCursor = 0;
    SFX.rip();
    vibrate(25);
    if (ar.pulls[0]?.godPack) {
      if (!ar.isFree) unlockAchievement('god_pack');
      showHitBanner('✨ GOD PACK!! ✨', { card: { name: 'Every single card is a HIT!' }, tier: 'special', price: ar.pulls.reduce((a, p) => a + p.price, 0) });
      triggerDramaReveal();
    } else if (ar.triggeredHot) {
      showHitBanner('🔥 HOT PACK!!', { card: { name: 'Pity Meter Full — Guaranteed Ultra+ Hit!' }, tier: 'ultra', price: ar.pulls[ar.pulls.length - 1]?.price || 0 });
    }
    renderBoxRipStage();
  }

  function boxFlipCard(i, skipDelay = false) {
    const ar = S.modes.activeRip;
    if (!ar || !ar.rippedWrapper || !ar.pulls || ar.flipped.has(i) || i < 0 || i >= ar.pulls.length) return;
    ar.flipped.add(i);
    const yp = ar.pulls[i];
    applyCardRevealDOM(document.querySelector(`#boxLastCards .card[data-i="${i}"]`), yp, i);

    if (S.stackMode) {
      clearBoxStackTimer();
      ar.stackCursor = i;
      syncBoxStackClasses();
      const isLast = i === ar.pulls.length - 1;
      const isHit = yp.price >= 3 || ['holo', 'double', 'ultra', 'illustration', 'special'].includes(yp.tier);
      if (skipDelay) {
        ar.stackCursor = i + 1;
        setTimeout(syncBoxStackClasses, 180);
      } else if (isLast) {
        S.modes.boxStackTimer = setTimeout(() => advanceBoxStackCard(i), isHit ? 1450 : 900);
      } else if (!isHit) {
        S.modes.boxStackTimer = setTimeout(() => advanceBoxStackCard(i), 580);
      } else if ($('#boxLastHint')) {
        $('#boxLastHint').textContent = '✨ Nice pull! Tilt or tap 🔍 to inspect, then tap or swipe card off →';
      }
    }

    SFX.flip();
    if (yp.price >= 50 || yp.tier === 'special') {
      vibrate([30, 25, 75]);
      showHitBanner('🔥 MASSIVE HIT!!', yp);
      triggerDramaReveal();
    } else {
      SFX.hit(yp.tier, yp.price);
      if (yp.price >= 15 || yp.tier === 'ultra' || yp.tier === 'illustration') vibrate([18, 25, 40]);
      else if (yp.tier === 'holo' || yp.tier === 'double') vibrate(12);
      if (isBigHit(yp)) {
        showHitBanner('You pulled', yp);
        if (yp.price >= BIG_HIT_USD) { Confetti.burst(85); Confetti.shake(); }
      }
    }

    updateBoxRipHeader();
    if (ar.fromBox && isRipFullyRevealed(ar)) {
      renderBoxUI({ preserveRipDOM: true });
    }
  }

  function boxFlipNext() {
    const ar = S.modes.activeRip;
    if (!ar) return;
    if (!ar.rippedWrapper) { tearBoxPackWrapper(); return; }
    if (S.stackMode) {
      const topEl = $('#boxLastCards .card.stack-top');
      if (topEl && topEl.classList.contains('flipped')) {
        advanceBoxStackCard(Number(topEl.dataset.i));
        return;
      }
    }
    const nextIdx = ar.pulls.findIndex((_, i) => !ar.flipped.has(i));
    if (nextIdx !== -1) boxFlipCard(nextIdx);
  }

  let boxFlipBusy = false;
  async function boxFlipRemaining() {
    const ar = S.modes.activeRip;
    if (!ar || boxFlipBusy) return;
    if (!ar.rippedWrapper) tearBoxPackWrapper();
    const rem = ar.pulls.map((_, i) => i).filter((i) => !ar.flipped.has(i));
    if (!rem.length) return;
    clearBoxStackTimer();
    boxFlipBusy = true;
    for (let k = 0; k < rem.length; k++) {
      if (S.modes.activeRip !== ar) break;
      const idx = rem[k];
      if (idx === ar.pulls.length - 1 && rem.length > 1) await sleep(220);
      boxFlipCard(idx, true);
      if (k < rem.length - 1) await sleep(60);
    }
    if (S.modes.activeRip === ar) {
      ar.stackCursor = ar.pulls.length;
      syncBoxStackClasses();
      updateBoxRipHeader();
      if (ar.fromBox) renderBoxUI({ preserveRipDOM: true });
    }
    boxFlipBusy = false;
  }

  function updateBoxRipHeader() {
    const ar = S.modes.activeRip;
    const wrap = $('#boxLastWrap');
    if (!wrap || !ar || !ar.pulls?.length) {
      wrap?.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    const b = S.modes.box;
    const totalCards = ar.pulls.length;
    const flippedCnt = ar.flipped.size;
    const done = ar.rippedWrapper && flippedCnt >= totalCards;
    const revealedVal = ar.pulls.reduce((sum, p, idx) => sum + (ar.flipped.has(idx) ? p.price : 0), 0);
    const packLabel = ar.fromBox
      ? `Pack #${ar.packNum} / ${ar.totalPacks}`
      : `${ar.fromSealed ? '💼 Unsealed ' : ''}${ar.setName} Booster Pack`;

    if ($('#boxLastTitle')) {
      $('#boxLastTitle').textContent = !ar.rippedWrapper
        ? `✂️ ${packLabel} — Sealed Wrapper`
        : done
          ? `${packLabel} Pulls`
          : `🃏 Ripping ${packLabel}`;
    }
    if ($('#boxLastVal')) {
      if (!ar.rippedWrapper) {
        $('#boxLastVal').textContent = ar.isFree ? 'Free Practice' : (!ar.fromBox && ar.costPaid ? `Paid ${money(ar.costPaid)}` : '');
      } else if (!done) {
        $('#boxLastVal').textContent = `Revealed: ${money(revealedVal)}`;
      } else {
        const plTxt = (!ar.fromBox && !ar.isFree && ar.costPaid > 0)
          ? ` (${revealedVal - ar.costPaid >= 0 ? '+' : '-'}${money(Math.abs(revealedVal - ar.costPaid))})`
          : '';
        $('#boxLastVal').textContent = `${money(revealedVal)}${plTxt}`;
      }
    }
    if ($('#boxLastProgress')) {
      $('#boxLastProgress').textContent = !ar.rippedWrapper
        ? '10 Cards Sealed'
        : done
          ? `${ar.isFree ? 'Practice rip' : '✓ Saved to Binder'}`
          : `${flippedCnt} / ${totalCards} flipped`;
    }

    $('#boxRipWrapperBtn')?.classList.toggle('hidden', ar.rippedWrapper);
    $('#boxFlipNextBtn')?.classList.toggle('hidden', !ar.rippedWrapper || done);
    $('#boxFlipAllBtn')?.classList.toggle('hidden', !ar.rippedWrapper || done);
    $('#boxStackModeBtn')?.classList.toggle('hidden', done);
    syncAllStackModeButtons();

    const nextBtn = $('#boxNextPackBtn');
    if (nextBtn) {
      if (ar.fromBox && b) {
        const left = (b.totalPacks || 36) - b.opened;
        nextBtn.classList.toggle('hidden', !ar.rippedWrapper || left <= 0);
        if (left > 0) nextBtn.textContent = `▶ Next Pack (${left} Left)`;
      } else {
        const prep = S.modes.prep;
        const isFreeMode = S.modes.stakes === 'free';
        const singleCost = prep ? (isFreeMode ? 0 : effectivePackCost(prep)) : 0;
        nextBtn.classList.toggle('hidden', !done || !prep);
        nextBtn.textContent = isFreeMode ? '🃏 Rip Another Pack (Free)' : `🃏 Rip Another Pack (${money(singleCost)})`;
      }
    }

    if ($('#boxLastHint')) {
      if (!ar.rippedWrapper) {
        $('#boxLastHint').textContent = 'Drag across the top foil seal (or tap the pack) to tear it open!';
      } else if (!done) {
        $('#boxLastHint').textContent = S.stackMode
          ? 'Tap or swipe each card off the stack one-by-one — final card is the ★ HIT!'
          : 'Tap or swipe across cards to flip! Slide ★ FINAL HIT to slow-peel, or tap 🔍 to inspect.';
      } else {
        const newCnt = ar.pulls.filter((p) => p.isNew).length;
        $('#boxLastHint').textContent = `Pack complete!${newCnt ? ` ✨ ${newCnt} NEW card${newCnt === 1 ? '' : 's'} discovered!` : ''} Tap 🔍 on any card to inspect or grade in Binder.`;
      }
    }
  }

  function renderBoxRipStage(preserveIfMounted = false) {
    const ar = S.modes.activeRip;
    const lane = $('#boxLastCards');
    const wrap = $('#boxLastWrap');
    if (!wrap || !lane || !ar || !ar.pulls?.length) {
      wrap?.classList.add('hidden');
      return;
    }
    updateBoxRipHeader();
    const wantKey = `${ar.uid}:${ar.rippedWrapper ? 'cards' : 'wrapper'}`;
    if (preserveIfMounted && lane.dataset.mountKey === wantKey) {
      syncBoxStackClasses();
      return;
    }
    lane.dataset.mountKey = wantKey;
    if (!ar.rippedWrapper) {
      lane.classList.remove('stack-mode');
      lane.classList.add('has-wrapper');
      lane.innerHTML = packWrapperHTML(ar.logo, true, null, ar.theme, ar.packArt, ar.setId, ar.variantIdx);
    } else {
      lane.classList.remove('has-wrapper');
      lane.innerHTML = ar.pulls.map((p, i) => cardHTML({ ...p, flipped: ar.flipped.has(i) }, i)).join('');
      syncBoxStackClasses();
    }
  }

  function setupBoxRipGestures() {
    const lane = $('#boxLastCards');
    if (!lane) return;
    let swipeFlipping = false;
    let tearState = null;
    let peekCard = null;
    let stackDrag = null;

    const startFinalPeel = (cardEl, idx, e) => {
      const rect = cardEl.getBoundingClientRect();
      peekCard = {
        el: cardEl, idx,
        startY: e.clientY, startX: e.clientX,
        h: Math.max(140, rect.height),
        pct: 0, moved: 0,
      };
    };

    lane.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.inspect-btn')) return;
      const packEl = e.target.closest('.pack.rippable');
      if (packEl) {
        e.preventDefault();
        const rect = packEl.getBoundingClientRect();
        tearState = { packEl, startX: e.clientX, width: Math.max(120, rect.width), torn: false, moved: 0, pct: 0, pointerType: e.pointerType || 'mouse' };
        return;
      }
      if (S.stackMode && lane.classList.contains('stack-mode')) {
        const topEl = e.target.closest('.card.stack-top');
        if (!topEl) return;
        e.preventDefault();
        const idx = Number(topEl.dataset.i);
        if (!Number.isInteger(idx)) return;
        const wasFlipped = topEl.classList.contains('flipped');
        if (!wasFlipped && topEl.classList.contains('rare-slot')) {
          startFinalPeel(topEl, idx, e);
          return;
        }
        topEl.classList.add('dragging');
        stackDrag = { el: topEl, idx, startX: e.clientX, dx: 0, wasFlipped };
        return;
      }
      const cardEl = e.target.closest('.card:not(.flipped)');
      if (!cardEl) return;
      e.preventDefault();
      const idx = Number(cardEl.dataset.i);
      if (!Number.isInteger(idx)) return;
      if (cardEl.classList.contains('rare-slot')) {
        startFinalPeel(cardEl, idx, e);
        return;
      }
      swipeFlipping = true;
      boxFlipCard(idx);
    });

    window.addEventListener('pointermove', (e) => {
      if (tearState && !tearState.torn) {
        const dx = Math.abs(e.clientX - tearState.startX);
        tearState.moved = Math.max(tearState.moved, dx);
        const pct = Math.min(100, (dx / (tearState.width * 0.55)) * 100);
        tearState.pct = Math.max(tearState.pct || 0, pct);
        const bar = tearState.packEl.querySelector('.tear-progress');
        if (bar) bar.style.width = pct + '%';
        if (pct >= 62) {
          tearState.torn = true;
          tearState.packEl.classList.add('torn');
          tearBoxPackWrapper();
        }
        return;
      }
      if (peekCard) {
        const dist = Math.max(e.clientY - peekCard.startY, Math.abs(e.clientX - peekCard.startX) * 0.85, 0);
        peekCard.moved = Math.max(peekCard.moved, dist);
        const pct = Math.min(100, (dist / (peekCard.h * 0.72)) * 100);
        peekCard.pct = pct;
        if (pct > 3) {
          peekCard.el.classList.add('peeling-slow');
          peekCard.el.style.setProperty('--peel', pct.toFixed(1) + '%');
          onSlowPeelProgress(peekCard, pct);
        }
        if (pct >= 70) {
          const pc = peekCard;
          peekCard = null;
          pc.el.classList.remove('peeling-slow');
          pc.el.style.removeProperty('--peel');
          boxFlipCard(pc.idx);
        }
        return;
      }
      if (stackDrag) {
        const dx = e.clientX - stackDrag.startX;
        stackDrag.dx = dx;
        stackDrag.el.style.transform = `translateX(${dx}px) rotate(${(dx * 0.065).toFixed(1)}deg) scale(1.05)`;
        return;
      }
      if (swipeFlipping) {
        const target = document.elementFromPoint(e.clientX, e.clientY);
        const cardEl = target?.closest?.('#boxLastCards .card:not(.flipped)');
        if (cardEl) boxFlipCard(Number(cardEl.dataset.i));
      }
    });

    const onEnd = () => {
      if (tearState) {
        const ts = tearState;
        tearState = null;
        if (!ts.torn) {
          if (ts.moved < 32 || (ts.pct || 0) >= 24 || ts.pointerType === 'mouse') {
            ts.packEl.classList.add('torn');
            tearBoxPackWrapper();
          } else {
            const bar = ts.packEl.querySelector('.tear-progress');
            if (bar) bar.style.width = '0%';
          }
        }
      }
      if (stackDrag) {
        const sd = stackDrag;
        stackDrag = null;
        sd.el.classList.remove('dragging');
        sd.el.style.transform = '';
        if (sd.wasFlipped) advanceBoxStackCard(sd.idx);
        else boxFlipCard(sd.idx);
      }
      if (peekCard) {
        const pc = peekCard;
        peekCard = null;
        pc.el.classList.remove('peeling-slow', 'peeking');
        pc.el.style.removeProperty('--peel');
        if (pc.moved < 28 || pc.pct >= 22) boxFlipCard(pc.idx);
      }
      swipeFlipping = false;
    };
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', () => {
      if (peekCard) { peekCard.el.classList.remove('peeling-slow', 'peeking'); peekCard.el.style.removeProperty('--peel'); peekCard = null; }
      if (stackDrag) { stackDrag.el.classList.remove('dragging'); stackDrag.el.style.transform = ''; stackDrag = null; }
      tearState = null;
      swipeFlipping = false;
    });

    lane.addEventListener('click', (e) => {
      const btn = e.target.closest('.inspect-btn');
      if (!btn) return;
      const ar = S.modes.activeRip;
      const pull = ar?.pulls?.[Number(btn.dataset.inspect)];
      if (pull) openZoomPull(pull, ar.setName);
    });
  }

  let modesLoadToken = 0;
  async function initModesView() {
    if (!S.sets.length) return;
    const setId = $('#modeSetSelect').value || S.modes.setId || S.sets[0].id;
    S.modes.setId = setId;
    syncQuickSetActive('#modeQuickSets', setId);
    S.modes.hunting = false;
    const reqToken = ++modesLoadToken;
    const isCached = S.prepCache.has(setId);
    if (!isCached) {
      $('#boxSummary').innerHTML = '<span class="spinner"></span>Loading set data…';
      ['#buySinglePackBtn', '#buyBundleBtn', '#buyBoxBtn'].forEach((sel) => {
        const b = $(sel);
        if (b) b.disabled = true;
      });
    }
    try {
      const prep = await getPreparedSet(setId);
      if (reqToken !== modesLoadToken) return;
      ['#buySinglePackBtn', '#buyBundleBtn', '#buyBoxBtn'].forEach((sel) => {
        const b = $(sel);
        if (b) b.disabled = false;
      });
      S.modes.prep = prep;
      if (S.modes.box && S.modes.box.setId !== setId) {
        const tot = S.modes.box.totalPacks || 36;
        if (S.modes.box.isFree || S.modes.box.opened >= tot) {
          S.modes.box = null;
        }
      }
      if (!S.modes.box && S.modes.activeRip && S.modes.activeRip.setId !== setId) {
        clearBoxStackTimer();
        S.modes.activeRip = null;
      }
      const hSel = $('#huntTargetSelect');
      const chases = prep.topChases.slice(0, 10);
      hSel.innerHTML = chases.map((ch) => `<option value="${esc(ch.card.id)}">#${esc(ch.card.number)} ${esc(ch.card.name)} (${esc(ch.card.displayRarity)}) · ${money(ch.price)}</option>`).join('');
      if (!S.modes.hunt || S.modes.hunt.setId !== setId) resetHuntState();
      S.modeChasesExpanded = false;
      renderModesUI();
    } catch (e) {
      if (reqToken !== modesLoadToken) return;
      ['#buySinglePackBtn', '#buyBundleBtn', '#buyBoxBtn'].forEach((sel) => {
        const b = $(sel);
        if (b) b.disabled = false;
      });
      $('#boxSummary').textContent = 'Could not load set: ' + e.message;
    }
  }

  function renderModesUI() {
    const isHunt = S.modes.sub === 'hunt';
    const isVault = S.modes.sub === 'vault';
    const isAuction = S.modes.sub === 'auction';
    const isWheel = S.modes.sub === 'wheel';
    const isSealed = S.modes.sub === 'sealed';
    const isTradeUp = S.modes.sub === 'tradeup';
    const isWeekly = S.modes.sub === 'weekly';
    const isVendor = S.modes.sub === 'vendor';
    const hideSetUI = isVault || isAuction || isWheel || isSealed || isTradeUp || isWeekly || isVendor;
    $('#boxStage').classList.toggle('hidden', isHunt || hideSetUI);
    $('#huntStage').classList.toggle('hidden', !isHunt);
    $('#vaultStage')?.classList.toggle('hidden', !isVault);
    $('#auctionStage')?.classList.toggle('hidden', !isAuction);
    $('#wheelStage')?.classList.toggle('hidden', !isWheel);
    $('#sealedStage')?.classList.toggle('hidden', !isSealed);
    $('#tradeUpStage')?.classList.toggle('hidden', !isTradeUp);
    $('#weeklyStage')?.classList.toggle('hidden', !isWeekly);
    $('#vendorStage')?.classList.toggle('hidden', !isVendor);
    $('#huntTargetField').classList.toggle('hidden', !isHunt);
    $('#modeQuickSets')?.classList.toggle('hidden', hideSetUI);
    document.querySelector('.modes-setup')?.classList.toggle('hidden', hideSetUI);
    $('#modePityBar')?.classList.toggle('hidden', hideSetUI);
    $('#modeChasesWrap')?.classList.toggle('hidden', hideSetUI);
    if (!isAuction) stopAuctionTimer();
    if (isVault) renderVaultUI();
    else if (isAuction) initAuctionStage();
    else if (isWheel) renderWheelUI();
    else if (isSealed) renderSealedVaultUI();
    else if (isTradeUp) renderTradeUpUI();
    else if (isWeekly) renderWeeklyUI();
    else if (isVendor) renderVendorTableUI();
    else if (isHunt) { renderHuntUI(); renderModeChases(); }
    else { renderBoxUI(); renderModeChases(); }
  }

  // ---------------- 🎪 DAILY "CARD SHOW VENDOR TABLE" (3 ROTATING DAILY DEALS) ----------------
  function vendorDateKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function vendorSeedHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function getVendorClaimed() {
    const key = vendorDateKey();
    const saved = load('ppb_vendor_claimed', null);
    if (saved && saved.date === key && Array.isArray(saved.slots)) return saved;
    return { date: key, slots: [] };
  }
  function updateVendorBadge() {
    const el = $('#shopVendorBadge');
    if (!el) return;
    const left = Math.max(0, 3 - getVendorClaimed().slots.length);
    el.textContent = String(left);
    el.classList.toggle('hidden', left <= 0);
  }
  function markVendorClaimed(slotId) {
    const st = getVendorClaimed();
    if (!st.slots.includes(slotId)) st.slots.push(slotId);
    save('ppb_vendor_claimed', st);
    updateVendorBadge();
    if (typeof registerMyMailDirectory === 'function') registerMyMailDirectory();
  }
  function msUntilNextVendorDay() {
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return Math.max(0, next.getTime() - now.getTime());
  }

  const VENDOR_SINGLE_SETS = ['sv3pt5', 'swsh7', 'swsh12pt5', 'sv8', 'sv8pt5', 'xy12', 'sm115', 'sv4pt5', 'swsh9', 'swsh11', 'ex13', 'neo1', 'base1'];
  const VENDOR_SLAB_SETS = ['sv3pt5', 'swsh7', 'swsh12pt5', 'xy12', 'base1', 'neo1', 'sv8', 'sv8pt5', 'ex13', 'sm115'];
  const VENDOR_PACK_SETS = ['base1', 'base2', 'base3', 'base4', 'neo1', 'neo3', 'ecard3', 'ex13', 'ex8', 'xy12', 'swsh7', 'sv3pt5', 'swsh12pt5'];

  let vendorRenderToken = 0;
  async function renderVendorTableUI() {
    const hero = $('#vendorHero');
    const grid = $('#vendorDealsGrid');
    if (!hero || !grid) return;
    const token = ++vendorRenderToken;
    const dayKey = vendorDateKey();
    const h1 = vendorSeedHash(`vendor-single-${dayKey}`);
    const h2 = vendorSeedHash(`vendor-slab-${dayKey}`);
    const h3 = vendorSeedHash(`vendor-pack-${dayKey}`);
    const pickAvail = (pool, h) => {
      const avail = pool.filter((id) => S.sets.some((s) => s.id === id));
      const list = avail.length ? avail : S.sets.map((s) => s.id);
      return list[h % list.length] || 'sv3pt5';
    };
    const singleSetId = pickAvail(VENDOR_SINGLE_SETS, h1);
    const slabSetId = pickAvail(VENDOR_SLAB_SETS, h2);
    const packSetId = pickAvail(VENDOR_PACK_SETS, h3);

    const msLeft = msUntilNextVendorDay();
    const hrsLeft = Math.floor(msLeft / 3600000);
    const minsLeft = Math.floor((msLeft % 3600000) / 60000);
    const claimed = getVendorClaimed().slots;
    const leftCount = 3 - claimed.length;

    hero.innerHTML = `<div class="vendor-hero-in">
      <div>
        <div class="vendor-kicker">🎪 TODAY'S CARD SHOW BOOTH · ${esc(dayKey)}</div>
        <h2 style="margin:2px 0 4px">Card Show Vendor Table</h2>
        <p class="muted small" style="margin:0">3 hand-picked daily bargains — <b>1 Raw Chase Single</b>, <b>1 Mystery Graded Slab</b>, and <b>1 Discounted Sealed Pack</b>. Refreshes in <b>${hrsLeft}h ${minsLeft}m</b>!</p>
      </div>
      <div class="vendor-meta-pills">
        <span class="pill-chip">💰 Bankroll: <b style="color:var(--win)">${money(getBankroll())}</b></span>
        <span class="pill-chip">${leftCount > 0 ? `🏷️ ${leftCount}/3 Deals Left` : '✅ Booth Cleared Today!'}</span>
      </div>
    </div>`;

    if (!grid.children.length) {
      grid.innerHTML = `<div class="empty"><span class="spinner"></span>Setting up today's Vendor Table deals…</div>`;
    }

    try {
      const [singlePrep, slabPrep, packPrep] = await Promise.all([
        getPreparedSet(singleSetId),
        getPreparedSet(slabSetId),
        getPreparedSet(packSetId),
      ]);
      if (token !== vendorRenderToken) return;

      // Deal 1: Raw Chase Single (-22% to -28% off market!)
      const chasePool = (singlePrep.topChases || []).filter((c) => c.price >= 14 && c.price <= 320);
      const fallbackPool = (singlePrep.topChases || []).slice(0, 10);
      const pickPool = chasePool.length ? chasePool : fallbackPool;
      const singleObj = pickPool[h1 % Math.max(1, pickPool.length)] || singlePrep.topChases?.[0];
      const singleDiscPct = 22 + (h1 % 7); // 22%..28%
      const singleMkt = +(Number(singleObj?.price) || 25).toFixed(2);
      const singleDealPrice = +Math.max(5, singleMkt * (1 - singleDiscPct / 100)).toFixed(2);
      const singleCent = P.centeringMeta ? P.centeringMeta(`vendor-${dayKey}-${singleObj?.card?.id || 'c'}`) : null;

      // Deal 2: Mystery Graded Slab (-20% to -26% off!)
      const slabTier = (h2 % 3 === 0) ? 'silver' : 'bronze';
      const slabTierMeta = P.VAULT_TIERS?.[slabTier] || { name: 'Silver Vault Slab', cost: 45 };
      const slabDiscPct = 20 + (h2 % 7); // 20%..26%
      const slabMkt = +(slabTierMeta.cost || 45);
      const slabDealPrice = +Math.max(12, slabMkt * (1 - slabDiscPct / 100)).toFixed(2);
      const slabSampleCard = slabPrep.topChases?.[0]?.card;

      // Deal 3: Vintage / Classic Sealed Pack (-22% to -30% off!)
      const packDiscPct = 22 + (h3 % 9); // 22%..30%
      const packMkt = +(Number(packPrep.suggestedCost) || 6).toFixed(2);
      const packDealPrice = +Math.max(2, packMkt * (1 - packDiscPct / 100)).toFixed(2);
      const packArt = (P.realPackArtUrl && P.realPackArtUrl(packPrep.set)) || packPrep.set?.images?.logo || '';

      const br = getBankroll();
      const sClaimed = claimed.includes('single');
      const gClaimed = claimed.includes('slab');
      const pClaimed = claimed.includes('pack');

      grid.innerHTML = `
        <div class="vendor-deal-card ${sClaimed ? 'claimed' : ''}">
          <div class="vendor-deal-top">
            <span class="vendor-slot-tag">🃏 RAW CHASE SINGLE</span>
            <span class="vendor-disc-pill">-${singleDiscPct}% OFF</span>
          </div>
          <div class="vendor-art-wrap vendor-art-inspectable" id="vInspectSingleArt" title="Tap to inspect card, centering &amp; Worth Grading EV">
            <img class="vendor-card-img" src="${hdImg(singleObj?.card?.images?.large || singleObj?.card?.images?.small, singleObj?.card?.images?.small)}" alt="${esc(singleObj?.card?.name || 'Chase Single')}">
            ${sClaimed ? '<div class="vendor-sold-stamp">✅ SOLD</div>' : '<span class="vendor-inspect-pill">🔍 Inspect &amp; EV</span>'}
          </div>
          <div class="vendor-deal-body">
            <div class="vendor-deal-title">${esc(singleObj?.card?.name || 'Featured Chase')}</div>
            <div class="muted small">${esc(singlePrep.set.name)}${singleObj?.card?.number ? ' · #' + esc(singleObj.card.number) : ''} · ${esc(singleObj?.card?.displayRarity || singleObj?.card?.rarity || '')}</div>
            ${singleCent ? `<div class="small" style="margin-top:3px;color:${singleCent.color};font-weight:800">🎯 ${esc(singleCent.label)}</div>` : ''}
            <div class="vendor-price-row">
              <span class="vendor-old-price">${money(singleMkt)}</span>
              <span class="vendor-new-price">${money(singleDealPrice)}</span>
            </div>
            <div class="vendor-actions">
              <button type="button" id="vBuySingleBtn" class="btn primary small" ${sClaimed || br < singleDealPrice ? 'disabled' : ''}>
                ${sClaimed ? '✅ Claimed Today' : br < singleDealPrice ? `Need ${money(singleDealPrice)}` : `💸 Buy Single (${money(singleDealPrice)})`}
              </button>
            </div>
          </div>
        </div>

        <div class="vendor-deal-card ${gClaimed ? 'claimed' : ''}">
          <div class="vendor-deal-top">
            <span class="vendor-slot-tag">🏆 MYSTERY GRADED SLAB</span>
            <span class="vendor-disc-pill">-${slabDiscPct}% OFF</span>
          </div>
          <div class="vendor-art-wrap vendor-slab-preview">
            <div class="vendor-mystery-slab-box">
              <div class="vendor-slab-hdr">PSA · BGS · CGC · TAG</div>
              ${slabSampleCard ? `<img class="vendor-card-img blurred-tease" src="${hdImg(slabSampleCard.images?.large || slabSampleCard.images?.small, slabSampleCard.images?.small)}" alt="Mystery Slab">` : ''}
              <div class="vendor-slab-q">?</div>
            </div>
            ${gClaimed ? '<div class="vendor-sold-stamp">✅ SOLD</div>' : ''}
          </div>
          <div class="vendor-deal-body">
            <div class="vendor-deal-title">${esc(slabPrep.set.name)} Mystery Slab</div>
            <div class="muted small">Guaranteed authenticated <b>${slabTier === 'silver' ? 'Silver Tier' : 'Bronze Tier'}</b> graded slab from <b>${esc(slabPrep.set.name)}</b>!</div>
            <div class="vendor-price-row">
              <span class="vendor-old-price">${money(slabMkt)}</span>
              <span class="vendor-new-price">${money(slabDealPrice)}</span>
            </div>
            <div class="vendor-actions">
              <button type="button" id="vBuySlabBtn" class="btn primary small" ${gClaimed || br < slabDealPrice ? 'disabled' : ''}>
                ${gClaimed ? '✅ Claimed Today' : br < slabDealPrice ? `Need ${money(slabDealPrice)}` : `🏛️ Unbox Slab (${money(slabDealPrice)})`}
              </button>
            </div>
          </div>
        </div>

        <div class="vendor-deal-card ${pClaimed ? 'claimed' : ''}">
          <div class="vendor-deal-top">
            <span class="vendor-slot-tag">📦 FEATURED SEALED PACK</span>
            <span class="vendor-disc-pill">-${packDiscPct}% OFF</span>
          </div>
          <div class="vendor-art-wrap">
            ${packArt ? `<img class="vendor-pack-img" src="${esc(packArt)}" alt="${esc(packPrep.set.name)} Pack">` : `<div class="muted">${esc(packPrep.set.name)}</div>`}
            ${pClaimed ? '<div class="vendor-sold-stamp">✅ SOLD</div>' : ''}
          </div>
          <div class="vendor-deal-body">
            <div class="vendor-deal-title">${esc(packPrep.set.name)} Booster Pack</div>
            <div class="muted small">${esc(packPrep.set.series || 'Pokémon TCG')} · Rip live on the table or stash in your Sealed Vault!</div>
            <div class="vendor-price-row">
              <span class="vendor-old-price">${money(packMkt)}</span>
              <span class="vendor-new-price">${money(packDealPrice)}</span>
            </div>
            <div class="vendor-actions">
              <button type="button" id="vRipPackBtn" class="btn primary small" ${pClaimed || br < packDealPrice ? 'disabled' : ''}>
                ${pClaimed ? '✅ Claimed Today' : br < packDealPrice ? `Need ${money(packDealPrice)}` : `✂️ Buy & Rip (${money(packDealPrice)})`}
              </button>
              ${!pClaimed ? `<button type="button" id="vVaultPackBtn" class="btn small ghost" ${br < packDealPrice ? 'disabled' : ''}>💼 Vault</button>` : ''}
            </div>
          </div>
        </div>`;

      // Wire Quick-Inspect on Deal 1 Raw Chase Single
      $('#vInspectSingleArt')?.addEventListener('click', () => {
        if (!singleObj?.card) return;
        openZoomCard({
          imgUrl: singleObj.card.images?.large || singleObj.card.images?.small,
          name: singleObj.card.name,
          number: singleObj.card.number || '',
          rarity: singleObj.card.displayRarity || singleObj.card.rarity || '',
          variant: singleObj.variant || 'holofoil',
          setName: singlePrep.set.name,
          price: singleMkt,
          tcgUrl: singleObj.card.tcgUrl || '',
          source: `🎪 Vendor Table Deal (${money(singleDealPrice)} · -${singleDiscPct}% OFF)`,
          centering: singleCent?.id || 'mint',
        });
      });

      // Wire Deal 1: Raw Chase Single
      $('#vBuySingleBtn')?.addEventListener('click', () => {
        if (getVendorClaimed().slots.includes('single')) return;
        if (getBankroll() < singleDealPrice || !singleObj?.card) return;
        addBankroll(-singleDealPrice);
        markVendorClaimed('single');
        const pullObj = {
          card: singleObj.card,
          price: singleMkt,
          tier: singleObj.tier || P.tierOf(singleObj.card),
          variant: singleObj.variant || 'holofoil',
          centering: singleCent?.id || 'mint',
          centerDx: singleCent?.dx,
          centerDy: singleCent?.dy,
        };
        addToBinder([pullObj], singlePrep.set.name);
        addCollectorXP(25, 'Vendor Table Single');
        SFX.cash();
        Confetti.burst(55);
        scheduleCloudSync();
        const rev = $('#vendorRevealWrap');
        if (rev) {
          rev.classList.remove('hidden');
          rev.innerHTML = `<div class="vendor-reveal-card">
            <img src="${hdImg(singleObj.card.images?.large || singleObj.card.images?.small, singleObj.card.images?.small)}" alt="">
            <div>
              <div class="vendor-kicker">🎪 VENDOR DEAL CLAIMED!</div>
              <div style="font-weight:900;font-size:17px">${esc(singleObj.card.name)}</div>
              <div class="muted small">${esc(singlePrep.set.name)} · Paid <b>${money(singleDealPrice)}</b> for a <b style="color:var(--win)">${money(singleMkt)}</b> raw card (+${money(singleMkt - singleDealPrice)} instant equity!)</div>
            </div>
          </div>`;
        }
        showToast(`🎪 Bought ${singleObj.card.name} for ${money(singleDealPrice)} (Market ${money(singleMkt)})!`, 'win');
        renderVendorTableUI();
      });

      // Wire Deal 2: Mystery Graded Slab
      $('#vBuySlabBtn')?.addEventListener('click', () => {
        if (getVendorClaimed().slots.includes('slab')) return;
        if (getBankroll() < slabDealPrice) return;
        addBankroll(-slabDealPrice);
        markVendorClaimed('slab');
        const { card, set, gradeRes } = P.rollVaultSlab(slabTier, [slabPrep]);
        const { variantStr } = addGradedSlabToBinder(card, set, gradeRes);
        addCollectorXP(35, 'Vendor Table Slab');
        Confetti.burst(95);
        SFX.hit('ultra', gradeRes.gradedPrice);
        if (gradeRes.gradedPrice >= 50) {
          broadcastGlobalHit({
            name: card.name,
            set: set.name,
            rarity: card.displayRarity || card.rarity || '',
            price: gradeRes.gradedPrice,
            img: card.images?.small || card.images?.large || '',
            large: card.images?.large || card.images?.small || '',
            tier: 'special',
            action: 'unboxed',
            kind: 'slab',
            badge: variantStr,
            grade: gradeRes.grade,
            grader: gradeRes.grader,
            disp: gradeRes.disp,
            blackLabel: !!gradeRes.blackLabel,
            pristine: !!gradeRes.pristine,
            tagScore: gradeRes.tagScore || 0,
          });
        }
        scheduleCloudSync();
        const rev = $('#vendorRevealWrap');
        if (rev) {
          rev.classList.remove('hidden');
          rev.innerHTML = `<div class="vendor-reveal-card slab-rev">
            ${realSlabHTML({ imgUrl: card.images?.large || card.images?.small, name: card.name, set: set.name, number: card.number, grader: gradeRes.grader, disp: gradeRes.disp, blackLabel: !!gradeRes.blackLabel, pristine: !!gradeRes.pristine, tagScore: gradeRes.tagScore, cert: gradeRes.cert, subgrades: gradeRes.subgrades })}
            <div>
              <div class="vendor-kicker">🏆 VENDOR MYSTERY SLAB UNBOXED!</div>
              <div style="font-weight:900;font-size:17px">${esc(variantStr)} ${esc(card.name)}</div>
              <div class="muted small">${esc(set.name)} · Paid <b>${money(slabDealPrice)}</b> → Slab Value <b style="color:var(--win)">${money(gradeRes.gradedPrice)}</b>!</div>
            </div>
          </div>`;
        }
        showToast(`🏆 Vendor Slab: ${variantStr} ${card.name} (${money(gradeRes.gradedPrice)})!`, 'win');
        renderVendorTableUI();
      });

      // Wire Deal 3a: Buy & Rip Pack live
      $('#vRipPackBtn')?.addEventListener('click', () => {
        if (getVendorClaimed().slots.includes('pack')) return;
        if (getBankroll() < packDealPrice) return;
        addBankroll(-packDealPrice);
        markVendorClaimed('pack');
        const pulls = P.openPack(packPrep);
        addToBinder(pulls, packPrep.set.name);
        recordQuest('packs', 1);
        addCollectorXP(20, 'Vendor Table Pack');
        scheduleCloudSync();
        const rev = $('#vendorRevealWrap');
        if (rev) {
          rev.classList.remove('hidden');
          mountWheelPackRip(rev, {
            packs: [{ prep: packPrep, pulls }],
            prizeTitle: `🎪 VENDOR DEAL PACK · ${packPrep.set.name} (-${packDiscPct}% OFF)`,
          });
          rev.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        showToast(`✂️ Snagged ${packPrep.set.name} pack for ${money(packDealPrice)}! Tear it open!`, 'win');
        renderVendorTableUI();
      });

      // Wire Deal 3b: Buy & Stash in Sealed Vault
      $('#vVaultPackBtn')?.addEventListener('click', () => {
        if (getVendorClaimed().slots.includes('pack')) return;
        if (getBankroll() < packDealPrice) return;
        addBankroll(-packDealPrice);
        markVendorClaimed('pack');
        const vault = getSealedVault();
        vault.unshift({
          uid: `sv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          setId: packPrep.set.id,
          setName: packPrep.set.name,
          kind: 'pack',
          packs: 1,
          basePrice: packMkt,
          paid: packDealPrice,
          boughtAt: Date.now(),
          logo: packPrep.set?.images?.logo || '',
        });
        saveSealedVault(vault);
        SFX.cash();
        scheduleCloudSync();
        showToast(`💼 Stashed ${packPrep.set.name} Booster Pack in your Sealed Vault (${money(packDealPrice)} paid vs ${money(packMkt)} mkt)!`, 'win');
        renderVendorTableUI();
      });
    } catch (e) {
      if (token !== vendorRenderToken) return;
      grid.innerHTML = `<div class="empty">Could not load today's Vendor Table: ${esc(e.message)}</div>`;
    }
  }

  function boxPriceFor(prep) {
    return Math.round(effectivePackCost(prep) * 36 * 0.85);
  }
  function bundlePriceFor(prep) {
    return +(effectivePackCost(prep) * 6 * 0.92).toFixed(2);
  }

  function renderBoxUI(opts = {}) {
    const prep = S.modes.prep; if (!prep) return;
    const b = S.modes.box;
    const ar = S.modes.activeRip;
    const isFreeMode = S.modes.stakes === 'free';
    const baseSingle = Number(prep.suggestedCost) || 0;
    const singleCost = isFreeMode ? 0 : effectivePackCost(prep);
    const boxCost = isFreeMode ? 0 : boxPriceFor(prep);
    const baseBoxCost = Math.round(baseSingle * 36 * 0.85);
    const bundleCost = isFreeMode ? 0 : bundlePriceFor(prep);
    const baseBundleCost = +(baseSingle * 6 * 0.92).toFixed(2);
    const loose36 = +(effectivePackCost(prep) * 36).toFixed(2);
    const isFlash = getFlashDeal().discountSet.id === prep.set.id;
    const activeDip = isSetInDip(prep);
    const mktSig = setMarketSignal(prep) || { dipPct: 0, boomPct: 0, dipSource: '', boomSource: '' };
    const hasSale = !isFreeMode && baseSingle > singleCost + 0.01;

    const heroWrap = $('#boxHeroWrap');
    const trayWrap = $('#boxTrayWrap');
    const activeSetId = b ? b.setId : prep.set.id;
    const activeSetName = b ? b.setName : prep.set.name;
    const activeSetObj = S.sets.find((s) => s.id === activeSetId) || prep.set;
    const logoImg = activeSetObj?.images?.logo || '';
    const packImg = P.realPackArtUrl ? P.realPackArtUrl(activeSetId, 0) : '';
    const activeKind = b?.kind || 'box';
    const totalPacks = b?.totalPacks || 36;

    if (heroWrap) {
      const boxVisual = boosterBoxArtHTML(activeSetName, logoImg, packImg, activeSetId, activeKind, true);
      const dealBadges = `${activeDip ? ` <span class="mkt-inline-pill dip" title="${esc(mktSig.dipSource || '')}">📉 -${activeDip.pct}% DIP · CHEAP RIP</span>` : ''}${isFlash && (!activeDip || activeDip.pct < 25) ? ' <span class="mkt-inline-pill dip">⚡ -25% FLASH DEAL</span>' : ''}${mktSig.boomPct > 0 ? ` <span class="mkt-inline-pill boom" title="${esc(mktSig.boomSource || '')}">📈 +${mktSig.boomPct}% CARD SELL SPIKE</span>` : ''}`;
      const badgeLine = b
        ? `<span class="pill" style="background:rgba(255,203,5,.18);border:1px solid rgba(255,203,5,.55);color:var(--yellow)">${b.fromSealed ? '💼 UNSEALED FROM VAULT · ' : ''}📦 ${totalPacks}-PACK ${activeKind === 'bundle' ? 'BOOSTER BUNDLE' : 'BOOSTER BOX'}</span>`
        : `<span class="pill" style="background:rgba(255,203,5,.18);border:1px solid rgba(255,203,5,.55);color:var(--yellow)">🃏 1 PACK · 🎁 6-PK BUNDLE · 📦 36-PK BOX</span>${dealBadges}`;
      const subDesc = b
        ? `Opened <b>${b.opened} / ${totalPacks}</b> packs · Tap any sealed pack in the tray to tear &amp; flip cards one-by-one, or instant-rip batches!`
        : isFreeMode
          ? `Practice ripping <b>1 Single Pack</b>, a <b>6-Pack Bundle</b>, or a <b>36-Pack Booster Box</b> for free — tear the foil wrapper &amp; flip cards one-by-one!`
          : `Rip <b>1 Pack</b> (${hasSale ? `<s class="mkt-old-p">${money(baseSingle)}</s> ` : ''}<b style="${hasSale ? 'color:var(--win)' : ''}">${money(singleCost)}</b> · EV ~${money(prep.ev)}), a <b>6-Pack Bundle</b> at <b>8% off</b> (${hasSale ? `<s class="mkt-old-p">${money(baseBundleCost)}</s> ` : ''}<b style="${hasSale ? 'color:var(--win)' : ''}">${money(bundleCost)}</b>), or a <b>36-Pack Booster Box</b> at <b>15% off</b> (${hasSale ? `<s class="mkt-old-p">${money(baseBoxCost)}</s> ` : ''}<b style="${hasSale ? 'color:var(--win)' : ''}">${money(boxCost)}</b> vs ${money(loose36)} loose).${mktSig.boomPct > 0 ? ` <b style="color:var(--yellow)">Pulled cards sell +${mktSig.boomPct}% higher right now!</b>` : ''}`;
      heroWrap.innerHTML = `
        <div class="box-hero-visual">${boxVisual}</div>
        <div class="box-hero-info">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
            ${logoImg ? `<img src="${esc(img(logoImg))}" alt="${esc(activeSetName)}" style="height:26px;max-width:130px;object-fit:contain">` : ''}
            ${badgeLine}
          </div>
          <div style="font-weight:900;font-size:16px;margin-bottom:2px">${esc(activeSetName)} — ${b ? (activeKind === 'bundle' ? '6-Pack Booster Bundle' : '36-Pack Booster Box') : 'Single Packs, Bundles & 36-Pack Booster Box'}</div>
          <div class="muted small">${subDesc}</div>
        </div>`;
    }

    if (!b) {
      $('#boxSummary').innerHTML = `<b>${esc(prep.set.name)}</b> · 1 Pack: ${isFreeMode ? '<b>Free</b>' : `${hasSale ? `<s class="mkt-old-p">${money(baseSingle)}</s> ` : ''}<b style="${hasSale ? 'color:var(--win)' : ''}">${money(singleCost)}</b>`} · 6-Pk Bundle: ${isFreeMode ? '<b>Free</b>' : `${hasSale ? `<s class="mkt-old-p">${money(baseBundleCost)}</s> ` : ''}<b style="${hasSale ? 'color:var(--win)' : ''}">${money(bundleCost)}</b>`} (8% off) · 36-Pk Box: ${isFreeMode ? '<b>Free</b>' : `${hasSale ? `<s class="mkt-old-p">${money(baseBoxCost)}</s> ` : ''}<b style="${hasSale ? 'color:var(--win)' : ''}">${money(boxCost)}</b>`} (15% off)${mktSig.dipPct > 0 && !isFreeMode ? ` <span class="mkt-inline-pill dip">📉 -${mktSig.dipPct}% DIP</span>` : ''}${mktSig.boomPct > 0 ? ` <span class="mkt-inline-pill boom">📈 +${mktSig.boomPct}% SELL SPIKE</span>` : ''}`;
      if ($('#buySinglePackBtn')) {
        $('#buySinglePackBtn').classList.remove('hidden');
        $('#buySinglePackBtn').textContent = isFreeMode ? '🃏 Rip 1 Pack (Practice)' : `🃏 Rip 1 Pack (${money(singleCost)})`;
      }
      $('#buyBundleBtn')?.classList.remove('hidden');
      if ($('#buyBundleBtn')) {
        $('#buyBundleBtn').textContent = isFreeMode ? '🎁 6-Pack Bundle (Practice)' : `🎁 6-Pack Bundle (${money(bundleCost)})`;
      }
      $('#buyBoxBtn').classList.remove('hidden');
      $('#buyBoxBtn').textContent = isFreeMode ? '📦 36-Pack Box (Practice)' : `📦 36-Pack Box (${money(boxCost)})`;
      $('#boxRip1Btn').classList.add('hidden');
      $('#boxRip6Btn').classList.add('hidden');
      $('#boxRipAllBtn').classList.add('hidden');
      trayWrap?.classList.add('hidden');
      $('#boxStats').classList.add('hidden');
      $('#boxChartWrap').classList.add('hidden');
      $('#boxCleanupBar')?.classList.add('hidden');
      $('#boxHitsWrap').classList.add('hidden');
      if (ar && !ar.fromBox && ar.pulls?.length) {
        renderBoxRipStage(!!opts.preserveRipDOM);
      } else {
        $('#boxLastWrap').classList.add('hidden');
      }
      return;
    }

    const left = totalPacks - b.opened;
    // Hide unflipped cards of active tactile box pack from stats/tray/chart/hits so there are zero spoilers while peeling!
    const hideActiveSpoilers = !!(ar && ar.fromBox && !isRipFullyRevealed(ar));
    const unrevealedVal = hideActiveSpoilers
      ? ar.pulls.reduce((sum, p, i) => sum + (ar.flipped.has(i) ? 0 : p.price), 0)
      : 0;
    const shownTotalVal = Math.max(0, +(b.totalVal - unrevealedVal).toFixed(2));
    const pl = shownTotalVal - b.costPaid;
    const unflippedSet = hideActiveSpoilers
      ? new Set(ar.pulls.filter((_, i) => !ar.flipped.has(i)))
      : null;
    const shownHits = unflippedSet ? b.hits.filter((p) => !unflippedSet.has(p)) : b.hits;

    $('#boxSummary').innerHTML = `<b>${esc(b.setName)}</b> ${activeKind === 'bundle' ? 'Bundle' : '36-Pack Box'} · <b>${b.opened} / ${totalPacks}</b> packs claimed (${left} sealed left)`;
    $('#buySinglePackBtn')?.classList.toggle('hidden', left > 0);
    if ($('#buySinglePackBtn') && left <= 0) {
      $('#buySinglePackBtn').textContent = isFreeMode ? '🃏 Rip 1 Pack (Practice)' : `🃏 Rip 1 Pack (${money(singleCost)})`;
    }
    $('#buyBundleBtn')?.classList.toggle('hidden', left > 0);
    if ($('#buyBundleBtn') && left <= 0) {
      $('#buyBundleBtn').textContent = isFreeMode ? '🎁 New 6-Pack Bundle' : `🎁 New 6-Pack Bundle (${money(bundleCost)})`;
    }
    $('#buyBoxBtn').classList.toggle('hidden', left > 0);
    $('#buyBoxBtn').textContent = isFreeMode ? '📦 New 36-Pack Box (Practice)' : `📦 New 36-Pack Box (${money(boxCost)})`;

    $('#boxRip1Btn').classList.toggle('hidden', left <= 0);
    $('#boxRip1Btn').textContent = `✂️ Rip Next Pack (${left} Left)`;
    $('#boxRip6Btn').classList.toggle('hidden', left <= 1 || totalPacks <= 6);
    $('#boxRip6Btn').textContent = `⚡ Instant Rip ${Math.min(6, left)}`;
    $('#boxRipAllBtn').classList.toggle('hidden', left <= 0);
    $('#boxRipAllBtn').textContent = left === 1 ? '⚡ Instant Open Last' : `⚡ Open All ${left} Left`;

    // Interactive Visual 36-Pack / 6-Pack Box Tray
    if (trayWrap) {
      trayWrap.classList.remove('hidden');
      const openedSet = b.openedIndices instanceof Set ? b.openedIndices : new Set(Array.from({ length: b.opened }, (_, idx) => idx));
      const pMap = b.packMap || {};
      const slotsHTML = Array.from({ length: totalPacks }, (_, idx) => {
        const isOpened = openedSet.has(idx);
        if (isOpened) {
          const isBeingRipped = hideActiveSpoilers && ar.slotIdx === idx;
          if (isBeingRipped) {
            return `<button type="button" class="box-slot opened selected" data-box-inspect="${idx}" title="Pack #${idx + 1} · Currently ripping below!">
              <span class="bs-num">#${idx + 1}</span>
              <b class="bs-val" style="color:var(--yellow)">RIP…</b>
            </button>`;
          }
          const info = pMap[idx] || b.packVals?.find((v) => v.slotIdx === idx || v.idx === idx + 1) || { val: 0, topTier: 'common' };
          const tierCls = info.topTier === 'special' ? 't-special'
            : info.topTier === 'illustration' ? 't-illus'
              : info.topTier === 'ultra' ? 't-ultra'
                : info.val >= (b.unitCost || 5) ? 't-win' : '';
          const isSelected = (ar && ar.fromBox ? ar.slotIdx === idx : b.lastPackSlot === idx);
          return `<button type="button" class="box-slot opened ${tierCls} ${isSelected ? 'selected' : ''}" data-box-inspect="${idx}" title="Pack #${idx + 1} · Pulled ${money(info.val)} (tap to view cards)">
            <span class="bs-num">#${idx + 1}</span>
            <b class="bs-val">${money(info.val)}</b>
          </button>`;
        }
        const art = P.realPackArtUrl ? P.realPackArtUrl(b.setId, idx) : '';
        return `<button type="button" class="box-slot sealed" data-box-rip="${idx}" title="Tap to pull Pack #${idx + 1} &amp; rip one-by-one!">
          ${art ? `<img src="${esc(img(art))}" alt="Pack ${idx + 1}" loading="lazy" onerror="this.remove()">` : ''}
          <span class="bs-seal"></span>
          <span class="bs-num">#${idx + 1}</span>
        </button>`;
      }).join('');
      trayWrap.innerHTML = `
        <div class="box-tray-head">
          <span class="k" style="color:var(--yellow)">📦 ${activeKind === 'bundle' ? '6-PACK BOOSTER BUNDLE TRAY' : '36-PACK BOOSTER BOX TRAY'} (${left} SEALED · ${b.opened} RIPPED)</span>
          <span class="muted small">${left > 0 ? '👆 Tap any sealed pack to tear &amp; flip it one-by-one, or tap an opened slot to inspect its 10 cards' : '✓ All packs opened! Tap any slot below to review its 10 cards'}</span>
        </div>
        <div class="box-tray-grid ${totalPacks === 6 ? 'is-bundle' : ''}">${slotsHTML}</div>`;
      trayWrap.querySelectorAll('[data-box-rip]').forEach((btn) => {
        btn.onclick = () => ripSpecificBoxPack(Number(btn.dataset.boxRip));
      });
      trayWrap.querySelectorAll('[data-box-inspect]').forEach((btn) => {
        btn.onclick = () => {
          const slotIdx = Number(btn.dataset.boxInspect);
          if (ar && ar.fromBox && ar.slotIdx === slotIdx && !isRipFullyRevealed(ar)) {
            $('#boxLastWrap')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            return;
          }
          const pk = b.packs?.[slotIdx];
          if (!pk) return;
          b.lastPack = pk;
          b.lastPackSlot = slotIdx;
          b.lastPackNum = slotIdx + 1;
          mountActiveBoxRip({
            pulls: pk,
            prep: S.modes.prep?.set?.id === b.setId ? S.modes.prep : null,
            setObj: activeSetObj,
            slotIdx,
            packNum: slotIdx + 1,
            totalPacks,
            fromBox: true,
            fromSealed: !!b.fromSealed,
            isFree: !!b.isFree,
            tactile: false,
            variantIdx: slotIdx,
          });
          renderBoxUI();
          $('#boxLastWrap')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        };
      });
    }

    if (ar && ar.fromBox && ar.pulls?.length) {
      renderBoxRipStage(!!opts.preserveRipDOM);
    } else if (b.lastPack?.length) {
      mountActiveBoxRip({
        pulls: b.lastPack,
        prep: S.modes.prep?.set?.id === b.setId ? S.modes.prep : null,
        setObj: activeSetObj,
        slotIdx: b.lastPackSlot ?? 0,
        packNum: b.lastPackNum || b.opened,
        totalPacks,
        fromBox: true,
        fromSealed: !!b.fromSealed,
        isFree: !!b.isFree,
        tactile: false,
        variantIdx: Math.max(0, b.lastPackSlot ?? 0),
      });
      renderBoxRipStage(false);
    } else {
      $('#boxLastWrap').classList.add('hidden');
    }

    $('#boxStats').classList.remove('hidden');
    const stat = (k, v, style = '') => `<div class="stat"><div class="k">${k}</div><div class="v" style="${style}">${v}</div></div>`;
    $('#boxStats').innerHTML = [
      stat('Packs Opened', `${b.opened} / ${totalPacks}`),
      stat(activeKind === 'bundle' ? 'Bundle Cost' : 'Box Cost', b.costPaid ? money(b.costPaid) : 'Free'),
      stat('Revealed Value', money(shownTotalVal), 'color:var(--win)'),
      stat(activeKind === 'bundle' ? 'Bundle P/L' : 'Box P/L', (pl >= 0 ? '+' : '-') + money(Math.abs(pl)), `color:${pl >= 0 ? 'var(--win)' : '#ff7b7b'}`),
      stat('Big Hits ($5+ / Ultra+)', shownHits.length),
    ].join('');

    renderBoxChart(b, hideActiveSpoilers ? ar.slotIdx : -1);
    renderBoxCleanupBar(b);

    if (shownHits.length) {
      $('#boxHitsWrap').classList.remove('hidden');
      const h2 = $('#boxHitsWrap h2');
      if (h2) h2.textContent = b.isFree
        ? `Top Hits (${b.opened} / ${totalPacks} packs — Free Play practice, not added to Binder)`
        : `Top Hits (${b.opened} / ${totalPacks} packs — all ${b.opened * 10} cards added to your Binder)`;
      const top = shownHits.slice().sort((a, z) => z.price - a.price).slice(0, 24);
      $('#boxHitsGrid').innerHTML = top.map((p, i) => {
        const hc = holoTierClass(p.price, p.tier, p.reverse, b.setName);
        return `
        <div class="bcard ${hc ? 'raw-' + hc : ''}" data-bh="${i}">
          <div class="bframe ${hc ? 'foil-tilt ' + hc : ''}">${newBadgeHTML(p)}<img src="${img(p.card.images?.small)}" alt="${esc(p.card.name)}"></div>
          <div class="meta"><span class="n">${esc(p.card.name)}</span><span class="p">${money(p.price)}</span></div>
          <div class="meta"><span class="n">${esc(p.card.rarity || '')}</span></div>
        </div>`;
      }).join('');
      $('#boxHitsGrid').querySelectorAll('[data-bh]').forEach((el) => {
        el.onclick = () => openZoomPull(top[+el.dataset.bh], b.setName);
      });
    } else {
      $('#boxHitsWrap').classList.add('hidden');
    }
  }

  function renderBoxCleanupBar(b) {
    const bar = $('#boxCleanupBar');
    if (!bar) return;
    if (!b || b.isFree || b.opened < 1) {
      bar.classList.add('hidden');
      return;
    }
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const showcaseSet = new Set(getShowcaseIds());
    const cutoff = 2;
    let keep1Copies = 0, keep1Val = 0, allCopies = 0, allVal = 0;
    for (const [k, e] of Object.entries(binder)) {
      if (!e || e.grade || e.set !== b.setName) continue;
      if (lockedSet.has(k) || showcaseSet.has(k)) continue;
      if ((Number(e.price) || 0) >= cutoff) continue;
      const qty = e.qty || 1;
      const p = effectiveSellPrice(e);
      allCopies += qty;
      allVal += qty * p;
      if (qty > 1) {
        keep1Copies += qty - 1;
        keep1Val += (qty - 1) * p;
      }
    }
    if (!allCopies) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    bar.innerHTML = `
      <div class="bcb-info">
        <span class="k" style="color:var(--yellow)">⚡ QUICK BOX BULK CLEANUP (${esc(b.setName)} RAW &lt;$2)</span>
        <div class="muted small">Cash out low-value bulk straight into your next rip — 🔒 Locked &amp; ★ Showcase cards stay protected!</div>
      </div>
      <div class="bcb-btns">
        ${keep1Copies > 0 ? `<button type="button" class="btn green small" id="boxQuickSellKeep1Btn">💰 Sell ${keep1Copies} Bulk Dupes (Keep 1) · +${money(keep1Val)}</button>` : ''}
        <button type="button" class="btn small" id="boxQuickSellAllBtn">🧹 Sell All ${allCopies} Bulk &lt;$2 · +${money(allVal)}</button>
      </div>`;
    $('#boxQuickSellKeep1Btn')?.addEventListener('click', () => quickSellBoxBulk(b.setName, cutoff, true));
    $('#boxQuickSellAllBtn')?.addEventListener('click', () => quickSellBoxBulk(b.setName, cutoff, false));
  }

  function quickSellBoxBulk(setName, maxPrice = 2, keepOne = true) {
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const showcaseSet = new Set(getShowcaseIds());
    let sold = 0, earned = 0;
    for (const [k, e] of Object.entries(binder)) {
      if (!e || e.grade || e.set !== setName) continue;
      if (lockedSet.has(k) || showcaseSet.has(k)) continue;
      if ((Number(e.price) || 0) >= maxPrice) continue;
      const qty = e.qty || 1;
      const sellQty = keepOne ? Math.max(0, qty - 1) : qty;
      if (!sellQty) continue;
      sold += sellQty;
      earned += sellQty * effectiveSellPrice(e);
      if (sellQty >= qty) {
        delete binder[k];
        markBinderDeleted(k);
      } else {
        e.qty = qty - sellQty;
        e.last = Date.now();
        markBinderDirty(k);
      }
    }
    if (!sold) { showToast('No eligible bulk cards left to sell!', 'info'); return; }
    save('ppb_binder', binder);
    updateBinderBadge();
    updateEraPassportBadge();
    addBankroll(earned);
    SFX.cash();
    recordNetWorthPoint();
    scheduleCloudSync();
    renderBoxUI({ preserveRipDOM: true });
    showToast(`⚡ Quick-sold ${sold} ${setName} bulk card${sold === 1 ? '' : 's'} for +${money(earned)}!`, 'win');
  }

  function renderBoxChart(b, hiddenSlotIdx = -1) {
    const wrap = $('#boxChartWrap');
    if (!wrap) return;
    const totalPacks = b.totalPacks || 36;
    const vals = (b.packVals || []).filter((v) => v.slotIdx !== hiddenSlotIdx);
    if (!vals.length) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    const unitCost = b.unitCost || (b.costPaid ? b.costPaid / totalPacks : 5);
    const maxV = Math.max(unitCost * 1.6, ...vals.map((v) => v.val), 5);
    const W = 720, H = 136, padB = 18, padT = 10;
    const plotH = H - padB - padT;
    const barW = (W - 20) / totalPacks;
    const yOf = (v) => padT + plotH - (Math.min(v, maxV) / maxV) * plotH;
    const costY = yOf(unitCost);
    const pMap = b.packMap || {};
    const bars = Array.from({ length: totalPacks }, (_, i) => {
      const x = 10 + i * barW;
      const entry = i === hiddenSlotIdx ? null : (pMap[i] || null);
      if (!entry) {
        return `<rect x="${(x + 2).toFixed(1)}" y="${(H - padB - 3).toFixed(1)}" width="${Math.max(4, barW - 4).toFixed(1)}" height="3" rx="1.5" fill="rgba(255,255,255,0.08)"/>`;
      }
      const y = yOf(entry.val);
      const h = Math.max(4, H - padB - y);
      const fill = entry.topTier === 'special' ? '#ffe45c'
        : entry.topTier === 'illustration' ? '#ff6fd8'
          : entry.topTier === 'ultra' ? '#ffb02e'
            : entry.val >= unitCost ? '#32dc86' : '#5364ad';
      return `<rect x="${(x + 1.5).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(4, barW - 3).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${fill}"><title>Pack #${i + 1}: ${money(entry.val)}</title></rect>`;
    }).join('');
    const best = vals.reduce((a, v) => (v.val > a.val ? v : a), vals[0]);
    wrap.innerHTML = `
      <div class="box-chart-head">
        <span class="k">📈 Pack-by-Pack Value Graph (${vals.length} / ${totalPacks} Revealed)</span>
        <span class="muted small">Best pack: <b style="color:var(--win)">#${best.idx} (${money(best.val)})</b> · Dashed line = ${money(unitCost)} pack cost</span>
      </div>
      <svg class="box-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <line x1="10" y1="${costY.toFixed(1)}" x2="${W - 10}" y2="${costY.toFixed(1)}" stroke="rgba(255,203,5,0.55)" stroke-width="1.2" stroke-dasharray="5 4"/>
        ${bars}
        <text x="12" y="${H - 4}" fill="#98a4cc" font-size="10">Pack 1</text>
        <text x="${W / 2 - 18}" y="${H - 4}" fill="#98a4cc" font-size="10">Pack ${Math.round(totalPacks / 2)}</text>
        <text x="${W - 52}" y="${H - 4}" fill="#98a4cc" font-size="10">Pack ${totalPacks}</text>
      </svg>`;
  }

  function startSinglePack() {
    const prep = S.modes.prep; if (!prep) return;
    if (S.modes.box) {
      const tot = S.modes.box.totalPacks || 36;
      if (S.modes.box.opened < tot) {
        ripBoxPacks(1, { tactile: true });
        return;
      }
      S.modes.box = null;
    }
    const isFree = S.modes.stakes === 'free';
    const costPaid = isFree ? 0 : effectivePackCost(prep);
    if (costPaid > getBankroll()) {
      showToast(`This ${prep.set.name} pack costs ${money(costPaid)} and you have ${money(getBankroll())}. Sell Binder cards or switch to Free Play!`, 'warn');
      return;
    }
    if (costPaid > 0) addBankroll(-costPaid);
    const { pulls, triggeredHot } = openPackWithPity(prep, isFree);
    if (!isFree) {
      recordQuest('packs', 1);
      for (const p of pulls) { if (p.price >= 10) recordQuest('hit10', 1); }
      addToBinder(pulls, prep.set.name);
      recordHitFeed(pulls, prep.set.name);
      const st = loadStats();
      const addedVal = pulls.reduce((s, p) => s + (Number(p.price) || 0), 0);
      st.packs = (st.packs || 0) + 1;
      st.pulledValue = +((st.pulledValue || 0) + addedVal).toFixed(2);
      st.expectedValue = +((st.expectedValue || 0) + prep.ev).toFixed(2);
      const bestAll = pulls.slice().sort((x, y) => y.price - x.price)[0];
      if (bestAll && (!st.bestPull || bestAll.price > st.bestPull.price)) {
        st.bestPull = { name: bestAll.card.name, price: bestAll.price, set: prep.set.name, rarity: bestAll.card.rarity, img: bestAll.card.images?.small };
      }
      save('ppb_stats', st);
      addCollectorXP(15, 'Single Pack Rip');
      recordNetWorthPoint();
      checkGlobalAchievements();
      scheduleCloudSync();
    } else {
      markNewPulls(pulls);
    }
    mountActiveBoxRip({
      pulls,
      prep,
      slotIdx: -1,
      packNum: 1,
      totalPacks: 1,
      fromBox: false,
      fromSealed: false,
      isFree,
      costPaid,
      triggeredHot,
      tactile: true,
      variantIdx: S.modes.singleRipCount++,
    });
    preloadPulls(pulls);
    renderBoxUI();
    $('#boxLastWrap')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function startBoosterBox(kind = 'box') {
    const prep = S.modes.prep; if (!prep) return;
    const normKind = kind === 'bundle' ? 'bundle' : 'box';
    const totalPacks = normKind === 'bundle' ? 6 : 36;
    if (S.modes.box && S.modes.box.opened < (S.modes.box.totalPacks || 36)) {
      renderBoxUI();
      return;
    }
    const isFree = S.modes.stakes === 'free';
    const costPaid = isFree ? 0 : (normKind === 'bundle' ? bundlePriceFor(prep) : boxPriceFor(prep));
    if (costPaid > getBankroll()) {
      const singleP = effectivePackCost(prep);
      const altHint = normKind === 'box' && bundlePriceFor(prep) <= getBankroll()
        ? ` Try the 6-Pack Booster Bundle (${money(bundlePriceFor(prep))}) or 1 Pack (${money(singleP)})!`
        : singleP <= getBankroll()
          ? ` Try ripping 1 Single Pack (${money(singleP)}) or switch to Free Play!`
          : ' Sell Binder cards or switch to Free Play!';
      showToast(`This ${sealedKindLabel(normKind)} costs ${money(costPaid)} and you have ${money(getBankroll())}.${altHint}`, 'warn');
      return;
    }
    if (costPaid > 0) addBankroll(-costPaid);
    SFX.rip();
    clearBoxStackTimer();
    S.modes.activeRip = null;
    const packs = normKind === 'bundle'
      ? Array.from({ length: 6 }, () => P.openPack(prep))
      : P.openBoosterBox(prep);
    S.modes.box = {
      setId: prep.set.id,
      setName: prep.set.name,
      totalPacks,
      kind: normKind,
      costPaid,
      isFree,
      unitCost: isFree ? prep.suggestedCost : +(costPaid / totalPacks).toFixed(2),
      packs,
      openedIndices: new Set(),
      opened: 0,
      totalVal: 0,
      hits: [],
      packVals: [],
      packMap: {},
      lastPack: null,
      lastPackSlot: -1,
      lastPackNum: 0,
    };
    renderBoxUI();
  }

  function ripBoxSlotList(slotIndices, opts = {}) {
    const b = S.modes.box;
    const totalPacks = b?.totalPacks || 36;
    if (!b || !slotIndices.length || b.opened >= totalPacks) return;
    if (!(b.openedIndices instanceof Set)) {
      b.openedIndices = new Set(Array.from({ length: b.opened }, (_, idx) => idx));
    }
    if (!b.packMap) b.packMap = {};
    const useTactile = opts.tactile !== undefined ? !!opts.tactile : slotIndices.length === 1;
    const added = [];
    let bestNew = null;
    let rippedCount = 0;
    let lastHot = false;
    const tierOrder = { common: 0, uncommon: 1, rare: 2, holo: 3, double: 4, ultra: 5, illustration: 6, special: 7 };

    for (const slotIdx of slotIndices) {
      if (b.openedIndices.has(slotIdx) || slotIdx < 0 || slotIdx >= totalPacks) continue;
      let pk = b.packs[slotIdx];
      lastHot = false;
      if (!b.isFree) {
        if (getPity() >= PITY_MAX && S.modes.prep && S.modes.prep.set.id === b.setId) {
          setPity(0);
          pk = P.openPack(S.modes.prep, { hotPack: true });
          b.packs[slotIdx] = pk;
          lastHot = true;
          showToast('🔥 HOT PACK TRIGGERED in Booster Box! Guaranteed Ultra+ Hit!', 'win');
        } else {
          const hasHit = pk.some((c) => ['ultra', 'illustration', 'special'].includes(c.tier) || c.price >= 10 || c.godPack);
          setPity(hasHit ? 0 : getPity() + 1);
        }
      }
      b.openedIndices.add(slotIdx);
      b.opened = b.openedIndices.size;
      b.lastPack = pk;
      b.lastPackSlot = slotIdx;
      b.lastPackNum = slotIdx + 1;
      rippedCount++;

      let pkVal = 0, topTier = 'common';
      for (const p of pk) {
        pkVal += p.price;
        if ((tierOrder[p.tier] || 0) > (tierOrder[topTier] || 0)) topTier = p.tier;
        b.totalVal += p.price;
        added.push(p);
        if (!b.isFree && p.price >= 10) recordQuest('hit10', 1);
        if (p.price >= 5 || ['ultra', 'illustration', 'special'].includes(p.tier)) {
          b.hits.push(p);
          if (!bestNew || p.price > bestNew.price) bestNew = p;
        }
      }
      const entry = { idx: slotIdx + 1, slotIdx, val: +pkVal.toFixed(2), topTier };
      b.packVals.push(entry);
      b.packMap[slotIdx] = entry;
    }

    if (!rippedCount) return;

    if (!b.isFree) {
      recordQuest('packs', rippedCount);
      addToBinder(added, b.setName);
      recordHitFeed(added, b.setName);
      const st = loadStats();
      const addedVal = added.reduce((s, p) => s + (Number(p.price) || 0), 0);
      const evPerPack = S.modes.prep?.set?.id === b.setId ? S.modes.prep.ev : (b.unitCost || 5);
      st.packs = (st.packs || 0) + rippedCount;
      st.pulledValue = +((st.pulledValue || 0) + addedVal).toFixed(2);
      st.expectedValue = +((st.expectedValue || 0) + evPerPack * rippedCount).toFixed(2);
      const bestAll = added.slice().sort((x, y) => y.price - x.price)[0];
      if (bestAll && (!st.bestPull || bestAll.price > st.bestPull.price)) {
        st.bestPull = { name: bestAll.card.name, price: bestAll.price, set: b.setName, rarity: bestAll.card.rarity, img: bestAll.card.images?.small };
      }
      save('ppb_stats', st);
      addCollectorXP(rippedCount * 12, 'Booster Box Rip');
      recordNetWorthPoint();
      checkGlobalAchievements();
      scheduleCloudSync();
    } else {
      markNewPulls(added);
    }

    const activeSetObj = S.sets.find((s) => s.id === b.setId) || S.modes.prep?.set;
    mountActiveBoxRip({
      pulls: b.lastPack,
      prep: S.modes.prep?.set?.id === b.setId ? S.modes.prep : null,
      setObj: activeSetObj,
      slotIdx: b.lastPackSlot,
      packNum: b.lastPackNum,
      totalPacks,
      fromBox: true,
      fromSealed: !!b.fromSealed,
      isFree: !!b.isFree,
      triggeredHot: rippedCount === 1 && lastHot,
      tactile: useTactile && rippedCount === 1,
      variantIdx: Math.max(0, b.lastPackSlot),
    });

    if (useTactile && rippedCount === 1) {
      preloadPulls(b.lastPack);
    } else {
      SFX.rip();
      if (bestNew && (bestNew.tier === 'special' || bestNew.price >= 50)) {
        showHitBanner('🔥 BOX MONSTER HIT!', bestNew);
        triggerDramaReveal();
      } else if (bestNew && bestNew.price >= BIG_HIT_USD) {
        showHitBanner('Box Hit!', bestNew);
        Confetti.burst(95); Confetti.shake(); SFX.hit(bestNew.tier, bestNew.price);
      } else if (bestNew) {
        SFX.hit(bestNew.tier, bestNew.price);
      }
    }
    renderBoxUI();
    if (useTactile && rippedCount === 1) {
      $('#boxLastWrap')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function ripSpecificBoxPack(slotIdx) {
    ripBoxSlotList([slotIdx], { tactile: true });
  }

  function ripBoxPacks(n, opts = {}) {
    const b = S.modes.box;
    const totalPacks = b?.totalPacks || 36;
    if (!b || b.opened >= totalPacks) return;
    if (!(b.openedIndices instanceof Set)) {
      b.openedIndices = new Set(Array.from({ length: b.opened }, (_, idx) => idx));
    }
    const remaining = [];
    for (let i = 0; i < totalPacks; i++) {
      if (!b.openedIndices.has(i)) remaining.push(i);
      if (remaining.length >= n) break;
    }
    ripBoxSlotList(remaining, opts);
  }

  // --- Chase Hunt ---
  function resetHuntState() {
    S.modes.hunting = false;
    const prep = S.modes.prep; if (!prep) return;
    const targetId = $('#huntTargetSelect').value || prep.topChases[0]?.card.id;
    const targetObj = prep.topChases.find((c) => c.card.id === targetId) || prep.topChases[0];
    S.modes.hunt = {
      setId: prep.set.id, setName: prep.set.name,
      target: targetObj,
      packsOpened: 0, spent: 0, totalVal: 0, hits: [], found: false,
    };
    renderHuntUI();
    renderModeChases();
  }

  function renderHuntUI() {
    const h = S.modes.hunt; const prep = S.modes.prep;
    if (!h || !prep || !h.target) return;
    const t = h.target;
    const isFree = S.modes.stakes === 'free';
    const packCost = isFree ? 0 : prep.suggestedCost;
    $('#huntHero').innerHTML = `
      <img class="foil-tilt" src="${img(t.card.images?.small)}" alt="${esc(t.card.name)}">
      <div style="flex:1;min-width:200px">
        <span class="pill god-pill">🎯 TARGET CHASE</span>
        <h2 style="margin:6px 0 4px">#${esc(t.card.number)} ${esc(t.card.name)}</h2>
        <div class="muted small">${esc(prep.set.name)} · ${esc(t.card.displayRarity)} · TCGplayer Market <b style="color:var(--win)">${money(t.price)}</b></div>
        <div class="muted small" style="margin-top:4px">Pack cost: <b>${packCost ? money(packCost) : 'Free Play (Practice)'}</b> · ${isFree ? 'Practice mode — cards are not added to your Binder.' : 'All pulled cards go into your Binder!'}</div>
      </div>`;

    const pl = h.totalVal - h.spent;
    const stat = (k, v, style = '') => `<div class="stat"><div class="k">${k}</div><div class="v" style="${style}">${v}</div></div>`;
    $('#huntStats').innerHTML = [
      stat('Packs Ripped', h.packsOpened),
      stat('Total Spent', h.spent ? money(h.spent) : 'Free'),
      stat('Total Pull Value', money(h.totalVal), 'color:var(--win)'),
      stat('Hunt P/L', (pl >= 0 ? '+' : '-') + money(Math.abs(pl)), `color:${pl >= 0 ? 'var(--win)' : '#ff7b7b'}`),
      stat('Status', h.found ? 'PULLED!!' : (S.modes.hunting ? 'Hunting…' : 'Searching'), h.found ? 'color:var(--win)' : ''),
    ].join('');

    $('#huntAutoBtn').textContent = S.modes.hunting ? '⏹ Stop Auto-Hunt' : '⚡ Auto-Hunt Until Hit';
    $('#huntRip1Btn').disabled = h.found;
    $('#huntRip5Btn').disabled = h.found;
    $('#huntRip10Btn').disabled = h.found;
    $('#huntAutoBtn').disabled = h.found;

    const winEl = $('#huntWinBanner');
    if (h.found) {
      winEl.classList.remove('hidden');
      winEl.innerHTML = `🎯 PULLED ${esc(t.card.name)} (${money(t.price)}) IN ${h.packsOpened} PACK${h.packsOpened === 1 ? '' : 'S'}! · Total Value ${money(h.totalVal)} vs Spent ${money(h.spent)}`;
    } else {
      winEl.classList.add('hidden');
    }

    if (h.hits.length) {
      $('#huntHitsWrap').classList.remove('hidden');
      const top = h.hits.slice().sort((a, z) => z.price - a.price).slice(0, 20);
      $('#huntHitsGrid').innerHTML = top.map((p, i) => {
        const hc = holoTierClass(p.price, p.tier);
        return `
        <div class="bcard ${hc ? 'raw-' + hc : ''}" data-hh="${i}">
          <div class="bframe ${hc ? 'foil-tilt ' + hc : ''}"><img src="${img(p.card.images?.small)}" alt="${esc(p.card.name)}"></div>
          <div class="meta"><span class="n">${esc(p.card.name)}</span><span class="p">${money(p.price)}</span></div>
          <div class="meta"><span class="n">${esc(p.card.rarity || '')}</span></div>
        </div>`;
      }).join('');
      $('#huntHitsGrid').querySelectorAll('[data-hh]').forEach((el) => {
        el.onclick = () => openZoomPull(top[+el.dataset.hh], h.setName);
      });
    } else {
      $('#huntHitsWrap').classList.add('hidden');
    }
  }

  function ripHuntPacks(n) {
    const h = S.modes.hunt; const prep = S.modes.prep;
    if (!h || !prep || h.found) return false;
    const isFree = S.modes.stakes === 'free';
    const unitCost = isFree ? 0 : prep.suggestedCost;
    const added = [];
    for (let k = 0; k < n; k++) {
      if (unitCost > 0 && getBankroll() < unitCost) {
        S.modes.hunting = false;
        showToast(`Out of bankroll (${money(getBankroll())}) after ${h.packsOpened} packs! Sell Binder cards or switch to Free Play.`, 'warn');
        break;
      }
      if (unitCost > 0) addBankroll(-unitCost);
      h.spent += unitCost;
      h.packsOpened++;
      const { pulls: pk } = openPackWithPity(prep, isFree);
      if (!isFree) recordQuest('packs', 1);
      for (const p of pk) {
        h.totalVal += p.price;
        added.push(p);
        if (!isFree && p.price >= 10) recordQuest('hit10', 1);
        if (p.price >= 5 || ['ultra', 'illustration', 'special'].includes(p.tier)) h.hits.push(p);
        if (p.card.id === h.target.card.id) h.found = true;
      }
      if (h.found) break;
    }
    if (!isFree && added.length) { addToBinder(added, h.setName); scheduleCloudSync(); }
    if (h.found) {
      S.modes.hunting = false;
      triggerDramaReveal();
      showHitBanner('🎯 CHASE PULLED!!', { card: { name: h.target.card.name }, tier: 'special', price: h.target.price });
    } else {
      SFX.flip();
    }
    renderHuntUI();
    return h.found;
  }

  async function toggleAutoHunt() {
    if (S.modes.hunting) { S.modes.hunting = false; renderHuntUI(); return; }
    const h = S.modes.hunt;
    if (!h || h.found) return;
    S.modes.hunting = true;
    renderHuntUI();
    while (S.modes.hunting && S.modes.hunt === h && !h.found) {
      ripHuntPacks(1);
      await sleep(85);
    }
  }

  // ---------------- Daily Free Mystery Pack & Rotating Quests ----------------
  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function yesterdayKey() {
    const d = new Date(Date.now() - 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function getDailyState() {
    const today = todayKey();
    let st = load('ppb_daily', null);
    if (!st || st.date !== today) {
      const prevStreak = st?.lastClaimDate === yesterdayKey() ? (st.streak || 0) : (st?.lastClaimDate === today ? (st.streak || 1) : 0);
      // Deterministically pick 3 quests for today's date
      const seed = [...today].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      const pool = P.DAILY_QUEST_POOL;
      const picked = [];
      for (let i = 0; i < 3; i++) {
        const q = pool[(seed + i) % pool.length];
        picked.push({ ...q, progress: 0, claimed: false });
      }
      st = {
        date: today,
        packClaimed: false,
        streak: prevStreak,
        lastClaimDate: st?.lastClaimDate || '',
        lastMysterySet: '',
        quests: picked,
      };
      save('ppb_daily', st);
    }
    return st;
  }

  function recordQuest(type, amount = 1) {
    const st = getDailyState();
    let changed = false;
    for (const q of st.quests) {
      if (q.type === type && !q.claimed && q.progress < q.target) {
        q.progress = Math.min(q.target, q.progress + amount);
        changed = true;
        if (q.progress >= q.target) {
          showToast(`🎁 Quest Ready: "${q.title}" — open Daily to claim +${money(q.reward)}!`, 'win');
        }
      }
    }
    if (changed) {
      save('ppb_daily', st);
      updateDailyDot();
    }
  }

  function updateDailyDot() {
    const dot = $('#dailyDot');
    if (!dot) return;
    const st = getDailyState();
    const hasReady = !st.packClaimed || st.quests.some((q) => !q.claimed && q.progress >= q.target);
    dot.classList.toggle('hidden', !hasReady);
  }

  function renderDailyModal() {
    const st = getDailyState();
    const nextStreak = st.packClaimed ? st.streak : st.streak + 1;
    const streakBonus = Math.min(50, nextStreak * 10);
    const bCount = st.bountiesClaimed || 0;
    $('#dailyStreakText').textContent = `🔥 Login Streak: ${st.streak} day${st.streak === 1 ? '' : 's'} · Daily Bonus: +${money(streakBonus)} · 🔄 Bounties Claimed Today: ${bCount}`;
    $('#dailyDropBox').innerHTML = st.packClaimed
      ? `<div>
          <div style="font-weight:900;font-size:16px;color:var(--win)">✅ Today's Mystery Pack Claimed!</div>
          <div class="muted small">Opened ${esc(st.lastMysterySet || 'Mystery Pack')} · Come back tomorrow to keep your 🔥 ${st.streak}-day streak!</div>
        </div>
        <button class="btn small" disabled>Claimed Today</button>`
      : `<div>
          <div style="font-weight:900;font-size:16px">🎁 Free Daily Mystery Pack + ${money(streakBonus)} Cash</div>
          <div class="muted small">Rips a free 10-card pack from a surprise fan-favorite set straight into your Binder!</div>
        </div>
        <button id="claimDailyPackBtn" class="btn primary">Open Free Pack!</button>`;
    $('#claimDailyPackBtn')?.addEventListener('click', claimDailyPack);

    $('#dailyQuestsList').innerHTML = st.quests.map((q, idx) => {
      const pct = Math.min(100, Math.round((q.progress / q.target) * 100));
      const ready = !q.claimed && q.progress >= q.target;
      return `<div class="quest-row ${ready ? 'ready' : ''} ${q.claimed ? 'done' : ''}">
        <div class="quest-info">
          <div class="quest-title">${esc(q.title)} <span class="muted small">(${q.progress}/${q.target})</span></div>
          <div class="muted small">${esc(q.desc)}</div>
          <div class="quest-prog-bar"><div class="quest-prog-fill" style="width:${pct}%"></div></div>
        </div>
        ${q.claimed
          ? `<span class="pill live">✓ Claimed</span>`
          : ready
            ? `<button class="btn green small" data-claim-q="${idx}">Claim +${money(q.reward)}</button>`
            : `<span class="muted small" style="font-weight:800">+${money(q.reward)}</span>`}
      </div>`;
    }).join('');
    $('#dailyQuestsList').querySelectorAll('button[data-claim-q]').forEach((btn) => {
      btn.onclick = () => claimQuest(+btn.dataset.claimQ);
    });
  }

  function openDailyModal() {
    $('#dailyPackPulls').classList.add('hidden');
    renderDailyModal();
    $('#dailyModal').classList.remove('hidden');
  }

  async function claimDailyPack() {
    const st = getDailyState();
    if (st.packClaimed) return;
    const btn = $('#claimDailyPackBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
    const mysteryIds = ['sv3pt5', 'sv8pt5', 'sv8', 'sv10', 'swsh7', 'me6', 'base1'].filter((id) => S.sets.some((s) => s.id === id));
    const pickId = mysteryIds[Math.floor(Math.random() * mysteryIds.length)] || S.sets[0]?.id;
    try {
      const prep = await getPreparedSet(pickId);
      const pulls = P.openPack(prep);
      const newStreak = st.streak + 1;
      const bonus = Math.min(50, newStreak * 10);
      st.packClaimed = true;
      st.streak = newStreak;
      st.lastClaimDate = st.date;
      st.lastMysterySet = prep.set.name;
      save('ppb_daily', st);

      addBankroll(bonus);
      addToBinder(pulls, prep.set.name);
      recordQuest('packs', 1);
      if (pulls.some((p) => p.price >= 10)) recordQuest('hit10', 1);
      scheduleCloudSync();
      updateDailyDot();
      SFX.rip();
      const totalVal = pulls.reduce((a, p) => a + p.price, 0);
      const best = pulls.reduce((a, p) => (p.price > a.price ? p : a), pulls[0]);
      if (best.price >= 50 || best.tier === 'special') triggerDramaReveal();
      else { Confetti.burst(80); SFX.hit(best.tier, best.price); }

      const pullsEl = $('#dailyPackPulls');
      const newCnt = pulls.filter((p) => p.isNew).length;
      pullsEl.classList.remove('hidden');
      pullsEl.innerHTML = pulls.map((p, i) => {
        const hc = holoTierClass(p.price, p.tier);
        return `
        <div class="daily-pull-item ${hc ? 'foil-tilt ' + hc : ''}" data-dp="${i}">
          ${newBadgeHTML(p)}
          <img src="${esc(img(p.card.images?.small))}" alt="${esc(p.card.name)}">
          <div class="dp-p">${money(p.price)}</div>
        </div>`;
      }).join('');
      pullsEl.querySelectorAll('[data-dp]').forEach((el) => {
        el.onclick = () => openZoomPull(pulls[+el.dataset.dp], prep.set.name);
      });
      showToast(`🎁 Daily ${prep.set.name} Pack: ${money(totalVal)} pulled${newCnt ? ` (✨ ${newCnt} NEW!)` : ''} + ${money(bonus)} streak bonus!`, 'win');
      renderDailyModal();
    } catch (e) {
      showToast('Could not open Daily Pack: ' + e.message, 'warn');
      if (btn) { btn.disabled = false; btn.textContent = 'Open Free Pack!'; }
    }
  }

  function claimQuest(idx) {
    const st = getDailyState();
    const q = st.quests[idx];
    if (!q || q.claimed || q.progress < q.target) return;
    const reward = q.reward;
    const doneTitle = q.title;
    st.bountiesClaimed = (st.bountiesClaimed || 0) + 1;
    // Immediately refresh with a fresh Endless Bounty Quest!
    const activeIds = new Set(st.quests.map((x, i) => (i === idx ? null : x.id)).filter(Boolean));
    const candidates = P.DAILY_QUEST_POOL.filter((x) => !activeIds.has(x.id) && x.id !== q.id);
    const pool = candidates.length ? candidates : P.DAILY_QUEST_POOL.filter((x) => x.id !== q.id);
    const nextQ = pool[Math.floor(Math.random() * pool.length)] || P.DAILY_QUEST_POOL[0];
    st.quests[idx] = { ...nextQ, progress: 0, claimed: false };
    save('ppb_daily', st);
    addBankroll(reward);
    SFX.cash();
    Confetti.burst(45);
    updateDailyDot();
    showToast(`Claimed +${money(reward)} for "${doneTitle}"! 🔄 New Bounty: "${nextQ.title}"`, 'win');
    renderDailyModal();
  }

  // ---------------- MYSTERY SLAB VAULT & ALL-SET GOD PACK TICKETS ----------------
  const GOD_QUICK_SETS = [
    { id: 'swsh12pt5', label: '👑 Crown Zenith' },
    { id: 'me55', label: '🎉 30th' },
    { id: 'sv8', label: '⚡ Surging' },
    { id: 'sv8pt5', label: '✨ Prismatic' },
    { id: 'xy12', label: '🔥 Evolutions' },
    { id: 'sv3pt5', label: '🔴 151' },
    { id: 'swsh7', label: '🐉 Evolving Skies' },
    { id: 'base1', label: '🏛️ Base 1999' },
    { id: 'base6', label: '🎆 Legendary' },
  ];
  let vaultGodToken = 0;

  async function renderVaultGodBox() {
    const godBox = $('#vaultGodBox');
    if (!godBox) return;
    const token = ++vaultGodToken;
    const sid = S.vaultGodSetId || S.modes.prep?.set?.id || S.set?.id || 'swsh12pt5';
    S.vaultGodSetId = S.sets.some((s) => s.id === sid) ? sid : (S.sets[0]?.id || 'sv3pt5');

    const optsHtml = buildSetSelectOptionsHTML();
    const pillsHtml = GOD_QUICK_SETS
      .filter((q) => S.sets.some((s) => s.id === q.id))
      .map((q) => {
        const sObj = S.sets.find((s) => s.id === q.id);
        const sig = sObj ? setMarketSignal(sObj) : null;
        const boomTag = sig?.boomPct > 0 ? ` <span class="qchip-tag boom">📈 +${sig.boomPct}%</span>` : '';
        return `<button type="button" class="qchip ${q.id === S.vaultGodSetId ? 'on' : ''} ${sig?.boomPct > 0 ? 'qchip-boom' : ''}" data-god-set="${esc(q.id)}">${q.label}${boomTag}</button>`;
      })
      .join('');

    const cachedPrep = S.prepCache.get(S.vaultGodSetId);
    const renderBody = (prep) => {
      const info = prep ? P.godPackTicketInfo(prep) : null;
      const godSig = prep?.set ? setMarketSignal(prep.set) : null;
      const spikeBadge = godSig?.boomPct > 0
        ? ` <span class="mkt-inline-pill boom">📈 +${godSig.boomPct}% CARD SELL SPIKE</span>`
        : '';
      const br = getBankroll();
      const canBuy = info && br >= info.cost;
      const topLine = info?.topChase
        ? ` · #1 Chase: <b>${esc(info.topChase.card.name)}</b> (<b style="color:var(--win)">${money(info.topChase.price)}</b>)`
        : '';
      const topHits = info?.topHits || [];
      const topHitsHtml = topHits.length
        ? `<div class="god-top-hits-wrap">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="k" style="color:var(--yellow)">🔥 Top Hits Inside This God Pack</span>
              <span class="muted small">Tap any chase to inspect</span>
            </div>
            <div class="god-top-hits-grid">
              ${topHits.map((h, i) => `
                <div class="god-hit-card ${i === 0 ? 'rank-1' : ''}" data-god-chase="${i}" title="${esc(h.card.name)} · ${money(h.price)}">
                  <span class="god-hit-rank">${i === 0 ? '👑 #1' : '#' + (i + 1)}</span>
                  <img src="${esc(img(h.card.images?.small))}" alt="${esc(h.card.name)}">
                  <div class="god-hit-name">${esc(h.card.name)}</div>
                  <div class="god-hit-price">${money(h.price)}</div>
                </div>`).join('')}
            </div>
          </div>`
        : '';
      godBox.innerHTML = `
        <div class="god-ticket-card">
          <div class="god-ticket-top">
            <div>
              <div style="font-weight:900;font-size:17px">${info ? esc(info.label) : '✨ All-Set God Pack Tickets'} — <span style="color:var(--yellow)">${esc(prep?.set?.name || 'Loading…')}</span>${spikeBadge}</div>
              <div class="muted small" style="margin-top:2px">${info ? `${esc(info.desc)} Avg EV ~<b>${money(info.godEv)}</b>${topLine}` : '<span class="spinner"></span>Calculating live TCGplayer God Pack ticket price…'}</div>
            </div>
            <button id="buyGodTicketBtn" class="btn primary" ${!canBuy ? 'disabled' : ''}>
              ${!info ? 'Pricing…' : canBuy ? `✨ Rip God Pack (${money(info.cost)})` : `Need ${money(info.cost)}`}
            </button>
          </div>
          <div class="god-ticket-controls">
            <div class="quick-sets" style="margin:0">${pillsHtml}</div>
            <select id="vaultGodSetSelect" class="god-set-select" aria-label="Choose any Pokémon set for God Pack Ticket">${optsHtml}</select>
          </div>
          ${topHitsHtml}
        </div>`;
      if ($('#vaultGodSetSelect')) $('#vaultGodSetSelect').value = S.vaultGodSetId;
      godBox.querySelectorAll('[data-god-set]').forEach((b) => {
        b.onclick = () => { S.vaultGodSetId = b.dataset.godSet; renderVaultGodBox(); };
      });
      $('#vaultGodSetSelect')?.addEventListener('change', (e) => {
        S.vaultGodSetId = e.target.value;
        renderVaultGodBox();
      });
      godBox.querySelectorAll('[data-god-chase]').forEach((el) => {
        el.onclick = () => {
          const h = topHits[Number(el.dataset.godChase)];
          if (!h) return;
          openZoomCard({
            imgUrl: h.card.images?.large || h.card.images?.small,
            name: h.card.name,
            number: h.card.number,
            rarity: h.card.displayRarity || h.card.rarity,
            variant: h.reverse ? (prep?.revStyle?.label || 'Reverse Holo') : (h.info?.variant || ''),
            price: h.price,
            source: h.info?.source || 'Market Price',
            breakdown: h.info?.breakdown || null,
            updatedAt: h.card.updatedAt,
            tcgUrl: h.card.tcgUrl,
            setName: prep?.set?.name || '',
          });
        };
      });
      if (info) {
        $('#buyGodTicketBtn')?.addEventListener('click', () => buyGodPackTicket(S.vaultGodSetId));
      }
    };

    renderBody(cachedPrep || null);
    if (!cachedPrep) {
      try {
        const prep = await getPreparedSet(S.vaultGodSetId);
        if (token !== vaultGodToken) return;
        renderBody(prep);
      } catch (e) {
        if (token !== vaultGodToken) return;
        godBox.innerHTML = `<div class="muted small">Could not price God Pack Ticket: ${esc(e.message)}</div>`;
      }
    }
  }

  function renderVaultUI() {
    const grid = $('#vaultGrid'), godBox = $('#vaultGodBox');
    if (!grid || !godBox) return;
    const br = getBankroll();
    grid.innerHTML = P.VAULT_TIERS.map((t) => {
      const canBuy = br >= t.cost;
      return `<div class="vault-card tier-${t.id}">
        <div class="lcard-top">
          <div class="lcard-avatar">${t.emoji}</div>
          <div>
            <div class="lcard-title">${esc(t.name)}</div>
            <div class="lcard-sub">Guaranteed Graded Slab (PSA/BGS/CGC/TAG)</div>
          </div>
        </div>
        <div class="muted small">${esc(t.tagline)}</div>
        <div class="lcard-foot">
          <span class="lcard-reward" style="color:var(--yellow)">${money(t.cost)}</span>
          <button class="btn primary small" data-vault-open="${t.id}" ${!canBuy ? 'disabled' : ''}>
            ${canBuy ? `Crack Slab (${money(t.cost)})` : `Need ${money(t.cost)}`}
          </button>
        </div>
      </div>`;
    }).join('');
    grid.querySelectorAll('[data-vault-open]').forEach((btn) => {
      btn.onclick = () => openVaultSlab(btn.dataset.vaultOpen);
    });

    renderVaultGodBox();
  }

  async function openVaultSlab(tierId) {
    const tier = P.VAULT_TIERS.find((t) => t.id === tierId);
    if (!tier) return;
    if (getBankroll() < tier.cost) { showToast(`Need ${money(tier.cost)} bankroll!`, 'warn'); return; }
    const rev = $('#vaultRevealWrap');
    rev.classList.remove('hidden');
    rev.innerHTML = `<div class="empty"><span class="spinner"></span>Unlocking ${esc(tier.name)} from the Vault…</div>`;
    try {
      const preps = [];
      for (const sid of tier.setIds) {
        if (S.sets.some((s) => s.id === sid)) preps.push(await getPreparedSet(sid));
      }
      addBankroll(-tier.cost);
      const { card, set, gradeRes } = P.rollVaultSlab(tierId, preps);
      const { variantStr } = addGradedSlabToBinder(card, set, gradeRes);

      const profit = gradeRes.gradedPrice - tier.cost;
      if (gradeRes.gradedPrice >= 50 || gradeRes.blackLabel || gradeRes.pristine) triggerDramaReveal();
      else { Confetti.burst(80); SFX.hit('ultra', gradeRes.gradedPrice); }
      rev.innerHTML = `
        <div class="panel" style="display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center">
          <div class="k" style="color:var(--yellow)">${tier.emoji} ${esc(tier.name)} UNBOXED!</div>
          ${realSlabHTML({ imgUrl: card.images?.large || card.images?.small, name: card.name, set: set.name, number: card.number, grader: gradeRes.grader, disp: gradeRes.disp, blackLabel: !!gradeRes.blackLabel, pristine: !!gradeRes.pristine, tagScore: gradeRes.tagScore, cert: gradeRes.cert, subgrades: gradeRes.subgrades })}
          <div><b>${esc(card.name)}</b> (${esc(set.name)}) · Slab Value <b style="color:var(--win)">${money(gradeRes.gradedPrice)}</b></div>
          <div class="grade-delta ${profit >= 0 ? 'up' : 'down'}">${profit >= 0 ? '+' : '-'}${money(Math.abs(profit))} vs ${money(tier.cost)} Vault price</div>
        </div>`;
      renderVaultUI();
      showToast(`🏛️ Pulled ${variantStr} ${card.name} (${money(gradeRes.gradedPrice)})!`, profit >= 0 ? 'win' : 'info');
    } catch (e) {
      rev.innerHTML = `<div class="empty">Could not open Vault slab: ${esc(e.message)}</div>`;
    }
  }

  function addGradedSlabToBinder(card, set, gradeRes) {
    const basePrice = card.pN;
    const dispClean = String(gradeRes.disp).replace('.', '_');
    const suffix = `${gradeRes.grader.toLowerCase()}${dispClean}${gradeRes.blackLabel ? 'bl' : gradeRes.pristine ? 'p' : ''}${gradeRes.tagScore ? '-' + gradeRes.tagScore : ''}`;
    const slabKey = `${card.id}-${suffix}`.slice(0, 80);
    const variantStr = gradeRes.tagScore ? `${gradeRes.label} · ${gradeRes.tagScore}/1000` : gradeRes.label;
    const binder = load('ppb_binder', {});
    const slab = binder[slabKey] || {
      id: slabKey, cardId: card.id, name: card.name, number: card.number, set: set.name,
      img: card.images?.small, large: card.images?.large, rarity: card.displayRarity,
      reverse: false, tier: card.tier, tcgUrl: card.tcgUrl, updatedAt: card.updatedAt,
      grade: gradeRes.grade, disp: gradeRes.disp, grader: gradeRes.grader,
      blackLabel: !!gradeRes.blackLabel, pristine: !!gradeRes.pristine,
      tagScore: gradeRes.tagScore || null, cert: gradeRes.cert,
      subgrades: gradeRes.subgrades || null, gradeLabel: variantStr,
      variant: variantStr.slice(0, 60), basePrice, price: gradeRes.gradedPrice, qty: 0, last: Date.now(),
    };
    slab.qty++; slab.last = Date.now(); slab.price = gradeRes.gradedPrice;
    binder[slabKey] = slab;
    S.dirtyBinder.add(slabKey); S.deletedBinder.delete(slabKey);
    save('ppb_binder', binder);
    addCollectorXP(30, 'Acquiring a graded slab');
    reportSlabToPopReport(slabKey, slab);
    recordHitFeed([{ card: { name: `${card.name} (${variantStr})`, setName: set.name, rarity: card.displayRarity, images: card.images }, price: gradeRes.gradedPrice, tier: 'special' }], set.name, { skipBroadcast: true });
    if (gradeRes.grade === 10 || gradeRes.pristine || gradeRes.blackLabel || gradeRes.gradedPrice >= 25) {
      broadcastGlobalHit({
        action: 'graded',
        name: card.name,
        set: set.name,
        rarity: card.displayRarity || '',
        tier: card.tier || 'special',
        price: gradeRes.gradedPrice,
        img: card.images?.small || '',
        large: card.images?.large || card.images?.small || '',
        badge: gradeRes.blackLabel ? '🖤 BGS 10 BL' : gradeRes.pristine ? '✨ CGC 10 PRISTINE' : `${gradeRes.grader} ${gradeRes.disp}`,
        grader: gradeRes.grader,
        grade: gradeRes.grade,
        disp: gradeRes.disp,
        blackLabel: !!gradeRes.blackLabel,
        pristine: !!gradeRes.pristine,
        tagScore: gradeRes.tagScore || 0,
      });
    }
    updateBinderBadge();
    recordNetWorthPoint();
    checkGlobalAchievements();
    scheduleCloudSync();
    return { slab, variantStr };
  }

  let activeGodRollCleanup = null;

  function mountGodPackSlowRoll(containerEl, { pulls, setName, label, ticketCost = 0 }) {
    if (!containerEl || !pulls?.length) return;
    if (activeGodRollCleanup) { try { activeGodRollCleanup(); } catch {} activeGodRollCleanup = null; }

    containerEl.classList.remove('hidden');
    preloadPulls(pulls).catch(() => {});

    let idx = 0;
    let curFlipped = false;
    let busy = false;
    let autoOn = false;
    let autoTimer = null;
    let revealedCount = 0;
    let runningTotal = 0;
    let done = false;

    const clearAuto = () => {
      if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    };
    activeGodRollCleanup = () => { autoOn = false; clearAuto(); };

    const foilMetaFor = (p) => {
      const hc = holoTierClass(p.price, p.tier, !!p.reverse, setName);
      const rs = p.reverse ? resolveRevStyle(p, setName) : null;
      const cls = hc || (rs ? `rev-foil rev-${esc(rs.id)}` : '');
      return { cls, rs };
    };

    const trayCardHTML = (p, i) => {
      const { cls, rs } = foilMetaFor(p);
      return `<div class="daily-pull-item god-tray-item ${cls ? 'foil-tilt ' + cls : ''}" data-gp="${i}">
        ${rs ? revOverlayHTML(rs) : ''}
        ${newBadgeHTML(p)}
        <img src="${esc(img(p.card.images?.small))}" alt="${esc(p.card.name)}">
        <div class="dp-p">${money(p.price)}</div>
      </div>`;
    };

    containerEl.innerHTML = `
      <div class="panel god-stage-panel" id="godStagePanel">
        <div class="god-hud">
          <div>
            <div class="k" style="color:var(--yellow)">${esc(label || '✨ GOD PACK')} — ${esc(setName)}</div>
            <div class="muted small" id="godHudSub">Slide down to slow-peel or tap each card 1-by-1 — biggest chase is saved for last!</div>
          </div>
          <div class="god-hud-stats">
            <span class="god-running-val" id="godRunningVal">$0.00</span>
            <span class="grade-delta" id="godProfitPill" style="margin:0">${ticketCost > 0 ? `vs ${money(ticketCost)} ticket` : 'JACKPOT!'}</span>
          </div>
        </div>
        <div class="god-spotlight" id="godSpotlight">
          <div class="god-burst-ring" id="godBurstRing"></div>
          <div class="god-step-pill" id="godStepPill">Card 1 / ${pulls.length}</div>
          <div class="god-card-stage entering" id="godCardStage"></div>
          <div class="god-caption" id="godCaption"></div>
          <div class="god-controls">
            <button type="button" class="btn primary" id="godMainBtn">👆 Flip Card 1 / ${pulls.length}</button>
            <button type="button" class="btn" id="godAutoBtn">🎬 Auto Slow-Roll</button>
            <button type="button" class="btn ghost small" id="godSkipBtn">⚡ Reveal All</button>
          </div>
        </div>
        <div class="daily-pulls" id="godTray"></div>
      </div>`;

    const panelEl = containerEl.querySelector('#godStagePanel');
    const spotlightEl = containerEl.querySelector('#godSpotlight');
    const ringEl = containerEl.querySelector('#godBurstRing');
    const stepPill = containerEl.querySelector('#godStepPill');
    const cardStage = containerEl.querySelector('#godCardStage');
    const captionEl = containerEl.querySelector('#godCaption');
    const mainBtn = containerEl.querySelector('#godMainBtn');
    const autoBtn = containerEl.querySelector('#godAutoBtn');
    const skipBtn = containerEl.querySelector('#godSkipBtn');
    const runValEl = containerEl.querySelector('#godRunningVal');
    const profitPill = containerEl.querySelector('#godProfitPill');
    const trayEl = containerEl.querySelector('#godTray');

    const updateHud = () => {
      runValEl.textContent = money(runningTotal);
      if (ticketCost > 0) {
        const diff = runningTotal - ticketCost;
        profitPill.className = `grade-delta ${diff >= 0 ? 'up' : 'down'}`;
        profitPill.textContent = `${diff >= 0 ? '+' : '-'}${money(Math.abs(diff))} vs ${money(ticketCost)} ticket`;
      } else {
        profitPill.className = 'grade-delta up';
        profitPill.textContent = `FREE WHEEL JACKPOT!`;
      }
    };

    const appendToTray = (i) => {
      if (trayEl.querySelector(`[data-gp="${i}"]`)) return;
      const tmp = document.createElement('div');
      tmp.innerHTML = trayCardHTML(pulls[i], i);
      const item = tmp.firstElementChild;
      item.onclick = () => openZoomPull(pulls[i], setName);
      trayEl.appendChild(item);
    };

    const fireBurstFX = (p, isFinal) => {
      const isMega = isFinal || p.price >= 50 || p.tier === 'special';
      const isBig = isMega || p.price >= 20 || idx >= pulls.length - 3;

      // Shockwave ring
      ringEl.classList.remove('fire', 'mega');
      void ringEl.offsetWidth;
      if (isMega) ringEl.classList.add('mega');
      ringEl.classList.add('fire');

      // Floating +$XX.XX price pop
      const fp = document.createElement('div');
      fp.className = `god-float-price${isMega ? ' mega' : ''}`;
      fp.textContent = `+${money(p.price)}${isFinal ? ' 👑' : ''}`;
      spotlightEl.appendChild(fp);
      setTimeout(() => fp.remove(), 1200);

      // Escalating sound, screen-shake, and confetti!
      if (isFinal) {
        panelEl.classList.remove('god-shake');
        void panelEl.offsetWidth;
        panelEl.classList.add('god-shake');
        triggerDramaReveal();
        Confetti.burst(150);
        SFX.cash();
        vibrate([45, 35, 70]);
      } else if (isMega) {
        panelEl.classList.remove('god-shake');
        void panelEl.offsetWidth;
        panelEl.classList.add('god-shake');
        Confetti.burst(85);
        SFX.hit('special', p.price);
        vibrate(35);
      } else if (isBig) {
        Confetti.burst(55);
        SFX.hit('illustration', p.price);
        vibrate(20);
      } else {
        Confetti.burst(26);
        SFX.hit('ultra', p.price);
      }
    };

    const finishGodRoll = () => {
      done = true;
      autoOn = false;
      clearAuto();
      const totalVal = pulls.reduce((a, p) => a + p.price, 0);
      runningTotal = totalVal;
      updateHud();
      const profit = totalVal - ticketCost;
      const ranked = pulls.map((p, i) => ({ p, i })).sort((a, b) => b.p.price - a.p.price);
      const top3 = ranked.slice(0, 3);
      const medals = ['👑 #1', '🥈 #2', '🥉 #3'];
      spotlightEl.innerHTML = `
        <div class="god-step-pill is-final" style="margin-bottom:6px">🏆 GOD PACK COMPLETE — TOP HITS!</div>
        <div style="font-family:var(--font-display);font-size:30px;font-weight:900;color:var(--win)">${money(totalVal)}</div>
        <div class="god-mvp-grid">
          ${top3.map(({ p, i }, r) => `
            <div class="god-hit-card ${r === 0 ? 'rank-1' : ''}" data-gp-mvp="${i}" title="Tap to inspect ${esc(p.card.name)}">
              <span class="god-hit-rank">${medals[r]}</span>
              <img src="${esc(img(p.card.images?.small))}" alt="${esc(p.card.name)}">
              <div class="god-hit-name">${esc(p.card.name)}</div>
              <div class="god-hit-price">${money(p.price)}</div>
            </div>`).join('')}
        </div>
        <div class="muted small" style="margin-top:6px;text-align:center">
          All ${pulls.length} hits added to your Binder (sorted highest value first below) — tap any card to inspect!
        </div>`;
      spotlightEl.style.minHeight = '160px';
      spotlightEl.querySelectorAll('[data-gp-mvp]').forEach((el) => {
        el.onclick = () => openZoomPull(pulls[Number(el.dataset.gpMvp)], setName);
      });
      trayEl.innerHTML = '';
      ranked.forEach(({ i }) => appendToTray(i));
      showToast(
        `✨ ${setName} GOD PACK complete: ${money(totalVal)}${ticketCost > 0 ? ` (${profit >= 0 ? '+' : '-'}${money(Math.abs(profit))})` : ''}!`,
        profit >= 0 || !ticketCost ? 'win' : 'info'
      );
    };

    const renderActiveCard = () => {
      if (idx >= pulls.length) { finishGodRoll(); return; }
      const p = pulls[idx];
      const isFinal = idx === pulls.length - 1;
      const { cls, rs } = foilMetaFor(p);
      curFlipped = false;

      stepPill.textContent = isFinal
        ? `★ CARD ${idx + 1} / ${pulls.length} — FINAL MONSTER CHASE!`
        : `Card ${idx + 1} / ${pulls.length}`;
      stepPill.classList.toggle('is-final', isFinal);

      cardStage.className = `god-card-stage entering${isFinal ? ' is-final' : ''}`;
      cardStage.style.removeProperty('--peel');
      cardStage.innerHTML = `
        <div class="god-flip-card" id="godFlipCard">
          <div class="god-peel-under"><img src="${img(p.card.images?.large || p.card.images?.small)}" alt=""></div>
          <div class="god-face back">
            <span class="hit-badge">${isFinal ? '👑 FINAL CHASE · SLIDE TO PEEL' : '✨ SLIDE OR TAP TO FLIP'}</span>
          </div>
          <div class="god-face front ${cls ? 'foil-tilt ' + cls : ''}">
            ${rs ? revOverlayHTML(rs) : ''}
            ${newBadgeHTML(p)}
            <img class="cimg" src="${esc(img(p.card.images?.large || p.card.images?.small))}" alt="${esc(p.card.name)}">
          </div>
        </div>`;
      captionEl.innerHTML = `<span class="muted small">${isFinal ? 'Slow-peel the top edge or tap to reveal the #1 card!' : 'Slide down to slow-peel or tap to flip!'}</span>`;
      mainBtn.textContent = isFinal ? '👑 Flip FINAL Chase Card!' : `👆 Flip Card ${idx + 1} / ${pulls.length}`;
      mainBtn.disabled = false;

      if (autoOn) {
        clearAuto();
        autoTimer = setTimeout(() => { if (autoOn && !curFlipped && !done) flipCurrentCard(); }, isFinal ? 1050 : 620);
      }
    };

    const flipCurrentCard = () => {
      if (done || busy || curFlipped || idx >= pulls.length) return;
      curFlipped = true;
      const p = pulls[idx];
      const isFinal = idx === pulls.length - 1;
      const flipEl = cardStage.querySelector('#godFlipCard');
      cardStage.classList.remove('peeling-slow', 'entering');
      cardStage.style.removeProperty('--peel');
      cardStage.querySelector('.god-peel-under')?.remove();
      if (flipEl) {
        flipEl.classList.add('flipped');
        setTimeout(() => flipEl.classList.add('hit-pop'), 260);
      }

      runningTotal = +(runningTotal + p.price).toFixed(2);
      revealedCount++;
      updateHud();
      fireBurstFX(p, isFinal);

      captionEl.innerHTML = `
        <div class="god-caption-name">${esc(p.card.name)} <span style="color:var(--win)">${money(p.price)}</span>${p.isNew ? '<span class="new-inline-pill">✨ NEW!</span>' : ''}</div>
        <div class="muted small">${esc(p.variant || p.card.rarity || '')} · <button type="button" class="btn ghost xs" id="godZoomCurBtn">🔍 Inspect</button></div>`;
      captionEl.querySelector('#godZoomCurBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openZoomPull(p, setName);
      });

      mainBtn.textContent = isFinal
        ? '🏆 Finish & View All Pulls'
        : `✨ Pull Next Card (${idx + 2} / ${pulls.length}) →`;

      if (autoOn) {
        clearAuto();
        const holdMs = isFinal ? 2200 : (p.price >= 30 ? 1750 : 1250);
        autoTimer = setTimeout(() => { if (autoOn && curFlipped && !done) advanceToNextCard(); }, holdMs);
      }
    };

    const advanceToNextCard = () => {
      if (done || busy || !curFlipped) return;
      busy = true;
      clearAuto();
      const finishedIdx = idx;
      cardStage.classList.add('leaving');
      setTimeout(() => {
        appendToTray(finishedIdx);
        idx++;
        busy = false;
        if (idx >= pulls.length) finishGodRoll();
        else renderActiveCard();
      }, 230);
    };

    const revealAllNow = () => {
      if (done) return;
      clearAuto();
      autoOn = false;
      for (let i = 0; i < pulls.length; i++) appendToTray(i);
      triggerDramaReveal();
      Confetti.burst(130);
      SFX.cash();
      finishGodRoll();
    };

    // Slow-Border Peel & Tap gesture directly on the spotlight God Pack card!
    let peel = null;
    cardStage.addEventListener('pointerdown', (e) => {
      if (done || busy) return;
      if (e.target.closest('button')) return;
      if (curFlipped) {
        advanceToNextCard();
        return;
      }
      e.preventDefault();
      const r = cardStage.getBoundingClientRect();
      peel = { startY: e.clientY, startX: e.clientX, h: Math.max(180, r.height), moved: 0, pct: 0, pid: e.pointerId };
      try { cardStage.setPointerCapture(e.pointerId); } catch {}
    });
    cardStage.addEventListener('pointermove', (e) => {
      if (!peel || curFlipped) return;
      const dist = Math.max(e.clientY - peel.startY, Math.abs(e.clientX - peel.startX) * 0.85, 0);
      peel.moved = Math.max(peel.moved, dist);
      const pct = Math.min(100, (dist / (peel.h * 0.7)) * 100);
      peel.pct = pct;
      if (pct > 3) {
        cardStage.classList.add('peeling-slow');
        cardStage.style.setProperty('--peel', pct.toFixed(1) + '%');
      }
      if (pct >= 72) {
        const pid = peel.pid;
        peel = null;
        try { cardStage.releasePointerCapture(pid); } catch {}
        flipCurrentCard();
      }
    });
    const endPeel = () => {
      if (!peel) return;
      const p = peel;
      peel = null;
      try { cardStage.releasePointerCapture(p.pid); } catch {}
      cardStage.classList.remove('peeling-slow');
      cardStage.style.removeProperty('--peel');
      if (p.moved < 14 || p.pct >= 24) flipCurrentCard();
    };
    cardStage.addEventListener('pointerup', endPeel);
    cardStage.addEventListener('pointercancel', endPeel);

    mainBtn.onclick = () => {
      if (done || busy) return;
      if (!curFlipped) flipCurrentCard();
      else advanceToNextCard();
    };
    autoBtn.onclick = () => {
      if (done) return;
      autoOn = !autoOn;
      autoBtn.classList.toggle('primary', autoOn);
      autoBtn.textContent = autoOn ? '⏸ Pause Auto' : '🎬 Auto Slow-Roll';
      if (autoOn) {
        if (!curFlipped) flipCurrentCard();
        else advanceToNextCard();
      } else {
        clearAuto();
      }
    };
    skipBtn.onclick = revealAllNow;

    updateHud();
    renderActiveCard();
    containerEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function buyGodPackTicket(setId) {
    const prep = await getPreparedSet(setId || S.vaultGodSetId || 'sv3pt5');
    const info = P.godPackTicketInfo(prep);
    if (!info) return;
    if (getBankroll() < info.cost) { showToast(`Need ${money(info.cost)} bankroll for ${prep.set.name} God Pack!`, 'warn'); return; }
    addBankroll(-info.cost);
    const pulls = P.openPack(prep, { forceGodPack: true });
    addToBinder(pulls, prep.set.name);
    recordQuest('packs', 1);
    unlockAchievement('god_pack');
    checkGlobalAchievements();
    scheduleCloudSync();
    SFX.rip();
    renderVaultUI();
    mountGodPackSlowRoll($('#vaultRevealWrap'), {
      pulls,
      setName: prep.set.name,
      label: info.label,
      ticketCost: info.cost,
    });
  }

  // ---------------- LIVE CARD SHOP AUCTION HOUSE ----------------
  const AUCTION = {
    lot: null,
    bid: 0,
    leader: 'Opening Bid',
    aiMax: 0,
    sec: 10,
    maxSec: 10,
    sold: false,
    timer: null,
    loading: false,
    logs: [],
  };

  function stopAuctionTimer() {
    if (AUCTION.timer) {
      clearInterval(AUCTION.timer);
      AUCTION.timer = null;
    }
  }

  function renderAuctionUI() {
    if (!AUCTION.lot) return;
    const { card, set, gradeRes } = AUCTION.lot;
    const mkt = gradeRes.gradedPrice;
    const pill = $('#auctionStatusPill');
    if (pill) {
      pill.textContent = AUCTION.sold
        ? (AUCTION.leader === 'You' ? '🏆 WON BY YOU!' : '🔨 LOT SOLD')
        : '🔴 LIVE AUCTION';
      pill.classList.toggle('live', !AUCTION.sold);
    }
    const titleEl = $('#auctionTitle');
    if (titleEl) titleEl.textContent = `${card.name} — ${gradeRes.label}`;
    const subEl = $('#auctionSub');
    if (subEl) subEl.textContent = `${set.name} · ${card.displayRarity || card.rarity || ''}${gradeRes.tagScore ? ` · TAG ${gradeRes.tagScore}/1000` : ''}`;
    if ($('#auctionMarket')) $('#auctionMarket').textContent = money(mkt);
    if ($('#auctionBid')) $('#auctionBid').textContent = money(AUCTION.bid);
    if ($('#auctionLeader')) {
      $('#auctionLeader').textContent = AUCTION.leader;
      $('#auctionLeader').style.color = AUCTION.leader === 'You' ? 'var(--win)' : 'var(--txt)';
    }
    if ($('#auctionSec')) $('#auctionSec').textContent = AUCTION.sold ? 'SOLD' : `${AUCTION.sec}s`;
    if ($('#auctionTimerFill')) {
      const pct = AUCTION.sold ? 0 : Math.max(0, Math.min(100, (AUCTION.sec / AUCTION.maxSec) * 100));
      $('#auctionTimerFill').style.width = pct + '%';
    }
    const callout = $('#auctionCallout');
    if (callout) {
      if (AUCTION.sold) {
        callout.textContent = AUCTION.leader === 'You'
          ? `🏆 Won for ${money(AUCTION.bid)} (${AUCTION.bid < mkt ? `saved ${money(mkt - AUCTION.bid)} below market!` : 'added to Binder!'})`
          : `Sold to ${AUCTION.leader} for ${money(AUCTION.bid)} — tap Next Lot!`;
      } else if (AUCTION.sec <= 3) {
        callout.textContent = AUCTION.leader === 'You' ? '🔥 Going once… Going twice… HOLD ON!' : '⚡ GOING TWICE — SNIPE NOW!';
      } else {
        callout.textContent = AUCTION.leader === 'You' ? '✅ You hold the high bid!' : 'Place a bid to snipe this graded slab!';
      }
    }
    const br = getBankroll();
    document.querySelectorAll('[data-bid-inc]').forEach((btn) => {
      const inc = Number(btn.dataset.bidInc) || 5;
      const nextVal = AUCTION.bid + inc;
      btn.disabled = AUCTION.sold || AUCTION.loading || br < nextVal;
      btn.textContent = `Bid +$${inc} (${money(nextVal)})`;
    });
    const nextBtn = $('#auctionNextBtn');
    if (nextBtn) {
      nextBtn.classList.toggle('primary', AUCTION.sold);
      nextBtn.classList.toggle('ghost', !AUCTION.sold);
      nextBtn.textContent = AUCTION.sold ? 'Next Live Lot →' : 'Skip / Next Lot →';
    }
    const logEl = $('#auctionLog');
    if (logEl) {
      logEl.innerHTML = AUCTION.logs.slice(0, 8).map((l) => `<div>${l}</div>`).join('') || '<div class="muted">Auction floor open — place the opening bid!</div>';
    }
  }

  function finalizeAuctionLot() {
    stopAuctionTimer();
    if (AUCTION.sold || !AUCTION.lot) return;
    AUCTION.sold = true;
    const { card, set, gradeRes } = AUCTION.lot;
    const mkt = gradeRes.gradedPrice;
    if (AUCTION.leader === 'You') {
      if (getBankroll() >= AUCTION.bid) {
        addBankroll(-AUCTION.bid);
        const { variantStr } = addGradedSlabToBinder(card, set, gradeRes);
        const saved = mkt - AUCTION.bid;
        if (saved > 0) unlockAchievement('auction_snipe');
        SFX.cash();
        Confetti.burst(110);
        AUCTION.logs.unshift(`<b style="color:var(--win)">🏆 SOLD TO YOU for ${money(AUCTION.bid)}!</b> (${saved > 0 ? `Sniped ${money(saved)} under market!` : 'Added to Binder!'})`);
        showToast(`🔨 Won ${variantStr} ${card.name} for ${money(AUCTION.bid)}!${saved > 0 ? ` (Saved ${money(saved)}!)` : ''}`, 'win');
      } else {
        AUCTION.leader = 'Passed (Low Funds)';
        AUCTION.logs.unshift('<span style="color:#ff7b7b">Bankroll dropped below your winning bid — lot passed.</span>');
      }
    } else {
      AUCTION.logs.unshift(`🔨 <b>SOLD</b> to <b>${esc(AUCTION.leader)}</b> for <b>${money(AUCTION.bid)}</b>.`);
    }
    renderAuctionUI();
  }

  function startAuctionTicker() {
    stopAuctionTimer();
    AUCTION.timer = setInterval(() => {
      if (AUCTION.sold || !AUCTION.lot) { stopAuctionTimer(); return; }
      AUCTION.sec--;
      if (AUCTION.sec <= 0) {
        AUCTION.sec = 0;
        finalizeAuctionLot();
        return;
      }
      // AI collector bidding logic
      const mkt = AUCTION.lot.gradeRes.gradedPrice;
      const step = mkt >= 250 ? 20 : mkt >= 100 ? 10 : 5;
      const canAiBid = AUCTION.bid + step <= AUCTION.aiMax;
      const wantBid = AUCTION.leader === 'You'
        ? (AUCTION.sec <= 6 && Math.random() < 0.55)
        : (AUCTION.sec <= 7 && Math.random() < 0.38);
      if (canAiBid && wantBid) {
        const pool = (P.AUCTION_BIDDERS || ['Collector Gary', 'PokeWhale Dan']).filter((n) => n !== AUCTION.leader);
        const bidder = pool[Math.floor(Math.random() * pool.length)] || 'Collector Gary';
        AUCTION.bid = +(AUCTION.bid + step).toFixed(2);
        AUCTION.leader = bidder;
        AUCTION.sec = Math.max(AUCTION.sec, 6);
        AUCTION.logs.unshift(`🤖 <b>${esc(bidder)}</b> bids <b style="color:var(--yellow)">${money(AUCTION.bid)}</b>`);
        SFX.flip();
      }
      renderAuctionUI();
    }, 1000);
  }

  async function nextAuctionLot() {
    if (AUCTION.loading) return;
    stopAuctionTimer();
    AUCTION.loading = true;
    const slabCol = $('#auctionSlabCol');
    if (slabCol) slabCol.innerHTML = '<div class="empty"><span class="spinner"></span>Rolling next graded grail slab…</div>';
    try {
      const candidateIds = ['sv3pt5', 'sv8pt5', 'swsh7', 'base1', 'sv8', 'sv10', 'me1', 'me55'].filter((id) => S.sets.some((s) => s.id === id));
      // Pick 2 random sets so loading is snappy
      const shuffled = candidateIds.sort(() => Math.random() - 0.5).slice(0, 2);
      const preps = [];
      for (const sid of shuffled) preps.push(await getPreparedSet(sid));
      if (!preps.length && S.prep) preps.push(S.prep);
      const r = Math.random();
      const tierId = r < 0.40 ? 'bronze' : r < 0.78 ? 'gold' : 'grail';
      const lot = P.rollVaultSlab(tierId, preps);
      const mkt = Math.max(12, lot.gradeRes.gradedPrice);
      const startBid = Math.max(5, Math.round((mkt * 0.42) / 5) * 5);
      // AI ceiling ranges from 68% to 108% of market so savvy players can snipe deals!
      const aiFactor = 0.68 + Math.random() * 0.40;
      const aiMax = Math.max(startBid + 5, Math.round(mkt * aiFactor));

      AUCTION.lot = lot;
      AUCTION.bid = startBid;
      AUCTION.leader = 'Opening Reserve';
      AUCTION.aiMax = aiMax;
      AUCTION.sec = 10;
      AUCTION.maxSec = 10;
      AUCTION.sold = false;
      AUCTION.logs = [`🔔 Lot opened at <b>${money(startBid)}</b> (Market: <b>${money(mkt)}</b>)`];

      if (slabCol) {
        const { card, set, gradeRes } = lot;
        slabCol.innerHTML = realSlabHTML({
          imgUrl: card.images?.large || card.images?.small,
          name: card.name, set: set.name, number: card.number,
          grader: gradeRes.grader, disp: gradeRes.disp,
          blackLabel: !!gradeRes.blackLabel, pristine: !!gradeRes.pristine,
          tagScore: gradeRes.tagScore, cert: gradeRes.cert, subgrades: gradeRes.subgrades,
        });
      }
      AUCTION.loading = false;
      renderAuctionUI();
      startAuctionTicker();
    } catch (e) {
      AUCTION.loading = false;
      if (slabCol) slabCol.innerHTML = `<div class="empty">Could not load auction lot: ${esc(e.message)}</div>`;
    }
  }

  function placeAuctionBid(inc) {
    if (AUCTION.sold || AUCTION.loading || !AUCTION.lot) return;
    const nextBid = +(AUCTION.bid + inc).toFixed(2);
    if (getBankroll() < nextBid) {
      showToast(`Need ${money(nextBid)} bankroll to place this bid!`, 'warn');
      return;
    }
    AUCTION.bid = nextBid;
    AUCTION.leader = 'You';
    AUCTION.sec = Math.max(AUCTION.sec, 7);
    AUCTION.logs.unshift(`🙋 <b style="color:var(--win)">You</b> bid <b style="color:var(--win)">${money(nextBid)}</b>!`);
    SFX.flip();
    renderAuctionUI();
  }

  function initAuctionStage() {
    if (!AUCTION.lot || AUCTION.sold) {
      nextAuctionLot();
    } else {
      renderAuctionUI();
      if (!AUCTION.timer) startAuctionTicker();
    }
  }

  // ---------------- $15 CARD-SHOP MYSTERY REPACK / SPIN WHEEL ----------------
  const WHEEL = {
    deg: 0,
    spinning: false,
    built: false,
    skipOpen: !!load('ppb_wheel_skip_open', 0),
    activeSkipFn: null,
  };

  function syncWheelSkipButtons() {
    const btn = $('#wheelSkipOpenBtn');
    if (!btn) return;
    btn.classList.toggle('primary', WHEEL.skipOpen);
    btn.classList.toggle('ghost', !WHEEL.skipOpen);
    btn.textContent = WHEEL.skipOpen ? '⚡ Skip Open: ON' : '⚡ Skip Open: Off';
  }

  function toggleWheelSkipOpen() {
    WHEEL.skipOpen = !WHEEL.skipOpen;
    save('ppb_wheel_skip_open', WHEEL.skipOpen ? 1 : 0);
    syncWheelSkipButtons();
    vibrate(14);
    if (WHEEL.skipOpen && typeof WHEEL.activeSkipFn === 'function') {
      WHEEL.activeSkipFn();
    }
    showToast(
      WHEEL.skipOpen
        ? '⚡ Wheel Skip Open ON — won packs reveal all cards instantly!'
        : '✂️ Wheel Skip Open Off — tear & rip won booster packs manually!',
      'info'
    );
  }

  function renderWheelUI() {
    const wheelEl = $('#pokeWheel');
    const oddsEl = $('#wheelOddsList');
    const drawer = $('#wheelOddsDrawer');
    const slices = P.WHEEL_SLICES || [];
    if (wheelEl && !WHEEL.built && slices.length) {
      WHEEL.built = true;
      let acc = 0;
      const stops = [];
      const labels = [];
      for (const s of slices) {
        const start = acc;
        acc += s.weight;
        const midDeg = ((start + acc) / 2) * 3.6;
        stops.push(`${s.color} ${start}% ${acc}%`);
        labels.push(`<div class="wheel-lbl" style="transform:translate(-50%,-50%) rotate(${midDeg.toFixed(1)}deg) translateY(var(--wheel-r, -76px))"><span>${s.emoji} ${esc(s.short)}</span></div>`);
      }
      wheelEl.style.background = `conic-gradient(${stops.join(', ')})`;
      wheelEl.innerHTML = labels.join('');
      if (drawer && window.innerWidth >= 920 && !drawer.dataset.initOpen) {
        drawer.dataset.initOpen = '1';
        drawer.open = true;
      }
    }
    const sliceTitle = (s) => (String(s.label || '').startsWith(s.emoji) ? s.label : `${s.emoji} ${s.label}`);
    if (oddsEl && slices.length && !oddsEl.children.length) {
      oddsEl.innerHTML = slices.map((s) => `
        <div class="wheel-odd-row">
          <span class="wo-swatch" style="background:${s.color}"></span>
          <div class="wo-info">
            <div class="wo-title">${esc(sliceTitle(s))}</div>
            <div class="muted small">${esc(s.desc)}</div>
          </div>
          <span class="wo-pct">${s.weight}%</span>
        </div>`).join('');
    }
    syncWheelSkipButtons();
    $('#subModePick .shop-mode-card.on')?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    const btn = $('#spinWheelBtn');
    const br = getBankroll();
    if (btn) {
      btn.disabled = WHEEL.spinning || br < P.WHEEL_COST;
      btn.textContent = WHEEL.spinning
        ? '🎡 Spinning…'
        : (br >= P.WHEEL_COST ? `🎡 Spin PokéWheel — ${money(P.WHEEL_COST)}` : `Need ${money(P.WHEEL_COST)} (Play Price Guess!)`);
    }
  }

  function focusWheelPrize(rev) {
    if (!rev) return;
    $('.wheel-top-deck')?.classList.add('has-prize');
    setTimeout(() => {
      try {
        rev.scrollIntoView({ behavior: 'smooth', block: window.innerWidth <= 860 ? 'center' : 'nearest' });
      } catch {}
    }, 60);
  }

  // Tactile sealed-foil pack ripper mounted directly inside #wheelRevealWrap or #sealedRevealWrap (supports 1-pack, 2-pack, Hot Pack, Vintage, Sealed Vault, & Skip Open!)
  function mountWheelPackRip(containerEl, {
    packs,
    prizeTitle,
    isHot = false,
    costBasis = P.WHEEL_COST,
    costLabel = '',
    forceTactile = false,
    replayLabelFn = null,
    canReplayFn = null,
    onReplay = null,
    onClose = null,
  }) {
    if (!containerEl || !Array.isArray(packs) || !packs.length) return;
    let packIdx = 0;
    let ripped = false;
    const flipped = new Set();
    let stackCursor = 0;
    let stackTimer = null;
    let skipAllMode = !forceTactile && !!WHEEL.skipOpen;
    let gestureCleanup = null;

    const replayHandler = typeof onReplay === 'function' ? onReplay : spinPokeWheel;
    const getReplayLabel = () => (typeof replayLabelFn === 'function' ? replayLabelFn() : `🎡 Spin Again (${money(P.WHEEL_COST)})`);
    const canReplay = () => (typeof canReplayFn === 'function' ? canReplayFn() : getBankroll() >= P.WHEEL_COST);

    const clearTimer = () => { if (stackTimer) { clearTimeout(stackTimer); stackTimer = null; } };
    const allPulls = packs.flatMap((pk) => pk.pulls.map((p) => ({ p, setName: pk.prep.set.name })));
    const grandTotal = allPulls.reduce((a, x) => a + x.p.price, 0);
    const grandNew = allPulls.filter((x) => x.p.isNew).length;

    const renderSummaryAll = () => {
      clearTimer();
      WHEEL.activeSkipFn = null;
      const diff = grandTotal - costBasis;
      const rLabel = getReplayLabel();
      const rOk = canReplay();
      containerEl.innerHTML = `
        <div class="wheel-rip-stage">
          <div class="box-rip-head" style="margin-bottom:8px">
            <div class="box-rip-title-wrap">
              <h2 style="margin:0;font-size:17px">${esc(prizeTitle)}</h2>
              <span class="pack-val">${money(grandTotal)}</span>
              <span class="grade-delta ${diff >= 0 ? 'up' : 'down'}" style="margin:0">${diff >= 0 ? '+' : '-'}${money(Math.abs(diff))} vs ${costLabel ? esc(costLabel) + ' ' : ''}${money(costBasis)}</span>
              ${grandNew ? `<span class="new-inline-pill">✨ ${grandNew} NEW</span>` : ''}
            </div>
            <div class="box-rip-actions">
              ${rLabel ? `<button type="button" class="btn small primary" id="wheelSpinAgainBtn" ${!rOk ? 'disabled' : ''}>${esc(rLabel)}</button>` : ''}
              ${onClose ? '<button type="button" class="btn small ghost" id="wheelCloseStageBtn">✕ Hide</button>' : ''}
            </div>
          </div>
          <div class="muted small" style="margin-bottom:8px">✓ All ${allPulls.length} cards saved to your Binder — tap any card to inspect or grade!</div>
          <div class="daily-pulls">${allPulls
            .map((x, idx) => ({ ...x, origIdx: idx }))
            .sort((a, b) => b.p.price - a.p.price)
            .map(({ p, origIdx }) => {
              const hc = holoTierClass(p.price, p.tier, !!p.reverse, p.card?.setName);
              return `<div class="daily-pull-item ${hc ? 'foil-tilt ' + hc : ''}" data-wsum="${origIdx}">${newBadgeHTML(p)}<img src="${esc(img(p.card.images?.small))}" alt="${esc(p.card.name)}"><div class="dp-p">${money(p.price)}</div></div>`;
            }).join('')}</div>
        </div>`;
      containerEl.querySelectorAll('[data-wsum]').forEach((el) => {
        el.onclick = () => {
          const item = allPulls[Number(el.dataset.wsum)];
          if (item) openZoomPull(item.p, item.setName);
        };
      });
      containerEl.querySelector('#wheelSpinAgainBtn')?.addEventListener('click', replayHandler);
      containerEl.querySelector('#wheelCloseStageBtn')?.addEventListener('click', () => { if (onClose) onClose(); });
    };

    if (skipAllMode) {
      const best = allPulls.reduce((m, x) => (!m || x.p.price > m.p.price ? x : m), null);
      if (best) SFX.hit(best.p.tier || 'rare', best.p.price || 5);
      renderSummaryAll();
      return;
    }

    WHEEL.activeSkipFn = () => {
      const best = allPulls.reduce((m, x) => (!m || x.p.price > m.p.price ? x : m), null);
      SFX.rip();
      if (best) SFX.hit(best.p.tier || 'rare', best.p.price || 5);
      renderSummaryAll();
    };

    containerEl.innerHTML = `
      <div class="wheel-rip-stage">
        <div class="box-rip-head">
          <div class="box-rip-title-wrap">
            <h2 id="wRipTitle" style="margin:0;font-size:17px">${esc(prizeTitle)}</h2>
            <span id="wRipVal" class="pack-val"></span>
            <span id="wRipProg" class="muted small"></span>
          </div>
          <div class="box-rip-actions">
            <button type="button" class="btn primary small" id="wRipTearBtn">✂️ Rip Pack!</button>
            <button type="button" class="btn small hidden" id="wRipNextCardBtn">Flip Next</button>
            <button type="button" class="btn small ghost" id="wRipStackBtn">${S.stackMode ? '🃏 Grid View' : '🃏 Stack Pull'}</button>
            <button type="button" class="btn small ghost" id="wRipSkipBtn" title="Skip manual ripping and reveal all cards right now">⚡ Skip Open</button>
            <button type="button" class="btn green small hidden" id="wRipNextPackBtn">▶ Pack 2 / 2</button>
            <button type="button" class="btn primary small hidden" id="wRipSpinAgainBtn">🎡 Spin Again</button>
            ${onClose ? '<button type="button" class="btn ghost small" id="wRipCloseBtn" title="Hide opened pack tray">✕ Hide</button>' : ''}
          </div>
        </div>
        <div id="wRipHint" class="hint small" style="margin:4px 0 8px"></div>
        <div id="wRipLane" class="cards interactive"></div>
      </div>`;

    const titleEl = containerEl.querySelector('#wRipTitle');
    const valEl = containerEl.querySelector('#wRipVal');
    const progEl = containerEl.querySelector('#wRipProg');
    const hintEl = containerEl.querySelector('#wRipHint');
    const lane = containerEl.querySelector('#wRipLane');
    const tearBtn = containerEl.querySelector('#wRipTearBtn');
    const nextCardBtn = containerEl.querySelector('#wRipNextCardBtn');
    const stackBtn = containerEl.querySelector('#wRipStackBtn');
    const skipBtn = containerEl.querySelector('#wRipSkipBtn');
    const nextPackBtn = containerEl.querySelector('#wRipNextPackBtn');
    const spinAgainBtn = containerEl.querySelector('#wRipSpinAgainBtn');
    const closeStageBtn = containerEl.querySelector('#wRipCloseBtn');

    const curPack = () => packs[packIdx];

    const syncStackDOM = () => {
      const pk = curPack();
      const cards = [...lane.querySelectorAll('.card')];
      const oldHud = lane.querySelector('.stack-hud');
      if (!cards.length || !ripped) {
        if (oldHud) oldHud.remove();
        lane.classList.remove('stack-mode');
        return;
      }
      const done = flipped.size >= pk.pulls.length;
      if (!S.stackMode || stackCursor >= cards.length || (done && stackCursor >= cards.length)) {
        if (oldHud) oldHud.remove();
        lane.classList.remove('stack-mode');
        cards.forEach((c) => c.classList.remove('stack-done', 'stack-top', 'stack-next', 'stack-back', 'stack-far', 'stack-final-suspense'));
        return;
      }
      lane.classList.add('stack-mode');
      const cur = Math.max(0, Math.min(cards.length - 1, stackCursor));
      const isLast = cur === cards.length - 1;
      const topCard = cards[cur];
      const topFlipped = topCard?.classList.contains('flipped');
      cards.forEach((c, i) => {
        c.classList.remove('stack-done', 'stack-top', 'stack-next', 'stack-back', 'stack-far', 'stack-final-suspense');
        if (i < cur) c.classList.add('stack-done');
        else if (i === cur) {
          c.classList.add('stack-top');
          if (isLast && !topFlipped) c.classList.add('stack-final-suspense');
        } else if (i === cur + 1) c.classList.add('stack-next');
        else if (i === cur + 2) c.classList.add('stack-back');
        else c.classList.add('stack-far');
      });
      let hud = oldHud;
      if (!hud) {
        hud = document.createElement('div');
        hud.className = 'stack-hud';
        lane.prepend(hud);
      }
      if (isLast && !topFlipped) {
        hud.innerHTML = `<span class="sh-final">★ FINAL CARD (${cards.length}/${cards.length}) · Slide to peel or tap to reveal!</span>`;
      } else if (topFlipped) {
        hud.innerHTML = `<span>Card ${cur + 1} / ${cards.length} · <b>Tap or swipe card off →</b></span>`;
      } else {
        hud.innerHTML = `<span>Card ${cur + 1} / ${cards.length} · Tap or swipe to pull!</span>`;
      }
    };

    const advanceStack = (expectedIdx = null) => {
      clearTimer();
      const cards = [...lane.querySelectorAll('.card')];
      if (!cards.length) return;
      if (expectedIdx != null && stackCursor !== expectedIdx) return;
      stackCursor = Math.min(cards.length, stackCursor + 1);
      syncStackDOM();
    };

    const syncHeader = () => {
      const pk = curPack();
      const total = pk.pulls.length;
      const done = ripped && flipped.size >= total;
      const hasMorePacks = packIdx < packs.length - 1;
      const revealedVal = pk.pulls.reduce((s, p, idx) => s + (flipped.has(idx) ? p.price : 0), 0);
      const pfx = packs.length > 1 ? `Pack ${packIdx + 1}/${packs.length}: ` : '';

      titleEl.textContent = !ripped
        ? `✂️ ${pfx}${pk.prep.set.name} — Sealed Pack`
        : done
          ? `${pfx}${pk.prep.set.name} Pulls`
          : `🃏 Ripping ${pfx}${pk.prep.set.name}`;

      if (!ripped) {
        valEl.textContent = `${total} Cards Sealed${costLabel ? ` · ${costLabel} ${money(costBasis)}` : ''}`;
        progEl.textContent = '✓ Saved to Binder';
      } else if (!done) {
        valEl.textContent = `Revealed: ${money(revealedVal)}`;
        progEl.textContent = `${flipped.size} / ${total} flipped`;
      } else {
        const diff = grandTotal - costBasis;
        valEl.textContent = packs.length > 1 && !hasMorePacks
          ? `2-Pack Total: ${money(grandTotal)} (${diff >= 0 ? '+' : '-'}${money(Math.abs(diff))})`
          : `${money(revealedVal)}${packs.length === 1 ? ` (${diff >= 0 ? '+' : '-'}${money(Math.abs(diff))})` : ''}`;
        progEl.textContent = '✓ Saved to Binder';
      }

      tearBtn.classList.toggle('hidden', ripped);
      nextCardBtn.classList.toggle('hidden', !ripped || done);
      stackBtn.classList.toggle('hidden', done);
      stackBtn.textContent = S.stackMode ? '🃏 Grid View' : '🃏 Stack Pull';
      skipBtn.classList.toggle('hidden', done && !hasMorePacks);
      skipBtn.textContent = (!ripped && packs.length > 1) ? '⚡ Skip Both Packs' : (done && hasMorePacks ? '⚡ Reveal Pack 2' : '⚡ Skip Open');
      nextPackBtn.classList.toggle('hidden', !(done && hasMorePacks));
      if (hasMorePacks) nextPackBtn.textContent = `▶ Rip Pack ${packIdx + 2} / ${packs.length} (${packs[packIdx + 1].prep.set.name})`;
      const rLabel = getReplayLabel();
      spinAgainBtn.classList.toggle('hidden', !(done && !hasMorePacks && !!rLabel));
      spinAgainBtn.disabled = !canReplay();
      if (rLabel) spinAgainBtn.textContent = rLabel;

      if (done && !hasMorePacks) WHEEL.activeSkipFn = null;

      if (!ripped) {
        hintEl.textContent = 'Drag across the top foil seal (or tap the pack) to tear it open — or tap ⚡ Skip Open!';
      } else if (!done) {
        hintEl.textContent = S.stackMode
          ? 'Tap or swipe each card off the stack one-by-one — final card is the ★ HIT!'
          : 'Tap or swipe across cards to flip! Slide ★ FINAL HIT to slow-peel, or tap 🔍 to inspect.';
      } else if (hasMorePacks) {
        hintEl.textContent = `Pack 1 complete (${money(revealedVal)})! Tap ▶ Rip Pack 2 / 2 to tear your second pack!`;
      } else {
        hintEl.textContent = `Pack complete!${grandNew ? ` ✨ ${grandNew} NEW card${grandNew === 1 ? '' : 's'} discovered!` : ''} Tap 🔍 on any card to inspect or grade.`;
      }
    };

    const mountPackStage = () => {
      clearTimer();
      const pk = curPack();
      const set = pk.prep.set;
      const logo = img(set.images?.logo);
      const theme = P.packThemeOf ? P.packThemeOf(set) : 'sv';
      const arts = P.packArtsOf ? P.packArtsOf(pk.prep) : [];
      const variantIdx = Math.floor(Math.random() * Math.max(1, arts.length));
      const packArt = arts.length ? arts[variantIdx % arts.length] : null;
      preloadPulls(pk.pulls);

      if (!ripped) {
        lane.classList.remove('stack-mode');
        lane.classList.add('has-wrapper');
        lane.innerHTML = packWrapperHTML(logo, true, isHot ? '🔥 HOT PACK' : null, theme, packArt, set.id, variantIdx);
      } else {
        lane.classList.remove('has-wrapper');
        lane.innerHTML = pk.pulls.map((p, i) => cardHTML({ ...p, flipped: flipped.has(i) }, i)).join('');
        syncStackDOM();
      }
      syncHeader();
    };

    const tearWrapper = () => {
      if (ripped) return;
      ripped = true;
      stackCursor = 0;
      SFX.rip();
      vibrate(25);
      const pk = curPack();
      if (pk.pulls[0]?.godPack) {
        showHitBanner('✨ GOD PACK!! ✨', { card: { name: 'Every single card is a HIT!' }, tier: 'special', price: pk.pulls.reduce((a, p) => a + p.price, 0) });
        triggerDramaReveal();
      } else if (isHot) {
        showHitBanner('🔥 HOT PACK!!', { card: { name: 'Guaranteed Ultra+ Hit inside!' }, tier: 'ultra', price: pk.pulls[pk.pulls.length - 1]?.price || 0 });
      }
      mountPackStage();
    };

    const flipCard = (i, fast = false) => {
      const pk = curPack();
      if (!ripped || flipped.has(i) || i < 0 || i >= pk.pulls.length) return;
      flipped.add(i);
      const yp = pk.pulls[i];
      applyCardRevealDOM(lane.querySelector(`.card[data-i="${i}"]`), yp, i);

      if (S.stackMode) {
        clearTimer();
        stackCursor = i;
        syncStackDOM();
        const isLast = i === pk.pulls.length - 1;
        const isHit = yp.price >= 3 || ['holo', 'double', 'ultra', 'illustration', 'special'].includes(yp.tier);
        if (fast) {
          stackCursor = i + 1;
          setTimeout(syncStackDOM, 120);
        } else if (isLast) {
          stackTimer = setTimeout(() => advanceStack(i), isHit ? 1350 : 850);
        } else if (!isHit) {
          stackTimer = setTimeout(() => advanceStack(i), 540);
        }
      }

      SFX.flip();
      if (yp.price >= 50 || yp.tier === 'special') {
        vibrate([30, 25, 75]);
        showHitBanner('🔥 MASSIVE WHEEL HIT!!', yp);
        triggerDramaReveal();
        Confetti.burst(95);
      } else {
        SFX.hit(yp.tier, yp.price);
        if (yp.price >= 15 || yp.tier === 'ultra' || yp.tier === 'illustration') vibrate([18, 25, 40]);
        if (isBigHit(yp)) {
          showHitBanner('Wheel pull', yp);
          if (yp.price >= BIG_HIT_USD) Confetti.burst(75);
        }
      }
      syncHeader();
    };

    tearBtn.onclick = tearWrapper;
    nextCardBtn.onclick = () => {
      if (!ripped) { tearWrapper(); return; }
      if (S.stackMode) {
        const topEl = lane.querySelector('.card.stack-top');
        if (topEl && topEl.classList.contains('flipped')) {
          advanceStack(Number(topEl.dataset.i));
          return;
        }
      }
      const pk = curPack();
      const nxt = pk.pulls.findIndex((_, i) => !flipped.has(i));
      if (nxt !== -1) flipCard(nxt);
    };
    stackBtn.onclick = () => {
      S.stackMode = !S.stackMode;
      syncAllStackModeButtons();
      syncStackDOM();
      syncHeader();
    };
    skipBtn.onclick = () => {
      if (typeof gestureCleanup === 'function') gestureCleanup();
      if (WHEEL.activeSkipFn) WHEEL.activeSkipFn();
      else renderSummaryAll();
    };
    nextPackBtn.onclick = () => {
      if (packIdx < packs.length - 1) {
        packIdx++;
        ripped = false;
        flipped.clear();
        stackCursor = 0;
        mountPackStage();
      }
    };
    spinAgainBtn.onclick = replayHandler;
    if (closeStageBtn) {
      closeStageBtn.onclick = () => {
        if (typeof gestureCleanup === 'function') gestureCleanup();
        WHEEL.activeSkipFn = null;
        if (onClose) onClose();
      };
    }

    // Bind tactile drag-to-tear, swipe-flip, stack drag, slow-peel, and 🔍 inspect gestures on #wRipLane
    let tearState = null;
    let peekCard = null;
    let stackDrag = null;
    let swipeFlipping = false;

    lane.addEventListener('click', (e) => {
      const insp = e.target.closest('.inspect-btn');
      if (insp) {
        e.stopPropagation();
        const pk = curPack();
        const p = pk.pulls[Number(insp.dataset.inspect)];
        if (p) openZoomPull(p, pk.prep.set.name);
      }
    });

    lane.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.inspect-btn')) return;
      const packEl = e.target.closest('.pack.rippable');
      if (packEl) {
        e.preventDefault();
        const rect = packEl.getBoundingClientRect();
        tearState = { packEl, startX: e.clientX, width: Math.max(120, rect.width), torn: false, moved: 0, pct: 0, pointerType: e.pointerType || 'mouse' };
        return;
      }
      if (S.stackMode && lane.classList.contains('stack-mode')) {
        const topEl = e.target.closest('.card.stack-top');
        if (!topEl) return;
        e.preventDefault();
        const idx = Number(topEl.dataset.i);
        if (!Number.isInteger(idx)) return;
        const wasFlipped = topEl.classList.contains('flipped');
        if (!wasFlipped && topEl.classList.contains('rare-slot')) {
          const rect = topEl.getBoundingClientRect();
          peekCard = { el: topEl, idx, startY: e.clientY, startX: e.clientX, h: Math.max(140, rect.height), pct: 0, moved: 0 };
          return;
        }
        topEl.classList.add('dragging');
        stackDrag = { el: topEl, idx, startX: e.clientX, dx: 0, wasFlipped };
        return;
      }
      const cardEl = e.target.closest('.card:not(.flipped)');
      if (!cardEl) return;
      e.preventDefault();
      const idx = Number(cardEl.dataset.i);
      if (!Number.isInteger(idx)) return;
      if (cardEl.classList.contains('rare-slot')) {
        const rect = cardEl.getBoundingClientRect();
        peekCard = { el: cardEl, idx, startY: e.clientY, startX: e.clientX, h: Math.max(140, rect.height), pct: 0, moved: 0 };
        return;
      }
      swipeFlipping = true;
      flipCard(idx);
    });

    const onMove = (e) => {
      if (!document.body.contains(lane)) { if (gestureCleanup) gestureCleanup(); return; }
      if (tearState && !tearState.torn) {
        const dx = Math.abs(e.clientX - tearState.startX);
        tearState.moved = Math.max(tearState.moved, dx);
        const pct = Math.min(100, (dx / (tearState.width * 0.55)) * 100);
        tearState.pct = Math.max(tearState.pct || 0, pct);
        const bar = tearState.packEl.querySelector('.tear-progress');
        if (bar) bar.style.width = pct + '%';
        if (pct >= 62) {
          tearState.torn = true;
          tearState.packEl.classList.add('torn');
          tearWrapper();
        }
        return;
      }
      if (peekCard) {
        const dist = Math.max(e.clientY - peekCard.startY, Math.abs(e.clientX - peekCard.startX) * 0.85, 0);
        peekCard.moved = Math.max(peekCard.moved, dist);
        const pct = Math.min(100, (dist / (peekCard.h * 0.72)) * 100);
        peekCard.pct = pct;
        if (pct > 3) {
          peekCard.el.classList.add('peeling-slow');
          peekCard.el.style.setProperty('--peel', pct.toFixed(1) + '%');
          onSlowPeelProgress(peekCard, pct);
        }
        if (pct >= 70) {
          const pc = peekCard;
          peekCard = null;
          flipCard(pc.idx);
        }
        return;
      }
      if (stackDrag) {
        stackDrag.dx = e.clientX - stackDrag.startX;
        stackDrag.el.style.setProperty('--drag-x', stackDrag.dx.toFixed(1) + 'px');
        stackDrag.el.style.setProperty('--drag-r', (stackDrag.dx * 0.06).toFixed(2) + 'deg');
        return;
      }
      if (swipeFlipping && !S.stackMode) {
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#wRipLane .card:not(.flipped)');
        if (hit && !hit.classList.contains('rare-slot')) {
          const idx = Number(hit.dataset.i);
          if (Number.isInteger(idx)) flipCard(idx);
        }
      }
    };

    const onUp = () => {
      if (tearState) {
        const ts = tearState;
        tearState = null;
        if (!ts.torn) {
          if (ts.moved < 32 || (ts.pct || 0) >= 24 || ts.pointerType === 'mouse') {
            ts.packEl.classList.add('torn');
            tearWrapper();
          } else {
            const bar = ts.packEl.querySelector('.tear-progress');
            if (bar) bar.style.width = '0%';
          }
        }
      }
      if (peekCard) {
        const pc = peekCard;
        peekCard = null;
        pc.el.classList.remove('peeling-slow');
        pc.el.style.removeProperty('--peel');
        if (pc.moved < 28 || pc.pct >= 22) flipCard(pc.idx);
      }
      if (stackDrag) {
        const sd = stackDrag;
        stackDrag = null;
        sd.el.classList.remove('dragging');
        sd.el.style.removeProperty('--drag-x');
        sd.el.style.removeProperty('--drag-r');
        if (sd.wasFlipped) {
          advanceStack(sd.idx);
        } else if (Math.abs(sd.dx) > 42) {
          flipCard(sd.idx, true);
        } else {
          flipCard(sd.idx);
        }
      }
      swipeFlipping = false;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    gestureCleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    mountPackStage();
  }

  async function spinPokeWheel() {
    if (WHEEL.spinning) return;
    if (getBankroll() < P.WHEEL_COST) {
      showToast(`Need ${money(P.WHEEL_COST)} to spin! Earn free cash in 🎯 Price Guess (+$).`, 'warn');
      return;
    }
    const slices = P.WHEEL_SLICES || [];
    if (!slices.length) return;
    WHEEL.spinning = true;
    WHEEL.activeSkipFn = null;
    addBankroll(-P.WHEEL_COST);
    SFX.rip();
    renderWheelUI();
    if ($('#wheelStatus')) $('#wheelStatus').textContent = 'Good luck! Spinning the Card Shop Mystery Wheel…';

    // Pick weighted slice
    let r = Math.random() * 100;
    let winIdx = slices.length - 1;
    let startPct = 0;
    for (let i = 0; i < slices.length; i++) {
      if (r < slices[i].weight) { winIdx = i; break; }
      r -= slices[i].weight;
      startPct += slices[i].weight;
    }
    const winSlice = slices[winIdx];
    const sliceDeg = winSlice.weight * 3.6;
    const midDeg = startPct * 3.6 + sliceDeg / 2 + (Math.random() - 0.5) * sliceDeg * 0.55;
    const desiredMod = (360 - (midDeg % 360) + 360) % 360;
    const curMod = ((WHEEL.deg % 360) + 360) % 360;
    const delta = ((desiredMod - curMod) + 360) % 360;
    WHEEL.deg += 1800 + delta;

    const wheelEl = $('#pokeWheel');
    if (wheelEl) wheelEl.style.transform = `rotate(${WHEEL.deg.toFixed(1)}deg)`;

    await sleep(3350);

    const winSliceText = String(winSlice.label || '').startsWith(winSlice.emoji) ? winSlice.label : `${winSlice.emoji} ${winSlice.label}`;
    const rev = $('#wheelRevealWrap');
    if (rev) {
      rev.classList.remove('hidden');
      rev.innerHTML = `<div class="wheel-rip-stage"><div class="empty"><span class="spinner"></span>Preparing ${esc(winSliceText)}…</div></div>`;
      focusWheelPrize(rev);
    }
    try {
      const modernPool = ['sv3pt5', 'sv8pt5', 'sv8', 'sv10', 'me1', 'me55'].filter((id) => S.sets.some((s) => s.id === id));
      const pickModern = () => modernPool[Math.floor(Math.random() * modernPool.length)] || S.sets[0]?.id || 'sv3pt5';
      const savePackPulls = (pulls, setName) => {
        addToBinder(pulls, setName);
        recordHitFeed(pulls, setName);
        for (const p of pulls) { if (p.price >= 10) recordQuest('hit10', 1); }
        addCollectorXP(25, 'PokéWheel Pack');
      };

      if (winSlice.id === 'cash20' || winSlice.id === 'cash40') {
        const amt = winSlice.id === 'cash40' ? 40 : 20;
        addBankroll(amt);
        SFX.cash();
        Confetti.burst(amt >= 40 ? 120 : 65);
        if (rev) {
          rev.innerHTML = `<div class="wheel-rip-stage" style="text-align:center">
            <h2 style="color:var(--win);margin:0">${winSlice.emoji} +${money(amt)} CASH WON!</h2>
            <p class="muted" style="margin:6px 0 10px">Added straight to your Bankroll (+${money(amt - P.WHEEL_COST)} net profit)!</p>
            <button type="button" class="btn small primary" id="wheelCashSpinAgainBtn" ${getBankroll() < P.WHEEL_COST ? 'disabled' : ''}>🎡 Spin Again (${money(P.WHEEL_COST)})</button>
          </div>`;
          rev.querySelector('#wheelCashSpinAgainBtn')?.addEventListener('click', spinPokeWheel);
        }
        showToast(`🎡 PokéWheel hit ${winSlice.label}! +${money(amt)} added!`, 'win');
      } else if (winSlice.id === 'slab') {
        const sid = pickModern();
        const prep = await getPreparedSet(sid);
        const { card, set, gradeRes } = P.rollVaultSlab('bronze', [prep]);
        const { variantStr } = addGradedSlabToBinder(card, set, gradeRes);
        addCollectorXP(30, 'PokéWheel Slab');
        Confetti.burst(95);
        SFX.hit('ultra', gradeRes.gradedPrice);
        if (rev) {
          rev.innerHTML = `<div class="wheel-rip-stage" style="display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center">
            <div class="k" style="color:var(--yellow)">🏆 POKÉWHEEL BRONZE SLAB UNBOXED!</div>
            ${realSlabHTML({ imgUrl: card.images?.large || card.images?.small, name: card.name, set: set.name, number: card.number, grader: gradeRes.grader, disp: gradeRes.disp, blackLabel: !!gradeRes.blackLabel, pristine: !!gradeRes.pristine, tagScore: gradeRes.tagScore, cert: gradeRes.cert, subgrades: gradeRes.subgrades })}
            <div><b>${esc(card.name)}</b> (${esc(set.name)}) · <b style="color:var(--win)">${money(gradeRes.gradedPrice)}</b></div>
            <button type="button" class="btn small primary" id="wheelSlabSpinAgainBtn" ${getBankroll() < P.WHEEL_COST ? 'disabled' : ''}>🎡 Spin Again (${money(P.WHEEL_COST)})</button>
          </div>`;
          rev.querySelector('#wheelSlabSpinAgainBtn')?.addEventListener('click', spinPokeWheel);
        }
        showToast(`🎡 PokéWheel Slab: ${variantStr} ${card.name} (${money(gradeRes.gradedPrice)})!`, 'win');
      } else if (winSlice.id === 'pack2') {
        const p1 = await getPreparedSet(S.sets.some((s) => s.id === 'sv3pt5') ? 'sv3pt5' : pickModern());
        const p2 = await getPreparedSet(S.sets.some((s) => s.id === 'sv8') ? 'sv8' : pickModern());
        const pulls1 = P.openPack(p1);
        const pulls2 = P.openPack(p2);
        savePackPulls(pulls1, p1.set.name);
        savePackPulls(pulls2, p2.set.name);
        recordQuest('packs', 2);
        Confetti.burst(70);
        mountWheelPackRip(rev, {
          packs: [{ prep: p1, pulls: pulls1 }, { prep: p2, pulls: pulls2 }],
          prizeTitle: `🎁 2× WHEEL PACKS (${p1.set.name} + ${p2.set.name})`,
        });
        showToast(
          WHEEL.skipOpen
            ? `🎡 Won 2× Packs worth ${money([...pulls1, ...pulls2].reduce((a, p) => a + p.price, 0))}!`
            : `🎡 Won 2× Sealed Packs (${p1.set.name} & ${p2.set.name})! Tear open Pack 1 or tap ⚡ Skip Open!`,
          'win'
        );
      } else if (winSlice.id === 'hotpack') {
        const prep = await getPreparedSet(pickModern());
        const pulls = P.openPack(prep, { hotPack: true });
        savePackPulls(pulls, prep.set.name);
        recordQuest('packs', 1);
        Confetti.burst(85);
        mountWheelPackRip(rev, {
          packs: [{ prep, pulls }],
          prizeTitle: `🔥 GUARANTEED HOT PACK (${prep.set.name})`,
          isHot: true,
        });
        showToast(
          WHEEL.skipOpen
            ? `🎡🔥 HOT PACK from ${prep.set.name} (${money(pulls.reduce((a, p) => a + p.price, 0))})!`
            : `🎡🔥 Won a Sealed ${prep.set.name} HOT PACK! Slide across the foil to rip it!`,
          'win'
        );
      } else if (winSlice.id === 'godpack') {
        const prep = await getPreparedSet(pickModern());
        const pulls = P.openPack(prep, { forceGodPack: true });
        savePackPulls(pulls, prep.set.name);
        recordQuest('packs', 1);
        unlockAchievement('god_pack');
        if (WHEEL.skipOpen) {
          mountWheelPackRip(rev, {
            packs: [{ prep, pulls }],
            prizeTitle: `🎡✨ WHEEL GOD PACK JACKPOT (${prep.set.name})`,
            isHot: true,
          });
        } else {
          SFX.rip();
          mountGodPackSlowRoll(rev, {
            pulls,
            setName: prep.set.name,
            label: '🎡✨ WHEEL GOD PACK JACKPOT',
            ticketCost: 0,
          });
        }
        showToast(`🎡✨ JACKPOT GOD PACK from ${prep.set.name}!`, 'win');
      } else if (winSlice.id === 'vintage') {
        const prep = await getPreparedSet(S.sets.some((s) => s.id === 'base1') ? 'base1' : pickModern());
        const pulls = P.openPack(prep);
        savePackPulls(pulls, prep.set.name);
        recordQuest('packs', 1);
        Confetti.burst(110);
        mountWheelPackRip(rev, {
          packs: [{ prep, pulls }],
          prizeTitle: `🏛️ 1999 BASE SET VINTAGE PACK ($125 VALUE!)`,
        });
        showToast(
          WHEEL.skipOpen
            ? `🎡👑 1999 BASE SET PACK HIT! Total ${money(pulls.reduce((a, p) => a + p.price, 0))}!`
            : `🎡👑 Won a Sealed 1999 BASE SET Booster Pack! Tear the vintage foil!`,
          'win'
        );
      } else {
        // pack1
        const prep = await getPreparedSet(pickModern());
        const pulls = P.openPack(prep);
        savePackPulls(pulls, prep.set.name);
        recordQuest('packs', 1);
        mountWheelPackRip(rev, {
          packs: [{ prep, pulls }],
          prizeTitle: `📦 WHEEL PACK (${prep.set.name})`,
        });
        showToast(
          WHEEL.skipOpen
            ? `🎡 Pulled ${prep.set.name} pack (${money(pulls.reduce((a, p) => a + p.price, 0))})!`
            : `🎡 Won a Sealed ${prep.set.name} Booster Pack! Slide to tear & rip!`,
          'info'
        );
      }

      recordNetWorthPoint();
      if (['cash40', 'hotpack', 'godpack', 'vintage'].includes(winSlice.id)) {
        unlockAchievement('wheel_jackpot');
      }
      checkGlobalAchievements();
      scheduleCloudSync();
      if ($('#wheelStatus')) $('#wheelStatus').textContent = `Landed on ${winSliceText}!`;
      focusWheelPrize(rev);
    } catch (e) {
      if (rev) rev.innerHTML = `<div class="empty">Wheel reward error: ${esc(e.message)}</div>`;
    } finally {
      WHEEL.spinning = false;
      renderWheelUI();
    }
  }

  // ---------------- 3v3 BINDER CLASH ----------------
  function renderClashView() {
    const cards = Object.values(load('ppb_binder', {})).sort((a, b) => P.clashStatsFor(b).power - P.clashStatsFor(a).power);
    S.clashSelected = S.clashSelected.filter((id) => cards.some((c) => c.id === id));
    $('#clashPickCount').textContent = String(S.clashSelected.length);
    $('#clashStartBtn').disabled = S.clashSelected.length !== 3;
    if (cards.length < 3) {
      $('#clashStatus').textContent = 'You need at least 3 cards in your Binder to enter 3v3 Clash! Rip a free Daily Pack or Pack Battle first.';
      $('#clashPickerGrid').innerHTML = '';
      return;
    }
    $('#clashStatus').textContent = `Select 3 fighters from your Binder (${cards.length} available). Graded slabs get massive HP & Attack boosts!`;
    $('#clashPickerGrid').innerHTML = cards.slice(0, 48).map((c) => {
      const st = P.clashStatsFor(c);
      const sm = slabMeta(c);
      const sel = S.clashSelected.includes(c.id);
      return `<div class="bcard selectable ${sel ? 'selected' : ''} ${sm?.cardCls || ''}" data-clash-pick="${esc(c.id)}">
        <span class="sel-check">${sel ? '✓' : ''}</span>
        ${sm ? compactSlabHeaderHTML(sm) : ''}
        <div class="bframe"><img src="${img(c.img)}" alt="${esc(c.name)}"></div>
        <div class="meta"><span class="n">${esc(c.name)}</span><span class="p">⚡${st.power}</span></div>
        <div class="meta"><span class="n">HP ${st.hp} · ATK ${st.atk}</span></div>
      </div>`;
    }).join('');
    $('#clashPickerGrid').querySelectorAll('[data-clash-pick]').forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.clashPick;
        if (S.clashSelected.includes(id)) S.clashSelected = S.clashSelected.filter((x) => x !== id);
        else if (S.clashSelected.length < 3) S.clashSelected.push(id);
        renderClashView();
      };
    });
  }

  function autoPickClash() {
    const cards = Object.values(load('ppb_binder', {})).sort((a, b) => P.clashStatsFor(b).power - P.clashStatsFor(a).power);
    S.clashSelected = cards.slice(0, 3).map((c) => c.id);
    renderClashView();
  }

  async function runClashBattle() {
    const binder = load('ppb_binder', {});
    const myCards = S.clashSelected.map((id) => binder[id]).filter(Boolean);
    if (myCards.length !== 3) return;
    $('#clashStartBtn').disabled = true;
    $('#clashRematchBtn').classList.add('hidden');
    $('#clashArena').classList.remove('hidden');

    const myTeam = myCards.map((c) => {
      const st = P.clashStatsFor(c);
      return { name: c.name, img: c.img, maxHp: st.hp, hp: st.hp, atk: st.atk, def: st.def };
    });
    // Build a balanced rival squad from cached top chases
    const prep = S.prep || (await getPreparedSet(S.sets.some((s) => s.id === 'sv3pt5') ? 'sv3pt5' : S.sets[0].id));
    const avgMyPow = myTeam.reduce((a, f) => a + f.maxHp + f.atk * 2, 0) / 3;
    const rivalPool = prep.cards.filter((c) => c.images?.small).sort(() => Math.random() - 0.5).slice(0, 3);
    const cpuTeam = rivalPool.map((c) => {
      const scale = 0.85 + Math.random() * 0.28;
      const hp = Math.max(70, Math.round((avgMyPow * 0.45) * scale));
      const atk = Math.max(24, Math.round((avgMyPow * 0.23) * scale));
      return { name: c.name, img: c.images.small, maxHp: hp, hp, atk, def: 12 };
    });

    const logEl = $('#clashLog');
    logEl.innerHTML = '';
    const addLog = (txt) => {
      const d = document.createElement('div');
      d.innerHTML = txt;
      logEl.prepend(d);
    };
    const drawTeams = (yi, ci) => {
      const draw = (team, activeI) => team.map((f, idx) => {
        const pct = Math.max(0, Math.round((f.hp / f.maxHp) * 100));
        return `<div class="clash-card ${f.hp <= 0 ? 'ko' : ''} ${idx === activeI ? 'active-fighter' : ''}">
          <img src="${img(f.img)}" alt="${esc(f.name)}">
          <div class="hp-bar"><div class="hp-fill" style="width:${pct}%"></div></div>
          <div style="font-size:11px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(f.name)}</div>
          <div class="muted" style="font-size:10px">${Math.max(0, f.hp)}/${f.maxHp} HP</div>
        </div>`;
      }).join('');
      $('#clashYouTeam').innerHTML = draw(myTeam, yi);
      $('#clashCpuTeam').innerHTML = draw(cpuTeam, ci);
    };

    let yi = 0, ci = 0;
    drawTeams(yi, ci);
    addLog('⚔️ <b>3v3 Binder Clash begins!</b>');
    await sleep(450);

    while (yi < 3 && ci < 3) {
      const yf = myTeam[yi], cf = cpuTeam[ci];
      // Your attack
      const yCrit = Math.random() < 0.22;
      const yDmg = Math.max(12, Math.round((yf.atk * (0.85 + Math.random() * 0.35) - cf.def * 0.25) * (yCrit ? 1.5 : 1)));
      cf.hp = Math.max(0, cf.hp - yDmg);
      SFX.flip();
      addLog(`<span style="color:var(--you)">${esc(yf.name)}</span> hits ${esc(cf.name)} for <b>${yDmg}</b>${yCrit ? ' 💥 CRIT!' : ''}`);
      drawTeams(yi, ci);
      await sleep(420);
      if (cf.hp <= 0) {
        addLog(`🏆 <b>${esc(cf.name)} fainted!</b>`);
        ci++;
        drawTeams(yi, ci);
        await sleep(360);
        continue;
      }
      // Rival attack
      const cCrit = Math.random() < 0.18;
      const cDmg = Math.max(10, Math.round((cf.atk * (0.82 + Math.random() * 0.34) - yf.def * 0.25) * (cCrit ? 1.45 : 1)));
      yf.hp = Math.max(0, yf.hp - cDmg);
      SFX.flip();
      addLog(`<span style="color:var(--cpu)">Rival ${esc(cf.name)}</span> strikes ${esc(yf.name)} for <b>${cDmg}</b>${cCrit ? ' 💥 CRIT!' : ''}`);
      drawTeams(yi, ci);
      await sleep(420);
      if (yf.hp <= 0) {
        addLog(`💀 <b>${esc(yf.name)} fainted!</b>`);
        yi++;
        drawTeams(yi, ci);
        await sleep(360);
      }
    }

    if (ci >= 3) {
      addBankroll(35);
      SFX.cash();
      Confetti.burst(110);
      addLog('🎉 <b style="color:var(--win)">VICTORY! You won +$35.00 Clash Prize!</b>');
      showToast('⚡ Won 3v3 Binder Clash! +$35.00', 'win');
    } else {
      addLog('<b style="color:#ff7b7b">Defeat! Grade your cards or pull stronger hits to boost your squad!</b>');
      showToast('Rival won the 3v3 Clash — try upgrading slabs!', 'info');
    }
    $('#clashStartBtn').disabled = false;
    $('#clashRematchBtn').classList.remove('hidden');
  }

  // ---------------- LIVE TRADE CENTER ----------------
  async function createTradeRoom() {
    const name = ($('#tradePlayerName').value || $('#playerName').value || '').trim() || 'Player 1';
    save('ppb_name', name);
    $('#tradeLobbyStatus').innerHTML = '<span class="spinner"></span>Creating live trade room…';
    try {
      const d = await api('/api/trades', { method: 'POST', body: JSON.stringify({ name }) });
      $('#tradeLobbyStatus').textContent = '';
      connectTradeRoom(d.code, d.playerId, d.trade);
    } catch (e) {
      $('#tradeLobbyStatus').textContent = e.message;
    }
  }

  async function joinTradeRoom(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) { $('#tradeLobbyStatus').textContent = 'Enter a Trade Code first.'; return; }
    const name = ($('#tradePlayerName').value || $('#playerName').value || '').trim() || 'Player 2';
    save('ppb_name', name);
    $('#tradeLobbyStatus').innerHTML = `<span class="spinner"></span>Joining trade ${esc(code)}…`;
    try {
      const d = await api(`/api/trades/${encodeURIComponent(code)}/join`, { method: 'POST', body: JSON.stringify({ name }) });
      $('#tradeLobbyStatus').textContent = '';
      connectTradeRoom(d.code, d.playerId, d.trade);
    } catch (e) {
      $('#tradeLobbyStatus').textContent = e.message;
    }
  }

  function connectTradeRoom(code, playerId, initial) {
    if (S.trade.es) { S.trade.es.close(); S.trade.es = null; }
    S.trade = { code, playerId, es: null, state: initial, appliedCode: '' };
    $('#tradeLobby').classList.add('hidden');
    $('#tradeRoom').classList.remove('hidden');
    $('#tradeCodeVal').textContent = code;
    const es = new EventSource(`/api/trades/${encodeURIComponent(code)}/events?playerId=${encodeURIComponent(playerId)}`);
    es.addEventListener('state', (ev) => {
      try { applyTradeState(JSON.parse(ev.data)); } catch {}
    });
    S.trade.es = es;
    applyTradeState(initial);
  }

  function leaveTradeRoom() {
    if (S.trade.es) { S.trade.es.close(); S.trade.es = null; }
    S.trade = { code: null, playerId: null, es: null, state: null, appliedCode: '' };
    $('#tradeRoom').classList.add('hidden');
    $('#tradeLobby').classList.remove('hidden');
  }

  function applyTradeState(st) {
    S.trade.state = st;
    const yi = st.youIndex;
    const oi = yi === 0 ? 1 : 0;
    const myOffer = st.offers[yi] || [];
    const oppOffer = st.offers[oi] || [];
    const myVal = myOffer.reduce((a, c) => a + (c.price || 0), 0);
    const oppVal = oppOffer.reduce((a, c) => a + (c.price || 0), 0);
    const diff = oppVal - myVal;
    const fairLabel = Math.abs(diff) <= Math.max(2, (myVal + oppVal) * 0.12)
      ? '⚖️ Fair Trade'
      : diff > 0 ? `📈 +${money(diff)} in your favor` : `📉 ${money(Math.abs(diff))} in ${st.players[oi]?.name || 'Friend'}'s favor`;

    $('#tradeFairBar').innerHTML = `
      <div><b>Fair Value Meter:</b> ${fairLabel}</div>
      <div class="muted small">You offer <b>${money(myVal)}</b> ↔ Friend offers <b style="color:var(--win)">${money(oppVal)}</b></div>`;

    const renderSide = (title, offer, locked) => `
      <div class="trade-side ${locked ? 'locked' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <b>${esc(title)}</b>
          <span class="pill ${locked ? 'live' : 'rule-pill'}">${locked ? '🔒 LOCKED' : 'Picking…'}</span>
        </div>
        <div class="trade-slots">
          ${[0, 1, 2].map((i) => {
            const c = offer[i];
            if (!c) return `<div class="trade-slot"><span class="muted small">Slot ${i + 1}</span></div>`;
            return `<div class="trade-slot filled"><img src="${img(c.img)}" alt=""><div style="font-size:10px;font-weight:800;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</div><div style="font-size:11px;color:var(--win);font-weight:900">${money(c.price)}</div></div>`;
          }).join('')}
        </div>
      </div>`;
    $('#tradeGrid').innerHTML = renderSide(`${st.players[yi]?.name || 'You'} (You)`, myOffer, st.locked[yi])
      + renderSide(st.players[oi]?.name || 'Waiting for friend…', oppOffer, st.locked[oi]);

    const lockBtn = $('#tradeLockBtn');
    if (st.status === 'completed') {
      lockBtn.disabled = true;
      lockBtn.textContent = '✅ Trade Completed!';
      if (S.trade.appliedCode !== st.code) {
        S.trade.appliedCode = st.code;
        executeLocalTradeSwap(myOffer, oppOffer);
      }
    } else {
      lockBtn.disabled = !st.players[oi];
      lockBtn.textContent = st.locked[yi] ? '🔓 Unlock Offer' : '🔒 Lock In Offer';
    }

    // Binder picker for trade offers
    const offeredIds = new Set(myOffer.map((c) => c.id));
    const binderCards = Object.values(load('ppb_binder', {})).sort((a, b) => b.price - a.price).slice(0, 60);
    $('#tradeBinderGrid').innerHTML = binderCards.map((c) => {
      const sm = slabMeta(c);
      const isIn = offeredIds.has(c.id);
      return `<div class="bcard selectable ${isIn ? 'selected' : ''}" data-trade-card="${esc(c.id)}">
        <span class="sel-check">${isIn ? '✓' : ''}</span>
        ${sm ? compactSlabHeaderHTML(sm) : ''}
        <div class="bframe"><img src="${img(c.img)}" alt="${esc(c.name)}"></div>
        <div class="meta"><span class="n">${esc(c.name)}</span><span class="p">${money(c.price)}</span></div>
      </div>`;
    }).join('');
    $('#tradeBinderGrid').querySelectorAll('[data-trade-card]').forEach((el) => {
      el.onclick = () => toggleTradeCard(el.dataset.tradeCard);
    });
  }

  async function toggleTradeCard(cardKey) {
    const st = S.trade.state;
    if (!st || st.status !== 'open') return;
    const binder = load('ppb_binder', {});
    const yi = st.youIndex;
    let next = (st.offers[yi] || []).slice();
    if (next.some((c) => c.id === cardKey)) next = next.filter((c) => c.id !== cardKey);
    else if (next.length < 3 && binder[cardKey]) next.push(binder[cardKey]);
    else if (next.length >= 3) { showToast('Max 3 cards per trade!', 'info'); return; }
    try {
      const d = await api(`/api/trades/${encodeURIComponent(S.trade.code)}/offer`, {
        method: 'POST', body: JSON.stringify({ playerId: S.trade.playerId, cards: next }),
      });
      applyTradeState(d.trade);
    } catch (e) { showToast(e.message, 'warn'); }
  }

  async function toggleTradeLock() {
    if (!S.trade.code || !S.trade.state || S.trade.state.status !== 'open') return;
    try {
      const d = await api(`/api/trades/${encodeURIComponent(S.trade.code)}/lock`, {
        method: 'POST', body: JSON.stringify({ playerId: S.trade.playerId }),
      });
      applyTradeState(d.trade);
    } catch (e) { showToast(e.message, 'warn'); }
  }

  function executeLocalTradeSwap(sentCards, receivedCards) {
    const binder = load('ppb_binder', {});
    for (const c of sentCards) {
      const e = binder[c.id];
      if (!e) continue;
      if (e.qty > 1) { e.qty--; S.dirtyBinder.add(c.id); }
      else { delete binder[c.id]; S.dirtyBinder.delete(c.id); S.deletedBinder.add(c.id); }
    }
    for (const c of receivedCards) {
      const k = c.id || (c.cardId + '-tr');
      const e = binder[k] || { ...c, id: k, qty: 0 };
      e.qty++; e.last = Date.now();
      binder[k] = e;
      S.dirtyBinder.add(k); S.deletedBinder.delete(k);
    }
    save('ppb_binder', binder);
    updateBinderBadge();
    recordNetWorthPoint();
    scheduleCloudSync();
    SFX.cash();
    Confetti.burst(110);
    showToast(`🤝 Trade complete! Received ${receivedCards.length} card(s) into your Binder!`, 'win');
  }

  // ---------------- SHAREABLE FLEX CARD (PNG) ----------------
  function openFlexCardModal() {
    const canvas = $('#flexCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#121836'); grad.addColorStop(0.5, '#1d1545'); grad.addColorStop(1, '#090c18');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = '#ffcb05'; ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, W - 28, H - 28);

    const name = ($('#playerName')?.value || '').trim() || window.PokeCloud?.getUser()?.displayName || 'PokéPack Trainer';
    const st = loadStats();
    const nw = getBankroll() + binderValue();
    const badges = getBadges().length;
    ctx.fillStyle = '#ffcb05'; ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.fillText('POKÉPACK BATTLES · TRAINER FLEX CARD', 42, 68);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText(name, 42, 114);
    ctx.fillStyle = '#32dc86'; ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText(`Net Worth: ${money(nw)}   ·   Record: ${st.wins}W-${st.losses}L   ·   Badges: ${badges}`, 42, 154);

    if (st.bestPull) {
      ctx.fillStyle = '#98a4cc'; ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillText(`⭐ Biggest Pull: ${st.bestPull.name} (${st.bestPull.set || ''}) — ${money(st.bestPull.price)}`, 42, 192);
    }

    const binder = load('ppb_binder', {});
    const showcase = getShowcaseIds().map((id) => binder[id]).filter(Boolean);
    const top3 = showcase.length ? showcase : Object.values(binder).sort((a, b) => b.price - a.price).slice(0, 3);
    ctx.fillStyle = '#ffcb05'; ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText('TOP 3 SHOWCASE CARDS', 42, 234);

    top3.forEach((c, idx) => {
      const x = 42 + idx * 276, y = 250;
      ctx.fillStyle = 'rgba(20,26,52,0.92)';
      ctx.fillRect(x, y, 256, 215);
      ctx.strokeStyle = c.grade ? '#ffd84a' : '#3a4688'; ctx.lineWidth = 2;
      ctx.strokeRect(x, y, 256, 215);
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 17px system-ui, sans-serif';
      ctx.fillText(String(c.name || '').slice(0, 22), x + 14, y + 36);
      ctx.fillStyle = '#98a4cc'; ctx.font = '14px system-ui, sans-serif';
      ctx.fillText(String(c.set || '').slice(0, 26), x + 14, y + 62);
      const sm = slabMeta(c);
      if (sm) {
        ctx.fillStyle = '#ffcb05'; ctx.font = 'bold 15px system-ui, sans-serif';
        ctx.fillText(`🏆 ${sm.short}`, x + 14, y + 94);
      }
      ctx.fillStyle = '#32dc86'; ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText(money(c.price), x + 14, y + 188);
    });

    ctx.fillStyle = '#98a4cc'; ctx.font = '14px system-ui, sans-serif';
    ctx.fillText('pokepack-battles.cloud.run', W - 220, H - 28);
    $('#flexModal').classList.remove('hidden');
  }

  // ---------------- Higher or Lower TCGplayer Price Guess (Free Cash Mini-Game!) ----------------
  const GUESS_STATE = { pool: [], loading: false, pair: null, answered: false, streak: 0, earned: 0 };

  function loadGuessStats() {
    return load('ppb_guess_stats', { best: 0, totalEarned: 0, right: 0, total: 0 });
  }

  function renderGuessHud() {
    const gs = loadGuessStats();
    const s = GUESS_STATE.streak;
    if ($('#guessStreak')) $('#guessStreak').textContent = s > 0 ? `🔥 ${s}` : '0';
    if ($('#guessBest')) $('#guessBest').textContent = String(gs.best || 0);
    if ($('#guessEarned')) $('#guessEarned').textContent = money(GUESS_STATE.earned);
    const mod = s % 10;
    const nextTxt = mod < 5 ? `${Math.floor(s / 10) * 10 + 5}W (+$25)` : `${Math.floor(s / 10) * 10 + 10}W (+$60)`;
    if ($('#guessNextBonus')) $('#guessNextBonus').textContent = nextTxt;
  }

  async function initPriceGuess() {
    renderGuessHud();
    if (GUESS_STATE.pair && !GUESS_STATE.answered) return;
    if (!GUESS_STATE.pool.length && !GUESS_STATE.loading) {
      GUESS_STATE.loading = true;
      $('#guessStage').innerHTML = '<div class="empty"><span class="spinner"></span>Shuffling real TCGplayer cards…</div>';
      try {
        const candidateIds = ['sv3pt5', 'sv8pt5', 'sv8', 'sv10', 'swsh7', 'me1', 'me55', 'base1']
          .filter((id) => S.sets.some((s) => s.id === id));
        const toLoad = candidateIds.length ? candidateIds.slice(0, 6) : S.sets.slice(0, 3).map((s) => s.id);
        const preps = await Promise.all(toLoad.map((id) => getPreparedSet(id).catch(() => null)));
        const pool = [];
        for (const prep of preps) {
          if (!prep) continue;
          for (const c of prep.cards) {
            if (!c.images?.small || !(c.pN >= 0.4)) continue;
            if (!c.pNInfo?.source?.startsWith('TCGplayer')) continue;
            pool.push({
              id: c.id,
              name: c.name,
              number: c.number,
              rarity: c.displayRarity || c.rarity || '',
              tier: c.tier,
              setName: prep.set.name,
              price: c.pN,
              img: c.images.small,
              large: c.images.large || c.images.small,
              tcgUrl: c.tcgUrl,
            });
          }
        }
        GUESS_STATE.pool = pool;
      } finally {
        GUESS_STATE.loading = false;
      }
    }
    if (GUESS_STATE.pool.length < 2) {
      $('#guessStage').innerHTML = '<div class="empty">Still loading card sets — pick any set on Pack Battle and try again!</div>';
      return;
    }
    nextGuessPair();
  }

  function nextGuessPair() {
    const pool = GUESS_STATE.pool;
    if (pool.length < 2) return;
    // Prefer interesting, memorable matchups ($2+ cards mixed with chases & surprises)
    const spicy = pool.filter((c) => c.price >= 2.5);
    const pickFrom = (arr) => arr[Math.floor(Math.random() * arr.length)];
    let a = null, b = null;
    for (let tries = 0; tries < 40; tries++) {
      const ca = spicy.length >= 10 && Math.random() < 0.78 ? pickFrom(spicy) : pickFrom(pool);
      const cb = spicy.length >= 10 && Math.random() < 0.78 ? pickFrom(spicy) : pickFrom(pool);
      if (!ca || !cb || ca.id === cb.id) continue;
      const hi = Math.max(ca.price, cb.price), lo = Math.min(ca.price, cb.price);
      // Keep prices clearly distinguishable (at least 25% apart and $0.50+ difference)
      // and avoid boring $0.50 vs $2000 blowouts every single turn (cap ratio most of the time)
      const ratio = hi / Math.max(0.01, lo);
      if (hi - lo >= 0.5 && ratio >= 1.25 && (ratio <= 14 || tries > 20)) {
        a = ca; b = cb; break;
      }
    }
    if (!a || !b) { a = pool[0]; b = pool[1]; }
    GUESS_STATE.pair = [a, b];
    GUESS_STATE.answered = false;
    $('#guessBanner')?.classList.add('hidden');
    $('#guessNextBtn')?.classList.add('hidden');
    renderGuessPair();
  }

  function renderGuessPair(pickedIdx = null) {
    const pair = GUESS_STATE.pair;
    if (!pair) return;
    const revealed = GUESS_STATE.answered;
    const winIdx = pair[0].price >= pair[1].price ? 0 : 1;
    const cardBlock = (c, idx) => {
      const hc = holoTierClass(c.price, c.tier);
      let stateCls = '';
      if (revealed) {
        if (idx === winIdx) stateCls = 'g-win';
        else if (idx === pickedIdx) stateCls = 'g-wrong';
        else stateCls = 'g-dim';
      }
      return `<button type="button" class="guess-card ${stateCls}" data-gidx="${idx}" ${revealed ? 'disabled' : ''}>
        <div class="guess-img-wrap ${hc ? 'foil-tilt ' + hc : ''}">
          <img src="${img(c.large || c.img)}" alt="${esc(c.name)}" />
        </div>
        <div class="guess-meta">
          <div class="gm-name">${esc(c.name)} <span class="muted">#${esc(c.number)}</span></div>
          <div class="gm-sub">${esc(c.setName)} · ${esc(c.rarity)}</div>
          <div class="gm-price ${revealed ? 'show' : ''}">${revealed ? `${money(c.price)}${idx === winIdx ? ' 👑 HIGHER' : ''}` : 'Tap if HIGHER ↑'}</div>
        </div>
      </button>`;
    };
    $('#guessStage').innerHTML = `${cardBlock(pair[0], 0)}<div class="guess-vs">VS</div>${cardBlock(pair[1], 1)}`;
    if (!revealed) {
      $('#guessStage').querySelectorAll('[data-gidx]').forEach((btn) => {
        btn.onclick = () => pickGuessCard(+btn.dataset.gidx);
      });
    }
  }

  function pickGuessCard(idx) {
    if (GUESS_STATE.answered || !GUESS_STATE.pair) return;
    GUESS_STATE.answered = true;
    const [a, b] = GUESS_STATE.pair;
    const winIdx = a.price >= b.price ? 0 : 1;
    const correct = idx === winIdx;
    const gs = loadGuessStats();
    gs.total = (gs.total || 0) + 1;
    const banner = $('#guessBanner');
    if (correct) {
      gs.right = (gs.right || 0) + 1;
      GUESS_STATE.streak++;
      if (GUESS_STATE.streak > (gs.best || 0)) gs.best = GUESS_STATE.streak;
      let payout = 6;
      let milestoneTxt = '';
      if (GUESS_STATE.streak % 10 === 0) {
        payout += 60;
        milestoneTxt = ` 🏆 ${GUESS_STATE.streak}-STREAK MEGA BONUS (+$60.00)!!`;
        Confetti.burst(130);
        unlockAchievement('appraiser_10');
      } else if (GUESS_STATE.streak % 5 === 0) {
        payout += 25;
        milestoneTxt = ` 🔥 ${GUESS_STATE.streak}-STREAK BONUS (+$25.00)!`;
        Confetti.burst(80);
        unlockAchievement('appraiser_5');
      }
      GUESS_STATE.earned += payout;
      gs.totalEarned = +((gs.totalEarned || 0) + payout).toFixed(2);
      addBankroll(payout);
      SFX.cash();
      if (banner) {
        banner.className = 'guess-banner win';
        banner.textContent = `✅ Spot on! Earned +${money(payout)}!${milestoneTxt}`;
      }
    } else {
      const lostStreak = GUESS_STATE.streak;
      GUESS_STATE.streak = 0;
      SFX.flip();
      if (banner) {
        banner.className = 'guess-banner lose';
        banner.textContent = `❌ ${GUESS_STATE.pair[winIdx].name} (${money(GUESS_STATE.pair[winIdx].price)}) was higher!${lostStreak >= 2 ? ` Streak of ${lostStreak} ended.` : ''}`;
      }
    }
    save('ppb_guess_stats', gs);
    renderGuessHud();
    renderGuessPair(idx);
    $('#guessNextBtn')?.classList.remove('hidden');
  }

  // ---------------- FAMILY PACK-OFF PARTY MODE (2-8 PLAYERS) ----------------
  function closePartyEvents() {
    if (S.party.es) { try { S.party.es.close(); } catch {} S.party.es = null; }
  }

  function connectPartyEvents(code, playerId) {
    closePartyEvents();
    const es = new EventSource(`/api/party/${encodeURIComponent(code)}/events?playerId=${encodeURIComponent(playerId)}`);
    S.party.es = es;
    es.addEventListener('state', (ev) => {
      try { applyPartyState(JSON.parse(ev.data)); } catch {}
    });
    es.onerror = () => {
      // Browser auto-reconnects EventSource
    };
  }

  function renderPartyView() {
    const p = S.party.state;
    const inRoom = !!p;
    $('#partySetup')?.classList.toggle('hidden', inRoom);
    $('#partyRoom')?.classList.toggle('hidden', !inRoom);
    if (!inRoom) {
      if ($('#partyPlayerName') && !$('#partyPlayerName').value) {
        $('#partyPlayerName').value = load('ppb_name', '');
      }
      return;
    }

    if ($('#partyCodeVal')) $('#partyCodeVal').textContent = p.code;
    const isBankroll = p.stakes === 'bankroll';
    const roundCost = +(p.packs * (p.packCost || 5)).toFixed(2);
    const metaEl = $('#partyMeta');
    if (metaEl) {
      const statusLabel = p.status === 'lobby'
        ? `Waiting in lobby (${p.standings.length}/8 players joined)`
        : p.status === 'finished'
          ? `🏆 Round #${p.roundId} Complete!`
          : `🔥 Round #${p.roundId} LIVE — Rip your ${p.packs} pack${p.packs > 1 ? 's' : ''}!`;
      metaEl.innerHTML = `<b>${esc(p.setName)}</b> · ${p.packs} pack${p.packs > 1 ? 's' : ''} each · ${isBankroll ? `Bankroll (${money(roundCost)}/round — keep pulls!)` : 'Free Play (Party Fun)'} · <span>${statusLabel}</span>`;
    }

    $('#partyStartBtn')?.classList.toggle('hidden', !(p.isHost && p.status === 'lobby'));
    $('#partyRematchBtn')?.classList.toggle('hidden', !(p.isHost && p.status === 'finished'));

    const podiumEl = $('#partyPodium');
    if (podiumEl) {
      const medals = ['🥇', '🥈', '🥉'];
      podiumEl.innerHTML = p.standings.map((pl, rank) => {
        const isMe = pl.idx === p.youIndex;
        const bestHtml = pl.best
          ? `<div class="pr-best">${pl.best.img ? `<img src="${img(pl.best.img)}" alt="${esc(pl.best.name)}">` : ''}<span>${esc(pl.best.name)} (${money(pl.best.price)})</span></div>`
          : `<span class="pr-best muted small">${p.status === 'lobby' ? (pl.isHost ? 'Host · Ready' : 'Ready') : 'Waiting to rip…'}</span>`;
        return `<div class="party-row ${isMe ? 'me' : ''} ${rank === 0 && p.status !== 'lobby' ? 'lead' : ''}">
          <div class="pr-rank">${rank < 3 ? medals[rank] : '#' + (rank + 1)}</div>
          <div class="pr-who">
            <div class="pr-name">${esc(pl.name)}${isMe ? ' <span class="muted small">(You)</span>' : ''}${pl.isHost ? ' 👑' : ''}</div>
            <div class="muted small">${p.status === 'lobby' ? 'In Party Lobby' : `${pl.opened} / ${p.packs} packs opened${pl.done ? ' ✓' : ''}`}</div>
          </div>
          ${bestHtml}
          <div class="pr-val">${money(pl.total)}</div>
        </div>`;
      }).join('');
    }

    const ripWrap = $('#partyRipWrap');
    const canRip = p.status !== 'lobby' && Array.isArray(p.myPacks);
    ripWrap?.classList.toggle('hidden', !canRip);
    if (canRip) {
      const left = Math.max(0, p.packs - p.myOpened);
      if ($('#partyPackLabel')) {
        $('#partyPackLabel').textContent = left > 0
          ? `Pack ${p.myOpened + 1} of ${p.packs} (${left} left)`
          : `All ${p.packs} packs opened!`;
      }
      const ripBtn = $('#partyRipBtn');
      const ripAllBtn = $('#partyRipAllBtn');
      if (ripBtn) { ripBtn.disabled = left <= 0; ripBtn.classList.toggle('hidden', left <= 0); }
      if (ripAllBtn) { ripAllBtn.disabled = left <= 0; ripAllBtn.classList.toggle('hidden', left <= 1); }

      const cardsEl = $('#partyCards');
      if (cardsEl) {
        if (p.myOpened > 0) {
          const latestPack = p.myPacks[p.myOpened - 1] || [];
          cardsEl.innerHTML = latestPack.map((c, i) => cardHTML({ ...c, flipped: true }, i)).join('');
          cardsEl.querySelectorAll('.inspect-btn').forEach((btn) => {
            btn.onclick = () => { const c = latestPack[+btn.dataset.inspect]; if (c) openZoomPull(c, p.setName); };
          });
        } else {
          cardsEl.innerHTML = '<div class="empty">Tap <b>Rip Next Pack!</b> to crack your first pack and climb the live family podium!</div>';
        }
      }
    }
  }

  function applyPartyState(party) {
    const prev = S.party.state;
    S.party.state = party;
    // Reset local charge/binder tracking when a new rematch round begins
    if (prev && party.roundId !== prev.roundId) {
      S.party.chargedRound = 0;
      S.party.addedPacks.clear();
    }
    if (prev && prev.status !== 'finished' && party.status === 'finished') {
      const winner = party.standings[0];
      if (winner) {
        if (winner.idx === party.youIndex) {
          Confetti.burst(120);
          SFX.cash();
          showToast(`🏆 YOU WON THE FAMILY PACK-OFF with ${money(winner.total)}!`, 'win');
        } else {
          showToast(`🏆 ${winner.name} won the Family Pack-Off with ${money(winner.total)}!`, 'info');
        }
      }
    }
    renderPartyView();
  }

  async function createPartyRoom() {
    const name = ($('#partyPlayerName')?.value || '').trim() || load('ppb_name', 'Host') || 'Host';
    save('ppb_name', name);
    const setId = $('#partySetSelect')?.value || S.set?.id || 'sv3pt5';
    const packs = S.party.cfgPacks || 3;
    const stakes = S.party.cfgStakes || 'free';
    const btn = $('#createPartyBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Creating Party…'; }
    if ($('#partyStatus')) $('#partyStatus').textContent = '';
    try {
      const d = await api('/api/party', { method: 'POST', body: JSON.stringify({ name, setId, packs, stakes }) });
      S.party.code = d.code;
      S.party.playerId = d.playerId;
      S.party.chargedRound = 0;
      S.party.addedPacks.clear();
      applyPartyState(d.party);
      connectPartyEvents(d.code, d.playerId);
      showToast(`🛋️ Party ${d.code} created! Share the code with family!`, 'win');
    } catch (e) {
      if ($('#partyStatus')) $('#partyStatus').textContent = e.message;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🛋️ Create Family Party Room'; }
    }
  }

  async function joinPartyRoom(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) { if ($('#partyStatus')) $('#partyStatus').textContent = 'Enter a Party Code to join.'; return; }
    const name = ($('#partyPlayerName')?.value || '').trim() || load('ppb_name', '') || 'Family Player';
    save('ppb_name', name);
    if ($('#partyStatus')) $('#partyStatus').textContent = 'Joining party…';
    try {
      const d = await api(`/api/party/${encodeURIComponent(code)}/join`, { method: 'POST', body: JSON.stringify({ name }) });
      S.party.code = d.code;
      S.party.playerId = d.playerId;
      S.party.chargedRound = 0;
      S.party.addedPacks.clear();
      if ($('#partyStatus')) $('#partyStatus').textContent = '';
      applyPartyState(d.party);
      connectPartyEvents(d.code, d.playerId);
      showToast(`🛋️ Joined Family Party ${d.code}!`, 'win');
    } catch (e) {
      if ($('#partyStatus')) $('#partyStatus').textContent = e.message;
    }
  }

  async function startPartyRound(isRematch = false) {
    if (!S.party.code || !S.party.playerId) return;
    const btn = isRematch ? $('#partyRematchBtn') : $('#partyStartBtn');
    if (btn) btn.disabled = true;
    try {
      const ep = isRematch ? 'rematch' : 'start';
      const d = await api(`/api/party/${encodeURIComponent(S.party.code)}/${ep}`, {
        method: 'POST',
        body: JSON.stringify({ playerId: S.party.playerId }),
      });
      applyPartyState(d.party);
      SFX.rip();
    } catch (e) {
      showToast(e.message, 'warn');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function partyRipPacks(count = 1) {
    const p = S.party.state;
    if (!p || p.status !== 'playing' || !Array.isArray(p.myPacks)) return;
    const isBankroll = p.stakes === 'bankroll';
    const roundCost = +(p.packs * (p.packCost || 5)).toFixed(2);
    if (isBankroll && S.party.chargedRound !== p.roundId) {
      if (getBankroll() < roundCost) {
        showToast(`Need ${money(roundCost)} bankroll to rip this Bankroll party round!`, 'warn');
        return;
      }
      addBankroll(-roundCost);
      S.party.chargedRound = p.roundId;
    }
    const targetOpened = Math.min(p.packs, p.myOpened + count);
    if (targetOpened <= p.myOpened) return;
    SFX.rip();
    // Add newly opened packs to Binder ONLY in bankroll stakes!
    if (isBankroll) {
      for (let i = p.myOpened; i < targetOpened; i++) {
        const key = `${p.roundId}-${i}`;
        if (!S.party.addedPacks.has(key) && p.myPacks[i]) {
          S.party.addedPacks.add(key);
          addToBinder(p.myPacks[i], p.setName);
          recordQuest('packs', 1);
        }
      }
      scheduleCloudSync();
    }
    try {
      const d = await api(`/api/party/${encodeURIComponent(S.party.code)}/progress`, {
        method: 'POST',
        body: JSON.stringify({ playerId: S.party.playerId, opened: targetOpened }),
      });
      applyPartyState(d.party);
      const latest = d.party.myPacks?.[targetOpened - 1] || [];
      const top = latest.reduce((a, c) => (c.price > (a?.price || 0) ? c : a), null);
      if (top && (top.price >= 25 || top.tier === 'special')) {
        Confetti.burst(80);
        SFX.hit(top.tier, top.price);
      }
    } catch (e) {
      showToast(e.message, 'warn');
    }
  }

  function leavePartyRoom() {
    closePartyEvents();
    S.party.code = null;
    S.party.playerId = null;
    S.party.state = null;
    S.party.chargedRound = 0;
    S.party.addedPacks.clear();
    renderPartyView();
  }

  function setBattleSubUI(sub) {
    S.battleSub = sub;
    $('#battleSubPick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bs === sub));
    const inPacks = sub === 'packs';
    $('#setup').classList.toggle('hidden', !inPacks || !!S.battle || !!S.net.room);
    $('#lobby').classList.toggle('hidden', !inPacks || !S.net.room || S.net.room.status !== 'lobby');
    $('#arena').classList.toggle('hidden', !inPacks || (!S.battle && (!S.net.room || S.net.room.status === 'lobby')));
    $('#clashPanel')?.classList.toggle('hidden', sub !== 'clash');
    $('#tradePanel')?.classList.toggle('hidden', sub !== 'trade');
    $('#guessPanel')?.classList.toggle('hidden', sub !== 'guess');
    $('#partyPanel')?.classList.toggle('hidden', sub !== 'party');
    if (sub === 'clash') renderClashView();
    if (sub === 'guess') initPriceGuess();
    if (sub === 'party') renderPartyView();
  }

  // ---------------- Interactive 3D Slab Turning & Calm Foil Tilt ----------------
  function setupFoilTilt() {
    let hoverEl = null;
    let drag = null; // { el, pointerId, startX, startY, w, h }

    const applyTilt = (el, rx, ry, mx, my) => {
      el.style.setProperty('--rx', rx.toFixed(1) + 'deg');
      el.style.setProperty('--ry', ry.toFixed(1) + 'deg');
      el.style.setProperty('--mx', mx.toFixed(1) + '%');
      el.style.setProperty('--my', my.toFixed(1) + '%');
    };

    const resetTilt = (el) => {
      if (!el) return;
      el.classList.remove('tilting', 'dragging-tilt');
      el.style.removeProperty('--rx');
      el.style.removeProperty('--ry');
    };

    // Touch & mouse drag-to-turn specifically for inspectable Slabs & Zoomed Cards
    document.addEventListener('pointerdown', (e) => {
      const slab = e.target?.closest?.('.zoom-flip-stage') || e.target?.closest?.('.real-slab, .raw-zoom-card');
      if (!slab) return;
      if (e.button && e.button !== 0) return;
      e.preventDefault();
      const r = slab.getBoundingClientRect();
      drag = { el: slab, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, w: Math.max(160, r.width), h: Math.max(220, r.height) };
      slab.classList.add('tilting', 'dragging-tilt');
      try { slab.setPointerCapture(e.pointerId); } catch {}
    });

    document.addEventListener('pointermove', (e) => {
      if (drag) {
        const dx = (e.clientX - drag.startX) / (drag.w * 0.55);
        const dy = (e.clientY - drag.startY) / (drag.h * 0.55);
        const ry = Math.max(-32, Math.min(32, dx * 32));
        const rx = Math.max(-24, Math.min(24, -dy * 24));
        const mx = Math.max(0, Math.min(100, 50 + dx * 45));
        const my = Math.max(0, Math.min(100, 50 + dy * 45));
        applyTilt(drag.el, rx, ry, mx, my);
        return;
      }

      // Never trigger hover tilt while scrolling with a finger on mobile/tablet!
      if (e.pointerType !== 'mouse') return;

      const el = e.target?.closest?.('.foil-tilt');
      if (hoverEl && hoverEl !== el) {
        resetTilt(hoverEl);
        hoverEl = null;
      }
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const py = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      const isSlab = el.classList.contains('zoom-flip-stage') || el.classList.contains('real-slab') || el.classList.contains('raw-zoom-card');
      const maxAngle = isSlab ? 26 : 11;
      applyTilt(el, (0.5 - py) * maxAngle, (px - 0.5) * maxAngle, px * 100, py * 100);
      el.classList.add('tilting');
      hoverEl = el;
    });

    const endDrag = () => {
      if (!drag) return;
      const el = drag.el;
      try { el.releasePointerCapture(drag.pointerId); } catch {}
      drag = null;
      resetTilt(el);
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    document.addEventListener('pointerout', (e) => {
      if (drag) return;
      if (hoverEl && !hoverEl.contains(e.relatedTarget)) {
        resetTilt(hoverEl);
        hoverEl = null;
      }
    });

    // 📱 Mobile Gyroscope 3D Foil & Slab Tilt
    let gyroOn = false;
    let baseBeta = null;
    let baseGamma = null;
    const onOrientation = (e) => {
      if (!gyroOn || drag) return;
      const modal = $('#zoomModal');
      if (!modal || modal.classList.contains('hidden')) return;
      const target = modal.querySelector('#zoomSlabWrap .zoom-flip-stage, #zoomSlabWrap .real-slab, #zoomSlabWrap .raw-zoom-card');
      if (!target) return;
      const b = Number(e.beta);
      const g = Number(e.gamma);
      if (!Number.isFinite(b) || !Number.isFinite(g)) return;
      if (baseBeta === null) { baseBeta = b; baseGamma = g; }
      const db = Math.max(-28, Math.min(28, b - baseBeta));
      const dg = Math.max(-28, Math.min(28, g - baseGamma));
      const ry = Math.max(-24, Math.min(24, dg * 0.9));
      const rx = Math.max(-20, Math.min(20, -db * 0.75));
      const mx = Math.max(0, Math.min(100, 50 + (dg / 28) * 45));
      const my = Math.max(0, Math.min(100, 50 + (db / 28) * 45));
      target.classList.add('tilting');
      applyTilt(target, rx, ry, mx, my);
    };
    const gyroBtn = $('#zoomGyroBtn');
    if (gyroBtn) {
      gyroBtn.addEventListener('click', async () => {
        if (gyroOn) {
          gyroOn = false;
          baseBeta = null; baseGamma = null;
          window.removeEventListener('deviceorientation', onOrientation);
          const target = $('#zoomSlabWrap')?.querySelector('.zoom-flip-stage, .real-slab, .raw-zoom-card');
          resetTilt(target);
          gyroBtn.textContent = '📱 Gyro Tilt: Off';
          gyroBtn.classList.remove('on');
          return;
        }
        try {
          if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
            const perm = await DeviceOrientationEvent.requestPermission();
            if (perm !== 'granted') {
              showToast('Motion permission denied — drag card to tilt in 3D!', 'info');
              return;
            }
          }
          gyroOn = true;
          baseBeta = null; baseGamma = null;
          window.addEventListener('deviceorientation', onOrientation);
          gyroBtn.textContent = '📱 Gyro Tilt: On';
          gyroBtn.classList.add('on');
          showToast('📱 Tilt your phone to shimmer the holo foil!', 'info');
        } catch {
          showToast('Gyro tilt not available on this browser — drag to tilt!', 'info');
        }
      });
    }
  }

  // ---------------- tabs & wiring ----------------
  function syncArenaBodyClass() {
    const inArena = $('#view-battle')?.classList.contains('active') && !$('#arena')?.classList.contains('hidden');
    document.body.classList.toggle('in-arena', !!inArena);
  }
  function setRanksSubTab(sub = 'ranks') {
    const isStats = sub === 'stats';
    $('#ranksSubPick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.rs === sub));
    $('#ranksPanel')?.classList.toggle('hidden', isStats);
    $('#view-stats')?.classList.toggle('hidden', !isStats);
    if (isStats) renderStats();
    else renderLeaderboardView();
  }
  function switchTab(view) {
    S.modes.hunting = false;
    if (view !== 'modes') stopAuctionTimer();
    const targetView = view === 'stats' ? 'leaderboard' : view;
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.view === targetView));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + targetView));
    if (targetView === 'modes') initModesView();
    if (targetView === 'binder') renderBinder();
    if (targetView === 'ladder') renderLadder();
    if (targetView === 'leaderboard') setRanksSubTab(view === 'stats' ? 'stats' : (S.ranksSub || 'ranks'));
    syncArenaBodyClass();
  }

  function seg(id, attr, onPick) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      e.preventDefault();
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      onPick(b.dataset[attr]);
    });
  }

  function setModeUI(mode) {
    S.cfg.mode = mode;
    $('#modePick').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    $('#friendPanel').classList.toggle('hidden', mode !== 'friend');
    $('#cpuControls').classList.toggle('hidden', mode === 'friend');
    $('#startBtn').textContent = mode === 'friend' ? 'Create Friend Room' : '⚔️ Start Battle';
    updateCostReadout();
  }

  function init() {
    S.fastRip = !!load('ppb_fast_rip', 0);
    $('#soundToggle').textContent = SFX.isOn() ? '🔊' : '🔇';
    $('#soundToggle').onclick = () => { $('#soundToggle').textContent = SFX.toggle() ? '🔊' : '🔇'; };
    $('#playerName').value = load('ppb_name', '');
    $('#stipendBtn').onclick = () => {
      if (getBankroll() >= 5 || Object.keys(load('ppb_binder', {})).length > 0) {
        showToast('PokéMart Shift is only available when you are under $5 with an empty Binder!', 'info');
        renderBankroll();
        return;
      }
      const last = Number(load('ppb_bailout_ts', 0)) || 0;
      const waitMs = 3600000 - (Date.now() - last);
      if (waitMs > 0) {
        const mins = Math.ceil(waitMs / 60000);
        showToast(`Next PokéMart Shift available in ${mins} min!`, 'info');
        return;
      }
      save('ppb_bailout_ts', Date.now());
      addBankroll(25);
      SFX.cash();
      showToast('💼 PokéMart Shift complete! Earned +$25.00 — go rip a comeback pack!', 'win');
      renderLadder();
    };
    $('#signInBtn').onclick = doSignIn;
    $('#lbSignInBtn').onclick = doSignIn;
    $('#authBannerClose').onclick = () => $('#authBanner').classList.add('hidden');
    renderBankroll();
    updateBinderBadge();
    updateSealedBadges();
    updateVendorBadge();
    updateDailyDot();
    if ($('#arena') && typeof MutationObserver !== 'undefined') {
      new MutationObserver(syncArenaBodyClass).observe($('#arena'), { attributes: true, attributeFilter: ['class'] });
    }
    $('#dailyBtn').onclick = openDailyModal;
    $('#dailyCloseBtn').onclick = () => $('#dailyModal').classList.add('hidden');
    $('#dailyModal').addEventListener('click', (e) => { if (e.target === $('#dailyModal')) $('#dailyModal').classList.add('hidden'); });
    $('#oddsBtn').onclick = () => openOddsModal(S.prep);
    $('#modeOddsBtn').onclick = () => openOddsModal(S.modes.prep);
    $('#oddsCloseBtn').onclick = () => $('#oddsModal').classList.add('hidden');
    $('#oddsModal').addEventListener('click', (e) => { if (e.target === $('#oddsModal')) $('#oddsModal').classList.add('hidden'); });
    seg('#ladderSubPick', 'ls', (ls) => { S.ladderSub = ls; renderLadder(); });
    seg('#ranksSubPick', 'rs', (rs) => { S.ranksSub = rs; setRanksSubTab(rs); });
    seg('#cupRulePick', 'cr', (cr) => { S.cupRule = cr; });
    $('#sealedViewInBinderBtn')?.addEventListener('click', () => {
      S.binderFilter = 'sealed';
      S.binderShelfMode = false;
      $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'sealed'));
      switchTab('binder');
    });

    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.view)));
    seg('#modePick', 'm', setModeUI);
    seg('#rulePick', 'r', (r) => { S.cfg.rule = r; updateBattleRulesSummary(); });
    seg('#wagerPick', 'w', (w) => { S.cfg.wager = +w; });
    seg('#stakesPick', 'k', (k) => { S.cfg.stakes = k; updateCostReadout(); });
    seg('#packCount', 'n', (n) => { S.cfg.packs = +n; updateCostReadout(); });
    seg('#flipMode', 'f', (f) => { S.cfg.flipMode = f; $('#speedField').style.opacity = f === 'auto' ? '1' : '.55'; updateBattleRulesSummary(); });
    seg('#speed', 's', (s) => { S.cfg.speed = s; });
    seg('#lbMetric', 'k', (k) => { S.lbMetric = k; renderLeaderboardView(); });
    $('#speedField').style.opacity = '.55';
    updateBattleRulesSummary();
    $('#battleRulesToggle')?.addEventListener('click', () => {
      const adv = $('#battleAdvancedRules');
      const btn = $('#battleRulesToggle');
      if (!adv || !btn) return;
      const open = adv.classList.toggle('open');
      btn.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    // Packs, Bundles, Booster Box & Chase Hunt wiring
    seg('#subModePick', 'sm', (sm) => { S.modes.sub = sm; S.modes.hunting = false; renderModesUI(); });
    seg('#modeStakesPick', 'mk', (mk) => { S.modes.stakes = mk; renderModesUI(); });
    $('#modeSetSelect').addEventListener('change', initModesView);
    $('#huntTargetSelect').addEventListener('change', resetHuntState);
    $('#buySinglePackBtn')?.addEventListener('click', startSinglePack);
    $('#buyBoxBtn').addEventListener('click', () => startBoosterBox('box'));
    $('#buyBundleBtn')?.addEventListener('click', () => startBoosterBox('bundle'));
    $('#boxRip1Btn').addEventListener('click', () => ripBoxPacks(1, { tactile: true }));
    $('#boxRip6Btn').addEventListener('click', () => ripBoxPacks(6, { tactile: false }));
    $('#boxRipAllBtn').addEventListener('click', () => ripBoxPacks(36, { tactile: false }));
    $('#boxRipWrapperBtn')?.addEventListener('click', tearBoxPackWrapper);
    $('#boxFlipNextBtn')?.addEventListener('click', boxFlipNext);
    $('#boxFlipAllBtn')?.addEventListener('click', boxFlipRemaining);
    $('#boxFastRipBtn')?.addEventListener('click', toggleFastRipMode);
    $('#boxFastRipTopBtn')?.addEventListener('click', toggleFastRipMode);
    $('#boxStackModeBtn')?.addEventListener('click', () => {
      S.stackMode = !S.stackMode;
      syncAllStackModeButtons();
      syncStackClasses();
      syncBoxStackClasses();
      updateBoxRipHeader();
    });
    $('#boxNextPackBtn')?.addEventListener('click', () => {
      const ar = S.modes.activeRip;
      if (ar?.fromBox && S.modes.box && S.modes.box.opened < (S.modes.box.totalPacks || 36)) {
        ripBoxPacks(1, { tactile: true });
      } else {
        startSinglePack();
      }
    });
    $('#huntRip1Btn').addEventListener('click', () => ripHuntPacks(1));
    $('#huntRip5Btn').addEventListener('click', () => ripHuntPacks(5));
    $('#huntRip10Btn').addEventListener('click', () => ripHuntPacks(10));
    $('#huntAutoBtn').addEventListener('click', toggleAutoHunt);
    $('#huntResetBtn').addEventListener('click', resetHuntState);

    $('#setSelect').addEventListener('change', (e) => selectSet(e.target.value));
    $('#chasesToggleBtn').addEventListener('click', () => { S.chasesExpanded = !S.chasesExpanded; renderBattleChases(); });
    $('#modeChasesToggleBtn').addEventListener('click', () => { S.modeChasesExpanded = !S.modeChasesExpanded; renderModeChases(); });
    $('#startBtn').addEventListener('click', () => {
      if (S.cfg.mode === 'friend') createFriendRoom();
      else startCustomSoloBattle();
    });
    $('#joinRoomBtn').addEventListener('click', () => joinFriendRoom($('#joinCodeInput').value));
    $('#joinCodeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinFriendRoom($('#joinCodeInput').value); });

    // Lobby & Ante Modal
    $('#anteCloseBtn').addEventListener('click', () => $('#anteModal').classList.add('hidden'));
    $('#anteClearBtn').addEventListener('click', () => setRoomAnte(null));
    $('#copyLinkBtn').addEventListener('click', async () => {
      const link = `${location.origin}/?room=${encodeURIComponent(S.net.code)}`;
      try { await navigator.clipboard.writeText(link); $('#copyLinkBtn').textContent = 'Copied Link!'; setTimeout(() => { $('#copyLinkBtn').textContent = 'Copy Invite Link'; }, 1800); }
      catch { prompt('Copy invite link:', link); }
    });
    $('#shareLinkBtn').addEventListener('click', () => {
      const link = `${location.origin}/?room=${encodeURIComponent(S.net.code)}`;
      navigator.share?.({ title: 'PokéPack Battles', text: `Battle me in PokéPack Battles! Room ${S.net.code}`, url: link }).catch(() => {});
    });
    $('#leaveLobbyBtn').addEventListener('click', leaveRoom);
    $('#lobbyStartBtn').addEventListener('click', async () => {
      $('#lobbyStartBtn').disabled = true;
      $('#lobbyStatus').innerHTML = '<span class="spinner"></span>Dealing packs…';
      try {
        const d = await api(`/api/rooms/${encodeURIComponent(S.net.code)}/start`, { method: 'POST', body: JSON.stringify({ playerId: S.net.playerId }) });
        $('#lobbyStatus').textContent = '';
        applyRoomState(d.room);
      } catch (e) { $('#lobbyStatus').textContent = e.message; $('#lobbyStartBtn').disabled = false; }
    });

    // Arena
    $('#ripBtn').addEventListener('click', triggerPackRip);
    $('#flipNextBtn').addEventListener('click', () => {
      if (S.net.room) {
        const me = S.net.room.players[S.net.room.youIndex];
        const nextIdx = me.currentPack.findIndex((p) => !p.flipped);
        if (nextIdx !== -1) onlineFlipCards([nextIdx]);
      } else if (S.battle?.curYou) {
        if (S.stackMode) {
          const topEl = $('#youCards .card.stack-top');
          if (topEl && topEl.classList.contains('flipped')) {
            advanceStackCard(Number(topEl.dataset.i));
            return;
          }
        }
        const nextIdx = S.battle.curYou.findIndex((_, i) => !S.battle.flippedYou.has(i));
        if (nextIdx !== -1) soloFlipCard(nextIdx);
      }
    });
    $('#flipAllBtn').addEventListener('click', () => {
      if (S.net.room) {
        const me = S.net.room.players[S.net.room.youIndex];
        const rem = me.currentPack.map((p, i) => (p.flipped ? -1 : i)).filter((i) => i !== -1);
        if (rem.length) onlineFlipCards(rem);
      } else soloFlipRemaining();
    });
    $('#autoBtn').addEventListener('click', () => {
      if (S.net.room) return;
      S.auto = !S.auto;
      $('#autoBtn').textContent = S.auto ? 'Stop auto' : 'Auto-rip all';
      if (S.auto && !S.busy && S.battle && !S.battle.done) {
        if (!S.battle.ripped) soloRipRound();
        else if (!S.battle.roundFinished) soloFlipRemaining();
        else { showSoloWrappers(); setTimeout(() => soloRipRound(), 200); }
      }
    });
    $('#quitBtn').addEventListener('click', () => { if (!S.busy) backToSetup(); });
    $('#stackModeBtn')?.addEventListener('click', () => {
      S.stackMode = !S.stackMode;
      syncAllStackModeButtons();
      syncStackClasses();
      syncBoxStackClasses();
    });

    // Battle Sub-Modes (Pack Battle / Price Guess / 3v3 Binder Clash / Live Trade Center / Family Party)
    seg('#battleSubPick', 'bs', setBattleSubUI);
    $('#guessNextBtn')?.addEventListener('click', nextGuessPair);
    $('#clashAutoPickBtn')?.addEventListener('click', autoPickClash);
    $('#clashStartBtn')?.addEventListener('click', runClashBattle);
    $('#clashRematchBtn')?.addEventListener('click', runClashBattle);
    $('#createTradeBtn')?.addEventListener('click', createTradeRoom);
    $('#joinTradeBtn')?.addEventListener('click', () => joinTradeRoom($('#tradeCodeInput').value));
    $('#tradeCodeInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinTradeRoom($('#tradeCodeInput').value); });
    $('#leaveTradeBtn')?.addEventListener('click', leaveTradeRoom);
    $('#tradeLockBtn')?.addEventListener('click', toggleTradeLock);
    $('#copyTradeLinkBtn')?.addEventListener('click', async () => {
      const link = `${location.origin}/?trade=${encodeURIComponent(S.trade.code)}`;
      try { await navigator.clipboard.writeText(link); showToast('Copied Trade Room link!', 'win'); }
      catch { prompt('Copy trade link:', link); }
    });

    // Family Pack-Off Party Mode wiring
    if ($('#partyPacksPick')) seg('#partyPacksPick', 'pp', (pp) => { S.party.cfgPacks = +pp; });
    if ($('#partyStakesPick')) seg('#partyStakesPick', 'ps', (ps) => { S.party.cfgStakes = ps; });
    $('#createPartyBtn')?.addEventListener('click', createPartyRoom);
    $('#joinPartyBtn')?.addEventListener('click', () => joinPartyRoom($('#partyCodeInput')?.value));
    $('#partyCodeInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinPartyRoom($('#partyCodeInput')?.value); });
    $('#copyPartyLinkBtn')?.addEventListener('click', async () => {
      const link = `${location.origin}/?party=${encodeURIComponent(S.party.code)}`;
      try { await navigator.clipboard.writeText(link); showToast('Copied Family Party link!', 'win'); }
      catch { prompt('Copy party link:', link); }
    });
    $('#partyStartBtn')?.addEventListener('click', () => startPartyRound(false));
    $('#partyRematchBtn')?.addEventListener('click', () => startPartyRound(true));
    $('#leavePartyBtn')?.addEventListener('click', leavePartyRoom);
    $('#partyRipBtn')?.addEventListener('click', () => partyRipPacks(1));
    $('#partyRipAllBtn')?.addEventListener('click', () => partyRipPacks(S.party.state?.packs || 5));

    // Live Card Shop Auction House, $15 Spin Wheel & Sealed Collector Vault wiring
    $('#auctionNextBtn')?.addEventListener('click', nextAuctionLot);
    document.querySelectorAll('[data-bid-inc]').forEach((btn) => {
      btn.addEventListener('click', () => placeAuctionBid(Number(btn.dataset.bidInc) || 5));
    });
    $('#spinWheelBtn')?.addEventListener('click', spinPokeWheel);
    $('#wheelSkipOpenBtn')?.addEventListener('click', toggleWheelSkipOpen);
    $('#sealedSetSelect')?.addEventListener('change', updateSealedCustomQuote);
    $('#sealedBuyPackBtn')?.addEventListener('click', () => buySealedProduct($('#sealedSetSelect')?.value, 'pack'));
    $('#sealedBuyBundleBtn')?.addEventListener('click', () => buySealedProduct($('#sealedSetSelect')?.value, 'bundle'));
    $('#sealedBuyBoxBtn')?.addEventListener('click', () => buySealedProduct($('#sealedSetSelect')?.value, 'box'));
    seg('#sealedMarketFilter', 'smf', (smf) => { sealedMktFilter = smf; renderSealedVaultUI(); });

    // 📚 Visual Set Browser Modal wiring (130+ Sets Organized by Era)
    $('#browseSetsBattleBtn')?.addEventListener('click', () => openSetBrowser('battle'));
    $('#browseSetsModeBtn')?.addEventListener('click', () => openSetBrowser('modes'));
    $('#setBrowserCloseBtn')?.addEventListener('click', () => $('#setBrowserModal')?.classList.add('hidden'));
    $('#setBrowserModal')?.addEventListener('click', (e) => { if (e.target === $('#setBrowserModal')) $('#setBrowserModal').classList.add('hidden'); });
    $('#setBrowserSearch')?.addEventListener('input', renderSetBrowser);

    // 🏆 Public Trainer Profile & 3D Display Case Modal wiring
    $('#myProfileBtn')?.addEventListener('click', () => openPublicProfile(buildLocalProfileData()));
    $('#lbMyProfileBtn')?.addEventListener('click', () => openPublicProfile(buildLocalProfileData()));
    $('#profileCloseBtn')?.addEventListener('click', () => $('#profileModal')?.classList.add('hidden'));
    $('#profileModal')?.addEventListener('click', (e) => { if (e.target === $('#profileModal')) $('#profileModal').classList.add('hidden'); });
    $('#profileCopyLinkBtn')?.addEventListener('click', async () => {
      if (!activeProfileUid) {
        doSignIn();
        return;
      }
      const link = `${location.origin}/?profile=${encodeURIComponent(activeProfileUid)}`;
      try {
        await navigator.clipboard.writeText(link);
        $('#profileCopyLinkBtn').textContent = '✓ Copied Link!';
        setTimeout(() => { if ($('#profileCopyLinkBtn')) $('#profileCopyLinkBtn').textContent = '🔗 Share Profile'; }, 1800);
        showToast('🔗 Copied Public Profile Showcase link!', 'win');
      } catch {
        prompt('Copy Public Profile link:', link);
      }
    });

    // Flex Card PNG Modal
    $('#flexCardBtn')?.addEventListener('click', openFlexCardModal);
    $('#flexCloseBtn')?.addEventListener('click', () => $('#flexModal').classList.add('hidden'));
    $('#flexCloseBtn2')?.addEventListener('click', () => $('#flexModal').classList.add('hidden'));
    $('#flexModal')?.addEventListener('click', (e) => { if (e.target === $('#flexModal')) $('#flexModal').classList.add('hidden'); });
    $('#flexDownloadBtn')?.addEventListener('click', () => {
      const a = document.createElement('a');
      a.download = 'pokepack-flex-card.png';
      a.href = $('#flexCanvas').toDataURL('image/png');
      a.click();
      showToast('📸 Downloaded PokéPack Flex Card PNG!', 'win');
    });

    // Modals
    $('#rematchBtn').addEventListener('click', async () => {
      if (S.net.room) {
        $('#rematchBtn').disabled = true;
        try {
          const d = await api(`/api/rooms/${encodeURIComponent(S.net.code)}/rematch`, { method: 'POST', body: JSON.stringify({ playerId: S.net.playerId }) });
          if (d.room.status === 'playing') $('#resultModal').classList.add('hidden');
          applyRoomState(d.room);
        } catch (e) { $('#rematchNote').textContent = e.message; $('#rematchBtn').disabled = false; }
      } else if (S.battle?.cupRound != null) {
        $('#resultModal').classList.add('hidden');
        if (S.cup?.status === 'active') playCupMatch();
        else backToSetup();
      } else if (S.battle?.gym) {
        const gid = S.battle.gym.id;
        $('#resultModal').classList.add('hidden');
        startGymBattle(gid);
      } else {
        $('#resultModal').classList.add('hidden');
        startCustomSoloBattle();
      }
    });
    $('#newSetupBtn').addEventListener('click', backToSetup);
    $('#gradeCloseBtn').addEventListener('click', () => $('#gradeModal').classList.add('hidden'));
    $('#zoomCloseBtn').addEventListener('click', () => $('#zoomModal').classList.add('hidden'));
    $('#zoomModal').addEventListener('click', (e) => { if (e.target === $('#zoomModal')) $('#zoomModal').classList.add('hidden'); });

    seg('#binderFilter', 'bf', (bf) => { S.binderFilter = bf; S.binderShelfMode = false; renderBinder(); });
    $('#binderSearch').addEventListener('input', (e) => { S.binderQuery = e.target.value; renderBinder(); });
    $('#binderSort').addEventListener('change', renderBinder);
    $('#showMissingBtn').addEventListener('click', () => {
      S.binderShowMissing = !S.binderShowMissing;
      if (S.binderShowMissing) $('#binderSort').value = 'number';
      renderBinder();
    });
    $('#selectModeBtn').addEventListener('click', () => {
      S.binderSelectMode = !S.binderSelectMode;
      if (!S.binderSelectMode) {
        S.binderSelected.clear();
      } else {
        S.binderShelfMode = false;
        if (['eras', 'sealed', 'wishlist', 'locked'].includes(S.binderFilter)) {
          S.binderFilter = 'all';
          $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'all'));
        }
        if (S.binderFilter === 'slabs') S.massSellType = 'slabs';
        else if (S.binderFilter === 'raw') S.massSellType = 'raw';
      }
      renderBinder();
    });
    $('#sellDupesBtn').addEventListener('click', sellDuplicates);
    $('#clearBinder').addEventListener('click', () => {
      if (confirm('Empty your binder?')) {
        const keys = Object.keys(load('ppb_binder', {}));
        S.dirtyBinder.clear();
        S.deletedBinder.clear();
        persistSyncQueue();
        save('ppb_binder', {});
        updateBinderBadge();
        window.PokeCloud?.clearCloudBinder(keys);
        renderBinder();
        scheduleCloudSync(true);
      }
    });
    $('#resetStats').addEventListener('click', () => { if (confirm('Reset all stats?')) { removeSaved('ppb_stats'); renderStats(); scheduleCloudSync(true); } });

    // Flush any pending cloud saves immediately if user switches tabs, locks phone, or regains internet
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && (S.dirtyBinder.size || S.deletedBinder.size || S.syncTimer)) {
        if (S.syncTimer) { clearTimeout(S.syncTimer); S.syncTimer = null; }
        persistSyncQueue();
        flushCloudSyncNow();
      }
    });
    window.addEventListener('pagehide', () => {
      persistSyncQueue();
      if (S.dirtyBinder.size || S.deletedBinder.size || S.syncTimer) {
        if (S.syncTimer) { clearTimeout(S.syncTimer); S.syncTimer = null; }
        flushCloudSyncNow();
      }
    });
    window.addEventListener('online', () => {
      if (S.dirtyBinder.size || S.deletedBinder.size) {
        S.syncRetryMs = 3000;
        flushCloudSyncNow();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $('#zoomModal').classList.add('hidden');
        $('#gradeModal').classList.add('hidden');
        $('#anteModal').classList.add('hidden');
        $('#dailyModal').classList.add('hidden');
        $('#oddsModal').classList.add('hidden');
        $('#flexModal')?.classList.add('hidden');
        $('#profileModal')?.classList.add('hidden');
        $('#setBrowserModal')?.classList.add('hidden');
        $('#cosmeticsModal')?.classList.add('hidden');
        $('#batchGradeModal')?.classList.add('hidden');
        $('#marketModal')?.classList.add('hidden');
        $('#mailModal')?.classList.add('hidden');
        $('#liveHitsModal')?.classList.add('hidden');
        $('#binderMoreMenu')?.classList.add('hidden');
        $('#binderMoreBtn')?.setAttribute('aria-expanded', 'false');
        if (wpPreviewId) stopWallpaperPreview(false);
        if (!$('#welcomeModal')?.classList.contains('hidden')) {
          save('ppb_onboarded_v1', 1);
          $('#welcomeModal').classList.add('hidden');
        }
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)
        && $('#view-binder')?.classList.contains('active')
        && S.binderNinePocket
        && $('#zoomModal')?.classList.contains('hidden')) {
        e.preventDefault();
        turnBinderPage(e.key === 'ArrowRight' ? 1 : -1);
      }
      if ((e.key === ' ' || e.key === 'Enter') && !['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        const anyModalOpen = [...document.querySelectorAll('.modal')].some((m) => !m.classList.contains('hidden'));
        if (anyModalOpen) return;
        if (!$('#arena').classList.contains('hidden') && $('#resultModal').classList.contains('hidden')) {
          e.preventDefault();
          if (!$('#flipNextBtn').classList.contains('hidden') && !$('#flipNextBtn').disabled) $('#flipNextBtn').click();
          else if (!$('#ripBtn').classList.contains('hidden') && !$('#ripBtn').disabled) $('#ripBtn').click();
        } else if ($('#view-modes')?.classList.contains('active') && S.modes.sub === 'box' && S.modes.activeRip && !isRipFullyRevealed(S.modes.activeRip)) {
          e.preventDefault();
          boxFlipNext();
        } else {
          const wTear = document.querySelector('#wRipTearBtn:not(.hidden)');
          const wNext = document.querySelector('#wRipNextCardBtn:not(.hidden)');
          if (wTear && wTear.offsetParent !== null) { e.preventDefault(); wTear.click(); }
          else if (wNext && wNext.offsetParent !== null) { e.preventDefault(); wNext.click(); }
        }
      }
    });

    // Welcome & How-to-Play Onboarding Modal
    const closeWelcome = () => {
      save('ppb_onboarded_v1', 1);
      $('#welcomeModal')?.classList.add('hidden');
    };
    const openWelcome = () => {
      $('#welcomeModal')?.classList.remove('hidden');
    };
    $('#helpBtn')?.addEventListener('click', openWelcome);
    $('#welcomeCloseBtn')?.addEventListener('click', closeWelcome);
    $('#welcomeStartBtn')?.addEventListener('click', closeWelcome);
    $('#welcomeDailyBtn')?.addEventListener('click', () => {
      closeWelcome();
      $('#dailyBtn')?.click();
    });
    $('#welcomeModal')?.addEventListener('click', (e) => {
      if (e.target === $('#welcomeModal')) closeWelcome();
    });

    // =========================================================================
    // PokéPack 8.0+ Listeners: Live Bar, Binder Segmented View & More Menu, Market Movers, Family Mail, XP Pill, Trade-Up, Weekly, Pop Report
    // =========================================================================
    $('#liveBar')?.querySelectorAll('.lb-tab').forEach((btn) => {
      btn.addEventListener('click', () => setLiveBarMode(btn.dataset.lbm));
    });
    $('#liveBar')?.addEventListener('wheel', (e) => {
      const ft = e.target.closest?.('.ft-items');
      if (!ft || ft.scrollWidth <= ft.clientWidth + 2) return;
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (!delta) return;
      const atStart = ft.scrollLeft <= 0 && delta < 0;
      const atEnd = ft.scrollLeft + ft.clientWidth >= ft.scrollWidth - 1 && delta > 0;
      if (atStart || atEnd) return;
      e.preventDefault();
      ft.scrollLeft += delta;
    }, { passive: false });
    $('#liveHitsCloseBtn')?.addEventListener('click', () => $('#liveHitsModal')?.classList.add('hidden'));
    $('#liveHitsModal')?.addEventListener('click', (e) => {
      if (e.target === $('#liveHitsModal')) $('#liveHitsModal').classList.add('hidden');
    });
    $('#liveHitsFilterSeg')?.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        liveHitsModalFilter = btn.dataset.lhf || 'live';
        renderLiveHitsModal();
      });
    });
    setInterval(() => {
      if ($('#liveBar')?.dataset.mode === 'hits' && globalHits.length) renderGlobalHitTicker();
      if (!$('#liveHitsModal')?.classList.contains('hidden')) renderLiveHitsModal();
    }, 30000);
    $('#binderGridModeBtn')?.addEventListener('click', () => {
      if (!S.binderNinePocket && !S.binderShelfMode) return;
      S.binderNinePocket = false;
      S.binderShelfMode = false;
      renderBinder();
    });
    $('#binder9PocketBtn')?.addEventListener('click', () => {
      S.binderNinePocket = !S.binderNinePocket;
      if (S.binderNinePocket) {
        S.binderShelfMode = false;
        S.binderPage = 0;
        if (['wishlist', 'sealed', 'eras'].includes(S.binderFilter)) {
          S.binderFilter = 'all';
          $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'all'));
        }
        if (SFX.pageTurn) SFX.pageTurn();
      }
      renderBinder();
    });
    $('#binderShelfModeBtn')?.addEventListener('click', () => {
      S.binderShelfMode = !S.binderShelfMode;
      if (S.binderShelfMode) {
        S.binderNinePocket = false;
        S.binderFilter = 'all';
        $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'all'));
      }
      renderBinder();
    });
    const closeBinderMore = () => {
      $('#binderMoreMenu')?.classList.add('hidden');
      $('#binderMoreBtn')?.setAttribute('aria-expanded', 'false');
    };
    $('#binderMoreBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = $('#binderMoreMenu');
      if (!menu) return;
      const nowOpen = !menu.classList.toggle('hidden');
      $('#binderMoreBtn')?.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
    });
    $('#binderMoreMenu')?.addEventListener('click', () => {
      setTimeout(closeBinderMore, 10);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest?.('#binderMoreWrap')) closeBinderMore();
    });
    $('#marketCloseBtn')?.addEventListener('click', () => $('#marketModal')?.classList.add('hidden'));
    $('#marketModal')?.addEventListener('click', (e) => {
      if (e.target === $('#marketModal')) $('#marketModal').classList.add('hidden');
    });
    $('#mailBtn')?.addEventListener('click', () => openMailModal('inbox'));
    $('#lbFamilyMailBtn')?.addEventListener('click', () => openMailModal('inbox'));
    $('#mailCloseBtn')?.addEventListener('click', () => $('#mailModal')?.classList.add('hidden'));
    $('#mailModal')?.addEventListener('click', (e) => {
      if (e.target === $('#mailModal')) $('#mailModal').classList.add('hidden');
    });
    $('#xpHeaderBadge')?.addEventListener('click', openCosmeticsModal);
    $('#cosmeticsCloseBtn')?.addEventListener('click', () => $('#cosmeticsModal')?.classList.add('hidden'));
    $('#cosmeticsModal')?.addEventListener('click', (e) => {
      if (e.target === $('#cosmeticsModal')) $('#cosmeticsModal').classList.add('hidden');
    });
    $('#batchGradeCloseBtn')?.addEventListener('click', () => $('#batchGradeModal')?.classList.add('hidden'));
    $('#batchGradeModal')?.addEventListener('click', (e) => {
      if (e.target === $('#batchGradeModal')) $('#batchGradeModal').classList.add('hidden');
    });
    $('#wpPreviewBackBtn')?.addEventListener('click', () => stopWallpaperPreview(wpPreviewReturnModal));
    $('#tradeUpAutoBtn')?.addEventListener('click', autoPickTradeUp);
    $('#tradeUpClearBtn')?.addEventListener('click', () => { tradeUpSelected.clear(); renderTradeUpUI(); });
    $('#tradeUpRunBtn')?.addEventListener('click', runTradeUp);
    $('#weeklyRefreshBtn')?.addEventListener('click', renderWeeklyUI);
    $('#popReportRefreshBtn')?.addEventListener('click', renderPopReport);

    applyCosmetics();
    updateEraPassportBadge();
    refreshMailBadge();
    setInterval(refreshMailBadge, 45000);
    setupGestures();
    setupBoxRipGestures();
    syncAllStackModeButtons();
    setupFoilTilt();
    renderFlashTicker();
    setInterval(renderFlashTicker, 1000);
    connectGlobalHitFeed();
    loadSets();

    // Handle invite & profile links (?room=XXXX, ?trade=XXXX, ?party=XXXX, or ?profile=UID)
    const params = new URLSearchParams(location.search);
    const urlCode = params.get('room');
    const urlTrade = params.get('trade');
    const urlParty = params.get('party');
    const urlProfile = params.get('profile');
    let pendingProfileUid = urlProfile ? urlProfile.trim() : '';

    // Wire Firebase Auth listener when cloud.js loads
    const waitCloud = setInterval(() => {
      if (!window.PokeCloud) return;
      clearInterval(waitCloud);
      window.PokeCloud.onAuth((user) => {
        renderAuthUI(user);
        if (user) {
          hydrateFromCloud(user).then(() => {
            registerMyMailDirectory();
            refreshMailBadge();
          });
          syncProfileThemeToServer();
        } else {
          refreshMailBadge();
        }
        if (pendingProfileUid) {
          const targetUid = pendingProfileUid;
          pendingProfileUid = '';
          openProfileByUid(targetUid);
        }
      });
    }, 80);

    const savedSession = (() => { try { return JSON.parse(sessionStorage.getItem('ppb_room')); } catch { return null; } })();
    if (urlParty) {
      setBattleSubUI('party');
      const pcode = urlParty.trim().toUpperCase();
      if ($('#partyCodeInput')) $('#partyCodeInput').value = pcode;
      if ($('#partyStatus')) $('#partyStatus').textContent = `Invited to Family Pack-Off ${pcode}! Enter your name and tap Join Party.`;
    } else if (urlTrade) {
      setBattleSubUI('trade');
      $('#tradeCodeInput').value = urlTrade.trim().toUpperCase();
      $('#tradeLobbyStatus').textContent = `Invited to Trade Room ${urlTrade.trim().toUpperCase()}! Tap Join Trade.`;
    } else if (urlCode) {
      const code = urlCode.trim().toUpperCase();
      if (savedSession && savedSession.code === code && savedSession.playerId) joinFriendRoom(code, savedSession.playerId);
      else {
        setModeUI('friend');
        $('#joinCodeInput').value = code;
        $('#setStatus').textContent = `Invited to room ${code}! Enter your name and tap Join Room.`;
        $('#playerName').focus();
      }
    } else if (!urlProfile && !load('ppb_onboarded_v1', 0)) {
      // First-time player onboarding pop-up
      setTimeout(openWelcome, 350);
    } else if (didSeasonFreshReset) {
      setTimeout(() => {
        showToast('🌟 Season 1 Fresh Start! $100.00 bankroll + Prof. Oak\'s 151 Care Package ready in 💌 Mail!', 'hit', 6500);
      }, 450);
    }
  }

  // =========================================================================
  // ⭐ 1. Personal Chase Wishlist & Live Grail Alert
  // =========================================================================
  function getWishlist() {
    const wl = load('ppb_wishlist', {});
    return (wl && typeof wl === 'object') ? wl : {};
  }
  function isWishlisted(cardId) {
    if (!cardId) return false;
    return !!getWishlist()[String(cardId)];
  }
  function hasWishlistInSet(setName, setId = '') {
    const wl = Object.values(getWishlist());
    if (!wl.length) return false;
    const sn = String(setName || '').toLowerCase();
    const sid = String(setId || '').toLowerCase();
    return wl.some((w) => (sid && String(w.setId || '').toLowerCase() === sid)
      || (sn && String(w.set || '').toLowerCase() === sn)
      || (sid && String(w.id || '').toLowerCase().startsWith(sid + '-')));
  }
  function toggleWishlistCard(cardObj) {
    if (!cardObj || !cardObj.id) return false;
    const wl = getWishlist();
    const id = String(cardObj.id);
    let added = false;
    if (wl[id]) {
      delete wl[id];
      showToast(`Removed ${cardObj.name || 'card'} from Wishlist`, 'info');
    } else {
      wl[id] = {
        id,
        name: String(cardObj.name || 'Card').slice(0, 90),
        number: String(cardObj.number || ''),
        set: String(cardObj.set || ''),
        setId: String(cardObj.setId || ''),
        price: +(Number(cardObj.price) || 0).toFixed(2),
        rarity: String(cardObj.rarity || ''),
        img: String(cardObj.img || ''),
        large: String(cardObj.large || cardObj.img || ''),
        addedAt: Date.now(),
      };
      added = true;
      showToast(`⭐ Added ${wl[id].name} to your Chase Wishlist!`, 'win');
    }
    save('ppb_wishlist', wl);
    lastFlashSlot = -1;
    renderFlashTicker();
    return added;
  }
  function checkWishlistPullHits(pulls) {
    if (!Array.isArray(pulls) || !pulls.length) return;
    const wl = getWishlist();
    if (!Object.keys(wl).length) return;
    const matched = pulls.filter((p) => p?.card?.id && wl[p.card.id]);
    if (!matched.length) return;
    const top = matched.sort((a, b) => b.price - a.price)[0];
    showHitBanner('⭐ WISHLIST GRAIL HIT!!', top);
    Confetti.burst(160);
    Confetti.shake();
    SFX.hit('special', Math.max(50, top.price));
    showToast(`🎯 WISHLIST HIT! You pulled your tracked chase: ${top.card.name} (${money(top.price)})!!`, 'win');
  }

  // =========================================================================
  // 🎨 2. Collector XP Level & Unlockable Arena Playmats / Card Sleeves
  // =========================================================================
  let wpPreviewId = null;
  let wpPreviewTimer = null;
  let wpPreviewReturnModal = false;

  function getCosmeticsState() {
    const raw = load('ppb_cosmetics', {});
    const intensity = ['subtle', 'balanced', 'vibrant'].includes(raw?.intensity) ? raw.intensity : 'balanced';
    return {
      xp: Math.max(0, Number(raw?.xp) || 0),
      playmat: String(raw?.playmat || 'default'),
      sleeve: String(raw?.sleeve || 'default'),
      intensity,
    };
  }

  function startWallpaperPreview(matId, fromModal = true) {
    const mat = (P.PLAYMATS || []).find((m) => m.id === matId);
    if (!mat) return;
    if (wpPreviewTimer) { clearTimeout(wpPreviewTimer); wpPreviewTimer = null; }
    wpPreviewId = mat.id;
    wpPreviewReturnModal = !!fromModal;
    if (fromModal) $('#cosmeticsModal')?.classList.add('hidden');
    const info = P.xpLevelInfo(getCosmeticsState().xp);
    const unlocked = info.level >= mat.minLevel;
    const bar = $('#wpPreviewBar');
    if (bar) {
      bar.classList.remove('hidden');
      const txt = $('#wpPreviewText');
      if (txt) {
        txt.innerHTML = `👁️ Live Preview: <b>${mat.emoji} ${esc(mat.name)}</b> ${unlocked ? '<span class="pill" style="background:rgba(50,220,134,.2);color:var(--win);margin-left:4px">Unlocked</span>' : `<span class="pill" style="background:rgba(255,203,5,.2);color:var(--yellow);margin-left:4px">🔒 Unlocks at Lv.${mat.minLevel}</span>`}`;
      }
      const backBtn = $('#wpPreviewBackBtn');
      if (backBtn) backBtn.textContent = fromModal ? '← Back to Wallpapers' : '✕ Exit Preview';
    }
    applyCosmetics();
    wpPreviewTimer = setTimeout(() => {
      stopWallpaperPreview(wpPreviewReturnModal);
    }, 8500);
  }

  function stopWallpaperPreview(reopenModal = false) {
    if (wpPreviewTimer) { clearTimeout(wpPreviewTimer); wpPreviewTimer = null; }
    wpPreviewId = null;
    $('#wpPreviewBar')?.classList.add('hidden');
    applyCosmetics();
    if (reopenModal) openCosmeticsModal();
  }

  function openCosmeticsModal() {
    if (wpPreviewId) stopWallpaperPreview(false);
    renderCosmeticsUI();
    $('#cosmeticsModal')?.classList.remove('hidden');
  }

  function applyCosmetics() {
    const c = getCosmeticsState();
    const info = P.xpLevelInfo(c.xp);
    const activeId = wpPreviewId || c.playmat || 'default';
    const mat = (P.PLAYMATS || []).find((m) => m.id === activeId) || (P.PLAYMATS || [])[0] || { id: 'default', emoji: '🏟️', wallpaper: '', pokemon: [] };
    const hasWp = !!mat.wallpaper;

    document.body.dataset.playmat = mat.id;
    document.body.dataset.sleeve = c.sleeve || 'default';
    document.body.dataset.wpIntensity = c.intensity || 'balanced';
    document.body.classList.toggle('has-wallpaper', hasWp);
    document.documentElement.style.setProperty('--wp-accent', mat.accent || '#6ea8ff');

    const stage = $('#wallpaperStage');
    const bgEl = $('#wallpaperBg');
    const monsEl = $('#wallpaperMons');
    if (stage) {
      if (!hasWp) {
        stage.classList.add('hidden');
        stage.dataset.themeId = '';
        document.documentElement.style.removeProperty('--wp-mon-watermark');
      } else {
        stage.classList.remove('hidden');
        if (stage.dataset.themeId !== mat.id) {
          stage.dataset.themeId = mat.id;
          if (bgEl) bgEl.style.backgroundImage = `url('${mat.wallpaper}')`;
          if (monsEl) {
            monsEl.innerHTML = (mat.pokemon || []).map((p) => (
              `<img class="wp-mon slot-${esc(p.slot || 'right')}" src="${esc(p.img)}" alt="${esc(p.name)}" decoding="async" onerror="this.remove()">`
            )).join('');
          }
          const primaryMon = mat.pokemon?.[0]?.img || '';
          if (primaryMon) document.documentElement.style.setProperty('--wp-mon-watermark', `url('${primaryMon}')`);
          else document.documentElement.style.removeProperty('--wp-mon-watermark');
        }
      }
    }

    const equippedMat = (P.PLAYMATS || []).find((m) => m.id === (c.playmat || 'default')) || mat;
    const badge = $('#xpHeaderBadge');
    if (badge) {
      const ico = equippedMat.wallpaper ? equippedMat.emoji : '🎨';
      badge.textContent = `${ico} Lv.${info.level}`;
      badge.title = `Collector Level ${info.level} (${info.rankName}) · ${info.curXp}/${info.nextXp} XP — Tap to customize Pokémon Wallpapers & Card Sleeves!`;
    }
  }

  function showWallpaperUnlockToast(afterInfo, newMat, newSlv) {
    const stack = $('#toastStack');
    if (!stack || !newMat) {
      const bonus = newSlv ? ` · Unlocked Sleeve: ${newSlv.emoji} ${newSlv.name}!` : '';
      showToast(`⬆️ LEVEL UP! Collector Lv.${afterInfo.level} (${afterInfo.rankName})${bonus}`, 'win');
      return;
    }
    const el = document.createElement('div');
    el.className = 'toast win wp-unlock-toast';
    const monImg = newMat.pokemon?.[0]?.img || '';
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px">
        ${monImg ? `<img src="${esc(monImg)}" alt="${esc(newMat.name)}" style="width:44px;height:44px;object-fit:contain;filter:drop-shadow(0 2px 8px rgba(0,0,0,.7));flex-shrink:0">` : ''}
        <div style="flex:1;min-width:0">
          <div style="font-weight:900;color:var(--yellow)">⬆️ LEVEL UP! Collector Lv.${afterInfo.level}</div>
          <div style="font-size:12px;margin-top:1px">Unlocked Wallpaper: <b>${newMat.emoji} ${esc(newMat.name)}</b>!</div>
          <div style="display:flex;gap:6px;margin-top:6px">
            <button type="button" class="btn xs primary" data-toast-equip="${esc(newMat.id)}">✨ Equip Wallpaper</button>
            <button type="button" class="btn xs ghost" data-toast-studio="1">View All</button>
          </div>
        </div>
      </div>`;
    stack.appendChild(el);
    const dismiss = () => {
      if (!el.isConnected) return;
      el.classList.add('out');
      setTimeout(() => el.remove(), 220);
    };
    const t = setTimeout(dismiss, 7500);
    el.querySelector('[data-toast-equip]')?.addEventListener('click', () => {
      clearTimeout(t);
      const cur = getCosmeticsState();
      cur.playmat = newMat.id;
      save('ppb_cosmetics', cur);
      applyCosmetics();
      renderCosmeticsUI();
      syncProfileThemeToServer();
      dismiss();
      showToast(`${newMat.emoji} Equipped ${newMat.name} Wallpaper!`, 'win');
    });
    el.querySelector('[data-toast-studio]')?.addEventListener('click', () => {
      clearTimeout(t);
      dismiss();
      openCosmeticsModal();
    });
  }

  function addCollectorXP(amount, reason = '') {
    const add = Math.max(0, Math.floor(Number(amount) || 0));
    if (!add) return;
    const c = getCosmeticsState();
    const before = P.xpLevelInfo(c.xp);
    c.xp += add;
    const after = P.xpLevelInfo(c.xp);
    save('ppb_cosmetics', c);
    applyCosmetics();
    if (after.level > before.level) {
      syncProfileThemeToServer();
      const newMats = (P.PLAYMATS || []).filter((m) => m.minLevel > before.level && m.minLevel <= after.level);
      const newMat = newMats[newMats.length - 1] || null;
      const newSlv = (P.CARD_SLEEVES || []).find((s) => s.minLevel > before.level && s.minLevel <= after.level);
      Confetti.burst(115);
      showWallpaperUnlockToast(after, newMat, newSlv);
      if (!$('#cosmeticsModal')?.classList.contains('hidden') || $('#view-leaderboard')?.classList.contains('active')) {
        renderCosmeticsUI();
      }
    }
  }

  function buildCosmeticsStudioHTML(c, info) {
    const slvSwatches = {
      default: 'radial-gradient(circle at 50% 45%, #ff4757 0 22%, #111 23% 28%, #fff 29% 42%, #1b2347 43% 100%)',
      gold: 'linear-gradient(135deg, #6e4800, #ffd84a 50%, #fff4b8 75%, #8c5e00)',
      prismatic: 'conic-gradient(from 45deg, #56f0ff, #ff6fd8, #ffe45c, #8c6bff, #56f0ff)',
      rocket: 'linear-gradient(135deg, #0d0d14 0%, #3a0810 55%, #e62639 100%)',
      masterball: 'linear-gradient(135deg, #1b0b3a 0%, #7d2ae8 52%, #ff7be5 100%)',
    };
    const nextMat = (P.PLAYMATS || []).find((m) => m.minLevel > info.level);
    const nextSlv = (P.CARD_SLEEVES || []).find((s) => s.minLevel > info.level);
    const nextReward = nextMat && (!nextSlv || nextMat.minLevel <= nextSlv.minLevel)
      ? { kind: 'Wallpaper', item: nextMat, mon: nextMat.pokemon?.[0]?.img || '' }
      : nextSlv
        ? { kind: 'Card Sleeve', item: nextSlv, mon: '' }
        : null;
    const unlockedMats = (P.PLAYMATS || []).filter((m) => info.level >= m.minLevel).length;
    const totalMats = (P.PLAYMATS || []).length;

    return `
      <div class="wp-studio-hero">
        <div class="wp-studio-lvl">
          <div>
            <span class="k" style="color:var(--yellow)">🎨 COLLECTOR RANK &amp; LEVEL-UP REWARDS</span>
            <div style="font-size:20px;font-weight:900;margin-top:2px">Lv.${info.level} · ${esc(info.rankName)} <span class="muted small" style="font-weight:600">(${info.xp.toLocaleString()} XP · ${unlockedMats}/${totalMats} Wallpapers)</span></div>
          </div>
          <div class="muted small" style="font-weight:700">${info.level < 50 ? `${info.curXp} / ${info.nextXp} XP to Lv.${info.level + 1}` : 'MAX LEVEL 50 👑'}</div>
        </div>
        <div class="xp-bar-track"><div class="xp-bar-fill" style="width:${info.pct}%"></div></div>
        <div class="wp-studio-toolbar">
          ${nextReward
            ? `<div class="wp-next-unlock">
                ${nextReward.mon ? `<img src="${esc(nextReward.mon)}" alt="" class="wp-next-mon">` : ''}
                <span>Next ${esc(nextReward.kind)} at <b>Lv.${nextReward.item.minLevel}</b>: <b style="color:var(--yellow)">${nextReward.item.emoji} ${esc(nextReward.item.name)}</b></span>
              </div>`
            : `<div class="wp-next-unlock"><span>👑 Every Collector Wallpaper &amp; Card Sleeve Unlocked!</span></div>`}
          <div class="wp-intensity-bar" role="group" aria-label="Wallpaper brightness">
            <span class="muted" style="font-size:11px;font-weight:700">Backdrop:</span>
            <button type="button" class="wp-int-btn ${c.intensity === 'subtle' ? 'on' : ''}" data-wp-int="subtle">Subtle</button>
            <button type="button" class="wp-int-btn ${c.intensity === 'balanced' ? 'on' : ''}" data-wp-int="balanced">Balanced</button>
            <button type="button" class="wp-int-btn ${c.intensity === 'vibrant' ? 'on' : ''}" data-wp-int="vibrant">Vibrant Art</button>
          </div>
        </div>
      </div>

      <div class="k" style="margin:12px 0 6px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span>🖼️ Pokémon &amp; Era Scenic Wallpapers (${unlockedMats} / ${totalMats} Unlocked)</span>
        <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:600">Tap any locked wallpaper for a live full-screen preview!</span>
      </div>
      <div class="wp-cards-grid">
        ${(P.PLAYMATS || []).map((m) => {
          const unlocked = info.level >= m.minLevel;
          const active = c.playmat === m.id;
          const thumbStyle = m.wallpaper
            ? `background-image:linear-gradient(180deg, rgba(8,11,24,.15), rgba(8,11,24,.68)), url('${esc(m.wallpaper)}')`
            : 'background:radial-gradient(circle at 20% 15%, rgba(86,56,196,.55), transparent 60%), radial-gradient(circle at 85% 20%, rgba(196,38,92,.4), transparent 60%), #0d1226';
          const monsHTML = (m.pokemon || []).slice(0, 3).map((p, idx) => (
            `<img class="wp-thumb-mon m${idx}" src="${esc(p.img)}" alt="${esc(p.name)}" loading="lazy">`
          )).join('');
          const statusBadge = active
            ? '<span class="wp-badge active">✓ Equipped</span>'
            : unlocked
              ? `<span class="wp-badge unlocked">Lv.${m.minLevel}</span>`
              : `<span class="wp-badge locked">🔒 Lv.${m.minLevel}</span>`;
          return `<div class="wp-theme-card ${active ? 'active' : ''} ${!unlocked ? 'is-locked' : ''}" data-wp-card="${esc(m.id)}" data-wp-unlocked="${unlocked ? '1' : '0'}" style="--card-accent:${esc(m.accent || '#6ea8ff')}">
            <div class="wp-thumb" style="${thumbStyle}">
              ${statusBadge}
              <div class="wp-thumb-mons">${monsHTML}</div>
              ${!m.wallpaper ? '<span class="wp-minimal-tag">Clean Dark UI</span>' : ''}
            </div>
            <div class="wp-card-body">
              <div class="wp-card-title">${m.emoji} ${esc(m.name)}</div>
              <div class="wp-card-desc">${esc(m.desc)}</div>
              <div class="wp-card-actions">
                ${unlocked
                  ? (active
                    ? `<span class="wp-active-lbl">✓ Active Wallpaper</span>${m.wallpaper ? `<button type="button" class="btn xs ghost" data-preview-mat="${esc(m.id)}">👁️ Full Peek</button>` : ''}`
                    : `<button type="button" class="btn xs primary" data-pick-mat="${esc(m.id)}">Equip</button>${m.wallpaper ? `<button type="button" class="btn xs ghost" data-preview-mat="${esc(m.id)}">👁️ Peek</button>` : ''}`)
                  : `<span class="wp-lock-lbl">🔒 Lv.${m.minLevel}</span><button type="button" class="btn xs" data-preview-mat="${esc(m.id)}">👁️ Preview</button>`}
              </div>
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="k" style="margin:16px 0 6px">🃏 Custom Card Sleeves (Card Backs)</div>
      <div class="cosmetics-grid">
        ${(P.CARD_SLEEVES || []).map((s) => {
          const unlocked = info.level >= s.minLevel;
          const active = c.sleeve === s.id;
          return `<button type="button" class="cosm-card ${active ? 'active' : ''} ${!unlocked ? 'locked' : ''}" data-pick-sleeve="${esc(s.id)}" ${!unlocked ? 'disabled' : ''}>
            <div class="cosm-sleeve-row">
              <div class="cosm-sleeve-mini" style="background:${slvSwatches[s.id] || '#334'}"></div>
              <div style="min-width:0">
                <div style="font-weight:800;font-size:13px">${s.emoji} ${esc(s.name)}</div>
                <div class="muted" style="font-size:11px">${unlocked ? (active ? '✓ Equipped' : esc(s.desc)) : `🔒 Unlocks at Lv.${s.minLevel}`}</div>
              </div>
            </div>
          </button>`;
        }).join('')}
      </div>`;
  }

  function bindCosmeticsStudioEvents(root, inModal = false) {
    if (!root) return;
    const equipMat = (matId) => {
      const mat = (P.PLAYMATS || []).find((m) => m.id === matId);
      const cur = getCosmeticsState();
      const info = P.xpLevelInfo(cur.xp);
      if (!mat || info.level < mat.minLevel) return;
      if (wpPreviewId) stopWallpaperPreview(false);
      cur.playmat = mat.id;
      save('ppb_cosmetics', cur);
      applyCosmetics();
      renderCosmeticsUI();
      syncProfileThemeToServer();
      showToast(`${mat.emoji} Equipped ${mat.name} Wallpaper!`, 'win');
    };

    root.querySelectorAll('[data-wp-int]').forEach((btn) => {
      btn.onclick = () => {
        const cur = getCosmeticsState();
        cur.intensity = btn.dataset.wpInt;
        save('ppb_cosmetics', cur);
        applyCosmetics();
        renderCosmeticsUI();
      };
    });

    root.querySelectorAll('[data-pick-mat]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        equipMat(btn.dataset.pickMat);
      };
    });

    root.querySelectorAll('[data-preview-mat]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        startWallpaperPreview(btn.dataset.previewMat, inModal);
      };
    });

    root.querySelectorAll('[data-wp-card]').forEach((card) => {
      card.onclick = (e) => {
        if (e.target.closest('button')) return;
        const id = card.dataset.wpCard;
        if (card.dataset.wpUnlocked === '1') equipMat(id);
        else startWallpaperPreview(id, inModal);
      };
    });

    root.querySelectorAll('[data-pick-sleeve]').forEach((b) => {
      b.onclick = () => {
        const cur = getCosmeticsState();
        cur.sleeve = b.dataset.pickSleeve;
        save('ppb_cosmetics', cur);
        applyCosmetics();
        renderCosmeticsUI();
        showToast('🃏 Equipped new Custom Card Sleeves!', 'win');
      };
    });
  }

  function renderCosmeticsUI() {
    const c = getCosmeticsState();
    const info = P.xpLevelInfo(c.xp);
    const html = buildCosmeticsStudioHTML(c, info);
    const wrap = $('#xpCosmeticsWrap');
    if (wrap) {
      wrap.innerHTML = html;
      bindCosmeticsStudioEvents(wrap, false);
    }
    const modalBody = $('#cosmeticsModalBody');
    if (modalBody) {
      modalBody.innerHTML = html;
      bindCosmeticsStudioEvents(modalBody, true);
    }
  }

  // =========================================================================
  // 🏆 3. Global Graded "Pop Report" & POP 1 Badges
  // =========================================================================
  async function reportSlabToPopReport(slabKey, slab) {
    if (!slab || !slab.grader || !slab.grade) return;
    const gradeKey = slab.blackLabel ? '10BL' : slab.pristine ? '10P' : String(slab.disp || slab.grade);
    try {
      const res = await fetch('/api/popreport/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardId: slab.cardId || String(slab.id || '').split('-')[0],
          cardName: slab.name,
          setName: slab.set,
          img: slab.img || '',
          large: slab.large || slab.img || '',
          grader: slab.grader,
          gradeKey,
          gradeLabel: slab.gradeLabel || `${slab.grader} ${gradeKey}`,
          price: slab.price || 0,
          trainer: currentTrainerName(),
        }),
      }).then((r) => r.ok ? r.json() : null);
      if (res && res.isPop1 && (slab.grade >= 10 || slab.blackLabel || slab.pristine)) {
        const binder = load('ppb_binder', {});
        if (binder[slabKey]) {
          binder[slabKey].isPop1 = true;
          save('ppb_binder', binder);
        }
        Confetti.burst(120);
        showToast(`🏆 WORLD FIRST POP 1!! First-ever ${slab.grader} ${gradeKey} ${slab.name} graded!`, 'win');
      }
    } catch {}
  }

  async function renderPopReport() {
    const grid = $('#popReportGrid');
    const sum = $('#popReportSummary');
    if (!grid) return;
    try {
      const data = await fetch('/api/popreport').then((r) => r.json());
      if (sum) {
        sum.textContent = `${data.totalSlabs || 0} total slabs graded globally · ${data.uniquePop1 || 0} World-First POP 1 slabs recorded`;
      }
      const entries = data.entries || [];
      if (!entries.length) {
        grid.innerHTML = '<div class="empty" style="grid-column:1/-1">No slabs recorded in this session yet — grade a card in your <b>Binder</b> or open a <b>Mystery Slab Vault</b> to claim a World-First <b>🏆 POP 1</b> badge!</div>';
        return;
      }
      grid.innerHTML = entries.map((r, i) => `
        <div class="pop-card ${r.pop === 1 ? 'is-pop1' : ''}" data-pop-i="${i}">
          ${r.img ? `<img src="${esc(img(r.img))}" alt="${esc(r.cardName)}" loading="lazy">` : ''}
          <div class="pop-info">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px">
              ${r.pop === 1 ? '<span class="pop1-badge">🏆 POP 1</span>' : `<span class="pill" style="background:rgba(110,168,255,.16);color:#9ac3ff;font-size:10px;padding:1px 6px">POP ${r.pop}</span>`}
              <span style="font-size:11px;font-weight:800;color:var(--yellow)">${esc(r.gradeLabel)}</span>
            </div>
            <div class="pop-name">${esc(r.cardName)}</div>
            <div class="pop-sub">${esc(r.setName)} · First by <b>${esc(r.firstTrainer)}</b></div>
          </div>
          <div style="font-weight:900;color:var(--win);font-size:13px">${money(r.price)}</div>
        </div>`).join('');
      grid.querySelectorAll('[data-pop-i]').forEach((el) => {
        el.onclick = () => {
          const r = entries[+el.dataset.popI];
          if (r) openZoomCard({ imgUrl: r.large || r.img, name: r.cardName, variant: `${r.gradeLabel} · POP ${r.pop}`, price: r.price, setName: r.setName, source: `Global Pop Report (First by ${r.firstTrainer})` });
        };
      });
    } catch {
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1">Could not load Pop Report right now.</div>';
    }
  }

  // =========================================================================
  // 🔥 4. Card Shop Trade-Up Machine (3–5 Cards → 1 Higher-Tier Mystery Hit/Slab)
  // =========================================================================
  const tradeUpSelected = new Set();
  function renderTradeUpUI() {
    const grid = $('#tradeUpPickerGrid');
    const bar = $('#tradeUpStatus');
    const runBtn = $('#tradeUpRunBtn');
    if (!grid) return;
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    for (const k of [...tradeUpSelected]) {
      if (!binder[k] || lockedSet.has(k)) tradeUpSelected.delete(k);
    }
    const allEntries = Object.values(binder);
    const lockedCount = allEntries.filter((e) => e && lockedSet.has(e.id)).length;
    const items = allEntries.filter((e) => e && !lockedSet.has(e.id)).sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    const selList = [...tradeUpSelected].map((k) => binder[k]).filter(Boolean);
    const totalIn = selList.reduce((a, e) => a + (Number(e.price) || 0), 0);
    const ready = selList.length >= 3 && selList.length <= 5;
    if (runBtn) {
      runBtn.disabled = !ready;
      runBtn.textContent = ready
        ? `🔥 Trade Up ${selList.length} Cards (${money(totalIn)})!`
        : `🔥 Trade Up (${selList.length}/3–5)`;
    }
    if (bar) {
      bar.innerHTML = ready
        ? `<div>Selected <b>${selList.length} cards</b> worth <b style="color:var(--yellow)">${money(totalIn)}</b> · Potential Grail Jackpot: <b style="color:var(--win)">${money(totalIn * 3)} – ${money(totalIn * 5)}+</b></div>`
        : `<div class="muted small">Pick <b>3 to 5 cards</b> below (${items.length} unlocked available${lockedCount ? ` · 🔒 ${lockedCount} locked hidden` : ''}). Higher trade-in value unlocks bigger chases &amp; graded slabs!</div>`;
    }
    if (items.length < 3) {
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1">You need at least <b>3 unlocked cards</b> in your Binder to use the Trade-Up Machine — rip a Battle or Daily Pack first!</div>';
      return;
    }
    grid.innerHTML = items.slice(0, 120).map((e) => {
      const sel = tradeUpSelected.has(e.id);
      const sm = slabMeta(e);
      const slabCaseCls = sm ? `is-slab-card slab-case-${sm.grader.toLowerCase()} ${sm.cardCls || ''}` : '';
      return `<div class="bcard selectable ${sel ? 'selected' : ''} ${slabCaseCls}" data-tu-key="${esc(e.id)}">
        <span class="sel-check">${sel ? '✓' : ''}</span>
        ${sm ? compactSlabHeaderHTML(sm, e) : ''}
        <div class="bframe ${sm ? 'slab-well' : ''}"><img src="${esc(hdImg(e.large || e.img, e.img))}" alt="${esc(e.name)}" loading="lazy"></div>
        <div class="meta"><span class="n">${esc(e.name)}</span><span class="p">${money(e.price)}</span></div>
        <div class="meta"><span class="n">${esc(e.set || '')}</span>${e.qty > 1 ? `<span class="qty">×${e.qty}</span>` : ''}</div>
      </div>`;
    }).join('');
    grid.querySelectorAll('[data-tu-key]').forEach((el) => {
      el.onclick = () => {
        const k = el.dataset.tuKey;
        if (tradeUpSelected.has(k)) tradeUpSelected.delete(k);
        else if (tradeUpSelected.size < 5) tradeUpSelected.add(k);
        else showToast('Maximum 5 cards per Trade-Up!', 'info');
        renderTradeUpUI();
      };
    });
  }
  function autoPickTradeUp() {
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const unlocked = Object.values(binder).filter((e) => e && !lockedSet.has(e.id));
    const items = unlocked
      .filter((e) => !e.grade)
      .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    const pool = items.length >= 3 ? items : unlocked.sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
    tradeUpSelected.clear();
    pool.slice(0, Math.min(5, pool.length)).forEach((e) => tradeUpSelected.add(e.id));
    renderTradeUpUI();
  }
  async function runTradeUp() {
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const keys = [...tradeUpSelected].filter((k) => binder[k] && !lockedSet.has(k));
    if (keys.length < 3 || keys.length > 5) return;
    const inputTotal = keys.reduce((a, k) => a + (Number(binder[k].price) || 0), 0);
    const rev = $('#tradeUpRevealWrap');
    const runBtn = $('#tradeUpRunBtn');
    if (runBtn) runBtn.disabled = true;
    if (rev) {
      rev.classList.remove('hidden');
      rev.innerHTML = `<div class="empty"><span class="spinner"></span>Forging ${keys.length} cards (${money(inputTotal)}) in the Trade-Up Machine…</div>`;
    }
    try {
      // Remove 1 copy of each traded-in card
      for (const k of keys) {
        if (binder[k].qty > 1) { binder[k].qty--; S.dirtyBinder.add(k); }
        else { delete binder[k]; S.dirtyBinder.delete(k); S.deletedBinder.add(k); }
      }
      save('ppb_binder', binder);
      tradeUpSelected.clear();

      const roll = P.rollTradeUp(inputTotal);
      const candidateSetIds = ['sv3pt5', 'swsh12pt5', 'sv8pt5', 'swsh7', 'sv10', 'me55', 'xy12', 'base1'].filter((id) => S.sets.some((s) => s.id === id));
      const pickIds = candidateSetIds.length ? candidateSetIds.slice(0, 4) : S.sets.slice(0, 2).map((s) => s.id);
      const preps = [];
      for (const sid of pickIds) {
        try { preps.push(await getPreparedSet(sid)); } catch {}
      }
      const allPool = preps.flatMap((pr) => pr.cards.map((c) => ({ card: c, set: pr.set })));
      if (!allPool.length) throw new Error('No cards loaded');

      // Find card closest to targetVal (accounting for ~2.5x slab multiplier if forging a slab)
      const desiredRaw = roll.forceSlab ? Math.max(1, roll.targetVal / 2.6) : roll.targetVal;
      const sorted = allPool.slice().sort((a, b) => Math.abs(a.card.pN - desiredRaw) - Math.abs(b.card.pN - desiredRaw));
      const band = sorted.slice(0, Math.min(18, sorted.length));
      const chosen = band[Math.floor(Math.random() * band.length)];

      let finalPrice = chosen.card.pN;
      let revealVisual = '';
      let labelOut = chosen.card.name;
      if (roll.forceSlab) {
        const graderId = ['PSA', 'PSA', 'BGS', 'CGC', 'TAG'][Math.floor(Math.random() * 5)];
        const era = P.eraOfSet(chosen.set);
        let gradeRes = P.rollGrade(chosen.card.pN, graderId, era);
        if (Math.random() < roll.gemBoost && gradeRes.grade < 10) {
          const retry = P.rollGrade(chosen.card.pN, graderId, era);
          if (retry.gradedPrice > gradeRes.gradedPrice) gradeRes = retry;
        }
        const { variantStr } = addGradedSlabToBinder(chosen.card, chosen.set, gradeRes);
        finalPrice = gradeRes.gradedPrice;
        labelOut = `${variantStr} ${chosen.card.name}`;
        revealVisual = realSlabHTML({
          imgUrl: chosen.card.images?.large || chosen.card.images?.small,
          name: chosen.card.name, set: chosen.set.name, number: chosen.card.number,
          grader: gradeRes.grader, disp: gradeRes.disp, blackLabel: !!gradeRes.blackLabel,
          pristine: !!gradeRes.pristine, tagScore: gradeRes.tagScore, cert: gradeRes.cert, subgrades: gradeRes.subgrades,
        });
      } else {
        const pullObj = {
          card: { id: chosen.card.id, name: chosen.card.name, number: chosen.card.number, rarity: chosen.card.displayRarity, images: chosen.card.images, tcgUrl: chosen.card.tcgUrl, updatedAt: chosen.card.updatedAt, setName: chosen.set.name },
          tier: chosen.card.tier, reverse: false, rareSlot: true, price: chosen.card.pN,
          variant: chosen.card.pNInfo?.variant || 'Normal', source: chosen.card.pNInfo?.source || 'TCGplayer',
          breakdown: chosen.card.pNInfo?.breakdown || null,
        };
        addToBinder([pullObj], chosen.set.name);
        recordHitFeed([pullObj], chosen.set.name, { skipBroadcast: true });
        if (finalPrice >= 15 || roll.tier === 'grail') {
          broadcastGlobalHit({
            action: 'forged',
            kind: 'tradeup',
            name: chosen.card.name,
            set: chosen.set.name,
            rarity: chosen.card.displayRarity || '',
            tier: chosen.card.tier || 'special',
            price: finalPrice,
            img: chosen.card.images?.small || '',
            large: chosen.card.images?.large || chosen.card.images?.small || '',
            badge: '🔥 TRADE-UP',
          });
        }
        revealVisual = `<img src="${esc(img(chosen.card.images?.large || chosen.card.images?.small))}" alt="${esc(chosen.card.name)}" style="width:210px;border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.7)">`;
      }

      const delta = finalPrice - inputTotal;
      addCollectorXP(45, 'Trade-Up Machine');
      if (roll.tier === 'grail' || delta >= 40) triggerDramaReveal();
      else { Confetti.burst(85); SFX.hit(roll.tier === 'upgrade' ? 'ultra' : 'holo', finalPrice); }

      if (rev) {
        rev.innerHTML = `<div class="panel" style="display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center">
          <div class="k" style="color:${roll.tier === 'grail' ? 'var(--yellow)' : roll.tier === 'upgrade' ? 'var(--win)' : 'var(--muted)'}">${esc(roll.label)}</div>
          ${revealVisual}
          <div><b>${esc(labelOut)}</b> (${esc(chosen.set.name)}) · Value <b style="color:var(--win)">${money(finalPrice)}</b></div>
          <div class="grade-delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : '-'}${money(Math.abs(delta))} vs ${money(inputTotal)} traded in</div>
        </div>`;
      }
      updateBinderBadge();
      renderTradeUpUI();
      scheduleCloudSync();
      showToast(`🔥 Trade-Up Forged: ${labelOut} (${money(finalPrice)})!`, delta >= 0 ? 'win' : 'info');
    } catch (e) {
      if (rev) rev.innerHTML = `<div class="empty">Trade-Up failed: ${esc(e.message)}</div>`;
      renderTradeUpUI();
    }
  }

  // =========================================================================
  // 🗓️ 5. Weekly Community "Set of the Week" Pack-Off
  // =========================================================================
  function getWeeklyState() {
    return load('ppb_weekly_state', {});
  }
  async function renderWeeklyUI() {
    const hero = $('#weeklyHero');
    const boardEl = $('#weeklyBoardList');
    if (!hero || !boardEl) return;
    const ch = P.currentWeeklyChallenge();
    const setObj = S.sets.find((s) => s.id === ch.setId);
    const packArt = P.realPackArtUrl ? P.realPackArtUrl(ch.setId, 0) : '';
    const days = Math.floor(ch.msLeft / 86400000);
    const hrs = Math.floor((ch.msLeft % 86400000) / 3600000);
    const st = getWeeklyState();
    const played = st[String(ch.weekSlot)] || null;

    hero.innerHTML = `
      ${packArt ? `<img class="weekly-pack-art" src="${esc(img(packArt))}" alt="${esc(ch.setName)} Booster Pack" onerror="this.remove()">` : ''}
      <div style="flex:1;min-width:0">
        <span class="pill god-pill">🗓️ SET OF THE WEEK · RESETS IN ${days}d ${hrs}h</span>
        <h2 style="margin:6px 0 4px">${esc(ch.setName)} — 3-Pack Community Pack-Off</h2>
        <div class="muted small">${esc(ch.tagline)} Everyone gets <b>1 FREE 3-Pack Entry per week</b> — keep every card you pull &amp; climb the global podium!</div>
        <div class="weekly-prizes">
          <span class="wp-pill" style="color:var(--yellow)">🥇 1st Place: +$250</span>
          <span class="wp-pill" style="color:#cfd9ff">🥈 2nd Place: +$150</span>
          <span class="wp-pill" style="color:#f5a97f">🥉 3rd Place: +$75</span>
        </div>
        ${played
          ? `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="pill live">✓ Weekly Entry Submitted · Score ${money(played.totalVal)}</span><span class="muted small">Come back next week for the new featured set!</span></div>`
          : `<button id="weeklyPlayBtn" type="button" class="btn primary big" style="max-width:340px">🎁 Rip Free 3-Pack Weekly Entry!</button>`}
      </div>`;
    $('#weeklyPlayBtn')?.addEventListener('click', playWeeklyChallenge);

    try {
      const data = await fetch('/api/weekly').then((r) => r.json());
      const rows = data.leaderboard || [];
      if (!rows.length) {
        boardEl.innerHTML = '<div class="empty">No entries yet this week — rip your free 3-Pack Entry above to claim <b>🥇 #1 (+$250)</b>!</div>';
        return;
      }
      const meName = currentTrainerName().toLowerCase();
      boardEl.innerHTML = rows.map((r, i) => `
        <div class="lb-row ${r.trainer.toLowerCase() === meName ? 'me' : ''}">
          <div class="lb-rank">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '#' + (i + 1)}</div>
          <div class="lb-user">
            ${r.bestImg ? `<img src="${esc(img(r.bestImg))}" alt="" style="border-radius:4px;width:28px;height:38px;object-fit:cover">` : ''}
            <div style="min-width:0">
              <div class="lb-name">${esc(r.trainer)}</div>
              <div class="lb-sub">Best pull: ${esc(r.bestCard || '—')} (${money(r.bestPrice || 0)})</div>
            </div>
          </div>
          <div class="lb-val">${money(r.totalVal)}</div>
        </div>`).join('');
    } catch {
      boardEl.innerHTML = '<div class="empty">Could not load Weekly Podium right now.</div>';
    }
  }

  async function playWeeklyChallenge() {
    const ch = P.currentWeeklyChallenge();
    const st = getWeeklyState();
    if (st[String(ch.weekSlot)]) {
      showToast('You already submitted your free entry this week!', 'info');
      return;
    }
    const btn = $('#weeklyPlayBtn');
    const rev = $('#weeklyRevealWrap');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>Opening 3 Weekly Packs…'; }
    try {
      const prep = await getPreparedSet(ch.setId);
      const packs = [P.openPack(prep), P.openPack(prep), P.openPack(prep)];
      const allPulls = packs.flat();
      markNewPulls(allPulls);
      addToBinder(allPulls, prep.set.name);
      const totalVal = +allPulls.reduce((a, p) => a + p.price, 0).toFixed(2);
      const best = allPulls.slice().sort((a, b) => b.price - a.price)[0];

      const sub = await fetch('/api/weekly/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trainer: currentTrainerName(),
          totalVal,
          bestCard: best?.card?.name || '',
          bestPrice: best?.price || 0,
          bestImg: best?.card?.images?.small || '',
        }),
      }).then((r) => r.json());

      const rank = sub.rank || 99;
      const prize = rank === 1 ? 250 : rank === 2 ? 150 : rank === 3 ? 75 : 0;
      if (prize > 0) {
        addBankroll(prize);
        SFX.cash();
      }
      st[String(ch.weekSlot)] = { totalVal, rank, prize, at: Date.now() };
      save('ppb_weekly_state', st);
      addCollectorXP(60, 'Weekly Pack-Off');
      Confetti.burst(prize > 0 ? 150 : 90);
      SFX.hit(totalVal >= 40 ? 'special' : 'ultra', totalVal);

      if (rev) {
        rev.classList.remove('hidden');
        const topPulls = allPulls.slice().sort((a, b) => b.price - a.price).slice(0, 12);
        rev.innerHTML = `<div class="panel">
          <div class="modes-head" style="margin-bottom:10px">
            <div>
              <h3 style="margin:0">🎉 Weekly Entry Score: <span style="color:var(--win)">${money(totalVal)}</span> · Currently <b>#${rank}</b>!</h3>
              <div class="muted small">${prize > 0 ? `🏆 Top-3 Podium Bonus Awarded: <b>+$${prize}</b> cash! ` : ''}All ${allPulls.length} pulled cards added to your Binder!</div>
            </div>
          </div>
          <div class="cards">${topPulls.map((p, i) => cardHTML({ ...p, flipped: true }, i)).join('')}</div>
        </div>`;
        rev.querySelectorAll('.inspect-btn').forEach((ib) => {
          ib.onclick = () => { const p = topPulls[+ib.dataset.inspect]; if (p) openZoomPull(p, prep.set.name); };
        });
      }
      renderWeeklyUI();
      scheduleCloudSync();
      showToast(`🗓️ Weekly Pack-Off: ${money(totalVal)} (Rank #${rank}${prize ? ` · +$${prize}!` : ''})`, 'win');
    } catch (e) {
      showToast('Weekly Pack-Off error: ' + e.message, 'warn');
      if (btn) { btn.disabled = false; btn.textContent = '🎁 Rip Free 3-Pack Weekly Entry!'; }
    }
  }

  // =========================================================================
  // 📈 6. Dynamic TCG "Market Movers" Terminal (Buy the Dip / Sell the Boom)
  // =========================================================================
  function openMarketModal() {
    const modal = $('#marketModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    renderMarketModalUI();
  }

  function jumpToShopSetForDip(setId) {
    $('#marketModal')?.classList.add('hidden');
    switchTab('modes');
    S.modes.sub = 'box';
    $('#subModePick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sm === 'box'));
    if (setId && S.sets.some((s) => s.id === setId)) {
      S.modes.setId = setId;
      if ($('#modeSetSelect')) $('#modeSetSelect').value = setId;
    }
    initModesView();
  }

  function renderMarketModalUI() {
    const body = $('#marketModalBody');
    const mv = getMarketMovers();
    if (!body || !mv) return;
    const secs = Math.max(0, Math.floor(mv.msLeft / 1000));
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');

    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const boomingEntries = [];
    let totalBoomBonus = 0;
    let waveSlabCount = 0;

    for (const e of Object.values(binder)) {
      if (!e) continue;
      const bonus = marketSellBonusInfo(e);
      if (bonus) {
        const base = Number(e.price) || 0;
        const sellVal = effectiveSellPrice(e);
        const qty = Math.max(1, Number(e.qty) || 1);
        const extra = +((sellVal - base) * qty).toFixed(2);
        totalBoomBonus += extra;
        boomingEntries.push({ entry: e, bonus, sellVal, extra, locked: lockedSet.has(e.id) });
      }
      if ((Number(e.grade) || 0) > 0) {
        const sm = slabMeta(e);
        const gr = e.grader || sm?.grader || '';
        if (gr === mv.slabWave.grader) waveSlabCount += (e.qty || 1);
      }
    }
    boomingEntries.sort((a, b) => b.sellVal - a.sellVal);

    const sealedItems = getSealedVault();
    const boomingSealed = sealedItems.filter((it) => {
      const setObj = S.sets.find((s) => s.id === it.setId) || { id: it.setId, name: it.setName };
      return P.isSetInMarketEvent(setObj, mv.boom);
    });

    const dipSets = (mv.dip.setIds || [])
      .map((id) => S.sets.find((s) => s.id === id))
      .filter(Boolean)
      .slice(0, 6);
    const boomSets = (mv.boom.setIds || [])
      .map((id) => S.sets.find((s) => s.id === id))
      .filter(Boolean)
      .slice(0, 6);

    body.innerHTML = `
      <div class="mkt-cycle-bar">
        <span>🌐 Live Global Market Cycle <b>#${mv.slot}</b> · Synced for all trainers</span>
        <span class="mkt-countdown">⏱️ Rotates in <b>${mm}:${ss}</b></span>
      </div>

      <div class="mkt-grid">
        <div class="mkt-card mkt-boom">
          <div class="mkt-kicker">📈 SECTOR BULL BOOM · +${mv.boom.pct}% PAYOUT</div>
          <h3>${mv.boom.emoji} ${esc(mv.boom.short)}</h3>
          <p class="muted small">${esc(mv.boom.headline)}</p>
          <div class="mkt-tags">
            ${(boomSets.length ? boomSets.map((s) => s.name) : (mv.boom.setNames || [])).map((n) => `<span class="mkt-set-tag">🔥 ${esc(n)}</span>`).join('')}
          </div>
          <div class="mkt-stat-box">
            You hold <b>${boomingEntries.length}</b> boosted Binder entries${boomingSealed.length ? ` &amp; <b>${boomingSealed.length}</b> booming Sealed items` : ''}${totalBoomBonus > 0 ? ` (<b>+${money(totalBoomBonus)}</b> extra bonus value!)` : ''}.
          </div>
          <div class="mkt-actions">
            <button type="button" class="btn small primary" id="mktGoBinderBoomBtn">💰 Cash Out in Binder →</button>
            ${boomingSealed.length ? `<button type="button" class="btn small" id="mktGoSealedBoomBtn">💼 Sell Sealed (+${mv.boom.pct}%) →</button>` : ''}
          </div>
        </div>

        <div class="mkt-card mkt-dip">
          <div class="mkt-kicker">📉 REPRINT / RESTOCK DIP · -${mv.dip.pct}% OFF</div>
          <h3>${mv.dip.emoji} ${esc(mv.dip.short)}</h3>
          <p class="muted small">${esc(mv.dip.headline)}</p>
          <div class="mkt-dip-btns">
            ${(dipSets.length ? dipSets : [{ id: mv.dip.sampleSet, name: (mv.dip.setNames || ['Featured Set'])[0] }]).map((s) => `
              <button type="button" class="btn xs green" data-mkt-dip-set="${esc(s.id)}">📦 Shop ${esc(s.name)} (-${mv.dip.pct}%)</button>
            `).join('')}
          </div>
          <div class="mkt-stat-box">
            Applies automatically to <b>Single Packs</b>, <b>6-Pack Bundles</b>, <b>36-Pack Booster Boxes</b>, <b>Pack Battles</b> &amp; <b>Sealed Vault</b> buys!
          </div>
          <div class="mkt-actions">
            <button type="button" class="btn small primary" data-mkt-dip-set="${esc(mv.dip.sampleSet)}">🛒 Buy / Rip the Dip →</button>
            <button type="button" class="btn small" id="mktGoSealedDipBtn">💼 Stock Sealed Vault →</button>
          </div>
        </div>

        <div class="mkt-card mkt-wave">
          <div class="mkt-kicker">${mv.slabWave.emoji} GRADED SLAB WAVE · +${mv.slabWave.pct}%</div>
          <h3>${mv.slabWave.emoji} ${esc(mv.slabWave.short)}</h3>
          <p class="muted small">${esc(mv.slabWave.headline)}</p>
          <div class="mkt-stat-box">
            You currently hold <b>${waveSlabCount}</b> <b>${esc(mv.slabWave.grader)}</b> graded slab${waveSlabCount === 1 ? '' : 's'} eligible for the +${mv.slabWave.pct}% cash-out wave.
          </div>
          <div class="mkt-actions">
            <button type="button" class="btn small" id="mktGoSlabsBtn">🏆 View My Slabs →</button>
          </div>
        </div>
      </div>

      <div class="mkt-holdings-sec">
        <div class="mkt-holdings-head">
          <b>🔥 Your Boosted Binder Cards &amp; Slabs Right Now (${boomingEntries.length})</b>
          <span class="muted small">Tap Sell for instant boosted payout (🔒 Locked cards stay protected)</span>
        </div>
        ${boomingEntries.length ? `<div class="mkt-holdings-list">
          ${boomingEntries.slice(0, 8).map(({ entry: e, bonus, sellVal, locked }) => `
            <div class="mkt-hold-row">
              <img src="${esc(hdImg(e.large || e.img, e.img))}" alt="${esc(e.name)}" loading="lazy">
              <div style="min-width:0;flex:1">
                <div style="font-weight:800;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(e.name)} ${e.qty > 1 ? `<span class="muted">×${e.qty}</span>` : ''}</div>
                <div class="muted" style="font-size:11px">${esc(e.set || '')} · Base ${money(e.price)} → <b style="color:var(--win)">${money(sellVal)}</b> (${esc(bonus.tag)})</div>
              </div>
              ${locked
                ? `<span class="pill" style="font-size:10.5px">🔒 Locked</span>`
                : `<button type="button" class="btn xs green" data-mkt-quick-sell="${esc(e.id)}">Sell ${money(sellVal)}</button>`}
            </div>
          `).join('')}
        </div>` : `<div class="empty" style="padding:14px">You don't own cards from <b>${esc(mv.boom.short)}</b> or <b>${esc(mv.slabWave.grader)}</b> slabs yet — buy discounted <b>${esc(mv.dip.short)}</b> packs above and wait for the next market boom!</div>`}
      </div>`;

    body.querySelectorAll('[data-mkt-dip-set]').forEach((btn) => {
      btn.onclick = () => jumpToShopSetForDip(btn.dataset.mktDipSet);
    });
    $('#mktGoBinderBoomBtn')?.addEventListener('click', () => {
      $('#marketModal')?.classList.add('hidden');
      S.binderFilter = 'all';
      S.binderSet = 'all';
      switchTab('binder');
    });
    $('#mktGoSealedBoomBtn')?.addEventListener('click', () => {
      $('#marketModal')?.classList.add('hidden');
      S.binderNinePocket = false;
      S.binderShelfMode = false;
      S.binderFilter = 'sealed';
      $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'sealed'));
      switchTab('binder');
    });
    $('#mktGoSealedDipBtn')?.addEventListener('click', () => {
      $('#marketModal')?.classList.add('hidden');
      switchTab('modes');
      S.modes.sub = 'sealed';
      $('#subModePick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sm === 'sealed'));
      renderModesUI();
    });
    $('#mktGoSlabsBtn')?.addEventListener('click', () => {
      $('#marketModal')?.classList.add('hidden');
      S.binderFilter = 'graded';
      $('#binderFilter')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.bf === 'graded'));
      switchTab('binder');
    });
    body.querySelectorAll('[data-mkt-quick-sell]').forEach((btn) => {
      btn.onclick = () => {
        sellCard(btn.dataset.mktQuickSell);
        renderMarketModalUI();
      };
    });
  }

  // =========================================================================
  // 💌 7. Async Family Gift Drops & Offline Trade Mailbox
  // =========================================================================
  const mailState = {
    tab: 'inbox',
    trainers: [],
    incoming: [],
    outgoing: [],
    recipientUid: '',
    prefillTrainer: null,
    wrapTheme: 'gold',
    giftType: 'booster_pack',
    giftSetId: 'sv3pt5',
    giftCardKey: '',
    giftSealedIdx: 0,
    giftNote: '',
    tradeTargetIdx: 0,
    tradeOfferKeys: new Set(),
    tradeCash: 0,
    tradeNote: '',
  };

  function hasOakCarePackage() {
    return !load('ppb_oak_gift_v1', 0);
  }

  async function registerMyMailDirectory() {
    const user = window.PokeCloud?.getUser?.();
    if (!user || !user.uid) return;
    try {
      const c = getCosmeticsState();
      const info = P.xpLevelInfo(c.xp);
      const st = loadStats();
      const showcase = buildMyShowcasePayload();
      const bestPull = (st.bestPull && st.bestPull.name)
        ? st.bestPull
        : (showcase[0] ? { name: showcase[0].name, price: showcase[0].price, img: showcase[0].img, set: showcase[0].set } : null);
      const resp = await fetch('/api/mail/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: user.uid,
          name: ($('#playerName')?.value || '').trim() || user.displayName || 'Trainer',
          photoURL: user.photoURL || '',
          level: info.level || 1,
          rankName: info.rankName || 'Rookie Ripper',
          playmat: c.playmat || 'default',
          title: getEquippedTitle(),
          badges: getBadges(),
          trophies: getEarnedTrophiesList(),
          showcase,
          netWorth: totalNetWorth(),
          bestPullPrice: Number(bestPull?.price) || 0,
          bestPullName: bestPull?.name || '',
          bestPullImg: bestPull?.img || '',
          bestPullSet: bestPull?.set || '',
          luckPct: currentLuckPct(),
          wins: st.wins || 0,
          battles: st.battles || 0,
          bestStreak: st.bestStreak || 0,
          vendorClaimed: getVendorClaimed(),
        }),
      });
      const data = await resp.json().catch(() => null);
      const srvVc = data?.trainer?.vendorClaimed;
      const todayKey = vendorDateKey();
      if (srvVc && srvVc.date === todayKey && Array.isArray(srvVc.slots)) {
        const cur = getVendorClaimed();
        const mergedSlots = [...new Set([...cur.slots, ...srvVc.slots])];
        if (mergedSlots.length !== cur.slots.length) {
          save('ppb_vendor_claimed', { date: todayKey, slots: mergedSlots });
          updateVendorBadge();
          if (S.modes?.sub === 'vendor' && $('#view-modes')?.classList.contains('active')) {
            renderVendorTableUI();
          }
        }
      }
    } catch {}
  }

  document.addEventListener('click', (ev) => {
    const btn = ev.target?.closest?.('#lbRefreshBtn');
    if (!btn) return;
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = '↻ Syncing…';
    Promise.allSettled([flushCloudSyncNow(), refreshLeaderboardMeta()]).finally(() => {
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = orig;
      }, 500);
    });
  });

  async function refreshMailBadge() {
    const badge = $('#mailBadge');
    if (!badge) return;
    let count = hasOakCarePackage() ? 1 : 0;
    const user = window.PokeCloud?.getUser?.();
    if (user && user.uid) {
      try {
        const res = await fetch(`/api/mail/inbox?uid=${encodeURIComponent(user.uid)}`).then((r) => r.ok ? r.json() : null);
        if (res && typeof res.unreadCount === 'number') {
          count += res.unreadCount;
          mailState.incoming = res.incoming || [];
          mailState.outgoing = res.outgoing || [];
        }
      } catch {}
    }
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count <= 0);
  }

  function mergeMailCardsIntoBinder(cards) {
    if (!Array.isArray(cards) || !cards.length) return [];
    const binder = load('ppb_binder', {});
    const addedNames = [];
    for (const raw of cards) {
      if (!raw || !raw.id || !raw.name) continue;
      const key = String(raw.id);
      const addQty = Math.max(1, Number(raw.qty) || 1);
      if (binder[key]) {
        binder[key].qty = (binder[key].qty || 1) + addQty;
        binder[key].last = Date.now();
      } else {
        binder[key] = {
          ...raw,
          id: key,
          qty: addQty,
          last: Date.now(),
        };
      }
      markBinderDirty(key);
      addedNames.push(raw.name);
    }
    save('ppb_binder', binder);
    updateBinderBadge();
    updateEraPassportBadge();
    recordNetWorthPoint();
    scheduleCloudSync();
    return addedNames;
  }

  async function unwrapAndRipGiftPack(setId, senderName = 'Family') {
    let tries = 0;
    while (!S.sets.length && tries < 25) {
      await new Promise((r) => setTimeout(r, 120));
      tries++;
    }
    const validId = S.sets.some((s) => s.id === setId) ? setId : (S.sets.find((s) => s.id === 'sv3pt5')?.id || S.sets[0]?.id || 'sv3pt5');
    try {
      const prep = await getPreparedSet(validId);
      $('#mailModal')?.classList.add('hidden');
      // Set target set & invalidate any in-flight initModesView BEFORE switching tabs
      // so initModesView cannot resolve for the old set and wipe out S.modes.activeRip!
      modesLoadToken++;
      S.modes.sub = 'box';
      S.modes.setId = prep.set.id;
      S.modes.prep = prep;
      S.modes.box = null;
      if ($('#modeSetSelect')) $('#modeSetSelect').value = prep.set.id;
      $('#subModePick')?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sm === 'box'));
      syncQuickSetActive('#modeQuickSets', prep.set.id);

      const { pulls, triggeredHot } = openPackWithPity(prep, false);
      recordQuest('packs', 1);
      for (const p of pulls) { if (p.price >= 10) recordQuest('hit10', 1); }
      addToBinder(pulls, prep.set.name);
      recordHitFeed(pulls, prep.set.name);
      addCollectorXP(25, 'Unwrapped Gift Pack');
      recordNetWorthPoint();
      checkGlobalAchievements();
      scheduleCloudSync();

      Confetti.burst(115);
      SFX.rip();
      mountActiveBoxRip({
        pulls,
        prep,
        slotIdx: -1,
        packNum: 1,
        totalPacks: 1,
        fromBox: false,
        fromSealed: false,
        isFree: false,
        costPaid: 0,
        triggeredHot,
        tactile: true,
        variantIdx: S.modes.singleRipCount++,
      });
      preloadPulls(pulls);

      // Activate Shop view directly without letting initModesView reset the gift rip
      S.modes.hunting = false;
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x.dataset.view === 'modes'));
      document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-modes'));
      syncArenaBodyClass();
      renderModesUI();
      showToast(`🎁 Unwrapped ${prep.set.name} Gift Pack from ${senderName}! Slide to tear & flip your hits!`, 'win');
      setTimeout(() => $('#boxLastWrap')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 90);
    } catch (e) {
      showToast('Could not open gift pack: ' + e.message, 'warn');
    }
  }

  function matchBinderKeyForRequest(reqCard, binder, lockedSet) {
    if (!reqCard || !binder) return '';
    if (reqCard.id && binder[reqCard.id] && !lockedSet.has(reqCard.id)) return reqCard.id;
    const found = Object.entries(binder).find(([k, e]) => e
      && !lockedSet.has(k)
      && (e.name === reqCard.name)
      && ((Number(e.grade) || 0) === (Number(reqCard.grade) || 0))
      && ((e.grader || '') === (reqCard.grader || '')));
    return found ? found[0] : '';
  }

  async function openMailModal(initialTab = 'inbox', prefillRecipient = null) {
    const modal = $('#mailModal');
    if (!modal) return;
    mailState.tab = initialTab || 'inbox';
    if (prefillRecipient && prefillRecipient.uid) {
      mailState.prefillTrainer = prefillRecipient;
      mailState.recipientUid = prefillRecipient.uid;
      mailState.tradeTargetIdx = 0;
    }
    modal.classList.remove('hidden');
    const body = $('#mailModalBody');
    if (body) body.innerHTML = '<div class="empty"><span class="spinner"></span>Loading Family Mailbox…</div>';

    const user = window.PokeCloud?.getUser?.();
    if (user && user.uid) {
      await registerMyMailDirectory();
      try {
        const [trRes, inRes] = await Promise.all([
          fetch(`/api/mail/trainers?uid=${encodeURIComponent(user.uid)}`).then((r) => r.ok ? r.json() : { trainers: [] }),
          fetch(`/api/mail/inbox?uid=${encodeURIComponent(user.uid)}`).then((r) => r.ok ? r.json() : { incoming: [], outgoing: [] }),
        ]);
        mailState.trainers = trRes.trainers || [];
        mailState.incoming = inRes.incoming || [];
        mailState.outgoing = inRes.outgoing || [];
      } catch {}
    } else {
      mailState.trainers = [];
      mailState.incoming = [];
      mailState.outgoing = [];
    }

    if (mailState.prefillTrainer && !mailState.trainers.some((t) => t.uid === mailState.prefillTrainer.uid)) {
      if (!user || mailState.prefillTrainer.uid !== user.uid) {
        mailState.trainers.unshift(mailState.prefillTrainer);
      }
    }
    if (!mailState.recipientUid && mailState.trainers.length) {
      mailState.recipientUid = mailState.trainers[0].uid;
    }
    refreshMailBadge();
    renderMailModalUI();
  }

  function getGiftWrapMeta(id) {
    const wraps = P.GIFT_WRAPS || [];
    return wraps.find((w) => w.id === id) || wraps[0] || { id: 'gold', name: 'Holiday Gold Ribbon', emoji: '🎄', grad: 'linear-gradient(135deg, #8f6200, #ffd84a 48%, #b8222e)', border: '#fff0a6' };
  }

  function renderMailModalUI() {
    const body = $('#mailModalBody');
    if (!body) return;
    const user = window.PokeCloud?.getUser?.();
    const pendingCount = (hasOakCarePackage() ? 1 : 0) + (mailState.incoming || []).filter((m) => m.status === 'pending').length;

    const tabsHtml = `
      <div class="mail-tabs">
        <button type="button" class="mail-tab-btn ${mailState.tab === 'inbox' ? 'on' : ''}" data-mail-tab="inbox">📥 Inbox${pendingCount ? ` <span class="mail-tab-pill">${pendingCount}</span>` : ''}</button>
        <button type="button" class="mail-tab-btn ${mailState.tab === 'send' ? 'on' : ''}" data-mail-tab="send">🎁 Send Wrapped Gift</button>
        <button type="button" class="mail-tab-btn ${mailState.tab === 'trade' ? 'on' : ''}" data-mail-tab="trade">🤝 Offline Trade Offer</button>
      </div>`;

    let innerHtml = '';
    if (mailState.tab === 'inbox') {
      innerHtml = renderMailInboxTabHTML(user);
    } else if (mailState.tab === 'send') {
      innerHtml = renderMailSendGiftTabHTML(user);
    } else {
      innerHtml = renderMailOfflineTradeTabHTML(user);
    }

    body.innerHTML = tabsHtml + `<div class="mail-tab-pane">${innerHtml}</div>`;

    body.querySelectorAll('[data-mail-tab]').forEach((btn) => {
      btn.onclick = () => {
        mailState.tab = btn.dataset.mailTab;
        renderMailModalUI();
      };
    });
    bindMailModalEvents(body, user);
  }

  function renderMailInboxTabHTML(user) {
    const oakWrap = getGiftWrapMeta('gold');
    const oakHtml = hasOakCarePackage() ? `
      <div class="gift-parcel-card" style="--gw-grad:${oakWrap.grad};--gw-border:${oakWrap.border}">
        <div class="gp-ribbon"></div>
        <div class="gp-body">
          <div class="gp-badge">🎄 STARTER CARE PACKAGE · WRAPPED BOOSTER PACK</div>
          <div class="gp-title">🎁 Mystery Wrapped <b>Pokémon 151</b> Booster Pack from <b>Prof. Oak</b></div>
          <div class="gp-note">“Welcome to PokéPack Battles! Tear open this complimentary 151 Booster Pack on the house — every card you pull goes straight into your Set Binder!”</div>
        </div>
        <div class="gp-actions">
          <button type="button" class="btn primary" id="unwrapOakGiftBtn">🎀 Unwrap &amp; Rip Pack!</button>
        </div>
      </div>` : '';

    const signInHint = !user ? `
      <div class="mail-signin-card">
        <div>
          <b>☁️ Sign in with Google to exchange Family Gifts &amp; Offline Trades!</b>
          <div class="muted small">Once signed in, you and your family appear automatically in the Family Directory so you can drop wrapped Booster Packs, Graded Slabs, or Offline Trade Offers anytime — even when they're offline!</div>
        </div>
        <button type="button" class="btn small primary" id="mailSignInNowBtn">Sign in with Google</button>
      </div>` : '';

    const incomingRows = (mailState.incoming || []).map((m) => {
      if (m.kind === 'gift') {
        const w = getGiftWrapMeta(m.wrapTheme);
        const isPending = m.status === 'pending';
        const giftSummary = m.giftType === 'booster_pack'
          ? `Wrapped <b>${esc(m.payload?.setName || 'Pokémon')}</b> Booster Pack`
          : m.giftType === 'sealed_item'
            ? `Wrapped Sealed <b>${esc(m.payload?.sealed?.setName || 'Product')}</b> (${esc(m.payload?.sealed?.kind === 'box' ? '36-Pack Box' : m.payload?.sealed?.kind === 'bundle' ? '6-Pack Bundle' : 'Booster Pack')})`
            : (isPending ? 'Mystery Wrapped Collector Card / Graded Slab!' : `Unwrapped <b>${esc(m.payload?.card?.name || 'Card')}</b> (${money(m.payload?.card?.price || 0)})`);
        return `
          <div class="gift-parcel-card ${isPending ? '' : 'is-claimed'}" style="--gw-grad:${w.grad};--gw-border:${w.border}">
            <div class="gp-ribbon"></div>
            <div class="gp-body">
              <div class="gp-badge">${w.emoji} ${esc(w.name.toUpperCase())} · FROM ${esc(m.fromName)}</div>
              <div class="gp-title">🎁 ${giftSummary}</div>
              ${m.note ? `<div class="gp-note">“${esc(m.note)}”</div>` : ''}
            </div>
            <div class="gp-actions">
              ${isPending
                ? `<button type="button" class="btn primary small" data-claim-mail="${esc(m.id)}">🎀 Unwrap Gift!</button>`
                : `<span class="pill">✓ Unwrapped</span>`}
            </div>
          </div>`;
      }

      if (m.kind === 'trade_payout' || m.kind === 'trade_refund') {
        const isPending = m.status === 'pending';
        const cards = m.payload?.cards || [];
        const cash = Number(m.payload?.cash) || 0;
        return `
          <div class="trade-mail-card ${isPending ? '' : 'is-claimed'}">
            <div style="flex:1;min-width:0">
              <div class="gp-badge">${m.kind === 'trade_payout' ? '🎉 TRADE ACCEPTED PARCEL' : '↩️ RETURNED ESCROW'} · FROM ${esc(m.fromName)}</div>
              <div style="font-weight:800;margin:3px 0">${esc(m.note || 'Claim your trade items!')}</div>
              <div class="tm-thumbs">
                ${cards.map((c) => `<span class="tm-chip">${c.img ? `<img src="${esc(img(c.img))}" alt="">` : ''}${esc(c.name)}${c.gradeLabel ? ` (${esc(c.gradeLabel)})` : ''} · ${money(c.price)}</span>`).join('')}
                ${cash > 0 ? `<span class="tm-chip cash">+${money(cash)} Cash</span>` : ''}
              </div>
            </div>
            <div>
              ${isPending
                ? `<button type="button" class="btn primary small" data-claim-mail="${esc(m.id)}">📦 Claim Items</button>`
                : `<span class="pill">✓ Claimed</span>`}
            </div>
          </div>`;
      }

      if (m.kind === 'trade_offer') {
        const isPending = m.status === 'pending';
        const binder = load('ppb_binder', {});
        const lockedSet = getLockedSet();
        const matchKey = isPending ? matchBinderKeyForRequest(m.requestedCard, binder, lockedSet) : '';
        const req = m.requestedCard || {};
        return `
          <div class="trade-mail-card ${isPending ? '' : 'is-claimed'}">
            <div style="flex:1;min-width:0">
              <div class="gp-badge">🤝 OFFLINE TRADE OFFER FROM ${esc(m.fromName)}</div>
              ${m.note ? `<div class="gp-note" style="margin:4px 0">“${esc(m.note)}”</div>` : ''}
              <div class="tm-sides">
                <div class="tm-side">
                  <div class="muted small"><b>${esc(m.fromName)} Offers You:</b></div>
                  <div class="tm-thumbs">
                    ${(m.offeredCards || []).map((c) => `<span class="tm-chip">${c.img ? `<img src="${esc(img(c.img))}" alt="">` : ''}${esc(c.name)}${c.gradeLabel ? ` (${esc(c.gradeLabel)})` : ''} · ${money(c.price)}</span>`).join('')}
                    ${m.offeredCash > 0 ? `<span class="tm-chip cash">+${money(m.offeredCash)} Cash</span>` : ''}
                  </div>
                </div>
                <div class="tm-arrow">⇄</div>
                <div class="tm-side">
                  <div class="muted small"><b>For Your Card:</b></div>
                  <div class="tm-thumbs">
                    <span class="tm-chip target">${req.img ? `<img src="${esc(img(req.img))}" alt="">` : ''}${esc(req.name || 'Card')}${req.gradeLabel ? ` (${esc(req.gradeLabel)})` : ''} · ${money(req.price || 0)}</span>
                  </div>
                  ${isPending && !matchKey ? `<div style="color:#ff8b8b;font-size:11px;margin-top:4px">Unlock or own 1 copy of ${esc(req.name || 'this card')} in Binder to accept.</div>` : ''}
                </div>
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              ${isPending
                ? `<button type="button" class="btn small green" data-trade-accept="${esc(m.id)}" ${!matchKey ? 'disabled' : ''}>✓ Accept</button>
                   <button type="button" class="btn small ghost" data-trade-decline="${esc(m.id)}">✕ Decline</button>`
                : `<span class="pill">${esc(m.status.toUpperCase())}</span>`}
            </div>
          </div>`;
      }
      return '';
    }).join('');

    const outgoingRows = (mailState.outgoing || []).map((m) => `
      <div class="trade-mail-card ${m.status === 'pending' ? '' : 'is-claimed'}">
        <div style="flex:1;min-width:0">
          <div class="gp-badge">📤 SENT TO ${esc(m.toName)} · STATUS: ${esc(m.status.toUpperCase())}</div>
          <div class="muted small" style="margin-top:3px">Offered ${(m.offeredCards || []).map((c) => esc(c.name)).join(', ') || 'Cash'}${m.offeredCash > 0 ? ` + ${money(m.offeredCash)}` : ''} ⇄ <b>${esc(m.requestedCard?.name || 'Card')}</b></div>
        </div>
        ${m.status === 'pending' ? `<button type="button" class="btn xs ghost" data-trade-cancel="${esc(m.id)}">↩ Cancel &amp; Reclaim</button>` : ''}
      </div>`).join('');

    const emptyMsg = (!oakHtml && !incomingRows && user)
      ? '<div class="empty">No pending gifts or trade offers right now — switch to <b>🎁 Send Wrapped Gift</b> above to surprise a family member!</div>'
      : '';

    return `
      ${oakHtml}
      ${signInHint}
      ${incomingRows}
      ${emptyMsg}
      ${outgoingRows ? `<div style="margin-top:14px"><b style="font-size:13px">📤 Your Sent Offline Trade Offers</b><div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">${outgoingRows}</div></div>` : ''}
    `;
  }

  function estimatePackGiftCost(setObj) {
    if (!setObj) return 5;
    if (S.prep && S.prep.set?.id === setObj.id) return effectivePackCost(S.prep);
    if (S.modes.prep && S.modes.prep.set?.id === setObj.id) return effectivePackCost(S.modes.prep);
    let base = P.suggestPackCost ? P.suggestPackCost(setObj) : 5;
    const fd = getFlashDeal();
    let bestDisc = fd.discountSet?.id === setObj.id ? fd.discountPct : 0;
    const dip = isSetInDip(setObj);
    if (dip && dip.pct > bestDisc) bestDisc = dip.pct;
    if (bestDisc > 0) base = +(Math.round(base * (1 - bestDisc / 100) * 2) / 2).toFixed(2);
    return Math.max(2, base);
  }

  function renderMailSendGiftTabHTML(user) {
    if (!user) {
      return `<div class="empty">Sign in with Google first to send wrapped Booster Packs, Graded Slabs, or Sealed Boxes to family &amp; friends!<div style="margin-top:10px"><button type="button" class="btn primary small" id="mailSignInNowBtn">Sign in with Google</button></div></div>`;
    }
    const trainers = mailState.trainers || [];
    if (!trainers.length) {
      return `<div class="empty">No other signed-in trainers are in the Family Directory yet! Once a family member signs in with Google (or tap <b>🎁</b> on any trainer on the <b>Ranks</b> Leaderboard), they'll appear right here!</div>`;
    }
    if (!trainers.some((t) => t.uid === mailState.recipientUid)) {
      mailState.recipientUid = trainers[0].uid;
    }
    const wraps = P.GIFT_WRAPS || [];
    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    const unlockedCards = Object.values(binder)
      .filter((e) => e && !lockedSet.has(e.id))
      .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
    const sealedList = getSealedVault();

    if (mailState.giftType === 'binder_card' && (!mailState.giftCardKey || !binder[mailState.giftCardKey] || lockedSet.has(mailState.giftCardKey))) {
      mailState.giftCardKey = unlockedCards[0]?.id || '';
    }
    const selectedSet = S.sets.find((s) => s.id === mailState.giftSetId) || S.sets.find((s) => s.id === 'sv3pt5') || S.sets[0];
    if (selectedSet) mailState.giftSetId = selectedSet.id;
    const packGiftPrice = estimatePackGiftCost(selectedSet);

    let payloadPickerHtml = '';
    if (mailState.giftType === 'booster_pack') {
      const setOpts = S.sets.map((s) => {
        const dip = isSetInDip(s);
        const c = estimatePackGiftCost(s);
        return `<option value="${esc(s.id)}" ${s.id === mailState.giftSetId ? 'selected' : ''}>${esc(s.name)} — ${money(c)}${dip ? ` (📉 -${dip.pct}% DIP!)` : ''}</option>`;
      }).join('');
      const packImg = selectedSet && P.realPackArtUrl ? P.realPackArtUrl(selectedSet.id, 0) : '';
      payloadPickerHtml = `
        <div class="mail-pack-pick">
          ${packImg ? `<img src="${esc(img(packImg))}" alt="" class="mail-pack-thumb" onerror="this.remove()">` : ''}
          <div style="flex:1;min-width:0">
            <label class="muted small" for="mailGiftSetSel">Choose Booster Pack to Buy &amp; Gift-Wrap (Bankroll: <b>${money(getBankroll())}</b>)</label>
            <select id="mailGiftSetSel" style="width:100%;margin-top:4px">${setOpts}</select>
            <div class="muted small" style="margin-top:5px">Recipient gets to tear open the foil wrapper &amp; flip all 10 cards live into their Binder!</div>
          </div>
        </div>`;
    } else if (mailState.giftType === 'binder_card') {
      payloadPickerHtml = unlockedCards.length
        ? `<div class="mail-card-grid">
            ${unlockedCards.slice(0, 36).map((e) => {
              const sm = slabMeta(e);
              const on = mailState.giftCardKey === e.id;
              return `<button type="button" class="mail-pick-card ${on ? 'on' : ''}" data-gift-card="${esc(e.id)}">
                <img src="${esc(hdImg(e.large || e.img, e.img))}" alt="${esc(e.name)}" loading="lazy">
                <div class="mpc-name">${sm ? `<span style="color:var(--yellow)">${esc(sm.grader)} ${esc(sm.disp)}</span> ` : ''}${esc(e.name)}</div>
                <div class="mpc-val">${money(e.price)}${e.qty > 1 ? ` · ×${e.qty}` : ''}</div>
              </button>`;
            }).join('')}
          </div>`
        : `<div class="empty">No unlocked cards in your Binder yet (🔒 Locked cards are hidden for safety).</div>`;
    } else {
      payloadPickerHtml = sealedList.length
        ? `<div class="mail-card-grid">
            ${sealedList.map((it, idx) => {
              const on = mailState.giftSealedIdx === idx;
              const lbl = it.kind === 'box' ? '36-Pk Box' : it.kind === 'bundle' ? '6-Pk Bundle' : 'Sealed Pack';
              return `<button type="button" class="mail-pick-card ${on ? 'on' : ''}" data-gift-sealed="${idx}">
                <div class="mpc-name">💼 ${esc(it.setName)}</div>
                <div class="muted" style="font-size:10.5px">${lbl}</div>
                <div class="mpc-val">${money(it.basePrice || it.paid || 0)}</div>
              </button>`;
            }).join('')}
          </div>`
        : `<div class="empty">Your Sealed Vault is empty — buy sealed boxes or packs in <b>Shop → 💼 Sealed Vault</b> or send a Booster Pack above!</div>`;
    }

    const canSend = (mailState.giftType === 'booster_pack' && getBankroll() >= packGiftPrice)
      || (mailState.giftType === 'binder_card' && !!mailState.giftCardKey)
      || (mailState.giftType === 'sealed_item' && sealedList[mailState.giftSealedIdx]);

    return `
      <div class="mail-form">
        <div class="mail-row-2">
          <div>
            <label class="muted small" for="mailRecipientSel">1. Send To Trainer</label>
            <select id="mailRecipientSel" style="width:100%;margin-top:4px">
              ${trainers.map((t) => `<option value="${esc(t.uid)}" ${t.uid === mailState.recipientUid ? 'selected' : ''}>${esc(t.name)}${t.level ? ` (Lv.${t.level})` : ''}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="muted small">2. Pick Gift Wrap Ribbon</label>
            <div class="mail-wrap-chips" style="margin-top:4px">
              ${wraps.map((w) => `<button type="button" class="mail-wrap-chip ${mailState.wrapTheme === w.id ? 'on' : ''}" data-gift-wrap="${esc(w.id)}" style="--gw-grad:${w.grad}">${w.emoji} ${esc(w.name.split(' ')[0])}</button>`).join('')}
            </div>
          </div>
        </div>

        <div>
          <label class="muted small">3. What Are You Wrapping?</label>
          <div class="seg" style="margin-top:4px">
            <button type="button" data-gift-type="booster_pack" class="${mailState.giftType === 'booster_pack' ? 'on' : ''}">🃏 Booster Pack (${money(packGiftPrice)})</button>
            <button type="button" data-gift-type="binder_card" class="${mailState.giftType === 'binder_card' ? 'on' : ''}">🏆 Card / Slab (${unlockedCards.length})</button>
            <button type="button" data-gift-type="sealed_item" class="${mailState.giftType === 'sealed_item' ? 'on' : ''}">💼 Sealed Vault (${sealedList.length})</button>
          </div>
        </div>

        ${payloadPickerHtml}

        <div class="mail-send-foot">
          <input id="mailGiftNoteInput" type="text" maxlength="140" placeholder="Write a gift tag note (e.g. Hope you pull a Charizard!! 🔥)" value="${esc(mailState.giftNote)}" />
          <button type="button" class="btn primary" id="mailSendGiftSubmitBtn" ${!canSend ? 'disabled' : ''}>🎁 Wrap &amp; Send Gift!</button>
        </div>
      </div>`;
  }

  function renderMailOfflineTradeTabHTML(user) {
    if (!user) {
      return `<div class="empty">Sign in with Google first to propose Offline Trades against family &amp; friends' Trophy Showcases!<div style="margin-top:10px"><button type="button" class="btn primary small" id="mailSignInNowBtn">Sign in with Google</button></div></div>`;
    }
    const trainers = mailState.trainers || [];
    if (!trainers.length) {
      return `<div class="empty">No other trainers registered in the Family Directory yet — once a family member signs in, their Trophy Showcase cards appear here for Offline Trading!</div>`;
    }
    if (!trainers.some((t) => t.uid === mailState.recipientUid)) {
      mailState.recipientUid = trainers[0].uid;
    }
    const targetTrainer = trainers.find((t) => t.uid === mailState.recipientUid) || trainers[0];
    const showcase = Array.isArray(targetTrainer?.showcase) ? targetTrainer.showcase : [];
    if (mailState.tradeTargetIdx >= showcase.length) mailState.tradeTargetIdx = 0;

    const binder = load('ppb_binder', {});
    const lockedSet = getLockedSet();
    for (const k of [...mailState.tradeOfferKeys]) {
      if (!binder[k] || lockedSet.has(k)) mailState.tradeOfferKeys.delete(k);
    }
    const unlockedCards = Object.values(binder)
      .filter((e) => e && !lockedSet.has(e.id))
      .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));

    const offerVal = [...mailState.tradeOfferKeys].reduce((a, k) => a + (Number(binder[k]?.price) || 0), 0) + (Number(mailState.tradeCash) || 0);
    const reqCard = showcase[mailState.tradeTargetIdx] || null;
    const canPropose = !!reqCard
      && (mailState.tradeOfferKeys.size > 0 || mailState.tradeCash > 0)
      && mailState.tradeCash <= getBankroll();

    return `
      <div class="mail-form">
        <div>
          <label class="muted small" for="mailTradeRecipientSel">1. Choose Trainer &amp; Pick a Card from Their Trophy Showcase</label>
          <select id="mailTradeRecipientSel" style="width:100%;margin-top:4px">
            ${trainers.map((t) => `<option value="${esc(t.uid)}" ${t.uid === mailState.recipientUid ? 'selected' : ''}>${esc(t.name)} (${(t.showcase || []).length} Showcase cards)</option>`).join('')}
          </select>
        </div>

        ${showcase.length ? `<div class="mail-card-grid">
          ${showcase.map((c, idx) => `
            <button type="button" class="mail-pick-card ${mailState.tradeTargetIdx === idx ? 'on' : ''}" data-trade-target="${idx}">
              ${c.img ? `<img src="${esc(img(c.img))}" alt="${esc(c.name)}" loading="lazy">` : ''}
              <div class="mpc-name">${c.gradeLabel ? `<span style="color:var(--yellow)">${esc(c.gradeLabel)}</span> ` : ''}${esc(c.name)}</div>
              <div class="mpc-val">${money(c.price || 0)}</div>
            </button>`).join('')}
        </div>` : `<div class="empty">${esc(targetTrainer.name)} hasn't pinned cards to their Trophy Showcase yet! Send them a Wrapped Gift instead while they rip packs.</div>`}

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <label class="muted small">2. Pick 1–3 Unlocked Cards from Your Binder to Offer (${mailState.tradeOfferKeys.size}/3)</label>
            <span class="small" style="font-weight:800;color:var(--yellow)">Your Offer Value: ${money(offerVal)}${reqCard ? ` vs Their ${money(reqCard.price || 0)}` : ''}</span>
          </div>
          ${unlockedCards.length ? `<div class="mail-card-grid" style="margin-top:5px">
            ${unlockedCards.slice(0, 36).map((e) => {
              const sm = slabMeta(e);
              const on = mailState.tradeOfferKeys.has(e.id);
              return `<button type="button" class="mail-pick-card ${on ? 'on' : ''}" data-trade-offer-card="${esc(e.id)}">
                <img src="${esc(hdImg(e.large || e.img, e.img))}" alt="${esc(e.name)}" loading="lazy">
                <div class="mpc-name">${sm ? `<span style="color:var(--yellow)">${esc(sm.grader)} ${esc(sm.disp)}</span> ` : ''}${esc(e.name)}</div>
                <div class="mpc-val">${money(e.price)}</div>
              </button>`;
            }).join('')}
          </div>` : `<div class="empty" style="margin-top:5px">No unlocked Binder cards available to offer.</div>`}
        </div>

        <div class="mail-send-foot">
          <label class="ms-price-input-wrap" title="Optional cash sweetener from your bankroll">
            <span>+$ Cash</span>
            <input id="mailTradeCashInput" type="number" min="0" max="${Math.floor(getBankroll())}" step="1" value="${mailState.tradeCash || 0}" />
          </label>
          <input id="mailTradeNoteInput" type="text" maxlength="140" placeholder="Optional trade note (e.g. Need this for my Master Set!)" value="${esc(mailState.tradeNote)}" style="flex:1;min-width:160px" />
          <button type="button" class="btn primary" id="mailSendTradeSubmitBtn" ${!canPropose ? 'disabled' : ''}>🤝 Send Offline Trade</button>
        </div>
      </div>`;
  }

  function bindMailModalEvents(body, user) {
    $('#mailSignInNowBtn')?.addEventListener('click', () => {
      $('#mailModal')?.classList.add('hidden');
      window.PokeCloud?.signIn?.();
    });

    $('#unwrapOakGiftBtn')?.addEventListener('click', async () => {
      if (!hasOakCarePackage()) return;
      save('ppb_oak_gift_v1', 1);
      refreshMailBadge();
      await unwrapAndRipGiftPack('sv3pt5', 'Prof. Oak');
    });

    body.querySelectorAll('[data-claim-mail]').forEach((btn) => {
      btn.onclick = async () => {
        if (!user) return;
        const origLabel = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner"></span> Opening…';
        try {
          const res = await fetch('/api/mail/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: user.uid, mailId: btn.dataset.claimMail }),
          }).then((r) => r.json());
          if (!res.ok) throw new Error(res.error || 'Claim failed');
          const it = res.item;
          if (it.kind === 'gift') {
            if (it.giftType === 'booster_pack') {
              await refreshMailBadge();
              await unwrapAndRipGiftPack(it.payload?.setId || 'sv3pt5', it.fromName || 'Family');
              return;
            }
            if (it.giftType === 'binder_card' && it.payload?.card) {
              mergeMailCardsIntoBinder([it.payload.card]);
              Confetti.burst(110);
              SFX.hit('ultra', it.payload.card.price || 20);
              showToast(`🎁 Unwrapped ${it.payload.card.name} (${money(it.payload.card.price || 0)}) from ${it.fromName}! Added to Binder!`, 'win');
            } else if (it.giftType === 'sealed_item' && it.payload?.sealed) {
              const vault = getSealedVault();
              vault.unshift({
                ...it.payload.sealed,
                uid: `sv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                boughtAt: Date.now(),
              });
              saveSealedVault(vault);
              updateBinderBadge();
              Confetti.burst(95);
              SFX.cash();
              showToast(`💼 Unwrapped Sealed ${it.payload.sealed.setName} from ${it.fromName}! Added to Sealed Vault!`, 'win');
            }
          } else {
            const cards = it.payload?.cards || [];
            const cash = Number(it.payload?.cash) || 0;
            if (cards.length) mergeMailCardsIntoBinder(cards);
            if (cash > 0) addBankroll(cash);
            Confetti.burst(90);
            SFX.cash();
            showToast(`📦 Claimed ${cards.length ? cards.map((c) => c.name).join(', ') : ''}${cash > 0 ? ` + ${money(cash)}` : ''}!`, 'win');
          }
          await openMailModal('inbox');
        } catch (e) {
          btn.disabled = false;
          btn.innerHTML = origLabel;
          showToast(e.message || 'Could not claim parcel', 'warn');
        }
      };
    });

    body.querySelectorAll('[data-trade-accept]').forEach((btn) => {
      btn.onclick = async () => {
        if (!user) return;
        const offer = (mailState.incoming || []).find((m) => m.id === btn.dataset.tradeAccept);
        if (!offer) return;
        const binder = load('ppb_binder', {});
        const lockedSet = getLockedSet();
        const matchKey = matchBinderKeyForRequest(offer.requestedCard, binder, lockedSet);
        if (!matchKey || !binder[matchKey]) {
          showToast('You need an unlocked copy of that card in your Binder to accept!', 'warn');
          return;
        }
        btn.disabled = true;
        const fulfilledCopy = { ...binder[matchKey], qty: 1 };
        try {
          const res = await fetch('/api/mail/trade-respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: user.uid, mailId: offer.id, action: 'accept', fulfilledCard: fulfilledCopy }),
          }).then((r) => r.json());
          if (!res.ok) throw new Error(res.error || 'Trade failed');

          if ((binder[matchKey].qty || 1) > 1) {
            binder[matchKey].qty -= 1;
            markBinderDirty(matchKey);
          } else {
            delete binder[matchKey];
            markBinderDeleted(matchKey);
          }
          save('ppb_binder', binder);
          if (res.receiveCards?.length) mergeMailCardsIntoBinder(res.receiveCards);
          if (res.receiveCash > 0) addBankroll(res.receiveCash);
          updateBinderBadge();
          scheduleCloudSync();
          Confetti.burst(105);
          SFX.cash();
          showToast(`🤝 Trade Accepted with ${offer.fromName}!`, 'win');
          await openMailModal('inbox');
        } catch (e) {
          btn.disabled = false;
          showToast(e.message || 'Could not accept trade', 'warn');
        }
      };
    });

    body.querySelectorAll('[data-trade-decline]').forEach((btn) => {
      btn.onclick = async () => {
        if (!user) return;
        btn.disabled = true;
        try {
          await fetch('/api/mail/trade-respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: user.uid, mailId: btn.dataset.tradeDecline, action: 'decline' }),
          });
          showToast('Trade declined — sender\'s items returned.', 'info');
          await openMailModal('inbox');
        } catch {
          btn.disabled = false;
        }
      };
    });

    body.querySelectorAll('[data-trade-cancel]').forEach((btn) => {
      btn.onclick = async () => {
        if (!user) return;
        btn.disabled = true;
        try {
          const res = await fetch('/api/mail/trade-respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uid: user.uid, mailId: btn.dataset.tradeCancel, action: 'cancel' }),
          }).then((r) => r.json());
          if (!res.ok) throw new Error(res.error || 'Could not cancel');
          if (res.refundCards?.length) mergeMailCardsIntoBinder(res.refundCards);
          if (res.refundCash > 0) addBankroll(res.refundCash);
          showToast('↩ Trade offer cancelled & items returned to your Binder!', 'info');
          await openMailModal('inbox');
        } catch (e) {
          btn.disabled = false;
          showToast(e.message || 'Cancel failed', 'warn');
        }
      };
    });

    // Send Gift tab controls
    $('#mailRecipientSel')?.addEventListener('change', (e) => {
      mailState.recipientUid = e.target.value;
    });
    body.querySelectorAll('[data-gift-wrap]').forEach((btn) => {
      btn.onclick = () => {
        mailState.wrapTheme = btn.dataset.giftWrap;
        renderMailModalUI();
      };
    });
    body.querySelectorAll('[data-gift-type]').forEach((btn) => {
      btn.onclick = () => {
        mailState.giftType = btn.dataset.giftType;
        renderMailModalUI();
      };
    });
    $('#mailGiftSetSel')?.addEventListener('change', (e) => {
      mailState.giftSetId = e.target.value;
      renderMailModalUI();
    });
    body.querySelectorAll('[data-gift-card]').forEach((btn) => {
      btn.onclick = () => {
        mailState.giftCardKey = btn.dataset.giftCard;
        renderMailModalUI();
      };
    });
    body.querySelectorAll('[data-gift-sealed]').forEach((btn) => {
      btn.onclick = () => {
        mailState.giftSealedIdx = Number(btn.dataset.giftSealed) || 0;
        renderMailModalUI();
      };
    });
    $('#mailGiftNoteInput')?.addEventListener('input', (e) => {
      mailState.giftNote = e.target.value;
    });
    $('#mailSendGiftSubmitBtn')?.addEventListener('click', async () => {
      if (!user) return;
      const target = (mailState.trainers || []).find((t) => t.uid === mailState.recipientUid);
      if (!target) return;
      const btn = $('#mailSendGiftSubmitBtn');
      if (btn) btn.disabled = true;

      const reqBody = {
        fromUid: user.uid,
        fromName: ($('#playerName')?.value || '').trim() || user.displayName || 'Trainer',
        toUid: target.uid,
        toName: target.name || 'Trainer',
        giftType: mailState.giftType,
        wrapTheme: mailState.wrapTheme,
        note: ($('#mailGiftNoteInput')?.value || '').trim(),
      };

      const binder = load('ppb_binder', {});
      const vault = getSealedVault();
      let packCostToDeduct = 0;

      if (mailState.giftType === 'booster_pack') {
        const setObj = S.sets.find((s) => s.id === mailState.giftSetId) || S.sets[0];
        packCostToDeduct = estimatePackGiftCost(setObj);
        if (getBankroll() < packCostToDeduct) {
          showToast(`Need ${money(packCostToDeduct)} to buy & wrap this pack!`, 'warn');
          if (btn) btn.disabled = false;
          return;
        }
        reqBody.setId = setObj.id;
        reqBody.setName = setObj.name;
        reqBody.packCost = packCostToDeduct;
      } else if (mailState.giftType === 'binder_card') {
        const entry = binder[mailState.giftCardKey];
        if (!entry || isCardLocked(mailState.giftCardKey)) {
          showToast('Pick an unlocked Binder card to gift!', 'warn');
          if (btn) btn.disabled = false;
          return;
        }
        const sm = slabMeta(entry);
        reqBody.card = { ...entry, gradeLabel: entry.gradeLabel || sm?.fullLabel || '', qty: 1 };
      } else if (mailState.giftType === 'sealed_item') {
        const item = vault[mailState.giftSealedIdx];
        if (!item) {
          showToast('Pick a Sealed Vault item to gift!', 'warn');
          if (btn) btn.disabled = false;
          return;
        }
        reqBody.sealed = item;
      }

      try {
        const res = await fetch('/api/mail/gift', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
        }).then((r) => r.json());
        if (!res.ok) throw new Error(res.error || 'Could not send gift');

        if (mailState.giftType === 'booster_pack') {
          addBankroll(-packCostToDeduct);
        } else if (mailState.giftType === 'binder_card') {
          const k = mailState.giftCardKey;
          if ((binder[k].qty || 1) > 1) {
            binder[k].qty -= 1;
            markBinderDirty(k);
          } else {
            delete binder[k];
            markBinderDeleted(k);
          }
          save('ppb_binder', binder);
          mailState.giftCardKey = '';
          updateBinderBadge();
        } else if (mailState.giftType === 'sealed_item') {
          vault.splice(mailState.giftSealedIdx, 1);
          save('ppb_sealed_vault', vault);
          mailState.giftSealedIdx = 0;
          updateBinderBadge();
        }
        mailState.giftNote = '';
        scheduleCloudSync();
        Confetti.burst(85);
        SFX.cash();
        showToast(`🎁 Wrapped & sent gift to ${target.name}!`, 'win');
        renderMailModalUI();
      } catch (e) {
        if (btn) btn.disabled = false;
        showToast(e.message || 'Gift failed', 'warn');
      }
    });

    // Offline Trade tab controls
    $('#mailTradeRecipientSel')?.addEventListener('change', (e) => {
      mailState.recipientUid = e.target.value;
      mailState.tradeTargetIdx = 0;
      renderMailModalUI();
    });
    body.querySelectorAll('[data-trade-target]').forEach((btn) => {
      btn.onclick = () => {
        mailState.tradeTargetIdx = Number(btn.dataset.tradeTarget) || 0;
        renderMailModalUI();
      };
    });
    body.querySelectorAll('[data-trade-offer-card]').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.tradeOfferCard;
        if (mailState.tradeOfferKeys.has(k)) mailState.tradeOfferKeys.delete(k);
        else if (mailState.tradeOfferKeys.size < 3) mailState.tradeOfferKeys.add(k);
        else showToast('Max 3 cards per Offline Trade offer!', 'info');
        renderMailModalUI();
      };
    });
    $('#mailTradeCashInput')?.addEventListener('input', (e) => {
      mailState.tradeCash = Math.max(0, Math.min(2500, Number(e.target.value) || 0));
    });
    $('#mailTradeNoteInput')?.addEventListener('input', (e) => {
      mailState.tradeNote = e.target.value;
    });
    $('#mailSendTradeSubmitBtn')?.addEventListener('click', async () => {
      if (!user) return;
      const target = (mailState.trainers || []).find((t) => t.uid === mailState.recipientUid);
      const reqCard = target?.showcase?.[mailState.tradeTargetIdx];
      if (!target || !reqCard) return;
      const cash = Math.max(0, Math.min(2500, Number($('#mailTradeCashInput')?.value) || 0));
      if (cash > getBankroll()) {
        showToast('Not enough bankroll for that cash sweetener!', 'warn');
        return;
      }
      const binder = load('ppb_binder', {});
      const offerKeys = [...mailState.tradeOfferKeys].filter((k) => binder[k] && !isCardLocked(k));
      if (!offerKeys.length && cash <= 0) {
        showToast('Select at least 1 card or cash to offer!', 'warn');
        return;
      }
      const offeredCards = offerKeys.map((k) => {
        const e = binder[k];
        const sm = slabMeta(e);
        return { ...e, gradeLabel: e.gradeLabel || sm?.fullLabel || '', qty: 1 };
      });
      const btn = $('#mailSendTradeSubmitBtn');
      if (btn) btn.disabled = true;

      try {
        const res = await fetch('/api/mail/trade-offer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fromUid: user.uid,
            fromName: ($('#playerName')?.value || '').trim() || user.displayName || 'Trainer',
            toUid: target.uid,
            toName: target.name || 'Trainer',
            offeredCards,
            offeredCash: cash,
            requestedCard: reqCard,
            note: ($('#mailTradeNoteInput')?.value || '').trim(),
          }),
        }).then((r) => r.json());
        if (!res.ok) throw new Error(res.error || 'Could not send trade offer');

        for (const k of offerKeys) {
          if ((binder[k].qty || 1) > 1) {
            binder[k].qty -= 1;
            markBinderDirty(k);
          } else {
            delete binder[k];
            markBinderDeleted(k);
          }
        }
        save('ppb_binder', binder);
        if (cash > 0) addBankroll(-cash);
        mailState.tradeOfferKeys.clear();
        mailState.tradeCash = 0;
        mailState.tradeNote = '';
        updateBinderBadge();
        scheduleCloudSync();
        SFX.cash();
        showToast(`🤝 Offline Trade Offer sent to ${target.name}!`, 'win');
        await openMailModal('inbox');
      } catch (e) {
        if (btn) btn.disabled = false;
        showToast(e.message || 'Trade offer failed', 'warn');
      }
    });
  }

  init();
})();
