/**
 * Streams Lichess's official Creative Commons CC0 Open Puzzle Database
 * (https://database.lichess.org/lichess_db_puzzle.csv.zst) via Node's built-in
 * zlib.createZstdDecompress(), curates ~4,250 high-popularity puzzles stratified
 * across 5 rating tiers (600-2800+) and 34 tactical/strategic/endgame themes,
 * validates every single FEN + UCI move line through ChessCore.ChessGame,
 * and aborts the download stream cleanly as soon as all buckets are filled.
 */

const fs = require('fs');
const https = require('https');
const path = require('path');
const readline = require('readline');
const { Transform } = require('stream');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const ChessCore = require(path.join(ROOT, 'src/review/js/chess.js'));

const LICHESS_PUZZLE_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const OUTPUT_PATH = path.join(ROOT, 'src/puzzles/data/lichess-puzzles.json');

const CURATED_THEMES = [
  'mateIn1',
  'mateIn2',
  'mateIn3',
  'mateIn4',
  'fork',
  'pin',
  'skewer',
  'discoveredAttack',
  'sacrifice',
  'deflection',
  'attraction',
  'backRankMate',
  'smotheredMate',
  'hangingPiece',
  'trappedPiece',
  'promotion',
  'underPromotion',
  'zugzwang',
  'quietMove',
  'defensiveMove',
  'intermezzo',
  'interference',
  'xRayAttack',
  'doubleCheck',
  'clearance',
  'exposedKing',
  'pawnEndgame',
  'rookEndgame',
  'bishopEndgame',
  'knightEndgame',
  'queenEndgame',
  'opening',
  'middlegame',
  'endgame'
];

const THEME_TO_INDEX = new Map(CURATED_THEMES.map((t, i) => [t, i]));

const RATING_BANDS = [
  { name: 'beginner', min: 400, max: 999, quota: 850, items: [] },
  { name: 'intermediate', min: 1000, max: 1399, quota: 950, items: [] },
  { name: 'club', min: 1400, max: 1799, quota: 950, items: [] },
  { name: 'advanced', min: 1800, max: 2199, quota: 850, items: [] },
  { name: 'master', min: 2200, max: 3200, quota: 650, items: [] }
];

function validatePuzzleWithEngine(fen, movesStr) {
  const moves = movesStr.trim().split(/\s+/);
  if (moves.length < 2 || moves.length > 12 || moves.length % 2 !== 0) return false;
  try {
    const game = new ChessCore.ChessGame(fen);
    for (const uci of moves) {
      const res = game.move(uci);
      if (!res) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function downloadAndCurate() {
  return new Promise((resolve, reject) => {
    const themeCounts = new Array(CURATED_THEMES.length).fill(0);
    const seenIds = new Set();
    let scannedRows = 0;
    let totalCollected = 0;
    const totalTarget = RATING_BANDS.reduce((s, b) => s + b.quota, 0);
    let finished = false;

    console.log(`Connecting to ${LICHESS_PUZZLE_URL} ...`);

    const req = https.get(
      LICHESS_PUZZLE_URL,
      {
        headers: {
          'User-Agent': 'ChessComLocalReview-PuzzleBuilder/1.6 (CC0-Offline-Pack)'
        }
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          reject(new Error(`Unexpected redirect to ${res.headers.location}`));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }

        // Lichess prepends a 12-byte Zstandard skippable metadata frame (0x184D2A50..5F) before the 0xFD2FB528 data frame
        let headerChecked = false;
        let headerBuf = Buffer.alloc(0);
        const stripSkippable = new Transform({
          transform(chunk, _enc, cb) {
            if (headerChecked) {
              cb(null, chunk);
              return;
            }
            headerBuf = Buffer.concat([headerBuf, chunk]);
            while (headerBuf.length >= 8 && (headerBuf.readUInt32LE(0) & 0xfffffff0) === 0x184d2a50) {
              const frameLen = 8 + headerBuf.readUInt32LE(4);
              if (headerBuf.length < frameLen) {
                cb();
                return;
              }
              headerBuf = headerBuf.subarray(frameLen);
            }
            if (headerBuf.length < 4) {
              cb();
              return;
            }
            headerChecked = true;
            const forward = headerBuf;
            headerBuf = Buffer.alloc(0);
            cb(null, forward);
          }
        });

        const zstd = zlib.createZstdDecompress();
        const rl = readline.createInterface({
          input: res.pipe(stripSkippable).pipe(zstd),
          crlfDelay: Infinity
        });

        const finishStream = () => {
          if (finished) return;
          finished = true;
          rl.close();
          zstd.removeAllListeners('error');
          zstd.on('error', () => {});
          res.removeAllListeners('error');
          res.on('error', () => {});
          try { stripSkippable.destroy(); } catch {}
          try { zstd.destroy(); } catch {}
          try { res.destroy(); } catch {}
          try { req.destroy(); } catch {}
          resolve({ scannedRows, themeCounts });
        };

        rl.on('line', (line) => {
          if (finished || !line) return;
          if (scannedRows === 0 && line.startsWith('PuzzleId,')) return;
          scannedRows++;

          // CSV columns: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,...
          const cols = line.split(',');
          if (cols.length < 8) return;

          const id = cols[0];
          if (!id || seenIds.has(id)) return;

          const rating = parseInt(cols[3], 10);
          const rd = parseInt(cols[4], 10);
          const popularity = parseInt(cols[5], 10);
          const nbPlays = parseInt(cols[6], 10);

          if (isNaN(rating) || rd > 90 || popularity < 85 || nbPlays < 200) return;

          const band = RATING_BANDS.find((b) => rating >= b.min && rating <= b.max);
          if (!band) return;

          const rawThemes = cols[7].trim().split(/\s+/);
          const matchedIndices = [];
          let hasUnderfilledTheme = false;
          for (const t of rawThemes) {
            const idx = THEME_TO_INDEX.get(t);
            if (idx !== undefined) {
              matchedIndices.push(idx);
              if (themeCounts[idx] < 45) {
                hasUnderfilledTheme = true;
              }
            }
          }
          if (matchedIndices.length === 0) return;

          // If band is near capacity (>82%), reserve remaining slots for rare/underfilled themes until scannedRows > 180k
          const bandFillRatio = band.items.length / band.quota;
          if (band.items.length >= band.quota) {
            return;
          }
          if (bandFillRatio >= 0.82 && !hasUnderfilledTheme && scannedRows < 120000) {
            return;
          }

          const fen = cols[1];
          const moves = cols[2];
          if (!validatePuzzleWithEngine(fen, moves)) return;

          seenIds.add(id);
          band.items.push([id, fen, moves, rating, matchedIndices]);
          totalCollected++;
          for (const idx of matchedIndices) {
            themeCounts[idx]++;
          }

          if (totalCollected % 1000 === 0) {
            console.log(`  Collected ${totalCollected}/${totalTarget} verified puzzles (scanned ${scannedRows} rows)...`);
          }

          const allBandsFull = RATING_BANDS.every((b) => b.items.length >= b.quota);
          if (allBandsFull || scannedRows >= 350000) {
            finishStream();
          }
        });

        rl.on('close', () => {
          if (!finished) {
            finished = true;
            resolve({ scannedRows, themeCounts });
          }
        });

        zstd.on('error', (err) => {
          if (!finished) reject(err);
        });
        res.on('error', (err) => {
          if (!finished) reject(err);
        });
      }
    );

    req.on('error', (err) => {
      if (!finished) reject(err);
    });
  });
}

(async () => {
  const t0 = Date.now();
  const { scannedRows, themeCounts } = await downloadAndCurate();

  const allPuzzles = [];
  for (const b of RATING_BANDS) {
    console.log(`  Band ${b.name} (${b.min}-${b.max}): ${b.items.length} puzzles`);
    allPuzzles.push(...b.items);
  }

  // Deterministic shuffle so default sequence mixes ratings/themes cleanly
  let seed = 20261123;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = allPuzzles.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = allPuzzles[i];
    allPuzzles[i] = allPuzzles[j];
    allPuzzles[j] = tmp;
  }

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  const payload = {
    source: 'Lichess Open Puzzle Database (https://database.lichess.org - Creative Commons CC0)',
    count: allPuzzles.length,
    themes: CURATED_THEMES,
    puzzles: allPuzzles
  };
  const jsonStr = JSON.stringify(payload);
  fs.writeFileSync(OUTPUT_PATH, jsonStr, 'utf8');

  const populatedThemes = CURATED_THEMES.filter((_, i) => themeCounts[i] > 0);
  console.log(
    `Saved ${allPuzzles.length} verified Lichess CC0 puzzles (${(Buffer.byteLength(jsonStr) / 1024).toFixed(1)} KB) across ${populatedThemes.length}/${CURATED_THEMES.length} themes in ${((Date.now() - t0) / 1000).toFixed(1)}s (scanned ${scannedRows} rows).`
  );
})();
