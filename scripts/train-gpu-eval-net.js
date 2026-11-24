/**
 * Distills Stockfish 19 Lite NNUE (UCI_ShowWDL) evaluations across diverse opening,
 * middlegame, endgame, and tactical positions into a compact 3-layer Neural Network
 * (`784 -> 128 -> 32 -> 4`: [Win, Draw, Loss logits + Tactical Complexity])
 * for real-time WebGPU WGSL Compute Shader execution (`src/review/js/gpu-engine.js`).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ChessCore = require(path.join(ROOT, 'src/review/js/chess.js'));
const EnginePoolModule = require(path.join(ROOT, 'src/review/js/engine-pool.js'));
const Commentary = require(path.join(ROOT, 'src/review/js/commentary.js'));
const sfFactory = require(path.join(ROOT, 'src/review/lib/stockfish-19-lite-single.js'));

const INPUT_DIM = 784; // 12*64 = 768 STM-normalized piece planes + 16 global/king-safety/mobility features
const H1_DIM = 128;
const H2_DIM = 32;
const OUT_DIM = 4; // [winLogit, drawLogit, lossLogit, complexityLogit]

const PIECE_ORDER = ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'];

/**
 * Encodes a FEN from White's perspective into a 784-element Float32 feature vector.
 * (Matches the exact feature extractor in `src/review/js/gpu-engine.js`.)
 */
function encodePositionFeatures(fen, outArr, offset = 0) {
  outArr.fill(0, offset, offset + INPUT_DIM);
  const game = new ChessCore.ChessGame(fen);

  let whiteMat = 0;
  let blackMat = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  let nonPawnMat = 0;
  const matVals = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  for (let sq = 0; sq < 64; sq++) {
    const ch = game.board[sq];
    if (!ch) continue;
    const plane = PIECE_ORDER.indexOf(ch);
    if (plane >= 0) {
      outArr[offset + plane * 64 + sq] = 1.0;
    }
    const lower = ch.toLowerCase();
    const v = matVals[lower] || 0;
    if (ch === ch.toUpperCase()) {
      whiteMat += v;
      if (lower === 'b') whiteBishops++;
    } else {
      blackMat += v;
      if (lower === 'b') blackBishops++;
    }
    if (lower !== 'p' && lower !== 'k') nonPawnMat += v;
  }

  const base = offset + 768;
  // 0: side to move (+1 White, -1 Black)
  outArr[base + 0] = game.turn === 'w' ? 1.0 : -1.0;
  // 1..4: castling rights
  outArr[base + 1] = game.castling.K ? 1.0 : 0.0;
  outArr[base + 2] = game.castling.Q ? 1.0 : 0.0;
  outArr[base + 3] = game.castling.k ? 1.0 : 0.0;
  outArr[base + 4] = game.castling.q ? 1.0 : 0.0;
  // 5: normalized material balance (White - Black) / 15
  outArr[base + 5] = Math.max(-1.5, Math.min(1.5, (whiteMat - blackMat) / 15.0));
  // 6: game phase [0 = endgame, 1 = opening]
  outArr[base + 6] = Math.min(1.0, nonPawnMat / 62.0);
  // 7..8: bishop pair bonuses
  outArr[base + 7] = whiteBishops >= 2 ? 1.0 : 0.0;
  outArr[base + 8] = blackBishops >= 2 ? 1.0 : 0.0;
  // 9..10: in-check flags
  outArr[base + 9] = game.inCheck('w') ? 1.0 : 0.0;
  outArr[base + 10] = game.inCheck('b') ? 1.0 : 0.0;
  // 11..12: passed pawn counts normalized
  outArr[base + 11] = Math.min(1.0, game.getPassedPawns('w').length / 3.0);
  outArr[base + 12] = Math.min(1.0, game.getPassedPawns('b').length / 3.0);
  // 13..14: hanging material exposure normalized
  const wHang = game.getHangingPieces('w');
  const bHang = game.getHangingPieces('b');
  outArr[base + 13] = Math.min(1.0, wHang.reduce((s, h) => s + (h.value || 0), 0) / 900.0);
  outArr[base + 14] = Math.min(1.0, bHang.reduce((s, h) => s + (h.value || 0), 0) / 900.0);
  // 15: total material scale
  outArr[base + 15] = Math.min(1.0, (whiteMat + blackMat) / 78.0);
}

function collectDatasetFens(targetCount = 1600) {
  const fens = new Set();
  fens.add(ChessCore.START_FEN);

  // 1. Opening book prefixes & variations
  for (const [seq] of Commentary.OPENING_BOOK) {
    const g = new ChessCore.ChessGame();
    for (const san of seq.split(' ')) {
      if (!g.move(san)) break;
      fens.add(g.getFen());
    }
  }

  // 2. Diverse middlegame, endgame & tactical positions from verified Lichess CC0 bank
  const bankPath = path.join(ROOT, 'src/puzzles/data/lichess-puzzles.json');
  const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
  const puzzles = bank.puzzles || [];
  const step = Math.max(1, Math.floor(puzzles.length / 1800));
  for (let i = 0; i < puzzles.length && fens.size < targetCount; i += step) {
    const [, startFen, movesStr] = puzzles[i];
    const g = new ChessCore.ChessGame(startFen);
    fens.add(startFen);
    const moves = movesStr.split(' ');
    for (let k = 0; k < Math.min(3, moves.length); k++) {
      const mv = g.move(moves[k]);
      if (!mv) break;
      fens.add(mv.fenAfter);
      // Also sample a quiet/non-best legal branch so balanced & losing positions are equally represented
      const legals = g.legalMoves();
      if (legals.length > 3) {
        const alt = g.clone();
        const altMv = alt.move(legals[(i + k) % legals.length].uci || `${ChessCore.sqToAlgebraic(legals[0].from)}${ChessCore.sqToAlgebraic(legals[0].to)}`);
        if (altMv && !altMv.isCheckmate) fens.add(altMv.fenAfter);
      }
    }
  }

  return Array.from(fens).slice(0, targetCount);
}

async function labelFensWithStockfish(fens) {
  const keepAlive = setInterval(() => {}, 1000);
  const sf = sfFactory();
  await new Promise((resolve) => {
    sf.listener = (line) => {
      if (line === 'readyok') {
        setImmediate(resolve);
      }
    };
    sf.processCommand('uci');
    sf.processCommand('setoption name UCI_ShowWDL value true');
    sf.processCommand('setoption name MultiPV value 2');
    sf.processCommand('setoption name Hash value 32');
    sf.processCommand('isready');
  });

  const samples = [];
  for (let i = 0; i < fens.length; i++) {
    const fen = fens[i];
    const g = new ChessCore.ChessGame(fen);
    if (g.legalMoves().length === 0) continue;
    const turn = g.turn;

    const evalRes = await new Promise((resolve) => {
      const pvMap = new Map();
      sf.listener = (line) => {
        if (line.startsWith('info ')) {
          const parsed = EnginePoolModule.parseUciInfoLine(line);
          if (parsed) {
            const norm = EnginePoolModule.normalizeScoreToWhite(parsed.rawCp, parsed.rawMate, turn, parsed.rawWdl);
            pvMap.set(parsed.multipv, norm);
          }
        } else if (line.startsWith('bestmove ')) {
          setImmediate(() => resolve(pvMap));
        }
      };
      sf.processCommand(`position fen ${fen}`);
      sf.processCommand('go depth 6');
    });

    const top1 = evalRes.get(1);
    if (!top1) continue;
    const top2 = evalRes.get(2) || top1;

    let wProb, dProb, lProb;
    if (Array.isArray(top1.wdl) && top1.wdl[0] + top1.wdl[1] + top1.wdl[2] > 0) {
      const tot = top1.wdl[0] + top1.wdl[1] + top1.wdl[2];
      // Blend NNUE WDL with smooth cp sigmoid so medium advantages are smoothly calibrated
      const sigW = 1 / (1 + Math.exp(-0.00368208 * Math.max(-2000, Math.min(2000, top1.cp || 0))));
      const sfW = top1.wdl[0] / tot;
      const sfD = top1.wdl[1] / tot;
      const sfL = top1.wdl[2] / tot;
      dProb = Math.max(0.01, Math.min(0.96, sfD * 0.7 + 0.3 * Math.max(0, 1 - Math.abs(2 * sigW - 1)) * 0.5));
      const rem = 1 - dProb;
      const winShare = 0.5 * (sfW / Math.max(0.01, sfW + sfL)) + 0.5 * sigW;
      wProb = Math.max(0.005, rem * winShare);
      lProb = Math.max(0.005, 1 - wProb - dProb);
    } else {
      const sigW = 1 / (1 + Math.exp(-0.00368208 * Math.max(-2000, Math.min(2000, top1.cp || 0))));
      dProb = 0.32 * (1 - Math.abs(2 * sigW - 1));
      wProb = (1 - dProb) * sigW;
      lProb = 1 - wProb - dProb;
    }

    const ep1 = wProb + 0.5 * dProb;
    const sig2 = 1 / (1 + Math.exp(-0.00368208 * Math.max(-2000, Math.min(2000, top2.cp || 0))));
    const gap = Math.abs(ep1 - sig2);
    const complexity = Math.max(0, Math.min(1, gap * 2.8 + (g.inCheck(turn) ? 0.25 : 0)));

    samples.push({ fen, target: [wProb, dProb, lProb, complexity], ep: ep1 });
  }

  sf.terminate();
  clearInterval(keepAlive);
  return samples;
}

function createPrng(seed = 20261124) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function screlu(x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x * x;
}

function dScrelu(x) {
  if (x <= 0 || x >= 1) return 0;
  return 2 * x;
}

function trainNetwork(samples) {
  const rand = createPrng(421919);
  const randNorm = (scale) => ((rand() + rand() + rand() - 1.5) * 2) * scale;

  const W1 = new Float32Array(INPUT_DIM * H1_DIM);
  const B1 = new Float32Array(H1_DIM);
  const W2 = new Float32Array(H1_DIM * H2_DIM);
  const B2 = new Float32Array(H2_DIM);
  const W3 = new Float32Array(H2_DIM * OUT_DIM);
  const B3 = new Float32Array(OUT_DIM);

  for (let i = 0; i < W1.length; i++) W1[i] = randNorm(Math.sqrt(2 / INPUT_DIM) * 0.6);
  B1.fill(0.15);
  for (let i = 0; i < W2.length; i++) W2[i] = randNorm(Math.sqrt(2 / H1_DIM) * 0.6);
  B2.fill(0.15);
  for (let i = 0; i < W3.length; i++) W3[i] = randNorm(Math.sqrt(1 / H2_DIM) * 0.5);

  const N = samples.length;
  const X = new Float32Array(N * INPUT_DIM);
  const Y = new Float32Array(N * OUT_DIM);
  for (let i = 0; i < N; i++) {
    encodePositionFeatures(samples[i].fen, X, i * INPUT_DIM);
    for (let k = 0; k < 4; k++) Y[i * OUT_DIM + k] = samples[i].target[k];
  }

  // Adam optimizer state
  const params = [W1, B1, W2, B2, W3, B3];
  const grads = params.map((p) => new Float32Array(p.length));
  const mAdam = params.map((p) => new Float32Array(p.length));
  const vAdam = params.map((p) => new Float32Array(p.length));

  const z1 = new Float32Array(H1_DIM);
  const a1 = new Float32Array(H1_DIM);
  const z2 = new Float32Array(H2_DIM);
  const a2 = new Float32Array(H2_DIM);
  const z3 = new Float32Array(OUT_DIM);
  const dz2 = new Float32Array(H2_DIM);
  const dz1 = new Float32Array(H1_DIM);

  const splitIdx = Math.floor(N * 0.88);
  const indices = Array.from({ length: splitIdx }, (_, i) => i);
  const batchSize = 32;
  const epochs = 42;
  let stepT = 0;

  for (let ep = 0; ep < epochs; ep++) {
    // Shuffle train indices
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }

    const lr = ep < 25 ? 0.0025 : 0.0008;

    for (let bStart = 0; bStart < indices.length; bStart += batchSize) {
      for (const g of grads) g.fill(0);
      const bEnd = Math.min(indices.length, bStart + batchSize);
      const curB = bEnd - bStart;

      for (let bi = bStart; bi < bEnd; bi++) {
        const idx = indices[bi];
        const xOff = idx * INPUT_DIM;
        const yOff = idx * OUT_DIM;

        // Forward H1 (sparse input optimization!)
        for (let j = 0; j < H1_DIM; j++) z1[j] = B1[j];
        for (let i = 0; i < INPUT_DIM; i++) {
          const xv = X[xOff + i];
          if (xv === 0) continue;
          const wOff = i * H1_DIM;
          for (let j = 0; j < H1_DIM; j++) {
            z1[j] += xv * W1[wOff + j];
          }
        }
        for (let j = 0; j < H1_DIM; j++) a1[j] = screlu(z1[j]);

        // Forward H2
        for (let j = 0; j < H2_DIM; j++) {
          let sum = B2[j];
          for (let i = 0; i < H1_DIM; i++) sum += a1[i] * W2[i * H2_DIM + j];
          z2[j] = sum;
          a2[j] = screlu(sum);
        }

        // Forward Out
        for (let k = 0; k < OUT_DIM; k++) {
          let sum = B3[k];
          for (let j = 0; j < H2_DIM; j++) sum += a2[j] * W3[j * OUT_DIM + k];
          z3[k] = sum;
        }

        // Softmax on [0..2] (WDL) + Sigmoid on [3] (Complexity)
        const maxL = Math.max(z3[0], z3[1], z3[2]);
        const e0 = Math.exp(z3[0] - maxL);
        const e1 = Math.exp(z3[1] - maxL);
        const e2 = Math.exp(z3[2] - maxL);
        const eSum = e0 + e1 + e2;
        const p0 = e0 / eSum;
        const p1 = e1 / eSum;
        const p2 = e2 / eSum;
        const p3 = 1 / (1 + Math.exp(-z3[3]));

        const dz3_0 = (p0 - Y[yOff + 0]) / curB;
        const dz3_1 = (p1 - Y[yOff + 1]) / curB;
        const dz3_2 = (p2 - Y[yOff + 2]) / curB;
        const dz3_3 = ((p3 - Y[yOff + 3]) * 0.5) / curB;
        const dz3 = [dz3_0, dz3_1, dz3_2, dz3_3];

        // Backprop W3, B3 & dz2
        for (let k = 0; k < OUT_DIM; k++) grads[5][k] += dz3[k];
        dz2.fill(0);
        for (let j = 0; j < H2_DIM; j++) {
          const aj = a2[j];
          for (let k = 0; k < OUT_DIM; k++) {
            grads[4][j * OUT_DIM + k] += aj * dz3[k];
            dz2[j] += W3[j * OUT_DIM + k] * dz3[k];
          }
          dz2[j] *= dScrelu(z2[j]);
          grads[3][j] += dz2[j];
        }

        // Backprop W2, B2 & dz1
        dz1.fill(0);
        for (let i = 0; i < H1_DIM; i++) {
          const ai = a1[i];
          const wOff = i * H2_DIM;
          let sum = 0;
          for (let j = 0; j < H2_DIM; j++) {
            grads[2][wOff + j] += ai * dz2[j];
            sum += W2[wOff + j] * dz2[j];
          }
          dz1[i] = sum * dScrelu(z1[i]);
          grads[1][i] += dz1[i];
        }

        // Backprop W1 (sparse!)
        for (let i = 0; i < INPUT_DIM; i++) {
          const xv = X[xOff + i];
          if (xv === 0) continue;
          const wOff = i * H1_DIM;
          for (let j = 0; j < H1_DIM; j++) {
            grads[0][wOff + j] += xv * dz1[j];
          }
        }
      }

      // Adam update with mild L2 weight decay
      stepT++;
      const b1Corr = 1 - Math.pow(0.9, stepT);
      const b2Corr = 1 - Math.pow(0.999, stepT);
      for (let pi = 0; pi < params.length; pi++) {
        const P = params[pi];
        const G = grads[pi];
        const M = mAdam[pi];
        const V = vAdam[pi];
        const isSparseW1 = pi === 0;
        const isWeight = pi % 2 === 0;
        const wd = isSparseW1 ? 0.0009 : isWeight ? 0.0001 : 0;
        for (let k = 0; k < P.length; k++) {
          const gVal = G[k] + wd * P[k];
          M[k] = 0.9 * M[k] + 0.1 * gVal;
          V[k] = 0.999 * V[k] + 0.001 * gVal * gVal;
          const mHat = M[k] / b1Corr;
          const vHat = V[k] / b2Corr;
          P[k] -= lr * (mHat / (Math.sqrt(vHat) + 1e-8));
        }
      }
    }
  }

  // Evaluate Pearson correlation on held-out validation set
  const preds = [];
  const trues = [];
  for (let idx = splitIdx; idx < N; idx++) {
    const xOff = idx * INPUT_DIM;
    for (let j = 0; j < H1_DIM; j++) z1[j] = B1[j];
    for (let i = 0; i < INPUT_DIM; i++) {
      const xv = X[xOff + i];
      if (xv === 0) continue;
      for (let j = 0; j < H1_DIM; j++) z1[j] += xv * W1[i * H1_DIM + j];
    }
    for (let j = 0; j < H1_DIM; j++) a1[j] = screlu(z1[j]);
    for (let j = 0; j < H2_DIM; j++) {
      let sum = B2[j];
      for (let i = 0; i < H1_DIM; i++) sum += a1[i] * W2[i * H2_DIM + j];
      a2[j] = screlu(sum);
    }
    for (let k = 0; k < OUT_DIM; k++) {
      let sum = B3[k];
      for (let j = 0; j < H2_DIM; j++) sum += a2[j] * W3[j * OUT_DIM + k];
      z3[k] = sum;
    }
    const m = Math.max(z3[0], z3[1], z3[2]);
    const e0 = Math.exp(z3[0] - m);
    const e1 = Math.exp(z3[1] - m);
    const e2 = Math.exp(z3[2] - m);
    const predEp = (e0 + 0.5 * e1) / (e0 + e1 + e2);
    preds.push(predEp);
    trues.push(samples[idx].ep);
  }

  const meanP = preds.reduce((a, b) => a + b, 0) / preds.length;
  const meanT = trues.reduce((a, b) => a + b, 0) / trues.length;
  let cov = 0, vp = 0, vt = 0;
  for (let i = 0; i < preds.length; i++) {
    cov += (preds[i] - meanP) * (trues[i] - meanT);
    vp += (preds[i] - meanP) ** 2;
    vt += (trues[i] - meanT) ** 2;
  }
  const corr = cov / (Math.sqrt(vp * vt) + 1e-9);
  console.log(`Trained GPU NNUE Co-Processor on ${N} positions — Held-out Stockfish 19 WDL correlation r = ${corr.toFixed(4)}`);

  // Quantize to Int16 (scale = 4096) encoded as Base64 for compact ~210 KB bundle size!
  const SCALE = 4096;
  const packBase64Int16 = (f32) => {
    const i16 = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      i16[i] = Math.max(-32767, Math.min(32767, Math.round(f32[i] * SCALE)));
    }
    return Buffer.from(i16.buffer).toString('base64');
  };

  return {
    version: 1,
    arch: [INPUT_DIM, H1_DIM, H2_DIM, OUT_DIM],
    activation: 'screlu',
    scale: SCALE,
    valCorrelation: Number(corr.toFixed(4)),
    W1: packBase64Int16(W1),
    B1: packBase64Int16(B1),
    W2: packBase64Int16(W2),
    B2: packBase64Int16(B2),
    W3: packBase64Int16(W3),
    B3: packBase64Int16(B3)
  };
}

async function main() {
  console.log('Collecting diverse opening, middlegame, endgame & tactical FENs...');
  const fens = collectDatasetFens(3200);
  console.log(`Labeling ${fens.length} positions with Stockfish 19 Lite NNUE (UCI_ShowWDL)...`);
  const samples = await labelFensWithStockfish(fens);
  console.log(`Training 784->128->32->4 Squared-Clipped-ReLU GPU network on ${samples.length} labeled positions...`);
  const modelJson = trainNetwork(samples);
  const outPath = path.join(ROOT, 'src/review/lib/gpu-nnue-weights.json');
  fs.writeFileSync(outPath, JSON.stringify(modelJson));
  const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(`Saved ${outPath} (${kb} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
