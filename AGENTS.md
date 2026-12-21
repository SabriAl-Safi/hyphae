# Hyphae: project context

A handover document for continuing this project in a new session or account. It summarises what the game is, how the code is organised, the design decisions made so far, known issues, and the directions discussed for the future.

## 1. What it is

**Hyphae** is a small turn-based strategy game about growing a mycelium network. It began as a brainstorm of "geeky apps for people who love mushrooms, fungi and foraying". The "Mycelium Network Sim" idea was chosen and prototyped.

- Browser game, plain static files, no build step, no dependencies. Open `index.html` to play.
- You are a fungus spreading through dark soil. Over 5 years (20 turns, one per season) you try to **release more spores than two rival fungi**.
- Look and feel: a night-soil field plate. Parchment type on umber, the colonies as glowing threads and the only light source. Fonts: Instrument Serif (display), IBM Plex Mono (data), IBM Plex Sans (body), loaded from Google Fonts.

## 2. Files

| File | Role |
|---|---|
| `index.html` | Markup: header with season strip and `?` button, action bar, canvas, toolbar, side cards, end-screen overlay, how-to-play dialog |
| `style.css` | All styling, design tokens in `:root`, single dark theme |
| `sim.js` | **Pure game logic**, no DOM. Exposes `window.Sim` in the browser and `module.exports` in Node |
| `audio.js` | Procedural music (Web Audio, no assets). `HyphaeAudio.create()`. Per-season character in `SEASONS`; stingers for rain, drought, tree death, fruiting. Driven from `main.js` (`syncMusic`, `musicEvent`). Starts on the first click or key; ♪ button or M mutes (`hyphae-music` in localStorage) |
| `dev/music-lab.html` | Listening lab for `audio.js`: pick a season, colony size and stingers |
| `main.js` | Rendering (canvas), input, turn flow, UI panels, Info mode, help dialog |
| `dev/test.js` | Headless balance harness (Node): a bot plays full games. Prints stats; not yet assertion-based |
| `AGENTS.md` | This file |

Run the balance harness: `node dev/test.js [skill]` from the project root. `skill` is 0 for an idle player, 1 for a naive bot and 2 for a web-aware bot. Set `COMBO=turkey,honey` (or any two of `turkey`, `honey`, `agaric`) to force a rival pairing.

## 3. Game rules (as implemented)

**Time.** One turn is one season, in the order **Winter, Spring, Summer, Autumn**, starting in winter. A year is 4 turns (120 days, 30 per season), and the game is 5 years (20 turns). After the last autumn the end screen shows the ranking, with "Keep growing" available for endless play.

**A turn.**
1. Planning: you have **6 actions**. Each tool use costs one. Hovering shows a preview and cost.
2. Press **End season** (E). 30 simulated days play out (about 2 seconds, with a Skip button). Rivals grow, trade, fight and fruit during this phase.
3. A "Last season" report shows the changes. Then the next season begins.

**Tools** (hotkeys G, T, F, A):
- **Grow**: sends a branch along the shortest free route toward the clicked cell, up to a seasonal reach (winter 4, spring 9, summer 7, autumn 6 cells). Costs 2 biomass per cell, 3 on a root, multiplied by 1.5 in winter.
- **Thicken**: upgrades connected cells in a 5x5 area (nearest first) at 1 biomass per cell. Thread, cord, thick cord (thickness 1 to 3). Thickness multiplies harvest and upkeep by 1 + 0.5 x (thickness - 1) and is also fighting strength.
- **Fruit**: autumn only. 12 biomass and 2 nutrients. At most 8 mushrooms. They grow for 3 days, then release spores for 12 days.
- **Attack**: hits the clicked rival cell and rival cells touching it that are within two steps of your network. 2 biomass per cell. Each cell is a dice roll with probability (your thickness + 0.5) / (your thickness + 0.5 + theirs). Cores can't be captured.
- **Undo** (Z) works for everything except Attack (it uses the RNG).
- **Info mode** (I): hover anything on the map or a tool to see an explanation with live numbers for that cell.

**Economy** (each day, for every connected cell):
- Absorbs nutrients from its own soil cell (0.12 x thickness factor x season), which refill slowly (faster in spring or rain, nearly zero when very dry). Also yields a little biomass (0.6 per nutrient absorbed, plus 0.02 humus).
- Cells on dead wood digest it: 0.35 wood a day x thickness x season, 1.2 biomass per wood. Each log tile starts at 26 wood.
- Cells on tree roots take part in a **tree trade**: the tree accepts nutrients up to a daily cap, shared with other fungi by number of roots held, and pays 3 biomass per nutrient x a seasonal sugar multiplier (winter 0.15, spring 1, summer 1.3, autumn 0.7). Only nutrients above a reserve of 14 are traded, so mushrooms can still be afforded.
- Upkeep: 0.035 biomass per cell per day x season factor x (1 + cells / 300) x thickness factor. The core gives a free 1.2 biomass a day.
- Cells cut off from the core don't produce and die off (8% a day).
- Biomass below zero causes starvation: tips die back.

**Wood-wide web and mother trees** (inspired by Suzanne Simard's research; how much real forests share this way is debated):
- Each map has one **mother tree** (golden dashed ring, big trunk, 10 roots), two **saplings** (green ring, 4 roots) and ordinary trees.
- Mother tree: pays 2x the usual trade. Sapling: pays 0.5x.
- **Web bonus**: if your network touches L trees, every tree trade pays +25% per extra tree (max +100%).
- **Mother tree linked**: your sugar multiplier never falls below 0.5 (winter sharing) and any linked saplings are nursed and pay double.
- Web links are drawn as dashed glowing lines between trunks. Rivals can cut or steal links.

**Rivals.** Two of three are drawn at random per game, using the seed:
- **Turkey tail** (teal): wood rotter. Rushes for logs, digests well, fights lightly.
- **Honey fungus** (amber): **parasite**. Doesn't trade. Drains living trees (0.8 biomass per root tile per day) and its infection counter rises. A ring shows progress, and at 650 tile-days the tree dies. A dying tree pays less. At death, its carbon is split among linked fungi (50 biomass, 100 for a mother tree), the trunk becomes a big dead-wood log (40 wood per tile), and the roots rot into nutrient-rich soil. Aggressive.
- **Fly agaric** (crimson): tree partner. Trades slightly better (x1.05), races for the mother tree, can barely digest wood, fights weakly, fruits one extra mushroom.
- Rival AI is simple: each day it samples frontier cells, scores them (nutrients, logs, roots, a distance field toward its preferred target, attack bonus), and expands within its biomass budget. It also thickens and fruits in autumn.

**Scoring.** Spores in millions per mushroom per day = 0.6 x species multiplier x (1 + 0.05 x min(30, connected cells within a 9x9 area)). Highest total wins. End-screen titles by your total: under 60 "Lone spore", under 150 "Damp patch", under 300 "Fairy ring", else "Forest-wide web" (thresholds are guesses).

**Dryness.** Not an event but a smooth seasonal factor (`dryCurve` in `sim.js`): nil in winter and spring, rising through summer, peaking in early autumn, easing after. Each year has its own severity from the seed and year (a pure function, so the forecast sees the same weather), scaled by difficulty (`diff.dry`: 0.45 easy, 0.7 medium, 1 hard). Rain knocks it down for its duration. `g.ev.stress` follows it with a lag (8% a day). Stress at 1 halves nutrient uptake, nearly stops soil refill, cuts tree payouts by 25%, and multiplies honey-fungus infection by `0.2 + 1.8 x stress` (about 0.2 when moist, 2 at full stress). The Larder shows a Dryness row; Info mode shows tree drought stress. A "Drought stress" warning appears once per year when stress first passes 0.5.

**Events.** Heavy rain (spring, triples nutrient regrowth), leaf fall (autumn start, new nutrient patches near trees), springtails grazing tips (summer and autumn), beetles eating mushrooms, and tree deaths from honey fungus. Educational "fact" notes appear in the Field notes on first occurrence.

**Forecast.** The Larder panel shows what biomass, cells and spores will be if you end the season now. It is produced by cloning the game state and simulating 30 days with a separate RNG, so rival behaviour in the real season can differ.

## 4. Architecture notes

- `sim.js` is deterministic for a given seed (mulberry32). `createGame(seed, {species:[a,b]})`. The seed isn't exposed in the UI yet.
- State is struct-of-arrays on a 60x38 grid (typed arrays: `terrain`, `owner`, `thick`, `conn`, `nut`, `nutCap`, `wood`, `treeId`). Owners are 1 (you), 2 and 3 (rivals), and each owner has a protected core cell.
- Connectivity is a BFS from each core every tick (`computeConn`). `conn[i]` equals the owner if the cell is linked.
- Key functions: `step(g)` (one day), `growBranch`, `thickenPlan`, `attackPlan`, `fruit` (all accept a commit/dry-run flag for previews), `snapshot`/`restore` (undo), `forecast`, `webInfo`, `killTree`, `buildField` (AI target distance fields).
- `cloneGame` copies the mutable arrays (including terrain, trees, logs) so forecasts can't corrupt the real game.
- `main.js`: canvas drawn in cell units with `ctx.scale`. Hyphae are `Path2D` batches rebuilt when state changes (thickness drawn as line width, bead nodes and a bright core). Terrain features are drawn per frame. The soil texture is pre-rendered.
- Per-viewer storage (localStorage, wrapped in try/catch): `hyphae-info` (Info mode on or off) and `hyphae-help-seen` (the how-to-play dialog opens automatically on a first visit).
- Touch: first tap previews, second tap on the same cell confirms.
- `CFG` still contains `thickenCost` and `attackCost` from the real-time version. They're unused (current costs are `thickenPer` and `attackPer`). Safe to delete.

## 5. History and design decisions

1. A first **real-time** version (continuous growth queue, speed controls). The user found it overwhelming, so it was rebuilt as **turn-based**. The old real-time engine is not included.
2. Seasons reordered to Winter, Spring, Summer, Autumn at the user's request.
3. UI additions the user asked for: **Info mode** (describing roots, trees, dead wood, nutrients and more on hover), **clearer cell thickness** on the map, **legend removed**, and **how to play as a dialog** behind a `?` button that opens on the first visit.
4. Mother-tree mechanics and a three-species rival pool were added after discussion (see above).
5. The mechanics were hard to follow at first, which is why Info mode and the expanded help exist. Prefer explaining in-game over adding screens.

**Balance method.** A bot plays 24 seeds per pairing. With the web-aware bot, a random pairing gave roughly 9 wins for the player against 7 and 8 for the two rivals. An idle player always loses. Spores per player averaged about 190 to 240M. Treat these numbers as a rough guide, because a human playing deliberately is probably stronger than the bot.

## 6. Known issues and caveats

- The game was tested headlessly and by scripted browser runs, **never hand-played by the author**. Feel and difficulty are unproven.
- Honey fungus left unopposed kills about 2 to 3 trees per game, sometimes in year one. It may feel harsh. Consider raising `treeLife` or giving the player a cheaper counter.
- The end-screen rank thresholds and the 5-year length are guesses.
- Fonts come from Google Fonts. Offline or blocked, it falls back to Georgia and system fonts.
- No saved games, no seed display or sharing, no sound.
- Phone layout works but the information-dense side panels sit below the map. Touch play was only tested in an emulated viewport.
- If tree placement fails (not seen in 200 test seeds), a map could have no mother tree.

## 7. Future directions discussed

**Publishing and CI (next step the user wants).**
- Put the four files in a GitHub repo and deploy with **GitHub Pages via GitHub Actions** (or Cloudflare Pages or Netlify for pull-request previews, or itch.io via butler).
- Turn `dev/test.js` into assertion-based CI checks: every rival pairing completes a full game without errors or non-finite numbers, an idle player never wins, and the bot's win rate stays inside a band so balance edits can't silently break the game.
- Add a README, a `package.json` with a `test` script, and a Pages workflow. Pin action versions and check for newer majors.

**More rivals** (the ecological guild idea: rotters, tree partners, parasites, plus fast/fleeting and slow/tough styles):
- **Ink cap** (Coprinopsis): a fast, short-lived ruderal. It explodes in spring, grabs leaf litter and dung, and collapses a season or two later.
- **Fairy ring champignon** (Marasmius oreades): grows in an expanding ring and leaves a barren zone inside.
- Keep three colonies on the map at once for readability, drawing two rivals from a larger pool.

**Gameplay and polish ideas.**
- A first-turn tutorial.
- A daily or shareable seed.
- A one-key overlay colouring cells by thickness, or a thread/cord/thick key inside the Info box.
- Local high scores or share cards (needs persistent storage).
- Tuning tree deaths, and possibly natural (non-parasite) tree deaths.
- A "How income works" per-cell readout is already in Info mode. A fuller economy breakdown panel could follow.

**The original app brainstorm** (other geeky mushroom apps, not built):
- **Sporeprint**: a field notebook and life list for foragers, with spore-print colour capture, a dichotomous key, microscopy measurements, a fruiting forecast, foray mode, and export to citizen-science databases. It was designed to avoid any "safe to eat" verdicts.
- **The Look-alike Lab**: spaced-repetition training on dangerous look-alike pairs.
- **Foray Finder**: a map and events site for local mycological societies.
- **Fungal Taxonomy Explorer**: an interactive tree of fungal life with name-change tracking.
- **Spore Print Gallery**, **Kitchen Companion** (cooking and preserving, not identification), **Foray Bingo**, **cultivation tracker**, and a calming **fungi sound and time-lapse** site.
