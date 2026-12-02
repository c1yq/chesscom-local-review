# Chess.com Local Game Review — v2.4.1

A Chrome / Brave / Edge **and Firefox / LibreWolf (128+)** extension (Manifest V3) that gives you a Chess.com-style **Game Review** for any finished Chess.com game, computed **entirely on your own computer** with Stockfish 19 Lite. It also lets you **play out any mistake or position vs Stockfish**, browse up to **30 saved games** with **one-click Lichess export**, see live **Player Stats** badges (recent W/L/D, hot/cold streaks, rating sparklines, Head-to-Head record, analyzed accuracy, device & account age), an evaluation bar (with best-move arrow toggle) when you **spectate** other people's games, and a free puzzle trainer with 4,250 Lichess puzzles.

---

## Table of Contents

1. [Install from GitHub Releases](#1-install-from-github-releases)
2. [What the Extension Does](#2-what-the-extension-does)
3. [Folder Structure](#3-folder-structure)
4. [Architecture Overview](#4-architecture-overview)
5. [How a Game Review Works (Step by Step)](#5-how-a-game-review-works-step-by-step)
6. [How Moves Are Classified](#6-how-moves-are-classified)
7. [How Accuracy Is Calculated](#7-how-accuracy-is-calculated)
8. [The Spectator Eval Bar](#8-the-spectator-eval-bar)
9. [Multi-Worker CPU Stockfish Engine & Eval Bar](#9-multi-worker-cpu-stockfish-engine--eval-bar)
10. [Endgame Tablebase and Opening Book](#10-endgame-tablebase-and-opening-book)
11. [Free Puzzles](#11-free-puzzles)
12. [Anti-Cheat Protections](#12-anti-cheat-protections)
13. [Settings Reference](#13-settings-reference)
14. [Privacy and Network Access](#14-privacy-and-network-access)
15. [Developer Notes](#15-developer-notes)
16. [Known Limitations](#16-known-limitations)
17. [Credits and Licenses](#17-credits-and-licenses)

---

## 1. Install from GitHub Releases

### Chrome / Brave / Edge
1. Download the latest `chesscom-local-review-v*.zip` from the [**Releases** page](https://github.com/c1yq/chesscom-local-review/releases/latest) (or clone this repo with `git clone https://github.com/c1yq/chesscom-local-review.git`).
2. Extract the `.zip` into a permanent folder (for example `Documents\chesscom-local-review`). Keep this folder, because your browser loads the extension from it.
3. Open `chrome://extensions` (Chrome), `brave://extensions` (Brave), or `edge://extensions` (Edge).
4. Enable **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the folder that contains `manifest.json`.
6. Pin **Chess.com Local Game Review** in your toolbar and refresh any open Chess.com tabs.

**Updating:** Download the new release `.zip`, overwrite the files in your folder, and click the **↻ Reload** icon on the extension card in `chrome://extensions`.

### Firefox / LibreWolf (128+)
1. Download `chesscom-local-review-v*-firefox.xpi` from [**Releases** page](https://github.com/c1yq/chesscom-local-review/releases/latest) (or run `node scripts/build-packages.js` in the cloned repo to generate `dist/firefox/` and the `.xpi`).
2. **Try it temporarily in Firefox / LibreWolf:**
   - Open `about:debugging#/runtime/this-firefox`
   - Click **Load Temporary Add-on...** and select either `dist/firefox/manifest.json` (from extracted repo/folder) or `chesscom-local-review-v*-firefox.xpi`.
3. **Permanent install in LibreWolf (unsigned `.xpi`):**
   - Open `about:config`, search for `xpinstall.signatures.required`, and set it to `false` (available in LibreWolf / Firefox Developer Edition / ESR).
   - Open `about:addons`, click the gear icon → **Install Add-on From File...**, and select `chesscom-local-review-v*-firefox.xpi`.
4. **Important for Firefox/LibreWolf MV3:** Click the extension icon in your toolbar (or click **Grant Site Access** in the popup / Manage Extension Permissions) to grant Chess.com & Lichess host permissions, then refresh Chess.com.

---

## 2. What the Extension Does

| Feature | Where | Description |
|---|---|---|
| **Game Review** | New tab (`review.html`) | Full Chess.com-style review: accuracy, move classifications (Brilliant → Blunder), coach comments, eval graph, game rating, key moments, **Play vs Stockfish** from any mistake/position (`P`), **Recent Reviews Library** (up to 30 saved games), and **one-click Lichess Analysis export**. |
| **Analysis board** | Same tab, "Analysis" sub-tab | Live multi-line Stockfish analysis, opening explorer, tablebase panel, free variations, drag and drop, plus Play vs Stockfish at adjustable skill levels (`Casual` → `Max`). |
| **Spectator Eval Bar** | Injected on chess.com | The classic eval bar to the left of the board while you **watch** other people's games, plus a best-move highlight/arrow and ON/OFF toggle. |
| **Player Stats** | Injected on chess.com | Shows recent W/L/D record, win/loss streaks (`🔥 3W` / `❄️ 3L`), Head-to-Head (`H2H`) score vs opponent, analyzed-game average accuracy, device icon, and new-account age badges beside players, plus a rich hover/click tooltip with recent form dots, rating sparkline, past H2H games, lifetime records, and on-demand all-time accuracy. |
| **Free Puzzles** | New tab (`puzzles.html`) | 4,250 bundled Lichess puzzles, rated mode, themes, Puzzle Rush, live Lichess daily puzzle, and puzzles built from your own mistakes. |
| **Popup** | Toolbar icon | Opens the current finished game in a new tab, and has feature toggles and engine settings. |

Everything opens in a **new tab in the same browser window** and never in a separate popup window. The review is **never** started automatically. You click to start it.

---

## 3. Folder Structure

```
chesscom-local-review/
├── manifest.json                  Chrome/Brave/Edge MV3 manifest: permissions, scripts, CSP
├── manifest.firefox.json          Firefox/LibreWolf (128+) MV3 manifest (gecko id & Event Page)
├── README.md                      This document
├── icons/                         Toolbar / store icons (16, 48, 128 px)
├── scripts/
│   ├── build-packages.js          Builds Chrome .zip, Firefox .xpi & unpacked dist/firefox/
│   └── build-lichess-puzzles.js   Rebuilds bundled Lichess puzzles dataset
│
├── src/
│   ├── background/
│   │   └── service-worker.js      Central message router, game storage, tab opening,
│   │                              offscreen document lifecycle, anti-cheat URL checks
│   │
│   ├── content/                   Runs inside chess.com pages
│   │   ├── page-bridge.js         MAIN-world script: reads Chess.com's own JS game objects
│   │   │                          (PGN, FEN, TCN moves, clocks, orientation, game-over state)
│   │   ├── content.js             ISOLATED-world script: game extraction, anti-cheat gate,
│   │   │                          "Game Review" button, Spectator Eval Bar + best-move overlay,
│   │   │                          theme extraction (board/pieces/sounds)
│   │   ├── content.css            Styles for injected hosts (Shadow DOM isolates the rest)
│   │   ├── player-stats.js        Player Stats overlay: recent W/L/D, accuracy, device icon,
│   │   │                          account age warnings, hover tooltip, all-time accuracy loader
│   │   └── player-stats.css       Chess.com-matched styles for Player Stats pills & tooltips
│   │
│   ├── offscreen/                 Hidden extension page that runs Stockfish for spectating
│   │   ├── offscreen.html
│   │   └── offscreen.js
│   │
│   ├── popup/                     Toolbar popup UI
│   │   ├── popup.html / popup.css / popup.js
│   │
│   ├── review/                    Game Review + Analysis application
│   │   ├── review.html / review.css
│   │   ├── js/
│   │   │   ├── chess.js           Full chess rules engine: move generation, SAN/UCI, FEN, PGN
│   │   │   │                      parsing, SEE (static exchange evaluation), tactic detectors
│   │   │   ├── engine-pool.js     Pool of parallel Stockfish WASM workers + UCI parser
│   │   │   ├── engine-worker.js   Small pure-JS fallback engine (used only if WASM fails)
│   │   │   ├── analyzer.js        Two-pass game analysis, move classification, accuracy,
│   │   │   │                      game rating, opening-book horizon, mistake-puzzle extraction
│   │   │   ├── commentary.js      Coach text generator + ECO opening book (~150 lines)
│   │   │   ├── tablebase.js       Lichess 7-piece Syzygy tablebase client
│   │   │   ├── pieces.js          31 board themes, 38 piece sets, Chess.com arrows, badges
│   │   │   ├── sounds.js          7 Chess.com sound themes + move-sound rules
│   │   │   └── review-app.js      UI controller (board, eval bar, tabs, modals, export)
│   │   └── lib/
│   │       └── stockfish-19-lite-single.js / .wasm   Stockfish 19 Lite NNUE (WebAssembly)
│   │
│   └── puzzles/
│       ├── puzzles.html / puzzles.css / puzzles.js
│       └── data/lichess-puzzles.json   4,250 verified Lichess CC0 puzzles, 34 themes
│
├── scripts/                       Developer tools (not needed at runtime)
│   └── build-lichess-puzzles.js   Builds/validates the puzzle dataset
│
└── tests/
    └── verify-extension.js        23 automated test suites (run with Node.js)
```

---

## 4. Architecture Overview

```
 ┌─────────────────────── chess.com tab ───────────────────────┐
 │  page-bridge.js (MAIN world)                                 │
 │     reads Chess.com's internal game state ──CustomEvent──┐   │
 │                                                          ▼   │
 │  content.js (ISOLATED world)                                 │
 │     • anti-cheat gate         • "Game Review" button         │
 │     • game extraction (PGN)   • Spectator Eval Bar + arrow   │
 └──────────────┬─────────────────────────────────▲─────────────┘
                │ chrome.runtime messages          │ SPECTATOR_EVAL_UPDATE
                ▼                                  │
 ┌──────────── service-worker.js (background) ─────┴────────────┐
 │  • validates & stores finished games (chrome.storage.local)   │
 │  • opens review/puzzle tabs next to the active tab            │
 │  • creates/closes the offscreen document (90 s idle timer)    │
 └──────────────┬──────────────────────────────────▲────────────┘
                │ OFFSCREEN_EVAL_FEN                │ OFFSCREEN_EVAL_RESULT
                ▼                                   │
 ┌──────── offscreen.html / offscreen.js ───────────┴───────────┐
 │  1 Stockfish 19 Lite worker + GPU preview for spectating      │
 └───────────────────────────────────────────────────────────────┘

 ┌──────────── review.html (new tab) ────────────────────────────┐
 │ review-app.js ─► analyzer.js ─► engine-pool.js ─► N Stockfish │
 │                      │               └─► gpu-engine.js (WebGPU)│
 │                      ├─► tablebase.js  (≤7 pieces, Lichess)    │
 │                      ├─► Lichess Masters explorer (book depth) │
 │                      └─► commentary.js (coach text, ECO book)  │
 └───────────────────────────────────────────────────────────────┘
```

**Why two content scripts?** Chess.com keeps its game data in page JavaScript objects that an extension's isolated world can't see. `page-bridge.js` runs in the page's MAIN world, reads that data (PGN, TCN-encoded moves, clocks, FEN, board orientation, game-over flags) and sends it to `content.js` through `window` CustomEvents. If that fails, `content.js` falls back to the Chess.com callback API and finally to scraping the move list from the DOM.

**Why an offscreen document?** MV3 service workers can't run long-lived Web Workers. The spectator eval bar needs a persistent Stockfish instance, so the service worker creates a hidden offscreen page (`reasons: ['WORKERS']`) that hosts it. The service worker closes it after 90 seconds without activity. Each streamed result resets that timer, so an unlimited-depth search isn't killed halfway.

---

## 5. How a Game Review Works (Step by Step)

1. **Detection:** when a game ends on Chess.com, `content.js` shows a green **Game Review** button. You can also use the toolbar popup.
2. **Anti-cheat check:** before anything is extracted, `validateGameIsFinished()` confirms the game is over (see [§12](#12-anti-cheat-protections)).
3. **Extraction:** the PGN is built from the best available source in this order: MAIN-world PGN → callback-API PGN → TCN decoding → DOM move list. Chess.com's tenth-of-a-second `moveTimestamps` are converted into `[%clk]` tags so per-move time usage works. Player names, ratings, avatars and your board/piece/sound theme are captured too.
4. **Storage and new tab:** the service worker validates the payload (result must be `1-0`, `0-1` or `½-½`), saves it, prunes old games, and opens `review.html?gameId=…` next to your Chess.com tab.
5. **Parsing:** `chess.js` parses the PGN and replays every move, storing `fenBefore`, `fenAfter`, SAN, UCI and clock data for each ply.
6. **Cache check:** if this exact game was reviewed before, the cached report loads instantly (last 15 reports are kept). Click **↻ Re-run Review** to force a new analysis.
7. **You click "Run Game Review".** Then these run concurrently:
   - **Pass 1:** every position is analysed by the Stockfish worker pool at your chosen depth (default 16) with **MultiPV 3** (top three moves).
   - **GPU pre-scan:** the WebGPU network evaluates every position in one batch. High-complexity positions get +1 search depth.
   - **Tablebase:** positions with ≤ 7 pieces are sent to the Lichess Syzygy tablebase.
   - **Masters book:** a few positions are checked against the Lichess Masters database to find where the game left opening theory.
8. **Pass 2 (verification):** up to 14 "critical" moves (possible brilliants, greats, misses, mistakes, blunders, or moves outside the top three) are re-analysed at depth +2. For each one, Stockfish also runs `go searchmoves <played move>` **from the same position at the same depth**. The played move and the best move are compared under identical conditions, which removes the odd/even-depth "horizon flicker" that causes wrong classifications.
9. **Classification and commentary:** each move gets a classification ([§6](#6-how-moves-are-classified)) and a short coach explanation.
10. **Summary:** accuracy, classification counts, game rating, phase ratings (opening/middlegame/endgame), key moments and the eval graph are generated. Your Blunders, Mistakes and Misses are saved as personal puzzles.

---

## 6. How Moves Are Classified

All evaluations are converted into **Expected Points (EP)**, the chance of winning (draw = ½) from 0 to 1:

```
EP = 1 / (1 + e^(-0.00368208 × centipawns))      (mate = 1.0 or 0.0)
```

The core quantity is **ΔEP**, how much win probability the move threw away compared with the best move, both measured from the same position at the same depth.

| Classification | Rule (simplified) |
|---|---|
| **Book** 📖 | In the opening book (local ECO book or Lichess Masters) and ΔEP ≤ 0.14 |
| **Brilliant** !! | Best (or near-best) move that is a **real sacrifice**, verified by Static Exchange Evaluation: the opponent can legally win ≥ 1.8 pawns of material, yet the position stays good (EP ≥ 0.48). Recaptures and forced check evasions are excluded. |
| **Great** ! | Best move when the 2nd-best move is clearly worse (gap ≥ 0.105 EP), i.e. an "only move". Not a recapture or forced king move. |
| **Best** ★ | Stockfish's top move (or equal to it) |
| **Excellent** 👍 | ΔEP ≤ 0.02 |
| **Good** ✓ | ΔEP ≤ 0.05 |
| **Inaccuracy** ?! | ΔEP ≤ 0.10 |
| **Mistake** ? | ΔEP ≤ 0.23 |
| **Miss** ✕ | Failed to punish the opponent's mistake/blunder when a clearly winning move existed |
| **Blunder** ?? | ΔEP > 0.23, or allowed a forced mate from a playable position |

**Special cases that prevent misleading labels:**

- **Lost positions:** if you're already completely lost (EP < 0.10), stepping into a forced mate is at most a *Mistake*, never a *Blunder*. Small drifts in already-won or already-lost positions are dampened too.
- **Tablebase endgames:** if a move throws away the theoretical result (win → draw, draw → loss), it is graded from the tablebase. If the result is kept, Stockfish still decides between Best / Excellent / Good. Not every move becomes "Best".
- **Equal trades:** the coach subtracts material you just captured before saying a move "loses a piece", so `Bxc6 dxc6` is never described as losing a bishop.
- **Piece values:** Knight = Bishop = 3. An older 3.2/3.3 split caused false "hanging bishop" and false "brilliant" messages.

---

## 7. How Accuracy Is Calculated

**Per-move accuracy** uses the CAPS2-style curve from Lichess/Chess.com, based on win-percentage loss:

```
accuracy = 103.1668 × e^(−0.04354 × winLoss%) − 3.1669      (100 if loss ≤ 0.2 %)
```

**Game accuracy** (`computePlayerGameAccuracy`):

1. Book moves are excluded (memorised theory shouldn't inflate the score).
2. Each move is weighted by how **volatile** the position was (standard deviation of win% in a sliding window, plus that move's own swing). Mistakes in sharp positions count more.
3. Final accuracy = **45 % weighted mean + 55 % harmonic mean**. The harmonic mean punishes individual big errors, which matches how Chess.com's numbers behave.

**Game rating** estimates performance from accuracy relative to the expected accuracy at the player's rating (about 42 rating points per accuracy point).

---

## 8. The Spectator Eval Bar

While you **watch** a game on Chess.com:

- An evaluation bar appears to the left of the board, white/black filled like the classic Chess.com bar, with the score shown on the leading side.
- A **depth chip** above the bar shows the current search depth in **full moves** (`d8`, `d18` = 18 full moves / 36 plies, `d14·∞`, or `d..` while searching).
- Clicking the chip or the bar opens a menu: **d8 · 8m / d12 · 12m / d14 · 14m / d18 · 18m / ∞ Unlimited**, and a **✓ Best Move** toggle.
- **Best Move highlight:** the origin and destination squares of Stockfish's best move for the side to move are highlighted in green, with a Chess.com-style arrow (L-shaped for knight moves). It disappears the instant a move is played and reappears when the new best move is found. The board orientation (flipped/not flipped) is taken into account.
- **Unlimited (∞)** keeps searching up to depth 60 (5-minute safety cap per position) and is cancelled immediately when the position changes.

The bar and overlay sit in Shadow DOM hosts with `pointer-events: none` on the overlay, so they never block clicks on the board and Chess.com's CSS can't break them.

---

## 9. Multi-Worker CPU Stockfish Engine & Eval Bar

**Pure local CPU WebAssembly execution with Stockfish 19 Lite NNUE:**

- **Parallel Workers (`engine-pool.js`):** Spawns up to `8` parallel Stockfish 19 Lite WebAssembly workers (`~75%` of logical CPU cores in Auto mode, `32 MB` hash per worker) for rapid batch reviews without GPU initialization delays.
- **Fast Review Pipeline:**
  1. Stage 0 pre-probes ECO/Masters Opening Book and 7-Piece Syzygy Tablebases before Stockfish Pass 1 so book and tablebase positions run quickly at `Depth 10, MultiPV = 1` (`550ms` cap).
  2. Competitive positions run `MultiPV = 2` (`2500ms` cap), and Pass 2 verifies the top `6` decisive turning points at `+2` plies (up to depth `20`).
- **Synchronized Live Eval Bar:** Uses strict UCI `stop` / `isready` barriers so stepping rapidly through moves or switching FENs mid-search cleanly cancels the previous job without swallowing subsequent search output, renders full `100%` / `0%` bars on checkmate/forced mate, and formats leading scores cleanly without minus signs.

---

## 10. Endgame Tablebase and Opening Book

**7-piece Syzygy tablebase** (`tablebase.js`): for any position with ≤ 7 pieces, the extension asks `tablebase.lichess.ovh` for the mathematically proven result (win / draw / loss, DTZ, DTM) of every legal move. Lichess reports move outcomes from the *opponent's* perspective, and `tablebase.js` inverts them. Results are cached and requests time out after about 2.6 s.

**Opening book:**

- `commentary.js` contains about 150 ECO lines (up to 20+ plies), indexed both by move sequence **and** by position. That catches transpositions (reaching a known position through a different move order).
- `probeMastersBookHorizon()` queries the Lichess Masters database at plies 4, 8, 12, 16, 20, 24 and then binary-searches between them, to find exactly when the game left master-level theory (up to ply 26).
- The first move outside the book gets a **Left Book** marker. The Analysis tab has an **Opening Explorer** with book continuations and Masters statistics.

---

## 11. Free Puzzles

- **Rated:** adaptive puzzle rating (Elo-style, starts at 1200, rating hidden until solved).
- **Mistakes:** puzzles generated from your own Blunders, Mistakes and Misses in reviewed games (up to 300, prioritised by how rarely you've solved them).
- **Themes:** 34 tactical/endgame motifs × 5 difficulty bands.
- **Rush:** 3 min / 5 min / Survival, with difficulty increasing as you go.
- **Live:** Lichess daily puzzle and random online puzzles, falling back to the local bank when offline or rate-limited.
- Other features: two-step hints (piece highlight → arrow), show solution, step through moves after solving, alternative mate-in-1 solutions accepted, promotion picker, right-click arrows/highlights, synced Chess.com board/pieces/sounds.

---

## 12. Anti-Cheat Protections

The extension is designed so it **cannot** help you during your own live games:

**Game Review** only opens if the game is verifiably finished:
- No visible Resign / Abort / Draw buttons, **and**
- One of: game-over modal, Chess.com's own game-over flag, a finished callback-API game, or a terminal result (`1-0`, `0-1`, `½-½`). An unfinished `*` result is rejected.
- The service worker checks this again before saving.

**Spectator Eval Bar and Best Move** only appear if *all* fail-closed conditions hold:
1. The feature toggle is on.
2. The URL is an explicitly allowlisted spectator/broadcast route (`/watch`, `/tv`, `/events`, `/play/online/watch`, or `/game/live/<id>` / `/game/daily/<id>`) — never `/puzzles`, `/play/computer`, `/analysis`, `/home`, or unknown routes (enforced in both `content.js` and `service-worker.js`).
3. No live player controls (`Resign` / `Abort` / `Draw`) are visible and no explicit player flag is set.
4. On ongoing `/game/live/<id>` or `/game/daily/<id>` URLs, both player names are loaded, your logged-in username doesn't match White or Black, AND at least one positive non-player spectator signal holds (logged-in third-party username or explicit Chess.com spectator/watch mode).
5. Chess.com's own eval bar isn't already showing.

If any condition fails, the bar and overlay are removed and the engine is stopped immediately.

---

## 13. Settings Reference

**Popup:**

| Setting | Default | Effect |
|---|---|---|
| Spectator Eval Bar | On | Show eval bar while spectating |
| Eval Bar Best Move | On | Show or hide the Best Move arrow & tooltip move hint |
| Player Stats (W/L/D & Acc) | On | Show recent W/L/D, accuracy, device, and account age pills on Chess.com |
| Stats Period | Last 12 hours | Time window (`6h`, `12h`, `24h`, `3d`, `1w`, `1m`) for inline Player Stats |
| Free Unlimited Puzzles | On | Show the puzzles button / launcher |
| Review Depth | 8 moves | Full-move depth for Game Review (`6`–`18` moves, i.e., `12`–`36` plies). Pass 2 verifies turning points `+4` plies. |
| Eval Bar Depth | 18 moves | Full-move target depth for live/spectator eval (`8`–`18` moves = `16`–`36` plies, or `∞`) |
| CPU Threads | Auto | Number of parallel Stockfish workers |

**Player Stats tooltip → Gear icon:** customize `Show accuracy`, `Show device icon`, `Color highlighting`, `Hide own stats`, `Warn about new accounts`, game modes (`Bullet`/`Blitz`/`Rapid`), `W/L/D` vs `W/D/L`, period, pill style (`Pill`/`Box`/`Outline`/`Text`), and size (`S`/`M`/`L`/`XL`). Saved in `chrome.storage.local` under `playerStatsSettings`.

**Review page → Settings (gear icon):** engine depth, MultiPV, max time per move, worker count, eval-bar depth, best-move arrow, sounds, auto-open after finishing (off by default), board/piece/sound themes.

All settings are stored in `chrome.storage.local` under `reviewSettings`.

---

## 14. Privacy and Network Access

- **All engine analysis runs locally.** No game is uploaded to any analysis server.
- The only external requests:

| Host | Purpose | Data sent |
|---|---|---|
| `chess.com` / `chesscomfiles.com` | Callback API for the current game, public/archive player stats, board/piece images, sounds | Game ID / player username |
| `tablebase.lichess.ovh` | Endgame tablebase (≤ 7 pieces only) | FEN of the position |
| `explorer.lichess.ovh` | Masters opening book / explorer | FEN of opening positions |
| `lichess.org` | Live daily/online puzzles (only when you use them) | Nothing personal |

- No analytics, no tracking, no accounts. Data stays in your browser's extension storage (`unlimitedStorage`): recent games, cached reports, puzzle stats, settings.

**Permissions used:** `storage`, `unlimitedStorage`, `tabs` (open review tabs next to the current one), `scripting` (re-inject content scripts after an update), `offscreen` (Stockfish for spectating).

---

## 15. Developer Notes

**Running the tests** (needs Node.js 18+):

```bash
node tests/verify-extension.js
```

The 23 suites cover anti-cheat gates, PGN/TCN extraction, theme parsing, the chess rules engine, the real Stockfish WASM (including rapid `stop()` → `analyze()` synchronization), UCI parsing, arrow geometry, classification and accuracy maths, SEE and trade handling, tablebase normalisation, the spectator overlay, Player Stats calculations/settings, the opening-book horizon, puzzle dataset integrity, and HTML↔JS DOM-ID consistency.

**Syntax-check all files:**

```powershell
Get-ChildItem src,scripts,tests -Recurse -Filter *.js | ? Name -notlike 'stockfish-*' | % { node --check $_.FullName }
```

**Rebuilding data:**
- `node scripts/build-lichess-puzzles.js`: rebuilds and validates `lichess-puzzles.json`.

**Module pattern:** all core files under `src/review/js/` are UMD modules (`module.exports` in Node, `window.X` in the browser), so the same code runs in the extension and in the tests.

**Important conventions:**
- All engine scores are normalised to **White's perspective** (`+` = White better).
- Pages are always opened with `chrome.tabs.create` in the current window. A test enforces that no separate popup windows are ever created.

---

## 16. Known Limitations

- **Not identical to Chess.com.** Chess.com runs full Stockfish on its servers at higher depth and uses a proprietary classification model. This extension uses Stockfish 19 **Lite** in WebAssembly and openly documented, calibrated formulas. Results are usually close (typically within a few accuracy points), but individual move labels can differ, especially Brilliant/Great and borderline Excellent/Good.
- Higher depths are slow on weak CPUs (Stockfish WASM is single-threaded per worker).
- Tablebase, Masters book and live puzzles need an internet connection. Without one, the extension falls back to local data.
- If Chess.com changes its page structure, game extraction or the eval-bar placement may need updates.
- The extension's DOM detection relies on Chess.com class names and can occasionally misjudge unusual pages. The anti-cheat gate errs on the side of **not** showing anything.

---

## 17. Credits and Licenses

- **Chess.com Local Game Review** ([GPL-3.0](LICENSE)): © 2026 [c1yq](https://github.com/c1yq).
- **Stockfish 19** (GPL-3.0): the Stockfish team. WebAssembly build: Stockfish.js / nmrugg.
- **Lichess puzzle database** (CC0), **Lichess Syzygy tablebase and Opening Explorer APIs**: lichess.org.
- Board, piece and sound assets are loaded from Chess.com's CDN to match your own Chess.com theme. They're the property of Chess.com and aren't redistributed in this package.
- This is an unofficial project, not affiliated with or endorsed by Chess.com.
