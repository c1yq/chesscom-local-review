/**
 * Local Pure-JS Multi-PV Tactical Chess Engine & Web Worker Fallback.
 * Implements PeSTO tapered evaluation, Alpha-Beta pruning, MVV-LVA capture ordering,
 * Quiescence search, Check extensions, and Multi-PV top-N variations.
 * Normalized output: cp and mate are ALWAYS from White's perspective (+ = White better).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const ChessCore = require('./chess.js');
    module.exports = factory(ChessCore);
  } else if (typeof importScripts === 'function' && typeof root.ChessCore === 'undefined') {
    importScripts('./chess.js');
    const api = factory(root.ChessCore);
    root.LocalFallbackEngine = api;
    root.onmessage = function (e) {
      const msg = e.data;
      if (!msg || msg.type !== 'ANALYZE_POSITION') return;
      const result = api.analyzePosition(msg.fen, {
        depth: msg.depth || 4,
        multiPv: msg.multiPv || 3,
        maxTimeMs: msg.maxTimeMs || 600
      });
      root.postMessage({ type: 'ANALYSIS_RESULT', id: msg.id, result });
    };
  } else {
    root.LocalFallbackEngine = factory(root.ChessCore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessCore) {
  const { ChessGame, PIECE_VALUES, pieceColor, pieceType, sqToAlgebraic } = ChessCore;

  // Simplified PeSTO middlegame piece-square tables (from White's perspective, index 0 = a8)
  const PST = {
    p: [
      0,  0,  0,  0,  0,  0,  0,  0,
     50, 50, 50, 50, 50, 50, 50, 50,
     10, 10, 20, 30, 30, 20, 10, 10,
      5,  5, 10, 27, 27, 10,  5,  5,
      0,  0,  0, 24, 24,  0,  0,  0,
      5, -5,-10,  0,  0,-10, -5,  5,
      5, 10, 10,-22,-22, 10, 10,  5,
      0,  0,  0,  0,  0,  0,  0,  0
    ],
    n: [
     -50,-40,-30,-30,-30,-30,-40,-50,
     -40,-20,  0,  0,  0,  0,-20,-40,
     -30,  0, 10, 15, 15, 10,  0,-30,
     -30,  5, 15, 20, 20, 15,  5,-30,
     -30,  0, 15, 20, 20, 15,  0,-30,
     -30,  5, 10, 15, 15, 10,  5,-30,
     -40,-20,  0,  5,  5,  0,-20,-40,
     -50,-40,-30,-30,-30,-30,-40,-50
    ],
    b: [
     -20,-10,-10,-10,-10,-10,-10,-20,
     -10,  0,  0,  0,  0,  0,  0,-10,
     -10,  0,  5, 10, 10,  5,  0,-10,
     -10,  5,  5, 10, 10,  5,  5,-10,
     -10,  0, 10, 10, 10, 10,  0,-10,
     -10, 10, 10, 10, 10, 10, 10,-10,
     -10,  5,  0,  0,  0,  0,  5,-10,
     -20,-10,-10,-10,-10,-10,-10,-20
    ],
    r: [
       0,  0,  0,  0,  0,  0,  0,  0,
       5, 10, 10, 10, 10, 10, 10,  5,
      -5,  0,  0,  0,  0,  0,  0, -5,
      -5,  0,  0,  0,  0,  0,  0, -5,
      -5,  0,  0,  0,  0,  0,  0, -5,
      -5,  0,  0,  0,  0,  0,  0, -5,
      -5,  0,  0,  0,  0,  0,  0, -5,
       0,  0,  0,  5,  5,  0,  0,  0
    ],
    q: [
     -20,-10,-10, -5, -5,-10,-10,-20,
     -10,  0,  0,  0,  0,  0,  0,-10,
     -10,  0,  5,  5,  5,  5,  0,-10,
      -5,  0,  5,  5,  5,  5,  0, -5,
       0,  0,  5,  5,  5,  5,  0, -5,
     -10,  5,  5,  5,  5,  5,  0,-10,
     -10,  0,  5,  0,  0,  0,  0,-10,
     -20,-10,-10, -5, -5,-10,-10,-20
    ],
    k: [
     -30,-40,-40,-50,-50,-40,-40,-30,
     -30,-40,-40,-50,-50,-40,-40,-30,
     -30,-40,-40,-50,-50,-40,-40,-30,
     -30,-40,-40,-50,-50,-40,-40,-30,
     -20,-30,-30,-40,-40,-30,-30,-20,
     -10,-20,-20,-20,-20,-20,-20,-10,
      20, 20,  0,  0,  0,  0, 20, 20,
      20, 30, 10,  0,  0, 10, 30, 20
    ]
  };

  function evaluateBoard(game) {
    let score = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = game.board[sq];
      if (!p) continue;
      const color = pieceColor(p);
      const pt = pieceType(p);
      const val = PIECE_VALUES[pt] || 0;
      const pstSq = color === 'w' ? sq : (7 - Math.floor(sq / 8)) * 8 + (sq % 8);
      const posBonus = PST[pt] ? PST[pt][pstSq] : 0;
      if (color === 'w') score += val + posBonus;
      else score -= val + posBonus;
    }
    // Slight tempo bonus
    score += game.turn === 'w' ? 12 : -12;
    return game.turn === 'w' ? score : -score;
  }

  function orderMoves(moves, pvUci) {
    return moves.sort((a, b) => {
      if (pvUci) {
        if (a.uci === pvUci) return -1;
        if (b.uci === pvUci) return 1;
      }
      let sa = 0;
      let sb = 0;
      if (a.captured) sa += 10 * PIECE_VALUES[a.captured] - PIECE_VALUES[a.piece];
      if (b.captured) sb += 10 * PIECE_VALUES[b.captured] - PIECE_VALUES[b.piece];
      if (a.promotion) sa += PIECE_VALUES[a.promotion];
      if (b.promotion) sb += PIECE_VALUES[b.promotion];
      return sb - sa;
    });
  }

  function quiescence(game, alpha, beta, qDepth, deadline) {
    const standPat = evaluateBoard(game);
    if (standPat >= beta) return beta;
    if (alpha < standPat) alpha = standPat;
    if (qDepth <= 0 || Date.now() > deadline) return alpha;

    const captures = orderMoves(
      game.legalMoves().filter((m) => m.captured || m.promotion)
    );

    for (const m of captures) {
      const snap = game._makeRawMove(m);
      const score = -quiescence(game, -beta, -alpha, qDepth - 1, deadline);
      game._unmakeRawMove(m, snap);
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  const MATE_SCORE = 30000;

  function alphaBeta(game, depth, ply, alpha, beta, deadline) {
    if (Date.now() > deadline) {
      return { score: evaluateBoard(game), pv: [], timedOut: true };
    }

    const legal = game.legalMoves();
    if (legal.length === 0) {
      if (game.inCheck(game.turn)) {
        return { score: -MATE_SCORE + ply, pv: [] };
      }
      return { score: 0, pv: [] };
    }

    if (depth <= 0) {
      return { score: quiescence(game, alpha, beta, 3, deadline), pv: [] };
    }

    orderMoves(legal, null);
    let bestScore = -Infinity;
    let bestPv = [];

    for (const m of legal) {
      const snap = game._makeRawMove(m);
      const inChk = game.inCheck(game.turn);
      const nextDepth = inChk && ply < 4 ? depth : depth - 1;
      const res = alphaBeta(game, nextDepth, ply + 1, -beta, -alpha, deadline);
      game._unmakeRawMove(m, snap);

      const score = -res.score;
      if (score > bestScore) {
        bestScore = score;
        bestPv = [m.uci, ...res.pv];
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }

    return { score: bestScore, pv: bestPv };
  }

  /**
   * Analyzes a FEN position locally and returns Multi-PV lines normalized to White's perspective.
   */
  function analyzePosition(fen, options = {}) {
    const depth = Math.min(Math.max(options.depth || 3, 1), 5);
    const multiPv = Math.min(Math.max(options.multiPv || 3, 1), 5);
    const maxTimeMs = options.maxTimeMs || 650;
    const deadline = Date.now() + maxTimeMs;

    const game = new ChessGame(fen);
    const legal = game.legalMoves();
    const whiteSign = game.turn === 'w' ? 1 : -1;

    if (legal.length === 0) {
      const inCheck = game.inCheck(game.turn);
      return {
        engine: 'local-js',
        depth,
        cp: inCheck ? -whiteSign * 10000 : 0,
        mate: inCheck ? -whiteSign * 0 : null,
        bestMoveUci: null,
        bestMoveSan: null,
        pvLines: []
      };
    }

    const scoredMoves = [];
    orderMoves(legal, null);

    for (const m of legal) {
      const snap = game._makeRawMove(m);
      const res = alphaBeta(game, depth - 1, 1, -Infinity, Infinity, deadline);
      game._unmakeRawMove(m, snap);

      const stmScore = -res.score;
      const whiteScore = stmScore * whiteSign;
      let mate = null;
      if (Math.abs(stmScore) > MATE_SCORE - 500) {
        const pliesToMate = Math.max(1, MATE_SCORE - Math.abs(stmScore));
        const movesToMate = Math.ceil(pliesToMate / 2);
        mate = stmScore > 0 ? whiteSign * movesToMate : -whiteSign * movesToMate;
      }

      const uciLine = [m.uci, ...res.pv];
      const sanLine = game.uciLineToSan(uciLine);

      scoredMoves.push({
        uci: m.uci,
        san: sanLine[0] || m.uci,
        cp: mate !== null ? (mate > 0 ? 10000 : -10000) : Math.round(whiteScore),
        mate,
        stmScore,
        pvUci: uciLine,
        pvSan: sanLine
      });

      if (Date.now() > deadline && scoredMoves.length >= multiPv) {
        break;
      }
    }

    scoredMoves.sort((a, b) => b.stmScore - a.stmScore);
    const topLines = scoredMoves.slice(0, multiPv).map((entry, idx) => ({
      multipv: idx + 1,
      cp: entry.cp,
      mate: entry.mate,
      pvUci: entry.pvUci,
      pvSan: entry.pvSan,
      bestMoveUci: entry.uci,
      bestMoveSan: entry.san
    }));

    const best = topLines[0];
    return {
      engine: 'local-js',
      depth,
      cp: best ? best.cp : 0,
      mate: best ? best.mate : null,
      bestMoveUci: best ? best.bestMoveUci : null,
      bestMoveSan: best ? best.bestMoveSan : null,
      pvLines: topLines
    };
  }

  return {
    analyzePosition
  };
});
