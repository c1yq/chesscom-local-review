/**
 * 7-Piece Syzygy Endgame Tablebase Module (`tablebase.lichess.ovh/standard`).
 * Provides mathematical WDL / DTZ / DTM endgame truth for positions with <= 7 pieces
 * in Post-Game Review & Self-Analysis (never used during live player games).
 * Universal module: works in Browser global scope and Node.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TablebaseModule = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const tbCache = new Map();
  const MAX_TB_CACHE = 500;

  /**
   * Counts total pieces (including both kings) on the board from a FEN string.
   * @param {string} fen
   * @returns {number}
   */
  function countTotalPieces(fen) {
    if (!fen || typeof fen !== 'string') return 32;
    const placement = fen.trim().split(/\s+/)[0] || '';
    let count = 0;
    for (let i = 0; i < placement.length; i++) {
      const c = placement[i];
      if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')) {
        count++;
      }
    }
    return count;
  }

  function isTablebasePosition(fen) {
    const n = countTotalPieces(fen);
    return n >= 2 && n <= 7;
  }

  function categoryToScore(cat) {
    switch (cat) {
      case 'win':
      case 'syzygy-win':
      case 'maybe-win':
        return 2;
      case 'cursed-win':
        return 1;
      case 'draw':
        return 0;
      case 'blessed-loss':
        return -1;
      case 'loss':
      case 'syzygy-loss':
      case 'maybe-loss':
        return -2;
      default:
        return null;
    }
  }

  function invertScoreToOutcome(oppCat) {
    const oppScore = categoryToScore(oppCat);
    if (oppScore === null) return { score: 0, outcome: 'draw' };
    const ourScore = -oppScore || 0;
    const outcome =
      ourScore === 2
        ? 'win'
        : ourScore === 1
          ? 'cursed-win'
          : ourScore === 0
            ? 'draw'
            : ourScore === -1
              ? 'blessed-loss'
              : 'loss';
    return { score: ourScore, outcome };
  }

  function scoreToExpectedPoints(score) {
    if (score >= 2) return 0.99;
    if (score === 1) return 0.60;
    if (score === 0) return 0.50;
    if (score === -1) return 0.40;
    return 0.01;
  }

  function formatOutcomeShort(outcome, dtz, dtm) {
    const absDtm = typeof dtm === 'number' && dtm !== 0 ? Math.ceil(Math.abs(dtm) / 2) : null;
    const absDtz = typeof dtz === 'number' && dtz !== 0 ? Math.ceil(Math.abs(dtz) / 2) : null;
    if (outcome === 'win') {
      if (absDtm) return `Win · M${absDtm}`;
      if (absDtz) return `Win · DTZ ${absDtz}`;
      return 'Win';
    }
    if (outcome === 'cursed-win') return '50-Move Draw';
    if (outcome === 'draw') return 'Draw';
    if (outcome === 'blessed-loss') return 'Saved Draw';
    if (outcome === 'loss') {
      if (absDtm) return `Loss · M${absDtm}`;
      if (absDtz) return `Loss · DTZ ${absDtz}`;
      return 'Loss';
    }
    return 'Unknown';
  }

  /**
   * Normalizes raw `tablebase.lichess.ovh/standard` JSON into a structured result
   * from both side-to-move and White's perspective.
   */
  function normalizeTablebaseData(raw, fen) {
    if (!raw || typeof raw !== 'object' || !raw.category || raw.category === 'unknown') {
      return null;
    }
    const sideToMove = (String(fen || '').split(/\s+/)[1] || 'w') === 'b' ? 'b' : 'w';
    const stmScore = categoryToScore(raw.category);
    if (stmScore === null) return null;

    const stmOutcome =
      stmScore === 2
        ? 'win'
        : stmScore === 1
          ? 'cursed-win'
          : stmScore === 0
            ? 'draw'
            : stmScore === -1
              ? 'blessed-loss'
              : 'loss';
    const whiteScore = (sideToMove === 'w' ? stmScore : -stmScore) || 0;
    const whiteEp = scoreToExpectedPoints(whiteScore);
    const tier = stmScore >= 2 ? 'win' : stmScore <= -2 ? 'loss' : 'draw';
    const sideLabel = sideToMove === 'w' ? 'White' : 'Black';

    let headline = 'Theoretical Draw';
    if (raw.checkmate) {
      headline = 'Checkmate';
    } else if (raw.stalemate || raw.insufficient_material) {
      headline = 'Theoretical Draw';
    } else if (stmScore === 2) {
      headline = `${sideLabel} Wins · ${formatOutcomeShort('win', raw.dtz, raw.dtm).replace(/^Win · ?/, '') || 'Tablebase'}`.replace(/ · $/, '');
    } else if (stmScore === -2) {
      const oppLabel = sideToMove === 'w' ? 'Black' : 'White';
      headline = `${oppLabel} Wins · ${formatOutcomeShort('loss', raw.dtz, raw.dtm).replace(/^Loss · ?/, '') || 'Tablebase'}`.replace(/ · $/, '');
    } else if (stmScore === 1 || stmScore === -1) {
      headline = '50-Move Rule Draw';
    }

    const moves = Array.isArray(raw.moves)
      ? raw.moves.map((m) => {
          const { score, outcome } = invertScoreToOutcome(m.category);
          return {
            uci: m.uci,
            san: m.san,
            moverScore: score,
            outcome,
            dtz: m.dtz,
            dtm: m.dtm,
            zeroing: Boolean(m.zeroing),
            badge: formatOutcomeShort(outcome, m.dtz, m.dtm)
          };
        })
      : [];

    return {
      sideToMove,
      pieceCount: countTotalPieces(fen),
      category: stmOutcome,
      stmScore,
      whiteScore,
      whiteEp,
      dtz: raw.dtz ?? null,
      dtm: raw.dtm ?? null,
      tier,
      headline,
      bestMoveUci: moves[0]?.uci || null,
      bestMoveSan: moves[0]?.san || null,
      moves
    };
  }

  /**
   * Queries Lichess 7-Piece Syzygy Tablebase with caching and timeout.
   * @param {string} fen
   * @param {{ timeoutMs?: number, fetchFn?: Function }} options
   */
  async function probeTablebase(fen, options = {}) {
    if (!isTablebasePosition(fen)) return null;
    if (tbCache.has(fen)) return tbCache.get(fen);
    const fetchImpl = options.fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) return null;

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), options.timeoutMs || 3000) : null;
    try {
      const url = `https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`;
      const res = await fetchImpl(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (!res.ok) return null;
      const json = await res.json();
      const parsed = normalizeTablebaseData(json, fen);
      if (parsed) {
        if (tbCache.size >= MAX_TB_CACHE) {
          tbCache.delete(tbCache.keys().next().value);
        }
        tbCache.set(fen, parsed);
      }
      return parsed;
    } catch {
      if (timer) clearTimeout(timer);
      return null;
    }
  }

  /**
   * Probes up to `maxPositions` unique <=7-piece endgame FENs in parallel batches.
   */
  async function probeTablebaseBatch(fens, options = {}) {
    const out = new Map();
    if (!Array.isArray(fens) || fens.length === 0) return out;
    const tbFens = Array.from(new Set(fens.filter((f) => isTablebasePosition(f)))).slice(
      0,
      options.maxPositions || 24
    );
    if (tbFens.length === 0) return out;

    const concurrency = Math.min(4, tbFens.length);
    let idx = 0;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (idx < tbFens.length) {
          const fen = tbFens[idx++];
          const res = await probeTablebase(fen, options);
          if (res) out.set(fen, res);
        }
      })
    );
    return out;
  }

  return {
    countTotalPieces,
    isTablebasePosition,
    categoryToScore,
    normalizeTablebaseData,
    probeTablebase,
    probeTablebaseBatch
  };
});
