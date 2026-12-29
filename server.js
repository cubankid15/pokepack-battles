// PokéPack Battles - tiny zero-dependency server.
// Serves the game from ./public and proxies + caches the public Pokémon TCG API
// (api.pokemontcg.io) and its card images so repeat loads are instant.
// Personal / non-commercial fan project only.

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const PokePacks = require('./public/packs.js');

const PORT = Number(process.env.PORT) || 5173;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const SEED_DIR = path.join(ROOT, 'cache');
const CACHE_DIR = process.env.K_SERVICE ? '/tmp/pokepack-cache' : SEED_DIR;
const IMG_DIR = path.join(CACHE_DIR, 'img');
const API = 'https://api.pokemontcg.io/v2';
const IMG_HOST = 'https://images.pokemontcg.io';
const API_KEY = process.env.POKEMONTCG_API_KEY || ''; // optional, raises rate limits

const CARD_FIELDS = 'id,name,number,rarity,supertype,subtypes,images,tcgplayer,cardmarket';
const SETS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CARDS_TTL_MS = 14 * 24 * 60 * 60 * 1000;

fs.mkdirSync(IMG_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------- helpers ----------
const inflight = new Map(); // de-dupe concurrent fetches of the same resource
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function fetchWithRetry(url, opts = {}, tries = 2) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) });
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status} for ${url}`);
      if (res.status === 404) break;
    } catch (e) {
      lastErr = e;
    }
    await new Promise(r => setTimeout(r, 800 * (i + 1)));
  }
  throw lastErr;
}

async function apiJSON(pathAndQuery) {
  const headers = API_KEY ? { 'X-Api-Key': API_KEY } : {};
  const res = await fetchWithRetry(API + pathAndQuery, { headers });
  return res.json();
}

async function readCache(name, ttl) {
  for (const dir of CACHE_DIR === SEED_DIR ? [CACHE_DIR] : [CACHE_DIR, SEED_DIR]) {
    try {
      const file = path.join(dir, name);
      const st = await fsp.stat(file);
      const fresh = Date.now() - st.mtimeMs < ttl;
      return { data: JSON.parse(await fsp.readFile(file, 'utf8')), fresh };
    } catch { /* try next */ }
  }
  return null;
}

// Companion subsets (Galarian Gallery, Trainer Gallery, Shiny Vault, Classic Collection, Unown Collection)
// that are pulled inside their parent set's real-life booster packs!
const COMPANION_SUBSETS = {
  me55: [{ id: 'me55c', tag: 'Classic Collection', fallbackTotal: 30 }],
  swsh12pt5: [{ id: 'swsh12pt5gg', tag: 'Galarian Gallery', fallbackTotal: 70 }],
  swsh12: [{ id: 'swsh12tg', tag: 'Trainer Gallery', fallbackTotal: 30 }],
  swsh11: [{ id: 'swsh11tg', tag: 'Trainer Gallery', fallbackTotal: 30 }],
  swsh10: [{ id: 'swsh10tg', tag: 'Trainer Gallery', fallbackTotal: 30 }],
  swsh9: [{ id: 'swsh9tg', tag: 'Trainer Gallery', fallbackTotal: 30 }],
  swsh45: [{ id: 'swsh45sv', tag: 'Shiny Vault', fallbackTotal: 122 }],
  sm115: [{ id: 'sma', tag: 'Shiny Vault', fallbackTotal: 94 }],
  cel25: [{ id: 'cel25c', tag: 'Classic Collection', fallbackTotal: 25 }],
  ex10: [{ id: 'exu', tag: 'Unown Collection', fallbackTotal: 28 }],
};
const TCGDEX_ID_ALIAS = {
  me55c: '30th-c',
  swsh12pt5gg: 'swsh12.5gg',
  swsh45sv: 'swsh4.5sv',
  cel25c: 'cel25cc',
};

function enrichMergedSetTotals(sets) {
  if (!Array.isArray(sets)) return sets;
  const byId = new Map(sets.map((s) => [s.id, s]));
  return sets.map((s) => {
    const subs = COMPANION_SUBSETS[s.id];
    if (!subs) return s;
    const extra = subs.reduce((sum, sub) => sum + (Number(byId.get(sub.id)?.total) || sub.fallbackTotal || 0), 0);
    if (!extra) return s;
    const baseTotal = Number(s.baseTotal ?? s.total) || 0;
    return { ...s, baseTotal, total: baseTotal + extra };
  });
}

// ---------- data ----------
async function getSets() {
  const name = 'sets.json';
  const file = path.join(CACHE_DIR, name);
  const cached = await readCache(name, SETS_TTL_MS);
  if (cached && cached.fresh) return enrichMergedSetTotals(cached.data);
  try {
    return await once('sets', async () => {
      const json = await apiJSON('/sets?pageSize=250&orderBy=-releaseDate&select=id,name,series,releaseDate,total,printedTotal,images');
      await fsp.writeFile(file, JSON.stringify(json.data));
      return enrichMergedSetTotals(json.data);
    });
  } catch (e) {
    if (cached) return enrichMergedSetTotals(cached.data); // stale beats nothing
    throw e;
  }
}

const TCGDEX_API = 'https://api.tcgdex.net/v2/en';
let tcgdexSetsCache = null;

async function getTcgdexSets() {
  if (tcgdexSetsCache) return tcgdexSetsCache;
  return once('tcgdex:sets', async () => {
    const res = await fetchWithRetry(`${TCGDEX_API}/sets`, { headers: { 'User-Agent': 'PokePackBattles/3.0' } }, 2);
    tcgdexSetsCache = await res.json();
    return tcgdexSetsCache;
  });
}

function mapTcgdexVariantKey(k) {
  const m = {
    'normal': 'normal',
    'holofoil': 'holofoil',
    'reverse-holofoil': 'reverseHolofoil',
    '1st-edition-holofoil': '1stEditionHolofoil',
    '1st-edition': '1stEdition',
    '1st-edition-normal': '1stEdition',
    'unlimited-holofoil': 'unlimitedHolofoil',
    'unlimited': 'unlimited',
    'unlimited-normal': 'unlimited',
  };
  return m[k] || k;
}

function normalizeTcgdexCard(setId, raw) {
  const decodedLocal = (() => { try { return decodeURIComponent(String(raw.localId || '')); } catch { return String(raw.localId || ''); } })();
  const num = decodedLocal.replace(/^0+(?=\d)/, '') || decodedLocal;
  const tcgRaw = raw.pricing?.tcgplayer;
  let tcgplayer = undefined;
  let productId = null;
  if (tcgRaw && typeof tcgRaw === 'object') {
    const prices = {};
    for (const [k, v] of Object.entries(tcgRaw)) {
      if (k === 'unit' || k === 'updated' || !v || typeof v !== 'object') continue;
      if (!productId && v.productId) productId = v.productId;
      const mapped = mapTcgdexVariantKey(k);
      prices[mapped] = {
        low: v.lowPrice ?? null,
        mid: v.midPrice ?? null,
        high: v.highPrice ?? null,
        market: v.marketPrice ?? null,
        directLow: v.directLowPrice ?? null,
      };
    }
    if (Object.keys(prices).length) {
      tcgplayer = {
        url: productId ? `https://www.tcgplayer.com/product/${productId}` : `https://prices.pokemontcg.io/tcgplayer/${setId}-${num}`,
        updatedAt: tcgRaw.updated ? String(tcgRaw.updated).slice(0, 10).replace(/-/g, '/') : '',
        prices,
      };
    }
  }
  if (!productId && Array.isArray(raw.variants_detailed)) {
    for (const vd of raw.variants_detailed) {
      if (vd?.thirdParty?.tcgplayer) { productId = vd.thirdParty.tcgplayer; break; }
    }
  }
  const cmRaw = raw.pricing?.cardmarket;
  let cardmarket = undefined;
  if (cmRaw && typeof cmRaw === 'object' && (cmRaw.trend || cmRaw.avg)) {
    cardmarket = {
      updatedAt: cmRaw.updated ? String(cmRaw.updated).slice(0, 10).replace(/-/g, '/') : '',
      prices: {
        averageSellPrice: cmRaw.avg ?? null,
        trendPrice: cmRaw.trend ?? null,
        reverseHoloTrend: cmRaw['trend-holo'] ?? null,
      },
    };
  }
  let rarity = raw.rarity || '';
  if (rarity === 'Rare') {
    const hasHoloPrice = !!(tcgplayer?.prices?.holofoil || tcgplayer?.prices?.unlimitedHolofoil || tcgplayer?.prices?.['1stEditionHolofoil']);
    const hasNormalPrice = !!(tcgplayer?.prices?.normal || tcgplayer?.prices?.unlimited || tcgplayer?.prices?.['1stEdition']);
    if ((raw.variants?.holo && !raw.variants?.normal) || (hasHoloPrice && !hasNormalPrice)) {
      rarity = 'Rare Holo';
    }
  }
  const imgBase = raw.image || '';
  const useTcgCdn = productId && (!imgBase || /^[A-Z]$/i.test(num) || /rgb rare/i.test(rarity));
  const images = useTcgCdn
    ? {
        small: `https://product-images.tcgplayer.com/fit-in/437x437/${productId}.jpg`,
        large: `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_in_1000x1000.jpg`,
      }
    : imgBase
      ? { small: `${imgBase}/low.webp`, large: `${imgBase}/high.webp` }
      : { small: `${IMG_HOST}/${setId}/${num}.png`, large: `${IMG_HOST}/${setId}/${num}_hires.png` };
  const tcgUrl = tcgplayer?.url || (productId ? `https://www.tcgplayer.com/product/${productId}` : '');
  return {
    id: `${setId}-${num}`,
    name: raw.name || 'Unknown',
    number: num,
    rarity,
    supertype: raw.category === 'Pokemon' ? 'Pokémon' : (raw.category || 'Pokémon'),
    subtypes: raw.stage ? [raw.stage] : [],
    images,
    ...(tcgUrl ? { tcgUrl } : {}),
    ...(tcgplayer ? { tcgplayer } : {}),
    ...(cardmarket ? { cardmarket } : {}),
  };
}

async function fetchCardsFromTcgdex(setId) {
  const [localSets, tdSets] = await Promise.all([getSets(), getTcgdexSets()]);
  const ls = localSets.find((s) => s.id === setId);
  const byId = new Map(tdSets.map((s) => [s.id.toLowerCase(), s]));
  const aliasId = TCGDEX_ID_ALIAS[setId.toLowerCase()] || '';
  const normId = setId.replace(/pt/g, '.').replace(/^([a-z]+)(\d)(?!\d)/i, '$10$2').toLowerCase();
  const byName = new Map(tdSets.map((s) => [s.name.toLowerCase().replace(/[^a-z0-9]/g, ''), s]));
  const match = (aliasId && byId.get(aliasId))
    || byId.get(setId.toLowerCase())
    || byId.get(normId)
    || (ls ? byName.get(ls.name.toLowerCase().replace(/[^a-z0-9]/g, '')) : null);
  if (!match) throw new Error(`Set ${setId} not found on TCGdex`);

  const setRes = await fetchWithRetry(`${TCGDEX_API}/sets/${encodeURIComponent(match.id)}`, { headers: { 'User-Agent': 'PokePackBattles/3.0' } }, 2);
  const setData = await setRes.json();
  const stubCards = setData.cards || [];
  if (!stubCards.length) throw new Error(`No cards returned by TCGdex for ${setId}`);

  const out = new Array(stubCards.length);
  let idx = 0;
  async function worker() {
    while (idx < stubCards.length) {
      const i = idx++;
      const cid = stubCards[i].id;
      try {
        const r = await fetch(`${TCGDEX_API}/cards/${encodeURIComponent(cid)}`, {
          headers: { 'User-Agent': 'PokePackBattles/3.0' },
          signal: AbortSignal.timeout(6500),
        });
        if (r.ok) {
          out[i] = normalizeTcgdexCard(setId, await r.json());
          continue;
        }
      } catch { /* fallback to stub below */ }
      out[i] = normalizeTcgdexCard(setId, stubCards[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(36, stubCards.length) }, worker));
  return out.filter(Boolean);
}

function countPricedCards(cards) {
  if (!Array.isArray(cards)) return 0;
  return cards.filter((c) => c?.tcgplayer?.prices || c?.cardmarket?.prices).length;
}

const cardsMemCache = new Map(); // cacheKey -> Array<Card>

async function refreshSingleSetCards(setId, file) {
  return once('cards-single:' + setId, async () => {
    let tcgdexFallback = null;
    try {
      const all = await fetchCardsFromTcgdex(setId);
      if (all.length) {
        const priced = countPricedCards(all);
        if (priced >= Math.max(1, Math.floor(all.length * 0.25))) {
          cardsMemCache.set('single:' + setId, all);
          await fsp.writeFile(file, JSON.stringify(all)).catch(() => {});
          return all;
        }
        console.warn(`TCGdex ${setId} has low price coverage (${priced}/${all.length}); probing pokemontcg.io (fast cap)`);
        tcgdexFallback = all;
      }
    } catch (e) {
      console.warn(`TCGdex fetch for ${setId} failed (${e.message}); falling back to pokemontcg.io`);
    }

    // Fast-capped fallback to api.pokemontcg.io (never stall 30-120s when tcgdexFallback is already ready!)
    const q = encodeURIComponent(`set.id:${setId}`);
    const probeTimeoutMs = tcgdexFallback ? 4500 : 12000;
    const pageSizes = tcgdexFallback ? [250] : [250, 100];
    let all = [], lastErr;
    for (const pageSize of pageSizes) {
      try {
        let page = 1, total = Infinity;
        all = [];
        while (all.length < total) {
          const headers = API_KEY ? { 'X-Api-Key': API_KEY } : {};
          const res = await fetch(`${API}/cards?q=${q}&page=${page}&pageSize=${pageSize}&select=${CARD_FIELDS}`, {
            headers,
            signal: AbortSignal.timeout(probeTimeoutMs),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = await res.json();
          all = all.concat(json.data || []);
          total = json.totalCount ?? all.length;
          if (!json.data || json.data.length === 0) break;
          page++;
        }
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        console.warn(`cards ${setId} pageSize=${pageSize} probe failed: ${e.message}`);
      }
    }
    if (lastErr || !all.length) {
      if (tcgdexFallback) {
        cardsMemCache.set('single:' + setId, tcgdexFallback);
        await fsp.writeFile(file, JSON.stringify(tcgdexFallback)).catch(() => {});
        return tcgdexFallback;
      }
      throw lastErr || new Error(`No cards found for ${setId}`);
    }
    const chosen = (tcgdexFallback && countPricedCards(tcgdexFallback) > countPricedCards(all)) ? tcgdexFallback : all;
    cardsMemCache.set('single:' + setId, chosen);
    await fsp.writeFile(file, JSON.stringify(chosen)).catch(() => {});
    return chosen;
  });
}

async function fetchSingleSetCards(setId) {
  const mem = cardsMemCache.get('single:' + setId);
  if (mem) return mem;
  const name = `cards-v2-${setId}.json`;
  const file = path.join(CACHE_DIR, name);
  let cached = await readCache(name, CARDS_TTL_MS);
  if (!cached) {
    // Rescue pre-bundled v1 seed cache files when they already have valid pricing coverage
    const legacy = await readCache(`cards-${setId}.json`, CARDS_TTL_MS);
    if (legacy && Array.isArray(legacy.data) && legacy.data.length && countPricedCards(legacy.data) >= Math.max(1, Math.floor(legacy.data.length * 0.25))) {
      cached = legacy;
    }
  }
  if (cached && Array.isArray(cached.data) && cached.data.length) {
    cardsMemCache.set('single:' + setId, cached.data);
    if (!cached.fresh) {
      // Stale-while-revalidate in background so player never waits!
      refreshSingleSetCards(setId, file).catch(() => {});
    }
    return cached.data;
  }
  try {
    return await refreshSingleSetCards(setId, file);
  } catch (e) {
    if (cached?.data) return cached.data;
    throw e;
  }
}

function tagSubsetCard(card, tag) {
  const rawR = String(card.rarity || '').trim();
  let rarity = rawR;
  if (!rawR || /^none$|^rare holo$|^holo rare$|^rare$/i.test(rawR)) {
    rarity = `${tag} Holo`;
  } else if (!new RegExp(tag.split(' ')[0], 'i').test(rawR)) {
    rarity = `${tag} ${rawR}`;
  }
  return { ...card, rarity, subsetTag: tag };
}

async function refreshMergedSetCards(setId, subs, mergedFile) {
  return once('cards-merged:' + setId, async () => {
    const [mainCards, ...subLists] = await Promise.all([
      fetchSingleSetCards(setId),
      ...subs.map((sub) => fetchSingleSetCards(sub.id).catch((e) => {
        console.warn(`Companion subset ${sub.id} for ${setId} failed: ${e.message}`);
        return [];
      })),
    ]);
    const seen = new Set(mainCards.map((c) => c.id));
    const merged = [...mainCards];
    subs.forEach((sub, i) => {
      for (const c of (subLists[i] || [])) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        merged.push(tagSubsetCard(c, sub.tag));
      }
    });
    cardsMemCache.set('merged:' + setId, merged);
    await fsp.writeFile(mergedFile, JSON.stringify(merged)).catch(() => {});
    return merged;
  });
}

async function getCards(setId) {
  const subs = COMPANION_SUBSETS[setId];
  if (!subs || !subs.length) return fetchSingleSetCards(setId);

  const mem = cardsMemCache.get('merged:' + setId);
  if (mem) return mem;
  const mergedName = `cards-merged-v2-${setId}.json`;
  const mergedFile = path.join(CACHE_DIR, mergedName);
  const cached = await readCache(mergedName, CARDS_TTL_MS);
  if (cached && Array.isArray(cached.data) && cached.data.length) {
    cardsMemCache.set('merged:' + setId, cached.data);
    if (!cached.fresh) {
      refreshMergedSetCards(setId, subs, mergedFile).catch(() => {});
    }
    return cached.data;
  }
  try {
    return await refreshMergedSetCards(setId, subs, mergedFile);
  } catch (e) {
    if (cached?.data) return cached.data;
    throw e;
  }
}

async function getImage(relPath) {
  const file = path.join(IMG_DIR, relPath);
  try {
    return await fsp.readFile(file);
  } catch { /* not cached yet */ }
  return once('img:' + relPath, async () => {
    const res = await fetchWithRetry(`${IMG_HOST}/${relPath}`, {}, 2);
    const buf = Buffer.from(await res.arrayBuffer());
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, buf);
    return buf;
  });
}

// ---------- http ----------
const prefetched = new Set();
function prefetchImages(cards) {
  if (process.env.K_SERVICE) return;
  const queue = cards
    .map(c => c.images?.small || '')
    .filter(u => u.startsWith(IMG_HOST + '/'))
    .map(u => u.slice(IMG_HOST.length + 1))
    .filter(rel => rel && !prefetched.has(rel));
  queue.forEach(rel => prefetched.add(rel));
  const worker = async () => {
    while (queue.length) {
      const rel = queue.shift();
      await getImage(rel).catch(() => prefetched.delete(rel));
    }
  };
  for (let i = 0; i < 4; i++) worker();
}
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readJSON(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) { req.destroy(); reject(new Error('payload too large')); }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

// ---------- multiplayer rooms & live trade rooms ----------
const rooms = new Map();
const trades = new Map();
const parties = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_TTL_MS = 45 * 60 * 1000;

function makePartyCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let c = 'P';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!parties.has(c)) return c;
  }
  return 'P' + crypto.randomBytes(2).toString('hex').toUpperCase();
}
function partyPlayerIndex(party, playerId) {
  return party.players.findIndex((p) => p && p.id === playerId);
}
function sanitizePartyFor(party, viewerIdx) {
  const standings = party.players.map((p, idx) => ({
    idx,
    name: p.name,
    isHost: idx === 0,
    opened: p.opened,
    total: +(p.total || 0).toFixed(2),
    best: p.best || null,
    done: p.opened >= party.packs,
  })).sort((a, b) => (b.total - a.total) || (b.opened - a.opened));
  const me = viewerIdx >= 0 ? party.players[viewerIdx] : null;
  return {
    code: party.code,
    status: party.status, // lobby | playing | finished
    setId: party.setId,
    setName: party.setName,
    setLogo: party.setLogo,
    packs: party.packs,
    stakes: party.stakes,
    packCost: party.packCost,
    youIndex: viewerIdx,
    isHost: viewerIdx === 0,
    standings,
    myPacks: me && party.status !== 'lobby' ? me.packsData : null,
    myOpened: me ? me.opened : 0,
    roundId: party.roundId || 1,
  };
}
function broadcastParty(party) {
  for (const c of party.clients) {
    try { c.res.write(`event: state\ndata: ${JSON.stringify(sanitizePartyFor(party, c.playerIdx))}\n\n`); } catch {}
  }
}

// ---- Live Global "Big Hit" News Ticker (persisted ring buffer + SSE) ----
const MAX_GLOBAL_HITS = 60;
const globalHitFeed = [];
const hitFeedClients = new Set();
function safeHttpUrl(u) {
  const s = String(u || '').trim().slice(0, 512);
  if (!s) return '';
  if (/^https?:\/\/[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$/.test(s)) return s;
  if (/^\/(img|foils)\/[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$/.test(s)) return s;
  return '';
}
function persistGlobalHitFeed() {
  try {
    fsp.writeFile(path.join(CACHE_DIR, 'hit-feed.json'), JSON.stringify(globalHitFeed)).catch(() => {});
  } catch {}
  if (typeof scheduleCloudDocSave === 'function') {
    scheduleCloudDocSave('hit_feed', () => ({
      hits: globalHitFeed.filter((h) => !String(h?.trainerUid || '').startsWith('qa_') && !/^qa[-_\s]/i.test(String(h?.trainer || ''))),
    }));
  }
}
function baseHitCardName(s) {
  return String(s || '').replace(/\s*\((?:PSA|BGS|CGC|TAG)\b[^)]*\)\s*$/i, '').trim().toLowerCase();
}
function dedupeGlobalHits(list) {
  const out = [];
  for (const h of list) {
    if (!h || !h.id) continue;
    const base = baseHitCardName(h.name);
    const tr = String(h.trainer || '').toLowerCase();
    const dupIdx = out.findIndex((x) =>
      String(x.trainer || '').toLowerCase() === tr
      && baseHitCardName(x.name) === base
      && Math.abs((Number(x.price) || 0) - (Number(h.price) || 0)) < 0.05
      && Math.abs((Number(x.t) || 0) - (Number(h.t) || 0)) < 8000
    );
    if (dupIdx === -1) {
      out.push(h);
    } else if ((Number(h.grade) || 0) > (Number(out[dupIdx].grade) || 0) || (h.badge && !out[dupIdx].badge)) {
      out[dupIdx] = h;
    }
  }
  return out;
}
function pushGlobalHit(raw) {
  const price = Math.max(0, Math.min(1000000, Number(raw?.price) || 0));
  const godPack = !!raw?.godPack || raw?.kind === 'godpack';
  const grade = Math.max(0, Math.min(10, Math.floor(Number(raw?.grade) || 0)));
  const isPop1 = !!raw?.isPop1;
  const tier = String(raw?.tier || '').trim().toLowerCase().slice(0, 24);
  const kind = ['grail', 'godpack', 'slab', 'auction', 'wheel', 'tradeup'].includes(raw?.kind)
    ? raw.kind
    : (godPack ? 'godpack' : grade > 0 ? 'slab' : 'grail');
  const isNotableTier = ['ultra', 'illustration', 'special'].includes(tier);
  if (price < 12 && !godPack && grade < 10 && !raw?.blackLabel && !raw?.pristine && !isPop1 && !(isNotableTier && price >= 8)) {
    return null;
  }
  const nameVal = String(raw?.name || raw?.cardName || 'Mystery Hit').trim().slice(0, 100) || 'Mystery Hit';
  const setVal = String(raw?.set || raw?.setName || '').trim().slice(0, 80);
  const rawUid = String(raw?.trainerUid || '').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 128);
  const action = ['pulled', 'graded', 'won', 'forged'].includes(raw?.action)
    ? raw.action
    : (kind === 'tradeup' ? 'forged' : kind === 'auction' ? 'won' : grade > 0 ? 'graded' : 'pulled');
  const hit = {
    id: Date.now() + '-' + crypto.randomBytes(3).toString('hex'),
    t: Date.now(),
    trainer: cleanName(raw?.trainer, 'Trainer').slice(0, 28),
    trainerUid: rawUid,
    action,
    name: nameVal,
    cardName: nameVal,
    set: setVal,
    setName: setVal,
    rarity: String(raw?.rarity || '').trim().slice(0, 60),
    tier,
    variant: String(raw?.variant || '').trim().slice(0, 60),
    badge: String(raw?.badge || '').trim().slice(0, 32),
    godPack,
    isPop1,
    price: +price.toFixed(2),
    img: safeHttpUrl(raw?.img),
    large: safeHttpUrl(raw?.large),
    kind,
    grade,
    grader: ['PSA', 'BGS', 'CGC', 'TAG'].includes(String(raw?.grader || '').toUpperCase()) ? String(raw.grader).toUpperCase() : '',
    disp: String(raw?.disp || '').trim().slice(0, 10),
    blackLabel: !!raw?.blackLabel,
    pristine: !!raw?.pristine,
    tagScore: raw?.tagScore ? Math.max(0, Math.min(1000, Math.floor(Number(raw.tagScore) || 0))) : null,
  };
  // Deduplicate burst double-posts (e.g. older cached client tab sending raw + slab back-to-back)
  const baseName = baseHitCardName(hit.name);
  const trLower = hit.trainer.toLowerCase();
  const recentIdx = globalHitFeed.findIndex((x) =>
    String(x.trainer || '').toLowerCase() === trLower
    && baseHitCardName(x.name) === baseName
    && Math.abs((Number(x.price) || 0) - hit.price) < 0.05
    && Math.abs(hit.t - (Number(x.t) || 0)) < 8000
  );
  if (recentIdx !== -1) {
    const prev = globalHitFeed[recentIdx];
    if (hit.grade > (Number(prev.grade) || 0) || (hit.badge && !prev.badge)) {
      hit.id = prev.id;
      globalHitFeed[recentIdx] = hit;
      persistGlobalHitFeed();
      const updPayload = `event: hit\ndata: ${JSON.stringify(hit)}\n\n`;
      for (const res of hitFeedClients) {
        try { res.write(updPayload); } catch { hitFeedClients.delete(res); }
      }
      return hit;
    }
    return prev;
  }
  globalHitFeed.unshift(hit);
  if (globalHitFeed.length > MAX_GLOBAL_HITS) globalHitFeed.length = MAX_GLOBAL_HITS;
  persistGlobalHitFeed();
  const payload = `event: hit\ndata: ${JSON.stringify(hit)}\n\n`;
  for (const res of hitFeedClients) {
    try { res.write(payload); } catch { hitFeedClients.delete(res); }
  }
  return hit;
}

// ---- ☁️ Permanent Cloud Run -> Firestore REST Persistence Mirror (Zero-Dependency) ----
const FIREBASE_APPLET_CFG = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-applet-config.json'), 'utf8')) || {};
  } catch {
    return {};
  }
})();
const FS_PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || FIREBASE_APPLET_CFG.projectId || '';
const FS_DB_ID = FIREBASE_APPLET_CFG.firestoreDatabaseId || '(default)';
const CLOUD_SYNC_ENABLED = Boolean(FS_PROJECT_ID && (process.env.K_SERVICE || process.env.FIRESTORE_REST_SYNC === '1'));
const SERVER_SEASON_EPOCH = 's1_fresh_20261227';

// Ensure any pre-epoch local cache state files (weekly-boards, profile-themes, family-mail, pop-report, hit-feed) are wiped once
try {
  const epochFile = path.join(CACHE_DIR, 'season-epoch.txt');
  const curEpoch = fs.existsSync(epochFile) ? fs.readFileSync(epochFile, 'utf8').trim() : '';
  if (curEpoch !== SERVER_SEASON_EPOCH) {
    for (const fn of ['weekly-boards.json', 'profile-themes.json', 'family-mail.json', 'pop-report.json', 'hit-feed.json']) {
      try { fs.unlinkSync(path.join(CACHE_DIR, fn)); } catch {}
    }
    fs.writeFileSync(epochFile, SERVER_SEASON_EPOCH);
  }
  const hfPath = path.join(CACHE_DIR, 'hit-feed.json');
  if (fs.existsSync(hfPath)) {
    const savedHits = JSON.parse(fs.readFileSync(hfPath, 'utf8'));
    if (Array.isArray(savedHits)) {
      globalHitFeed.push(...savedHits.filter((x) => x && x.id).slice(0, MAX_GLOBAL_HITS));
    }
  }
} catch {}

let cachedGcpToken = { token: '', expiresAt: 0 };
async function getCloudRunAccessToken() {
  if (!CLOUD_SYNC_ENABLED) return '';
  if (cachedGcpToken.token && Date.now() < cachedGcpToken.expiresAt) return cachedGcpToken.token;
  try {
    const res = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: AbortSignal.timeout(2200),
    });
    if (!res.ok) return '';
    const json = await res.json();
    if (!json?.access_token) return '';
    cachedGcpToken = {
      token: json.access_token,
      expiresAt: Date.now() + Math.max(30, (Number(json.expires_in) || 300) - 60) * 1000,
    };
    return cachedGcpToken.token;
  } catch {
    return '';
  }
}

function firestoreStateDocUrl(docId) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FS_PROJECT_ID)}/databases/${encodeURIComponent(FS_DB_ID)}/documents/server_state/${encodeURIComponent(docId)}`;
}

async function firestoreReadStateDoc(docId) {
  const token = await getCloudRunAccessToken();
  if (!token) return null;
  try {
    const res = await fetch(firestoreStateDocUrl(docId), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const doc = await res.json();
    const f = doc?.fields;
    if (!f) return null;
    if (f.epoch?.stringValue !== SERVER_SEASON_EPOCH) return null;
    let rawJson = '';
    if (f.json?.stringValue != null) {
      rawJson = f.json.stringValue;
    } else if (f.chunkCount?.integerValue) {
      const cnt = Math.min(8, Number(f.chunkCount.integerValue) || 0);
      for (let i = 0; i < cnt; i++) rawJson += (f[`chunk${i}`]?.stringValue || '');
    }
    return rawJson ? JSON.parse(rawJson) : null;
  } catch {
    return null;
  }
}

async function firestoreWriteStateDoc(docId, dataObj) {
  const token = await getCloudRunAccessToken();
  if (!token) return false;
  try {
    const rawJson = JSON.stringify(dataObj);
    const fields = {
      updatedAt: { integerValue: String(Date.now()) },
      epoch: { stringValue: SERVER_SEASON_EPOCH },
    };
    const CHUNK_LEN = 420000; // safe under Firestore 1 MiB UTF-8 per-field & doc limit
    if (rawJson.length <= CHUNK_LEN) {
      fields.json = { stringValue: rawJson };
    } else {
      const cnt = Math.min(2, Math.ceil(rawJson.length / CHUNK_LEN));
      fields.chunkCount = { integerValue: String(cnt) };
      for (let i = 0; i < cnt; i++) {
        fields[`chunk${i}`] = { stringValue: rawJson.slice(i * CHUNK_LEN, (i + 1) * CHUNK_LEN) };
      }
    }
    const res = await fetch(firestoreStateDocUrl(docId), {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(4500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const cloudSaveTimers = new Map();
const cloudSaveBuilders = new Map();
function scheduleCloudDocSave(docId, buildFn) {
  cloudSaveBuilders.set(docId, buildFn);
  if (!CLOUD_SYNC_ENABLED) return;
  if (cloudSaveTimers.has(docId)) clearTimeout(cloudSaveTimers.get(docId));
  cloudSaveTimers.set(docId, setTimeout(() => {
    cloudSaveTimers.delete(docId);
    const fn = cloudSaveBuilders.get(docId);
    if (fn) firestoreWriteStateDoc(docId, fn()).catch(() => {});
  }, 900));
}

async function flushAllCloudDocsNow() {
  if (!CLOUD_SYNC_ENABLED) return;
  const jobs = [];
  for (const [docId, timer] of cloudSaveTimers.entries()) {
    clearTimeout(timer);
    cloudSaveTimers.delete(docId);
    const fn = cloudSaveBuilders.get(docId);
    if (fn) jobs.push(firestoreWriteStateDoc(docId, fn()));
  }
  if (jobs.length) await Promise.allSettled(jobs);
}

// ---- 🗓️ Weekly Community "Set of the Week" Pack-Off Leaderboard ----
const WEEKLY_BOARDS_FILE = path.join(CACHE_DIR, 'weekly-boards.json');
const weeklyBoards = new Map(); // weekSlot -> Array<{ trainer, totalVal, bestCard, bestPrice, bestImg, t }>
try {
  if (fs.existsSync(WEEKLY_BOARDS_FILE)) {
    const savedW = JSON.parse(fs.readFileSync(WEEKLY_BOARDS_FILE, 'utf8'));
    if (savedW && typeof savedW === 'object') {
      for (const [k, arr] of Object.entries(savedW)) {
        if (Array.isArray(arr)) weeklyBoards.set(Number(k), arr);
      }
    }
  }
} catch {}

function persistWeeklyBoards() {
  const obj = Object.fromEntries(weeklyBoards);
  fsp.writeFile(WEEKLY_BOARDS_FILE, JSON.stringify(obj)).catch(() => {});
  scheduleCloudDocSave('weekly_boards', () => Object.fromEntries(weeklyBoards));
}

function getWeeklyBoard(weekSlot) {
  let list = weeklyBoards.get(weekSlot);
  if (!list) {
    list = [];
    weeklyBoards.set(weekSlot, list);
    // Prune older weeks (keep last 2)
    for (const k of weeklyBoards.keys()) {
      if (k < weekSlot - 1) weeklyBoards.delete(k);
    }
  }
  return list;
}

// ---- 🎨 Public Profile Wallpaper & Collector Level Registry ----
const PROFILE_THEMES_FILE = path.join(CACHE_DIR, 'profile-themes.json');
const profileThemesMap = new Map(); // uid -> { uid, playmat, level, rankName, xp, updatedAt }
try {
  if (fs.existsSync(PROFILE_THEMES_FILE)) {
    const savedThemes = JSON.parse(fs.readFileSync(PROFILE_THEMES_FILE, 'utf8'));
    if (savedThemes && typeof savedThemes === 'object') {
      for (const [k, v] of Object.entries(savedThemes)) {
        if (v && typeof v === 'object') profileThemesMap.set(k, v);
      }
    }
  }
} catch {}
const ALLOWED_PLAYMATS = new Set((PokePacks.PLAYMATS || []).map((m) => m.id));
function saveProfileTheme(body) {
  const uid = String(body?.uid || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 128);
  if (!uid) return null;
  const playmat = ALLOWED_PLAYMATS.has(body?.playmat) ? body.playmat : 'default';
  const level = Math.max(1, Math.min(50, Math.floor(Number(body?.level) || 1)));
  const xp = Math.max(0, Math.min(10000000, Math.floor(Number(body?.xp) || 0)));
  const rankName = String(body?.rankName || 'Rookie Ripper').trim().slice(0, 40);
  const rec = { uid, playmat, level, xp, rankName, updatedAt: Date.now() };
  profileThemesMap.set(uid, rec);
  if (profileThemesMap.size > 1500) {
    const oldest = [...profileThemesMap.entries()].sort((a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0))[0];
    if (oldest) profileThemesMap.delete(oldest[0]);
  }
  const serialized = Object.fromEntries(profileThemesMap);
  fsp.writeFile(PROFILE_THEMES_FILE, JSON.stringify(serialized)).catch(() => {});
  scheduleCloudDocSave('profile_themes', () => Object.fromEntries(profileThemesMap));
  return rec;
}

// ---- 🎁 Family Gift Drops & Async Offline Trade Mail Registry ----
const FAMILY_MAIL_FILE = path.join(CACHE_DIR, 'family-mail.json');
const familyMailState = { trainers: {}, items: [] }; // trainers: uid -> { uid, name, photoURL, showcase, updatedAt }, items: MailItem[]
try {
  if (fs.existsSync(FAMILY_MAIL_FILE)) {
    const savedMail = JSON.parse(fs.readFileSync(FAMILY_MAIL_FILE, 'utf8'));
    if (savedMail && typeof savedMail === 'object') {
      if (savedMail.trainers && typeof savedMail.trainers === 'object') familyMailState.trainers = savedMail.trainers;
      if (Array.isArray(savedMail.items)) familyMailState.items = savedMail.items;
    }
  }
} catch {}

function persistFamilyMail() {
  if (familyMailState.items.length > 800) {
    familyMailState.items = familyMailState.items.slice(-650);
  }
  const trKeys = Object.keys(familyMailState.trainers);
  if (trKeys.length > 350) {
    const sorted = trKeys.sort((a, b) => (familyMailState.trainers[a]?.updatedAt || 0) - (familyMailState.trainers[b]?.updatedAt || 0));
    for (const k of sorted.slice(0, trKeys.length - 300)) delete familyMailState.trainers[k];
  }
  fsp.writeFile(FAMILY_MAIL_FILE, JSON.stringify(familyMailState)).catch(() => {});
  scheduleCloudDocSave('family_mail', () => ({
    trainers: Object.fromEntries(Object.entries(familyMailState.trainers).filter(([k]) => !String(k).startsWith('qa_'))),
    items: familyMailState.items.filter((m) => !String(m?.fromUid || '').startsWith('qa_') && !String(m?.toUid || '').startsWith('qa_')),
  }));
}

function cleanUid(u) {
  return String(u || '').replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 128);
}

function sanitizeMailCard(c) {
  if (!c || typeof c !== 'object') return null;
  return {
    id: String(c.id || c.cardId || 'card').slice(0, 84),
    cardId: String(c.cardId || String(c.id || 'card').split('-')[0]).slice(0, 64),
    name: String(c.name || 'Pokémon Card').trim().slice(0, 110),
    number: String(c.number || '').trim().slice(0, 32),
    set: String(c.set || '').trim().slice(0, 110),
    rarity: String(c.rarity || '').trim().slice(0, 80),
    variant: String(c.variant || '').trim().slice(0, 70),
    reverse: !!c.reverse,
    tier: String(c.tier || 'rare').slice(0, 24),
    price: Math.max(0, Math.min(1000000, +(Number(c.price) || 0).toFixed(2))),
    basePrice: Math.max(0, Math.min(1000000, +(Number(c.basePrice ?? c.price) || 0).toFixed(2))),
    grade: Math.max(0, Math.min(10, Math.floor(Number(c.grade) || 0))),
    disp: c.disp ? String(c.disp).slice(0, 12) : null,
    grader: ['PSA', 'BGS', 'CGC', 'TAG'].includes(String(c.grader || '').toUpperCase()) ? String(c.grader).toUpperCase() : null,
    blackLabel: !!c.blackLabel,
    pristine: !!c.pristine,
    tagScore: c.tagScore ? Math.max(0, Math.min(1000, Math.floor(Number(c.tagScore) || 0))) : null,
    cert: c.cert ? String(c.cert).slice(0, 24) : null,
    subgrades: (c.subgrades && typeof c.subgrades === 'object') ? {
      centering: String(c.subgrades.centering || '10').slice(0, 6),
      corners: String(c.subgrades.corners || '10').slice(0, 6),
      edges: String(c.subgrades.edges || '10').slice(0, 6),
      surface: String(c.subgrades.surface || '10').slice(0, 6),
    } : null,
    centering: ['gem', 'mint', 'oc'].includes(c.centering) ? c.centering : undefined,
    gradeLabel: String(c.gradeLabel || '').slice(0, 70),
    img: safeHttpUrl(c.img) || (String(c.img || '').startsWith('/img/') ? String(c.img).slice(0, 220) : ''),
    large: safeHttpUrl(c.large) || (String(c.large || '').startsWith('/img/') ? String(c.large).slice(0, 220) : ''),
    tcgUrl: safeHttpUrl(c.tcgUrl),
  };
}

function sanitizeMailSealed(s) {
  if (!s || typeof s !== 'object') return null;
  const kind = ['pack', 'bundle', 'box'].includes(s.kind) ? s.kind : 'pack';
  return {
    setId: String(s.setId || 'sv3pt5').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32),
    setName: String(s.setName || '151').trim().slice(0, 100),
    kind,
    packs: kind === 'box' ? 36 : kind === 'bundle' ? 6 : 1,
    basePrice: Math.max(1, Math.min(250000, +(Number(s.basePrice) || 5).toFixed(2))),
    paid: Math.max(0, Math.min(250000, +(Number(s.paid ?? s.basePrice) || 5).toFixed(2))),
    logo: safeHttpUrl(s.logo) || (String(s.logo || '').startsWith('/img/') ? String(s.logo).slice(0, 220) : ''),
  };
}

function registerMailTrainer(body) {
  const uid = cleanUid(body?.uid);
  if (!uid) return null;
  const prev = familyMailState.trainers[uid] || {};
  const showcase = Array.isArray(body?.showcase)
    ? body.showcase.slice(0, 6).map(sanitizeMailCard).filter(Boolean)
    : (prev.showcase || []);
  const trophies = Array.isArray(body?.trophies)
    ? [...new Set(body.trophies.map((t) => String(t || '').trim().slice(0, 60)).filter(Boolean))].slice(0, 12)
    : (prev.trophies || []);
  const badges = Array.isArray(body?.badges)
    ? [...new Set(body.badges.map((b) => String(b || '').trim().slice(0, 32)).filter(Boolean))].slice(0, 12)
    : (prev.badges || []);
  const playmat = ALLOWED_PLAYMATS.has(body?.playmat) ? body.playmat : (prev.playmat || 'default');
  const numOr = (v, fb, min, max, dec = 2) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return +Math.max(min, Math.min(max, n)).toFixed(dec);
  };
  familyMailState.trainers[uid] = {
    uid,
    name: cleanName(body?.name || prev.name || 'Trainer', 'Trainer').slice(0, 36),
    photoURL: safeHttpUrl(body?.photoURL) || prev.photoURL || '',
    level: Math.max(1, Math.min(50, Math.floor(Number(body?.level || prev.level) || 1))),
    rankName: String(body?.rankName ?? prev.rankName ?? 'Rookie Ripper').trim().slice(0, 40),
    playmat,
    title: body?.title !== undefined ? String(body.title || '').trim().slice(0, 48) : (prev.title || ''),
    badges,
    trophies,
    showcase,
    netWorth: body?.netWorth !== undefined ? numOr(body.netWorth, prev.netWorth || 100, 0, 100000000, 2) : (prev.netWorth ?? null),
    bestPullPrice: body?.bestPullPrice !== undefined ? numOr(body.bestPullPrice, prev.bestPullPrice || 0, 0, 1000000, 2) : (prev.bestPullPrice ?? null),
    bestPullName: body?.bestPullName !== undefined ? String(body.bestPullName || '').trim().slice(0, 120) : (prev.bestPullName || ''),
    bestPullImg: body?.bestPullImg !== undefined ? (safeHttpUrl(body.bestPullImg) || (String(body.bestPullImg || '').startsWith('/img/') ? String(body.bestPullImg).slice(0, 220) : '')) : (prev.bestPullImg || ''),
    bestPullSet: body?.bestPullSet !== undefined ? String(body.bestPullSet || '').trim().slice(0, 120) : (prev.bestPullSet || ''),
    luckPct: body?.luckPct !== undefined ? numOr(body.luckPct, prev.luckPct || 0, -100, 100000, 1) : (prev.luckPct ?? null),
    wins: body?.wins !== undefined ? Math.floor(numOr(body.wins, prev.wins || 0, 0, 1000000, 0)) : (prev.wins ?? null),
    battles: body?.battles !== undefined ? Math.floor(numOr(body.battles, prev.battles || 0, 0, 1000000, 0)) : (prev.battles ?? null),
    bestStreak: body?.bestStreak !== undefined ? Math.floor(numOr(body.bestStreak, prev.bestStreak || 0, 0, 100000, 0)) : (prev.bestStreak ?? null),
    vendorClaimed: (() => {
      const allowedSlots = new Set(['single', 'slab', 'pack']);
      const cleanVc = (v) => {
        if (!v || typeof v !== 'object') return null;
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(v.date || '')) ? String(v.date) : '';
        if (!date) return null;
        const slots = Array.isArray(v.slots)
          ? [...new Set(v.slots.map((s) => String(s || '')).filter((s) => allowedSlots.has(s)))]
          : [];
        return { date, slots };
      };
      const inc = cleanVc(body?.vendorClaimed);
      const old = cleanVc(prev.vendorClaimed);
      if (!inc) return old || null;
      if (!old || inc.date > old.date) return inc;
      if (old.date > inc.date) return old;
      return { date: inc.date, slots: [...new Set([...old.slots, ...inc.slots])] };
    })(),
    updatedAt: Date.now(),
  };
  persistFamilyMail();
  return familyMailState.trainers[uid];
}

// ---- 🏆 Global Graded "Pop Report" & POP 1 Tracker ----
const POP_REPORT_FILE = path.join(CACHE_DIR, 'pop-report.json');
const popReportMap = new Map(); // key -> { key, cardId, cardName, setName, img, large, grader, gradeKey, gradeLabel, price, pop, firstTrainer, firstAt }
try {
  if (fs.existsSync(POP_REPORT_FILE)) {
    const savedPop = JSON.parse(fs.readFileSync(POP_REPORT_FILE, 'utf8'));
    if (savedPop && typeof savedPop === 'object') {
      for (const [k, v] of Object.entries(savedPop)) {
        if (v && typeof v === 'object') popReportMap.set(k, v);
      }
    }
  }
} catch {}

function persistPopReport() {
  const obj = Object.fromEntries(popReportMap);
  fsp.writeFile(POP_REPORT_FILE, JSON.stringify(obj)).catch(() => {});
  scheduleCloudDocSave('pop_report', () => Object.fromEntries(popReportMap));
}

function recordPopReport(raw) {
  const cardId = String(raw?.cardId || '').trim().slice(0, 64);
  const grader = ['PSA', 'BGS', 'CGC', 'TAG'].includes(String(raw?.grader || '').toUpperCase())
    ? String(raw.grader).toUpperCase() : '';
  const gradeKey = String(raw?.gradeKey || '').trim().slice(0, 16);
  if (!cardId || !grader || !gradeKey) return null;
  const key = `${cardId}:${grader}:${gradeKey}`;
  let rec = popReportMap.get(key);
  const price = Math.max(0, Math.min(1000000, +(Number(raw?.price) || 0).toFixed(2)));
  if (rec) {
    rec.pop += 1;
    if (price > rec.price) rec.price = price;
    rec.lastAt = Date.now();
    persistPopReport();
    return { pop: rec.pop, isPop1: false, entry: rec };
  }
  rec = {
    key,
    cardId,
    cardName: String(raw?.cardName || 'Card').trim().slice(0, 100),
    setName: String(raw?.setName || '').trim().slice(0, 80),
    img: safeHttpUrl(raw?.img),
    large: safeHttpUrl(raw?.large || raw?.img),
    grader,
    gradeKey,
    gradeLabel: String(raw?.gradeLabel || `${grader} ${gradeKey}`).trim().slice(0, 48),
    price,
    pop: 1,
    firstTrainer: cleanName(raw?.trainer, 'Trainer').slice(0, 28),
    firstAt: Date.now(),
    lastAt: Date.now(),
  };
  popReportMap.set(key, rec);
  if (popReportMap.size > 1500) {
    const oldest = [...popReportMap.entries()].sort((a, b) => a[1].lastAt - b[1].lastAt)[0];
    if (oldest) popReportMap.delete(oldest[0]);
  }
  persistPopReport();
  return { pop: 1, isPop1: true, entry: rec };
}

// Hydrate persistent state from Cloud Firestore on cold start (merges cleanly with any early mutations)
const cloudHydrationPromise = (async () => {
  if (!CLOUD_SYNC_ENABLED) return;
  try {
    const [mailDoc, popDoc, weeklyDoc, themesDoc, hitFeedDoc] = await Promise.all([
      firestoreReadStateDoc('family_mail'),
      firestoreReadStateDoc('pop_report'),
      firestoreReadStateDoc('weekly_boards'),
      firestoreReadStateDoc('profile_themes'),
      firestoreReadStateDoc('hit_feed'),
    ]);
    if (mailDoc && typeof mailDoc === 'object') {
      if (mailDoc.trainers && typeof mailDoc.trainers === 'object') {
        for (const [uid, tr] of Object.entries(mailDoc.trainers)) {
          if (!tr || String(uid).startsWith('qa_')) continue;
          const localTr = familyMailState.trainers[uid];
          if (!localTr || (tr.updatedAt || 0) > (localTr.updatedAt || 0)) {
            familyMailState.trainers[uid] = tr;
          }
        }
      }
      if (Array.isArray(mailDoc.items)) {
        const byId = new Map(mailDoc.items.filter((m) => m && m.id).map((m) => [m.id, m]));
        for (const localItem of familyMailState.items) {
          if (!localItem?.id) continue;
          const cloudItem = byId.get(localItem.id);
          if (!cloudItem || (localItem.status !== 'pending' && cloudItem.status === 'pending')) {
            byId.set(localItem.id, localItem);
          }
        }
        familyMailState.items = [...byId.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).slice(-650);
      }
    }
    if (popDoc && typeof popDoc === 'object') {
      for (const [k, v] of Object.entries(popDoc)) {
        if (!v || typeof v !== 'object') continue;
        const cur = popReportMap.get(k);
        if (!cur) popReportMap.set(k, v);
        else {
          cur.pop = Math.max(cur.pop || 1, v.pop || 1);
          cur.price = Math.max(cur.price || 0, v.price || 0);
          if ((v.firstAt || Infinity) < (cur.firstAt || Infinity)) {
            cur.firstAt = v.firstAt;
            cur.firstTrainer = v.firstTrainer || cur.firstTrainer;
          }
        }
      }
    }
    if (weeklyDoc && typeof weeklyDoc === 'object') {
      for (const [slotStr, arr] of Object.entries(weeklyDoc)) {
        if (!Array.isArray(arr)) continue;
        const slot = Number(slotStr);
        const localBoard = weeklyBoards.get(slot) || [];
        const mergedByTrainer = new Map();
        for (const entry of [...arr, ...localBoard]) {
          if (!entry?.trainer) continue;
          const tk = entry.trainer.toLowerCase();
          const prev = mergedByTrainer.get(tk);
          if (!prev || (entry.totalVal || 0) > (prev.totalVal || 0)) mergedByTrainer.set(tk, entry);
        }
        const mergedList = [...mergedByTrainer.values()].sort((a, b) => (b.totalVal - a.totalVal) || ((a.t || 0) - (b.t || 0))).slice(0, 50);
        weeklyBoards.set(slot, mergedList);
      }
    }
    if (themesDoc && typeof themesDoc === 'object') {
      for (const [uid, rec] of Object.entries(themesDoc)) {
        if (!rec || typeof rec !== 'object') continue;
        const cur = profileThemesMap.get(uid);
        if (!cur || (rec.updatedAt || 0) > (cur.updatedAt || 0)) profileThemesMap.set(uid, rec);
      }
    }
    if (hitFeedDoc && Array.isArray(hitFeedDoc.hits)) {
      const byId = new Map();
      for (const h of [...globalHitFeed, ...hitFeedDoc.hits]) {
        if (!h || !h.id) continue;
        if (!byId.has(h.id)) byId.set(h.id, h);
      }
      const rawSorted = [...byId.values()].sort((a, b) => (b.t || 0) - (a.t || 0));
      const mergedHits = dedupeGlobalHits(rawSorted).slice(0, MAX_GLOBAL_HITS);
      globalHitFeed.length = 0;
      globalHitFeed.push(...mergedHits);
      if (mergedHits.length < rawSorted.length) persistGlobalHitFeed();
    }
    // Seed initial Season 1 family hits from real trainer showcases if hit_feed is brand new
    if (globalHitFeed.length === 0) {
      const seeded = [];
      for (const [uid, tr] of Object.entries(familyMailState.trainers)) {
        if (!tr || String(uid).startsWith('qa_') || !Array.isArray(tr.showcase)) continue;
        const tName = cleanName(tr.name, 'Trainer');
        const baseT = Number(tr.updatedAt) || Date.now();
        tr.showcase.forEach((sc, idx) => {
          if (!sc || typeof sc !== 'object') return;
          if (String(sc.number || '').startsWith('SEALED:') || /sealed/i.test(sc.variant || '')) return;
          const p = +(Number(sc.price) || 0).toFixed(2);
          const gr = Number(sc.grade) || 0;
          if (p < 10 && gr < 9) return;
          const grader = ['PSA', 'BGS', 'CGC', 'TAG'].includes(String(sc.grader || '').toUpperCase()) ? String(sc.grader).toUpperCase() : (gr > 0 ? 'PSA' : '');
          const disp = String(sc.disp || (gr ? String(gr) : '')).slice(0, 10);
          const badge = sc.blackLabel ? '🖤 BGS 10 BL' : sc.pristine ? `✨ ${grader || 'CGC'} 10 PRISTINE` : (gr > 0 ? `${grader} ${disp}` : '');
          seeded.push({
            id: `seed-${uid.slice(0, 8)}-${idx}`,
            t: baseT - idx * 45000,
            trainer: tName,
            trainerUid: cleanUid(uid),
            action: gr > 0 ? 'graded' : 'pulled',
            name: String(sc.name || 'Card').slice(0, 100),
            cardName: String(sc.name || 'Card').slice(0, 100),
            set: String(sc.set || '').slice(0, 80),
            setName: String(sc.set || '').slice(0, 80),
            rarity: String(sc.rarity || '').slice(0, 60),
            tier: String(sc.tier || 'special').slice(0, 24),
            variant: String(sc.variant || '').slice(0, 60),
            badge,
            godPack: false,
            isPop1: !!sc.isPop1,
            price: p,
            img: safeHttpUrl(sc.img || sc.large),
            large: safeHttpUrl(sc.large || sc.img),
            kind: gr > 0 ? 'slab' : 'grail',
            grade: gr,
            grader,
            disp,
            blackLabel: !!sc.blackLabel,
            pristine: !!sc.pristine,
            tagScore: sc.tagScore ? Number(sc.tagScore) : null,
          });
        });
      }
      if (seeded.length) {
        seeded.sort((a, b) => (b.t || 0) - (a.t || 0));
        globalHitFeed.push(...seeded.slice(0, MAX_GLOBAL_HITS));
        persistGlobalHitFeed();
      }
    }
    if (globalHitFeed.length && hitFeedClients.size) {
      const initPayload = `event: init\ndata: ${JSON.stringify({ hits: globalHitFeed })}\n\n`;
      for (const res of hitFeedClients) {
        try { res.write(initPayload); } catch { hitFeedClients.delete(res); }
      }
    }
    console.log(`[cloud-state] Hydrated from Firestore (${FS_DB_ID}): mail=${familyMailState.items.length}, pop=${popReportMap.size}, hits=${globalHitFeed.length}`);
  } catch (e) {
    console.warn('[cloud-state] Firestore hydration skipped:', e.message);
  }
})();

async function ensureCloudStateHydrated() {
  if (!CLOUD_SYNC_ENABLED) return;
  await Promise.race([
    cloudHydrationPromise,
    new Promise((resolve) => setTimeout(resolve, 2500)),
  ]);
}

process.on('SIGTERM', () => {
  flushAllCloudDocsNow().finally(() => process.exit(0));
});

function makeTradeCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let c = 'T';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!trades.has(c)) return c;
  }
  return 'T' + crypto.randomBytes(2).toString('hex').toUpperCase();
}
function tradePlayerIndex(trade, playerId) {
  return trade.players.findIndex((p) => p && p.id === playerId);
}
function sanitizeTradeFor(trade, viewerIdx) {
  return {
    code: trade.code,
    status: trade.status,
    youIndex: viewerIdx,
    players: trade.players.map((p) => (p ? { name: p.name } : null)),
    offers: trade.offers,
    locked: trade.locked,
    completedAt: trade.completedAt || null,
  };
}
function broadcastTrade(trade) {
  for (const c of trade.clients) {
    try { c.res.write(`event: state\ndata: ${JSON.stringify(sanitizeTradeFor(trade, c.playerIdx))}\n\n`); } catch {}
  }
}
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of trades) {
    if (now - t.updatedAt > ROOM_TTL_MS) trades.delete(k);
  }
  for (const [k, p] of parties) {
    if (now - p.updatedAt > ROOM_TTL_MS) parties.delete(k);
  }
}, 5 * 60 * 1000).unref();

function makeCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function cleanName(s, fallback) {
  const n = String(s || '').trim().replace(/\s+/g, ' ').slice(0, 20);
  return n || fallback;
}

function roomPlayerIndex(room, playerId) {
  return room.players.findIndex((p) => p && p.id === playerId);
}

function sanitizeRoomFor(room, viewerIdx) {
  const round = room.round;
  const activeSet = room.roundSets?.[round] || room.setMeta;
  const players = room.players.map((p, idx) => {
    if (!p) return null;
    const roundPack = room.packsData?.[idx]?.[round] || [];
    const flippedSet = room.flipped?.[idx]?.[round] || new Set();
    const isSelf = idx === viewerIdx;
    const revealed = room.status === 'finished';
    const currentPack = (room.status === 'playing' || room.status === 'finished')
      ? roundPack.map((cardPull, ci) => {
          const isFlipped = flippedSet.has(ci);
          if (isFlipped || revealed || (isSelf && room.ripped[idx])) {
            return { ...cardPull, flipped: isFlipped };
          }
          return { flipped: false, hidden: true, rareSlot: cardPull.rareSlot };
        })
      : [];

    let total = 0;
    let bestCard = 0;
    let packTotal = 0;
    let allPulls = [];
    if (room.packsData?.[idx]) {
      for (let r = 0; r < room.packsData[idx].length; r++) {
        const pack = room.packsData[idx][r];
        const fSet = room.flipped[idx][r];
        for (let ci = 0; ci < pack.length; ci++) {
          if (fSet.has(ci) || revealed) {
            total += pack[ci].price;
            if (pack[ci].price > bestCard) bestCard = pack[ci].price;
            if (r === round) packTotal += pack[ci].price;
          }
        }
        if (revealed) allPulls.push(...pack);
      }
    }

    const score = room.rule === 'highest' ? bestCard : total;
    return {
      name: p.name,
      isHost: idx === 0,
      ripped: !!room.ripped[idx],
      isGodPack: !!(room.ripped[idx] && roundPack[0]?.godPack),
      flippedCount: flippedSet.size,
      packSize: roundPack.length,
      doneRound: room.ripped[idx] && roundPack.length > 0 && flippedSet.size >= roundPack.length,
      nextReady: !!room.nextReady[idx],
      rematchReady: !!room.rematchReady[idx],
      ante: room.ante?.[idx] || null,
      total,
      score,
      bestCard,
      packTotal,
      currentPack,
      allPulls: revealed ? allPulls : undefined,
    };
  });

  const bothDoneRound = players[0]?.doneRound && players[1]?.doneRound;
  return {
    code: room.code,
    status: room.status,
    set: activeSet,
    baseSet: room.setMeta,
    rule: room.rule,
    chaos: !!room.chaos,
    wager: room.wager || 0,
    packs: room.packs,
    cost: room.cost,
    ev: room.ev,
    round: room.round,
    youIndex: viewerIdx,
    bothDoneRound: !!bothDoneRound,
    lastHit: room.lastHit || null,
    players,
  };
}

function broadcastRoom(room) {
  room.updatedAt = Date.now();
  for (const client of room.clients) {
    try {
      const payload = JSON.stringify(sanitizeRoomFor(room, client.playerIdx));
      client.res.write(`event: state\ndata: ${payload}\n\n`);
    } catch { /* disconnected */ }
  }
}

async function dealRoomBattle(room) {
  const sets = await getSets();
  if (room.chaos) {
    const poolIds = PokePacks.CHAOS_SET_IDS.filter((id) => sets.some((s) => s.id === id));
    const preps = {};
    for (const id of poolIds) {
      const s = sets.find((x) => x.id === id);
      const cards = await getCards(id);
      if (cards.length) preps[id] = PokePacks.prepareSet(s, cards);
    }
    const avail = Object.keys(preps);
    if (!avail.length) throw new Error('Chaos Draft sets unavailable');
    room.roundSets = [];
    room.packsData = [[], []];
    let totalEv = 0;
    for (let r = 0; r < room.packs; r++) {
      const chosenId = avail[crypto.randomInt(avail.length)];
      const prep = preps[chosenId];
      room.roundSets.push({ id: prep.set.id, name: prep.set.name, series: prep.set.series, images: prep.set.images });
      room.packsData[0].push(PokePacks.openPack(prep));
      room.packsData[1].push(PokePacks.openPack(prep));
      totalEv += prep.ev;
    }
    room.ev = totalEv / room.packs;
    room.setMeta = { id: 'chaos', name: 'Chaos Draft', series: 'Multi-Era', images: room.roundSets[0].images };
  } else {
    const setMeta = sets.find((s) => s.id === room.setId);
    if (!setMeta) throw new Error('Set not found');
    const rawCards = await getCards(room.setId);
    if (!rawCards.length) throw new Error('No cards in set');
    const prep = PokePacks.prepareSet(setMeta, rawCards);
    room.setMeta = { id: setMeta.id, name: setMeta.name, series: setMeta.series, images: setMeta.images };
    room.roundSets = Array.from({ length: room.packs }, () => room.setMeta);
    room.ev = prep.ev;
    room.packsData = [
      Array.from({ length: room.packs }, () => PokePacks.openPack(prep)),
      Array.from({ length: room.packs }, () => PokePacks.openPack(prep)),
    ];
  }
  room.flipped = [
    Array.from({ length: room.packs }, () => new Set()),
    Array.from({ length: room.packs }, () => new Set()),
  ];
  room.round = 0;
  room.ripped = [false, false];
  room.nextReady = [false, false];
  room.rematchReady = [false, false];
  room.lastHit = null;
  room.status = 'playing';
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.updatedAt > ROOM_TTL_MS && room.clients.size === 0) {
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

const SAME_ORIGIN_AUTH_HOSTS = new Set([
  'pokepack-battles.cloud.run',
  'pokepack-battles-761524173062.us-east1.run.app',
  'pokepack-battles-eyhefmyg3a-ue.a.run.app',
]);

async function loadFirebaseClientConfig(req) {
  const raw = await fsp.readFile(path.join(ROOT, 'firebase-applet-config.json'), 'utf8');
  const cfg = JSON.parse(raw);
  const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();
  if (SAME_ORIGIN_AUTH_HOSTS.has(reqHost)) {
    cfg.upstreamAuthDomain = cfg.authDomain;
    cfg.authDomain = reqHost;
  }
  return cfg;
}

function readRawBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = decodeURIComponent(url.pathname);
  try {
    if (p === '/api/sets') {
      return send(res, 200, await getSets());
    }
    if (p === '/firebase-config.json' || p === '/__/firebase/init.json') {
      try {
        const cfg = await loadFirebaseClientConfig(req);
        return send(res, 200, JSON.stringify(cfg), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
      } catch {
        return send(res, 200, {});
      }
    }
    // Same-origin Firebase Auth OAuth helper proxy (prevents iOS Safari ITP & mobile third-party storage partitioning "missing initial state" errors!)
    if (/^\/__\/auth\/[A-Za-z0-9._-]+$/.test(p) && (req.method === 'GET' || req.method === 'POST' || req.method === 'HEAD')) {
      try {
        const rawCfg = JSON.parse(await fsp.readFile(path.join(ROOT, 'firebase-applet-config.json'), 'utf8'));
        const upstreamHost = rawCfg.authDomain || 'noted-ruler-rskhn.firebaseapp.com';
        const upstreamUrl = `https://${upstreamHost}${p}${url.search}`;
        const fHeaders = { 'User-Agent': req.headers['user-agent'] || 'PokePackAuthProxy/1.0' };
        if (req.headers['content-type']) fHeaders['Content-Type'] = req.headers['content-type'];
        if (req.headers['accept']) fHeaders['Accept'] = req.headers['accept'];
        const initOpts = { method: req.method, headers: fHeaders, redirect: 'manual' };
        if (req.method === 'POST') {
          initOpts.body = await readRawBody(req);
        }
        const upRes = await fetch(upstreamUrl, initOpts);
        const buf = Buffer.from(await upRes.arrayBuffer());
        const outHeaders = {
          'Content-Type': upRes.headers.get('content-type') || 'text/html; charset=utf-8',
          'Cache-Control': p.endsWith('.js') ? 'public, max-age=1800' : 'no-store',
        };
        const loc = upRes.headers.get('location');
        if (loc) outHeaders['Location'] = loc;
        res.writeHead(upRes.status, outHeaders);
        return res.end(req.method === 'HEAD' ? undefined : buf);
      } catch (proxyErr) {
        console.error('Firebase /__/auth proxy error:', proxyErr);
        return send(res, 502, 'Authentication helper temporarily unavailable', 'text/plain; charset=utf-8');
      }
    }
    if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }

    // --- Multiplayer Room API ---
    if (req.method === 'POST' && p === '/api/rooms') {
      const body = await readJSON(req);
      const sets = await getSets();
      const chaos = !!body.chaos || body.setId === 'chaos';
      const setId = chaos ? 'chaos' : String(body.setId || 'sv3pt5');
      const setMeta = chaos
        ? { id: 'chaos', name: 'Chaos Draft (Multi-Era)', series: 'Multi-Era', images: (sets.find((s) => s.id === 'sv3pt5') || sets[0])?.images }
        : (sets.find((s) => s.id === setId) || sets[0]);
      const packs = [1, 3, 5, 10].includes(Number(body.packs)) ? Number(body.packs) : 3;
      const cost = Math.max(0, Math.min(500, Number(body.cost) || 5));
      const wager = Math.max(0, Math.min(10000, Number(body.wager) || 0));
      const rule = body.rule === 'highest' ? 'highest' : 'total';
      const code = makeCode();
      const playerId = crypto.randomUUID();
      const room = {
        code,
        status: 'lobby',
        setId: setMeta.id,
        setMeta: { id: setMeta.id, name: setMeta.name, series: setMeta.series, images: setMeta.images },
        roundSets: null,
        chaos,
        rule,
        wager,
        ante: [null, null],
        packs,
        cost,
        ev: 0,
        round: 0,
        ripped: [false, false],
        nextReady: [false, false],
        rematchReady: [false, false],
        players: [{ id: playerId, name: cleanName(body.name, 'Player 1') }, null],
        packsData: null,
        flipped: null,
        lastHit: null,
        clients: new Set(),
        updatedAt: Date.now(),
      };
      rooms.set(code, room);
      return send(res, 200, { code, playerId, room: sanitizeRoomFor(room, 0) });
    }

    let rm = p.match(/^\/api\/rooms\/([A-Z0-9]{4,8})(?:\/(join|events|start|rip|flip|next|rematch|settings|ante))?$/i);
    if (rm) {
      const code = rm[1].toUpperCase();
      const action = (rm[2] || '').toLowerCase();
      const room = rooms.get(code);
      if (!room) return send(res, 404, { error: 'Room not found or expired.' });

      if (req.method === 'POST' && action === 'ante') {
        const body = await readJSON(req);
        const idx = roomPlayerIndex(room, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in room.' });
        if (room.status === 'playing') return send(res, 400, { error: 'Cannot change ante mid-battle.' });
        if (!body.card) {
          room.ante[idx] = null;
        } else {
          const c = body.card;
          room.ante[idx] = {
            id: String(c.id || '').slice(0, 80),
            cardId: String(c.cardId || c.id || '').slice(0, 64),
            name: String(c.name || '').slice(0, 120),
            number: String(c.number || '').slice(0, 32),
            set: String(c.set || '').slice(0, 120),
            rarity: String(c.rarity || '').slice(0, 80),
            variant: String(c.variant || '').slice(0, 60),
            reverse: !!c.reverse,
            tier: String(c.tier || 'common').slice(0, 32),
            price: Math.max(0, Math.min(1000000, Number(c.price) || 0)),
            basePrice: Math.max(0, Math.min(1000000, Number(c.basePrice ?? c.price) || 0)),
            grade: Math.max(0, Math.min(10, Math.floor(Number(c.grade) || 0))),
            grader: String(c.grader || '').slice(0, 12),
            pristine: !!c.pristine,
            blackLabel: !!c.blackLabel,
            tagScore: c.tagScore ? Number(c.tagScore) : null,
            gradeLabel: String(c.gradeLabel || '').slice(0, 60),
            img: String(c.img || '').slice(0, 512),
            large: String(c.large || '').slice(0, 512),
            tcgUrl: String(c.tcgUrl || '').slice(0, 512),
          };
        }
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      if (req.method === 'GET' && !action) {
        const pid = url.searchParams.get('playerId') || '';
        const idx = roomPlayerIndex(room, pid);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      if (req.method === 'GET' && action === 'events') {
        const pid = url.searchParams.get('playerId') || '';
        const idx = roomPlayerIndex(room, pid);
        if (idx === -1) return send(res, 403, { error: 'Not a player in this room.' });
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const client = { res, playerIdx: idx };
        room.clients.add(client);
        res.write(`event: state\ndata: ${JSON.stringify(sanitizeRoomFor(room, idx))}\n\n`);
        const hb = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { clearInterval(hb); }
        }, 15000);
        req.on('close', () => {
          clearInterval(hb);
          room.clients.delete(client);
        });
        return;
      }

      if (req.method === 'POST' && action === 'join') {
        const body = await readJSON(req);
        if (body.playerId) {
          const existing = roomPlayerIndex(room, body.playerId);
          if (existing !== -1) {
            return send(res, 200, { code, playerId: body.playerId, room: sanitizeRoomFor(room, existing) });
          }
        }
        if (room.players[1]) return send(res, 409, { error: 'Room is already full.' });
        const playerId = crypto.randomUUID();
        room.players[1] = { id: playerId, name: cleanName(body.name, 'Player 2') };
        broadcastRoom(room);
        return send(res, 200, { code, playerId, room: sanitizeRoomFor(room, 1) });
      }

      if (req.method === 'POST' && action === 'settings') {
        const body = await readJSON(req);
        if (roomPlayerIndex(room, body.playerId) !== 0) return send(res, 403, { error: 'Only host can change settings.' });
        if (room.status === 'playing') return send(res, 400, { error: 'Cannot change settings mid-battle.' });
        if (body.setId) {
          const sets = await getSets();
          const setMeta = sets.find((s) => s.id === body.setId);
          if (setMeta) {
            room.setId = setMeta.id;
            room.setMeta = { id: setMeta.id, name: setMeta.name, series: setMeta.series, images: setMeta.images };
          }
        }
        if ([1, 3, 5, 10].includes(Number(body.packs))) room.packs = Number(body.packs);
        if (body.cost !== undefined) room.cost = Math.max(0, Math.min(500, Number(body.cost) || 0));
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, 0) });
      }

      if (req.method === 'POST' && action === 'start') {
        const body = await readJSON(req);
        const idx = roomPlayerIndex(room, body.playerId);
        if (idx !== 0) return send(res, 403, { error: 'Only the host can start the battle.' });
        if (!room.players[1]) return send(res, 400, { error: 'Waiting for your friend to join.' });
        await dealRoomBattle(room);
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      if (req.method === 'POST' && action === 'rip') {
        const body = await readJSON(req);
        const idx = roomPlayerIndex(room, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in room.' });
        if (room.status !== 'playing') return send(res, 400, { error: 'Battle not active.' });
        room.ripped[idx] = true;
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      if (req.method === 'POST' && action === 'flip') {
        const body = await readJSON(req);
        const idx = roomPlayerIndex(room, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in room.' });
        if (room.status !== 'playing') return send(res, 400, { error: 'Battle not active.' });
        room.ripped[idx] = true;
        const pack = room.packsData[idx][room.round];
        const fSet = room.flipped[idx][room.round];
        const indices = Array.isArray(body.indices) ? body.indices : [body.index];
        let bestHit = null;
        for (const rawI of indices) {
          const i = Number(rawI);
          if (Number.isInteger(i) && i >= 0 && i < pack.length && !fSet.has(i)) {
            fSet.add(i);
            const pull = pack[i];
            if (['ultra', 'illustration', 'special'].includes(pull.tier) || pull.price >= 20) {
              if (!bestHit || pull.price > bestHit.price) bestHit = pull;
            }
          }
        }
        if (bestHit) {
          room.lastHit = {
            id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            playerIdx: idx,
            playerName: room.players[idx].name,
            cardName: bestHit.card.name,
            tier: bestHit.tier,
            price: bestHit.price,
          };
        }
        // If both players have finished flipping the final pack, finish the battle!
        const p0Done = room.ripped[0] && room.flipped[0][room.round].size >= room.packsData[0][room.round].length;
        const p1Done = room.ripped[1] && room.flipped[1][room.round].size >= room.packsData[1][room.round].length;
        if (p0Done && p1Done && room.round >= room.packs - 1) {
          room.status = 'finished';
        }
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      if (req.method === 'POST' && action === 'next') {
        const body = await readJSON(req);
        const idx = roomPlayerIndex(room, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in room.' });
        if (room.status !== 'playing') return send(res, 400, { error: 'Battle not active.' });
        const p0Done = room.ripped[0] && room.flipped[0][room.round].size >= room.packsData[0][room.round].length;
        const p1Done = room.ripped[1] && room.flipped[1][room.round].size >= room.packsData[1][room.round].length;
        if (!p0Done || !p1Done) return send(res, 400, { error: 'Wait for both players to finish flipping.' });
        room.nextReady[idx] = true;
        if (room.nextReady[0] && room.nextReady[1]) {
          if (room.round + 1 < room.packs) {
            room.round++;
            room.ripped = [false, false];
            room.nextReady = [false, false];
            room.lastHit = null;
          } else {
            room.status = 'finished';
          }
        }
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      if (req.method === 'POST' && action === 'rematch') {
        const body = await readJSON(req);
        const idx = roomPlayerIndex(room, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in room.' });
        room.rematchReady[idx] = true;
        if (room.rematchReady[0] && room.rematchReady[1]) {
          room.ante = [null, null];
          await dealRoomBattle(room);
        }
        broadcastRoom(room);
        return send(res, 200, { room: sanitizeRoomFor(room, idx) });
      }

      return send(res, 405, { error: 'method not allowed' });
    }

    // ---- Live Trade Center rooms (/api/trades) ----
    if (p === '/api/trades' && req.method === 'POST') {
      const body = await readJSON(req);
      const code = makeTradeCode();
      const playerId = crypto.randomUUID();
      const trade = {
        code,
        status: 'open', // open | completed | cancelled
        createdAt: Date.now(),
        updatedAt: Date.now(),
        players: [{ id: playerId, name: cleanName(body.name, 'Player 1') }, null],
        offers: [[], []],
        locked: [false, false],
        clients: new Set(),
      };
      trades.set(code, trade);
      return send(res, 200, { code, playerId, trade: sanitizeTradeFor(trade, 0) });
    }

    const tm = p.match(/^\/api\/trades\/([A-Z0-9]{4,8})(?:\/(join|offer|lock|cancel|events))?$/i);
    if (tm) {
      const code = tm[1].toUpperCase();
      const action = (tm[2] || '').toLowerCase();
      const trade = trades.get(code);
      if (!trade) return send(res, 404, { error: 'Trade room not found or expired.' });
      trade.updatedAt = Date.now();

      if (req.method === 'GET' && !action) {
        const idx = tradePlayerIndex(trade, url.searchParams.get('playerId'));
        return send(res, 200, { trade: sanitizeTradeFor(trade, idx) });
      }
      if (req.method === 'GET' && action === 'events') {
        const idx = tradePlayerIndex(trade, url.searchParams.get('playerId'));
        if (idx === -1) return send(res, 403, { error: 'Not in trade room.' });
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const client = { res, playerIdx: idx };
        trade.clients.add(client);
        res.write(`event: state\ndata: ${JSON.stringify(sanitizeTradeFor(trade, idx))}\n\n`);
        const hb = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { clearInterval(hb); }
        }, 15000);
        req.on('close', () => { clearInterval(hb); trade.clients.delete(client); });
        return;
      }
      if (req.method === 'POST' && action === 'join') {
        const body = await readJSON(req);
        if (body.playerId) {
          const ex = tradePlayerIndex(trade, body.playerId);
          if (ex !== -1) return send(res, 200, { code, playerId: body.playerId, trade: sanitizeTradeFor(trade, ex) });
        }
        if (trade.players[1]) return send(res, 409, { error: 'Trade room is already full.' });
        const playerId = crypto.randomUUID();
        trade.players[1] = { id: playerId, name: cleanName(body.name, 'Player 2') };
        broadcastTrade(trade);
        return send(res, 200, { code, playerId, trade: sanitizeTradeFor(trade, 1) });
      }
      if (req.method === 'POST' && action === 'offer') {
        const body = await readJSON(req);
        const idx = tradePlayerIndex(trade, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in trade room.' });
        if (trade.status !== 'open') return send(res, 400, { error: 'Trade is already closed.' });
        const rawCards = Array.isArray(body.cards) ? body.cards.slice(0, 3) : [];
        trade.offers[idx] = rawCards.map((c) => ({
          id: String(c.id || '').slice(0, 80),
          cardId: String(c.cardId || c.id || '').slice(0, 64),
          name: String(c.name || 'Card').slice(0, 120),
          number: String(c.number || '').slice(0, 32),
          set: String(c.set || '').slice(0, 120),
          rarity: String(c.rarity || '').slice(0, 80),
          variant: String(c.variant || '').slice(0, 60),
          grade: Math.max(0, Math.min(10, Math.floor(Number(c.grade) || 0))),
          disp: c.disp ? String(c.disp).slice(0, 8) : null,
          grader: c.grader ? String(c.grader).slice(0, 8) : null,
          blackLabel: !!c.blackLabel,
          pristine: !!c.pristine,
          tagScore: c.tagScore != null ? Number(c.tagScore) : null,
          cert: c.cert ? String(c.cert).slice(0, 20) : null,
          subgrades: c.subgrades || null,
          gradeLabel: c.gradeLabel ? String(c.gradeLabel).slice(0, 60) : '',
          price: Math.max(0, Math.min(1000000, +(Number(c.price) || 0).toFixed(2))),
          basePrice: Math.max(0, Math.min(1000000, +(Number(c.basePrice ?? c.price) || 0).toFixed(2))),
          img: String(c.img || '').slice(0, 512),
          large: String(c.large || '').slice(0, 512),
          tier: String(c.tier || 'rare').slice(0, 24),
          reverse: !!c.reverse,
        }));
        trade.locked = [false, false]; // Anti-scam: editing offer unlocks both sides
        broadcastTrade(trade);
        return send(res, 200, { trade: sanitizeTradeFor(trade, idx) });
      }
      if (req.method === 'POST' && action === 'lock') {
        const body = await readJSON(req);
        const idx = tradePlayerIndex(trade, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in trade room.' });
        if (trade.status !== 'open') return send(res, 400, { error: 'Trade is already closed.' });
        if (!trade.players[1]) return send(res, 400, { error: 'Waiting for your friend to join.' });
        trade.locked[idx] = body.locked === undefined ? !trade.locked[idx] : !!body.locked;
        if (trade.locked[0] && trade.locked[1] && (trade.offers[0].length > 0 || trade.offers[1].length > 0)) {
          trade.status = 'completed';
          trade.completedAt = Date.now();
        }
        broadcastTrade(trade);
        return send(res, 200, { trade: sanitizeTradeFor(trade, idx) });
      }
      if (req.method === 'POST' && action === 'cancel') {
        const body = await readJSON(req);
        const idx = tradePlayerIndex(trade, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in trade room.' });
        if (trade.status === 'open') {
          trade.status = 'cancelled';
          broadcastTrade(trade);
        }
        return send(res, 200, { trade: sanitizeTradeFor(trade, idx) });
      }
      return send(res, 405, { error: 'method not allowed' });
    }

    // ---- Family Pack-Off Party Mode (2-8 Players, /api/party) ----
    if (p === '/api/party' && req.method === 'POST') {
      const body = await readJSON(req);
      const setId = String(body.setId || 'sv3pt5').slice(0, 32);
      const packs = Math.max(1, Math.min(5, Math.floor(Number(body.packs) || 3)));
      const stakes = body.stakes === 'bankroll' ? 'bankroll' : 'free';
      const sets = await getSets();
      const setObj = sets.find((s) => s.id === setId) || sets[0];
      const rawCards = await getCards(setObj.id);
      const prep = PokePacks.prepareSet(setObj, rawCards);
      const code = makePartyCode();
      const playerId = crypto.randomUUID();
      const party = {
        code,
        status: 'lobby',
        setId: setObj.id,
        setName: setObj.name,
        setLogo: setObj.images?.logo || '',
        packs,
        stakes,
        packCost: prep.suggestedCost,
        roundId: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        players: [{ id: playerId, name: cleanName(body.name, 'Host'), opened: 0, total: 0, best: null, packsData: [] }],
        clients: new Set(),
      };
      parties.set(code, party);
      return send(res, 200, { code, playerId, party: sanitizePartyFor(party, 0) });
    }

    const pm = p.match(/^\/api\/party\/([A-Z0-9]{4,8})(?:\/(join|start|progress|rematch|events))?$/i);
    if (pm) {
      const code = pm[1].toUpperCase();
      const action = (pm[2] || '').toLowerCase();
      const party = parties.get(code);
      if (!party) return send(res, 404, { error: 'Party room not found or expired.' });
      party.updatedAt = Date.now();

      if (req.method === 'GET' && !action) {
        const idx = partyPlayerIndex(party, url.searchParams.get('playerId'));
        return send(res, 200, { party: sanitizePartyFor(party, idx) });
      }
      if (req.method === 'GET' && action === 'events') {
        const idx = partyPlayerIndex(party, url.searchParams.get('playerId'));
        if (idx === -1) return send(res, 403, { error: 'Not in party room.' });
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const client = { res, playerIdx: idx };
        party.clients.add(client);
        res.write(`event: state\ndata: ${JSON.stringify(sanitizePartyFor(party, idx))}\n\n`);
        const hb = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { clearInterval(hb); }
        }, 15000);
        req.on('close', () => { clearInterval(hb); party.clients.delete(client); });
        return;
      }
      if (req.method === 'POST' && action === 'join') {
        const body = await readJSON(req);
        if (body.playerId) {
          const ex = partyPlayerIndex(party, body.playerId);
          if (ex !== -1) return send(res, 200, { code, playerId: body.playerId, party: sanitizePartyFor(party, ex) });
        }
        if (party.status !== 'lobby') return send(res, 409, { error: 'Party Pack-Off has already started!' });
        if (party.players.length >= 8) return send(res, 409, { error: 'Party is full (max 8 players).' });
        const playerId = crypto.randomUUID();
        party.players.push({ id: playerId, name: cleanName(body.name, `Player ${party.players.length + 1}`), opened: 0, total: 0, best: null, packsData: [] });
        const idx = party.players.length - 1;
        broadcastParty(party);
        return send(res, 200, { code, playerId, party: sanitizePartyFor(party, idx) });
      }
      if (req.method === 'POST' && (action === 'start' || action === 'rematch')) {
        const body = await readJSON(req);
        const idx = partyPlayerIndex(party, body.playerId);
        if (idx !== 0) return send(res, 403, { error: 'Only the host can start the Family Pack-Off.' });
        const sets = await getSets();
        const setObj = sets.find((s) => s.id === party.setId) || sets[0];
        const rawCards = await getCards(setObj.id);
        const prep = PokePacks.prepareSet(setObj, rawCards);
        party.status = 'playing';
        if (action === 'rematch') party.roundId = (party.roundId || 1) + 1;
        for (const pl of party.players) {
          pl.opened = 0;
          pl.total = 0;
          pl.best = null;
          pl.packsData = [];
          for (let r = 0; r < party.packs; r++) pl.packsData.push(PokePacks.openPack(prep));
        }
        broadcastParty(party);
        return send(res, 200, { party: sanitizePartyFor(party, idx) });
      }
      if (req.method === 'POST' && action === 'progress') {
        const body = await readJSON(req);
        const idx = partyPlayerIndex(party, body.playerId);
        if (idx === -1) return send(res, 403, { error: 'Not in party room.' });
        if (party.status !== 'playing') return send(res, 400, { error: 'Party is not active.' });
        const pl = party.players[idx];
        const opened = Math.max(pl.opened, Math.min(party.packs, Math.floor(Number(body.opened) || 0)));
        pl.opened = opened;
        let tot = 0;
        let best = null;
        for (let r = 0; r < opened; r++) {
          for (const c of (pl.packsData[r] || [])) {
            tot += c.price || 0;
            if (!best || (c.price || 0) > best.price) {
              best = { name: c.card.name, price: c.price, img: c.card.images?.small || '', rarity: c.card.rarity || '' };
            }
          }
        }
        pl.total = +tot.toFixed(2);
        pl.best = best;
        if (party.players.every((x) => x.opened >= party.packs)) {
          party.status = 'finished';
        }
        broadcastParty(party);
        return send(res, 200, { party: sanitizePartyFor(party, idx) });
      }
      return send(res, 405, { error: 'method not allowed' });
    }

    if (p.startsWith('/api/hitfeed') || p.startsWith('/api/weekly') || p.startsWith('/api/popreport') || p.startsWith('/api/profile-theme') || p.startsWith('/api/mail/')) {
      await ensureCloudStateHydrated();
    }

    // ---- Live Global "Big Hit" News Ticker (/api/hitfeed) ----
    if (p === '/api/hitfeed' && req.method === 'GET') {
      return send(res, 200, { hits: globalHitFeed });
    }
    if (p === '/api/hitfeed' && req.method === 'POST') {
      const body = await readJSON(req);
      const hit = pushGlobalHit(body);
      return send(res, 200, { ok: !!hit, hit });
    }
    if (p === '/api/hitfeed/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      hitFeedClients.add(res);
      res.write(`event: init\ndata: ${JSON.stringify({ hits: globalHitFeed })}\n\n`);
      const hb = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { clearInterval(hb); hitFeedClients.delete(res); }
      }, 20000);
      req.on('close', () => { clearInterval(hb); hitFeedClients.delete(res); });
      return;
    }

    // ---- 🗓️ Weekly Community "Set of the Week" Pack-Off (/api/weekly) ----
    if (p === '/api/weekly' && req.method === 'GET') {
      const challenge = PokePacks.currentWeeklyChallenge();
      const board = getWeeklyBoard(challenge.weekSlot);
      return send(res, 200, { challenge, leaderboard: board.slice(0, 25) });
    }
    if (p === '/api/weekly/submit' && req.method === 'POST') {
      const body = await readJSON(req);
      const challenge = PokePacks.currentWeeklyChallenge();
      const board = getWeeklyBoard(challenge.weekSlot);
      const trainer = cleanName(body.trainer, 'Trainer').slice(0, 28);
      const totalVal = Math.max(0, Math.min(250000, +(Number(body.totalVal) || 0).toFixed(2)));
      const bestPrice = Math.max(0, Math.min(250000, +(Number(body.bestPrice) || 0).toFixed(2)));
      const entry = {
        trainer,
        totalVal,
        bestCard: String(body.bestCard || '').trim().slice(0, 90),
        bestPrice,
        bestImg: safeHttpUrl(body.bestImg),
        t: Date.now(),
      };
      const exIdx = board.findIndex((x) => x.trainer.toLowerCase() === trainer.toLowerCase());
      if (exIdx >= 0) {
        if (entry.totalVal > board[exIdx].totalVal) board[exIdx] = entry;
      } else {
        board.push(entry);
      }
      board.sort((a, b) => (b.totalVal - a.totalVal) || (a.t - b.t));
      if (board.length > 50) board.length = 50;
      persistWeeklyBoards();
      const rank = board.findIndex((x) => x.trainer.toLowerCase() === trainer.toLowerCase()) + 1;
      return send(res, 200, { ok: true, rank, challenge, leaderboard: board.slice(0, 25) });
    }

    // ---- 🏆 Global Graded "Pop Report" & POP 1 Tracker (/api/popreport) ----
    if (p === '/api/popreport' && req.method === 'GET') {
      const all = [...popReportMap.values()];
      const totalSlabs = all.reduce((a, r) => a + r.pop, 0);
      const uniquePop1 = all.filter((r) => r.pop === 1).length;
      const topEntries = all
        .slice()
        .sort((a, b) => ((a.pop === 1 ? 1 : 0) !== (b.pop === 1 ? 1 : 0) ? (b.pop === 1 ? 1 : -1) : (b.price - a.price)) || (b.lastAt - a.lastAt))
        .slice(0, 40);
      return send(res, 200, { totalSlabs, uniquePop1, entries: topEntries });
    }
    if (p === '/api/popreport/record' && req.method === 'POST') {
      const body = await readJSON(req);
      const out = recordPopReport(body);
      if (!out) return send(res, 400, { error: 'Invalid slab record' });
      return send(res, 200, out);
    }

    // ---- 🎨 Public Profile Wallpaper & Collector Level API (/api/profile-theme) ----
    if (p === '/api/profile-theme' && req.method === 'POST') {
      const body = await readJSON(req);
      const out = saveProfileTheme(body);
      if (!out) return send(res, 400, { error: 'Invalid uid' });
      return send(res, 200, out);
    }
    let ptMatch = p.match(/^\/api\/profile-theme\/([a-zA-Z0-9._-]{1,128})$/);
    if (ptMatch && req.method === 'GET') {
      const rec = profileThemesMap.get(ptMatch[1]) || null;
      return send(res, 200, { theme: rec });
    }

    // ---- 🎁 Family Gift Drops & Async Offline Trade Mail API (/api/mail/*) ----
    if (p === '/api/mail/register' && req.method === 'POST') {
      const body = await readJSON(req);
      const tr = registerMailTrainer(body);
      if (!tr) return send(res, 400, { error: 'Invalid trainer uid' });
      return send(res, 200, { ok: true, trainer: tr });
    }
    if (p === '/api/mail/trainers' && req.method === 'GET') {
      const askUid = cleanUid(url.searchParams.get('uid'));
      const list = Object.values(familyMailState.trainers)
        .filter((t) => t && t.uid && t.uid !== askUid && !String(t.uid).startsWith('qa_'))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 60);
      return send(res, 200, { trainers: list });
    }
    if (p === '/api/mail/leaderboard-meta' && req.method === 'GET') {
      const trainers = {};
      for (const [uid, tr] of Object.entries(familyMailState.trainers)) {
        if (!tr || !uid || String(uid).startsWith('qa_')) continue;
        const th = profileThemesMap.get(uid);
        trainers[uid] = {
          ...tr,
          playmat: th?.playmat || tr.playmat || 'default',
          level: Math.max(Number(th?.level) || 1, Number(tr.level) || 1),
          rankName: th?.rankName || tr.rankName || 'Rookie Ripper',
        };
      }
      return send(res, 200, { trainers }, 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
    }
    if (p === '/api/mail/inbox' && req.method === 'GET') {
      const uid = cleanUid(url.searchParams.get('uid'));
      if (!uid) return send(res, 200, { incoming: [], outgoing: [], unreadCount: 0 });
      const incoming = familyMailState.items
        .filter((m) => m.toUid === uid && m.status !== 'cancelled')
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50);
      const outgoing = familyMailState.items
        .filter((m) => m.fromUid === uid && m.kind === 'trade_offer')
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 30);
      const unreadCount = incoming.filter((m) => m.status === 'pending').length;
      return send(res, 200, { incoming, outgoing, unreadCount });
    }
    if (p === '/api/mail/gift' && req.method === 'POST') {
      const body = await readJSON(req);
      const fromUid = cleanUid(body.fromUid);
      const toUid = cleanUid(body.toUid);
      if (!fromUid || !toUid) return send(res, 400, { error: 'Missing sender or recipient' });
      if (fromUid === toUid) return send(res, 400, { error: 'Pick a family member or friend to gift!' });
      const giftType = ['booster_pack', 'binder_card', 'sealed_item'].includes(body.giftType) ? body.giftType : 'booster_pack';
      const wrapTheme = ['gold', 'pikachu', 'masterball', 'charizard'].includes(body.wrapTheme) ? body.wrapTheme : 'gold';
      let payload = null;
      if (giftType === 'booster_pack') {
        payload = {
          setId: String(body.setId || 'sv3pt5').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32),
          setName: String(body.setName || '151').trim().slice(0, 100),
          packCost: Math.max(1, Math.min(2500, +(Number(body.packCost) || 5).toFixed(2))),
        };
      } else if (giftType === 'binder_card') {
        payload = { card: sanitizeMailCard(body.card) };
        if (!payload.card) return send(res, 400, { error: 'Invalid card payload' });
      } else if (giftType === 'sealed_item') {
        payload = { sealed: sanitizeMailSealed(body.sealed) };
        if (!payload.sealed) return send(res, 400, { error: 'Invalid sealed item payload' });
      }
      const item = {
        id: 'mail_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
        kind: 'gift',
        giftType,
        wrapTheme,
        fromUid,
        fromName: cleanName(body.fromName, 'Trainer').slice(0, 36),
        toUid,
        toName: cleanName(body.toName, 'Trainer').slice(0, 36),
        note: String(body.note || '').trim().slice(0, 160),
        payload,
        status: 'pending',
        createdAt: Date.now(),
      };
      familyMailState.items.push(item);
      persistFamilyMail();
      return send(res, 200, { ok: true, item });
    }
    if (p === '/api/mail/trade-offer' && req.method === 'POST') {
      const body = await readJSON(req);
      const fromUid = cleanUid(body.fromUid);
      const toUid = cleanUid(body.toUid);
      if (!fromUid || !toUid || fromUid === toUid) return send(res, 400, { error: 'Pick another trainer to trade with!' });
      const offeredCards = Array.isArray(body.offeredCards)
        ? body.offeredCards.slice(0, 3).map(sanitizeMailCard).filter(Boolean)
        : [];
      const offeredCash = Math.max(0, Math.min(2500, +(Number(body.offeredCash) || 0).toFixed(2)));
      if (!offeredCards.length && offeredCash <= 0) return send(res, 400, { error: 'Add at least 1 card or cash to offer!' });
      const requestedCard = sanitizeMailCard(body.requestedCard);
      if (!requestedCard) return send(res, 400, { error: 'Pick a target card from their Showcase!' });
      const item = {
        id: 'trade_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
        kind: 'trade_offer',
        fromUid,
        fromName: cleanName(body.fromName, 'Trainer').slice(0, 36),
        toUid,
        toName: cleanName(body.toName, 'Trainer').slice(0, 36),
        note: String(body.note || '').trim().slice(0, 160),
        offeredCards,
        offeredCash,
        requestedCard,
        status: 'pending',
        createdAt: Date.now(),
      };
      familyMailState.items.push(item);
      persistFamilyMail();
      return send(res, 200, { ok: true, item });
    }
    if (p === '/api/mail/claim' && req.method === 'POST') {
      const body = await readJSON(req);
      const uid = cleanUid(body.uid);
      const mailId = String(body.mailId || '').slice(0, 80);
      const item = familyMailState.items.find((m) => m.id === mailId && m.toUid === uid);
      if (!item) return send(res, 404, { error: 'Parcel not found' });
      if (item.status !== 'pending') return send(res, 400, { error: 'Already claimed!' });
      if (!['gift', 'trade_payout', 'trade_refund'].includes(item.kind)) {
        return send(res, 400, { error: 'Use Accept/Decline for trade offers' });
      }
      item.status = 'claimed';
      item.claimedAt = Date.now();
      persistFamilyMail();
      return send(res, 200, { ok: true, item });
    }
    if (p === '/api/mail/trade-respond' && req.method === 'POST') {
      const body = await readJSON(req);
      const uid = cleanUid(body.uid);
      const mailId = String(body.mailId || '').slice(0, 80);
      const action = String(body.action || ''); // 'accept' | 'decline' | 'cancel'
      const offer = familyMailState.items.find((m) => m.id === mailId && m.kind === 'trade_offer');
      if (!offer) return send(res, 404, { error: 'Trade offer not found' });
      if (offer.status !== 'pending') return send(res, 400, { error: `Trade already ${offer.status}` });

      if (action === 'cancel') {
        if (offer.fromUid !== uid) return send(res, 403, { error: 'Only sender can cancel' });
        offer.status = 'cancelled';
        offer.resolvedAt = Date.now();
        persistFamilyMail();
        return send(res, 200, {
          ok: true,
          refundCards: offer.offeredCards || [],
          refundCash: offer.offeredCash || 0,
        });
      }

      if (offer.toUid !== uid) return send(res, 403, { error: 'Not recipient of this trade' });

      if (action === 'decline') {
        offer.status = 'declined';
        offer.resolvedAt = Date.now();
        // Send escrowed cards & cash safely back to original sender's inbox!
        familyMailState.items.push({
          id: 'refund_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
          kind: 'trade_refund',
          fromUid: offer.toUid,
          fromName: offer.toName,
          toUid: offer.fromUid,
          toName: offer.fromName,
          note: `${offer.toName} declined the trade offer — your escrowed items are returned!`,
          payload: { cards: offer.offeredCards || [], cash: offer.offeredCash || 0 },
          status: 'pending',
          createdAt: Date.now(),
        });
        persistFamilyMail();
        return send(res, 200, { ok: true, status: 'declined' });
      }

      if (action === 'accept') {
        const fulfilledCard = sanitizeMailCard(body.fulfilledCard);
        if (!fulfilledCard) return send(res, 400, { error: 'Missing requested card to complete trade' });
        offer.status = 'accepted';
        offer.resolvedAt = Date.now();
        // Deliver the recipient's traded card into the original sender's claimable inbox!
        familyMailState.items.push({
          id: 'payout_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
          kind: 'trade_payout',
          fromUid: offer.toUid,
          fromName: offer.toName,
          toUid: offer.fromUid,
          toName: offer.fromName,
          note: `🎉 ${offer.toName} accepted your trade! Claim your ${fulfilledCard.name}!`,
          payload: { cards: [fulfilledCard], cash: 0 },
          status: 'pending',
          createdAt: Date.now(),
        });
        persistFamilyMail();
        return send(res, 200, {
          ok: true,
          status: 'accepted',
          receiveCards: offer.offeredCards || [],
          receiveCash: offer.offeredCash || 0,
        });
      }
      return send(res, 400, { error: 'Invalid trade action' });
    }

    let m = p.match(/^\/api\/cards\/([a-z0-9.\-]+)$/i);
    if (m) {
      const cards = await getCards(m[1]);
      prefetchImages(cards);
      return send(res, 200, cards);
    }
    m = p.match(/^\/img\/([a-z0-9._\-]+\/[a-z0-9._\-]+\.(png|jpg))$/i);
    if (m) {
      const buf = await getImage(m[1]);
      return send(res, 200, buf, MIME['.' + m[2].toLowerCase()], { 'Cache-Control': 'public, max-age=604800' });
    }
    // static files
    const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const file = path.join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'forbidden' });
    const data = await fsp.readFile(file);
    const ext = path.extname(file).toLowerCase();
    const cacheCtrl = (ext === '.html' || ext === '.css' || ext === '.js')
      ? 'no-cache, no-store, must-revalidate'
      : (p.startsWith('/wallpapers/') || p.startsWith('/foils/'))
        ? 'public, max-age=604800'
        : 'no-cache';
    return send(res, 200, data, MIME[ext] || 'application/octet-stream', { 'Cache-Control': cacheCtrl });
  } catch (e) {
    const notFound = e.code === 'ENOENT' || /HTTP 404/.test(String(e.message));
    console.error(`[${req.method} ${p}]`, e.message);
    return send(res, notFound ? 404 : 502, { error: notFound ? 'not found' : 'upstream error: ' + e.message });
  }
});

server.listen(PORT, () => {
  console.log(`PokéPack Battles running at http://localhost:${PORT}`);
  // Warm the cache for the set list and a few popular sets in the background.
  getSets()
    .then(async () => {
      for (const id of ['sv3pt5', 'sv8pt5', 'base1', 'swsh7', 'me1']) {
        await getCards(id).then(c => console.log(`warmed ${id}: ${c.length} cards`)).catch(e => console.warn(`warm ${id} failed:`, e.message));
      }
    })
    .catch(e => console.warn('warm sets failed:', e.message));
});
