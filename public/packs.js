/* Shared Pokémon TCG pricing, rarity tiers, EV calculation, God Packs,
 * Virtual Grading (PSA 7-10), Gym Ladder definitions, and pack generator.
 * Loaded both in Node (server.js for fair multiplayer packs) and in the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PokePacks = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TIERS = ['common', 'uncommon', 'rare', 'holo', 'double', 'ultra', 'illustration', 'special'];
  const TIER_LABEL = {
    common: 'Common',
    uncommon: 'Uncommon',
    rare: 'Rare',
    holo: 'Holo Rare',
    double: 'DOUBLE RARE!',
    ultra: 'ULTRA RARE!',
    illustration: 'ILLUSTRATION RARE!',
    special: 'SECRET HIT!!',
  };
  const TIER_COLOR = {
    rare: 'var(--t-rare)',
    holo: 'var(--t-holo)',
    double: 'var(--t-double)',
    ultra: 'var(--t-ultra)',
    illustration: 'var(--t-illustration)',
    special: 'var(--t-special)',
  };

  const FALLBACK_PRICE = {
    common: 0.05, uncommon: 0.1, rare: 0.25, holo: 0.65,
    double: 1.5, ultra: 4.5, illustration: 6.0, special: 25.0,
  };

  // Fun-tuned booster-pack rare-slot odds (~46% slot-10 hits + 9% slot-9 double-hit IR = ~51% any hit!).
  const RARE_W_SV = { rare: 0.48, holo: 0.08, double: 0.22, ultra: 0.105, illustration: 0.087, special: 0.028 };
  const RARE_W_SWSH = { rare: 0.38, holo: 0.15, double: 0.22, ultra: 0.14, illustration: 0.075, special: 0.035 };
  const RARE_W_VINTAGE = { rare: 0.54, holo: 0.435, special: 0.025 };
  // Reverse holo slot weights across Common, Uncommon, Rare, and Holo Rare (so Evolutions Rev Charizard, Fireworks Gengar, EX Stamped Holos all pull!)
  const REVERSE_W = { common: 0.44, uncommon: 0.28, rare: 0.14, holo: 0.14 };
  const VINTAGE_SERIES = ['Base', 'Gym', 'Neo', 'E-Card', 'Legendary Collection'];
  const EUR_TO_USD = 1.08;
  const GOD_PACK_CHANCE = 0.01; // ~1 in 100 packs!

  // Smooth value-calibrated weight for high-tier Alt Arts / SIRs / Trophy Grails within Ultra/Illustration/Special pools
  function chaseCardWeight(c) {
    if (/rgb rare|monochrome|black white/i.test(c?.rarity || '')) return 0.02;
    const p = Number(c?.pN ?? c?.price ?? 0);
    if (p > 25) return Math.max(0.022, Math.pow(25 / p, 0.75));
    return 1;
  }

  // Curated pool for Chaos Draft mode (always pre-warmed on server!).
  const CHAOS_SET_IDS = ['sv3pt5', 'sv8pt5', 'swsh7', 'me1', 'base1'];

  // Trainer / Gym Leader solo campaign ladder.
  const LADDER = [
    {
      id: 'rookie', name: 'Youngster Joey', title: 'Rookie Trainer', badge: 'Rookie Badge', emoji: '🧢',
      setId: 'me1', setLabel: 'Mega Evolution', packs: 1, rule: 'total', entryFee: 5, reward: 25,
      tagline: 'Warm up with a 1-pack Mega Evolution duel!',
    },
    {
      id: 'boulder', name: 'Gym Leader Brock', title: 'Pewter City Gym', badge: 'Boulder Badge', emoji: '🪨',
      setId: 'sv3pt5', setLabel: '151', packs: 3, rule: 'total', entryFee: 15, reward: 65,
      tagline: 'Classic Kanto 151 — 3 packs each, total value wins.',
    },
    {
      id: 'cascade', name: 'Gym Leader Misty', title: 'Cerulean City Gym', badge: 'Cascade Badge', emoji: '💧',
      setId: 'me1', setLabel: 'Mega Evolution', packs: 3, rule: 'highest', entryFee: 25, reward: 100,
      tagline: 'Sudden Death: only your single biggest hit counts!',
    },
    {
      id: 'rainbow', name: 'Gym Leader Erika', title: 'Celadon City Gym', badge: 'Rainbow Badge', emoji: '🌸',
      setId: 'sv8pt5', setLabel: 'Prismatic Evolutions', packs: 5, rule: 'total', entryFee: 45, reward: 175,
      tagline: '5 packs of Prismatic Evolutions — chase the Eeveelutions!',
    },
    {
      id: 'earth', name: 'Boss Giovanni', title: 'Viridian Gym Boss', badge: 'Earth Badge', emoji: '🕶️',
      setId: 'swsh7', setLabel: 'Evolving Skies', packs: 5, rule: 'highest', entryFee: 70, reward: 300,
      tagline: 'High-stakes Evolving Skies — highest single card takes all!',
    },
    {
      id: 'champion', name: 'Champion Cynthia', title: 'League Champion', badge: 'Champion Crown', emoji: '👑',
      setId: 'chaos', setLabel: 'Chaos Draft', packs: 3, rule: 'total', entryFee: 120, reward: 550,
      tagline: '3 random-era packs (Base, Evolving Skies, 151, Prismatic, Mega)!',
    },
  ];

  // Era detection for realistic grading curves & multipliers.
  const MID_SERIES = ['DP', 'Diamond & Pearl', 'Platinum', 'HeartGold & SoulSilver', 'Black & White', 'XY', 'Sun & Moon', 'POP', 'NP'];
  const ERA_META = {
    vintage: { id: 'vintage', label: 'Vintage (1999–2007)', note: 'WOTC, e-Card & EX Era · ultra-strict gem rate · massive 10x–25x upside' },
    mid: { id: 'mid', label: 'Mid-Era (2008–2019)', note: 'DP, HGSS, BW, XY & Sun & Moon · moderate gem rate · 4x–12x upside' },
    modern: { id: 'modern', label: 'Modern (2020+)', note: 'Pack-fresh high gem rate · 2x–6x upside + slab floor' },
  };

  function eraOfSet(setOrName, seriesOpt) {
    const id = typeof setOrName === 'object' ? String(setOrName?.id || '').toLowerCase() : '';
    const series = typeof setOrName === 'object' ? (setOrName?.series || '') : (seriesOpt || '');
    const name = typeof setOrName === 'object' ? (setOrName?.name || '') : String(setOrName || '');
    const s = `${series} ${name}`;
    if (
      VINTAGE_SERIES.some((v) => series === v)
      || series === 'EX'
      || /^ex\d+$/i.test(id)
      || /\b(Base|Jungle|Fossil|Team Rocket|Gym Heroes|Gym Challenge|Neo |Expedition|Aquapolis|Skyridge|Legendary Collection|Ruby & Sapphire|Sandstorm|Hidden Legends|FireRed|Deoxys|Emerald|Unseen Forces|Delta Species|Legend Maker|Holon Phantoms|Crystal Guardians|Dragon Frontiers|Power Keepers)\b/i.test(name)
    ) {
      return 'vintage';
    }
    if (MID_SERIES.some((m) => series.includes(m)) || /\b(Diamond|Pearl|Platinum|HeartGold|SoulSilver|Call of Legends|Black & White|XY|Sun & Moon|Hidden Fates|Team Up|Unbroken Bonds|Cosmic Eclipse|Dragon Majesty)\b/i.test(s)) {
      return 'mid';
    }
    return 'modern';
  }

  // Era-calibrated grade tables for PSA, BGS (Beckett), CGC, and TAG.
  const GRADERS = {
    PSA: {
      id: 'PSA',
      name: 'PSA',
      tagline: 'Classic Red/Gold Label · Most liquid standard Gem Mint 10',
      baseFee: 15,
      highFee: 25,
      eras: {
        vintage: [
          { grade: 10, disp: '10', label: 'PSA 10 GEM MINT', short: 'PSA 10', mult: 18.0, floor: 65, weight: 0.03 },
          { grade: 9, disp: '9', label: 'PSA 9 MINT', short: 'PSA 9', mult: 4.2, floor: 25, weight: 0.16 },
          { grade: 8, disp: '8', label: 'PSA 8 NM-MT', short: 'PSA 8', mult: 1.6, floor: 14, weight: 0.36 },
          { grade: 7, disp: '7', label: 'PSA 7 NEAR MINT', short: 'PSA 7', mult: 1.05, floor: 9, weight: 0.30 },
          { grade: 6, disp: '6', label: 'PSA 6 EX-MT', short: 'PSA 6', mult: 0.72, floor: 6, weight: 0.15 },
        ],
        mid: [
          { grade: 10, disp: '10', label: 'PSA 10 GEM MINT', short: 'PSA 10', mult: 5.2, floor: 24, weight: 0.18 },
          { grade: 9, disp: '9', label: 'PSA 9 MINT', short: 'PSA 9', mult: 1.8, floor: 12, weight: 0.38 },
          { grade: 8, disp: '8', label: 'PSA 8 NM-MT', short: 'PSA 8', mult: 1.05, floor: 7, weight: 0.28 },
          { grade: 7, disp: '7', label: 'PSA 7 NEAR MINT', short: 'PSA 7', mult: 0.78, floor: 5, weight: 0.16 },
        ],
        modern: [
          { grade: 10, disp: '10', label: 'PSA 10 GEM MINT', short: 'PSA 10', mult: 2.35, floor: 14, weight: 0.46 },
          { grade: 9, disp: '9', label: 'PSA 9 MINT', short: 'PSA 9', mult: 1.15, floor: 7, weight: 0.39 },
          { grade: 8, disp: '8', label: 'PSA 8 NM-MT', short: 'PSA 8', mult: 0.88, floor: 4, weight: 0.12 },
          { grade: 7, disp: '7', label: 'PSA 7 NEAR MINT', short: 'PSA 7', mult: 0.68, floor: 3, weight: 0.03 },
        ],
      },
    },
    BGS: {
      id: 'BGS',
      name: 'BGS',
      tagline: 'Beckett Subgrades + Half-Grades · Hunt the Quad-10 BLACK LABEL!',
      baseFee: 18,
      highFee: 30,
      eras: {
        vintage: [
          { grade: 10, disp: '10', blackLabel: true, pristine: true, label: 'BGS 10 BLACK LABEL', short: 'BGS 10 BL', mult: 40.0, floor: 200, weight: 0.005 },
          { grade: 10, disp: '10', pristine: true, label: 'BGS 10 PRISTINE', short: 'BGS 10★', mult: 22.0, floor: 90, weight: 0.015 },
          { grade: 9, disp: '9.5', label: 'BGS 9.5 GEM MINT', short: 'BGS 9.5', mult: 11.5, floor: 45, weight: 0.06 },
          { grade: 9, disp: '9', label: 'BGS 9 MINT', short: 'BGS 9', mult: 3.6, floor: 20, weight: 0.20 },
          { grade: 8, disp: '8.5', label: 'BGS 8.5 NM-MT+', short: 'BGS 8.5', mult: 2.0, floor: 14, weight: 0.26 },
          { grade: 8, disp: '8', label: 'BGS 8 NM-MT', short: 'BGS 8', mult: 1.35, floor: 10, weight: 0.26 },
          { grade: 7, disp: '7', label: 'BGS 7 NEAR MINT', short: 'BGS 7', mult: 0.9, floor: 7, weight: 0.20 },
        ],
        mid: [
          { grade: 10, disp: '10', blackLabel: true, pristine: true, label: 'BGS 10 BLACK LABEL', short: 'BGS 10 BL', mult: 14.0, floor: 75, weight: 0.015 },
          { grade: 10, disp: '10', pristine: true, label: 'BGS 10 PRISTINE', short: 'BGS 10★', mult: 7.5, floor: 36, weight: 0.045 },
          { grade: 9, disp: '9.5', label: 'BGS 9.5 GEM MINT', short: 'BGS 9.5', mult: 4.1, floor: 20, weight: 0.22 },
          { grade: 9, disp: '9', label: 'BGS 9 MINT', short: 'BGS 9', mult: 1.65, floor: 10, weight: 0.36 },
          { grade: 8, disp: '8.5', label: 'BGS 8.5 NM-MT+', short: 'BGS 8.5', mult: 1.15, floor: 7, weight: 0.22 },
          { grade: 8, disp: '8', label: 'BGS 8 NM-MT', short: 'BGS 8', mult: 0.9, floor: 5, weight: 0.14 },
        ],
        modern: [
          { grade: 10, disp: '10', blackLabel: true, pristine: true, label: 'BGS 10 BLACK LABEL', short: 'BGS 10 BL', mult: 6.0, floor: 45, weight: 0.03 },
          { grade: 10, disp: '10', pristine: true, label: 'BGS 10 PRISTINE', short: 'BGS 10★', mult: 3.4, floor: 24, weight: 0.09 },
          { grade: 9, disp: '9.5', label: 'BGS 9.5 GEM MINT', short: 'BGS 9.5', mult: 1.95, floor: 12, weight: 0.42 },
          { grade: 9, disp: '9', label: 'BGS 9 MINT', short: 'BGS 9', mult: 1.12, floor: 7, weight: 0.32 },
          { grade: 8, disp: '8.5', label: 'BGS 8.5 NM-MT+', short: 'BGS 8.5', mult: 0.92, floor: 5, weight: 0.10 },
          { grade: 8, disp: '8', label: 'BGS 8 NM-MT', short: 'BGS 8', mult: 0.78, floor: 4, weight: 0.04 },
        ],
      },
    },
    CGC: {
      id: 'CGC',
      name: 'CGC',
      tagline: 'Lowest fee + Half-Grades · Chase the Gold Label Pristine 10★',
      baseFee: 12,
      highFee: 20,
      eras: {
        vintage: [
          { grade: 10, disp: '10', pristine: true, label: 'CGC 10 PRISTINE', short: 'CGC 10★', mult: 24.0, floor: 85, weight: 0.01 },
          { grade: 10, disp: '10', label: 'CGC 10 GEM MINT', short: 'CGC 10', mult: 14.5, floor: 50, weight: 0.03 },
          { grade: 9, disp: '9.5', label: 'CGC 9.5 MINT+', short: 'CGC 9.5', mult: 6.0, floor: 28, weight: 0.07 },
          { grade: 9, disp: '9', label: 'CGC 9 MINT', short: 'CGC 9', mult: 3.4, floor: 18, weight: 0.18 },
          { grade: 8, disp: '8.5', label: 'CGC 8.5 NM/MINT+', short: 'CGC 8.5', mult: 1.9, floor: 13, weight: 0.26 },
          { grade: 8, disp: '8', label: 'CGC 8 NM/MINT', short: 'CGC 8', mult: 1.35, floor: 10, weight: 0.25 },
          { grade: 7, disp: '7', label: 'CGC 7 NEAR MINT', short: 'CGC 7', mult: 0.95, floor: 7, weight: 0.20 },
        ],
        mid: [
          { grade: 10, disp: '10', pristine: true, label: 'CGC 10 PRISTINE', short: 'CGC 10★', mult: 7.5, floor: 32, weight: 0.04 },
          { grade: 10, disp: '10', label: 'CGC 10 GEM MINT', short: 'CGC 10', mult: 4.3, floor: 20, weight: 0.17 },
          { grade: 9, disp: '9.5', label: 'CGC 9.5 MINT+', short: 'CGC 9.5', mult: 2.3, floor: 13, weight: 0.16 },
          { grade: 9, disp: '9', label: 'CGC 9 MINT', short: 'CGC 9', mult: 1.5, floor: 9, weight: 0.30 },
          { grade: 8, disp: '8.5', label: 'CGC 8.5 NM/MINT+', short: 'CGC 8.5', mult: 1.05, floor: 6, weight: 0.19 },
          { grade: 8, disp: '8', label: 'CGC 8 NM/MINT', short: 'CGC 8', mult: 0.85, floor: 5, weight: 0.14 },
        ],
        modern: [
          { grade: 10, disp: '10', pristine: true, label: 'CGC 10 PRISTINE', short: 'CGC 10★', mult: 3.3, floor: 22, weight: 0.12 },
          { grade: 10, disp: '10', label: 'CGC 10 GEM MINT', short: 'CGC 10', mult: 2.05, floor: 12, weight: 0.36 },
          { grade: 9, disp: '9.5', label: 'CGC 9.5 MINT+', short: 'CGC 9.5', mult: 1.45, floor: 9, weight: 0.15 },
          { grade: 9, disp: '9', label: 'CGC 9 MINT', short: 'CGC 9', mult: 1.1, floor: 6, weight: 0.24 },
          { grade: 8, disp: '8.5', label: 'CGC 8.5 NM/MINT+', short: 'CGC 8.5', mult: 0.9, floor: 4, weight: 0.09 },
          { grade: 8, disp: '8', label: 'CGC 8 NM/MINT', short: 'CGC 8', mult: 0.78, floor: 3, weight: 0.04 },
        ],
      },
    },
    TAG: {
      id: 'TAG',
      name: 'TAG',
      tagline: 'Clear acrylic slab + 1000-pt laser scan score & 4 subgrades',
      baseFee: 14,
      highFee: 22,
      eras: {
        vintage: [
          { grade: 10, disp: '10', pristine: true, label: 'TAG 10 PRISTINE', short: 'TAG 10★', mult: 22.0, floor: 80, weight: 0.01, minPts: 990, maxPts: 1000 },
          { grade: 10, disp: '10', label: 'TAG 10 GEM MINT', short: 'TAG 10', mult: 14.0, floor: 48, weight: 0.03, minPts: 950, maxPts: 989 },
          { grade: 9, disp: '9', label: 'TAG 9 MINT', short: 'TAG 9', mult: 3.6, floor: 20, weight: 0.18, minPts: 900, maxPts: 949 },
          { grade: 8, disp: '8', label: 'TAG 8 NM-MT', short: 'TAG 8', mult: 1.45, floor: 11, weight: 0.42, minPts: 850, maxPts: 899 },
          { grade: 7, disp: '7', label: 'TAG 7 NEAR MINT', short: 'TAG 7', mult: 0.95, floor: 7, weight: 0.36, minPts: 800, maxPts: 849 },
        ],
        mid: [
          { grade: 10, disp: '10', pristine: true, label: 'TAG 10 PRISTINE', short: 'TAG 10★', mult: 7.2, floor: 30, weight: 0.04, minPts: 990, maxPts: 1000 },
          { grade: 10, disp: '10', label: 'TAG 10 GEM MINT', short: 'TAG 10', mult: 4.5, floor: 20, weight: 0.16, minPts: 950, maxPts: 989 },
          { grade: 9, disp: '9', label: 'TAG 9 MINT', short: 'TAG 9', mult: 1.65, floor: 10, weight: 0.40, minPts: 900, maxPts: 949 },
          { grade: 8, disp: '8', label: 'TAG 8 NM-MT', short: 'TAG 8', mult: 1.0, floor: 6, weight: 0.26, minPts: 850, maxPts: 899 },
          { grade: 7, disp: '7', label: 'TAG 7 NEAR MINT', short: 'TAG 7', mult: 0.75, floor: 4, weight: 0.14, minPts: 800, maxPts: 849 },
        ],
        modern: [
          { grade: 10, disp: '10', pristine: true, label: 'TAG 10 PRISTINE', short: 'TAG 10★', mult: 3.5, floor: 24, weight: 0.10, minPts: 990, maxPts: 1000 },
          { grade: 10, disp: '10', label: 'TAG 10 GEM MINT', short: 'TAG 10', mult: 2.2, floor: 13, weight: 0.36, minPts: 950, maxPts: 989 },
          { grade: 9, disp: '9', label: 'TAG 9 MINT', short: 'TAG 9', mult: 1.15, floor: 7, weight: 0.39, minPts: 900, maxPts: 949 },
          { grade: 8, disp: '8', label: 'TAG 8 NM-MT', short: 'TAG 8', mult: 0.88, floor: 4, weight: 0.12, minPts: 850, maxPts: 899 },
          { grade: 7, disp: '7', label: 'TAG 7 NEAR MINT', short: 'TAG 7', mult: 0.68, floor: 3, weight: 0.03, minPts: 800, maxPts: 849 },
        ],
      },
    },
  };
  const GRADE_TABLE = GRADERS.PSA.eras.modern;

  const VARIANT_LABEL = {
    normal: 'Normal',
    unlimited: 'Unlimited',
    holofoil: 'Holofoil',
    unlimitedHolofoil: 'Unlimited Holo',
    reverseHolofoil: 'Reverse Holo',
    '1stEdition': '1st Edition',
    '1stEditionHolofoil': '1st Ed Holo',
  };

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function weightedPick(weights) {
    const entries = Object.entries(weights).filter(([, w]) => w > 0);
    const sum = entries.reduce((a, [, w]) => a + w, 0);
    let r = Math.random() * sum;
    for (const [k, w] of entries) {
      if ((r -= w) <= 0) return k;
    }
    return entries[entries.length - 1][0];
  }

  function gradingFeeFor(basePrice, graderId = 'PSA') {
    const g = GRADERS[graderId] || GRADERS.PSA;
    return basePrice >= 100 ? g.highFee : g.baseFee;
  }

  function calcSlabPrice(basePrice, row) {
    const bp = Math.max(0.05, Number(basePrice) || 0.05);
    let effMult = row.mult;
    // Real-world mega-grail taper: $1,500+ raw vintage grails (Gold Stars, Crystals, Shinings) scale ~5x-11x in PSA 10 rather than 18x-40x
    if (bp > 350 && effMult > 3.5) {
      effMult = Math.max(3.5, effMult * Math.pow(350 / bp, 0.30));
    }
    const rawScaled = bp * effMult;
    const floorBoost = row.floor ? Math.min(row.floor, bp + row.floor * 0.55) : 0;
    return +Math.max(rawScaled, floorBoost).toFixed(2);
  }

  const CENTERING_TIERS = {
    gem: {
      id: 'gem', rank: 3, ratio: '50/50', short: '🎯 50/50 Gem',
      label: '50/50 Pristine Centering', mult10: 2.2, color: '#56f5ff',
      tip: '2.2× Boost to PSA 10 & BGS Black Label!',
    },
    mint: {
      id: 'mint', rank: 2, ratio: '55/45', short: '55/45 Mint',
      label: '55/45 Mint Centering', mult10: 1.0, color: '#ffcb05',
      tip: 'Standard PSA 10 / Gem Mint Odds',
    },
    oc: {
      id: 'oc', rank: 1, ratio: '65/35', short: '65/35 OC',
      label: '65/35 Off-Center', mult10: 0.38, color: '#ff8a8a',
      tip: '0.38× Gem 10 Odds — Pull a better copy or sell raw!',
    },
  };

  function rollCardCentering() {
    const r = Math.random();
    const sign = () => (Math.random() < 0.5 ? -1 : 1);
    if (r < 0.25) {
      return { id: 'gem', dx: +(sign() * 0.25).toFixed(2), dy: +(sign() * 0.2).toFixed(2) };
    }
    if (r < 0.78) {
      return {
        id: 'mint',
        dx: +(sign() * (1.1 + Math.random() * 0.7)).toFixed(2),
        dy: +(sign() * (0.8 + Math.random() * 0.6)).toFixed(2),
      };
    }
    return {
      id: 'oc',
      dx: +(sign() * (3.1 + Math.random() * 1.1)).toFixed(2),
      dy: +(sign() * (2.1 + Math.random() * 0.9)).toFixed(2),
    };
  }

  function centeringMeta(cardOrEntry) {
    if (cardOrEntry && typeof cardOrEntry === 'object' && CENTERING_TIERS[cardOrEntry.centering]) {
      const base = CENTERING_TIERS[cardOrEntry.centering];
      const defShift = base.id === 'gem' ? 0.2 : base.id === 'mint' ? 1.35 : 3.5;
      return {
        ...base,
        dx: typeof cardOrEntry.centerDx === 'number' ? cardOrEntry.centerDx : defShift,
        dy: typeof cardOrEntry.centerDy === 'number' ? cardOrEntry.centerDy : +(defShift * 0.72).toFixed(2),
      };
    }
    // Deterministic fallback for pre-v9.5 Binder cards so every owned raw card is inspectable in the Loupe
    const seedStr = typeof cardOrEntry === 'string'
      ? cardOrEntry
      : String(cardOrEntry?.id || cardOrEntry?.cardId || cardOrEntry?.name || 'card');
    let h = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      h ^= seedStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const u = (h >>> 0) % 100;
    const sx = ((h >>> 8) & 1) ? 1 : -1;
    const sy = ((h >>> 12) & 1) ? 1 : -1;
    if (u < 25) return { ...CENTERING_TIERS.gem, dx: +(sx * 0.2).toFixed(2), dy: +(sy * 0.2).toFixed(2) };
    if (u < 78) return { ...CENTERING_TIERS.mint, dx: +(sx * 1.35).toFixed(2), dy: +(sy * 1.0).toFixed(2) };
    return { ...CENTERING_TIERS.oc, dx: +(sx * 3.5).toFixed(2), dy: +(sy * 2.5).toFixed(2) };
  }

  function adjustTiersForCentering(baseTiers, centeringId) {
    const cTier = CENTERING_TIERS[centeringId];
    if (!cTier || cTier.mult10 === 1.0) return baseTiers;
    const scaled = baseTiers.map((t) => {
      const isTen = t.grade === 10 || t.blackLabel || t.pristine;
      let w = t.weight;
      if (isTen) {
        w = t.weight * (t.blackLabel ? cTier.mult10 * 1.15 : cTier.mult10);
      } else if (cTier.id === 'oc' && (t.grade <= 8.5)) {
        w = t.weight * 1.35;
      }
      return { ...t, weight: Math.max(0.001, w) };
    });
    const sum = scaled.reduce((a, t) => a + t.weight, 0) || 1;
    return scaled.map((t) => ({ ...t, weight: t.weight / sum }));
  }

  function graderPreview(basePrice, graderId = 'PSA', era = 'modern', centeringId = null) {
    const g = GRADERS[graderId] || GRADERS.PSA;
    const rawTiers = g.eras[era] || g.eras.modern;
    const tiers = adjustTiersForCentering(rawTiers, centeringId);
    const gemRate = tiers.filter((t) => t.grade === 10 || t.disp === '9.5').reduce((a, t) => a + t.weight, 0);
    const top = tiers[0];
    const bp = Math.max(0.05, Number(basePrice) || 0.05);
    const fee = gradingFeeFor(bp, g.id);
    const expectedSlabValue = +tiers.reduce((sum, t) => sum + t.weight * calcSlabPrice(bp, t), 0).toFixed(2);
    const expectedNetProfit = +(expectedSlabValue - bp - fee).toFixed(2);
    const roiPct = (bp + fee) > 0 ? +((expectedNetProfit / (bp + fee)) * 100).toFixed(1) : 0;
    return {
      grader: g,
      era: ERA_META[era] || ERA_META.modern,
      fee,
      gemRatePct: +(gemRate * 100).toFixed(1),
      topLabel: top.short,
      topMult: top.mult,
      topValue: calcSlabPrice(bp, top),
      expectedSlabValue,
      expectedNetProfit,
      roiPct,
      tiers,
      centering: centeringId ? CENTERING_TIERS[centeringId] || null : null,
    };
  }

  function gradeEvSummary(basePrice, era = 'modern', centeringId = null) {
    const byGrader = {};
    let best = null;
    for (const gid of ['PSA', 'BGS', 'CGC', 'TAG']) {
      const pv = graderPreview(basePrice, gid, era, centeringId);
      byGrader[gid] = pv;
      if (!best || pv.expectedNetProfit > best.expectedNetProfit) best = pv;
    }
    const net = best ? best.expectedNetProfit : -15;
    let verdict = 'no';
    if (net >= 2) verdict = 'yes';
    else if (net >= -3) verdict = 'coinflip';
    return { verdict, best, byGrader };
  }

  function rollSubgradesFor(graderId, picked, tagScore, centeringId = null) {
    if (graderId === 'BGS') {
      if (picked.blackLabel) return { centering: 10, corners: 10, edges: 10, surface: 10 };
      const num = parseFloat(picked.disp);
      if (picked.pristine) {
        const arr = centeringId === 'gem'
          ? [10, ...[10, 10, 9.5].sort(() => Math.random() - 0.5)]
          : [10, 10, 10, 9.5].sort(() => Math.random() - 0.5);
        return { centering: arr[0], corners: arr[1], edges: arr[2], surface: arr[3] };
      }
      const step = () => {
        const delta = pick([-0.5, 0, 0, 0.5]);
        return Math.min(10, Math.max(6, +(num + delta).toFixed(1)));
      };
      const centSub = centeringId === 'gem'
        ? Math.min(10, Math.max(9.5, step()))
        : centeringId === 'oc'
          ? Math.min(8.5, step())
          : step();
      return { centering: centSub, corners: step(), edges: step(), surface: step() };
    }
    if (graderId === 'TAG' && tagScore != null) {
      const baseSub = Math.min(10, Math.max(7, +(tagScore / 100).toFixed(1)));
      const jitter = () => Math.min(10, Math.max(6.5, +(baseSub + (Math.random() - 0.5) * 0.4).toFixed(1)));
      const centSub = centeringId === 'gem' ? 10 : centeringId === 'oc' ? Math.min(8.6, jitter()) : jitter();
      return { centering: centSub, surface: jitter(), corners: jitter(), edges: jitter() };
    }
    return null;
  }

  function rollGrade(basePrice, graderId = 'PSA', era = 'modern', centeringId = null) {
    const g = GRADERS[graderId] || GRADERS.PSA;
    const rawTiers = g.eras[era] || g.eras.modern;
    const tiers = adjustTiersForCentering(rawTiers, centeringId);
    let r = Math.random();
    let picked = tiers[Math.min(1, tiers.length - 1)];
    for (const row of tiers) {
      if ((r -= row.weight) <= 0) { picked = row; break; }
    }
    const fee = gradingFeeFor(basePrice, g.id);
    const gradedPrice = calcSlabPrice(basePrice, picked);
    const cert = String(10000000 + Math.floor(Math.random() * 89999999));
    const gemRatePct = +(tiers.filter((t) => t.grade === 10).reduce((a, t) => a + t.weight, 0) * 100).toFixed(1);
    let tagScore = null;
    if (g.id === 'TAG' && picked.minPts != null) {
      tagScore = picked.minPts + Math.floor(Math.random() * (picked.maxPts - picked.minPts + 1));
    }
    const subgrades = rollSubgradesFor(g.id, picked, tagScore, centeringId);
    return {
      ...picked,
      grader: g.id,
      era,
      eraLabel: (ERA_META[era] || ERA_META.modern).label,
      gemRatePct,
      cert,
      fee,
      gradedPrice,
      tagScore,
      subgrades,
    };
  }

  // Generate a realistic 36-pack Booster Box with hobby-like minimum hit seeding.
  function openBoosterBox(prep) {
    const boxHasGod = Math.random() < 0.08; // ~1 in 12.5 Booster Boxes contains a God Pack!
    const godIdx = boxHasGod ? Math.floor(Math.random() * 36) : -1;
    const packs = Array.from({ length: 36 }, (_, idx) => openPack(prep, { allowGodPack: idx === godIdx, forceGodPack: idx === godIdx }));
    const countTier = (t) => packs.filter((pk) => pk.some((c) => c.tier === t)).length;
    const swapRare = (packIdx, tier) => {
      const pool = prep.pools[tier];
      if (!pool || !pool.length) return;
      const pk = packs[packIdx];
      const c = ['ultra', 'illustration', 'special'].includes(tier) ? pickWeightedCard(pool) : pick(pool);
      pk[pk.length - 1] = packCard(c, false, true, prep.set?.name || '', false);
    };
    const used = new Set(godIdx >= 0 ? [godIdx] : []);
    const pickIdx = () => {
      for (let tries = 0; tries < 50; tries++) {
        const i = Math.floor(Math.random() * 36);
        if (!used.has(i)) { used.add(i); return i; }
      }
      return 0;
    };
    const specWAvg = prep.specialWAvg || 0;
    const allowSeededSpecial = prep.pools.special?.length >= 4 && specWAvg <= Math.max(120, (prep.suggestedCost || 6) * 16);
    if (allowSeededSpecial && countTier('special') < 1 && Math.random() < 0.45) swapRare(pickIdx(), 'special');
    if (prep.pools.illustration?.length && countTier('illustration') < 2) {
      for (let k = countTier('illustration'); k < 2; k++) swapRare(pickIdx(), 'illustration');
    }
    if (prep.pools.ultra?.length && countTier('ultra') < 2) {
      for (let k = countTier('ultra'); k < 2; k++) swapRare(pickIdx(), 'ultra');
    }
    if (prep.pools.double?.length && countTier('double') < 4) {
      for (let k = countTier('double'); k < 4; k++) swapRare(pickIdx(), 'double');
    }
    if (prep.layout.vintage && prep.pools.holo?.length && countTier('holo') < 10) {
      for (let k = countTier('holo'); k < 10; k++) swapRare(pickIdx(), 'holo');
    }
    return packs;
  }

  // Realistic TCGplayer sealed booster pack market prices (USD) — rarer, higher-ceiling sets carry bigger risk & reward!
  const SEALED_PACK_MARKET = {
    base1: 125, base2: 65, base3: 60, base4: 75, base5: 85, base6: 240,
    gym1: 95, gym2: 110, neo1: 115, neo2: 120, neo3: 135, neo4: 150,
    ecard1: 160, ecard2: 185, ecard3: 220,
    ex1: 45, ex2: 45, ex3: 55, ex4: 55, ex5: 55, ex6: 65,
    ex7: 95, ex8: 95, ex9: 65, ex10: 75, ex11: 80, ex12: 65, ex13: 75, ex14: 75, ex15: 85, ex16: 60,
    xy12: 22,
    sm9: 45, sm10: 18, sm11: 18, sm12: 24, sm115: 18,
    swsh7: 15, swsh8: 8.5, swsh9: 7.5, swsh10: 7, swsh11: 8.5, swsh12: 7, swsh12pt5: 9,
    cel25: 9.5, cel25c: 25,
    sv1: 5, sv2: 6.5, sv3: 5.5, sv3pt5: 11, sv4: 5.5, sv4pt5: 8.5,
    sv5: 5.5, sv6: 6.5, sv6pt5: 6, sv7: 5.5, sv8: 6.5, sv8pt5: 9.5,
    sv9: 6.5, sv10: 7.5,
    me1: 6, me2: 6.5, me55: 12, me55c: 10, me6: 7,
  };

  // Authentic historical Reverse Holo pattern & set-stamp metadata by set/era.
  // - Base/Jungle/Fossil/Team Rocket/Gym/Neo (1999-2001): no reverse holos
  // - Legendary Collection (2002, base6): iconic full-card Fireworks Reverse Holo!
  // - e-Card (Expedition/Aquapolis/Skyridge, 2002-2003): 1 guaranteed e-Card Reverse Holo!
  // - EX Hidden Legends & FireRed/LeafGreen (ex5-ex6): EX Energy/Pattern Reverse Foil!
  // - EX Team Rocket Returns -> EX Power Keepers (ex7-ex16, 2004-2007): Set-Logo Stamped Reverse Holo (+ Gold Name on Rares)!
  // - XY Evolutions (xy12): Classic Base-style Evolutions Reverse Foil (Charizard/Mew/Mewtwo)!
  const EX_STAMPED_IDS = new Set(['ex7', 'ex8', 'ex9', 'ex10', 'ex11', 'ex12', 'ex13', 'ex14', 'ex15', 'ex16']);
  const EX_STAMPED_NAMES = /Team Rocket Returns|Deoxys|Emerald|Unseen Forces|Delta Species|Legend Maker|Holon Phantoms|Crystal Guardians|Dragon Frontiers|Power Keepers/i;

  function reverseStyleOf(setOrInfo) {
    const id = String(setOrInfo?.id || '').toLowerCase();
    const name = String(setOrInfo?.name || '');
    const series = String(setOrInfo?.series || '');
    const logo = setOrInfo?.images?.logo || setOrInfo?.logo || '';
    if (id === 'base6' || /legendary collection/i.test(name) || /legendary collection/i.test(series)) {
      return { id: 'fireworks', label: 'Fireworks Reverse Holo', tag: '🎆 FIREWORKS', stampLogo: '' };
    }
    if (EX_STAMPED_IDS.has(id) || (EX_STAMPED_NAMES.test(name) && !/scarlet|violet|mega/i.test(series))) {
      return { id: 'stamped', label: 'Set-Stamped Reverse Holo', tag: '🏷️ STAMPED', stampLogo: logo, goldName: true };
    }
    if (id === 'ex5' || id === 'ex6' || /hidden legends|firered/i.test(name)) {
      return { id: 'ex-pattern', label: 'EX Pattern Reverse Holo', tag: '✨ EX FOIL', stampLogo: '' };
    }
    if (/^ecard[123]$/.test(id) || /e-card/i.test(series) || /\b(expedition|aquapolis|skyridge)\b/i.test(name)) {
      return { id: 'ecard', label: 'e-Card Reverse Holo', tag: '✨ e-CARD REV', stampLogo: '' };
    }
    if (id === 'xy12' || /\bevolutions\b/i.test(name)) {
      return { id: 'evolutions', label: 'Evolutions Reverse Holo', tag: '⚡ EVO REV', stampLogo: '' };
    }
    return { id: 'reverse', label: 'Reverse Holo', tag: 'REVERSE', stampLogo: '' };
  }

  // Authentic historical Artwork-Window Holofoil pattern for standard Holo Rare cards (tier === 'holo'):
  // - Base Set, Jungle, Fossil (1999) + XY Evolutions (2016): Starlight Holo (twinkling starbursts inside art box)
  // - Base Set 2, Team Rocket, Gym, Neo, Legendary Collection, e-Card, EX, DP, Platinum, HGSS, Celebrations: Cosmos Holo (galaxy orbs + swirl inside art box!)
  // - BW / XY / SM / SWSH / SV / Mega: Modern Artwork Prism Sheen inside art box
  function holoStyleOf(setOrInfo) {
    const id = String(setOrInfo?.id || '').toLowerCase();
    const name = String(setOrInfo?.name || '');
    const series = String(setOrInfo?.series || '');
    if (/^(base1|base2|base3|xy12)$/.test(id) || /^(Base|Jungle|Fossil|Evolutions)$/i.test(name.trim())) {
      return 'starlight';
    }
    if (
      /^(base4|base5|base6|gym1|gym2|neo1|neo2|neo3|neo4|ecard1|ecard2|ecard3|col1|cel25|cel25c)$/.test(id)
      || /^(ex|dp|pl|hgss)\d+/i.test(id)
      || /^(Base|Gym|Neo|E-Card|EX|Diamond & Pearl|Platinum|HeartGold & SoulSilver|Legendary Collection)$/i.test(series)
      || /\b(Base Set 2|Team Rocket|Gym Heroes|Gym Challenge|Neo |Legendary Collection|Expedition|Aquapolis|Skyridge|Ruby & Sapphire|Sandstorm|Dragon|Hidden Legends|FireRed|Deoxys|Emerald|Unseen Forces|Delta Species|Legend Maker|Holon Phantoms|Crystal Guardians|Dragon Frontiers|Power Keepers|Diamond & Pearl|Platinum|HeartGold|SoulSilver|Celebrations)\b/i.test(name)
    ) {
      return 'cosmos';
    }
    return 'modern';
  }

  function suggestPackCost(set, ev, topChasePrice = 0) {
    const id = String(set?.id || '').toLowerCase();
    const isVintageOrEx = VINTAGE_SERIES.includes(set?.series || '') || id === 'base6' || /^ex\d+$/.test(id);
    if (SEALED_PACK_MARKET[id]) {
      const market = SEALED_PACK_MARKET[id];
      // Keep pack cost realistically above EV across both vintage and surging modern sets so 15%-off Booster Boxes never become >100% EV money printers!
      if (ev > market * 0.78) {
        return isVintageOrEx
          ? Math.round((ev * 1.28) / 5) * 5
          : Math.round((ev * 1.28) * 2) / 2;
      }
      return market;
    }
    if (isVintageOrEx) return Math.max(45, Math.round(((ev * 1.28) + (topChasePrice * 0.02)) / 5) * 5);
    const chasePremium = topChasePrice >= 500 ? 4 : topChasePrice >= 200 ? 2 : topChasePrice >= 100 ? 1 : 0;
    const raw = Math.max(5, ev * 1.28 + Math.min(chasePremium, Math.max(1, ev * 0.35)));
    return Math.round(raw * 2) / 2;
  }

  function setRiskProfile(prep) {
    if (!prep) return { tier: 'balanced', label: 'Balanced Rip', badge: '⚖️ Balanced', mult: 10, score: 2 };
    const cost = Math.max(1, prep.suggestedCost || 5);
    const top = prep.topChases?.[0]?.price || 0;
    const mult = Math.max(1, Math.round(top / cost));
    const isVintage = VINTAGE_SERIES.includes(prep.set?.series || '');
    if (isVintage || cost >= 45) {
      return { tier: 'whale', label: 'Vintage High-Roller', badge: '👑 High-Roller Vintage', mult, score: 5 };
    }
    if (cost >= 11 || top >= 600) {
      return { tier: 'grail', label: 'Extreme Risk · Grail Ceiling', badge: '🔥 Grail Hunter', mult, score: 4 };
    }
    if (cost >= 7.5 || top >= 180) {
      return { tier: 'high', label: 'High Risk · Big Upside', badge: '⚡ High Volatility', mult, score: 3 };
    }
    if (top >= 70) {
      return { tier: 'medium', label: 'Balanced Chase', badge: '🎯 Balanced', mult, score: 2 };
    }
    return { tier: 'low', label: 'Steady Value Rip', badge: '🛡️ Low Risk', mult, score: 1 };
  }

  // Compute battle score according to battle rule ('total' or 'highest').
  function scorePulls(pulls, rule) {
    if (!pulls || !pulls.length) return 0;
    if (rule === 'highest') return pulls.reduce((m, p) => Math.max(m, p.price || 0), 0);
    return pulls.reduce((s, p) => s + (p.price || 0), 0);
  }

  // Verified Near Mint raw market floors (USD) for iconic vintage grails whose TCGdex API pricing is missing or mapped to a wrong product ID.
  // Only applied when live TCGplayer/Cardmarket data is absent or corrupted (< 25% of real NM market).
  const VINTAGE_GRAIL_PRICE_FLOORS = {
    'ex7-107': { price: 1550, rarity: 'Rare Holo Star', tier: 'special' },   // Mudkip ☆
    'ex7-108': { price: 1950, rarity: 'Rare Holo Star', tier: 'special' },   // Torchic ☆
    'ex7-109': { price: 1550, rarity: 'Rare Holo Star', tier: 'special' },   // Treecko ☆
    'ex8-105': { price: 1800, rarity: 'Rare Holo Star', tier: 'special' },   // Latias ☆
    'ex8-106': { price: 1650, rarity: 'Rare Holo Star', tier: 'special' },   // Latios ☆
    'ex8-107': { price: 4800, rarity: 'Rare Holo Star', tier: 'special' },   // Rayquaza ☆
    'ex10-108': { price: 135, rarity: 'Rare Holo ex', tier: 'ultra' },       // Scizor ex (Unseen Forces)
    'ex10-113': { price: 950, rarity: 'Rare Holo Star', tier: 'special' },   // Entei ☆
    'ex10-114': { price: 950, rarity: 'Rare Holo Star', tier: 'special' },   // Raikou ☆
    'ex10-115': { price: 1050, rarity: 'Rare Holo Star', tier: 'special' },  // Suicune ☆
    'ex11-111': { price: 1250, rarity: 'Rare Holo Star', tier: 'special' },  // Groudon Star
    'ex11-112': { price: 1350, rarity: 'Rare Holo Star', tier: 'special' },  // Kyogre Star
    'ex11-113': { price: 1450, rarity: 'Rare Holo Star', tier: 'special' },  // Metagross Star
    'ex12-90': { price: 780, rarity: 'Rare Holo Star', tier: 'special' },    // Regice ☆
    'ex12-91': { price: 780, rarity: 'Rare Holo Star', tier: 'special' },    // Regirock ☆
    'ex12-92': { price: 780, rarity: 'Rare Holo Star', tier: 'special' },    // Registeel ☆
    'ex13-102': { price: 1450, rarity: 'Rare Holo Star', tier: 'special' },  // Gyarados ☆ δ
    'ex13-103': { price: 1950, rarity: 'Rare Holo Star', tier: 'special' },  // Mewtwo Star
    'ex13-104': { price: 1850, rarity: 'Rare Holo Star', tier: 'special' },  // Pikachu Star (Holon Phantoms)
    'ex14-99': { price: 1050, rarity: 'Rare Holo Star', tier: 'special' },   // Alakazam ☆
    'ex14-100': { price: 1150, rarity: 'Rare Holo Star', tier: 'special' },  // Celebi ☆
    'ex15-100': { price: 3800, rarity: 'Rare Holo Star', tier: 'special' },  // Charizard ☆ δ
    'ex15-101': { price: 1850, rarity: 'Rare Holo Star', tier: 'special' },  // Mew ☆ δ
    'ex16-100': { price: 1250, rarity: 'Rare Holo Star', tier: 'special' },  // Flareon ☆
    'ex16-101': { price: 1250, rarity: 'Rare Holo Star', tier: 'special' },  // Jolteon ☆
    'ex16-102': { price: 1250, rarity: 'Rare Holo Star', tier: 'special' },  // Vaporeon ☆
    'ecard2-149': { price: 1150, rarity: 'Rare Secret Crystal', tier: 'special' }, // Crystal Lugia (Aquapolis)
  };

  function tierOf(rarity) {
    const r = (rarity || '').toLowerCase().trim();
    if (!r || r === 'common') return 'common';
    if (r === 'uncommon') return 'uncommon';
    if (/rgb rare|futuristic rare|monochrome|special illustration|hyper|secret|rainbow|gold|shiny ultra|shiny gx|black white|mega attack|mega hyper|rare holo star|rare shining|shiny legendary/.test(r)) return 'special';
    if (/illustration rare|trainer gallery|galarian gallery|shiny vault|unown collection|shiny rare|rare shiny|shiny holo|amazing|radiant|ace spec|classic/.test(r)) return 'illustration';
    if (/^double rare$|^(rare holo|holo rare|rare) (v|ex|gx)$/.test(r)) return 'double';
    if (/ultra|vmax|vstar|break|prime|legend|lv\.x|star|prism|\bex\b|\bgx\b|full art|rare ace/.test(r)) return 'ultra';
    if (/holo/.test(r)) return 'holo';
    if (/rare|promo/.test(r)) return 'rare';
    return 'common';
  }

  function inferCardTierAndRarity(card) {
    const id = String(card?.id || '').toLowerCase();
    const nm = String(card?.name || '').trim();
    const rawRarity = card?.rarity || '';
    const floor = VINTAGE_GRAIL_PRICE_FLOORS[id];
    if (floor) return { tier: floor.tier, rarity: floor.rarity };

    if (/^ex(7|8|9|10|11|12|13|14|15|16)-/.test(id) && (/☆|★|\bstar\b/i.test(nm))) {
      return { tier: 'special', rarity: 'Rare Holo Star' };
    }
    if (/^neo[34]-/.test(id) && /^shining\b/i.test(nm)) {
      return { tier: 'special', rarity: 'Rare Shining' };
    }
    if (/^(ecard2-(148|149|150)|ecard3-(145|146|147|148|149|150))$/.test(id)) {
      return { tier: 'special', rarity: 'Rare Secret Crystal' };
    }
    if (/^col1-sl\d+$/i.test(id)) {
      return { tier: 'special', rarity: 'Rare Shiny Legendary' };
    }
    if (/^ex\d+-/.test(id) && /\bex\b/i.test(nm)) {
      return { tier: 'ultra', rarity: 'Rare Holo ex' };
    }
    if (/\blv\.x\b/i.test(nm)) {
      return { tier: 'ultra', rarity: rawRarity && /lv\.x/i.test(rawRarity) ? rawRarity : 'Rare Holo LV.X' };
    }
    if (/\blegend\b/.test(nm) && /^hgss\d+-/.test(id)) {
      return { tier: 'special', rarity: 'LEGEND' };
    }
    return { tier: tierOf(rawRarity), rarity: displayRarity(card) };
  }

  function resolveTcgPrice(card, keys) {
    const p = card.tcgplayer?.prices || {};
    for (const k of keys) {
      const m = p[k]?.market;
      if (typeof m === 'number' && m > 0) {
        return { price: m, variant: VARIANT_LABEL[k] || k, source: 'TCGplayer Market', breakdown: p[k] };
      }
    }
    for (const k of keys) {
      const alt = p[k]?.low ?? p[k]?.mid;
      if (typeof alt === 'number' && alt > 0) {
        return { price: alt, variant: VARIANT_LABEL[k] || k, source: p[k]?.low ? 'TCGplayer Low' : 'TCGplayer Mid', breakdown: p[k] };
      }
    }
    return null;
  }

  function priceNormalInfo(card, tier) {
    const id = String(card?.id || '').toLowerCase();
    const floor = VINTAGE_GRAIL_PRICE_FLOORS[id];
    const nonHoloPreferred = tier === 'common' || tier === 'uncommon' || tier === 'rare';
    const keys = nonHoloPreferred
      ? ['normal', 'unlimited', 'holofoil', 'unlimitedHolofoil', '1stEdition', '1stEditionHolofoil']
      : ['holofoil', 'unlimitedHolofoil', 'normal', 'unlimited', '1stEditionHolofoil', '1stEdition', 'reverseHolofoil'];
    let resolved = resolveTcgPrice(card, keys);
    if (!resolved) {
      const cm = card.cardmarket?.prices?.trendPrice ?? card.cardmarket?.prices?.averageSellPrice;
      if (typeof cm === 'number' && cm > 0) {
        resolved = { price: +(cm * EUR_TO_USD).toFixed(2), variant: tier === 'holo' || tier === 'special' ? 'Holofoil' : 'Standard', source: 'Cardmarket Est. USD', breakdown: null };
      }
    }
    if (floor && (!resolved || resolved.price < floor.price * 0.25)) {
      return {
        price: floor.price,
        variant: 'Holofoil',
        source: 'Verified Vintage Market',
        breakdown: { market: floor.price, low: +(floor.price * 0.78).toFixed(2), mid: floor.price, high: +(floor.price * 1.35).toFixed(2) },
      };
    }
    if (resolved) {
      // Safety net for any other vintage EX-era ex card with a corrupted <$8 price
      if (/^ex\d+-/.test(id) && /\bex\b/i.test(card?.name || '') && resolved.price < 8) {
        return { price: 65, variant: 'Holofoil', source: 'Verified Vintage Market', breakdown: null };
      }
      return resolved;
    }
    if (/^ex\d+-/.test(id) && /\bex\b/i.test(card?.name || '')) {
      return { price: 65, variant: 'Holofoil', source: 'Verified Vintage Market', breakdown: null };
    }
    return { price: FALLBACK_PRICE[tier] || 0.1, variant: 'Standard', source: 'Estimated', breakdown: null };
  }

  function priceReverseInfo(card, tier, normalInfo) {
    const tcg = resolveTcgPrice(card, ['reverseHolofoil']);
    if (tcg) return tcg;
    const cmRev = card.cardmarket?.prices?.reverseHoloTrend;
    if (typeof cmRev === 'number' && cmRev > 0) {
      return { price: +(cmRev * EUR_TO_USD).toFixed(2), variant: 'Reverse Holo', source: 'Cardmarket Est. USD', breakdown: null };
    }
    return {
      price: +((normalInfo?.price || FALLBACK_PRICE[tier] || 0.1) * 1.4).toFixed(2),
      variant: 'Reverse Holo',
      source: 'Estimated',
      breakdown: null,
    };
  }

  function displayRarity(card) {
    if (card.rarity) return card.rarity;
    if (card.supertype === 'Energy') return 'Basic Energy';
    return 'Common';
  }

  function prepareSet(set, rawCards) {
    let latestUpdated = '';
    const cards = rawCards.map((c) => {
      const inferred = inferCardTierAndRarity(c);
      const tier = inferred.tier;
      const nInfo = priceNormalInfo(c, tier);
      const rInfo = priceReverseInfo(c, tier, nInfo);
      const upd = c.tcgplayer?.updatedAt || c.cardmarket?.updatedAt || '';
      if (upd > latestUpdated) latestUpdated = upd;
      return {
        ...c,
        rarity: inferred.rarity || c.rarity,
        displayRarity: inferred.rarity || displayRarity(c),
        tier,
        pN: nInfo.price,
        pNInfo: nInfo,
        pR: rInfo.price,
        pRInfo: rInfo,
        tcgUrl: c.tcgUrl || c.tcgplayer?.url || '',
        updatedAt: upd,
      };
    });

    const pools = Object.fromEntries(TIERS.map((t) => [t, cards.filter((c) => c.tier === t)]));
    const galleryPool = cards.filter((c) => !!c.subsetTag);
    const setId = String(set?.id || '').toLowerCase();
    const series = set?.series || '';
    const isLegendaryOrECard = setId === 'base6' || /^ecard[123]$/.test(setId) || /e-card|legendary collection/i.test(series) || /legendary collection/i.test(set?.name || '');
    const isVintage = VINTAGE_SERIES.includes(series) || isLegendaryOrECard;
    const isPreRevVintage = isVintage && !isLegendaryOrECard; // Base, Jungle, Fossil, Team Rocket, Gym, Neo (1999-2001): NO reverse holos
    const isSV = /Scarlet|Mega Evolution/.test(series);
    const isAllHitSubset = pools.common.length === 0 && pools.uncommon.length === 0 && pools.rare.length === 0 && pools.holo.length === 0;
    const isMiniAllHolo = !isAllHitSubset && pools.common.length === 0 && pools.uncommon.length === 0 && pools.holo.length >= 6;
    const revPricedCount = cards.filter((c) => c.pRInfo.source.startsWith('TCGplayer') || c.pRInfo.source.startsWith('Cardmarket')).length;
    const hasRevHolos = !isAllHitSubset && !isMiniAllHolo && !isPreRevVintage && (isLegendaryOrECard || revPricedCount >= 8 || !isVintage);

    const layout = isAllHitSubset
      ? { c: 0, u: 0, rev: 0, r: 1, mini: true }
      : isMiniAllHolo
        ? { c: 3, u: 0, rev: 0, r: 1, mini: true }
        : isPreRevVintage
          ? { c: 7, u: 3, rev: 0, r: 1, vintage: true }
          : isLegendaryOrECard
            ? { c: 5, u: 3, rev: 1, r: 1, vintage: true, vintageRev: true }
            : isSV
              ? { c: 4, u: 3, rev: hasRevHolos ? 2 : 0, r: 1, sv: true }
              : { c: 5, u: 3, rev: hasRevHolos ? 1 : 0, r: 1 };

    const revStyle = layout.rev > 0 ? reverseStyleOf(set) : null;

    // Base slots (Common / Uncommon / Reverse) must NEVER fall back to chase/secret cards!
    const nonChaseCards = cards.filter((c) => !['special', 'illustration', 'ultra'].includes(c.tier));
    const baseFallback = pools.common.length ? pools.common
      : pools.uncommon.length ? pools.uncommon
        : pools.holo.length ? pools.holo
          : pools.rare.length ? pools.rare
            : (nonChaseCards.length ? nonChaseCards : cards);
    const poolOr = (t) => (pools[t]?.length ? pools[t] : baseFallback);
    const avg = (arr, f, useWeights = false) => {
      if (!arr.length) return 0;
      if (!useWeights) return arr.reduce((a, c) => a + f(c), 0) / arr.length;
      let num = 0, den = 0;
      for (const c of arr) { const w = chaseCardWeight(c); num += w * f(c); den += w; }
      return den > 0 ? num / den : 0;
    };

    const baseW = isVintage ? RARE_W_VINTAGE : isSV ? RARE_W_SV : RARE_W_SWSH;
    const rareWeights = {};
    for (const [t, v] of Object.entries(baseW)) if (pools[t]?.length) rareWeights[t] = v;
    // If a set has no standard non-holo Rare (e.g. Celebrations / SV), roll Rare's weight into Holo instead of inflating Secret/Ultra!
    if (!pools.rare.length && baseW.rare && pools.holo.length) {
      rareWeights.holo = (rareWeights.holo || 0) + baseW.rare;
    }
    // If a modern set has 0 Ultra Rares (e.g. 30th Celebration), roll Ultra's hit share into Illustration & Double/Special instead of dull Rares!
    if (!isVintage && !pools.ultra.length && baseW.ultra) {
      if (pools.illustration.length && pools.special.length) {
        rareWeights.illustration = (rareWeights.illustration || 0) + baseW.ultra * 0.80;
        rareWeights.special = (rareWeights.special || 0) + baseW.ultra * 0.20;
      } else if (pools.illustration.length) {
        rareWeights.illustration = (rareWeights.illustration || 0) + baseW.ultra;
      } else if (pools.double.length) {
        rareWeights.double = (rareWeights.double || 0) + baseW.ultra;
      }
    }
    // Anniversary / Celebration sets (30th Celebration, Celebrations) should feel extra celebratory (~60%+ hit rate!)
    const isCelebration = /^(me55|cel25)$/i.test(setId) || /celebration/i.test(set?.name || '');
    if (isCelebration) {
      if (rareWeights.rare) rareWeights.rare *= 0.65;
      if (rareWeights.holo && !rareWeights.rare) rareWeights.holo *= 0.68;
      if (rareWeights.double) rareWeights.double *= 1.25;
      if (rareWeights.illustration) rareWeights.illustration *= 1.25;
    }
    if (!Object.keys(rareWeights).length) rareWeights.rare = 1;
    let rwSum = Object.values(rareWeights).reduce((a, b) => a + b, 0);
    for (const t in rareWeights) rareWeights[t] /= rwSum;

    const specialWAvg = pools.special.length ? avg(pools.special, (c) => c.pN, true) : 0;
    // Cap per-card Secret/Special rate on tiny secret pools OR trophy-only secret pools (e.g. $3,000-$5,500 RGB Rares)
    if (rareWeights.special && pools.special.length > 0) {
      let maxTierP = pools.special.length <= 3 ? pools.special.length * 0.016 : 1;
      if (specialWAvg > 160) {
        maxTierP = Math.min(maxTierP, Math.max(0.0014, 3.2 / specialWAvg));
      }
      if (rareWeights.special > maxTierP) {
        const excess = rareWeights.special - maxTierP;
        rareWeights.special = maxTierP;
        const sink = rareWeights.illustration != null ? 'illustration'
          : (rareWeights.ultra != null ? 'ultra'
            : (rareWeights.double != null ? 'double'
              : (rareWeights.rare != null ? 'rare' : (rareWeights.holo != null ? 'holo' : Object.keys(rareWeights)[0]))));
        rareWeights[sink] = (rareWeights[sink] || 0) + excess;
      }
    }

    // Build reverse-eligible pools per tier (preferring cards that genuinely exist as reverseHolofoil in TCGplayer/Cardmarket)
    const revPools = {};
    for (const t of Object.keys(REVERSE_W)) {
      const realRev = (pools[t] || []).filter((c) => c.pRInfo.source.startsWith('TCGplayer') || c.pRInfo.source.startsWith('Cardmarket'));
      revPools[t] = (revPricedCount >= 8 ? realRev : (pools[t] || []));
    }
    const revWeights = {};
    for (const [t, v] of Object.entries(REVERSE_W)) if (revPools[t]?.length) revWeights[t] = v;
    if (!Object.keys(revWeights).length) {
      for (const [t, v] of Object.entries(REVERSE_W)) if (pools[t]?.length) { revPools[t] = pools[t]; revWeights[t] = v; }
    }
    if (!Object.keys(revWeights).length) revWeights.common = 1;
    const revSum = Object.values(revWeights).reduce((a, b) => a + b, 0);
    for (const t in revWeights) revWeights[t] /= revSum;

    // Reverse / Gallery Slot Double-Hit Bonus:
    // - SV / Mega / 30th (2 reverse slots): 2nd reverse slot upgrades into a bonus Illustration Rare (9%–16%)
    // - Crown Zenith Galarian Gallery & Shining/Hidden Fates Shiny Vault: 35% Gallery/Vault pull rate in Reverse slot!
    // - SWSH Trainer Gallery (Brilliant Stars, Astral Radiance, Lost Origin, Silver Tempest): 20% TG pull rate!
    const isHeavyGallery = /^(swsh12pt5|swsh45|sm115)$/i.test(setId);
    const revBonusPool = galleryPool.length ? galleryPool : pools.illustration;
    const revBonusP = (layout.rev >= 2 && pools.illustration.length > 0)
      ? (isCelebration ? 0.16 : 0.09)
      : (layout.rev >= 1 && galleryPool.length > 0)
        ? (isHeavyGallery ? 0.35 : 0.20)
        : 0;

    let ev = layout.c * avg(poolOr('common'), (c) => c.pN) + layout.u * avg(poolOr('uncommon'), (c) => c.pN);
    let revEv = 0;
    for (const [t, w] of Object.entries(revWeights)) revEv += w * avg(revPools[t]?.length ? revPools[t] : poolOr(t), (c) => c.pR);
    if (revBonusP > 0 && revBonusPool.length) {
      const bonusEv = avg(revBonusPool, (c) => c.pN, true);
      ev += (layout.rev - 1) * revEv + (1 - revBonusP) * revEv + revBonusP * bonusEv;
    } else {
      ev += layout.rev * revEv;
    }
    for (const [t, w] of Object.entries(rareWeights)) {
      const useW = t === 'ultra' || t === 'illustration' || t === 'special';
      ev += layout.r * w * avg(poolOr(t), (c) => c.pN, useW);
    }

    const tierRank = Object.fromEntries(TIERS.map((t, idx) => [t, idx]));
    const pricedCount = cards.filter((c) => c.pNInfo.source.startsWith('TCGplayer') || c.pNInfo.source.startsWith('Cardmarket')).length;
    const topChases = cards
      .map((c) => {
        const useRev = layout.rev > 0 && c.pR > c.pN && c.pRInfo.source.startsWith('TCGplayer');
        return {
          card: c,
          price: useRev ? c.pR : c.pN,
          info: useRev ? c.pRInfo : c.pNInfo,
          reverse: useRev,
        };
      })
      .sort((a, b) =>
        (b.price - a.price)
        || ((tierRank[b.card.tier] || 0) - (tierRank[a.card.tier] || 0))
        || ((parseInt(b.card.number, 10) || 0) - (parseInt(a.card.number, 10) || 0))
      )
      .slice(0, 10);

    const suggestedCost = suggestPackCost(set, ev, topChases[0]?.price || 0);
    return { set, cards, pools, revPools, galleryPool, revBonusPool, layout, rareWeights, revWeights, revBonusP, revStyle, ev, specialWAvg, suggestedCost, topChases, pricedCount, updatedAt: latestUpdated };
  }

  function pickWeightedCard(pool) {
    if (!pool || !pool.length) return null;
    let sum = 0;
    for (const c of pool) sum += chaseCardWeight(c);
    let r = Math.random() * sum;
    for (const c of pool) {
      if ((r -= chaseCardWeight(c)) <= 0) return c;
    }
    return pool[pool.length - 1];
  }

  function drawDistinct(pool, n) {
    const copy = pool.slice();
    const out = [];
    for (let i = 0; i < n; i++) {
      if (!copy.length) { out.push(pick(pool)); continue; }
      out.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
    }
    return out;
  }

  function packCard(c, reverse, rareSlot, setName, isGodPack, revStyle = null) {
    const info = reverse ? c.pRInfo : c.pNInfo;
    const cent = rollCardCentering();
    return {
      card: {
        id: c.id,
        name: c.name,
        number: c.number,
        rarity: c.displayRarity,
        images: c.images,
        tcgUrl: c.tcgUrl,
        updatedAt: c.updatedAt,
        setName: setName || '',
      },
      tier: c.tier,
      reverse: !!reverse,
      revStyle: reverse && revStyle ? revStyle : null,
      rareSlot: !!rareSlot,
      godPack: !!isGodPack,
      price: reverse ? c.pR : c.pN,
      variant: reverse && revStyle ? revStyle.label : info.variant,
      source: info.source,
      breakdown: info.breakdown || null,
      centering: cent.id,
      centerDx: cent.dx,
      centerDy: cent.dy,
    };
  }

  function godPackSpec(prep) {
    const L = prep.layout;
    const setId = String(prep.set?.id || '').toLowerCase();
    const totalCards = Math.max(4, L.c + L.u + L.rev + L.r);
    const specials = (prep.pools.special || []).filter((c) => !/rgb rare|monochrome|black white/i.test(c?.rarity || ''));
    const nonSpecialHits = [...(prep.pools.illustration || []), ...(prep.pools.ultra || [])];
    const hitPool = [...nonSpecialHits, ...specials];
    const doubles = prep.pools.double || [];
    const holos = prep.pools.holo || [];
    const rares = prep.pools.rare || [];

    // 1) Legendary Collection: All-Fireworks Reverse Holo + Top Holo Rares God Pack!
    if (setId === 'base6' || /legendary collection/i.test(prep.set?.name || '')) {
      const allRev = [
        ...(prep.revPools?.common || []), ...(prep.revPools?.uncommon || []),
        ...(prep.revPools?.rare || []), ...(prep.revPools?.holo || []),
      ];
      const topRev = [...(prep.revPools?.rare || []), ...(prep.revPools?.holo || [])];
      return {
        mode: 'fireworks',
        totalCards,
        frontCount: totalCards - 2,
        endCount: 2,
        frontPool: allRev.length ? allRev : (holos.length ? holos : prep.cards),
        frontRev: allRev.length > 0,
        endPool: topRev.length ? topRev : (holos.length ? holos : prep.cards),
        endRev: topRev.length > 0,
        label: `🎆 ${totalCards}-Card Fireworks Vintage God Pack`,
        desc: `Every card is a Legendary Collection Fireworks Reverse Holo — ending with 2 Rare/Holo Fireworks chases!`,
      };
    }

    // 2) Modern / Mid-Era sets with Ultra / Illustration / Secret pools (including 4-card mini sets like Celebrations)
    if (hitPool.length >= 6 || (totalCards <= 5 && hitPool.length >= 3)) {
      const endCount = totalCards <= 5 ? 1 : 2;
      const frontCount = Math.max(1, totalCards - endCount);
      const frontPool = nonSpecialHits.length >= frontCount
        ? nonSpecialHits
        : (nonSpecialHits.length + doubles.length >= frontCount ? [...nonSpecialHits, ...doubles] : hitPool);
      const endPool = specials.length ? specials : hitPool;
      return {
        mode: 'modern',
        totalCards,
        frontCount,
        endCount,
        frontPool,
        frontRev: false,
        endPool,
        endRev: false,
        label: `✨ ${totalCards}-Card All-Hit God Pack`,
        desc: `${frontCount} ${nonSpecialHits.length ? 'Illustration / Ultra' : 'Double / Ultra'} Rare hits + ${endCount} guaranteed Special / Secret Rare chase${endCount > 1 ? 's' : ''}!`,
      };
    }

    // 3) Vintage / Classic Holo sets (Base, Jungle, Fossil, Team Rocket, Gym, Neo, e-Card)
    if (holos.length >= 4) {
      const sortedHolos = holos.slice().sort((a, b) => b.pN - a.pN);
      const topHolos = sortedHolos.slice(0, Math.max(4, Math.ceil(sortedHolos.length * 0.45)));
      return {
        mode: 'vintage',
        totalCards,
        frontCount: totalCards - 2,
        endCount: 2,
        frontPool: holos,
        frontRev: false,
        endPool: topHolos,
        endRev: false,
        label: `🏛️ ${totalCards}-Card Vintage All-Holo God Pack`,
        desc: `All ${totalCards} cards are authentic Vintage Holo Rares — finishing with 2 top-tier Holo chases!`,
      };
    }

    // 4) Mini / Specialty sets (e.g. Celebrations 4-card packs or small subsets)
    const fallbackPool = [...hitPool, ...doubles, ...holos, ...rares];
    const usePool = fallbackPool.length ? fallbackPool : prep.cards;
    const endPool = specials.length ? specials : (hitPool.length ? hitPool : usePool);
    return {
      mode: 'mini',
      totalCards,
      frontCount: Math.max(1, totalCards - 1),
      endCount: 1,
      frontPool: usePool,
      frontRev: false,
      endPool,
      endRev: false,
      label: `✨ ${totalCards}-Card Collector God Pack`,
      desc: `Every card is a guaranteed hit from ${prep.set?.name || 'this set'}!`,
    };
  }

  function drawDistinctWeighted(pool, n) {
    if (!pool || !pool.length) return [];
    const copy = pool.slice();
    const out = [];
    for (let i = 0; i < n; i++) {
      const picked = pickWeightedCard(copy.length ? copy : pool);
      out.push(picked);
      const idx = copy.indexOf(picked);
      if (idx >= 0) copy.splice(idx, 1);
    }
    return out;
  }

  function godPackTicketInfo(prep) {
    if (!prep) return null;
    const spec = godPackSpec(prep);
    const useWeighted = spec.mode === 'modern' || spec.mode === 'mini';
    const avgP = (pool, isRev) => {
      if (!pool || !pool.length) return 1;
      if (!useWeighted || isRev) return pool.reduce((a, c) => a + (isRev ? c.pR : c.pN), 0) / pool.length;
      let num = 0, den = 0;
      for (const c of pool) { const w = chaseCardWeight(c); num += w * c.pN; den += w; }
      return den > 0 ? num / den : 1;
    };
    const godEv = +(spec.frontCount * avgP(spec.frontPool, spec.frontRev) + spec.endCount * avgP(spec.endPool, spec.endRev)).toFixed(2);
    const isVintage = eraOfSet(prep.set) === 'vintage';
    // Calibrated fair ticket price: scales with era, card values, and God Pack EV (~85% expected value + huge ceiling!)
    const mult = isVintage ? 1.18 : 1.18;
    const rawCost = Math.max(25, prep.suggestedCost * 4, godEv * mult);
    const step = rawCost >= 500 ? 25 : 5;
    const cost = Math.max(25, Math.round(rawCost / step) * step);
    const seen = new Map();
    const addPool = (pool, isRev) => {
      for (const c of (pool || [])) {
        const price = isRev ? c.pR : c.pN;
        const prev = seen.get(c.id);
        if (!prev || price > prev.price) {
          seen.set(c.id, { card: c, price, reverse: !!isRev, info: isRev ? c.pRInfo : c.pNInfo });
        }
      }
    };
    addPool(spec.endPool, spec.endRev);
    addPool(spec.frontPool, spec.frontRev);
    const topHits = [...seen.values()]
      .sort((a, b) => b.price - a.price)
      .slice(0, 6);
    return {
      cost,
      godEv,
      totalCards: spec.totalCards,
      mode: spec.mode,
      label: spec.label,
      desc: spec.desc,
      topChase: topHits[0] || prep.topChases?.[0] || null,
      topHits,
    };
  }

  function openPack(prep, opts = {}) {
    const L = prep.layout;
    const setName = prep.set?.name || '';
    const hitPool = [...(prep.pools.illustration || []), ...(prep.pools.ultra || []), ...(prep.pools.special || [])];
    const totalCards = L.c + L.u + L.rev + L.r;
    const allowNaturalGod = opts.allowGodPack !== false && totalCards >= 4 && (hitPool.length >= 6 || (prep.pools.holo?.length || 0) >= 6);
    const isGodPack = opts.forceGodPack || (allowNaturalGod && Math.random() < GOD_PACK_CHANCE);

    if (isGodPack) {
      const spec = godPackSpec(prep);
      const useW = spec.mode === 'modern' || spec.mode === 'mini';
      const drawFn = useW ? drawDistinctWeighted : drawDistinct;
      const pulls = [];
      const usedIds = new Set();
      drawFn(spec.frontPool, spec.frontCount).forEach((c) => {
        usedIds.add(c.id);
        pulls.push(packCard(c, spec.frontRev, false, setName, true, spec.frontRev ? prep.revStyle : null));
      });
      const endAvail = spec.endPool.filter((c) => !usedIds.has(c.id));
      const endSrc = endAvail.length >= spec.endCount ? endAvail : spec.endPool;
      drawFn(endSrc, spec.endCount).forEach((c) => {
        pulls.push(packCard(c, spec.endRev, false, setName, true, spec.endRev ? prep.revStyle : null));
      });
      // Sort ascending by value so every flip escalates to the #1 monster hit on the final card!
      pulls.sort((a, b) => a.price - b.price);
      if (pulls.length) pulls[pulls.length - 1].rareSlot = true;
      return pulls;
    }

    const nonChase = prep.cards.filter((c) => !['special', 'illustration', 'ultra'].includes(c.tier));
    const baseFallback = prep.pools.common?.length ? prep.pools.common
      : prep.pools.uncommon?.length ? prep.pools.uncommon
        : prep.pools.holo?.length ? prep.pools.holo
          : prep.pools.rare?.length ? prep.pools.rare
            : (nonChase.length ? nonChase : prep.cards);
    const poolOr = (t) => (prep.pools[t]?.length ? prep.pools[t] : baseFallback);
    const revPoolOr = (t) => (prep.revPools?.[t]?.length ? prep.revPools[t] : poolOr(t));
    const pulls = [];
    drawDistinct(poolOr('common'), L.c).forEach((c) => pulls.push(packCard(c, false, false, setName, false)));
    drawDistinct(poolOr('uncommon'), L.u).forEach((c) => pulls.push(packCard(c, false, false, setName, false)));
    const bonusPool = (prep.revBonusPool && prep.revBonusPool.length) ? prep.revBonusPool : prep.pools.illustration;
    for (let i = 0; i < L.rev; i++) {
      if (i === L.rev - 1 && prep.revBonusP > 0 && bonusPool?.length && Math.random() < prep.revBonusP) {
        const c = pickWeightedCard(bonusPool);
        pulls.push(packCard(c, false, false, setName, false));
      } else {
        const rt = weightedPick(prep.revWeights);
        const c = pick(revPoolOr(rt));
        pulls.push(packCard(c, true, false, setName, false, prep.revStyle));
      }
    }
    const rarePulls = [];
    for (let i = 0; i < L.r; i++) {
      let rt;
      if (opts.hotPack) {
        const hotW = {};
        for (const t of ['special', 'illustration', 'ultra']) {
          if (prep.pools[t]?.length && prep.rareWeights[t] > 0) {
            hotW[t] = (t === 'special' && (prep.specialWAvg || 0) > 250)
              ? prep.rareWeights[t] * 0.15
              : prep.rareWeights[t];
          }
        }
        if (!Object.keys(hotW).length && prep.pools.holo?.length) hotW.holo = 1;
        rt = Object.keys(hotW).length ? weightedPick(hotW) : weightedPick(prep.rareWeights);
      } else {
        rt = weightedPick(prep.rareWeights);
      }
      const pool = poolOr(rt);
      const c = ['ultra', 'illustration', 'special'].includes(rt) ? pickWeightedCard(pool) : pick(pool);
      const cardObj = packCard(c, false, true, setName, false);
      if (opts.hotPack) cardObj.hotPack = true;
      rarePulls.push(cardObj);
    }
    // Authentic pack order: Commons -> Uncommons -> Reverse Holo / Bonus Hit (2nd-to-last!) -> Final Rare/Hit!
    return [...pulls, ...rarePulls];
  }

  // Era-specific booster foil themes for pack wrappers
  function packThemeOf(set) {
    if (!set || set.id === 'chaos') return 'chaos';
    const id = String(set.id || '').toLowerCase();
    const series = String(set.series || '');
    if (id.startsWith('me') || /mega evolution/i.test(series)) return 'mega';
    if (id.startsWith('sv') || id.startsWith('rsv') || id.startsWith('zsv') || /scarlet & violet/i.test(series)) return 'sv';
    if (id.startsWith('swsh') || /sword & shield/i.test(series)) return 'swsh';
    const era = eraOfSet(set);
    if (era === 'vintage') return 'vintage';
    return 'mid';
  }

  // Exact per-pack odds & EV breakdown computed directly from a prepared set
  function setOddsSummary(prep) {
    if (!prep) return null;
    const rw = prep.rareWeights || {};
    const sumW = Object.values(rw).reduce((a, b) => a + b, 0) || 1;
    const order = ['special', 'illustration', 'ultra', 'double', 'holo', 'rare'];
    const niceName = {
      special: 'Special / Secret / Hyper Rare',
      illustration: 'Illustration / Shiny / ACE SPEC',
      ultra: 'Ultra Rare / Full Art / VMAX',
      double: 'Double Rare (ex / V / GX)',
      holo: 'Holo Rare',
      rare: 'Standard Rare',
    };
    const tiers = order
      .filter((t) => rw[t] > 0 && prep.pools[t]?.length)
      .map((t) => {
        const p = rw[t] / sumW;
        const pool = prep.pools[t];
        const avgPrice = pool.reduce((a, c) => a + c.pN, 0) / pool.length;
        return {
          tier: t,
          label: niceName[t] || t,
          count: pool.length,
          pct: +(p * 100).toFixed(2),
          oneIn: Math.max(1, Math.round(1 / p)),
          avgPrice: +avgPrice.toFixed(2),
        };
      });

    const hitPool = [...(prep.pools.illustration || []), ...(prep.pools.ultra || []), ...(prep.pools.special || [])];
    const godPackActive = hitPool.length >= 6;
    const top1 = prep.topChases?.[0];
    let top1OneIn = null;
    if (top1) {
      const t = top1.card.tier;
      if (top1.reverse && prep.layout.rev > 0) {
        const revP = (prep.revWeights?.[t] || 0) * prep.layout.rev;
        const rPool = prep.revPools?.[t] || prep.pools[t] || [];
        if (revP > 0 && rPool.length) top1OneIn = Math.max(1, Math.round(rPool.length / revP));
      } else {
        const tierP = (rw[t] || 0) / sumW;
        const pool = prep.pools[t] || [];
        if (tierP > 0 && pool.length) {
          if (t === 'special') {
            const wOf = (c) => (/rgb rare|monochrome|black white/i.test(c?.rarity || '') ? 0.025 : 1);
            const totalW = pool.reduce((a, c) => a + wOf(c), 0) || 1;
            const cardP = tierP * (wOf(top1.card) / totalW);
            top1OneIn = Math.max(1, Math.round(1 / cardP));
          } else {
            top1OneIn = Math.max(1, Math.round(pool.length / tierP));
          }
        }
      }
    }

    const boxCost = Math.round(prep.suggestedCost * 36 * 0.85);
    const boxEv = +(prep.ev * 36).toFixed(2);
    const L = prep.layout;
    return {
      packSize: L.c + L.u + L.rev + L.r,
      revCount: L.rev,
      revStyle: prep.revStyle || null,
      ev: +prep.ev.toFixed(2),
      suggestedCost: prep.suggestedCost,
      boxCost,
      boxEv,
      roiPct: prep.suggestedCost > 0 ? +((prep.ev / prep.suggestedCost) * 100).toFixed(0) : 100,
      boxRoiPct: boxCost > 0 ? +((boxEv / boxCost) * 100).toFixed(0) : 100,
      godPackActive,
      godPackOneIn: Math.round(1 / GOD_PACK_CHANCE),
      revBonusPct: Math.round((prep.revBonusP || 0) * 100),
      top1Name: top1?.card?.name || '',
      top1Price: top1?.price || 0,
      top1OneIn,
      tiers,
    };
  }

  // Authentic Crossover Grading: submit an existing slab to another company.
  // Crosses over only if the new slab meets/beats the current slab's value (min-grade protection!).
  function rollCrossover(basePrice, currentPrice, targetGraderId, era = 'modern') {
    const res = rollGrade(basePrice, targetGraderId, era);
    const crossed = res.gradedPrice >= currentPrice;
    return { ...res, crossed };
  }

  // 8-Trainer Knockout Tournament Cups & Rivals
  const CUP_TIERS = [
    { id: 'cup_amateur', name: 'Bronze Poké Cup', emoji: '🥉', entryFee: 15, prize: 100, packsPerRound: [1, 2, 3], tagline: '3 knockout rounds · 1→2→3 packs · Win $100 + Trophy!' },
    { id: 'cup_pro', name: 'Ultra Ball Open', emoji: '🥈', entryFee: 40, prize: 280, packsPerRound: [2, 3, 4], tagline: 'High-stakes 8-trainer bracket · Win $280 + Trophy!' },
    { id: 'cup_master', name: 'Master Ball Championship', emoji: '🏆', entryFee: 100, prize: 750, packsPerRound: [3, 4, 5], tagline: 'Elite Championship Cup · Win $750 + Grand Trophy!' },
  ];

  const CUP_RIVALS = [
    { name: 'Ace Trainer Red', emoji: '🧢' },
    { name: 'Rival Blue', emoji: '⚡' },
    { name: 'Dragon Master Lance', emoji: '🐉' },
    { name: 'Champion Steven', emoji: '💎' },
    { name: 'Psychic Sabrina', emoji: '🔮' },
    { name: 'Blaine (Cinnabar)', emoji: '🔥' },
    { name: 'Lt. Surge', emoji: '⚙️' },
    { name: 'Erika', emoji: '🌸' },
    { name: 'Champion Leon', emoji: '👑' },
    { name: 'Nemona', emoji: '🌟' },
  ];

  const DAILY_QUEST_POOL = [
    { id: 'rip_3', title: 'Rip 3 Packs', desc: 'Open 3 packs in Battle, Box, Hunt, or Daily Drop', type: 'packs', target: 3, reward: 20 },
    { id: 'win_1', title: 'Win a Pack Battle', desc: 'Beat a CPU, Gym Leader, Cup rival, or Friend', type: 'wins', target: 1, reward: 30 },
    { id: 'hit_10', title: 'Pull a $10+ Card', desc: 'Pull any card worth $10.00 or more', type: 'hit10', target: 1, reward: 35 },
    { id: 'grade_1', title: 'Visit the Grader', desc: 'Grade, crack out, or crossover 1 card in your Binder', type: 'grade', target: 1, reward: 35 },
    { id: 'buy_1', title: 'Singles Shopper', desc: 'Buy 1 missing single from your Master Set Binder', type: 'buy', target: 1, reward: 25 },
  ];

  // Rotating booster pack cover arts from a set's top chase Pokémon
  function packArtsOf(prep) {
    if (!prep || !prep.topChases?.length) return [];
    const seen = new Set();
    const arts = [];
    for (const ch of prep.topChases) {
      const u = ch.card?.images?.large || ch.card?.images?.small;
      if (!u || seen.has(ch.card.name)) continue;
      seen.add(ch.card.name);
      arts.push({ name: ch.card.name, img: u, small: ch.card?.images?.small || u });
      if (arts.length >= 4) break;
    }
    return arts;
  }

  // Mystery Graded Slab Vault & God Pack Tickets
  const VAULT_TIERS = [
    {
      id: 'bronze', name: 'Bronze Mystery Slab', emoji: '🥉', cost: 25,
      minRaw: 2, maxRaw: 45, gemBoost: 0.55,
      tagline: 'Guaranteed PSA / BGS / CGC / TAG graded slab · Ceiling up to $150+',
      setIds: ['sv3pt5', 'sv8', 'sv9', 'sv10', 'me1', 'me6'],
    },
    {
      id: 'gold', name: 'Gold Chase Slab', emoji: '🥇', cost: 100,
      minRaw: 18, maxRaw: 220, gemBoost: 0.72,
      tagline: 'Guaranteed Illustration / Ultra / Secret Rare slab · Hunt $400+ Gem 10s!',
      setIds: ['sv3pt5', 'sv8pt5', 'sv8', 'sv10', 'swsh7', 'me6', 'base1'],
    },
    {
      id: 'grail', name: 'Grail Vault Slab', emoji: '👑', cost: 350,
      minRaw: 80, maxRaw: 2500, gemBoost: 0.80,
      tagline: 'Elite Vintage & Modern Grails (Moonbreon, Base Charizard, Rayquaza, Pikachu ex)!',
      setIds: ['swsh7', 'sv8pt5', 'base1', 'neo1', 'sv3pt5', 'sv10', 'me2', 'me6'],
    },
  ];

  function rollVaultSlab(tierId, preps) {
    const tier = VAULT_TIERS.find((t) => t.id === tierId) || VAULT_TIERS[0];
    const candidates = [];
    for (const prep of preps) {
      for (const c of prep.cards) {
        if (c.pN >= tier.minRaw && c.pN <= tier.maxRaw) {
          candidates.push({ card: c, set: prep.set });
        }
      }
    }
    const pool = candidates.length
      ? candidates
      : preps.flatMap((p) => p.topChases.map((ch) => ({ card: ch.card, set: p.set })));
    // Slight weighting toward mid-tier with real shot at top chases
    const sorted = pool.slice().sort((a, b) => a.card.pN - b.card.pN);
    const u = Math.pow(Math.random(), tierId === 'grail' ? 1.25 : 1.55);
    const chosen = sorted[Math.min(sorted.length - 1, Math.floor(u * sorted.length))];
    const graderId = pick(['PSA', 'PSA', 'BGS', 'CGC', 'TAG']);
    const era = eraOfSet(chosen.set);
    // Boosted vault condition roll (higher chance at Gem 10 / Pristine / Black Label)
    let res = rollGrade(chosen.card.pN, graderId, era);
    if (Math.random() < tier.gemBoost && res.grade < 10) {
      const retry = rollGrade(chosen.card.pN, graderId, era);
      if (retry.gradedPrice > res.gradedPrice) res = retry;
    }
    return { tier, card: chosen.card, set: chosen.set, gradeRes: res };
  }

  // 3v3 Binder Clash combat stats from rarity, market value, and slab grade
  function clashStatsFor(entry) {
    const tierBase = { common: 50, uncommon: 68, rare: 86, holo: 105, double: 122, ultra: 145, illustration: 162, special: 190 };
    const base = tierBase[entry.tier] || 80;
    const priceBonus = Math.min(95, Math.round(Math.log10(Math.max(1, entry.price || 1)) * 36));
    const slabBonus = entry.blackLabel ? 75
      : entry.pristine ? 55
        : entry.grade >= 10 ? 40
          : entry.grade >= 9 ? 22
            : entry.grade > 0 ? 10 : 0;
    const hp = Math.round(base * 1.15 + priceBonus * 0.9 + slabBonus * 1.1);
    const atk = Math.round(base * 0.42 + priceBonus * 0.48 + slabBonus * 0.65);
    const def = Math.round(base * 0.25 + slabBonus * 0.35);
    const power = hp + atk * 2 + def;
    return { hp, atk, def, power };
  }

  // Collector Achievements & Unlockable Leaderboard Titles
  const ACHIEVEMENTS = [
    { id: 'first_win', title: 'Rookie Ripper', emoji: '⚔️', desc: 'Win your first real-stakes Pack Battle', reward: 25 },
    { id: 'hot_streak', title: 'Heater 5W', emoji: '🔥', desc: 'Hit a 5-win streak in real-stakes Pack Battles', reward: 50 },
    { id: 'grail_pull', title: 'Grail Hunter', emoji: '💎', desc: 'Pull a single raw card worth $100+', reward: 75 },
    { id: 'god_pack', title: 'God Pack Witness', emoji: '✨', desc: 'Open a God Pack (natural or Ticket)', reward: 150 },
    { id: 'slab_10', title: 'Gem Mint Collector', emoji: '🏆', desc: 'Own any PSA 10, BGS 10, CGC 10, or TAG 10 slab', reward: 40 },
    { id: 'black_label', title: 'Black Label Legend', emoji: '🖤', desc: 'Pull or win a BGS 10 Black Label slab', reward: 250 },
    { id: 'appraiser_5', title: 'Card Appraiser', emoji: '🎯', desc: 'Hit a 5-streak in Price Guess (+$)', reward: 40 },
    { id: 'appraiser_10', title: 'Master Appraiser', emoji: '🧠', desc: 'Hit a 10-streak in Price Guess (+$)', reward: 100 },
    { id: 'auction_snipe', title: 'Auction Sniper', emoji: '🔨', desc: 'Win a slab in the Live Auction below market value', reward: 50 },
    { id: 'wheel_jackpot', title: 'Wheel Shark', emoji: '🎡', desc: 'Land a $40+, Hot Pack, God Pack, or Vintage hit on the Spin Wheel', reward: 50 },
    { id: 'binder_50', title: 'Master Collector', emoji: '🃏', desc: 'Collect 50+ unique cards in your Binder', reward: 60 },
    { id: 'whale_1k', title: 'PokéWhale', emoji: '👑', desc: 'Reach $1,000+ total Net Worth (Cash + Binder)', reward: 100 },
  ];

  // $15 Card-Shop Mystery Repack / Spin Wheel Slices (transparent odds = 100%)
  const WHEEL_COST = 15;
  const WHEEL_SLICES = [
    { id: 'pack1', label: 'Modern Pack', short: '1× Pack', emoji: '📦', weight: 32, color: '#3b5bdb', desc: 'Rips 1 popular modern pack into your Binder' },
    { id: 'cash20', label: '$20 Cashback', short: '+$20', emoji: '💵', weight: 20, color: '#22b86a', desc: 'Instant +$20.00 cash profit' },
    { id: 'pack2', label: '2× Modern Packs', short: '2× Packs', emoji: '🎁', weight: 18, color: '#7048e8', desc: 'Rips 2 packs (151 + Surging Sparks) into Binder' },
    { id: 'slab', label: 'Bronze Slab', short: 'Slab', emoji: '🏆', weight: 12, color: '#f08c00', desc: 'Unboxes a real PSA / BGS / CGC / TAG graded slab!' },
    { id: 'cash40', label: '$40 Jackpot', short: '+$40', emoji: '💰', weight: 8, color: '#12b886', desc: 'Instant +$40.00 cash jackpot!' },
    { id: 'hotpack', label: '🔥 Hot Pack', short: 'Hot Pack', emoji: '🔥', weight: 5, color: '#e8590c', desc: 'Guaranteed Ultra / Illustration / Secret Rare hit!' },
    { id: 'godpack', label: '✨ God Pack', short: 'God Pack', emoji: '✨', weight: 3, color: '#d6336c', desc: 'Every single card in the pack is a HIT ($95 value)!' },
    { id: 'vintage', label: '🏛️ 1999 Base Pack', short: 'Base 1999', emoji: '👑', weight: 2, color: '#e6b800', desc: 'Authentic $125 1999 Base Set pack — chase Charizard!' },
  ];

  const AUCTION_BIDDERS = [
    'Collector Gary', 'PokeWhale Dan', 'Champion Cynthia', 'CardShop Steve',
    'Vintage Vic', 'Grail Hunter Mia', 'Team Rocket Boss', 'SlabKing Leo',
  ];

  // Deterministic 10-minute Card Shop Flash Deal & Hot Buyback rotation (synchronized for all players!)
  const FLASH_SETS = [
    { id: 'sv3pt5', name: '151' },
    { id: 'sv8pt5', name: 'Prismatic Evolutions' },
    { id: 'sv8', name: 'Surging Sparks' },
    { id: 'sv10', name: 'Destined Rivals' },
    { id: 'swsh7', name: 'Evolving Skies' },
    { id: 'me1', name: 'Mega Evolution' },
    { id: 'me55', name: '30th Celebration' },
    { id: 'base1', name: 'Base' },
  ];

  function currentFlashDeal(now = Date.now()) {
    const WINDOW_MS = 10 * 60 * 1000;
    const slot = Math.floor(now / WINDOW_MS);
    const dealIdx = slot % FLASH_SETS.length;
    const buybackIdx = (slot * 3 + 2) % FLASH_SETS.length;
    const finalBuyIdx = buybackIdx === dealIdx ? (buybackIdx + 1) % FLASH_SETS.length : buybackIdx;
    const endsAt = (slot + 1) * WINDOW_MS;
    return {
      slot,
      endsAt,
      msLeft: Math.max(0, endsAt - now),
      discountSet: FLASH_SETS[dealIdx],
      discountPct: 25,
      buybackSet: FLASH_SETS[finalBuyIdx],
      buybackPct: 25,
    };
  }

  // Master Set Completion Milestones & Cash Rewards
  const MASTER_SET_MILESTONES = [
    { pct: 25, tier: 'Bronze', emoji: '🥉', reward: 50 },
    { pct: 50, tier: 'Silver', emoji: '🥈', reward: 125 },
    { pct: 75, tier: 'Gold', emoji: '🥇', reward: 250 },
    { pct: 100, tier: 'Master', emoji: '👑', reward: 500 },
  ];

  // Deterministic 3-minute Sealed Product Market Ticker (synchronized across all players!)
  // Fluctuates sealed booster packs & 36-pack boxes realistically between -12% and +35%.
  function sealedMarketQuote(setId, basePrice, now = Date.now()) {
    const WINDOW_MS = 3 * 60 * 1000;
    const slot = Math.floor(now / WINDOW_MS);
    const idStr = String(setId || 'sv3pt5');
    let h = 2166136261;
    for (let i = 0; i < idStr.length; i++) {
      h ^= idStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    // Smooth multi-harmonic wave + slot jitter so prices trend organically like real TCG sealed markets
    const phase1 = ((h >>> 0) % 628) / 100;
    const phase2 = (((h >>> 8) & 0xffff) % 628) / 100;
    const wave = Math.sin(slot * 0.55 + phase1) * 0.14 + Math.cos(slot * 1.15 + phase2) * 0.08 + 0.07;
    const hypeHash = Math.abs(Math.imul(slot ^ h, 2654435761)) % 100;
    const spike = hypeHash < 12 ? 0.14 : 0;
    const mv = typeof currentMarketMovers === 'function' ? currentMarketMovers(now) : null;
    const inBoom = mv && isSetInMarketEvent({ id: idStr }, mv.boom);
    const inDip = !inBoom && mv && isSetInMarketEvent({ id: idStr }, mv.dip);
    const macroAdj = inBoom ? (mv.boom.pct / 100) : inDip ? -(mv.dip.pct / 220) : 0;
    const pct = Math.max(-0.22, Math.min(0.68, wave + spike + macroAdj));
    const currentPrice = +(Math.max(1, Number(basePrice || 5) * (1 + pct))).toFixed(2);
    const endsAt = (slot + 1) * WINDOW_MS;
    return {
      slot,
      pct: +(pct * 100).toFixed(1),
      currentPrice,
      hot: inBoom || pct >= 0.18,
      dip: inDip || pct <= -0.05,
      boomTitle: inBoom ? mv.boom.short : '',
      dipTitle: inDip ? mv.dip.short : '',
      msLeft: Math.max(0, endsAt - now),
    };
  }

  // 🎨 Verified Official Booster Pack Artworks (TCGplayer CDN 1000×1000 crisp pack photos!)
  const TCGP = (id) => `https://tcgplayer-cdn.tcgplayer.com/product/${id}_in_1000x1000.jpg`;
  const PACK_ART_URLS = {
    // Mega Evolution Era (2025–2026)
    me55: [TCGP(696613), TCGP(704192)],
    me5: [TCGP(692944)],
    me4: [TCGP(684446)],
    me3: [TCGP(672398)],
    me2pt5: [TCGP(672434)],
    me2: [TCGP(654144), TCGP(654145)],
    me1: [TCGP(644352), TCGP(644354)],
    // Scarlet & Violet Era
    rsv10pt5: [TCGP(630699)],
    zsv10pt5: [TCGP(630434)],
    sv10: [TCGP(624683), TCGP(624684)],
    sv9: [TCGP(610935)],
    sv8pt5: [TCGP(593294)],
    sv8: [TCGP(565604), TCGP(565602)],
    sv7: [TCGP(557331)],
    sv6pt5: [TCGP(552997)],
    sv6: [TCGP(543843), TCGP(544170)],
    sv5: [TCGP(532841)],
    sv4pt5: [TCGP(528038)],
    sv4: [TCGP(512822)],
    sv3pt5: [TCGP(504467)],
    sv3: [TCGP(501256), TCGP(534087)],
    sv2: [TCGP(493976), TCGP(496927)],
    sv1: [TCGP(476451)],
    // Sword & Shield Era
    swsh12pt5: [TCGP(453466)],
    swsh12: [TCGP(283388)],
    swsh11: [TCGP(277325), TCGP(277326)],
    swsh10: [TCGP(265521), TCGP(265526)],
    swsh9: [TCGP(256124), TCGP(256125)],
    swsh8: [TCGP(247646), TCGP(247656)],
    cel25: [TCGP(248577)],
    swsh7: [TCGP(244337), TCGP(242438)],
    swsh6: [TCGP(236257)],
    swsh5: [TCGP(229276)],
    swsh45: [TCGP(232636)],
    swsh4: [TCGP(221312)],
    swsh35: [TCGP(218789)],
    swsh3: [TCGP(216852), TCGP(257320)],
    swsh2: [TCGP(210562)],
    swsh1: [TCGP(206028)],
    // Sun & Moon Era (2017–2019)
    sm12: [TCGP(199263)],
    sm115: [TCGP(198634)],
    sm11: [TCGP(191883)],
    sm10: [TCGP(185718)],
    sm9: [TCGP(181699)],
    sm8: [TCGP(175510)],
    sm75: [TCGP(173392)],
    sm7: [TCGP(170274)],
    sm6: [TCGP(164297)],
    sm5: [TCGP(155662)],
    sm4: [TCGP(146996)],
    sm35: [TCGP(155880)],
    sm3: [TCGP(133774)],
    sm2: [TCGP(129889)],
    sm1: [TCGP(129385)],
    // XY Era & Generations (2014–2016)
    xy12: [TCGP(129907), TCGP(272648)],
    xy11: [TCGP(130013)],
    xy10: [TCGP(168114)],
    g1: [TCGP(187238)],
    xy9: [TCGP(111279)],
    xy8: [TCGP(107666)],
    xy7: [TCGP(100490)],
    xy6: [TCGP(129906)],
    xy5: [TCGP(97751)],
    xy4: [TCGP(94622)],
    xy3: [TCGP(92169)],
    xy2: [TCGP(91595)],
    xy1: [TCGP(91602)],
    // Black & White Era (2011–2013)
    bw11: [TCGP(98581)],
    bw10: [TCGP(98573)],
    bw9: [TCGP(98517)],
    bw8: [TCGP(98526)],
    bw7: [TCGP(98554)],
    bw6: [TCGP(98541)],
    bw5: [TCGP(98521)],
    bw4: [TCGP(98538)],
    bw3: [TCGP(98570)],
    bw2: [TCGP(98549)],
    bw1: [TCGP(98553)],
    // HeartGold & SoulSilver, Platinum & Diamond & Pearl Era (2007–2011)
    col1: [TCGP(98515)],
    hgss4: [TCGP(98534)],
    hgss3: [TCGP(98586)],
    hgss2: [TCGP(98582)],
    hgss1: [TCGP(98530)],
    pl4: [TCGP(98594)],
    pl3: [TCGP(98574)],
    pl2: [TCGP(98542)],
    pl1: [TCGP(98591)],
    dp7: [TCGP(98589)],
    dp6: [TCGP(98537)],
    dp5: [TCGP(98585)],
    dp4: [TCGP(98545)],
    dp3: [TCGP(98569)],
    dp2: [TCGP(98561)],
    dp1: [TCGP(98525)],
    // EX Series (2003–2007)
    ex16: [TCGP(98529)],
    ex15: [TCGP(98533)],
    ex14: [TCGP(98566)],
    ex13: [TCGP(98522)],
    ex12: [TCGP(98557)],
    ex11: [TCGP(98944)],
    ex10: [TCGP(98577)],
    ex9: [TCGP(98546)],
    ex8: [TCGP(98562)],
    ex7: [TCGP(98578)],
    ex6: [TCGP(98946)],
    ex5: [TCGP(98595)],
    ex4: [TCGP(98550)],
    ex3: [TCGP(98519)],
    ex2: [TCGP(98565)],
    ex1: [TCGP(98558)],
    // Wizards of the Coast e-Card & Vintage (1999–2003)
    ecard3: [TCGP(138153)], // Skyridge
    ecard2: [TCGP(138152)], // Aquapolis
    ecard1: [TCGP(138151)], // Expedition Base Set
    base6: [TCGP(138150)],
    neo4: [TCGP(138147)],
    neo3: [TCGP(138146)],
    neo2: [TCGP(138143)],
    neo1: [TCGP(138142)],
    gym2: [TCGP(138139), TCGP(138140)],
    gym1: [TCGP(138138)],
    base5: [TCGP(138135), TCGP(138136)],
    base4: [TCGP(138149)],
    base3: [TCGP(138134), TCGP(138133)],
    base2: [TCGP(138129), TCGP(138128)],
    base1: [TCGP(138130)],
  };

  function realPackArtUrl(setId, variantIdx = 0) {
    const id = String(setId || '').toLowerCase();
    const list = PACK_ART_URLS[id];
    if (!list || !list.length) return '';
    return list[Math.abs(Number(variantIdx) || 0) % list.length];
  }

  // Verified TCGplayer 36-Pack Booster Box & Display product photos
  const BOOSTER_BOX_URLS = {
    // Scarlet & Violet Era
    sv10: TCGP(624679),     // Destined Rivals Booster Box
    sv9: TCGP(610931),      // Journey Together Booster Box
    sv8pt5: TCGP(610317),   // Prismatic Evolutions Display
    sv8: TCGP(565606),      // Surging Sparks Booster Box
    sv7: TCGP(557354),      // Stellar Crown Booster Box
    sv6: TCGP(543846),      // Twilight Masquerade Booster Box
    sv5: TCGP(536225),      // Temporal Forces Booster Box
    sv4: TCGP(512821),      // Paradox Rift Booster Box
    sv3pt5: TCGP(513405),   // 151 Booster Bundle Display
    sv3: TCGP(501257),      // Obsidian Flames Booster Box
    sv2: TCGP(493975),      // Paldea Evolved Booster Box
    // Sword & Shield Era
    swsh12: TCGP(283389),   // Silver Tempest Booster Box
    swsh11: TCGP(277324),   // Lost Origin Booster Box
    swsh10: TCGP(265519),   // Astral Radiance Booster Box
    swsh9: TCGP(256141),    // Brilliant Stars Booster Box
    swsh8: TCGP(247654),    // Fusion Strike Booster Box
    swsh7: TCGP(242436),    // Evolving Skies Booster Box
    swsh6: TCGP(236258),    // Chilling Reign Booster Box
    swsh4: TCGP(221313),    // Vivid Voltage Booster Box
    swsh3: TCGP(216853),    // Darkness Ablaze Booster Box
    swsh1: TCGP(206027),    // Sword & Shield Base Booster Box
    // Sun & Moon + XY + WOTC Vintage
    sm12: TCGP(199261),     // Cosmic Eclipse Booster Box
    xy12: TCGP(123446),     // XY Evolutions Booster Box
    base6: TCGP(691155),    // Legendary Collection Booster Box
    neo4: TCGP(563755),     // Neo Destiny Booster Box
    neo1: TCGP(193335),     // Neo Genesis Booster Box
    gym2: TCGP(285314),     // Gym Challenge Booster Box
    gym1: TCGP(208708),     // Gym Heroes Booster Box
    base5: TCGP(209437),    // Team Rocket Booster Box
    base3: TCGP(107600),    // Fossil Booster Box
    base2: TCGP(107598),    // Jungle Booster Box
    base1: TCGP(185731),    // Base Set Booster Box
  };

  // Verified TCGplayer 6-Pack Booster Bundle product photos
  const BOOSTER_BUNDLE_URLS = {
    sv8pt5: TCGP(600518),   // Prismatic Evolutions 6-Pack Booster Bundle
    sv8: TCGP(679564),      // Surging Sparks 6-Pack Booster Bundle
    sv3pt5: TCGP(502000),   // 151 6-Pack Booster Bundle
    swsh12pt5: TCGP(527562),// Crown Zenith 6-Pack Booster Bundle
  };

  function realBoosterBoxUrl(setId) {
    return BOOSTER_BOX_URLS[String(setId || '').toLowerCase()] || '';
  }

  function realBoosterBundleUrl(setId) {
    return BOOSTER_BUNDLE_URLS[String(setId || '').toLowerCase()] || '';
  }

  // 🗓️ Weekly Community "Set of the Week" Pack-Off (synchronized 7-day schedule!)
  const WEEKLY_SETS = [
    { id: 'swsh12pt5', name: 'Crown Zenith', tagline: 'Chase the 4 Gold VSTAR Gods & Galarian Gallery!' },
    { id: 'xy12', name: 'Evolutions', tagline: 'Classic 1999 Base reprints + Reverse Holo Charizard!' },
    { id: 'sv3pt5', name: '151', tagline: 'Original 151 Kanto SIRs & Charizard ex!' },
    { id: 'sv8pt5', name: 'Prismatic Evolutions', tagline: 'Hunt the Eeveelution Tera SIRs & God Packs!' },
    { id: 'me55', name: '30th Celebration', tagline: '30th Anniversary Mega Classics & RGB Mew!' },
    { id: 'swsh7', name: 'Evolving Skies', tagline: 'Moonbreon & Rayquaza VMAX Alt Art Hunt!' },
    { id: 'sm115', name: 'Hidden Fates', tagline: 'Shiny Vault Charizard GX & 94 Shiny Classics!' },
    { id: 'base1', name: 'Base', tagline: '1999 Wizards of the Coast Original Big Three!' },
  ];

  function currentWeeklyChallenge(now = Date.now()) {
    const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
    const weekSlot = Math.floor(now / WEEK_MS);
    const featured = WEEKLY_SETS[weekSlot % WEEKLY_SETS.length];
    const endsAt = (weekSlot + 1) * WEEK_MS;
    return {
      weekSlot,
      setId: featured.id,
      setName: featured.name,
      tagline: featured.tagline,
      packs: 3,
      prizes: [250, 150, 75],
      endsAt,
      msLeft: Math.max(0, endsAt - now),
    };
  }

  // 🎨 Collector XP Leveling & Unlockable Pokémon Scenic Wallpapers / Custom Card Sleeves
  const POKE_ART = (dex) => `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${dex}.png`;
  const PLAYMATS = [
    {
      id: 'default', name: 'Midnight Stadium', emoji: '🏟️', minLevel: 1,
      wallpaper: '', accent: '#6ea8ff',
      pokemon: [],
      desc: 'Classic clean PokéPack navy stadium dark theme',
    },
    {
      id: 'pikachu', name: 'Pikachu Volt Stadium', emoji: '⚡', minLevel: 1,
      wallpaper: '/wallpapers/pikachu.jpg', accent: '#ffd84a',
      pokemon: [{ dex: 25, name: 'Pikachu', slot: 'right', img: POKE_ART(25) }],
      desc: 'Thunderbolt night arena & golden lightning with Pikachu',
    },
    {
      id: 'charizard', name: 'Charizard Inferno', emoji: '🔥', minLevel: 3,
      wallpaper: '/wallpapers/charizard.jpg', accent: '#ff6b2b',
      pokemon: [{ dex: 6, name: 'Charizard', slot: 'right', img: POKE_ART(6) }],
      desc: 'Molten volcanic crater & rising embers with Charizard',
    },
    {
      id: 'vintage', name: '1999 Kanto Starters', emoji: '🏛️', minLevel: 5,
      wallpaper: '/wallpapers/vintage.jpg', accent: '#39c87e',
      pokemon: [
        { dex: 6, name: 'Charizard', slot: 'right', img: POKE_ART(6) },
        { dex: 9, name: 'Blastoise', slot: 'left', img: POKE_ART(9) },
        { dex: 3, name: 'Venusaur', slot: 'top-left', img: POKE_ART(3) },
      ],
      desc: 'Retro 1999 emerald holo mat with Charizard, Blastoise & Venusaur',
    },
    {
      id: 'umbreon', name: 'Moonbreon Rooftop', emoji: '🌙', minLevel: 6,
      wallpaper: '/wallpapers/umbreon.jpg', accent: '#ffe066',
      pokemon: [{ dex: 197, name: 'Umbreon', slot: 'right', img: POKE_ART(197) }],
      desc: 'Starlit clocktower spires & crescent moon with Umbreon',
    },
    {
      id: 'eevee', name: 'Prismatic Eeveelutions', emoji: '💎', minLevel: 8,
      wallpaper: '/wallpapers/eevee.jpg', accent: '#ff85e4',
      pokemon: [
        { dex: 700, name: 'Sylveon', slot: 'right', img: POKE_ART(700) },
        { dex: 196, name: 'Espeon', slot: 'left', img: POKE_ART(196) },
        { dex: 133, name: 'Eevee', slot: 'top-left', img: POKE_ART(133) },
      ],
      desc: 'Iridescent Tera crystal sakura grotto with Eevee, Espeon & Sylveon',
    },
    {
      id: 'mewtwo', name: 'Mewtwo & Mew Genesis', emoji: '🔮', minLevel: 10,
      wallpaper: '/wallpapers/mewtwo.jpg', accent: '#b36bff',
      pokemon: [
        { dex: 150, name: 'Mewtwo', slot: 'right', img: POKE_ART(150) },
        { dex: 151, name: 'Mew', slot: 'left', img: POKE_ART(151) },
      ],
      desc: 'Cosmic psychic crystal nebula with Mewtwo & Mew',
    },
    {
      id: 'gengar', name: 'Gengar Phantom Manor', emoji: '👻', minLevel: 13,
      wallpaper: '/wallpapers/gengar.jpg', accent: '#a86bff',
      pokemon: [{ dex: 94, name: 'Gengar', slot: 'right', img: POKE_ART(94) }],
      desc: 'Violet full-moon haunted courtyard & wisps with Gengar',
    },
    {
      id: 'skyridge', name: 'Skyridge Crystal Legends', emoji: '🏔️', minLevel: 16,
      wallpaper: '/wallpapers/skyridge.jpg', accent: '#56e6d4',
      pokemon: [
        { dex: 250, name: 'Ho-Oh', slot: 'right', img: POKE_ART(250) },
        { dex: 249, name: 'Lugia', slot: 'left', img: POKE_ART(249) },
        { dex: 251, name: 'Celebi', slot: 'top-left', img: POKE_ART(251) },
      ],
      desc: 'Floating ancient Skyridge crystal ruins with Ho-Oh, Lugia & Celebi',
    },
    {
      id: 'rayquaza', name: 'Rayquaza Sky Pillar', emoji: '🐉', minLevel: 20,
      wallpaper: '/wallpapers/rayquaza.jpg', accent: '#32dc86',
      pokemon: [{ dex: 384, name: 'Rayquaza', slot: 'right', img: POKE_ART(384) }],
      desc: 'Stratosphere emerald aurora above Sky Pillar with Rayquaza',
    },
  ];

  const CARD_SLEEVES = [
    { id: 'default', name: 'Classic Pokéball', emoji: '🔴', minLevel: 1, desc: 'Iconic classic TCG card back' },
    { id: 'gold', name: '24K Gold Foil', emoji: '👑', minLevel: 4, desc: 'Metallic gold collector sleeves' },
    { id: 'prismatic', name: 'Prismatic Tera', emoji: '💎', minLevel: 8, desc: 'Iridescent crystal Tera sleeves' },
    { id: 'rocket', name: 'Team Rocket R', emoji: '🚀', minLevel: 12, desc: 'Stealth crimson & obsidian sleeves' },
    { id: 'masterball', name: 'Master Ball Prism', emoji: '🟣', minLevel: 18, desc: 'Ultra-rare Master Ball holo sleeves' },
  ];

  function xpLevelInfo(totalXp = 0) {
    let xp = Math.max(0, Math.floor(Number(totalXp) || 0));
    let level = 1;
    let rem = xp;
    while (level < 50) {
      const need = 100 + (level - 1) * 55;
      if (rem < need) {
        return {
          level,
          xp,
          curXp: rem,
          nextXp: need,
          pct: Math.min(100, Math.round((rem / need) * 100)),
          rankName: level >= 35 ? 'Grand Master' : level >= 20 ? 'Ace Collector' : level >= 10 ? 'Gym Veteran' : level >= 5 ? 'Pack Hunter' : 'Rookie Ripper',
        };
      }
      rem -= need;
      level++;
    }
    return { level: 50, xp, curXp: 0, nextXp: 1, pct: 100, rankName: 'Pokémon Legend' };
  }

  // 🔥 Card Shop Trade-Up Machine (transparent odds: 65% steady/dip, 25% 1.5x-2.5x upgrade, 10% 3x-5x Grail!)
  function rollTradeUp(inputTotal) {
    const val = Math.max(1, Number(inputTotal) || 1);
    const r = Math.random();
    if (r < 0.10) {
      const mult = 3.0 + Math.random() * 2.0;
      return {
        tier: 'grail',
        label: '👑 GRAIL JACKPOT (10% Odds!)',
        mult: +mult.toFixed(2),
        targetVal: +(val * mult).toFixed(2),
        forceSlab: true,
        gemBoost: 0.92,
      };
    }
    if (r < 0.35) {
      const mult = 1.5 + Math.random() * 1.0;
      return {
        tier: 'upgrade',
        label: '🔥 BIG UPGRADE (25% Odds!)',
        mult: +mult.toFixed(2),
        targetVal: +(val * mult).toFixed(2),
        forceSlab: Math.random() < 0.65,
        gemBoost: 0.68,
      };
    }
    const mult = 0.72 + Math.random() * 0.42;
    return {
      tier: 'steady',
      label: '🎲 Trade-Up Roll (65% Base Tier)',
      mult: +mult.toFixed(2),
      targetVal: +(val * mult).toFixed(2),
      forceSlab: Math.random() < 0.25,
      gemBoost: 0.30,
    };
  }

  // 🌍 Era Completion Passport (Collect across all 9 Pokémon TCG eras for Cash + Collector XP!)
  const ERA_PASSPORT_ERAS = [
    { id: 'wotc', name: 'WOTC Vintage', years: '1999–2002', emoji: '🏛️', accent: '#39c87e', mon: POKE_ART(6), sampleSet: 'base1', desc: 'Base, Jungle, Fossil, Rocket, Gym, Neo & Legendary Collection' },
    { id: 'ecard', name: 'e-Card Classics', years: '2002–2003', emoji: '🏔️', accent: '#56e6d4', mon: POKE_ART(250), sampleSet: 'ecard3', desc: 'Expedition, Aquapolis & Skyridge Crystal Legends' },
    { id: 'ex', name: 'EX Series', years: '2003–2007', emoji: '⚡', accent: '#ffb02e', mon: POKE_ART(384), sampleSet: 'ex15', desc: 'Ruby & Sapphire through Dragon Frontiers & Power Keepers' },
    { id: 'dp_hgss', name: 'DP · Platinum · HGSS', years: '2007–2011', emoji: '💎', accent: '#6ea8ff', mon: POKE_ART(249), sampleSet: 'hgss4', desc: 'Diamond & Pearl, Platinum, HeartGold & SoulSilver, Call of Legends' },
    { id: 'bw_xy', name: 'Black & White · XY', years: '2011–2016', emoji: '🧬', accent: '#a86bff', mon: POKE_ART(150), sampleSet: 'xy12', desc: 'Dark Explorers, Plasma Freeze, Flashfire & XY Evolutions' },
    { id: 'sm', name: 'Sun & Moon', years: '2017–2019', emoji: '☀️', accent: '#ff9234', mon: POKE_ART(94), sampleSet: 'sm12', desc: 'Team Up, Hidden Fates, Unbroken Bonds & Cosmic Eclipse' },
    { id: 'swsh', name: 'Sword & Shield', years: '2020–2023', emoji: '⚔️', accent: '#ffe066', mon: POKE_ART(197), sampleSet: 'swsh7', desc: 'Evolving Skies, Crown Zenith, Lost Origin & Celebrations' },
    { id: 'sv', name: 'Scarlet & Violet', years: '2023–2025', emoji: '✨', accent: '#ff6fd8', mon: POKE_ART(700), sampleSet: 'sv3pt5', desc: '151, Prismatic Evolutions, Surging Sparks & Destined Rivals' },
    { id: 'mega', name: 'Mega Evolution', years: '2025–2026', emoji: '🔥', accent: '#ff5263', mon: POKE_ART(25), sampleSet: 'me1', desc: 'Mega Evolution, Phantasmal Flames, 30th Celebration & Delta Reign' },
  ];

  const ERA_PASSPORT_MILESTONES = [
    { count: 10, tier: 'Bronze', emoji: '🥉', reward: 25, xp: 40 },
    { count: 35, tier: 'Silver', emoji: '🥈', reward: 75, xp: 90 },
    { count: 75, tier: 'Gold', emoji: '🥇', reward: 175, xp: 180 },
    { count: 150, tier: 'Era Master', emoji: '👑', reward: 400, xp: 350 },
  ];

  function eraPassportIdOf(setOrId, seriesOpt = '') {
    const id = String(typeof setOrId === 'object' ? (setOrId?.id || '') : (setOrId || '')).toLowerCase();
    const series = String(typeof setOrId === 'object' ? (setOrId?.series || '') : (seriesOpt || '')).toLowerCase();
    const name = String(typeof setOrId === 'object' ? (setOrId?.name || '') : '').toLowerCase();
    if (/^me\d|^me/.test(id) || /mega/.test(series)) return 'mega';
    if (/^(sv|rsv|zsv)/.test(id) || /scarlet|violet/.test(series)) return 'sv';
    if (/^(swsh|cel25|pgo|fut20)/.test(id) || /sword|shield/.test(series)) return 'swsh';
    if (/^(sm|det1)/.test(id) || /sun|moon/.test(series)) return 'sm';
    if (/^(bw|xy|g1|dc1)/.test(id) || /black|white|\bxy\b/.test(series)) return 'bw_xy';
    if (/^(dp|pl|hgss|col1)/.test(id) || /diamond|pearl|platinum|heartgold|soulsilver|call of legends/.test(series)) return 'dp_hgss';
    if (/^(ex|pop|np|tk)/.test(id) || /^ex$/.test(series)) return 'ex';
    if (/^ecard/.test(id) || /e-card/.test(series) || /\b(expedition|aquapolis|skyridge)\b/.test(name)) return 'ecard';
    return 'wotc';
  }

  // 📈 Dynamic TCG "Market Movers" (Synchronized 20-Min Global Bull Booms, Reprint Dips & Slab Waves!)
  const MARKET_BOOMS = [
    { id: 'eevee_boom', emoji: '🌙', short: 'Eeveelution Craze', pct: 38, sampleSet: 'swsh7', setIds: ['swsh7', 'sv8pt5', 'xy9'], setNames: ['Evolving Skies', 'Prismatic Evolutions', 'BREAKpoint'], headline: 'Eeveelution Alt-Art Buyout! Evolving Skies & Prismatic hits +38% sell & sealed value!' },
    { id: 'wotc_boom', emoji: '🏛️', short: 'WOTC Vintage Surge', pct: 40, sampleSet: 'base1', eraId: 'wotc', setIds: ['base1', 'base2', 'base3', 'base5', 'gym1', 'gym2', 'neo1', 'neo4', 'base6'], setNames: ['Base', 'Jungle', 'Fossil', 'Team Rocket', 'Legendary Collection'], headline: '1999–2002 WOTC Vintage Rally! Classic WOTC cards, slabs & boxes +40%!' },
    { id: 'kanto_151', emoji: '🔥', short: 'Kanto 151 & Rivals Boom', pct: 35, sampleSet: 'sv3pt5', setIds: ['sv3pt5', 'sv10', 'xy12'], setNames: ['151', 'Destined Rivals', 'Evolutions'], headline: 'Kanto Nostalgia Spike! 151, Destined Rivals & XY Evolutions +35%!' },
    { id: 'ecard_crystal', emoji: '💎', short: 'Skyridge Crystal Grail Boom', pct: 44, sampleSet: 'ecard3', eraId: 'ecard', setIds: ['ecard1', 'ecard2', 'ecard3'], setNames: ['Expedition Base Set', 'Aquapolis', 'Skyridge'], headline: 'Crystal Type Auction Record! Skyridge, Aquapolis & Expedition +44%!' },
    { id: 'gallery_spike', emoji: '👑', short: 'Trainer Gallery Boom', pct: 35, sampleSet: 'swsh12pt5', setIds: ['swsh12pt5', 'swsh11', 'swsh12', 'swsh9', 'swsh10'], setNames: ['Crown Zenith', 'Lost Origin', 'Silver Tempest', 'Brilliant Stars', 'Astral Radiance'], headline: 'Galarian & Trainer Gallery Frenzy! Crown Zenith, Lost Origin & Silver Tempest +35%!' },
    { id: 'mega_wave', emoji: '🐉', short: 'Mega Evolution Hype', pct: 34, sampleSet: 'me1', eraId: 'mega', setIds: ['me1', 'me2', 'me3', 'me4', 'me5', 'me55', 'me6'], setNames: ['Mega Evolution', 'Phantasmal Flames', 'Delta Reign'], headline: 'Mega Evolution Collector Wave! All Mega Evolution era hits & sealed +34%!' },
    { id: 'tagteam_sm', emoji: '☀️', short: 'Sun & Moon Grail Rally', pct: 36, sampleSet: 'sm115', eraId: 'sm', setIds: ['sm9', 'sm10', 'sm115', 'sm12'], setNames: ['Team Up', 'Unbroken Bonds', 'Hidden Fates', 'Cosmic Eclipse'], headline: 'Tag Team & Shiny Vault Surge! Sun & Moon era cards, slabs & boxes +36%!' },
  ];

  const MARKET_DIPS = [
    { id: 'sv_restock', emoji: '📦', short: 'SV Warehouse Restock', pct: 28, sampleSet: 'sv8', setIds: ['sv1', 'sv2', 'sv3', 'sv4', 'sv6', 'sv7', 'sv8'], setNames: ['Scarlet & Violet', 'Paldea Evolved', 'Obsidian Flames', 'Paradox Rift', 'Twilight Masquerade', 'Stellar Crown', 'Surging Sparks'], headline: 'Distributor Pallet Drop! Surging Sparks, Stellar Crown & Paldea packs/boxes 28% OFF!' },
    { id: 'swsh_reprint', emoji: '❄️', short: 'SWSH Reprint Dip', pct: 26, sampleSet: 'swsh8', setIds: ['swsh1', 'swsh3', 'swsh4', 'swsh5', 'swsh6', 'swsh8'], setNames: ['Sword & Shield', 'Darkness Ablaze', 'Vivid Voltage', 'Battle Styles', 'Chilling Reign', 'Fusion Strike'], headline: 'Vault Reprint Clearance! Fusion Strike, Chilling Reign & Vivid Voltage 26% OFF!' },
    { id: 'xy_bw_vault', emoji: '🧬', short: 'BW & XY Vault Find', pct: 25, sampleSet: 'xy2', setIds: ['xy1', 'xy2', 'xy3', 'xy4', 'xy7', 'xy11', 'bw8', 'bw9', 'bw11'], setNames: ['XY', 'Flashfire', 'Furious Fists', 'Phantom Forces', 'Ancient Origins', 'Steam Siege', 'Plasma Storm', 'Plasma Freeze', 'Legendary Treasures'], headline: 'Lost Warehouse Case Find! Flashfire, Phantom Forces & Plasma Freeze 25% OFF!' },
    { id: 'ex_dp_clearance', emoji: '⚡', short: 'Mid-Era Collector Dip', pct: 25, sampleSet: 'hgss4', eraId: 'dp_hgss', setIds: ['dp1', 'pl1', 'pl4', 'hgss1', 'hgss4', 'col1'], setNames: ['Diamond & Pearl', 'Platinum', 'Arceus', 'HeartGold & SoulSilver', 'HS—Triumphant', 'Call of Legends'], headline: 'Mid-Era Estate Lot! HeartGold SoulSilver, Platinum & Call of Legends 25% OFF!' },
    { id: 'special_sets_dip', emoji: '✨', short: 'Holiday Tins Restock', pct: 30, sampleSet: 'sv4pt5', setIds: ['sv4pt5', 'sv6pt5', 'cel25', 'swsh45', 'pgo'], setNames: ['Paldean Fates', 'Shrouded Fable', 'Celebrations', 'Shining Fates', 'Pokémon GO'], headline: 'Holiday Tin Surplus! Paldean Fates, Celebrations & Shining Fates 30% OFF!' },
  ];

  const MARKET_SLAB_WAVES = [
    { grader: 'PSA', emoji: '🟥', pct: 25, short: 'PSA Slab Rally', headline: 'PSA 10 Auction Fever: All PSA Graded Slabs cash out for +25%!' },
    { grader: 'BGS', emoji: '🖤', pct: 25, short: 'Beckett Slab Rally', headline: 'Beckett Subgrade Mania: All BGS Graded Slabs cash out for +25%!' },
    { grader: 'CGC', emoji: '✨', pct: 25, short: 'CGC Pristine Wave', headline: 'CGC Collector Surge: All CGC Graded Slabs cash out for +25%!' },
    { grader: 'TAG', emoji: '🔬', pct: 25, short: 'TAG DIG Surge', headline: 'TAG Laser-Grade Boom: All TAG Graded Slabs cash out for +25%!' },
  ];

  function isSetInMarketEvent(setOrObj, ev) {
    if (!ev || !setOrObj) return false;
    const id = String(typeof setOrObj === 'object' ? (setOrObj.id || '') : setOrObj).toLowerCase();
    const name = String(typeof setOrObj === 'object' ? (setOrObj.name || '') : setOrObj).toLowerCase();
    if (id && Array.isArray(ev.setIds) && ev.setIds.some((x) => x.toLowerCase() === id)) return true;
    if (name && Array.isArray(ev.setNames) && ev.setNames.some((x) => x.toLowerCase() === name)) return true;
    if (ev.eraId && typeof setOrObj === 'object' && (setOrObj.id || setOrObj.series)) {
      if (eraPassportIdOf(setOrObj) === ev.eraId) return true;
    }
    return false;
  }

  function currentMarketMovers(now = Date.now()) {
    const WINDOW_MS = 20 * 60 * 1000;
    const slot = Math.floor(now / WINDOW_MS);
    const endsAt = (slot + 1) * WINDOW_MS;
    const boomIdx = Math.abs(Math.imul(slot + 17, 2654435761)) % MARKET_BOOMS.length;
    let dipIdx = Math.abs(Math.imul(slot + 53, 2246822519)) % MARKET_DIPS.length;
    const boom = MARKET_BOOMS[boomIdx];
    let dip = MARKET_DIPS[dipIdx];
    // Guarantee Boom and Dip never overlap on the same era/set
    if ((boom.eraId && dip.eraId && boom.eraId === dip.eraId)
      || (dip.setIds || []).some((id) => (boom.setIds || []).includes(id))) {
      dipIdx = (dipIdx + 1) % MARKET_DIPS.length;
      dip = MARKET_DIPS[dipIdx];
    }
    const slabIdx = Math.abs(Math.imul(slot + 91, 3266489917)) % MARKET_SLAB_WAVES.length;
    const slabWave = MARKET_SLAB_WAVES[slabIdx];
    return {
      slot,
      endsAt,
      msLeft: Math.max(0, endsAt - now),
      boom,
      dip,
      slabWave,
    };
  }

  // 📖 9-Pocket Stitched Leather Ring-Binder Cover Themes
  const BINDER_SKINS = [
    { id: 'crimson', name: 'Charizard Crimson', emoji: '🔥', leather: 'linear-gradient(145deg, #4b1019, #24070d 62%, #3a0b14)', stitch: '#ff9d5c', accent: '#ffcb05' },
    { id: 'midnight', name: 'Umbreon Midnight', emoji: '🌙', leather: 'linear-gradient(145deg, #12182f, #070a17 64%, #161d3a)', stitch: '#ffd84a', accent: '#7ef9ff' },
    { id: 'volt', name: 'Pikachu Volt Gold', emoji: '⚡', leather: 'linear-gradient(145deg, #4f3a08, #221803 62%, #3c2c06)', stitch: '#ffe875', accent: '#ffcb05' },
    { id: 'wotc', name: 'WOTC Classic Blue', emoji: '🏛️', leather: 'linear-gradient(145deg, #102d64, #071636 62%, #0d2452)', stitch: '#7dc0ff', accent: '#ffe066' },
  ];

  // 🎁 Family Gift Wrap Styles
  const GIFT_WRAPS = [
    { id: 'gold', name: 'Holiday Gold Ribbon', emoji: '🎄', grad: 'linear-gradient(135deg, #8f6200, #ffd84a 48%, #b8222e)', border: '#fff0a6' },
    { id: 'pikachu', name: 'Pikachu Volt Foil', emoji: '⚡', grad: 'linear-gradient(135deg, #283593, #ffcb05 55%, #f57f17)', border: '#ffe57f' },
    { id: 'masterball', name: 'Master Ball Royal', emoji: '🔮', grad: 'linear-gradient(135deg, #2a0e5c, #8e2de2 52%, #ff6fd8)', border: '#f3b8ff' },
    { id: 'charizard', name: 'Charizard Inferno', emoji: '🔥', grad: 'linear-gradient(135deg, #4a0d12, #e53935 50%, #ffb300)', border: '#ffd180' },
  ];

  return {
    TIERS, TIER_LABEL, TIER_COLOR, CHAOS_SET_IDS, LADDER, GRADERS, GRADE_TABLE, ERA_META, CENTERING_TIERS,
    CUP_TIERS, CUP_RIVALS, DAILY_QUEST_POOL, VAULT_TIERS, ACHIEVEMENTS, WHEEL_COST, WHEEL_SLICES, AUCTION_BIDDERS,
    MASTER_SET_MILESTONES, PACK_ART_URLS, BOOSTER_BOX_URLS, BOOSTER_BUNDLE_URLS, WEEKLY_SETS, PLAYMATS, CARD_SLEEVES,
    ERA_PASSPORT_ERAS, ERA_PASSPORT_MILESTONES, MARKET_BOOMS, MARKET_DIPS, MARKET_SLAB_WAVES, BINDER_SKINS, GIFT_WRAPS,
    VINTAGE_GRAIL_PRICE_FLOORS,
    tierOf, inferCardTierAndRarity, eraOfSet, eraPassportIdOf, packThemeOf, packArtsOf, realPackArtUrl, realBoosterBoxUrl, realBoosterBundleUrl, reverseStyleOf, holoStyleOf, godPackTicketInfo, setOddsSummary, setRiskProfile, prepareSet, openPack, openBoosterBox,
    scorePulls, gradingFeeFor, calcSlabPrice, graderPreview, gradeEvSummary, rollGrade, rollCrossover, rollVaultSlab, clashStatsFor, suggestPackCost,
    rollCardCentering, centeringMeta,
    currentFlashDeal, currentMarketMovers, isSetInMarketEvent, sealedMarketQuote, currentWeeklyChallenge, xpLevelInfo, rollTradeUp,
  };
});
