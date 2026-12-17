## Local Game Review v2.9.3

This update keeps your preferences in sync across tabs, fixes delayed Auto-Watch redirects and improves draw detection when playing Stockfish.

### Downloads

| Browser | File | Installation |
| --- | --- | --- |
| Chrome, Brave, Edge | `chesscom-local-review-v2.9.3.zip` | Extract the ZIP and use **Load unpacked**. |
| Firefox, LibreWolf 128+ | `chesscom-local-review-v2.9.3-firefox.xpi` | Unsigned testing build. Use **Load Temporary Add-on** in `about:debugging`. |
| Both | `SHA256SUMS.txt` | SHA-256 checksums for both packages. |

[Installation and update instructions](https://github.com/c1yq/chesscom-local-review/blob/v2.9.3/README.md#installation) · [Full changelog](https://github.com/c1yq/chesscom-local-review/blob/v2.9.3/CHANGELOG.md)

### Fixes

- Muting an older Review Studio tab no longer re-enables features you disabled in the popup. Studio and Puzzles share sound settings, and saved thread counts and depths stay selected.
- Auto-Watch ignores a delayed response after you cancel, change players or leave the game. It shares the live-game filters used by favorite alerts.
- Play vs Stockfish counts repeated positions correctly after a double pawn move. En passant requires a capturable pawn. Promoted bishops on a single square color now count toward insufficient material.

### Coming from v2.6.1?

Try **Save position** on a finished game to start a notebook, or use the image icon beside **Copy PGN** for a local PNG recap. The toolbar also opens **Multi-board** and **Favorites & alerts**. Desktop alerts are opt-in.
