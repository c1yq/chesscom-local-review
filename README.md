# Chess.com Local Game Review

[![Version](https://img.shields.io/badge/version-v2.6.1-81b64c?style=flat-square)](https://github.com/c1yq/chesscom-local-review/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-3b82f6?style=flat-square)](#installation)
[![Browsers](https://img.shields.io/badge/Chrome%20%7C%20Brave%20%7C%20Edge%20%7C%20Firefox%20%7C%20LibreWolf-262421?style=flat-square)](#installation)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue?style=flat-square)](LICENSE)

A local, privacy-first browser extension for **Chess.com** powered by **Stockfish 19 Lite (WebAssembly)**. Get Chess.com-style Game Reviews, live Spectator analysis, Player Stats, five night board themes, and 4,250 offline Lichess puzzles — computed **100% locally on your CPU**.

---

## Features

| Feature | Description |
|---|---|
| **Local Game Review** | Accuracy (CAPS2/WDL-blended), move classifications (*Brilliant* → *Blunder*), coach explanations, eval & clock graphs, estimated rating, key moments, **Play vs Stockfish** from any position, and **one-click Lichess export**. |
| **Recent Library & Insights** | Saves up to 30 reviewed games locally with search/outcome filters, an **Accuracy Trend sparkline**, and an **Openings Breakdown** (W/L/D & lowest average accuracy first). |
| **Spectator Eval Bar** | Live local Stockfish bar when watching other players' games, with configurable depth (`d8` → `∞`), best-move arrow, **Why this move?** explanation card (idea, plan, clickable PV line), **Blunder / Big Swing alerts** (`??` / `?!`), and one-click **Copy FEN / PGN**. |
| **Auto-Watch Next Game** | Automatically follows the player you're spectating into their next live game via Chess.com's presence feed, with a quick player switcher pill. |
| **Player Stats Overlay** | Live W/L/D record, win/loss streaks, Head-to-Head (`H2H`), White/Black score split, recent form dots, rating sparkline, device icon, account age warning, and fast **last-10% All-Time Avg. accuracy** for players with >1,000 games. |
| **Night board** | Choose Lunar, Grove, Iris, Copper or Slate. Preview the board, adjust square brightness from 75% to 120% and keep your usual pieces or use the shaded set. On Chess.com the site layout and page colors stay unchanged. |
| **Time pressure** | After reviewing a game with clock data, open Time pressure. Pick 10, 30 or 60 seconds to see mistakes, misses and blunders for each side and jump to a move. The report uses the player's previous recorded clock, skipping decisions without that reading. |
| **Free Unlimited Puzzles** | 4,250 bundled Lichess CC0 puzzles, Rated mode, Theme & Rating filters, Puzzle Rush, Live Lichess Daily puzzle, **View Best Move**, and drills built from your own mistakes. |
| **Modular Toggles** | Turn off **Free Game Analysis**, **Free Unlimited Puzzles**, **Spectator Eval Bar**, **Player Stats**, or any individual feature cleanly from the popup. |

---

### Night board settings

Click a palette in the popup to turn it on. The selection syncs locally with Review Studio and Puzzles. You can also use Settings > Interface > Save in Review Studio, or the board settings in Puzzles. Toggle the night board off to restore your usual theme. Reset restores Lunar at 100% with shaded pieces. The shaded set uses scalable vector artwork. Turn off **Keep my pieces** to see it. Run `node scripts/build-night-preview.js` and open `night-board-preview-v2.6.1.html` to inspect all five palettes in Close-up view.

## Installation

### Chrome / Brave / Edge
1. Download `chesscom-local-review-v2.6.1.zip` from the [**Latest Release**](https://github.com/c1yq/chesscom-local-review/releases/latest) and extract it to a permanent folder.
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder (containing `manifest.json`).
4. Refresh any open Chess.com tabs.

### Firefox / LibreWolf (128+)
1. Download `chesscom-local-review-v2.6.1-firefox.xpi` from the [**Latest Release**](https://github.com/c1yq/chesscom-local-review/releases/latest).
2. **Temporary install:** Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on...** → select the `.xpi` (or `dist/firefox/manifest.json` from a local build).
3. **Permanent install (LibreWolf / Firefox ESR / Dev Edition):** Set `xpinstall.signatures.required` to `false` in `about:config`, then go to `about:addons` → ⚙ → **Install Add-on From File...** → select the `.xpi`.
4. Click the extension icon and press **Grant Site Access** if prompted, then refresh Chess.com.

---

## Keyboard Shortcuts

### Chess.com Pages
| Key | Action |
|---|---|
| `Alt+D` | Toggle Dark Board & Pieces |

### Game Review Studio
| Key | Action |
|---|---|
| `←` / `→` | Step back / forward one move |
| `Home` / `End` | Jump to start / end of game |
| `Space` | Toggle auto-play |
| `A` | Switch between Review and Analysis tabs |
| `1` / `2` / `3` | Play top 1–3 Stockfish lines (Analysis tab) |
| `K` | Jump to next key moment |
| `R` / `B` | Retry mistake / Show best move during retry |
| `P` | Play vs Stockfish from current position |
| `F` / `M` | Flip board / Toggle sound |
| `Esc` | Exit modal, variation, retry, or Play vs Stockfish |

### Free Puzzles Studio
| Key | Action |
|---|---|
| `H` / `B` | Show hint / Show best move |
| `R` / `S` | Retry failed move / Play out solution |
| `Enter` / `Space` / `N` | Next puzzle (after solving) |
| `←` / `→` / `Home` / `End` | Step through solved puzzle moves |
| `F` / `M` | Flip board / Toggle sound |

---

## Fair Play & Privacy

- **Strict anti-cheat gate:** Live engine analysis is **blocked** on your own active games, puzzles, and computer games. Game Review only unlocks after a game has ended; Spectator Eval Bar only activates when spectating other players.
- **100% local engine:** Stockfish 19 Lite runs locally in WebAssembly workers inside your browser. No telemetry, no analytics, and no third-party tracking.
- **Network calls:** Only talks to `chess.com` (to read your finished games / player stats), `lichess.org` (optional Lichess export & Daily puzzle), `explorer.lichess.ovh` (opening book), and `tablebase.lichess.ovh` (7-piece endgame tablebase).

---

## Development & Building

Requires Node.js 18+.

```bash
# Build Chrome .zip, Firefox .xpi, and unpacked dist/firefox/
node scripts/build-packages.js

# Run the full verification suite (includes real Stockfish WASM tests)
node tests/verify-extension.js
```

---

## Credits & License

- **Engine:** [Stockfish 19 Lite (WASM)](https://stockfishchess.org/) — GPL-3.0
- **Puzzles & Endgame/Opening APIs:** [Lichess](https://lichess.org/) (CC0 puzzle dataset, Opening Explorer, 7-piece Syzygy Tablebase)
- **License:** [GNU General Public License v3.0](LICENSE)
