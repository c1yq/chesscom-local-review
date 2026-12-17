/**
 * Expected Points Classifier, SEE-Verified Move Grader,
 * 7-Piece Syzygy Tablebase Endgame Judge, and Calibrated CAPS2 Accuracy Engine.
 * Universal module: works in Browser global scope and Node.js.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const ChessCore = require('./chess.js');
    const Commentary = require('./commentary.js');
    let Tablebase = null;
    try {
      Tablebase = require('./tablebase.js');
    } catch {}
    module.exports = factory(ChessCore, Commentary, Tablebase);
  } else {
    root.AnalyzerModule = factory(root.ChessCore, root.CommentaryModule, root.TablebaseModule || null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessCore, Commentary, Tablebase) {
  const { ChessGame, PIECE_VALUES, sqToAlgebraic } = ChessCore;

  const CLASSIFICATIONS = {
    brilliant: { key: 'brilliant', label: 'Brilliant', symbol: '!!', color: '#26c2a3', order: 0 },
    great: { key: 'great', label: 'Great', symbol: '!', color: '#749bbf', order: 1 },
    book: { key: 'book', label: 'Book', symbol: '📖', color: '#d5a47d', order: 2 },
    best: { key: 'best', label: 'Best', symbol: '★', color: '#81b64c', order: 3 },
    excellent: { key: 'excellent', label: 'Excellent', symbol: '✓', color: '#81b64c', order: 4 },
    good: { key: 'good', label: 'Good', symbol: '✓', color: '#95b776', order: 5 },
    inaccuracy: { key: 'inaccuracy', label: 'Inaccuracy', symbol: '?!', color: '#f7c631', order: 6 },
    mistake: { key: 'mistake', label: 'Mistake', symbol: '?', color: '#ffa459', order: 7 },
    miss: { key: 'miss', label: 'Miss', symbol: '×', color: '#ff7769', order: 8 },
    blunder: { key: 'blunder', label: 'Blunder', symbol: '??', color: '#fa412d', order: 9 }
  };

  const mastersBookCache = new Map();

  /**
   * Probes Lichess Masters database (`explorer.lichess.ovh/masters`) on milestone plies + binary search
   * (~4-6 fast parallel GETs, concurrent with Pass 1 Stockfish) to detect deep 10-14 move Grandmaster
   * opening book lines just like Chess.com Game Review.
   */
  async function probeMastersBookHorizon(moves, options = {}) {
    const out = { lastBookPly: 0, byPlyOpening: new Map() };
    if (!Array.isArray(moves) || moves.length === 0) return out;
    const fetchImpl = options.fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) return out;

    const maxPly = Math.min(26, moves.length);
    const queryPly = async (plyOneBased) => {
      const mv = moves[plyOneBased - 1];
      if (!mv) return null;
      const fen = mv.fenAfter;
      if (mastersBookCache.has(fen)) return mastersBookCache.get(fen);

      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), options.timeoutMs || 1800) : null;
      try {
        const res = await fetchImpl(
          `https://explorer.lichess.ovh/masters?fen=${encodeURIComponent(fen)}&moves=1&topGames=0`,
          ctrl ? { signal: ctrl.signal } : undefined
        );
        if (timer) clearTimeout(timer);
        if (!res.ok) return null;
        const data = await res.json();
        const totalGames = (data.white || 0) + (data.draws || 0) + (data.black || 0);
        const parsed = {
          inBook: totalGames >= 2 || (totalGames >= 1 && Boolean(data.opening?.name)),
          totalGames,
          opening: data.opening?.name ? { eco: data.opening.eco || '', name: data.opening.name } : null
        };
        if (mastersBookCache.size > 400) {
          mastersBookCache.delete(mastersBookCache.keys().next().value);
        }
        mastersBookCache.set(fen, parsed);
        return parsed;
      } catch {
        if (timer) clearTimeout(timer);
        return null;
      }
    };

    const checkpoints = [4, 8, 12, 16, 20, 24, maxPly].filter(
      (p, idx, arr) => p >= 1 && p <= maxPly && arr.indexOf(p) === idx
    );
    const cpResults = await Promise.all(checkpoints.map((p) => queryPly(p)));

    let lowBookPly = 0;
    let highMissPly = maxPly + 1;
    for (let i = 0; i < checkpoints.length; i++) {
      const p = checkpoints[i];
      const r = cpResults[i];
      if (r?.opening) out.byPlyOpening.set(p, r.opening);
      if (r?.inBook) {
        lowBookPly = p;
      } else {
        highMissPly = p;
        break;
      }
    }

    if (highMissPly > lowBookPly + 1) {
      const between = [];
      for (let p = lowBookPly + 1; p < Math.min(highMissPly, maxPly + 1); p++) {
        between.push(p);
      }
      const midResults = await Promise.all(between.map((p) => queryPly(p)));
      for (let i = 0; i < between.length; i++) {
        const p = between[i];
        const r = midResults[i];
        if (r?.opening) out.byPlyOpening.set(p, r.opening);
        if (r?.inBook) {
          lowBookPly = p;
        } else {
          break;
        }
      }
    }

    out.lastBookPly = lowBookPly;
    return out;
  }

  /**
   * Converts a centipawn/mate/WDL evaluation from White's perspective
   * into White's Expected Points [0, 1], calibrated to Chess.com's human Win% curve.
   */
  function evalToWhiteExpectedPoints(cp, mate = null, wdl = null) {
    if (mate !== null && mate !== undefined) {
      if (mate > 0) return 1.0;
      if (mate < 0) return 0.0;
      return cp >= 0 ? 1.0 : 0.0;
    }
    const clamped = Math.max(-2000, Math.min(2000, cp || 0));
    const sigmoidEp = 1 / (1 + Math.exp(-0.00368208 * clamped));

    // Only damp with Stockfish NNUE WDL in dead-drawn fortress/endgame positions (drawRate >= 88%).
    // Do NOT blend 3600-Elo Stockfish WDL in normal middlegame positions (which inflates 120cp swings into false Blunders).
    let sfEp = sigmoidEp;
    if (Array.isArray(wdl) && wdl.length === 3) {
      const total = wdl[0] + wdl[1] + wdl[2];
      if (total > 0) {
        const drawRate = wdl[1] / total;
        if (drawRate >= 0.88 && Math.abs(cp || 0) <= 220) {
          const sfWdlEp = (wdl[0] + 0.5 * wdl[1]) / total;
          sfEp = 0.65 * sfWdlEp + 0.35 * sigmoidEp;
        }
      }
    }

    return sfEp;
  }

  /**
   * Returns Expected Points [0, 1] from the perspective of `color` ('w' or 'b').
   */
  function evalToPlayerExpectedPoints(cp, mate, color, wdl = null) {
    const whiteEp = evalToWhiteExpectedPoints(cp, mate, wdl);
    return color === 'w' ? whiteEp : 1 - whiteEp;
  }

  /**
   * Chess.com / Lichess CAPS2 Move Accuracy formula from Expected Points (Win%) loss [0..100].
   */
  function computeMoveAccuracy(epBefore, epAfter) {
    const winLossPct = Math.max(0, (epBefore - epAfter) * 100);
    if (winLossPct <= 0.20) return 100;
    const raw = 103.1668 * Math.exp(-0.04354 * winLossPct) - 3.1669;
    return Math.max(0, Math.min(100, raw));
  }

  /**
   * Formats evaluation from White's perspective for display (e.g. "+1.4", "-0.8", "M3", "-M2").
   */
  function formatEvalLabel(cp, mate) {
    if (mate !== null && mate !== undefined) {
      if (mate === 0) return cp >= 0 ? '1-0' : '0-1';
      return mate > 0 ? `M${mate}` : `-M${Math.abs(mate)}`;
    }
    const pawns = (cp || 0) / 100;
    if (Math.abs(pawns) < 0.05) return '0.0';
    return (pawns > 0 ? '+' : '') + pawns.toFixed(1);
  }

  /**
   * SEE-verified sacrifice detector: returns true ONLY when the opponent can legally win >= 180cp
   * net material by capturing on `move.toSq` (or capturing an unguarded friendly minor/major piece
   * left en prise elsewhere), eliminating false Brilliant!! badges on normal equal-value minor-piece tension.
   */
  function isSoundSacrifice(move, gameBefore, gameAfter) {
    if (!move || move.piece === 'k' || move.piece === 'p') return false;
    const gb = gameBefore && typeof gameBefore.getHangingPieces === 'function'
      ? gameBefore
      : new ChessGame(move.fenBefore);
    const ga = gameAfter && typeof gameAfter.seeCaptureGain === 'function'
      ? gameAfter
      : new ChessGame(move.fenAfter);
    const us = move.color;
    const them = us === 'w' ? 'b' : 'w';
    const capVal = move.captured ? (PIECE_VALUES[move.captured] || 100) : 0;

    // 1. Direct sacrifice on `move.toSq`: opponent's SEE capture gain exceeds what we just captured by >= 180cp
    const oppSeeOnDest = ga.seeCaptureGain(move.toSq, them);
    if (oppSeeOnDest - capVal >= 180) {
      return true;
    }

    // 2. Indirect / ignored-threat sacrifice: we left another minor/major piece (>= 300cp) en prise
    //    for net opponent SEE profit >= 250cp while executing an active attacking move.
    if (capVal < 300) {
      const beforeLosses = new Map(gb.getHangingPieces(us).map((h) => [h.sq, h.netLoss]));
      const afterHanging = ga.getHangingPieces(us);
      for (const h of afterHanging) {
        if (h.sq === move.to) continue;
        if (h.value >= 300 && h.netLoss >= 250 && h.netLoss - capVal >= 200) {
          // Only count if this piece was newly exposed OR we deliberately ignored an existing threat on it
          const wasThreatened = (beforeLosses.get(h.sq) || 0) >= 250;
          if ((wasThreatened || h.netLoss > (beforeLosses.get(h.sq) || 0)) && (move.isCheck || move.captured || move.promotion)) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Counts how many legal moves in `gameBefore` do NOT immediately lose >= 200cp on the destination square.
   * Used so forced/trivial check evasions (e.g. Kh1 vs blocking with Qg2??) get `Best`, not `Great!`.
   */
  function hasMultipleReasonableCheckEvasions(gameBefore, color) {
    if (!gameBefore.inCheck(color)) return true;
    const legal = gameBefore.legalMoves();
    if (legal.length <= 1) return false;
    const opp = color === 'w' ? 'b' : 'w';
    let viable = 0;
    for (const m of legal) {
      const sim = gameBefore.clone();
      const uci = `${sqToAlgebraic(m.from)}${sqToAlgebraic(m.to)}${m.promotion || ''}`;
      const res = sim.move(uci);
      if (!res) continue;
      const capVal = res.captured ? (PIECE_VALUES[res.captured] || 100) : 0;
      const seeLoss = sim.seeCaptureGain(res.toSq, opp) - capVal;
      if (seeLoss < 200) {
        viable++;
        if (viable >= 2) return true;
      }
    }
    return false;
  }

  /**
   * Classifies a single move given engine evaluations before & after, optional exact same-root
   * `playedRootEval` (`go searchmoves <move.uci>`), and optional 7-Piece Syzygy Tablebase `tbBefore`.
   */
  function classifyMove(ctx) {
    const {
      move,
      prevMove,
      evalBefore,
      evalAfter,
      playedRootEval = null,
      tbBefore = null,
      prevMoveClassification,
      isBookMove
    } = ctx;

    const color = move.color;
    const epBefore = evalToPlayerExpectedPoints(
      evalBefore.cp,
      evalBefore.mate,
      color,
      evalBefore.wdl
    );
    let epAfter = evalToPlayerExpectedPoints(
      evalAfter.cp,
      evalAfter.mate,
      color,
      evalAfter.wdl
    );

    const bestUci = evalBefore.bestMoveUci;
    const isBestMove = Boolean(bestUci && move.uci === bestUci);
    const deliveredMate = Boolean(move.isCheckmate);
    let tbVerified = false;
    let tbPreservedOutcome = false;

    // 1. Exact 7-Piece Syzygy Endgame Tablebase Override
    //    - Overrides immediately if the player THREW AWAY the theoretical outcome (e.g. Win -> Draw/Loss, Draw -> Loss).
    //    - When `diffScore <= 0` (theoretical outcome preserved!), does NOT blindly force every move to `Best` —
    //      instead caps `deltaEp <= 0.045` and falls through so Stockfish distinguishes `Great!`, `Best`, `Excellent`, and `Good`!
    if (tbBefore && Array.isArray(tbBefore.moves) && tbBefore.moves.length > 0 && !deliveredMate) {
      const bestTb = tbBefore.moves[0];
      const playedTb = tbBefore.moves.find((m) => m.uci === move.uci);
      if (bestTb && playedTb) {
        tbVerified = true;
        const diffScore = bestTb.moverScore - playedTb.moverScore;
        if (diffScore > 0) {
          let tbKey = 'mistake';
          let synthLoss = 0.16;
          if (diffScore === 1) {
            tbKey = 'inaccuracy';
            synthLoss = 0.08;
          } else if (diffScore >= 4) {
            tbKey = 'blunder';
            synthLoss = 0.75;
          } else if (diffScore >= 2) {
            tbKey = epBefore >= 0.35 ? 'blunder' : 'mistake';
            synthLoss = epBefore >= 0.35 ? 0.38 : 0.18;
          }
          const tbEpAfter = Math.max(0.01, epBefore - synthLoss);
          return {
            ...CLASSIFICATIONS[tbKey],
            accuracy: Math.round(computeMoveAccuracy(epBefore, tbEpAfter) * 10) / 10,
            epBefore,
            epAfter: tbEpAfter,
            deltaEp: synthLoss,
            tbVerified: true
          };
        }
        tbPreservedOutcome = true;
      }
    }

    const playerCp = (ev) => {
      if (!ev) return 0;
      if (ev.mate !== null && ev.mate !== undefined) {
        if (ev.mate === 0) {
          if (deliveredMate) return 3000;
          return color === 'w' ? (ev.cp >= 0 ? 3000 : -3000) : (ev.cp <= 0 ? 3000 : -3000);
        }
        const m = color === 'w' ? ev.mate : -ev.mate;
        return m > 0 ? 3000 : m < 0 ? -3000 : 0;
      }
      return color === 'w' ? (ev.cp || 0) : -(ev.cp || 0);
    };

    let cpLoss = Math.max(0, playerCp(evalBefore) - playerCp(evalAfter));

    // 2. Same-Root / Same-Depth Comparison (eliminates odd/even ply horizon oscillation!)
    if (isBestMove || deliveredMate) {
      epAfter = Math.max(epAfter, epBefore);
      cpLoss = 0;
    } else if (Array.isArray(evalBefore.pvLines) && evalBefore.pvLines.length >= 2) {
      const matchedPv = evalBefore.pvLines.find(
        (line) => (line.bestMoveUci || line.pvUci?.[0]) === move.uci
      );
      if (matchedPv) {
        const epTopPv = evalToPlayerExpectedPoints(
          evalBefore.pvLines[0].cp,
          evalBefore.pvLines[0].mate,
          color,
          evalBefore.pvLines[0].wdl
        );
        const epMatchedPv = evalToPlayerExpectedPoints(
          matchedPv.cp,
          matchedPv.mate,
          color,
          matchedPv.wdl
        );
        const sameDepthLoss = Math.max(0, epTopPv - epMatchedPv);
        epAfter = epBefore - sameDepthLoss;
        cpLoss = Math.max(0, playerCp(evalBefore.pvLines[0]) - playerCp(matchedPv));
      } else if (playedRootEval) {
        const epPlayedRoot = evalToPlayerExpectedPoints(
          playedRootEval.cp,
          playedRootEval.mate,
          color,
          playedRootEval.wdl
        );
        const sameRootLoss = Math.max(0, epBefore - epPlayedRoot);
        epAfter = epBefore - sameRootLoss;
        cpLoss = Math.max(0, playerCp(evalBefore) - playerCp(playedRootEval));
      }
    } else if (playedRootEval) {
      const epPlayedRoot = evalToPlayerExpectedPoints(
        playedRootEval.cp,
        playedRootEval.mate,
        color,
        playedRootEval.wdl
      );
      const sameRootLoss = Math.max(0, epBefore - epPlayedRoot);
      epAfter = epBefore - sameRootLoss;
      cpLoss = Math.max(0, playerCp(evalBefore) - playerCp(playedRootEval));
    }

    let deltaEp = Math.max(0, epBefore - epAfter);

    // Damp minor centipawn drift in already decisive positions (+6.0 -> +4.8 still >88% win prob)
    if (epBefore >= 0.90 && epAfter >= 0.85 && evalAfter.mate === null) {
      deltaEp *= 0.45;
      epAfter = epBefore - deltaEp;
    }
    // Also damp minor drift in completely lost positions (-6.0 -> -7.5)
    if (epBefore <= 0.12 && epAfter <= 0.12 && evalBefore.mate === null && evalAfter.mate === null) {
      deltaEp *= 0.45;
      epAfter = epBefore - deltaEp;
    }

    if (tbPreservedOutcome) {
      deltaEp = Math.min(deltaEp, 0.045);
      epAfter = Math.max(epAfter, epBefore - deltaEp);
    }

    const mateForUsBefore = evalBefore.mate !== null && (color === 'w' ? evalBefore.mate > 0 : evalBefore.mate < 0);
    const mateAgainstUsBefore = evalBefore.mate !== null && (color === 'w' ? evalBefore.mate < 0 : evalBefore.mate > 0);
    const checkEvalForMate = playedRootEval || evalAfter;
    const mateAgainstUsAfter =
      checkEvalForMate.mate !== null &&
      checkEvalForMate.mate !== undefined &&
      (color === 'w' ? checkEvalForMate.mate < 0 : checkEvalForMate.mate > 0);
    const mateForUsAfter =
      checkEvalForMate.mate !== null &&
      checkEvalForMate.mate !== undefined &&
      (color === 'w' ? checkEvalForMate.mate > 0 : checkEvalForMate.mate < 0);
    const topMateBefore = evalBefore.pvLines?.[0]?.mate ?? evalBefore.mate;
    const altLineAlsoMatesSame = Boolean(
      topMateBefore !== null &&
      topMateBefore !== undefined &&
      evalBefore.pvLines &&
      evalBefore.pvLines.length >= 2 &&
      evalBefore.pvLines[1].mate !== null &&
      evalBefore.pvLines[1].mate === topMateBefore
    );
    const isMatingSacrifice = Boolean(
      mateForUsAfter &&
      Math.abs(checkEvalForMate.mate) <= 6 &&
      !altLineAlsoMatesSame
    );

    // In lopsided endgames (+5.0 or -5.0), use centipawn drop to separate Excellent vs Good on non-best moves
    const isTiedWithBest = isBestMove || (deltaEp <= 0.0015 && cpLoss <= 5);
    const lopsidedCpGradeLoss = !isTiedWithBest ? Math.min(0.048, cpLoss / 2200) : 0;
    const effectiveGradeLoss = Math.max(deltaEp, lopsidedCpGradeLoss);

    let key = 'good';

    if (isBookMove && deltaEp <= 0.14) {
      key = 'book';
      deltaEp = 0;
      epAfter = Math.max(epAfter, epBefore);
    } else if (deliveredMate) {
      key = 'best';
      deltaEp = 0;
    } else if (!mateAgainstUsBefore && mateAgainstUsAfter && epBefore >= 0.22) {
      // Allowing forced mate from a playable/defensible position is a Blunder
      key = 'blunder';
    } else if (!mateAgainstUsBefore && mateAgainstUsAfter && epBefore >= 0.10) {
      // Allowing forced mate when already heavily losing (-400..-600cp) is at worst a Mistake, not a Blunder
      key = 'mistake';
    } else if (mateForUsBefore && !mateAgainstUsAfter && epAfter < 0.72) {
      key = deltaEp > 0.24 ? 'blunder' : 'miss';
    } else {
      const gameBefore = new ChessGame(move.fenBefore);
      const gameAfter = new ChessGame(move.fenAfter);
      const sac = isSoundSacrifice(move, gameBefore, gameAfter);

      let secondBestGap = 0;
      if (evalBefore.pvLines && evalBefore.pvLines.length >= 2) {
        const line1 = evalBefore.pvLines[0];
        const line2 = evalBefore.pvLines[1];
        const ep1 = evalToPlayerExpectedPoints(line1.cp, line1.mate, color, line1.wdl);
        const ep2 = evalToPlayerExpectedPoints(line2.cp, line2.mate, color, line2.wdl);
        secondBestGap = Math.max(0, ep1 - ep2);
      }

      const isObviousRecapture = Boolean(
        move.captured &&
          prevMove &&
          prevMove.to === move.to &&
          (PIECE_VALUES[move.captured] || 100) >= (PIECE_VALUES[move.piece] || 100) - 100
      );

      const isForcedCheckEvasion = !hasMultipleReasonableCheckEvasions(gameBefore, color);
      const oppJustErrored =
        prevMoveClassification === 'inaccuracy' ||
        prevMoveClassification === 'mistake' ||
        prevMoveClassification === 'blunder';

      const isMissedTactic = Boolean(
        deltaEp > 0.12 &&
          epBefore >= 0.65 &&
          epAfter >= 0.28 &&
          epAfter < 0.58 &&
          secondBestGap >= 0.18 &&
          !mateAgainstUsAfter &&
          (prevMoveClassification === 'mistake' || prevMoveClassification === 'blunder')
      );

      if (
        sac &&
        !isObviousRecapture &&
        !isForcedCheckEvasion &&
        (isTiedWithBest || deltaEp <= 0.015) &&
        ((epBefore < 0.88 && epAfter >= 0.48) || isMatingSacrifice) &&
        move.ply > 6
      ) {
        key = 'brilliant';
        deltaEp = 0;
      } else if (
        (isTiedWithBest || deltaEp <= 0.005) &&
        !isObviousRecapture &&
        !isForcedCheckEvasion &&
        epBefore <= 0.88 &&
        epAfter >= 0.35 &&
        move.ply > 6 &&
        (secondBestGap >= 0.105 || (oppJustErrored && secondBestGap >= 0.08))
      ) {
        key = 'great';
        deltaEp = 0;
      } else if (isTiedWithBest) {
        key = 'best';
        deltaEp = 0;
      } else if (effectiveGradeLoss <= 0.02) {
        key = 'excellent';
      } else if (effectiveGradeLoss <= 0.05) {
        key = 'good';
      } else if (deltaEp <= 0.10) {
        key = 'inaccuracy';
      } else if (isMissedTactic) {
        key = 'miss';
      } else if (deltaEp <= 0.23 || epBefore < 0.18) {
        key = 'mistake';
      } else {
        key = 'blunder';
      }
    }

    const accuracy =
      key === 'book' || key === 'brilliant' || key === 'great' || key === 'best'
        ? 100
        : computeMoveAccuracy(epBefore, epBefore - deltaEp);

    const outObj = {
      ...CLASSIFICATIONS[key],
      accuracy: Math.round(accuracy * 10) / 10,
      epBefore,
      epAfter,
      deltaEp
    };
    if (tbVerified) outObj.tbVerified = true;
    return outObj;
  }

  /**
   * Computes game-level CAPS2 accuracy using Chess.com / Lichess non-book volatility-weighted mean + harmonic mean.
   */
  function computePlayerGameAccuracy(moveEntries) {
    if (!moveEntries.length) return 100;

    // Exclude memorized Opening Book moves once out-of-book moves exist (matches Chess.com CAPS2)
    const nonBook = moveEntries.filter((m) => m.classification?.key !== 'book');
    const scored = nonBook.length >= 3 ? nonBook : moveEntries;

    const wRad = Math.max(1, Math.min(3, Math.round(scored.length / 24)));
    let weightedSum = 0;
    let weightTotal = 0;
    let invSum = 0;

    for (let i = 0; i < scored.length; i++) {
      const m = scored[i];
      const acc = Math.max(0, Math.min(100, m.classification.accuracy));

      const winWindow = [];
      for (let j = Math.max(0, i - wRad); j <= Math.min(scored.length - 1, i + wRad); j++) {
        const c = scored[j].classification;
        winWindow.push((c.epBefore ?? 0.5) * 100);
        if (typeof c.epAfter === 'number') {
          winWindow.push(c.epAfter * 100);
        }
      }
      const meanWin = winWindow.reduce((s, v) => s + v, 0) / winWindow.length;
      const variance =
        winWindow.reduce((s, v) => s + (v - meanWin) * (v - meanWin), 0) / winWindow.length;
      const stdDev = Math.sqrt(variance);

      const swing = Math.abs((m.classification.epBefore ?? 0.5) - (m.classification.epAfter ?? (m.classification.epBefore ?? 0.5))) * 100;
      const weight = Math.max(0.8, Math.min(9.0, 0.8 + stdDev * 0.22 + swing * 0.14));

      weightedSum += acc * weight;
      weightTotal += weight;
      invSum += 1 / Math.max(12, acc);
    }

    const weightedMean = weightTotal > 0 ? weightedSum / weightTotal : 100;
    const harmonicMean = scored.length / invSum;
    const blended = 0.45 * weightedMean + 0.55 * harmonicMean;
    return Math.round(Math.max(0, Math.min(100, blended)) * 10) / 10;
  }

  function erfApprox(x) {
    const sign = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * ax);
    const y =
      1 -
      (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
        t *
        Math.exp(-ax * ax));
    return sign * y;
  }

  function formatOrdinal(n) {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    const mod10 = n % 10;
    if (mod10 === 1) return `${n}st`;
    if (mod10 === 2) return `${n}nd`;
    if (mod10 === 3) return `${n}rd`;
    return `${n}th`;
  }

  function computeAccuracyPercentile(accuracy, baseRating) {
    const base = parseInt(baseRating, 10);
    const rating = !isNaN(base) && base >= 200 ? Math.max(400, Math.min(2800, base)) : 1200;
    const mean = Math.min(89.5, Math.max(55, 54.0 + 0.0132 * rating));
    const stdDev = Math.max(6.2, 12.5 - (rating - 400) * 0.0024);
    const z = (accuracy - mean) / stdDev;
    const cdf = 0.5 * (1 + erfApprox(z / Math.SQRT2));
    const percentile = Math.max(1, Math.min(99, Math.round(cdf * 100)));
    const topPct = Math.max(1, 100 - percentile);
    const tier =
      percentile >= 85 ? 'exceptional' : percentile >= 65 ? 'strong' : percentile >= 40 ? 'solid' : 'below';
    const label = percentile >= 70 ? `Top ${topPct}%` : `${formatOrdinal(percentile)} %ile`;
    return {
      percentile,
      topPct,
      ordinal: formatOrdinal(percentile),
      label,
      tier
    };
  }

  function estimateGameRating(accuracy, baseRating) {
    const base = parseInt(baseRating, 10);
    if (!isNaN(base) && base >= 200) {
      const expectedAcc = Math.min(90.5, Math.max(48, 56.0 + 0.0128 * base));
      const est = base + (accuracy - expectedAcc) * 42;
      return Math.max(100, Math.min(3200, Math.round(est / 50) * 50));
    }
    const standalone = 300 + Math.pow(Math.max(20, accuracy) / 100, 2.55) * 1950;
    return Math.max(100, Math.min(3200, Math.round(standalone / 50) * 50));
  }

  function detectGamePhase(fen, ply) {
    if (ply <= 16) {
      const game = new ChessGame(fen);
      const mat = game.getMaterialInfo();
      if (mat.whiteScore + mat.blackScore >= 62) return 'opening';
    }
    const game = new ChessGame(fen);
    let piecePoints = 0;
    for (let i = 0; i < 64; i++) {
      const p = game.board[i];
      if (!p) continue;
      const t = p.toLowerCase();
      if (t !== 'k' && t !== 'p') {
        piecePoints += PIECE_VALUES[t] / 100;
      }
    }
    return piecePoints <= 24 ? 'endgame' : 'middlegame';
  }

  /**
   * Runs full-game review over parsed PGN data using parallel CPU Stockfish + 7-Piece Syzygy Tablebase:
   *  - Pass 1: Parallel CPU workers with Stage 0 Book/Tablebase pre-pruning.
   *  - Tablebase Probe: Queries <=7-piece endgame positions for mathematical Syzygy WDL/DTZ/DTM accuracy.
   *  - Pass 2: Surgical depth verification (+2 plies, cap D20) on critical turning points.
   */
  async function analyzeFullGame(parsedGame, enginePool, options = {}) {
    const useMovesUnit = options.depthUnit === 'moves';
    const requestedMoves = useMovesUnit
      ? Math.max(4, Math.min(20, parseInt(options.depth, 10) || 8))
      : null;
    const depth = useMovesUnit ? requestedMoves * 2 : (parseInt(options.depth, 10) || 16);
    const multiPv = Math.max(3, options.multiPv || 3);
    const batchMultiPv = Math.min(3, multiPv);

    const fens = [parsedGame.startFen];
    for (const m of parsedGame.moves) {
      fens.push(m.fenAfter);
    }

    const pass1Progress = options.onProgress
      ? (done, total, meta) =>
          options.onProgress(done, total, {
            ...(meta || {}),
            phase: 'pass1',
            depth: useMovesUnit ? requestedMoves : depth,
            plyDepth: depth
          })
      : null;

    // Run Pass 1 (CPU Stockfish) AND 7-Piece Syzygy Tablebase + Masters Book probes concurrently
    const shouldProbeTb =
      options.enableTablebase !== false &&
      Tablebase &&
      typeof Tablebase.probeTablebaseBatch === 'function' &&
      typeof fetch === 'function' &&
      !(typeof process !== 'undefined' && process.versions?.node && !options.forceTablebaseInNode);

    const shouldProbeMastersBook =
      options.enableMastersBook !== false &&
      (Boolean(options.fetchFn) ||
        (typeof fetch === 'function' &&
          !(typeof process !== 'undefined' && process.versions?.node && !options.forceMastersBookInNode)));

    const [tbMap, mastersBook] = await Promise.all([
      shouldProbeTb ? Tablebase.probeTablebaseBatch(fens, { maxPositions: 24, timeoutMs: 1800 }) : Promise.resolve(new Map()),
      shouldProbeMastersBook
        ? probeMastersBookHorizon(parsedGame.moves, { fetchFn: options.fetchFn, timeoutMs: 1100 })
        : Promise.resolve({ lastBookPly: 0, byPlyOpening: new Map() })
    ]);

    // Stage 0 Pre-Prune: Identify Book, <=7-piece Syzygy Tablebase, and Forced single-move FENs
    // BEFORE spawning Stockfish Pass 1 so redundant positions skip deep MultiPV search (~5x speedup).
    const preBookSeq = [];
    let earlyBookHorizon = mastersBook?.lastBookPly || 0;
    for (let i = 0; i < Math.min(28, parsedGame.moves.length); i++) {
      const mv = parsedGame.moves[i];
      preBookSeq.push(mv.san.replace(/[+#]$/, ''));
      const hit = Commentary.lookupOpening(preBookSeq, mv.fenAfter);
      if (hit) {
        earlyBookHorizon = Math.max(earlyBookHorizon, mv.ply);
      }
    }

    const fenHints = new Map();
    if (earlyBookHorizon > 0 && parsedGame.startFen) {
      fenHints.set(parsedGame.startFen, { isBook: true });
    }
    for (let i = 0; i < parsedGame.moves.length; i++) {
      const mv = parsedGame.moves[i];
      if (mv.ply < earlyBookHorizon) {
        const prevH = fenHints.get(mv.fenAfter) || {};
        fenHints.set(mv.fenAfter, { ...prevH, isBook: true });
      }
      if (tbMap.has(mv.fenBefore) && (i === 0 || tbMap.has(parsedGame.moves[i - 1].fenBefore))) {
        const prevB = fenHints.get(mv.fenBefore) || {};
        fenHints.set(mv.fenBefore, { ...prevB, isTablebase: true });
      }
    }

    const evalMap = await enginePool.analyzeBatch(
      fens,
      { depth, multiPv: batchMultiPv, maxTimeMs: options.maxTimeMs || 6500, fenHints },
      pass1Progress
    );

    // Final opening book depth refinement (combines ECO + Masters + early quiet theory)
    const tempSeq = [];
    let lastBookPly = earlyBookHorizon;
    for (let i = 0; i < Math.min(28, parsedGame.moves.length); i++) {
      const mv = parsedGame.moves[i];
      tempSeq.push(mv.san.replace(/[+#]$/, ''));
      const hit = Commentary.lookupOpening(tempSeq, mv.fenAfter);
      if (hit) {
        lastBookPly = Math.max(lastBookPly, mv.ply);
      } else if (mv.ply <= 8 && mv.ply > lastBookPly) {
        const evB = evalMap.get(mv.fenBefore);
        const evA = evalMap.get(mv.fenAfter);
        if (evB && evA) {
          const epB = evalToPlayerExpectedPoints(evB.cp, evB.mate, mv.color, evB.wdl);
          const epA = evalToPlayerExpectedPoints(evA.cp, evA.mate, mv.color, evA.wdl);
          if (epB - epA <= 0.022 && epA >= 0.44 && lastBookPly === mv.ply - 1) {
            lastBookPly = mv.ply;
          }
        }
      }
    }

    // Pass 2: Surgical Depth Confirmation (+2/+4 plies) on top 6 decisive turning points only
    const verifyDepth = useMovesUnit ? Math.min(40, depth + 4) : Math.min(20, depth + 2);
    const verifiedByPly = new Map();

    if (
      depth >= 10 &&
      verifyDepth > depth &&
      !enginePool.useFallback &&
      typeof enginePool.analyzeTasks === 'function' &&
      options.twoPassVerify !== false
    ) {
      const candidates = [];
      let prevKeyPass1 = null;
      for (let i = 0; i < parsedGame.moves.length; i++) {
        const move = parsedGame.moves[i];
        if (move.ply <= lastBookPly || tbMap.has(move.fenBefore)) continue;
        const prevMove = i > 0 ? parsedGame.moves[i - 1] : null;
        const evB = evalMap.get(move.fenBefore) || { cp: 0, mate: null, pvLines: [] };
        const evA = evalMap.get(move.fenAfter) || { cp: 0, mate: null, pvLines: [] };
        const cls1 = classifyMove({
          move,
          prevMove,
          evalBefore: evB,
          evalAfter: evA,
          prevMoveClassification: prevKeyPass1,
          isBookMove: false
        });
        prevKeyPass1 = cls1.key;

        if (cls1.key !== 'brilliant' && (cls1.epBefore < 0.07 || cls1.epBefore > 0.93)) continue;

        const inPass1Pv = Array.isArray(evB.pvLines) && evB.pvLines.some(
          (l) => (l.bestMoveUci || l.pvUci?.[0]) === move.uci
        );
        const isCritical =
          ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(cls1.key) ||
          (!inPass1Pv && cls1.deltaEp >= 0.055);
        if (isCritical) {
          candidates.push({
            move,
            inPass1Pv,
            priority: cls1.key === 'brilliant' ? 1.2 : cls1.deltaEp + (inPass1Pv ? 0.05 : 0.25)
          });
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => b.priority - a.priority);
        const topMoves = candidates.slice(0, 6);
        const verifyTasks = [];
        for (const { move } of topMoves) {
          verifyTasks.push({
            key: `b_${move.ply}`,
            fen: move.fenBefore,
            depth: verifyDepth,
            multiPv: 2,
            maxTimeMs: 2500
          });
          verifyTasks.push({
            key: `a_${move.ply}`,
            fen: move.fenAfter,
            depth: verifyDepth,
            multiPv: 1,
            maxTimeMs: 2000
          });
        }

        const pass2Progress = options.onProgress
          ? (done, total, meta) =>
              options.onProgress(done, total, {
                ...(meta || {}),
                phase: 'verify',
                depth: useMovesUnit ? Math.round(verifyDepth / 2) : verifyDepth,
                plyDepth: verifyDepth
              })
          : null;

        if (options.isCancelled && options.isCancelled()) {
          return null;
        }
        const taskResults = await enginePool.analyzeTasks(verifyTasks, pass2Progress);
        for (const { move } of topMoves) {
          verifiedByPly.set(move.ply, {
            evalBefore: taskResults.get(`b_${move.ply}`) || null,
            evalAfter: taskResults.get(`a_${move.ply}`) || null,
            playedRootEval: null
          });
        }
      }
    }

    const analyzedMoves = [];
    const sequence = [];
    let currentOpening = { eco: 'A00', name: 'Starting Position' };
    let prevClassKey = null;

    for (let i = 0; i < parsedGame.moves.length; i++) {
      const move = parsedGame.moves[i];
      const prevMove = i > 0 ? parsedGame.moves[i - 1] : null;
      sequence.push(move.san.replace(/[+#]$/, ''));

      const bookInfo =
        Commentary.lookupOpening(sequence, move.fenAfter) ||
        mastersBook?.byPlyOpening?.get(move.ply) ||
        null;
      if (bookInfo) {
        currentOpening = bookInfo;
      }

      const ver = verifiedByPly.get(move.ply);
      const evalBefore =
        ver?.evalBefore ||
        evalMap.get(move.fenBefore) || {
          cp: 0,
          mate: null,
          wdl: null,
          bestMoveUci: null,
          bestMoveSan: null,
          pvLines: []
        };
      const evalAfter =
        ver?.evalAfter ||
        evalMap.get(move.fenAfter) || {
          cp: 0,
          mate: null,
          wdl: null,
          bestMoveUci: null,
          bestMoveSan: null,
          pvLines: []
        };
      const playedRootEval = ver?.playedRootEval || null;
      const tbBefore = tbMap.get(move.fenBefore) || null;
      const tbAfter = tbMap.get(move.fenAfter) || null;

      const classification = classifyMove({
        move,
        prevMove,
        evalBefore,
        evalAfter,
        playedRootEval,
        tbBefore,
        prevMoveClassification: prevClassKey,
        isBookMove: move.ply <= lastBookPly
      });

      prevClassKey = classification.key;

      const phase = detectGamePhase(move.fenAfter, move.ply);
      const leftBook = lastBookPly > 0 && move.ply === lastBookPly + 1;
      const localCoach = Commentary.generateLocalCoachComment({
        move,
        prevMove,
        phase,
        leftBook,
        classification,
        evalBefore,
        evalAfter,
        tbBefore,
        tbAfter,
        opening: bookInfo || currentOpening
      });

      const whiteWinProb = tbAfter
        ? tbAfter.whiteEp
        : evalToWhiteExpectedPoints(evalAfter.cp, evalAfter.mate, evalAfter.wdl);

      analyzedMoves.push({
        ...move,
        phase,
        leftBook,
        opening: bookInfo || currentOpening,
        evalBefore,
        evalAfter,
        tablebase: tbAfter,
        evalLabel: formatEvalLabel(evalAfter.cp, evalAfter.mate),
        whiteWinProb,
        classification,
        coach: localCoach
      });
    }

    const summary = buildGameSummary(parsedGame, analyzedMoves, currentOpening);
    summary.lastBookPly = lastBookPly;
    summary.hardware = typeof enginePool.getHardwareSummary === 'function' ? enginePool.getHardwareSummary() : null;
    return {
      parsedGame,
      startEval: evalMap.get(parsedGame.startFen) || { cp: 20, mate: null, wdl: null },
      moves: analyzedMoves,
      summary,
      analysisDepth: useMovesUnit ? requestedMoves : depth,
      analysisDepthPlies: depth,
      verifiedDepth: verifyDepth
    };
  }

  function buildGameSummary(parsedGame, analyzedMoves, opening) {
    const emptyCounts = () => ({
      brilliant: 0,
      great: 0,
      best: 0,
      excellent: 0,
      good: 0,
      book: 0,
      inaccuracy: 0,
      mistake: 0,
      miss: 0,
      blunder: 0
    });

    const whiteMoves = analyzedMoves.filter((m) => m.color === 'w');
    const blackMoves = analyzedMoves.filter((m) => m.color === 'b');

    const counts = { w: emptyCounts(), b: emptyCounts() };
    for (const m of analyzedMoves) {
      counts[m.color][m.classification.key]++;
    }

    const whiteAcc = computePlayerGameAccuracy(whiteMoves);
    const blackAcc = computePlayerGameAccuracy(blackMoves);

    const phaseAcc = (moves, phaseName) => {
      const subset = moves.filter((m) => m.phase === phaseName);
      if (subset.length === 0) return null;
      return computePlayerGameAccuracy(subset);
    };

    const keyMoments = analyzedMoves
      .filter((m) =>
        ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(m.classification.key)
      )
      .map((m) => m.ply);

    let turningPoint = null;
    let maxSwing = 0.14;
    for (const m of analyzedMoves) {
      const swing = Math.abs(m.classification.deltaEp || 0);
      if (swing > maxSwing && ['blunder', 'mistake', 'miss'].includes(m.classification.key)) {
        maxSwing = swing;
        turningPoint = {
          ply: m.ply,
          moveNumber: m.moveNumber,
          color: m.color,
          san: m.san,
          key: m.classification.key,
          deltaEp: swing
        };
      }
    }

    const avgTime = (subset) => {
      const timed = subset.filter((m) => typeof m.timeSpentSec === 'number' && m.timeSpentSec >= 0);
      if (timed.length === 0) return null;
      const total = timed.reduce((s, m) => s + m.timeSpentSec, 0);
      return Math.round((total / timed.length) * 10) / 10;
    };

    const hasClockData = analyzedMoves.some((m) => typeof m.timeSpentSec === 'number');

    return {
      opening,
      accuracy: { w: whiteAcc, b: blackAcc },
      percentile: {
        w: computeAccuracyPercentile(whiteAcc, parsedGame.headers.WhiteElo),
        b: computeAccuracyPercentile(blackAcc, parsedGame.headers.BlackElo)
      },
      estimatedRating: {
        w: estimateGameRating(whiteAcc, parsedGame.headers.WhiteElo),
        b: estimateGameRating(blackAcc, parsedGame.headers.BlackElo)
      },
      counts,
      phases: {
        w: {
          opening: phaseAcc(whiteMoves, 'opening'),
          middlegame: phaseAcc(whiteMoves, 'middlegame'),
          endgame: phaseAcc(whiteMoves, 'endgame')
        },
        b: {
          opening: phaseAcc(blackMoves, 'opening'),
          middlegame: phaseAcc(blackMoves, 'middlegame'),
          endgame: phaseAcc(blackMoves, 'endgame')
        }
      },
      turningPoint,
      hasClockData,
      avgTimeSpent: {
        w: avgTime(whiteMoves),
        b: avgTime(blackMoves)
      },
      keyMoments
    };
  }

  function exportAnnotatedPgn(reviewReport, players = {}) {
    if (!reviewReport || !reviewReport.parsedGame) return '';
    const { parsedGame, moves, summary } = reviewReport;
    const h = { ...(parsedGame.headers || {}) };
    if (players.white?.username && !h.White) h.White = players.white.username;
    if (players.black?.username && !h.Black) h.Black = players.black.username;
    if (players.white?.rating && !h.WhiteElo) h.WhiteElo = String(players.white.rating);
    if (players.black?.rating && !h.BlackElo) h.BlackElo = String(players.black.rating);
    if (summary?.opening?.eco && !h.ECO) h.ECO = summary.opening.eco;
    h.Annotator = 'Chess.com Local Game Review (Stockfish 19 Lite)';
    h.Result = parsedGame.result || '*';

    const headerLines = Object.entries(h).map(([k, v]) => `[${k} "${String(v).replace(/"/g, '')}"]`);
    const nagMap = {
      brilliant: '$3',
      great: '$1',
      inaccuracy: '$6',
      mistake: '$2',
      miss: '$2',
      blunder: '$4'
    };

    const parts = [];
    for (const m of moves) {
      const prefix = m.color === 'w' ? `${m.moveNumber}. ` : (parts.length ? '' : `${m.moveNumber}... `);
      const nag = nagMap[m.classification?.key] ? ` ${nagMap[m.classification.key]}` : '';
      const tags = [];
      if (m.evalAfter) {
        if (m.evalAfter.mate !== null && m.evalAfter.mate !== undefined && m.evalAfter.mate !== 0) {
          tags.push(`[%eval #${m.evalAfter.mate}]`);
        } else {
          tags.push(`[%eval ${((m.evalAfter.cp || 0) / 100).toFixed(2)}]`);
        }
      }
      if (m.clock) tags.push(`[%clk ${m.clock}]`);
      const coachNote = m.coach?.text ? m.coach.text.replace(/[{}]/g, '') : '';
      const commentBody = [...tags, coachNote].filter(Boolean).join(' ');
      parts.push(`${prefix}${m.san}${nag}${commentBody ? ` {${commentBody}}` : ''}`);
    }
    parts.push(parsedGame.result || '*');
    return `${headerLines.join('\n')}\n\n${parts.join(' ')}`;
  }

  function extractPersonalMistakePuzzles(reviewReport, preferredColor = null, players = {}) {
    if (!reviewReport || !Array.isArray(reviewReport.moves) || !reviewReport.parsedGame) {
      return [];
    }
    const headers = reviewReport.parsedGame.headers || {};
    const whiteName = players.white?.username || headers.White || 'White';
    const blackName = players.black?.username || headers.Black || 'Black';
    const baseEloW = parseInt(players.white?.rating || headers.WhiteElo, 10) || 1200;
    const baseEloB = parseInt(players.black?.rating || headers.BlackElo, 10) || 1200;

    const candidates = reviewReport.moves.filter((m, idx) => {
      if (idx < 1) return false;
      if (preferredColor === 'w' || preferredColor === 'b') {
        if (m.color !== preferredColor) return false;
      }
      const clsKey = m.classification?.key;
      if (!['blunder', 'mistake', 'miss'].includes(clsKey)) return false;
      if ((m.classification?.deltaEp || 0) < 0.11) return false;
      const bestUci = m.evalBefore?.bestMoveUci;
      return Boolean(bestUci && bestUci !== m.uci);
    });

    const puzzles = [];
    for (const m of candidates) {
      const prevMove = reviewReport.moves[m.ply - 2];
      if (!prevMove || !prevMove.fenBefore || !prevMove.uci) continue;

      // Only accept a line that starts with the engine's recorded best
      // move. Empty or stale PVs otherwise create invalid personal drills.
      const pv = m.evalBefore?.pvLines?.[0]?.pvUci;
      const topLine = Array.isArray(pv) && pv[0] === m.evalBefore.bestMoveUci
        ? pv : [m.evalBefore.bestMoveUci];
      const desiredSolverLen = topLine.length >= 3 ? 3 : 1;
      const solverSlice = topLine.slice(0, desiredSolverLen);
      const fullMoves = [prevMove.uci, ...solverSlice];

      const sim = new ChessGame(prevMove.fenBefore);
      let validSeq = true;
      let firstBestMoveObj = null;
      for (let k = 0; k < fullMoves.length; k++) {
        const res = sim.move(fullMoves[k]);
        if (!res) {
          validSeq = false;
          break;
        }
        if (k === 1) firstBestMoveObj = res;
      }
      if (!validSeq) {
        const simShort = new ChessGame(prevMove.fenBefore);
        if (!simShort.move(prevMove.uci)) continue;
        const singleBest = simShort.move(m.evalBefore.bestMoveUci);
        if (!singleBest) continue;
        fullMoves.length = 2;
        fullMoves[1] = m.evalBefore.bestMoveUci;
        firstBestMoveObj = singleBest;
      }

      const themes = [];
      if (m.evalBefore?.mate !== null && m.evalBefore?.mate !== undefined) {
        const absM = Math.abs(m.evalBefore.mate);
        if (absM === 1) themes.push('mateIn1');
        else if (absM === 2) themes.push('mateIn2');
        else themes.push('mateIn3');
      }
      if (firstBestMoveObj) {
        const afterBestGame = new ChessGame(firstBestMoveObj.fenAfter);
        if (afterBestGame.getForkedTargets(firstBestMoveObj.toSq, m.color).length >= 2) {
          themes.push('fork');
        }
        if (afterBestGame.getSkeweredTargets(firstBestMoveObj.toSq, m.color)) {
          themes.push('skewer');
        }
        if (firstBestMoveObj.promotion) themes.push('promotion');
      }
      if (m.phase) themes.push(m.phase);
      if (themes.length === 0) themes.push('middlegame');

      const rawKey = `${prevMove.fenBefore}|${fullMoves.join(' ')}`;
      let hash = 2166136261;
      for (let c = 0; c < rawKey.length; c++) {
        hash ^= rawKey.charCodeAt(c);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      const id = `my_${hash.toString(36).slice(0, 6)}`;
      const baseRating = m.color === 'w' ? baseEloW : baseEloB;
      const rating = Math.max(500, Math.min(2800, Math.round(baseRating + (m.classification.deltaEp > 0.25 ? -50 : 80))));

      puzzles.push({
        id,
        fen: prevMove.fenBefore,
        moves: fullMoves,
        rating,
        themeNames: themes,
        meta: {
          white: whiteName,
          black: blackName,
          moveNumber: m.moveNumber,
          color: m.color,
          playedSan: m.san,
          classKey: m.classification.key,
          classLabel: m.classification.label,
          createdAt: Date.now(),
          savedAt: new Date().toISOString()
        }
      });
    }

    return puzzles;
  }

  // A PGN clock shows the time AFTER a move (including any increment).
  // Use that player's previous reading to measure pressure before the decision.
  function clockPressure(moves, limit = 30) {
    const rows = { w: { timed: 0, low: 0, errors: [] }, b: { timed: 0, low: 0, errors: [] } };
    const previous = {};
    for (const move of moves) {
      const row = rows[move.color];
      const seconds = previous[move.color];
      previous[move.color] = move.clockSeconds;
      if (!Number.isFinite(seconds) || seconds < 0) continue;
      row.timed++;
      if (seconds > limit) continue;
      row.low++;
      if (['mistake', 'miss', 'blunder'].includes(move.classification?.key)) {
        row.errors.push({ move, seconds });
      }
    }
    return rows;
  }

  return {
    clockPressure,
    CLASSIFICATIONS,
    probeMastersBookHorizon,
    evalToWhiteExpectedPoints,
    evalToPlayerExpectedPoints,
    computeMoveAccuracy,
    formatEvalLabel,
    isSoundSacrifice,
    classifyMove,
    computePlayerGameAccuracy,
    computeAccuracyPercentile,
    estimateGameRating,
    detectGamePhase,
    analyzeFullGame,
    buildGameSummary,
    exportAnnotatedPgn,
    extractPersonalMistakePuzzles
  };
});
