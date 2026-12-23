# PokéPack Battles

A personal, non-commercial Pokémon TCG pack opening & battle simulator powered by live daily TCGplayer market prices across 130+ sets (from 1999 Base Set through 2026 Mega Evolution sets).

**Live App:** https://pokepack-battles.cloud.run

## Features

- **Pack Battles (VS CPU & Live VS Friend)**:
  - Tactile drag-to-tear foil seal wrappers (with era-themed metallic foils), manual finger/mouse swipe-to-flip, hold-to-peek on the hit slot, and an explicit `🔍` inspect button for TCGplayer Low/Mid/Market/High breakdowns.
  - Real-time **Tug-of-War Value Bar**, Total Value or Highest Hit win rules, Chaos Draft multi-era mode, God Packs (1 in 250), Cash Wagers, and Card/Slab Ante in friend rooms.
  - Dramatic `$50+` / Secret Rare hit reveals with confetti, screen shake, and Web Audio synth effects.
- **Top Chases & Exact Pull Odds**:
  - Quick-Pick Popular Sets chips + 130+ sets with expandable **Top 5 / Top 10 Chases** (Gold/Silver/Bronze rank medals) and a **Set Odds & Pull Rates** modal showing exact per-tier probabilities, `#1` Chase 1-in-N odds, and Pack/Box EV vs Cost.
- **36-Pack Booster Box & Chase Hunt**:
  - Hobby-seeded 36-pack Booster Boxes with a live **Pack-by-Pack SVG Value Graph**.
  - **Chase Hunt** mode: tap any card directly in the set's Top Chases gallery to target it and auto-rip until it drops.
- **Gym Leader Ladder & 8-Trainer Knockout Cup**:
  - 6-tier Gym Leader campaign + 3-round **8-Trainer Knockout Tournament Brackets** (`Quarterfinals → Semifinals → Championship Final`) with Cup Trophies and prize pools.
- **Set Binders, Singles Shop, Trophy Showcase & 4-Company Grading**:
  - Set-separated Binders with **Master Set %** tracking, **Show Missing & Shop** (buy missing singles with bankroll), **Top 3 Trophy Showcase** pinning, and **Multi-Select Mass Sell** (`All Shown`, `Bulk <$1`, `Raw <$5`, `Keep 1 copy`).
  - Era-calibrated grading with **PSA**, **BGS** (quad subgrades + Black Label 10), **CGC** (Pristine 10), and **TAG** (1000-pt DIG score), plus **Slab Crack-Out** and **Min-Value Protected Crossover Grading**.
- **Daily Mystery Pack, Rotating Quests & Cloud Sync**:
  - Free daily 10-card Mystery Pack with login streak cash bonuses and 3 daily quests.
  - Optional Google Sign-In for Firestore cloud saves and Global Leaderboard (showing each trainer's Biggest Pull card image & set).

## Run Locally

Zero npm dependencies required — just Node.js 18+:

```bash
node server.js
```

Then open `http://localhost:5173`.

## Disclaimer

Fan-made, non-commercial personal project. Card data, artwork, and market prices are sourced from public Pokémon TCG APIs (TCGdex / Pokémon TCG API). Pokémon © Nintendo / Creatures / GAME FREAK / The Pokémon Company.
