<p align="center">
  <img src="icons/icon128.png" width="72" alt="">
</p>
<h1 align="center">Chess.com Local Game Review</h1>
<p align="center">
  Review finished games with Stockfish 19 Lite running on your own CPU.<br>
  Retry a mistake, save a position, or practice it later as a puzzle.
</p>
<p align="center">
  <a href="https://github.com/c1yq/chesscom-local-review/releases/tag/v2.9.3"><img alt="Release v2.9.3" src="https://img.shields.io/badge/release-v2.9.3-81b64c?style=flat-square"></a>
  <a href="#installation"><img alt="Chrome, Brave and Edge" src="https://img.shields.io/badge/Chrome%20%C2%B7%20Brave%20%C2%B7%20Edge-MV3-407abb?style=flat-square"></a>
  <a href="#installation"><img alt="Firefox and LibreWolf 128+" src="https://img.shields.io/badge/Firefox%20%C2%B7%20LibreWolf-128%2B-c66935?style=flat-square"></a>
  <a href="LICENSE"><img alt="GNU GPL v3" src="https://img.shields.io/badge/license-GPLv3-555?style=flat-square"></a>
</p>
<p align="center">
  <strong><a href="https://github.com/c1yq/chesscom-local-review/releases/download/v2.9.3/chesscom-local-review-v2.9.3.zip">Download Chrome ZIP</a></strong>
  &nbsp; · &nbsp;
  <strong><a href="https://github.com/c1yq/chesscom-local-review/releases/download/v2.9.3/chesscom-local-review-v2.9.3-firefox.xpi">Download Firefox XPI (unsigned)</a></strong>
  &nbsp; · &nbsp;
  <a href="CHANGELOG.md">What's new</a>
</p>

![Review Studio showing the move Qb3, a move explanation and the evaluation graph in the Grove theme](docs/screenshots/review.png)

*Review Studio with a sample game. Press **K** to jump to the next key move or **P** to play out the position against Stockfish.*

## Installation

Choose the browser package below. GitHub’s automatic **Source code** downloads are for development. The [release checksums](https://github.com/c1yq/chesscom-local-review/releases/download/v2.9.3/SHA256SUMS.txt) cover both browser packages.

### Chrome, Brave and Edge

1. Download the [Chrome ZIP](https://github.com/c1yq/chesscom-local-review/releases/download/v2.9.3/chesscom-local-review-v2.9.3.zip) and extract it to a folder you can keep. The folder should contain `manifest.json`, `icons` and `src`.
2. Open `chrome://extensions`, `brave://extensions` or `edge://extensions` and enable **Developer mode**.
3. Select **Load unpacked**, choose the extracted folder and pin the green knight to the toolbar.
4. Refresh any open Chess.com tabs.

**Updating an existing installation?** Extract the new ZIP over the same folder, click **Reload** on the extension card and refresh Chess.com. Keeping the same folder preserves the unpacked extension's identity.

### Firefox and LibreWolf 128+

The [Firefox XPI](https://github.com/c1yq/chesscom-local-review/releases/download/v2.9.3/chesscom-local-review-v2.9.3-firefox.xpi) is an **unsigned testing build**. Standard Firefox requires [Mozilla signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/) for permanent installation.

1. Save the XPI to disk. If Firefox tries to install it immediately, right-click the download link and choose **Save Link As**.
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and select the XPI. For a local build, select `dist/firefox/manifest.json`.
3. Open the extension, choose **Grant Site Access** if prompted and refresh Chess.com.

[Temporary installations](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) last until Firefox restarts. Repeat step 2 after a restart.

## Review your first game

<img src="docs/screenshots/toolbar.png" align="right" width="252" alt="The toolbar with Game Review, Copy PGN, the recap icon and Night Board controls">

1. Open a **finished** game from your Chess.com archive. Click the knight and check that the result and both players appear.
2. Choose **Game Review**. In the studio, select **Run Game Review** if prompted. Stockfish analyzes the game on your computer.
3. Select **Start Review** to step through the moves. Use **Retry** to try another move, or **Show Moves** to see a suggested line.
4. Return to the toolbar and choose **Save position** to add a note. **Notebook** holds up to 100 positions searchable by player, move or note.

**Already use Chess.com's review?** In **Tools & Engine**, turn off **Free Game Analysis** or **Free Unlimited Puzzles** independently. You can still save positions, copy PGN and download a recap.

<br clear="right">

## Explore the tools

| Tool | What you can do |
| --- | --- |
| **Review Studio** | Compare accuracy estimates, inspect the evaluation graph and try alternate moves. With clock data, filter mistakes made under 10, 30 or 60 seconds. |
| **Recent games** | Revisit up to 30 reviews, follow your accuracy trend and compare results by opening. |
| **Puzzles** | Practice with 4,250 bundled Lichess puzzles, filter by theme and rating, play Puzzle Rush or revisit your own mistakes. |
| **Night Board** | Choose Lunar, Grove, Iris, Copper or Slate. Set square and highlight colors, brightness, coordinates and shadows. Keep your Chess.com pieces or use the shaded vector set. |
| **Player Stats** | Check recent results, streaks, head-to-head scores and rating trends. |
| **Game recap** | Click the image icon beside **Copy PGN** to save a 1440 × 864 PNG of the final position. This works before analysis. Check the names and ratings before sharing. |

<details>
<summary><strong>See a sample game recap</strong></summary>

![Example PNG showing a checkmate on move 17, the final board and the two players](docs/screenshots/recap.png)

</details>

## Watch up to four games

Open a few Chess.com games **as a spectator** in the same browser window. Leave those tabs open and choose **Multi-board** from the toolbar. Select up to four games under **Open games**. The room mirrors the boards every few seconds and highlights a move when it can verify the transition.

![Four example spectator boards, favorite players and open games in the watch room](docs/screenshots/watch-room.png)

- **Favorites & alerts** lets you follow up to eight usernames. Turn on **Notify me about live games** to request desktop notifications. Checks run about once a minute while the browser is running, so short games can be missed.
- **Spectating** controls the optional evaluation bar, best-move arrow, explanations and swing alerts on eligible Chess.com spectator pages. Auto-Watch can follow a player into the next game.
- **Missing a board?** Revisit the source tab and refresh the watch room. A suspended tab or an unverified spectator position can keep a board from appearing.

## Fair play and privacy

Game Review requires a finished game. The extension blocks spectator analysis during your own active games, Chess.com puzzles and computer play. The watch room mirrors positions without running an engine. The accuracy estimates and move labels come from this extension and may differ from Chess.com's results.

| Data | Where it goes |
| --- | --- |
| Games, settings, notes and favorites | Stored in the browser's local extension storage. Stockfish runs locally in WebAssembly. |
| Game and player details | Chess.com provides game data, player statistics and live presence. The watch room checks favorites while visible. Opting into alerts enables background checks. Board and piece assets can come from Chess.com and its asset servers. |
| Positions and puzzles | Opening Explorer and endgame tablebase requests send a position in FEN format to Lichess services. Online puzzles also use Lichess. |
| PGN export | Choosing **Open in Lichess** sends your game to Lichess. **Copy PGN** and the PNG recap work locally. |

The extension uses tab access to find open games and scripting access to connect to Chess.com pages. Notifications are optional. No analytics or telemetry are included.

<details>
<summary><strong>Keyboard shortcuts</strong></summary>

| Where | Keys | Action |
| --- | --- | --- |
| Chess.com | `Alt+D` | Toggle Night Board when the browser passes the shortcut to the page |
| Review | `←` / `→`, `Home` / `End` | Step through moves or jump to either end |
| Review | `Space`, `K`, `A` | Toggle playback, jump to a key move or switch to Analysis |
| Review | `1` / `2` / `3` | Play an engine line in Analysis |
| Review | `R`, `B`, `P` | Retry a move, reveal the retry solution or play Stockfish |
| Review | `Esc`, `?` | Exit the current mode or show shortcut help |
| Puzzles | `H`, `B`, `R`, `S` | Hint, best move, retry or play the solution |
| Puzzles | `N`, `Enter` or `Space` | Next puzzle after solving |
| Both studios | `F`, `M` | Flip the board or toggle sound |

</details>

## Build and test

Use Node.js 18 or later. Packaging uses PowerShell on Windows and `zip` on macOS or Linux. Run these commands from the repository root.

```sh
node scripts/build-packages.js
node tests/verify-extension.js
```

The build produces a Chromium ZIP and an unsigned Firefox XPI in the project root, plus unpacked builds in `dist/chrome/` and `dist/firefox/`. The suite exercises both packaged backgrounds and the bundled Stockfish engine.

For optional browser tests, install Playwright locally, set `BROWSER_EXE` to a Brave or Chromium executable and run `node tests/verify-toolbar.js` and `node tests/verify-watch.js`. The tests use temporary browser profiles and simulated Chess.com games.

### Release checks

Run `node scripts/release.js` to rebuild both packages, run the verification suite and publisher tests, and write `dist/SHA256SUMS.txt`. This command runs offline. The [v2.9.3 release notes](docs/release-v2.9.3.md) describe the two downloads and the changes since the previous release.

## Credits and license

[GNU GPL v3](LICENSE) · [Stockfish.js 19 Lite](https://github.com/nmrugg/stockfish.js) · [Stockfish](https://stockfishchess.org/) · [Lichess CC0 puzzle database](https://database.lichess.org/#puzzles)

This is an independent community project. It is not affiliated with Chess.com or Lichess.
