/**
 * Free Unlimited Puzzles Studio (v1.6.0) — Powered by 4,250 Verified Lichess CC0 Puzzles + Live Lichess API.
 * - Syncs exact Chess.com board theme, 38 piece sets, 7 sound themes, and L-shaped Knight arrows.
 * - Modes: Rated Adaptive, Themes & Difficulty Filter (34 motifs), Puzzle Rush (3m / 5m / Survival), Live Lichess API.
 * - Supports click-to-move, drag-and-drop, pawn promotion picker, alternate Mate-in-1 acceptance,
 *   2-stage Hints, Solution animator, right-click drawing, and 1-click Stockfish 19 Depth 22 handoff.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const ChessCore = require('../review/js/chess.js');
    module.exports = factory(ChessCore, null, null);
  } else {
    root.PuzzlesModule = factory(root.ChessCore, root.ChessAssets, root.ChessSounds);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChessCore, ChessAssets, ChessSounds) {
  const { ChessGame, sqToAlgebraic, algebraicToSq, pieceColor } = ChessCore;

  const THEME_LABELS = {
    mateIn1: 'Mate in 1',
    mateIn2: 'Mate in 2',
    mateIn3: 'Mate in 3',
    mateIn4: 'Mate in 4',
    fork: 'Fork',
    pin: 'Pin',
    skewer: 'Skewer',
    discoveredAttack: 'Discovered Attack',
    sacrifice: 'Sacrifice',
    deflection: 'Deflection',
    attraction: 'Attraction',
    backRankMate: 'Back Rank Mate',
    smotheredMate: 'Smothered Mate',
    hangingPiece: 'Hanging Piece',
    trappedPiece: 'Trapped Piece',
    promotion: 'Pawn Promotion',
    underPromotion: 'Underpromotion',
    zugzwang: 'Zugzwang',
    quietMove: 'Quiet Move',
    defensiveMove: 'Defensive Move',
    intermezzo: 'Intermezzo (Zwischenzug)',
    interference: 'Interference',
    xRayAttack: 'X-Ray Attack',
    doubleCheck: 'Double Check',
    clearance: 'Clearance',
    exposedKing: 'Exposed King',
    pawnEndgame: 'Pawn Endgame',
    rookEndgame: 'Rook Endgame',
    bishopEndgame: 'Bishop Endgame',
    knightEndgame: 'Knight Endgame',
    queenEndgame: 'Queen Endgame',
    opening: 'Opening Tactic',
    middlegame: 'Middlegame',
    endgame: 'Endgame'
  };

  /**
   * Pure validator for a user's attempted puzzle move.
   * Accepts either the exact Lichess solution UCI move OR any legal alternate move that delivers immediate checkmate!
   * @param {string} currentFen
   * @param {string} expectedUci
   * @param {string} playedUci
   */
  function evaluatePuzzleUserMove(currentFen, expectedUci, playedUci) {
    const game = new ChessGame(currentFen);
    const moveRes = game.move(playedUci);
    if (!moveRes) {
      return { valid: false, solvedStep: false, isAltMate: false, moveResult: null };
    }
    if (playedUci === expectedUci) {
      return { valid: true, solvedStep: true, isAltMate: false, moveResult: moveRes };
    }
    if (moveRes.isCheckmate) {
      return { valid: true, solvedStep: true, isAltMate: true, moveResult: moveRes };
    }
    return { valid: true, solvedStep: false, isAltMate: false, moveResult: moveRes };
  }

  /**
   * Resolves the expected best move (UCI, SAN, from, to) for a puzzle at `moveIndex`
   * given the current board `fen`.
   */
  function getPuzzleBestMoveForStep(puzzle, moveIndex, fen) {
    if (!puzzle || !Array.isArray(puzzle.moves)) return null;
    const uci = puzzle.moves[moveIndex];
    if (!uci || typeof uci !== 'string' || uci.length < 4) return null;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    let san = '';
    if (fen) {
      try {
        const g = new ChessGame(fen);
        const mv = g.move(uci);
        if (mv) san = mv.san;
      } catch {}
    }
    return { uci, san, from, to };
  }

  /**
   * Converts a Lichess public REST API payload (`/api/puzzle/daily` or `/api/puzzle/next`)
   * into our canonical puzzle object `{ id, fen, moves, rating, themeNames }`,
   * where `moves[0]` is the opponent's setup move played onto `fen` and `moves[1..]` is the solution!
   */
  function parseLichessApiPuzzleJson(apiData) {
    if (!apiData || !apiData.game || !apiData.puzzle) return null;
    const rawPgn = String(apiData.game.pgn || '').trim();
    const solution = Array.isArray(apiData.puzzle.solution) ? apiData.puzzle.solution : [];
    if (!rawPgn || solution.length === 0) return null;

    const tokens = rawPgn
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/\d+\.+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));

    if (tokens.length === 0) return null;

    const initialPly = typeof apiData.puzzle.initialPly === 'number' ? apiData.puzzle.initialPly : tokens.length - 1;
    // Try candidate indices around initialPly so off-by-one conventions in Lichess API versions never break
    const candidateSetupIndices = Array.from(
      new Set([initialPly, tokens.length - 1, initialPly - 1].filter((idx) => idx >= 0 && idx < tokens.length))
    );

    for (const setupIdx of candidateSetupIndices) {
      try {
        const g = new ChessGame();
        let ok = true;
        for (let i = 0; i < setupIdx; i++) {
          if (!g.move(tokens[i])) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;

        const fenBeforeSetup = g.getFen();
        const setupMove = g.move(tokens[setupIdx]);
        if (!setupMove) continue;

        // Verify solution[0] is legal right after setupMove!
        const testNext = g.move(solution[0]);
        if (!testNext) continue;

        return {
          id: String(apiData.puzzle.id || 'daily'),
          fen: fenBeforeSetup,
          moves: [setupMove.uci, ...solution],
          rating: Number(apiData.puzzle.rating) || 1500,
          themeNames: Array.isArray(apiData.puzzle.themes) ? apiData.puzzle.themes : []
        };
      } catch {}
    }

    return null;
  }

  // Callbacks can arrive seconds late in background tabs. Measure elapsed
  // time against the original deadline, including before accepting a move.
  function rushSecondsRemaining(deadline, now) {
    return Math.max(0, Math.ceil((deadline - now) / 1000));
  }

  /* -------------------- Browser UI Controller -------------------- */

  if (typeof document !== 'undefined' && ChessAssets && ChessSounds) {
    const {
      BOARD_THEMES,
      PIECE_SETS,
      resolveBoardThemeKey,
      resolvePieceSetKey,
      buildPieceUrlMapForSet,
      getPieceSvg,
      getPieceHtml,
      getNightDarkBoardDataUri,
      buildNightDarkPieceUrlMap,
      getFigurineSvg,
      buildChessComArrowPath
    } = ChessAssets;
    const { SOUND_THEMES, SoundManager } = ChessSounds;
    const soundManager = new SoundManager();

    const state = {
      bankThemes: [],
      bankPuzzles: [], // [{ id, fen, moves: string[], rating, themeNames: string[] }]
      mistakePuzzles: [], // Personal puzzles extracted from reviewed Chess.com games
      mode: 'rated', // 'rated' | 'mistakes' | 'themes' | 'rush' | 'daily'
      puzzleSessionId: 0,
      themeFilter: 'all',
      difficultyFilter: 'all',
      rushVariant: '3m', // '3m' | '5m' | 'survival'
      rushActive: false,
      rushScore: 0,
      rushStrikes: 0,
      rushSecondsLeft: 180,
      rushTimer: null,
      rushDeadline: null,
      rushBests: { '3m': 0, '5m': 0, survival: 0 },

      userRating: 1200,
      streak: 0,
      totalSolved: 0,
      solvedIds: new Set(),

      currentPuzzle: null,
      puzzleStartFenAfterSetup: null,
      currentFen: null,
      moveIndex: 0, // index into currentPuzzle.moves (0 = opponent setup, 1 = user 1st move, ...)
      playedSanHistory: [], // [{ san, color, moveNum, fenAfter, from, to }]
      reviewHistoryIdx: null,
      lastWheelTs: 0,
      solverColor: 'w',
      isFlipped: false,
      status: 'solving', // 'solving' | 'wrong' | 'solved' | 'animating'
      hadMistakeOnCurrent: false,
      hintLevel: 0, // 0 = none, 1 = origin square, 2 = full arrow
      showPostSolveBestMove: false,

      selectedSq: null,
      legalTargets: [],
      dragFromSq: null,
      dragPieceChar: null,
      dragStartX: 0,
      dragStartY: 0,
      dragGhostEl: null,
      dragMoved: false,
      pendingSlideAnim: null,
      skipNextSlideAnim: false,
      lastAnimTs: 0,
      suppressNextClick: false,
      pendingPromoFrom: null,
      pendingPromoTo: null,

      userHighlights: new Map(),
      userArrows: [],
      rightDragFrom: null,

      activeTheme: 'green',
      activePieceSet: 'neo',
      activeSoundTheme: 'default',
      activeSoundUrls: null,
      activeBoardImageUrl: BOARD_THEMES.green.boardImageUrl,
      activePieceUrls: buildPieceUrlMapForSet('neo'),
      playSounds: true,

      liveApiSession: null,
      liveApiCooldownUntil: 0
    };

    const els = {
      boardWrapper: document.getElementById('board-wrapper'),
      board: document.getElementById('chessboard'),
      arrows: document.getElementById('board-arrows'),
      userArrows: document.getElementById('board-user-arrows'),
      feedbackBadge: document.getElementById('board-feedback-badge'),
      promoOverlay: document.getElementById('promo-overlay'),
      promoChoices: document.getElementById('promo-choices'),
      puzzleIdPill: document.getElementById('puzzle-id-pill'),
      puzzleRatingLabel: document.getElementById('puzzle-rating-label'),
      lichessLink: document.getElementById('puzzle-lichess-link'),
      rushHud: document.getElementById('rush-hud'),
      rushStrikes: document.getElementById('rush-strikes'),
      rushScorePill: document.getElementById('rush-score-pill'),
      rushTimerPill: document.getElementById('rush-timer-pill'),
      turnDot: document.getElementById('turn-dot'),
      turnLabel: document.getElementById('turn-label'),
      streakPill: document.getElementById('streak-pill'),
      userRatingVal: document.getElementById('user-rating-val'),
      userRatingDelta: document.getElementById('user-rating-delta'),
      bankCountPill: document.getElementById('bank-count-pill'),
      modeTabMistakes: document.getElementById('mode-tab-mistakes'),
      statusBanner: document.getElementById('status-banner'),
      statusIcon: document.getElementById('status-icon'),
      statusHeadline: document.getElementById('status-headline'),
      statusSubtext: document.getElementById('status-subtext'),
      panelMistakesInfo: document.getElementById('panel-mistakes-info'),
      mistakesBankCount: document.getElementById('mistakes-bank-count'),
      mistakesSourceDesc: document.getElementById('mistakes-source-desc'),
      panelThemesConfig: document.getElementById('panel-themes-config'),
      panelRushConfig: document.getElementById('panel-rush-config'),
      panelDailyConfig: document.getElementById('panel-daily-config'),
      selectThemeFilter: document.getElementById('select-theme-filter'),
      selectDifficultyFilter: document.getElementById('select-difficulty-filter'),
      themeMatchCount: document.getElementById('theme-match-count'),
      liveApiNote: document.getElementById('live-api-note'),
      solvedThemesWrap: document.getElementById('solved-themes-wrap'),
      solvedThemesList: document.getElementById('solved-themes-list'),
      postSolveStepper: document.getElementById('post-solve-stepper'),
      btnStepPrev: document.getElementById('btn-step-prev'),
      btnStepNext: document.getElementById('btn-step-next'),
      solvedTotalLabel: document.getElementById('solved-total-label'),
      puzzleMovesList: document.getElementById('puzzle-moves-list'),
      solvingControls: document.getElementById('solving-controls'),
      postSolveControls: document.getElementById('post-solve-controls'),
      btnBestMove: document.getElementById('btn-best-move'),
      btnHint: document.getElementById('btn-hint'),
      btnRetry: document.getElementById('btn-retry'),
      btnSolution: document.getElementById('btn-solution'),
      btnPostBestMove: document.getElementById('btn-post-best-move'),
      btnNextPuzzle: document.getElementById('btn-next-puzzle'),
      btnAnalyzeStockfish: document.getElementById('btn-analyze-stockfish'),
      bestRush3m: document.getElementById('best-rush-3m'),
      bestRush5m: document.getElementById('best-rush-5m'),
      bestRushSurvival: document.getElementById('best-rush-survival'),
      modalTheme: document.getElementById('modal-theme')
    };

    async function storageGet(keys) {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        return chrome.storage.local.get(keys);
      }
      const out = {};
      for (const k of keys) {
        try {
          const raw = localStorage.getItem(`clgr_${k}`);
          if (raw) out[k] = JSON.parse(raw);
        } catch {}
      }
      return out;
    }

    async function storageSet(obj) {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        return chrome.storage.local.set(obj);
      }
      for (const [k, v] of Object.entries(obj)) {
        try {
          localStorage.setItem(`clgr_${k}`, JSON.stringify(v));
        } catch {}
      }
    }

    async function savePuzzleProgress() {
      const recentSolved = Array.from(state.solvedIds).slice(-1500);
      await storageSet({
        puzzleStats: {
          userRating: state.userRating,
          streak: state.streak,
          totalSolved: state.totalSolved,
          solvedIds: recentSolved,
          rushBests: state.rushBests
        }
      });
    }

    /* -------------------- Synced Chess.com Board, Pieces & Sounds -------------------- */

    function applySyncedTheme(themeObj = {}) {
      state.lastSyncedThemeObj = { ...themeObj };
      let slug = resolveBoardThemeKey(themeObj.boardTheme || state.activeTheme || 'green');
      if (slug === 'green' && themeObj.coordDarkColor) {
        const darkLower = String(themeObj.coordDarkColor).toLowerCase();
        for (const [k, def] of Object.entries(BOARD_THEMES)) {
          if (def.dark.toLowerCase() === darkLower) {
            slug = k;
            break;
          }
        }
      }
      const preset = BOARD_THEMES[slug] || BOARD_THEMES.green;
      state.activeTheme = slug;
      state.activeBoardImageUrl = themeObj.boardImageUrl || preset.boardImageUrl;

      if (themeObj.pieceSet) {
        state.activePieceSet = resolvePieceSetKey(themeObj.pieceSet);
      }
      if (themeObj.pieceUrls && typeof themeObj.pieceUrls === 'object' && Object.keys(themeObj.pieceUrls).length >= 12) {
        state.activePieceUrls = { ...themeObj.pieceUrls };
      } else {
        state.activePieceUrls = buildPieceUrlMapForSet(state.activePieceSet || 'neo');
      }

      if (themeObj.soundTheme && SOUND_THEMES[themeObj.soundTheme.toLowerCase()]) {
        state.activeSoundTheme = themeObj.soundTheme.toLowerCase();
      }
      if (themeObj.soundUrls && Object.keys(themeObj.soundUrls).length > 0) {
        state.activeSoundUrls = { ...themeObj.soundUrls };
      }

      soundManager.configure({
        enabled: state.playSounds !== false,
        soundTheme: state.activeSoundTheme,
        customSoundUrls: state.activeSoundUrls
      });

      const soundBtn = document.getElementById('btn-toggle-sound');
      if (soundBtn) soundBtn.style.opacity = state.playSounds !== false ? '1' : '0.4';

      const useNightBoard = state.nightDarkMode === true;
      const colors = window.CLGRNight.apply(document.documentElement, state);
      state.syncedPieceUrls = state.activePieceUrls;
      if (useNightBoard && !state.nightKeepPieces) {
        state.activePieceUrls = buildNightDarkPieceUrlMap(state);
      }

      const rootStyle = document.documentElement.style;
      rootStyle.setProperty('--sq-light', useNightBoard ? colors.light : (themeObj.coordLightColor || preset.light));
      rootStyle.setProperty('--sq-dark', useNightBoard ? colors.dark : (themeObj.coordDarkColor || preset.dark));
      let hl = useNightBoard ? colors.highlight : (themeObj.highlightColor || preset.highlight || 'rgba(255, 255, 51, 0.5)');
      if (/^#[0-9a-f]{6}$/i.test(hl)) {
        const r = parseInt(hl.slice(1, 3), 16);
        const g = parseInt(hl.slice(3, 5), 16);
        const b = parseInt(hl.slice(5, 7), 16);
        hl = `rgba(${r}, ${g}, ${b}, 0.5)`;
      }
      rootStyle.setProperty('--sq-highlight', hl);

      const effectiveBoardImg = useNightBoard ? getNightDarkBoardDataUri(state) : state.activeBoardImageUrl;
      if (effectiveBoardImg) {
        rootStyle.setProperty('--board-bg-image', `url("${effectiveBoardImg}")`);
        els.board.classList.add('has-board-image');
      } else {
        els.board.classList.remove('has-board-image');
      }
    }

    function populateThemeModal() {
      const pieceSelect = document.getElementById('select-piece-set');
      pieceSelect.innerHTML = '';
      for (const [k, label] of Object.entries(PIECE_SETS)) {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = label;
        if (k === state.activePieceSet) opt.selected = true;
        pieceSelect.appendChild(opt);
      }
      pieceSelect.onchange = async () => {
        const newSet = pieceSelect.value;
        const nextTheme = {
          boardTheme: state.activeTheme,
          boardImageUrl: state.activeBoardImageUrl,
          pieceSet: newSet,
          pieceUrls: buildPieceUrlMapForSet(newSet),
          soundTheme: state.activeSoundTheme
        };
        applySyncedTheme(nextTheme);
        renderBoard();
        await storageSet({ lastSyncedTheme: nextTheme });
      };

      const soundSelect = document.getElementById('select-sound-theme');
      soundSelect.innerHTML = '';
      for (const [k, label] of Object.entries(SOUND_THEMES)) {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = label;
        if (k === state.activeSoundTheme) opt.selected = true;
        soundSelect.appendChild(opt);
      }
      soundSelect.onchange = async () => {
        const newSound = soundSelect.value;
        state.activeSoundUrls = null;
        const nextTheme = {
          boardTheme: state.activeTheme,
          boardImageUrl: state.activeBoardImageUrl,
          pieceSet: state.activePieceSet,
          pieceUrls: state.syncedPieceUrls,
          soundTheme: newSound
        };
        applySyncedTheme(nextTheme);
        soundManager.play('move-self');
        await storageSet({ lastSyncedTheme: nextTheme });
      };

      const grid = document.getElementById('theme-grid');
      grid.innerHTML = '';
      for (const [k, def] of Object.entries(BOARD_THEMES)) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `theme-card${state.activeTheme === k ? ' active' : ''}`;
        card.innerHTML = `<div class="theme-swatch" style="background-image:url('${def.boardImageUrl}')"></div><span>${def.name}</span>`;
        card.onclick = async () => {
          const nextTheme = {
            boardTheme: k,
            boardImageUrl: def.boardImageUrl,
            pieceSet: state.activePieceSet,
            pieceUrls: state.syncedPieceUrls,
            soundTheme: state.activeSoundTheme
          };
          applySyncedTheme(nextTheme);
          renderBoard();
          populateThemeModal();
          soundManager.play('move-self');
          await storageSet({ lastSyncedTheme: nextTheme });
        };
        grid.appendChild(card);
      }
    }

    /* -------------------- Board Rendering & Arrows -------------------- */

    function algebraicToDisplayCoords(alg) {
      const fileIdx = 'abcdefgh'.indexOf(alg[0]);
      const rankIdx = 8 - parseInt(alg[1], 10);
      return {
        col: state.isFlipped ? 7 - fileIdx : fileIdx,
        row: state.isFlipped ? 7 - rankIdx : rankIdx
      };
    }

    let lastHighlightSquares = null; // { from, to }
    let feedbackOverlay = null; // { sq, ok }

    function clearDragGhost() {
      if (state.dragGhostEl) {
        state.dragGhostEl.remove();
        state.dragGhostEl = null;
      }
      if (els.board) {
        els.board.querySelectorAll('.dragging-origin').forEach((el) => el.classList.remove('dragging-origin'));
        els.board.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
      }
    }

    function queueMoveSlideAnimation(mv, reverse = false) {
      if (!mv || !mv.from || !mv.to) return;
      if (state.skipNextSlideAnim) {
        state.skipNextSlideAnim = false;
        state.pendingSlideAnim = null;
        return;
      }
      const now = Date.now();
      if (now - state.lastAnimTs < 70) {
        state.pendingSlideAnim = null;
        return;
      }
      state.lastAnimTs = now;
      const slides = [reverse ? { fromAlg: mv.to, toAlg: mv.from } : { fromAlg: mv.from, toAlg: mv.to }];
      if (mv.isCastle) {
        const rookMap = { K: ['h1', 'f1'], Q: ['a1', 'd1'], k: ['h8', 'f8'], q: ['a8', 'd8'] };
        const rk = rookMap[mv.isCastle];
        if (rk) slides.push(reverse ? { fromAlg: rk[1], toAlg: rk[0] } : { fromAlg: rk[0], toAlg: rk[1] });
      }
      state.pendingSlideAnim = slides;
    }

    function applyPendingSlideAnimation() {
      const slides = state.pendingSlideAnim;
      state.pendingSlideAnim = null;
      if (!slides || !slides.length || !els.board) return;
      const sqPx = els.board.clientWidth / 8;
      if (!sqPx || sqPx < 16) return;

      for (const { fromAlg, toAlg } of slides) {
        const targetSq = els.board.querySelector(`.square[data-sq="${toAlg}"] .piece-wrap`);
        if (!targetSq) continue;
        const fc = algebraicToDisplayCoords(fromAlg);
        const tc = algebraicToDisplayCoords(toAlg);
        const dx = (fc.col - tc.col) * sqPx;
        const dy = (fc.row - tc.row) * sqPx;
        if (dx === 0 && dy === 0) continue;

        targetSq.style.transition = 'none';
        targetSq.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
        targetSq.style.zIndex = '12';
        void targetSq.offsetWidth;
        targetSq.style.transition = 'transform 140ms cubic-bezier(0.2, 0.85, 0.25, 1)';
        targetSq.style.transform = 'translate3d(0, 0, 0)';
        setTimeout(() => {
          if (targetSq.isConnected) {
            targetSq.style.transition = '';
            targetSq.style.transform = '';
            targetSq.style.zIndex = '';
          }
        }, 160);
      }
    }

    function renderBoard() {
      if (!state.currentFen) return;
      const game = new ChessGame(state.currentFen);
      const checkColor = game.inCheck(game.turn) ? game.turn : null;
      const checkKingSq = checkColor ? game.findKing(checkColor) : -1;

      const expectedUci = state.currentPuzzle?.moves?.[state.moveIndex] || null;
      const hintOriginAlg = state.hintLevel >= 1 && expectedUci ? expectedUci.slice(0, 2) : null;

      els.board.innerHTML = '';

      for (let displayRow = 0; displayRow < 8; displayRow++) {
        for (let displayCol = 0; displayCol < 8; displayCol++) {
          const rankIdx = state.isFlipped ? 7 - displayRow : displayRow;
          const fileIdx = state.isFlipped ? 7 - displayCol : displayCol;
          const sq = rankIdx * 8 + fileIdx;
          const alg = sqToAlgebraic(sq);
          const isLight = (rankIdx + fileIdx) % 2 === 0;

          const sqEl = document.createElement('div');
          sqEl.className = `square ${isLight ? 'light' : 'dark'}`;
          sqEl.dataset.sq = alg;

          if (lastHighlightSquares && (lastHighlightSquares.from === alg || lastHighlightSquares.to === alg)) {
            sqEl.classList.add('last-move');
          }
          if (state.selectedSq === alg) {
            sqEl.classList.add('selected');
          }
          if (hintOriginAlg === alg && state.status === 'solving') {
            sqEl.classList.add('hint-origin');
          }
          if (sq === checkKingSq) {
            sqEl.classList.add('in-check');
          }
          const userHl = state.userHighlights.get(alg);
          if (userHl) {
            sqEl.classList.add(`sq-user-hl-${userHl}`);
          }

          if (displayCol === 0) {
            const rLabel = document.createElement('span');
            rLabel.className = 'coord-rank';
            rLabel.textContent = String(8 - rankIdx);
            sqEl.appendChild(rLabel);
          }
          if (displayRow === 7) {
            const fLabel = document.createElement('span');
            fLabel.className = 'coord-file';
            fLabel.textContent = 'abcdefgh'[fileIdx];
            sqEl.appendChild(fLabel);
          }

          const pieceChar = game.board[sq];
          if (pieceChar) {
            const wrap = document.createElement('div');
            wrap.className = 'piece-wrap';
            wrap.innerHTML = getPieceHtml(pieceChar, state.activePieceUrls);
            const img = wrap.querySelector('img.piece-img');
            if (img) {
              img.addEventListener('error', () => {
                wrap.innerHTML = getPieceSvg(pieceChar);
              });
            }
            sqEl.appendChild(wrap);
          }

          if (state.legalTargets.some((m) => m.toAlg === alg)) {
            const ind = document.createElement('div');
            ind.className = pieceChar ? 'legal-capture-ring' : 'legal-dot';
            sqEl.appendChild(ind);
          }

          sqEl.addEventListener('mousedown', (ev) => {
            if (ev.button === 2) {
              ev.preventDefault();
              state.rightDragFrom = alg;
              return;
            }
            if (ev.button === 0 && state.status === 'solving') {
              if (state.userHighlights.size > 0 || state.userArrows.length > 0) {
                clearUserDrawings();
              }
              if (pieceChar && pieceColor(pieceChar) === game.turn && game.turn === state.solverColor) {
                state.dragFromSq = alg;
                state.dragPieceChar = pieceChar;
                state.dragStartX = ev.clientX;
                state.dragStartY = ev.clientY;
                state.dragMoved = false;
              }
            }
          });

          sqEl.addEventListener('mouseenter', () => {
            if (state.dragFromSq && state.dragMoved && state.dragFromSq !== alg) {
              sqEl.classList.add('drag-over');
            }
          });
          sqEl.addEventListener('mouseleave', () => {
            sqEl.classList.remove('drag-over');
          });

          sqEl.addEventListener('mouseup', (ev) => {
            sqEl.classList.remove('drag-over');
            if (ev.button === 2 && state.rightDragFrom) {
              ev.preventDefault();
              const same = state.rightDragFrom === alg;
              const col = same
                ? (ev.shiftKey ? 'green' : ev.altKey ? 'blue' : ev.ctrlKey ? 'yellow' : 'red')
                : (ev.shiftKey ? 'green' : ev.altKey ? 'blue' : ev.ctrlKey ? 'red' : 'orange');
              handleRightClickDraw(state.rightDragFrom, alg, col);
              state.rightDragFrom = null;
              return;
            }
            if (ev.button === 0 && state.dragFromSq && state.dragMoved && state.dragFromSq !== alg && state.status === 'solving') {
              const fromAlg = state.dragFromSq;
              state.dragFromSq = null;
              state.dragPieceChar = null;
              state.dragMoved = false;
              clearDragGhost();
              state.skipNextSlideAnim = true;
              state.suppressNextClick = true;
              setTimeout(() => { state.suppressNextClick = false; }, 60);
              tryMoveFromTo(fromAlg, alg, game);
            } else if (ev.button === 0) {
              state.dragFromSq = null;
              state.dragPieceChar = null;
              state.dragMoved = false;
              clearDragGhost();
            }
          });

          sqEl.addEventListener('click', () => {
            if (state.suppressNextClick) {
              state.suppressNextClick = false;
              return;
            }
            state.dragFromSq = null;
            if (state.status !== 'solving' || game.turn !== state.solverColor) return;
            handleSquareClick(alg, game);
          });

          sqEl.addEventListener('contextmenu', (ev) => ev.preventDefault());
          els.board.appendChild(sqEl);
        }
      }

      // Hint / Best Move arrow (stage 2 while solving, or toggled during post-solve review)
      let arrowPaths = '';
      let activeArrowUci = null;
      if (state.hintLevel >= 2 && expectedUci && state.status === 'solving') {
        activeArrowUci = expectedUci;
      } else if (state.status === 'solved' && state.showPostSolveBestMove && state.currentPuzzle?.moves) {
        const histIdx = state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1);
        const targetMoveIdx = histIdx + 1;
        if (targetMoveIdx >= 0 && targetMoveIdx < state.currentPuzzle.moves.length) {
          activeArrowUci = state.currentPuzzle.moves[targetMoveIdx];
        }
      }
      if (activeArrowUci && activeArrowUci.length >= 4) {
        const from = algebraicToDisplayCoords(activeArrowUci.slice(0, 2));
        const to = algebraicToDisplayCoords(activeArrowUci.slice(2, 4));
        const { d } = buildChessComArrowPath(from.col, from.row, to.col, to.row, { scale: 1.0 });
        if (d) arrowPaths += `<path d="${d}" fill="rgba(150, 188, 75, 0.86)" />`;
      }
      els.arrows.innerHTML = arrowPaths;
      renderUserArrows();

      if (feedbackOverlay && feedbackOverlay.sq) {
        const coords = algebraicToDisplayCoords(feedbackOverlay.sq);
        els.feedbackBadge.style.left = `calc(${(coords.col + 1) * 12.5}% - 16px)`;
        els.feedbackBadge.style.top = `calc(${coords.row * 12.5}% - 10px)`;
        els.feedbackBadge.className = `board-feedback-badge ${feedbackOverlay.ok ? 'ok' : 'bad'}`;
        els.feedbackBadge.textContent = feedbackOverlay.ok ? '✓' : '✕';
      } else {
        els.feedbackBadge.classList.add('hidden');
      }
      applyPendingSlideAnimation();
    }

    function clearUserDrawings() {
      state.userHighlights.clear();
      state.userArrows = [];
      renderUserArrows();
    }

    function handleRightClickDraw(fromAlg, toAlg, color) {
      if (fromAlg === toAlg) {
        if (state.userHighlights.get(fromAlg) === color) state.userHighlights.delete(fromAlg);
        else state.userHighlights.set(fromAlg, color);
        renderBoard();
        return;
      }
      const idx = state.userArrows.findIndex((a) => a.from === fromAlg && a.to === toAlg);
      if (idx >= 0 && state.userArrows[idx].color === color) state.userArrows.splice(idx, 1);
      else if (idx >= 0) state.userArrows[idx].color = color;
      else state.userArrows.push({ from: fromAlg, to: toAlg, color });
      renderUserArrows();
    }

    function renderUserArrows() {
      const colorMap = {
        orange: 'rgba(255, 170, 0, 0.82)',
        red: 'rgba(235, 97, 80, 0.84)',
        green: 'rgba(129, 182, 76, 0.84)',
        blue: 'rgba(82, 176, 220, 0.84)',
        yellow: 'rgba(247, 198, 49, 0.86)'
      };
      let paths = '';
      for (const a of state.userArrows) {
        const from = algebraicToDisplayCoords(a.from);
        const to = algebraicToDisplayCoords(a.to);
        const { d } = buildChessComArrowPath(from.col, from.row, to.col, to.row, { scale: 1.0 });
        if (d) paths += `<path d="${d}" fill="${colorMap[a.color] || colorMap.orange}" />`;
      }
      els.userArrows.innerHTML = paths;
    }

    /* -------------------- Move Input & Promotion Handling -------------------- */

    function handleSquareClick(alg, game) {
      if (state.selectedSq) {
        if (tryMoveFromTo(state.selectedSq, alg, game)) return;
      }

      const sqIdx = algebraicToSq(alg);
      const p = game.board[sqIdx];
      if (p && pieceColor(p) === state.solverColor) {
        state.selectedSq = alg;
        state.legalTargets = game
          .legalMoves()
          .filter((m) => sqToAlgebraic(m.from) === alg)
          .map((m) => ({ ...m, toAlg: sqToAlgebraic(m.to) }));
      } else {
        state.selectedSq = null;
        state.legalTargets = [];
      }
      renderBoard();
    }

    function tryMoveFromTo(fromAlg, toAlg, game) {
      const matching = game
        .legalMoves()
        .filter((m) => sqToAlgebraic(m.from) === fromAlg && sqToAlgebraic(m.to) === toAlg);
      if (matching.length === 0) return false;

      state.selectedSq = null;
      state.legalTargets = [];

      if (matching.length > 1 && matching.some((m) => m.promotion)) {
        openPromotionChooser(fromAlg, toAlg);
        return true;
      }

      submitUserUciMove(matching[0].uci);
      return true;
    }

    function openPromotionChooser(fromAlg, toAlg) {
      state.pendingPromoFrom = fromAlg;
      state.pendingPromoTo = toAlg;
      els.promoChoices.innerHTML = '';
      for (const pieceType of ['q', 'r', 'b', 'n']) {
        const ch = state.solverColor === 'w' ? pieceType.toUpperCase() : pieceType;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'promo-btn';
        btn.innerHTML = getPieceHtml(ch, state.activePieceUrls);
        btn.onclick = () => {
          els.promoOverlay.classList.add('hidden');
          submitUserUciMove(`${fromAlg}${toAlg}${pieceType}`);
        };
        els.promoChoices.appendChild(btn);
      }
      els.promoOverlay.onclick = (ev) => {
        if (ev.target === els.promoOverlay) {
          els.promoOverlay.classList.add('hidden');
          state.pendingPromoFrom = null;
          state.pendingPromoTo = null;
        }
      };
      els.promoOverlay.classList.remove('hidden');
    }

    /* -------------------- Puzzle Selection & Progression -------------------- */

    function getMatchingThemedPuzzles() {
      let pool = state.bankPuzzles;
      if (state.themeFilter !== 'all') {
        pool = pool.filter((p) => p.themeNames.includes(state.themeFilter));
      }
      if (state.difficultyFilter !== 'all') {
        const [minS, maxS] = state.difficultyFilter.split('-').map(Number);
        pool = pool.filter((p) => p.rating >= minS && p.rating <= maxS);
      }
      return pool;
    }

    function updateMistakesTabUi() {
      const n = state.mistakePuzzles.length;
      if (els.modeTabMistakes) {
        els.modeTabMistakes.textContent = n > 0 ? `Mistakes (${n})` : 'Mistakes';
      }
      if (els.mistakesBankCount) {
        els.mistakesBankCount.textContent = `${n} saved`;
      }
    }

    function pickNextLocalPuzzle() {
      if (state.mode === 'mistakes') {
        if (state.mistakePuzzles.length === 0) return null;
        const pool =
          state.mistakePuzzles.length > 1 && state.currentPuzzle
            ? state.mistakePuzzles.filter((p) => p.id !== state.currentPuzzle.id)
            : state.mistakePuzzles;
        const unsolved = pool.filter((p) => !(p.solvedCount > 0));
        if (unsolved.length > 0) {
          return unsolved[Math.floor(Math.random() * unsolved.length)];
        }
        const sorted = [...pool].sort(
          (a, b) => (a.solvedCount || 0) - (b.solvedCount || 0) || (a.lastSolvedAt || 0) - (b.lastSolvedAt || 0)
        );
        const topSlice = sorted.slice(0, Math.min(5, sorted.length));
        return topSlice[Math.floor(Math.random() * topSlice.length)];
      }

      if (state.bankPuzzles.length === 0) return null;

      if (state.mode === 'rush' && state.rushActive) {
        // Escalating Rush curve: starts ~650, climbs +55 rating per solved puzzle
        const target = Math.min(2750, 650 + state.rushScore * 55);
        const candidates = state.bankPuzzles.filter(
          (p) => !state.solvedIds.has(p.id) && Math.abs(p.rating - target) <= 180
        );
        const list = candidates.length > 0 ? candidates : state.bankPuzzles;
        return list[Math.floor(Math.random() * list.length)];
      }

      if (state.mode === 'themes') {
        const matching = getMatchingThemedPuzzles();
        const unseen = matching.filter((p) => !state.solvedIds.has(p.id));
        const pool = unseen.length > 0 ? unseen : (matching.length > 0 ? matching : state.bankPuzzles);
        return pool[Math.floor(Math.random() * pool.length)];
      }

      // Rated Adaptive: pick puzzle within ±160 of userRating (expanding if needed)
      for (const windowSpan of [140, 260, 450, 3000]) {
        const candidates = state.bankPuzzles.filter(
          (p) => !state.solvedIds.has(p.id) && Math.abs(p.rating - state.userRating) <= windowSpan
        );
        if (candidates.length > 0) {
          return candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
      return state.bankPuzzles[Math.floor(Math.random() * state.bankPuzzles.length)];
    }

    function setBanner(kind, icon, headline, subtext) {
      els.statusBanner.className = `status-banner ${kind}`;
      els.statusIcon.textContent = icon;
      els.statusHeadline.textContent = headline;
      els.statusSubtext.textContent = subtext;
    }

    function updateStatsHeader(delta = null) {
      els.userRatingVal.textContent = String(state.userRating);
      els.streakPill.textContent = `🔥 Streak: ${state.streak}`;
      els.solvedTotalLabel.textContent = `Solved: ${state.totalSolved}`;

      if (delta !== null && state.mode === 'rated') {
        els.userRatingDelta.textContent = delta >= 0 ? `+${delta}` : String(delta);
        els.userRatingDelta.className = `ur-delta ${delta >= 0 ? 'pos' : 'neg'}`;
      } else {
        els.userRatingDelta.classList.add('hidden');
      }
    }

    function stepSolvedHistoryTo(targetIdx) {
      if (state.status !== 'solved' || !state.currentPuzzle || state.playedSanHistory.length === 0) return;
      const clamped = Math.max(-1, Math.min(state.playedSanHistory.length - 1, targetIdx));
      const prevIdx = state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1);
      state.reviewHistoryIdx = clamped;
      state.showPostSolveBestMove = false;
      feedbackOverlay = null;

      if (clamped < 0) {
        state.currentFen = state.currentPuzzle.fen;
        lastHighlightSquares = null;
      } else {
        const entry = state.playedSanHistory[clamped];
        state.currentFen = entry.fenAfter;
        lastHighlightSquares = entry.from && entry.to ? { from: entry.from, to: entry.to } : null;
        if (clamped > prevIdx && entry.moveResult) {
          soundManager.playMove(entry.moveResult, { isOpponent: entry.color !== state.solverColor });
        }
      }
      renderMovesHistory();
      renderBoard();
    }

    function renderMovesHistory() {
      els.puzzleMovesList.innerHTML = '';
      const list = state.playedSanHistory;
      if (list.length === 0) return;

      const isSolved = state.status === 'solved';
      const activeIdx = isSolved ? (state.reviewHistoryIdx ?? (list.length - 1)) : (list.length - 1);

      const cellClasses = (idx) => {
        const parts = ['move-cell'];
        if (isSolved) {
          parts.push('clickable');
          if (idx === activeIdx) parts.push('active-step');
        } else if (idx === list.length - 1) {
          parts.push('latest');
        }
        return parts.join(' ');
      };

      let i = 0;
      while (i < list.length) {
        const first = list[i];
        const row = document.createElement('div');
        row.className = 'move-pair-row';

        if (first.color === 'b' && i === 0) {
          const idx0 = i;
          row.innerHTML = `
            <span class="move-num">${first.moveNum}...</span>
            <span class="move-cell">...</span>
            <span class="${cellClasses(idx0)}" data-hist-idx="${idx0}">${formatSanFigurine(first.san, 'b')}</span>
          `;
          i += 1;
        } else {
          const idxW = i;
          const idxB = i + 1;
          const second = list[idxB];
          row.innerHTML = `
            <span class="move-num">${first.moveNum}.</span>
            <span class="${cellClasses(idxW)}" data-hist-idx="${idxW}">${formatSanFigurine(first.san, 'w')}</span>
            <span class="${second ? cellClasses(idxB) : 'move-cell'}" ${second ? `data-hist-idx="${idxB}"` : ''}>${second ? formatSanFigurine(second.san, 'b') : ''}</span>
          `;
          i += 2;
        }

        if (isSolved) {
          row.querySelectorAll('[data-hist-idx]').forEach((cell) => {
            cell.addEventListener('click', () => {
              stepSolvedHistoryTo(Number(cell.dataset.histIdx));
            });
          });
        }

        els.puzzleMovesList.appendChild(row);
      }
    }

    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function formatSanFigurine(san, color) {
      if (!san) return '';
      const first = san[0];
      if ('KQRBN'.includes(first)) {
        return `<span class="move-figurine">${getFigurineSvg(first, color, 14)}</span><span>${escapeHtml(san.slice(1))}</span>`;
      }
      return escapeHtml(san);
    }

    function revealThemeTags(puzzle) {
      if (!puzzle || !puzzle.themeNames?.length) {
        els.solvedThemesWrap.classList.add('hidden');
        return;
      }
      els.solvedThemesList.innerHTML = puzzle.themeNames
        .map((t) => `<span class="theme-tag">${escapeHtml(THEME_LABELS[t] || t)}</span>`)
        .join('');
      els.solvedThemesWrap.classList.remove('hidden');
    }

    function loadPuzzleObject(puzzle) {
      if (!puzzle) return;
      const sid = ++state.puzzleSessionId;
      clearDragGhost();
      state.dragFromSq = null;
      state.dragMoved = false;
      state.suppressNextClick = false;
      state.pendingSlideAnim = null;
      clearUserDrawings();
      els.promoOverlay.classList.add('hidden');
      state.retryPosition = null;
      state.currentPuzzle = puzzle;
      state.currentFen = puzzle.fen;
      state.puzzleStartFenAfterSetup = null;
      state.moveIndex = 0;
      state.playedSanHistory = [];
      state.reviewHistoryIdx = null;
      state.status = 'animating';
      state.hadMistakeOnCurrent = false;
      state.hintLevel = 0;
      state.showPostSolveBestMove = false;
      state.selectedSq = null;
      state.legalTargets = [];
      lastHighlightSquares = null;
      feedbackOverlay = null;
      if (els.postSolveStepper) els.postSolveStepper.classList.add('hidden');

      // Solver color is the side to move AFTER puzzle.moves[0]
      const initialTurn = (puzzle.fen.split(' ')[1] || 'w') === 'w' ? 'w' : 'b';
      state.solverColor = initialTurn === 'w' ? 'b' : 'w';
      state.isFlipped = state.solverColor === 'b';

      const isPersonalMistake = String(puzzle.id || '').startsWith('my_') || Boolean(puzzle.meta);
      els.puzzleIdPill.textContent = isPersonalMistake ? 'MY GAME' : `#${puzzle.id}`;
      els.puzzleRatingLabel.textContent =
        state.mode === 'rated' && !state.rushActive ? 'Rating: ? (Hidden until solved)' : `Rating: ${puzzle.rating}`;
      if (puzzle.id && puzzle.id !== 'daily' && !isPersonalMistake) {
        els.lichessLink.href = `https://lichess.org/training/${encodeURIComponent(puzzle.id)}`;
        els.lichessLink.classList.remove('hidden');
      } else {
        els.lichessLink.classList.add('hidden');
      }

      if (isPersonalMistake && puzzle.meta && els.mistakesSourceDesc) {
        const m = puzzle.meta;
        els.mistakesSourceDesc.textContent =
          `${m.white || 'White'} vs ${m.black || 'Black'} · Move ${m.moveNumber || '?'} (Played ${m.playedSan || '?'} — ${m.classLabel || 'Mistake'})`;
      }

      els.turnDot.className = `turn-dot ${state.solverColor === 'w' ? 'white' : 'black'}`;
      els.turnLabel.textContent = state.solverColor === 'w' ? 'White to Move' : 'Black to Move';

      els.btnNextPuzzle.classList.remove('hidden');
      els.btnPostBestMove?.classList.remove('hidden');
      els.solvingControls.classList.remove('hidden');
      els.btnRetry.classList.add('hidden');
      els.postSolveControls.classList.add('hidden');
      if (state.mode === 'themes' && state.themeFilter !== 'all') {
        revealThemeTags(puzzle);
      } else {
        els.solvedThemesWrap.classList.add('hidden');
      }

      updateStatsHeader(null);
      renderMovesHistory();
      renderBoard();

      const sideName = state.solverColor === 'w' ? 'White' : 'Black';
      setBanner('prompt', '★', `${sideName} to Move`, '');

      // Auto-play opponent's setup move (moves[0]) after a crisp 360ms beat
      setTimeout(() => {
        if (state.puzzleSessionId !== sid || state.currentPuzzle !== puzzle) return;
        const g = new ChessGame(state.currentFen);
        const moveNum = parseInt(state.currentFen.split(' ')[5], 10) || 1;
        const setupRes = g.move(puzzle.moves[0]);
        if (!setupRes) return;

        state.currentFen = setupRes.fenAfter;
        state.puzzleStartFenAfterSetup = setupRes.fenAfter;
        state.moveIndex = 1;
        state.status = 'solving';
        lastHighlightSquares = { from: setupRes.from, to: setupRes.to };
        queueMoveSlideAnimation(setupRes, false);
        state.playedSanHistory.push({
          san: setupRes.san,
          color: setupRes.color,
          moveNum,
          fenAfter: setupRes.fenAfter,
          from: setupRes.from,
          to: setupRes.to,
          moveResult: setupRes
        });
        soundManager.playMove(setupRes, { isOpponent: true });
        const promptSub = isPersonalMistake && puzzle.meta?.playedSan
          ? `Played ${puzzle.meta.playedSan} in game — find the best move.`
          : '';
        setBanner('prompt', '★', `Find the best move for ${sideName}`, promptSub);
        renderMovesHistory();
        renderBoard();
      }, 360);
    }

    function computeEloDelta(userR, puzzleR, won) {
      const expected = 1 / (1 + Math.pow(10, (puzzleR - userR) / 400));
      const k = 28;
      return Math.round(k * ((won ? 1 : 0) - expected));
    }

    function submitUserUciMove(playedUci) {
      if (state.mode === 'rush' && (!state.rushActive || rushExpired())) return;
      if (!state.currentPuzzle || state.status !== 'solving') return;
      const expectedUci = state.currentPuzzle.moves[state.moveIndex];
      const fenBefore = state.currentFen;
      const moveNum = parseInt(fenBefore.split(' ')[5], 10) || 1;

      const check = evaluatePuzzleUserMove(fenBefore, expectedUci, playedUci);
      if (!check.valid) {
        renderBoard();
        return;
      }

      const mv = check.moveResult;
      state.hintLevel = 0;
      queueMoveSlideAnimation(mv, false);

      if (!check.solvedStep) {
        // Save the current step, including the opponent's last highlight.
        const retry = { fen: fenBefore, highlight: lastHighlightSquares };
        state.currentFen = mv.fenAfter;
        lastHighlightSquares = { from: mv.from, to: mv.to };
        feedbackOverlay = { sq: mv.to, ok: false };
        soundManager.playMove(mv, { isOpponent: false });

        let ratingDelta = null;
        if (!state.hadMistakeOnCurrent) {
          state.hadMistakeOnCurrent = true;
          state.streak = 0;
          if (state.mode === 'rated') {
            ratingDelta = Math.min(-4, computeEloDelta(state.userRating, state.currentPuzzle.rating, false));
            state.userRating = Math.max(400, state.userRating + ratingDelta);
            els.puzzleRatingLabel.textContent = `Rating: ${state.currentPuzzle.rating}`;
          }
          savePuzzleProgress();
        }

        if (state.mode === 'rush' && state.rushActive) {
          state.status = 'wrong';
          renderBoard();
          handleRushStrike();
          return;
        }

        state.status = 'wrong';
        state.retryPosition = retry;
        els.btnRetry.classList.remove('hidden');
        updateStatsHeader(ratingDelta);
        setBanner('wrong', '✕', `${mv.san} is not the best move`, 'Click Retry to try again, or Hint for a clue.');
        renderBoard();
        setTimeout(() => {
          if (state.retryPosition === retry) retryFromMistake();
        }, 700);
        return;
      }

      // Correct move!
      state.currentFen = mv.fenAfter;
      lastHighlightSquares = { from: mv.from, to: mv.to };
      feedbackOverlay = { sq: mv.to, ok: true };
      state.playedSanHistory.push({
        san: mv.san,
        color: mv.color,
        moveNum,
        fenAfter: mv.fenAfter,
        from: mv.from,
        to: mv.to,
        moveResult: mv
      });
      state.moveIndex++;
      soundManager.playMove(mv, { isOpponent: false });
      renderMovesHistory();
      renderBoard();

      const finishedAll = check.isAltMate || state.moveIndex >= state.currentPuzzle.moves.length;
      if (finishedAll) {
        completeCurrentPuzzle(true);
        return;
      }

      // Play opponent's forced reply after 380ms
      const sidReply = state.puzzleSessionId;
      state.status = 'animating';
      setBanner('prompt', '✓', 'Good move! Keep going...', 'Waiting for opponent reply...');
      setTimeout(() => {
        if (state.puzzleSessionId !== sidReply || !state.currentPuzzle) return;
        const oppUci = state.currentPuzzle.moves[state.moveIndex];
        const g = new ChessGame(state.currentFen);
        const oppNum = parseInt(state.currentFen.split(' ')[5], 10) || 1;
        const oppMv = g.move(oppUci);
        if (!oppMv) {
          completeCurrentPuzzle(true);
          return;
        }
        state.currentFen = oppMv.fenAfter;
        state.moveIndex++;
        lastHighlightSquares = { from: oppMv.from, to: oppMv.to };
        feedbackOverlay = null;
        queueMoveSlideAnimation(oppMv, false);
        state.playedSanHistory.push({
          san: oppMv.san,
          color: oppMv.color,
          moveNum: oppNum,
          fenAfter: oppMv.fenAfter,
          from: oppMv.from,
          to: oppMv.to,
          moveResult: oppMv
        });
        state.status = 'solving';
        soundManager.playMove(oppMv, { isOpponent: true });
        setBanner('prompt', '★', 'Your turn — finish the combination!', 'Find the next forcing move.');
        renderMovesHistory();
        renderBoard();
      }, 380);
    }

    function retryFromMistake() {
      if (state.status !== 'wrong' || !state.retryPosition) return;
      state.currentFen = state.retryPosition.fen;
      lastHighlightSquares = state.retryPosition.highlight;
      state.retryPosition = null;
      state.status = 'solving';
      feedbackOverlay = null;
      els.btnRetry.classList.add('hidden');
      setBanner('prompt', '↻', 'Try another move!', 'Look for checks, captures, and threats.');
      renderBoard();
    }

    function completeCurrentPuzzle(solvedByUser) {
      if (state.mode === 'rush' && (!state.rushActive || rushExpired())) return;
      state.status = 'solved';
      state.reviewHistoryIdx = Math.max(0, state.playedSanHistory.length - 1);
      const puz = state.currentPuzzle;
      els.puzzleRatingLabel.textContent = `Rating: ${puz.rating}`;
      revealThemeTags(puz);

      if (state.mode === 'rush' && state.rushActive) {
        // Revealing the answer used to strand a running clock on the
        // post-solve controls. Assisted puzzles advance without a point.
        const earned = solvedByUser && !state.hadMistakeOnCurrent;
        if (earned) {
          state.rushScore++;
          state.solvedIds.add(puz.id);
        } else {
          setBanner('prompt', '↪', 'Practice only', 'No point for an assisted solve. Next puzzle coming up.');
        }
        updateRushHud();
        const sidRush = state.puzzleSessionId;
        setTimeout(() => {
          if (state.puzzleSessionId !== sidRush || !state.rushActive) return;
          loadPuzzleObject(pickNextLocalPuzzle());
        }, earned ? 380 : 1250);
        return;
      }

      let delta = null;
      if (solvedByUser) {
        state.solvedIds.add(puz.id);
        state.totalSolved++;
        if (!state.hadMistakeOnCurrent && state.hintLevel === 0) {
          state.streak++;
          if (state.mode === 'rated') {
            delta = Math.max(4, computeEloDelta(state.userRating, puz.rating, true));
            state.userRating += delta;
          }
          if (state.mode === 'mistakes') {
            const idx = state.mistakePuzzles.findIndex((item) => item.id === puz.id);
            if (idx >= 0) {
              state.mistakePuzzles[idx] = {
                ...state.mistakePuzzles[idx],
                solvedCount: (state.mistakePuzzles[idx].solvedCount || 0) + 1,
                lastSolvedAt: Date.now()
              };
              storageSet({ myMistakePuzzles: state.mistakePuzzles }).catch(() => {});
            }
          }
        }
        savePuzzleProgress();
        setBanner(
          'solved',
          '✓',
          delta ? `Puzzle Solved! (+${delta})` : 'Puzzle Solved!',
          'Use ←/→ to review moves, or press Space / Enter for Next Puzzle.'
        );
      } else {
        setBanner('prompt', '👁', 'Solution Revealed', 'Use ←/→ to step through the tactic, or open Stockfish 19 Analysis.');
      }

      if (els.postSolveStepper && state.playedSanHistory.length > 0) {
        els.postSolveStepper.classList.remove('hidden');
      }
      renderMovesHistory();
      updateStatsHeader(delta);
      els.solvingControls.classList.add('hidden');
      els.postSolveControls.classList.remove('hidden');
    }

    function showHint() {
      if (state.status !== 'solving' || !state.currentPuzzle) return;
      state.hadMistakeOnCurrent = true;
      state.hintLevel = Math.min(2, state.hintLevel + 1);
      if (state.hintLevel === 1) {
        setBanner('prompt', '💡', 'Hint: Piece Highlighted', 'Click Hint again to reveal the exact destination arrow.');
      } else {
        setBanner('prompt', '💡', 'Hint: Best Move Arrow Shown', 'Execute the highlighted move on the board.');
      }
      renderBoard();
    }

    function showBestMove() {
      if (!state.currentPuzzle || !state.currentFen) return;

      if (state.status === 'solving') {
        const best = getPuzzleBestMoveForStep(state.currentPuzzle, state.moveIndex, state.currentFen);
        if (!best) return;
        state.hadMistakeOnCurrent = true;
        state.hintLevel = 2;
        const moveText = best.san ? `${best.san} (${best.from}→${best.to})` : `${best.from}→${best.to}`;
        setBanner('prompt', '🎯', 'Best Move Revealed', `Play ${moveText} to solve the puzzle.`);
        renderBoard();
        return;
      }

      if (state.status === 'solved' && state.playedSanHistory.length > 0) {
        const curHistIdx = state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1);
        // If at the final ply of the puzzle, step back 1 ply so we can highlight the winning move arrow
        if (curHistIdx + 1 >= state.currentPuzzle.moves.length && state.playedSanHistory.length >= 2) {
          stepSolvedHistoryTo(state.playedSanHistory.length - 2);
          state.showPostSolveBestMove = true;
        } else {
          state.showPostSolveBestMove = !state.showPostSolveBestMove;
        }
        const activeHistIdx = state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1);
        const targetIdx = activeHistIdx + 1;
        const best = getPuzzleBestMoveForStep(state.currentPuzzle, targetIdx, state.currentFen);
        if (state.showPostSolveBestMove && best) {
          const moveText = best.san ? `${best.san} (${best.from}→${best.to})` : `${best.from}→${best.to}`;
          setBanner('prompt', '🎯', 'Best Move Shown', `Best move from this position: ${moveText}`);
        }
        renderBoard();
      }
    }

    function playOutSolution() {
      if (!state.currentPuzzle || state.status !== 'solving') return;
      const sid = ++state.puzzleSessionId;
      state.hadMistakeOnCurrent = true;
      if (!state.rushActive) {
        state.streak = 0;
        updateStatsHeader(null);
        savePuzzleProgress();
      }
      state.status = 'animating';
      feedbackOverlay = null;

      const stepNext = () => {
        if (state.puzzleSessionId !== sid) return;
        if (!state.currentPuzzle || state.moveIndex >= state.currentPuzzle.moves.length) {
          completeCurrentPuzzle(false);
          return;
        }
        const uci = state.currentPuzzle.moves[state.moveIndex];
        const g = new ChessGame(state.currentFen);
        const moveNum = parseInt(state.currentFen.split(' ')[5], 10) || 1;
        const mv = g.move(uci);
        if (!mv) {
          completeCurrentPuzzle(false);
          return;
        }
        state.currentFen = mv.fenAfter;
        state.moveIndex++;
        lastHighlightSquares = { from: mv.from, to: mv.to };
        state.playedSanHistory.push({
          san: mv.san,
          color: mv.color,
          moveNum,
          fenAfter: mv.fenAfter,
          from: mv.from,
          to: mv.to,
          moveResult: mv
        });
        soundManager.playMove(mv, { isOpponent: mv.color !== state.solverColor });
        queueMoveSlideAnimation(mv, false);
        renderMovesHistory();
        renderBoard();
        setTimeout(stepNext, 520);
      };

      stepNext();
    }

    /* -------------------- Puzzle Rush Mode -------------------- */

    function updateRushHud() {
      els.rushScorePill.textContent = `Score: ${state.rushScore}`;
      els.rushStrikes.textContent = '✕'.repeat(state.rushStrikes);
      if (state.rushVariant === 'survival') {
        els.rushTimerPill.textContent = '∞';
      } else {
        const m = Math.floor(state.rushSecondsLeft / 60);
        const s = state.rushSecondsLeft % 60;
        els.rushTimerPill.textContent = `${m}:${String(s).padStart(2, '0')}`;
      }
      els.bestRush3m.textContent = `Best: ${state.rushBests['3m'] || 0}`;
      els.bestRush5m.textContent = `Best: ${state.rushBests['5m'] || 0}`;
      els.bestRushSurvival.textContent = `Best: ${state.rushBests.survival || 0}`;
    }

    function rushExpired() {
      if (!state.rushActive || state.rushDeadline === null) return false;
      const left = rushSecondsRemaining(state.rushDeadline, performance.now());
      if (left !== state.rushSecondsLeft) {
        state.rushSecondsLeft = left;
        updateRushHud();
      }
      if (left > 0) return false;
      finishPuzzleRush('Time is up!');
      return true;
    }

    function startPuzzleRush() {
      stopPuzzleRush(false);
      state.rushActive = true;
      state.rushScore = 0;
      state.rushStrikes = 0;
      state.rushSecondsLeft = state.rushVariant === '5m' ? 300 : 180;
      els.rushHud.classList.remove('hidden');
      els.panelRushConfig.classList.add('hidden');
      updateRushHud();

      if (state.rushVariant !== 'survival') {
        state.rushDeadline = performance.now() + state.rushSecondsLeft * 1000;
        state.rushTimer = setInterval(rushExpired, 250);
      }

      loadPuzzleObject(pickNextLocalPuzzle());
    }

    function handleRushStrike() {
      state.rushStrikes++;
      updateRushHud();
      if (state.rushStrikes >= 3) {
        finishPuzzleRush('3 Strikes — Run Complete!');
        return;
      }
      setBanner('wrong', '✕', `Strike ${state.rushStrikes}/3!`, 'Moving to next Rush puzzle...');
      const sidStrike = state.puzzleSessionId;
      setTimeout(() => {
        if (state.puzzleSessionId !== sidStrike || !state.rushActive) return;
        loadPuzzleObject(pickNextLocalPuzzle());
      }, 650);
    }

    function stopPuzzleRush(showConfig = true) {
      state.puzzleSessionId++;
      if (state.rushTimer) {
        clearInterval(state.rushTimer);
        state.rushTimer = null;
      }
      state.rushActive = false;
      state.rushDeadline = null;
      els.rushHud.classList.add('hidden');
      if (showConfig && state.mode === 'rush') {
        els.panelRushConfig.classList.remove('hidden');
      }
    }

    function finishPuzzleRush(reason) {
      const score = state.rushScore;
      const v = state.rushVariant;
      const isRecord = score > (state.rushBests[v] || 0);
      if (isRecord) state.rushBests[v] = score;
      savePuzzleProgress();
      stopPuzzleRush(true);
      state.status = 'finished';
      state.selectedSq = null;
      state.legalTargets = [];
      state.hintLevel = 0;
      state.pendingSlideAnim = null;
      els.promoOverlay.classList.add('hidden');
      clearDragGhost();
      state.dragFromSq = null;
      renderBoard();
      updateRushHud();
      soundManager.play('game-end');
      setBanner(
        'solved',
        '🏆',
        `${reason} Final Score: ${score}${isRecord ? ' (New Best!)' : ''}`,
        'Select a Rush mode below to play again!'
      );
      els.solvingControls.classList.add('hidden');
      // The Rush panel already provides the restart button. Keep analysis
      // available, but don't offer a next puzzle or hints after time expires.
      els.btnNextPuzzle.classList.add('hidden');
      els.btnPostBestMove?.classList.add('hidden');
      els.postSolveControls.classList.remove('hidden');
    }

    /* -------------------- Live Lichess Public API Fetching -------------------- */

    async function fetchLiveLichessPuzzle(endpoint) {
      if (state.liveApiSession === state.puzzleSessionId) return;
      const now = Date.now();
      if (now < state.liveApiCooldownUntil) {
        const waitSec = Math.ceil((state.liveApiCooldownUntil - now) / 1000);
        els.liveApiNote.textContent = `Rate-limit cooldown (${waitSec}s) — loaded from local 4,250 CC0 bank instead.`;
        loadPuzzleObject(pickNextLocalPuzzle());
        return;
      }

      state.liveApiSession = state.puzzleSessionId;
      const reqMode = state.mode;
      const reqSessionId = state.puzzleSessionId;
      els.liveApiNote.textContent = `Fetching live puzzle from lichess.org/api/puzzle/${endpoint}...`;
      try {
        const res = await fetch(`https://lichess.org/api/puzzle/${endpoint}`, {
          headers: { Accept: 'application/json' }
        });
        if (state.mode !== reqMode || state.puzzleSessionId !== reqSessionId) return;
        if (res.status === 429) {
          state.liveApiCooldownUntil = Date.now() + 60000;
          throw new Error('HTTP 429 rate limit (cooling down 60s)');
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        if (state.mode !== reqMode || state.puzzleSessionId !== reqSessionId) return;
        const parsed = parseLichessApiPuzzleJson(data);
        if (!parsed) {
          throw new Error('Could not parse live puzzle PGN');
        }
        els.liveApiNote.textContent = `Loaded live Lichess ${endpoint === 'daily' ? 'Daily ' : ''}Puzzle #${parsed.id} (Rating ${parsed.rating})!`;
        loadPuzzleObject(parsed);
      } catch (err) {
        if (state.mode !== reqMode || state.puzzleSessionId !== reqSessionId) return;
        els.liveApiNote.textContent = `Offline / API fallback (${err.message}) — loaded verified local CC0 puzzle.`;
        loadPuzzleObject(pickNextLocalPuzzle());
      } finally {
        if (state.liveApiSession === reqSessionId) state.liveApiSession = null;
      }
    }

    /* -------------------- Mode Switching & Boot -------------------- */

    function switchMode(newMode) {
      state.puzzleSessionId++;
      if (state.rushActive) stopPuzzleRush(false);
      state.mode = newMode;
      state.status = 'idle';
      state.selectedSq = null;
      state.legalTargets = [];
      state.hintLevel = 0;
      els.postSolveStepper?.classList.add('hidden');
      if (state.currentFen) renderBoard();
      state.retryPosition = null;
      els.promoOverlay.classList.add('hidden');
      els.solvingControls.classList.add('hidden');
      els.postSolveControls.classList.add('hidden');
      document.querySelectorAll('.mode-tab').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mode === newMode);
      });
      if (els.panelMistakesInfo) els.panelMistakesInfo.classList.toggle('hidden', newMode !== 'mistakes');
      els.panelThemesConfig.classList.toggle('hidden', newMode !== 'themes');
      els.panelRushConfig.classList.toggle('hidden', newMode !== 'rush');
      els.panelDailyConfig.classList.toggle('hidden', newMode !== 'daily');

      if (newMode === 'daily') {
        fetchLiveLichessPuzzle('daily');
      } else if (newMode === 'rush') {
        updateRushHud();
        setBanner('prompt', '⚡', 'Puzzle Rush — Unlimited & Free', 'Solve as many puzzles as you can before 3 strikes or the clock runs out!');
      } else if (newMode === 'mistakes') {
        updateMistakesTabUi();
        if (state.mistakePuzzles.length === 0) {
          if (els.mistakesSourceDesc) {
            els.mistakesSourceDesc.textContent =
              'Review any finished Chess.com game in Local Game Review — your Blunders, Mistakes, and Misses are automatically saved here as playable puzzles!';
          }
          setBanner(
            'prompt',
            '🎯',
            'No Personal Mistakes Saved Yet',
            'Run Game Review on a Chess.com game to automatically build puzzles from your own games!'
          );
        } else {
          loadPuzzleObject(pickNextLocalPuzzle());
        }
      } else {
        loadPuzzleObject(pickNextLocalPuzzle());
      }
    }

    function populateThemeDropdown() {
      const counts = new Map();
      for (const p of state.bankPuzzles) {
        for (const t of p.themeNames) {
          counts.set(t, (counts.get(t) || 0) + 1);
        }
      }

      els.selectThemeFilter.innerHTML = `<option value="all">All Tactical &amp; Endgame Themes (${state.bankPuzzles.length.toLocaleString()})</option>`;
      const sortedThemes = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
      for (const [t, c] of sortedThemes) {
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = `${THEME_LABELS[t] || t} (${c})`;
        els.selectThemeFilter.appendChild(opt);
      }
    }

    function updateFilterMatchLabel() {
      const m = getMatchingThemedPuzzles();
      els.themeMatchCount.textContent = `${m.length.toLocaleString()} matching verified CC0 puzzles`;
    }

    function openUrlInSameWindowNewTab(targetUrl) {
      if (typeof chrome !== 'undefined' && chrome.tabs?.query && chrome.tabs?.create) {
        chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
          const opts = { url: targetUrl, active: true };
          if (tab && typeof tab.windowId === 'number') opts.windowId = tab.windowId;
          if (tab && typeof tab.index === 'number') opts.index = tab.index + 1;
          chrome.tabs.create(opts);
        }).catch(() => window.open(targetUrl, '_blank'));
      } else {
        window.open(targetUrl, '_blank');
      }
    }

    async function initPuzzlesApp() {
      const stored = await storageGet(['puzzleStats', 'lastSyncedTheme', 'reviewSettings', 'myMistakePuzzles']);
      if (stored.reviewSettings && stored.reviewSettings.playSounds === false) {
        state.playSounds = false;
      }
      Object.assign(state, window.CLGRNight.options(stored.reviewSettings));
      let editorWrites = Promise.resolve();
      let pendingNightWrites = 0;
      state.nightEditor = window.createNightEditor(document.getElementById('puzzle-night-editor'),
        document.getElementById('puzzle-night'), state, (next) => {
          Object.assign(state, next);
          applySyncedTheme(state.lastSyncedThemeObj);
          renderBoard();
          pendingNightWrites++;
          editorWrites = editorWrites.then(async () => {
            const cur = await storageGet(['reviewSettings']);
            await storageSet({ reviewSettings: { ...cur.reviewSettings, ...next } });
          }).catch((err) => console.warn('Could not save board settings', err))
            .finally(() => { pendingNightWrites--; });
        });
      if (Array.isArray(stored.myMistakePuzzles)) {
        state.mistakePuzzles = stored.myMistakePuzzles;
      }
      if (stored.puzzleStats) {
        const ps = stored.puzzleStats;
        if (typeof ps.userRating === 'number') state.userRating = ps.userRating;
        if (typeof ps.streak === 'number') state.streak = ps.streak;
        if (typeof ps.totalSolved === 'number') state.totalSolved = ps.totalSolved;
        if (Array.isArray(ps.solvedIds)) state.solvedIds = new Set(ps.solvedIds);
        if (ps.rushBests) state.rushBests = { ...state.rushBests, ...ps.rushBests };
      }

      if (stored.lastSyncedTheme) {
        applySyncedTheme(stored.lastSyncedTheme);
      } else {
        applySyncedTheme({ boardTheme: 'green', pieceSet: 'neo', soundTheme: 'default' });
      }

      // Load bundled 4,250 Lichess CC0 puzzles (guarded so UI listeners still bind on error)
      try {
        const res = await fetch('data/lichess-puzzles.json');
        const bank = await res.json();
        state.bankThemes = bank.themes || [];
        state.bankPuzzles = (bank.puzzles || []).map(([id, fen, movesStr, rating, themeIdxArr]) => ({
          id,
          fen,
          moves: movesStr.split(' '),
          rating,
          themeNames: (themeIdxArr || []).map((idx) => state.bankThemes[idx]).filter(Boolean)
        }));
      } catch (err) {
        console.warn('[CLGR Puzzles] Failed to load local puzzle bank:', err);
        state.bankThemes = [];
        state.bankPuzzles = [];
      }

      els.bankCountPill.textContent = state.bankPuzzles.length.toLocaleString();
      populateThemeDropdown();
      updateFilterMatchLabel();
      updateMistakesTabUi();
      updateRushHud();
      updateStatsHeader(null);

      if (els.btnStepPrev) {
        els.btnStepPrev.addEventListener('click', () => {
          stepSolvedHistoryTo((state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1)) - 1);
        });
      }
      if (els.btnStepNext) {
        els.btnStepNext.addEventListener('click', () => {
          stepSolvedHistoryTo((state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1)) + 1);
        });
      }
      if (els.boardWrapper) {
        els.boardWrapper.addEventListener(
          'wheel',
          (ev) => {
            if (state.status !== 'solved' || state.playedSanHistory.length === 0) return;
            ev.preventDefault();
            const now = Date.now();
            if (now - state.lastWheelTs < 55) return;
            state.lastWheelTs = now;
            const cur = state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1);
            if (ev.deltaY < 0) stepSolvedHistoryTo(cur - 1);
            else if (ev.deltaY > 0) stepSolvedHistoryTo(cur + 1);
          },
          { passive: false }
        );
      }

      // Event Listeners
      document.querySelectorAll('.mode-tab').forEach((btn) => {
        btn.addEventListener('click', () => switchMode(btn.dataset.mode));
      });

      els.selectThemeFilter.addEventListener('change', () => {
        state.themeFilter = els.selectThemeFilter.value;
        updateFilterMatchLabel();
        loadPuzzleObject(pickNextLocalPuzzle());
      });

      els.selectDifficultyFilter.addEventListener('change', () => {
        state.difficultyFilter = els.selectDifficultyFilter.value;
        updateFilterMatchLabel();
        loadPuzzleObject(pickNextLocalPuzzle());
      });

      document.querySelectorAll('.rush-mode-card').forEach((card) => {
        card.addEventListener('click', () => {
          state.rushVariant = card.dataset.rush;
          document.querySelectorAll('.rush-mode-card').forEach((c) => c.classList.toggle('active', c === card));
        });
      });

      document.getElementById('btn-start-rush').addEventListener('click', startPuzzleRush);
      document.getElementById('btn-fetch-daily').addEventListener('click', () => fetchLiveLichessPuzzle('daily'));
      document.getElementById('btn-fetch-online-next').addEventListener('click', () => fetchLiveLichessPuzzle('next'));

      if (els.btnBestMove) els.btnBestMove.addEventListener('click', showBestMove);
      if (els.btnPostBestMove) els.btnPostBestMove.addEventListener('click', showBestMove);
      els.btnHint.addEventListener('click', showHint);
      els.btnSolution.addEventListener('click', playOutSolution);
      els.btnRetry.addEventListener('click', retryFromMistake);

      els.btnNextPuzzle.addEventListener('click', () => {
        if (state.mode === 'daily') fetchLiveLichessPuzzle('next');
        else if (state.mode === 'rush') startPuzzleRush();
        else loadPuzzleObject(pickNextLocalPuzzle());
      });

      els.btnAnalyzeStockfish.addEventListener('click', () => {
        const fen = state.puzzleStartFenAfterSetup || state.currentFen;
        if (!fen) return;
        const target =
          typeof chrome !== 'undefined' && chrome.runtime?.getURL
            ? chrome.runtime.getURL(`src/review/review.html?fen=${encodeURIComponent(fen)}`)
            : `../review/review.html?fen=${encodeURIComponent(fen)}`;
        openUrlInSameWindowNewTab(target);
      });

      document.getElementById('btn-open-review-studio').addEventListener('click', () => {
        const target =
          typeof chrome !== 'undefined' && chrome.runtime?.getURL
            ? chrome.runtime.getURL('src/review/review.html')
            : '../review/review.html';
        openUrlInSameWindowNewTab(target);
      });

      document.getElementById('btn-flip-board').addEventListener('click', () => {
        state.isFlipped = !state.isFlipped;
        renderBoard();
      });

      document.getElementById('btn-toggle-sound').addEventListener('click', async () => {
        state.playSounds = !state.playSounds;
        soundManager.setEnabled(state.playSounds);
        document.getElementById('btn-toggle-sound').style.opacity = state.playSounds ? '1' : '0.4';
        if (state.playSounds) soundManager.play('move-self');
        try {
          if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            const cur = await storageGet(['reviewSettings']);
            await storageSet({
              reviewSettings: { ...(cur.reviewSettings || {}), playSounds: state.playSounds }
            });
          }
        } catch {}
      });

      document.getElementById('btn-theme-settings').addEventListener('click', () => {
        populateThemeModal();
        els.modalTheme.classList.remove('hidden');
      });
      document.getElementById('btn-close-theme-modal').addEventListener('click', () => {
        els.modalTheme.classList.add('hidden');
      });
      els.modalTheme.addEventListener('click', (e) => {
        if (e.target === els.modalTheme) els.modalTheme.classList.add('hidden');
      });

      window.addEventListener('mousemove', (e) => {
        if (!state.dragFromSq) return;
        const dx = e.clientX - state.dragStartX;
        const dy = e.clientY - state.dragStartY;
        if (!state.dragMoved && Math.hypot(dx, dy) >= 4) {
          state.dragMoved = true;
          clearDragGhost();
          const originSqEl = els.board?.querySelector(`[data-sq="${state.dragFromSq}"]`);
          const originPiece = originSqEl?.querySelector('.piece-wrap');
          if (originPiece) originPiece.classList.add('dragging-origin');
          if (state.dragPieceChar && els.board) {
            const ghost = document.createElement('div');
            ghost.className = 'drag-piece-ghost';
            const boardRect = els.board.getBoundingClientRect();
            const sqSize = Math.max(36, Math.round(boardRect.width / 8));
            ghost.style.width = `${sqSize}px`;
            ghost.style.height = `${sqSize}px`;
            ghost.innerHTML = getPieceHtml(state.dragPieceChar, state.activePieceUrls);
            document.body.appendChild(ghost);
            state.dragGhostEl = ghost;
          }
        }
        if (state.dragMoved && state.dragGhostEl) {
          state.dragGhostEl.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%) scale(1.08)`;
        }
      }, { passive: true });

      window.addEventListener('mouseup', () => {
        state.rightDragFrom = null;
        if (state.dragFromSq) {
          clearDragGhost();
          state.dragFromSq = null;
          state.dragPieceChar = null;
          state.dragMoved = false;
        }
      });

      window.addEventListener('keydown', (e) => {
        if (['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const lower = e.key.toLowerCase();
        if (e.key === 'Escape') {
          els.modalTheme.classList.add('hidden');
          els.promoOverlay.classList.add('hidden');
          clearUserDrawings();
          return;
        }
        if (els.modalTheme && !els.modalTheme.classList.contains('hidden')) return;
        if (e.key === 'ArrowLeft' && state.status === 'solved') {
          e.preventDefault();
          stepSolvedHistoryTo((state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1)) - 1);
        } else if (e.key === 'ArrowRight' && state.status === 'solved') {
          e.preventDefault();
          stepSolvedHistoryTo((state.reviewHistoryIdx ?? (state.playedSanHistory.length - 1)) + 1);
        } else if (e.key === 'Home' && state.status === 'solved') {
          e.preventDefault();
          stepSolvedHistoryTo(0);
        } else if (e.key === 'End' && state.status === 'solved') {
          e.preventDefault();
          stepSolvedHistoryTo(state.playedSanHistory.length - 1);
        } else if ((e.key === 'Enter' || e.key === ' ' || lower === 'n') && state.status === 'solved') {
          e.preventDefault();
          if (!state.rushActive) els.btnNextPuzzle.click();
        } else if (lower === 'h' && state.status === 'solving') {
          showHint();
        } else if (lower === 'b' || lower === 'v') {
          showBestMove();
        } else if (lower === 'r' && state.status === 'wrong') {
          els.btnRetry.click();
        } else if (lower === 's' && state.status === 'solving') {
          playOutSolution();
        } else if (lower === 'm') {
          document.getElementById('btn-toggle-sound')?.click();
        } else if (lower === 'f') {
          state.isFlipped = !state.isFlipped;
          renderBoard();
        }
      });

      if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local') return;
          if (changes.lastSyncedTheme?.newValue) {
            applySyncedTheme(changes.lastSyncedTheme.newValue);
            renderBoard();
          }
          if (changes.reviewSettings) {
            const enabled = changes.reviewSettings.newValue?.playSounds !== false;
            if (enabled !== state.playSounds) {
              state.playSounds = enabled;
              soundManager.setEnabled(enabled);
              document.getElementById('btn-toggle-sound').style.opacity = enabled ? '1' : '0.4';
            }
          }
          if (!pendingNightWrites && changes.reviewSettings?.newValue) {
            const nextNight = window.CLGRNight.options(changes.reviewSettings.newValue);
            if (Object.keys(nextNight).some((key) => state[key] !== nextNight[key])) {
              Object.assign(state, nextNight);
              state.nightEditor.update(state);
              applySyncedTheme(state.lastSyncedThemeObj || { boardTheme: state.activeTheme, pieceSet: state.activePieceSet });
              renderBoard();
            }
          }
          if (Array.isArray(changes.myMistakePuzzles?.newValue)) {
            state.mistakePuzzles = changes.myMistakePuzzles.newValue;
            updateMistakesTabUi();
            if (state.mode === 'mistakes' && state.status === 'idle' && state.mistakePuzzles.length > 0) {
              loadPuzzleObject(pickNextLocalPuzzle());
            }
          }
        });
      }

      loadPuzzleObject(pickNextLocalPuzzle());
    }

    document.addEventListener('DOMContentLoaded', initPuzzlesApp);
  }

  return {
    THEME_LABELS,
    rushSecondsRemaining,
    evaluatePuzzleUserMove,
    getPuzzleBestMoveForStep,
    parseLichessApiPuzzleJson
  };
});
