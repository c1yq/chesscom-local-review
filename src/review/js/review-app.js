/**
 * Main UI Controller for 1:1 Chess.com Local Game Review & Analysis Window.
 * - Matches Picture 2 (No custom left nav rail; board + side gear/flip controls + right sidebar
 *   with Analysis / Games / Review tabs, engine Multi-PV lines, opening bar, match title,
 *   figurine move list, 4-button transport bar, and New / Save / Review bottom bar).
 * - Matches Picture 3 (3-tab Chess.com Settings modal: Engine | Interface | Board).
 * - Runs multi-worker Stockfish 19 Lite WASM locally across CPU cores.
 */
(function () {
  const { computeReportCacheKey, createGameLibrary, personalSide, personalOutcome } = window.CLGRGameLibrary;
  const { ChessGame, parsePgn, sqToAlgebraic, pieceColor } = window.ChessCore;
  const {
    BOARD_THEMES,
    PIECE_SETS,
    resolveBoardThemeKey,
    resolvePieceSetKey,
    buildPieceUrlMapForSet,
    getDefaultAvatarSvg,
    getPieceSvg,
    getPieceHtml,
    getNightDarkBoardDataUri,
    buildNightDarkPieceUrlMap,
    getFigurineSvg,
    getCoachAvatarSvg,
    buildMonotoneEvalSvgPath,
    getClassificationBadgeSvg,
    buildChessComArrowPath
  } = window.ChessAssets;
  const { SOUND_THEMES, SoundManager } = window.ChessSounds;
  const {
    EnginePool,
    PLAY_ENGINE_PRESETS,
    isUnlimitedDepthOption,
    getHardwareThreads,
    getRecommendedWorkerCount
  } = window.EnginePoolModule;
  const {
    CLASSIFICATIONS,
    analyzeFullGame,
    evalToWhiteExpectedPoints,
    formatEvalLabel,
    exportAnnotatedPgn,
    extractPersonalMistakePuzzles
  } = window.AnalyzerModule;
  const { generateOverviewCoachSummary, getBookContinuations } = window.CommentaryModule;
  const TablebaseModule = window.TablebaseModule || null;

  const soundManager = new SoundManager();
  const explorerCache = new Map();

  const PLAY_DOTS_SVG = '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M8 5v14l11-7L8 5z" fill="currentColor"/></svg>';
  const PAUSE_ICON_SVG = '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M6 5h4v14H6V5zm8 0h4v14h-4V5z" fill="currentColor"/></svg>';
  const FOLLOWUP_PLAY_HTML = '<svg viewBox="0 0 16 16" width="11" height="11"><path d="M4 2.5l9 5.5-9 5.5V2.5z" fill="currentColor"/></svg><span>Show Moves</span>';
  const FOLLOWUP_STOP_HTML = '<svg viewBox="0 0 16 16" width="11" height="11"><rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor"/></svg><span>Hide Moves</span>';

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatSanWithFigurineHtml(san, color = 'w') {
    if (!san) return '';
    const first = san[0];
    if ('KQRBN'.includes(first)) {
      return `<span class="move-figurine">${getFigurineSvg(first, color, 14)}</span><span>${escapeHtml(san.slice(1))}</span>`;
    }
    return `<span>${escapeHtml(san)}</span>`;
  }

  function formatPvLineWithFigurines(pvSan, startFen) {
    if (!Array.isArray(pvSan) || pvSan.length === 0) return { html: '', text: '' };
    const fenParts = (startFen || '').split(' ');
    let turn = fenParts[1] === 'b' ? 'b' : 'w';
    let moveNum = parseInt(fenParts[5], 10) || 1;
    const htmlTokens = [];
    const textTokens = [];

    for (let i = 0; i < Math.min(pvSan.length, 8); i++) {
      const san = pvSan[i];
      const first = san[0];
      const isPiece = 'KQRBN'.includes(first);
      const htmlSan = isPiece
        ? `<span class="pv-fig-wrap">${getFigurineSvg(first, turn, 13)}${escapeHtml(san.slice(1))}</span>`
        : escapeHtml(san);

      if (turn === 'w') {
        htmlTokens.push(`<span class="pv-mnum">${moveNum}.</span>${htmlSan}`);
        textTokens.push(`${moveNum}. ${san}`);
        turn = 'b';
      } else {
        if (i === 0) {
          htmlTokens.push(`<span class="pv-mnum">${moveNum}...</span>${htmlSan}`);
          textTokens.push(`${moveNum}... ${san}`);
        } else {
          htmlTokens.push(htmlSan);
          textTokens.push(san);
        }
        turn = 'w';
        moveNum++;
      }
    }
    return { html: htmlTokens.join(' '), text: textTokens.join(' ') };
  }

  const SAMPLE_GAMES = {
    opera: {
      title: "Morphy's Opera Game (1858)",
      pgn: `[Event "Paris Opera"]
[Site "Paris FRA"]
[Date "1858.11.02"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[WhiteElo "2600"]
[BlackElo "1800"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`
    },
    tactical: {
      title: 'Rapid Club Battle',
      pgn: `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.10.14"]
[White "Alex_Tactics"]
[Black "BlitzWizard"]
[WhiteElo "1485"]
[BlackElo "1510"]
[Result "1-0"]

1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 e5 6. Ndb5 d6 7. Bg5 a6 8. Na3 b5 9. Nd5 Be7 10. Bxf6 Bxf6 11. c3 O-O 12. Nc2 Bg5 13. a4 bxa4 14. Rxa4 a5 15. Bc4 Rb8 16. b3 Kh8 17. O-O f5 18. exf5 Bxf5 19. Nce3 Bg6 20. Qg4 h5 21. Qe2 Qd7 22. Bb5 Qb7 23. Bxc6 Qxc6 24. Rxa5 Rxb3 25. Qa2 Rfb8 26. Nb4 Qxc3 27. Ned5 Qd4 28. Qxb3 1-0`
    },
    italian: {
      title: 'Fried Liver / Two Knights Attack',
      pgn: `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.11.01"]
[White "KnightRider99"]
[Black "KingDefender"]
[WhiteElo "1320"]
[BlackElo "1305"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7 7. Qf3+ Ke6 8. Nc3 Nb4 9. Qe4 c6 10. a3 Na6 11. d4 Nc7 12. Qxe5+ Kf7 13. Bg5 Qd6 14. Nxd5 cxd5 15. Bxd5+ Nxd5 16. Qe4 1-0`
    }
  };

  const state = {
    settings: {
      autoOpenOnFinish: false,
      userExplicitAutoOpen: false,
      playSounds: true,
      depth: 8,
      evalBarDepth: 18,
      depthUnit: 'moves',
      showBestMove: true,
      workers: 'auto',
      multiPv: 3,
      maxTimeMs: 5000,
      openMode: 'tab',
      userExplicitPopupMode: false,
      boardTheme: 'green',
      pieceSet: 'neo',
      soundTheme: 'default'
    },
    evalBarManualLive: false,
    activeTab: 'review', // 'review' | 'moves'
    activeTheme: 'green',
    activePieceSet: 'neo',
    activeSoundTheme: 'default',
    activeSoundUrls: null,
    activeBoardImageUrl: BOARD_THEMES.green.boardImageUrl,
    activePieceUrls: buildPieceUrlMapForSet('neo'),
    rawPayload: null,
    parsedGame: null,
    reviewReport: null,
    isAnalyzing: false,
    analysisRunId: 0,
    liveAnalysisEval: null,
    liveAnalysisFen: null,
    reviewSubView: 'overview', // 'overview' | 'move-by-move'
    graphMode: 'eval', // 'eval' | 'time'
    currentPly: 0,
    isFlipped: false,
    selectedSq: null,
    legalTargets: [],
    variationFen: null,
    variationEval: null,
    variationLastMove: null,
    retryMode: false,
    retryTargetPly: null,
    retryShowBestMove: false,
    retrySolved: false,
    retryRunId: 0,
    drillActive: false,
    drillQueue: [],
    drillIndex: 0,
    drillSolved: 0,
    playEngineActive: false,
    playEngineStartFen: null,
    playEngineFen: null,
    playEngineUserColor: 'w',
    playEngineLevel: 'club',
    playEngineHistory: [],
    playEngineThinking: false,
    playEngineRunId: 0,
    playEngineHintUci: null,
    playEngineGameOver: false,
    recentFilter: 'all',
    loadModalTab: 'recent',
    clearRecentArmedUntil: 0,
    userHighlights: new Map(), // sq -> 'red' | 'green' | 'blue' | 'yellow'
    userArrows: [], // [{ from, to, color }]
    rightDragFrom: null,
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
    explorerOpen: false,
    lastWheelTs: 0,
    previewArrowUci: null,
    followUpTimer: null,
    autoPlayTimer: null,
    enginePool: null
  };

  const els = {
    boardWrapper: document.getElementById('board-wrapper'),
    board: document.getElementById('chessboard'),
    arrows: document.getElementById('board-arrows'),
    userArrows: document.getElementById('board-user-arrows'),
    squareBadge: document.getElementById('board-square-badge'),
    promoOverlay: document.getElementById('promo-overlay'),
    promoChoices: document.getElementById('promo-choices'),
    evalBarWrap: document.getElementById('eval-bar-wrap'),
    evalBar: document.getElementById('eval-bar'),
    evalDepthChip: document.getElementById('eval-depth-chip'),
    evalDepthMenu: document.getElementById('eval-depth-menu'),
    evalBestMoveToggle: document.getElementById('eval-best-move-toggle'),
    evalBarBlack: document.getElementById('eval-bar-black'),
    evalBarWhite: document.getElementById('eval-bar-white'),
    evalScoreTop: document.getElementById('eval-score-top'),
    evalScoreBottom: document.getElementById('eval-score-bottom'),
    topAvatar: document.getElementById('top-avatar'),
    topTitle: document.getElementById('top-title'),
    topName: document.getElementById('top-name'),
    topRating: document.getElementById('top-rating'),
    topCaptures: document.getElementById('top-captures'),
    topMatAdv: document.getElementById('top-mat-adv'),
    topAccPill: document.getElementById('top-accuracy-pill'),
    topClock: document.getElementById('top-clock'),
    bottomAvatar: document.getElementById('bottom-avatar'),
    bottomTitle: document.getElementById('bottom-title'),
    bottomName: document.getElementById('bottom-name'),
    bottomRating: document.getElementById('bottom-rating'),
    bottomCaptures: document.getElementById('bottom-captures'),
    bottomMatAdv: document.getElementById('bottom-mat-adv'),
    bottomAccPill: document.getElementById('bottom-accuracy-pill'),
    bottomClock: document.getElementById('bottom-clock'),
    sidebarTitleText: document.getElementById('sidebar-title-text'),
    btnHeaderBack: document.getElementById('btn-header-back'),
    coachSectionWrap: document.getElementById('coach-section-wrap'),
    syncedThemeLabel: document.getElementById('synced-theme-label'),
    engineStatusPill: document.getElementById('engine-status-pill'),
    openingEco: document.getElementById('opening-eco'),
    openingName: document.getElementById('opening-name'),
    openingLeftBookPill: document.getElementById('opening-left-book-pill'),
    openingExplorerWrap: document.getElementById('opening-explorer-wrap'),
    explorerSourceLabel: document.getElementById('explorer-source-label'),
    explorerGamesCount: document.getElementById('explorer-games-count'),
    explorerTotalBar: document.getElementById('explorer-total-bar'),
    openingExplorerBody: document.getElementById('opening-explorer-body'),
    tablebasePanelWrap: document.getElementById('tablebase-panel-wrap'),
    tablebaseHeadline: document.getElementById('tablebase-headline'),
    tablebaseMovesBody: document.getElementById('tablebase-moves-body'),
    analysisMatchTitle: document.getElementById('analysis-match-title'),
    progressWrap: document.getElementById('progress-wrap'),
    progressLabel: document.getElementById('progress-label'),
    progressPct: document.getElementById('progress-pct'),
    progressFill: document.getElementById('progress-fill'),
    liveBlockedBanner: document.getElementById('live-blocked-banner'),
    coachAvatar: document.getElementById('coach-avatar'),
    coachBadgeIcon: document.getElementById('coach-badge-icon'),
    coachHeadline: document.getElementById('coach-headline'),
    coachTbPill: document.getElementById('coach-tb-pill'),
    coachEvalPill: document.getElementById('coach-eval-pill'),
    coachText: document.getElementById('coach-text'),
    coachActionsRow: document.getElementById('coach-actions-row'),
    btnFollowUp: document.getElementById('btn-show-followup'),
    btnRetryMove: document.getElementById('btn-retry-move'),
    btnPlayVsEngine: document.getElementById('btn-play-vs-engine'),
    btnAnalysisPlayVsEngine: document.getElementById('btn-analysis-play-vs-engine'),
    retryBanner: document.getElementById('retry-banner'),
    retryMessage: document.getElementById('retry-message'),
    variationBanner: document.getElementById('variation-banner'),
    variationMessage: document.getElementById('variation-message'),
    playEngineBanner: document.getElementById('play-engine-banner'),
    playEngineStatus: document.getElementById('play-engine-status'),
    playEngineLevel: document.getElementById('play-engine-level'),
    btnPlayEngineUndo: document.getElementById('btn-play-engine-undo'),
    btnPlayEngineHint: document.getElementById('btn-play-engine-hint'),
    btnPlayEngineSwap: document.getElementById('btn-play-engine-swap'),
    btnPlayEngineReset: document.getElementById('btn-play-engine-reset'),
    btnExitPlayEngine: document.getElementById('btn-exit-play-engine'),
    horizontalMoveStrip: document.getElementById('horizontal-move-strip'),
    liveEngineDot: document.getElementById('live-engine-dot'),
    engineDepthBadge: document.getElementById('engine-depth-badge'),
    engineLinesList: document.getElementById('engine-lines-list'),
    preAnalysisCard: document.getElementById('pre-analysis-card'),
    preWhiteAvatar: document.getElementById('pre-white-avatar'),
    preBlackAvatar: document.getElementById('pre-black-avatar'),
    preWhiteName: document.getElementById('pre-white-name'),
    preBlackName: document.getElementById('pre-black-name'),
    preWhiteRating: document.getElementById('pre-white-rating'),
    preBlackRating: document.getElementById('pre-black-rating'),
    preResultBadge: document.getElementById('pre-result-badge'),
    preMovesCount: document.getElementById('pre-moves-count'),
    preEngineTitle: document.getElementById('pre-engine-title'),
    preEngineMeta: document.getElementById('pre-engine-meta'),
    overviewEvalGraphWrap: document.getElementById('overview-eval-graph-wrap'),
    gameOverviewResultsCard: document.getElementById('game-overview-results-card'),
    reviewOverviewView: document.getElementById('review-overview-view'),
    reviewMoveByMoveView: document.getElementById('review-move-by-move-view'),
    footerOverviewCta: document.getElementById('footer-overview-cta'),
    footerMoveCta: document.getElementById('footer-move-cta'),
    evalGraphSvg: document.getElementById('eval-graph-svg'),
    moveByMoveGraphSvg: document.getElementById('move-by-move-graph-svg'),
    resultBadge: document.getElementById('result-badge'),
    repWhiteAvatar: document.getElementById('rep-white-avatar'),
    repBlackAvatar: document.getElementById('rep-black-avatar'),
    repWhiteName: document.getElementById('rep-white-name'),
    repBlackName: document.getElementById('rep-black-name'),
    repWhiteAcc: document.getElementById('rep-white-acc'),
    repBlackAcc: document.getElementById('rep-black-acc'),
    repWhitePct: document.getElementById('rep-white-pct'),
    repBlackPct: document.getElementById('rep-black-pct'),
    repWhiteElo: document.getElementById('rep-white-elo'),
    repBlackElo: document.getElementById('rep-black-elo'),
    drillBanner: document.getElementById('drill-banner'),
    drillProgress: document.getElementById('drill-progress'),
    btnDrillNext: document.getElementById('btn-drill-next'),
    btnDrillMistakes: document.getElementById('btn-drill-mistakes'),
    btnDrillMistakesLabel: document.getElementById('btn-drill-mistakes-label'),
    overviewSubActions: document.getElementById('overview-sub-actions'),
    btnShareSummaryLabel: document.getElementById('btn-share-summary-label'),
    evalGraphModeBar: document.getElementById('eval-graph-mode-bar'),
    evalGraphTooltip: document.getElementById('eval-graph-tooltip'),
    classificationTable: document.getElementById('classification-table'),
    phaseGrid: document.getElementById('phase-grid'),
    reviewMovesList: document.getElementById('review-moves-list'),
    movesList: document.getElementById('moves-list')
  };

  /* -------------------- Storage Helpers -------------------- */

  async function storageGet(keys) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return chrome.storage.local.get(keys);
    }
    const out = {};
    for (const k of Array.isArray(keys) ? keys : [keys]) {
      try {
        const raw = localStorage.getItem(`clgr_${k}`);
        if (raw) out[k] = JSON.parse(raw);
      } catch {}
    }
    return out;
  }

  async function storageSet(obj) {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return chrome.storage.local.set(obj);
    }
    for (const [k, v] of Object.entries(obj)) {
      try {
        localStorage.setItem(`clgr_${k}`, JSON.stringify(v));
      } catch {}
    }
  }

  // A studio tab may stay open across many popup edits. Only commit fields
  // owned by this action, and read the shared record when its turn arrives.
  let settingsWrites = Promise.resolve();
  function saveReviewPatch(patch, extra = {}) {
    const job = settingsWrites.then(async () => {
      const { reviewSettings } = await storageGet(['reviewSettings']);
      const current = normalizeReviewSettingsDepth(reviewSettings);
      await storageSet({ ...extra, reviewSettings: { ...current, ...patch } });
    });
    settingsWrites = job.catch(err => console.warn('Could not save settings', err));
    return job;
  }

  async function storageRemoveKeys(keys) {
    const arr = Array.isArray(keys) ? keys : [keys];
    if (arr.length === 0) return;
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local?.remove) {
      return chrome.storage.local.remove(arr);
    }
    for (const k of arr) {
      try {
        localStorage.removeItem(`clgr_${k}`);
      } catch {}
    }
  }

  /* -------------------- Exact Chess.com Theme Synchronization -------------------- */

  function updateSoundNavButton() {
    const btn = document.getElementById('nav-sound-btn');
    const enabled = state.settings.playSounds !== false;
    if (btn) {
      btn.classList.toggle('active', enabled);
      btn.style.opacity = enabled ? '1' : '0.4';
    }
  }

  function applySyncedChessComTheme(themeObj = {}) {
    state.lastSyncedThemeObj = { ...themeObj };
    let rawSlug = resolveBoardThemeKey(themeObj.boardTheme || state.activeTheme || 'green');

    // If the board came from assets-themes.chess.com with custom coordinate colors, match to our 31 themes for the label
    if (rawSlug === 'green' && themeObj.coordDarkColor) {
      const darkLower = String(themeObj.coordDarkColor).toLowerCase();
      for (const [k, def] of Object.entries(BOARD_THEMES)) {
        if (def.dark.toLowerCase() === darkLower) {
          rawSlug = k;
          break;
        }
      }
    }

    const preset = BOARD_THEMES[rawSlug] || BOARD_THEMES.green;
    state.activeTheme = rawSlug;

    const boardImg = themeObj.boardImageUrl || preset.boardImageUrl;
    state.activeBoardImageUrl = boardImg;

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
    if (themeObj.soundUrls && typeof themeObj.soundUrls === 'object' && Object.keys(themeObj.soundUrls).length > 0) {
      state.activeSoundUrls = { ...themeObj.soundUrls };
    }

    soundManager.configure({
      enabled: state.settings.playSounds !== false,
      soundTheme: state.activeSoundTheme,
      customSoundUrls: state.activeSoundUrls
    });
    updateSoundNavButton();

    const useNightBoard = state.settings.nightDarkMode === true;
    const colors = window.CLGRNight.apply(document.documentElement, state.settings);
    state.syncedPieceUrls = state.activePieceUrls;
    if (useNightBoard && !state.settings.nightKeepPieces) {
      state.activePieceUrls = buildNightDarkPieceUrlMap(state.settings);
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

    const effectiveBoardImg = useNightBoard ? getNightDarkBoardDataUri(state.settings) : boardImg;
    if (effectiveBoardImg) {
      rootStyle.setProperty('--board-bg-image', `url("${effectiveBoardImg}")`);
      els.board.classList.add('has-board-image');
      if (!useNightBoard) {
        const probe = new Image();
        probe.onerror = () => {
          if (!state.settings.nightDarkMode && state.activeBoardImageUrl === effectiveBoardImg) els.board.classList.remove('has-board-image');
        };
        probe.src = effectiveBoardImg;
      }
    } else {
      els.board.classList.remove('has-board-image');
    }

    if (themeObj.pageBgImage) {
      document.body.style.backgroundImage = `url("${themeObj.pageBgImage}")`;
    }
    if (themeObj.pageBgColor) {
      rootStyle.setProperty('--bg-app', themeObj.pageBgColor);
    }

    const prettyBoard = BOARD_THEMES[rawSlug]?.name || 'Custom Board';
    const prettyPieces = PIECE_SETS[state.activePieceSet] || 'Custom Pieces';
    if (els.syncedThemeLabel && useNightBoard) {
      els.syncedThemeLabel.textContent = colors.name + ' / ' + (state.settings.nightKeepPieces ? prettyPieces : 'Night pieces');
    } else if (els.syncedThemeLabel) {
      els.syncedThemeLabel.textContent = `${prettyBoard} · ${prettyPieces}`;
    }

    document.querySelectorAll('.theme-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.theme === rawSlug);
    });
  }

  function renderThemeModalGrid() {
    const pieceSelect = document.getElementById('select-piece-set');
    if (pieceSelect) {
      pieceSelect.innerHTML = '';
      for (const [setKey, label] of Object.entries(PIECE_SETS)) {
        const opt = document.createElement('option');
        opt.value = setKey;
        opt.textContent = label;
        if (setKey === state.activePieceSet) opt.selected = true;
        pieceSelect.appendChild(opt);
      }
      pieceSelect.onchange = async () => {
        const newSet = pieceSelect.value;
        state.activePieceSet = newSet;
        state.settings.pieceSet = newSet;
        const newTheme = {
          boardTheme: state.activeTheme,
          boardImageUrl: state.activeBoardImageUrl,
          pieceSet: newSet,
          pieceUrls: buildPieceUrlMapForSet(newSet),
          soundTheme: state.activeSoundTheme
        };
        applySyncedChessComTheme(newTheme);
        renderBoard();
        await saveReviewPatch({ pieceSet: newSet }, { lastSyncedTheme: newTheme });
      };
    }

    const soundSelect = document.getElementById('select-sound-theme');
    if (soundSelect) {
      soundSelect.innerHTML = '';
      for (const [sKey, sLabel] of Object.entries(SOUND_THEMES)) {
        const opt = document.createElement('option');
        opt.value = sKey;
        opt.textContent = sLabel;
        if (sKey === state.activeSoundTheme) opt.selected = true;
        soundSelect.appendChild(opt);
      }
      soundSelect.onchange = async () => {
        const newSound = soundSelect.value;
        state.activeSoundTheme = newSound;
        state.settings.soundTheme = newSound;
        state.activeSoundUrls = null;
        const newTheme = {
          boardTheme: state.activeTheme,
          boardImageUrl: state.activeBoardImageUrl,
          pieceSet: state.activePieceSet,
          pieceUrls: state.syncedPieceUrls,
          soundTheme: newSound
        };
        applySyncedChessComTheme(newTheme);
        soundManager.play('move-self');
        await saveReviewPatch({ soundTheme: newSound }, { lastSyncedTheme: newTheme });
      };
    }

    const grid = document.getElementById('theme-grid');
    if (grid) {
      grid.innerHTML = '';
      for (const [key, t] of Object.entries(BOARD_THEMES)) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `theme-card${state.activeTheme === key ? ' active' : ''}`;
        card.dataset.theme = key;
        card.innerHTML = `
          <div class="theme-swatch" style="background-image:url('${t.boardImageUrl}')">
            <div style="background:${t.light};opacity:0.2"></div>
            <div style="background:${t.dark};opacity:0.2"></div>
            <div style="background:${t.dark};opacity:0.2"></div>
            <div style="background:${t.light};opacity:0.2"></div>
          </div>
          <span>${t.name}</span>
        `;
        card.addEventListener('click', async () => {
          const newTheme = {
            boardTheme: key,
            boardImageUrl: t.boardImageUrl,
            pieceSet: state.activePieceSet,
            pieceUrls: state.syncedPieceUrls,
            soundTheme: state.activeSoundTheme
          };
          applySyncedChessComTheme(newTheme);
          state.settings.boardTheme = key;
          renderBoard();
          soundManager.play('move-self');
          await saveReviewPatch({ boardTheme: key }, { lastSyncedTheme: newTheme });
        });
        grid.appendChild(card);
      }
    }
  }

  /* -------------------- Tab & Review Sub-View Switching -------------------- */

  function updateFooterAndHeaderVisibility() {
    const isReviewTab = state.activeTab === 'review';
    const isOverview = state.reviewSubView === 'overview';
    const showOnlyStartReview = isReviewTab && isOverview;

    els.coachSectionWrap.classList.toggle('hidden', !isReviewTab);
    els.sidebarTitleText.textContent = isReviewTab ? 'Game Review' : 'Analysis';
    els.btnHeaderBack.classList.toggle('hidden', !(isReviewTab && !isOverview));

    const titleWrap = document.getElementById('sidebar-title-wrap');
    const reviewBadge = document.getElementById('sidebar-review-badge');
    const titleIcon = document.getElementById('sidebar-title-icon');
    const switchAnalysisBtn = document.getElementById('btn-header-switch-analysis');
    const subtabs = document.getElementById('sidebar-subtabs');
    const playbackControls = document.getElementById('footer-playback-controls');
    const bottomActions = document.getElementById('footer-bottom-actions');

    if (titleWrap) titleWrap.classList.toggle('is-review-header', isReviewTab);
    if (reviewBadge) reviewBadge.classList.toggle('hidden', !isReviewTab);
    if (titleIcon) titleIcon.classList.toggle('hidden', isReviewTab);
    if (switchAnalysisBtn) switchAnalysisBtn.classList.toggle('hidden', !isReviewTab);
    if (subtabs) subtabs.classList.toggle('hidden', isReviewTab);
    if (playbackControls) playbackControls.classList.toggle('hidden', showOnlyStartReview);
    // PGN and recap export are available before running the engine.
    bottomActions.classList.toggle('hidden', !state.parsedGame);
    bottomActions.classList.toggle('overview-actions', showOnlyStartReview);

    if (isReviewTab) {
      els.footerOverviewCta.classList.toggle('hidden', !isOverview);
      els.footerMoveCta.classList.toggle('hidden', isOverview);
    } else {
      els.footerOverviewCta.classList.add('hidden');
      els.footerMoveCta.classList.add('hidden');
    }
  }

  function setReviewSubView(subView) {
    state.reviewSubView = subView === 'move-by-move' ? 'move-by-move' : 'overview';
    const isOverview = state.reviewSubView === 'overview';

    els.reviewOverviewView.classList.toggle('hidden', !isOverview);
    els.reviewMoveByMoveView.classList.toggle('hidden', isOverview);
    els.coachActionsRow.classList.toggle('hidden', isOverview);

    updateFooterAndHeaderVisibility();
    updateCurrentMovePanel();
  }

  /* -------------------- Board & Overlay Rendering -------------------- */

  function getDisplayedFen() {
    if (state.playEngineActive && state.playEngineFen) return state.playEngineFen;
    if (state.variationFen) return state.variationFen;
    if (!state.parsedGame) return window.ChessCore.START_FEN;
    if (state.currentPly === 0) return state.parsedGame.startFen;
    return state.parsedGame.moves[state.currentPly - 1]?.fenAfter || state.parsedGame.startFen;
  }

  function algebraicToDisplayCoords(alg) {
    const fileIdx = 'abcdefgh'.indexOf(alg[0]);
    const rankIdx = 8 - parseInt(alg[1], 10);
    const col = state.isFlipped ? 7 - fileIdx : fileIdx;
    const row = state.isFlipped ? 7 - rankIdx : rankIdx;
    return { col, row };
  }

  function computeActiveBestArrowMove() {
    let bestArrowMove = null;
    if (state.playEngineActive) {
      bestArrowMove = state.playEngineHintUci || null;
    } else if (state.retryMode && state.retryShowBestMove && state.retryTargetPly) {
      const analyzedRetry = state.reviewReport?.moves?.[state.retryTargetPly - 1];
      bestArrowMove = analyzedRetry?.evalBefore?.bestMoveUci || null;
    } else if (state.variationFen) {
      if (state.variationEval?.bestMoveUci) {
        bestArrowMove = state.variationEval.bestMoveUci;
      }
    } else if (state.currentPly > 0 && state.parsedGame) {
      const analyzed = state.reviewReport?.moves?.[state.currentPly - 1];
      if (
        analyzed &&
        state.activeTab === 'review' &&
        analyzed.evalBefore?.bestMoveUci &&
        analyzed.evalBefore.bestMoveUci !== analyzed.uci &&
        !state.retryMode
      ) {
        bestArrowMove = analyzed.evalBefore.bestMoveUci;
      }
      if (state.activeTab === 'moves') {
        bestArrowMove =
          state.liveAnalysisEval?.bestMoveUci ||
          analyzed?.evalAfter?.bestMoveUci ||
          null;
      }
    } else if (state.activeTab === 'moves') {
      bestArrowMove =
        state.liveAnalysisEval?.bestMoveUci ||
        state.reviewReport?.startEval?.bestMoveUci ||
        null;
    } else if (state.reviewSubView === 'move-by-move' && state.reviewReport?.startEval?.bestMoveUci) {
      bestArrowMove = state.reviewReport.startEval.bestMoveUci;
    }
    return bestArrowMove;
  }

  function refreshBoardArrowsOnly() {
    const bestArrowMove = computeActiveBestArrowMove();
    const baseArrows = [];
    if (
      bestArrowMove &&
      (state.settings.showBestMove !== false ||
        (state.playEngineActive && state.playEngineHintUci) ||
        (state.retryMode && state.retryShowBestMove))
    ) {
      baseArrows.push({ uci: bestArrowMove, type: 'best' });
    }
    if (state.previewArrowUci) baseArrows.push({ uci: state.previewArrowUci, type: 'preview' });
    renderArrows(baseArrows);
    renderUserArrows();
  }

  function renderBoard() {
    // Never destroy square DOM nodes mid-drag (prevents dropped drags/clicks during live engine ticks)
    if (state.dragFromSq) {
      refreshBoardArrowsOnly();
      return;
    }

    const fen = getDisplayedFen();
    const game = new ChessGame(fen);

    let lastMove = null;
    let activeClassification = null;
    const bestArrowMove = computeActiveBestArrowMove();

    if (state.playEngineActive) {
      const lastEntry = state.playEngineHistory[state.playEngineHistory.length - 1];
      lastMove = lastEntry ? { from: lastEntry.move.from, to: lastEntry.move.to } : null;
    } else if (state.variationFen) {
      lastMove = state.variationLastMove;
    } else if (state.currentPly > 0 && state.parsedGame) {
      const m = state.parsedGame.moves[state.currentPly - 1];
      lastMove = { from: m.from, to: m.to };
      const analyzed = state.reviewReport?.moves?.[state.currentPly - 1];
      if (analyzed) {
        activeClassification = analyzed.classification;
      }
    }

    const checkColor = game.inCheck(game.turn) ? game.turn : null;
    const checkKingSq = checkColor ? game.findKing(checkColor) : -1;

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

        if (lastMove && (lastMove.from === alg || lastMove.to === alg)) {
          sqEl.classList.add('last-move');
        }
        if (state.selectedSq === alg) {
          sqEl.classList.add('selected');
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

        const isLegalTarget = state.legalTargets.some((m) => m.toAlg === alg);
        if (isLegalTarget) {
          const indicator = document.createElement('div');
          indicator.className = pieceChar ? 'legal-capture-ring' : 'legal-dot';
          sqEl.appendChild(indicator);
        }

        sqEl.addEventListener('click', () => {
          if (state.suppressNextClick) {
            state.suppressNextClick = false;
            return;
          }
          if (state.userHighlights.size > 0 || state.userArrows.length > 0) {
            clearUserDrawings();
          }
          handleSquareClick(alg, game);
        });
        sqEl.addEventListener('contextmenu', (ev) => ev.preventDefault());
        sqEl.addEventListener('mousedown', (ev) => {
          if (ev.button === 2) {
            ev.preventDefault();
            state.rightDragFrom = alg;
            return;
          }
          if (ev.button === 0 && pieceChar && pieceColor(pieceChar) === game.turn) {
            if (state.playEngineActive && (state.playEngineThinking || state.playEngineGameOver || game.turn !== state.playEngineUserColor)) {
              return;
            }
            if (state.userHighlights.size > 0 || state.userArrows.length > 0) {
              clearUserDrawings();
            }
            state.dragFromSq = alg;
            state.dragPieceChar = pieceChar;
            state.dragStartX = ev.clientX;
            state.dragStartY = ev.clientY;
            state.dragMoved = false;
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
            const isSameSq = state.rightDragFrom === alg;
            const color = isSameSq
              ? (ev.shiftKey ? 'green' : ev.altKey ? 'blue' : ev.ctrlKey ? 'yellow' : 'red')
              : (ev.shiftKey ? 'green' : ev.altKey ? 'blue' : ev.ctrlKey ? 'red' : 'orange');
            handleRightClickDraw(state.rightDragFrom, alg, color);
            state.rightDragFrom = null;
            return;
          }
          if (ev.button === 0 && state.dragFromSq && state.dragMoved && state.dragFromSq !== alg) {
            const fromAlg = state.dragFromSq;
            state.dragFromSq = null;
            state.dragPieceChar = null;
            state.dragMoved = false;
            clearDragGhost();
            state.skipNextSlideAnim = true;
            state.suppressNextClick = true;
            setTimeout(() => {
              state.suppressNextClick = false;
            }, 60);
            tryMoveFromTo(fromAlg, alg, game);
          } else if (ev.button === 0) {
            state.dragFromSq = null;
            state.dragPieceChar = null;
            state.dragMoved = false;
            clearDragGhost();
          }
        });
        els.board.appendChild(sqEl);
      }
    }

    const baseArrows = [];
    if (bestArrowMove && (state.settings.showBestMove !== false || (state.playEngineActive && state.playEngineHintUci) || (state.retryMode && state.retryShowBestMove))) {
      baseArrows.push({ uci: bestArrowMove, type: 'best' });
    }
    if (state.previewArrowUci) baseArrows.push({ uci: state.previewArrowUci, type: 'preview' });
    renderArrows(baseArrows);
    renderUserArrows();

    if (!state.playEngineActive && !state.variationFen && !state.retryMode && lastMove && activeClassification) {
      const coords = algebraicToDisplayCoords(lastMove.to);
      const pctLeft = (coords.col + 1) * 12.5;
      const pctTop = coords.row * 12.5;
      els.squareBadge.style.left = `calc(${pctLeft}% - 18px)`;
      els.squareBadge.style.top = `calc(${pctTop}% - 8px)`;
      els.squareBadge.innerHTML = getClassificationBadgeSvg(activeClassification.key, 26);
      els.squareBadge.classList.remove('hidden');
    } else {
      els.squareBadge.classList.add('hidden');
    }

    applyPendingSlideAnimation();
    renderPlayerBars(game);
  }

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
      const rookMap = {
        K: ['h1', 'f1'],
        Q: ['a1', 'd1'],
        k: ['h8', 'f8'],
        q: ['a8', 'd8']
      };
      const rk = rookMap[mv.isCastle];
      if (rk) {
        slides.push(reverse ? { fromAlg: rk[1], toAlg: rk[0] } : { fromAlg: rk[0], toAlg: rk[1] });
      }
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
  function clearUserDrawings() {
    state.userHighlights.clear();
    state.userArrows = [];
    renderUserArrows();
    els.board.querySelectorAll('.square').forEach((el) => {
      el.classList.remove('sq-user-hl-red', 'sq-user-hl-green', 'sq-user-hl-blue', 'sq-user-hl-yellow');
    });
  }

  function handleRightClickDraw(fromAlg, toAlg, color) {
    if (fromAlg === toAlg) {
      if (state.userHighlights.get(fromAlg) === color) {
        state.userHighlights.delete(fromAlg);
      } else {
        state.userHighlights.set(fromAlg, color);
      }
      renderBoard();
      return;
    }
    const existingIdx = state.userArrows.findIndex((a) => a.from === fromAlg && a.to === toAlg);
    if (existingIdx >= 0 && state.userArrows[existingIdx].color === color) {
      state.userArrows.splice(existingIdx, 1);
    } else if (existingIdx >= 0) {
      state.userArrows[existingIdx].color = color;
    } else {
      state.userArrows.push({ from: fromAlg, to: toAlg, color });
    }
    renderUserArrows();
  }

  function renderUserArrows() {
    if (!els.userArrows) return;
    const colorMap = {
      orange: 'rgba(255, 170, 0, 0.82)',
      red: 'rgba(235, 97, 80, 0.84)',
      green: 'rgba(129, 182, 76, 0.84)',
      blue: 'rgba(82, 176, 220, 0.84)',
      yellow: 'rgba(247, 198, 49, 0.86)'
    };
    let paths = '';
    for (const arrow of state.userArrows) {
      const from = algebraicToDisplayCoords(arrow.from);
      const to = algebraicToDisplayCoords(arrow.to);
      const { d } = buildChessComArrowPath(from.col, from.row, to.col, to.row, { scale: 1.0 });
      if (!d) continue;
      const fill = colorMap[arrow.color] || colorMap.orange;
      paths += `<path d="${d}" fill="${fill}" />`;
    }
    els.userArrows.innerHTML = paths;
  }

  function renderArrows(arrows) {
    if (!els.arrows) return;
    let paths = '';
    for (const arrow of arrows) {
      if (!arrow.uci || arrow.uci.length < 4) continue;
      const fromAlg = arrow.uci.slice(0, 2);
      const toAlg = arrow.uci.slice(2, 4);
      const from = algebraicToDisplayCoords(fromAlg);
      const to = algebraicToDisplayCoords(toAlg);

      const scale = arrow.type === 'preview' ? 0.88 : 1.0;
      const { d } = buildChessComArrowPath(from.col, from.row, to.col, to.row, { scale });
      if (!d) continue;

      const fill =
        arrow.type === 'punish'
          ? 'rgba(250, 65, 45, 0.84)'
          : arrow.type === 'followup'
          ? 'rgba(255, 170, 0, 0.84)'
          : arrow.type === 'preview'
          ? 'rgba(82, 176, 220, 0.82)'
          : 'rgba(150, 188, 75, 0.85)';

      paths += `<path d="${d}" fill="${fill}" />`;
    }
    els.arrows.innerHTML = paths;
  }

  /* -------------------- Player Bars & Eval Bar -------------------- */

  function setAvatarContent(el, avatarUrl, altName, color) {
    if (!el) return;
    const safeUrl =
      typeof avatarUrl === 'string' &&
      /^(https?:\/\/|data:image\/)/i.test(avatarUrl.trim())
        ? avatarUrl.trim()
        : null;
    const avatarKey = safeUrl ? `url:${safeUrl}` : `svg:${color}`;
    if (el.dataset.avatarKey === avatarKey) return;
    el.dataset.avatarKey = avatarKey;

    if (safeUrl) {
      el.innerHTML = '';
      const img = document.createElement('img');
      img.src = safeUrl;
      img.alt = altName ? String(altName) : '';
      img.addEventListener('error', () => {
        el.dataset.avatarKey = `svg:${color}`;
        el.innerHTML = getDefaultAvatarSvg(color);
      });
      el.appendChild(img);
    } else {
      el.innerHTML = getDefaultAvatarSvg(color);
    }
  }

  function renderPlayerBars(game) {
    const headers = state.parsedGame?.headers || {};
    const payloadPlayers = state.rawPayload?.players || {};

    const whiteInfo = {
      name: payloadPlayers.white?.username || headers.White || 'White',
      rating: payloadPlayers.white?.rating || headers.WhiteElo || '',
      title: payloadPlayers.white?.title || '',
      avatar: payloadPlayers.white?.avatar || '',
      clock: payloadPlayers.white?.clock || ''
    };
    const blackInfo = {
      name: payloadPlayers.black?.username || headers.Black || 'Black',
      rating: payloadPlayers.black?.rating || headers.BlackElo || '',
      title: payloadPlayers.black?.title || '',
      avatar: payloadPlayers.black?.avatar || '',
      clock: payloadPlayers.black?.clock || ''
    };

    if (els.analysisMatchTitle) {
      const wLabel = whiteInfo.rating ? `${whiteInfo.name} (${whiteInfo.rating})` : whiteInfo.name;
      const bLabel = blackInfo.rating ? `${blackInfo.name} (${blackInfo.rating})` : blackInfo.name;
      els.analysisMatchTitle.textContent = `${wLabel} - ${bLabel}  ${state.parsedGame?.result || ''}`;
    }

    const topInfo = state.isFlipped ? whiteInfo : blackInfo;
    const bottomInfo = state.isFlipped ? blackInfo : whiteInfo;
    const topColor = state.isFlipped ? 'w' : 'b';
    const bottomColor = state.isFlipped ? 'b' : 'w';

    const mat = game.getMaterialInfo();
    const renderSide = (prefix, info, color) => {
      setAvatarContent(els[`${prefix}Avatar`], info.avatar, info.name, color);

      const titleEl = els[`${prefix}Title`];
      if (info.title) {
        titleEl.textContent = info.title;
        titleEl.classList.remove('hidden');
      } else {
        titleEl.classList.add('hidden');
      }

      els[`${prefix}Name`].textContent = info.name;
      els[`${prefix}Rating`].textContent = info.rating ? `(${info.rating})` : '';

      const captured = color === 'w' ? mat.capturedByWhite : mat.capturedByBlack;
      els[`${prefix}Captures`].innerHTML = captured
        .map((t) => getPieceSvg(color === 'w' ? t : t.toUpperCase()))
        .join('');

      const adv = color === 'w' ? mat.diff : -mat.diff;
      els[`${prefix}MatAdv`].textContent = adv > 0 ? `+${adv}` : '';

      const accPill = els[`${prefix}AccPill`];
      if (state.reviewReport?.summary?.accuracy) {
        const val = state.reviewReport.summary.accuracy[color];
        accPill.textContent = `${val.toFixed(1)}%`;
        accPill.classList.remove('hidden');
      } else {
        accPill.classList.add('hidden');
      }

      const clockEl = els[`${prefix}Clock`];
      clockEl.classList.toggle('clock-light', color === 'w');
      clockEl.classList.toggle('clock-dark', color === 'b');
      let latestClk = null;
      if (state.parsedGame) {
        for (let i = state.currentPly - 1; i >= 0; i--) {
          const mv = state.parsedGame.moves[i];
          if (mv.color === color && mv.clock) {
            latestClk = mv.clock;
            break;
          }
        }
      }
      if (!latestClk && info.clock) {
        latestClk = info.clock;
      }
      if (latestClk) {
        clockEl.textContent = latestClk;
        clockEl.classList.remove('hidden');
      } else {
        clockEl.classList.add('hidden');
      }
    };

    renderSide('top', topInfo, topColor);
    renderSide('bottom', bottomInfo, bottomColor);
  }

  function updateEvalDepthChip(curDepth = null, isThinking = false, isMate = false, plyDepth = null) {
    if (!els.evalDepthChip) return;
    const unlimited = isUnlimitedDepthOption(state.settings.evalBarDepth);
    if (curDepth === 0 && isThinking) {
      els.evalDepthChip.textContent = 'd..';
      els.evalDepthChip.title = 'Calculating (Click to set Eval Bar depth)';
    } else if (curDepth === 0 && !isThinking) {
      els.evalDepthChip.textContent = isMate ? '#' : 'end';
      els.evalDepthChip.title = 'Terminal position';
    } else {
      const dNum = typeof curDepth === 'number' && curDepth > 0 ? curDepth : (state.settings.depth || 8);
      const plies = plyDepth || dNum * 2;
      els.evalDepthChip.textContent = unlimited ? `d${dNum}·∞` : `d${dNum}`;
      els.evalDepthChip.title = `${dNum} moves (${plies} plies) — Click to set Eval Bar depth`;
    }
    els.evalDepthChip.classList.toggle('thinking', Boolean(isThinking));
  }

  const VALID_EVAL_BAR_MOVE_DEPTHS = new Set([8, 12, 14, 18]);

  function normalizeReviewSettingsDepth(raw) {
    const out = { ...(raw || {}) };
    if (out.depthUnit !== 'moves') {
      out.depth = Math.max(6, Math.min(18, Math.round((parseInt(out.depth, 10) || 16) / 2)));
      out.evalBarDepth = isUnlimitedDepthOption(out.evalBarDepth) ? 'infinite' : 18;
      out.depthUnit = 'moves';
    } else {
      out.depth = Math.max(4, Math.min(20, parseInt(out.depth, 10) || 8));
      if (isUnlimitedDepthOption(out.evalBarDepth)) {
        out.evalBarDepth = 'infinite';
      } else {
        const parsedEb = parseInt(out.evalBarDepth, 10);
        out.evalBarDepth = VALID_EVAL_BAR_MOVE_DEPTHS.has(parsedEb) ? parsedEb : 18;
      }
    }
    return out;
  }

  function toDisplayMoveDepth(evalObj, fallbackMoves = state.settings.depth || 8) {
    if (!evalObj) return { moves: fallbackMoves, plies: fallbackMoves * 2 };
    if (typeof evalObj.moveDepth === 'number' && evalObj.moveDepth > 0) {
      return { moves: evalObj.moveDepth, plies: evalObj.plyDepth || evalObj.moveDepth * 2 };
    }
    if (evalObj.depthUnit === 'moves' && typeof evalObj.depth === 'number') {
      return { moves: evalObj.depth, plies: evalObj.plyDepth || evalObj.depth * 2 };
    }
    if (typeof evalObj.depth === 'number' && evalObj.depth > 0) {
      return {
        moves: Math.max(1, Math.floor(evalObj.depth / 2)),
        plies: evalObj.depth
      };
    }
    const m = fallbackMoves || 8;
    return { moves: m, plies: m * 2 };
  }

  function syncEvalDepthMenuActive() {
    if (!els.evalDepthMenu) return;
    const curStr = isUnlimitedDepthOption(state.settings.evalBarDepth)
      ? 'infinite'
      : String(state.settings.evalBarDepth || 18);
    els.evalDepthMenu.querySelectorAll('.eval-depth-opt').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.depth === curStr);
    });
    if (els.evalBestMoveToggle) {
      const on = state.settings.showBestMove !== false;
      els.evalBestMoveToggle.classList.toggle('off', !on);
      els.evalBestMoveToggle.textContent = on ? '✓ Best Move' : '○ Best Move';
    }
  }

  function updateEvalBar(cp, mate, wdl = null, depthMeta = null) {
    const isForcedMate = mate !== null && mate !== undefined;
    const whiteWinning = isForcedMate
      ? (mate > 0 || (mate === 0 && (cp || 0) >= 0))
      : (cp || 0) >= 0;
    const whiteEp = evalToWhiteExpectedPoints(cp, mate, wdl);
    const whitePct = isForcedMate
      ? (whiteWinning ? 100 : 0)
      : Math.max(4, Math.min(96, whiteEp * 100));
    const blackPct = 100 - whitePct;

    if (!state.isFlipped) {
      els.evalBarBlack.style.height = `${blackPct}%`;
      els.evalBarBlack.style.background = 'var(--clgr-eval-black, #403d39)';
      els.evalBarWhite.style.background = 'var(--clgr-eval-white, #ffffff)';
    } else {
      els.evalBarBlack.style.height = `${whitePct}%`;
      els.evalBarBlack.style.background = 'var(--clgr-eval-white, #ffffff)';
      els.evalBarWhite.style.background = 'var(--clgr-eval-black, #403d39)';
    }

    const label = formatEvalLabel(cp, mate).replace(/^[+-]/, '');

    if (!state.isFlipped) {
      els.evalScoreBottom.textContent = whiteWinning ? label : '';
      els.evalScoreTop.textContent = !whiteWinning ? label : '';
      els.evalScoreTop.style.color = 'var(--clgr-eval-white, #ffffff)';
      els.evalScoreBottom.style.color = 'var(--clgr-eval-black, #403d39)';
    } else {
      els.evalScoreTop.textContent = whiteWinning ? label : '';
      els.evalScoreBottom.textContent = !whiteWinning ? label : '';
      els.evalScoreTop.style.color = 'var(--clgr-eval-black, #403d39)';
      els.evalScoreBottom.style.color = 'var(--clgr-eval-white, #ffffff)';
    }

    if (depthMeta && typeof depthMeta === 'object' && 'depth' in depthMeta) {
      updateEvalDepthChip(
        depthMeta.depth,
        Boolean(depthMeta.thinking),
        mate !== null && mate !== undefined,
        depthMeta.plies ?? null
      );
    }
  }

  /* -------------------- Interactive Board Moves & Retry Mode -------------------- */

  function closePromotionChooser() {
    if (els.promoOverlay) els.promoOverlay.classList.add('hidden');
    if (els.promoChoices) els.promoChoices.innerHTML = '';
  }

  function openPromotionChooser(matchingMoves, turnColor) {
    if (!els.promoOverlay || !els.promoChoices) {
      executeUserMoveOnBoard(matchingMoves[0].uci);
      return;
    }
    els.promoChoices.innerHTML = '';
    const order = ['q', 'r', 'b', 'n'];
    for (const promoKey of order) {
      const mv = matchingMoves.find((m) => m.promotion === promoKey);
      if (!mv) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.title = promoKey === 'q' ? 'Queen' : promoKey === 'r' ? 'Rook' : promoKey === 'b' ? 'Bishop' : 'Knight';
      const pieceChar = turnColor === 'w' ? promoKey.toUpperCase() : promoKey;
      btn.innerHTML = getPieceHtml(pieceChar, state.activePieceUrls);
      const img = btn.querySelector('img.piece-img');
      if (img) {
        img.addEventListener('error', () => {
          btn.innerHTML = getPieceSvg(pieceChar);
        });
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closePromotionChooser();
        executeUserMoveOnBoard(mv.uci);
      });
      els.promoChoices.appendChild(btn);
    }
    els.promoOverlay.classList.remove('hidden');
  }

  function tryMoveFromTo(fromAlg, toAlg, game) {
    stopFollowUp();
    if (state.playEngineActive && (state.playEngineThinking || state.playEngineGameOver || game.turn !== state.playEngineUserColor)) {
      renderBoard();
      return false;
    }
    const matching = game
      .legalMoves()
      .filter((m) => sqToAlgebraic(m.from) === fromAlg && sqToAlgebraic(m.to) === toAlg);
    if (matching.length === 0) {
      renderBoard();
      return false;
    }
    state.selectedSq = null;
    state.legalTargets = [];
    if (matching.length > 1 && matching.some((m) => m.promotion)) {
      openPromotionChooser(matching, game.turn);
      return true;
    }
    const uci = `${fromAlg}${toAlg}${matching[0].promotion || ''}`;
    executeUserMoveOnBoard(matching[0].uci || uci);
    return true;
  }

  function handleSquareClick(alg, game) {
    stopFollowUp();
    closePromotionChooser();

    if (state.playEngineActive && (state.playEngineThinking || state.playEngineGameOver || game.turn !== state.playEngineUserColor)) {
      return;
    }

    if (state.selectedSq) {
      const matching = state.legalTargets.filter((m) => m.toAlg === alg);
      if (matching.length > 0) {
        if (matching.length > 1 && matching.some((m) => m.promotion)) {
          state.selectedSq = null;
          state.legalTargets = [];
          renderBoard();
          openPromotionChooser(matching, game.turn);
          return;
        }
        const chosen = matching[0];
        const uci = chosen.uci || `${state.selectedSq}${alg}${chosen.promotion || ''}`;
        executeUserMoveOnBoard(uci);
        return;
      }
    }

    const sqIdx = window.ChessCore.algebraicToSq(alg);
    const piece = game.board[sqIdx];
    if (piece && pieceColor(piece) === game.turn) {
      state.selectedSq = alg;
      const legal = game.legalMoves().filter((m) => sqToAlgebraic(m.from) === alg);
      state.legalTargets = legal.map((m) => ({
        ...m,
        toAlg: sqToAlgebraic(m.to),
        uci: `${sqToAlgebraic(m.from)}${sqToAlgebraic(m.to)}${m.promotion || ''}`
      }));
    } else {
      state.selectedSq = null;
      state.legalTargets = [];
    }

    renderBoard();
  }

  async function executeUserMoveOnBoard(uci) {
    const fenBefore = getDisplayedFen();
    const game = new ChessGame(fenBefore);
    const turnBefore = game.turn;
    if (
      state.playEngineActive &&
      (state.playEngineThinking || state.playEngineGameOver || turnBefore !== state.playEngineUserColor)
    ) {
      renderBoard();
      return;
    }
    const moveRes = game.move(uci);
    state.selectedSq = null;
    state.legalTargets = [];
    if (!moveRes) {
      renderBoard();
      return;
    }

    queueMoveSlideAnimation(moveRes, false);

    if (state.playEngineActive) {
      await handlePlayEngineUserMove(moveRes);
      return;
    }

    if (state.retryMode && state.retryTargetPly && !state.retrySolved) {
      await handleRetryMoveAttempt(moveRes);
      return;
    }

    state.variationFen = moveRes.fenAfter;
    state.variationLastMove = { from: moveRes.from, to: moveRes.to };
    state.variationEval = null;
    els.variationBanner.classList.remove('hidden');
    els.variationMessage.textContent = `Exploring ${moveRes.san}`;
    soundManager.playMove(moveRes, { isOpponent: state.isFlipped ? moveRes.color === 'w' : moveRes.color === 'b' });
    renderBoard();
    if (state.explorerOpen) {
      updateOpeningExplorer();
    }
    updateTablebasePanel(moveRes.fenAfter);

    els.engineLinesList.innerHTML = '<div class="engine-line-empty">Calculating...</div>';
    if (els.liveEngineDot) els.liveEngineDot.classList.remove('hidden');
    updateEvalDepthChip(0, true);
    const targetFen = moveRes.fenAfter;
    const unlimitedVar = isUnlimitedDepthOption(state.settings.evalBarDepth);
    const varDepth = unlimitedVar
      ? 'infinite'
      : (parseInt(state.settings.evalBarDepth, 10) || 18);
    state.enginePool.analyzeLive(
      targetFen,
      {
        depth: varDepth,
        depthUnit: 'moves',
        multiPv: state.settings.multiPv || 3,
        maxTimeMs: unlimitedVar ? 300000 : Math.max(state.settings.maxTimeMs || 12000, varDepth * 2400)
      },
      (evalRes, isDone) => {
        if (state.variationFen !== targetFen) return;
        state.variationEval = evalRes;
        if (els.liveEngineDot) els.liveEngineDot.classList.toggle('hidden', isDone);
        const dm = toDisplayMoveDepth(evalRes, 0);
        updateEvalBar(evalRes.cp, evalRes.mate, evalRes.wdl, {
          depth: dm.moves,
          plies: dm.plies,
          thinking: !isDone
        });
        renderEngineLines(evalRes.pvLines, dm.moves, targetFen, dm);
        refreshBoardArrowsOnly();
      }
    );
  }

  async function handleRetryMoveAttempt(moveRes) {
    const analyzed = state.reviewReport?.moves?.[state.retryTargetPly - 1];
    if (!analyzed || state.retrySolved) return;

    const runId = ++state.retryRunId;
    const bestUci = analyzed.evalBefore?.bestMoveUci;
    const markSolved = (msg) => {
      state.retrySolved = true;
      els.retryMessage.textContent = msg;
      state.variationFen = moveRes.fenAfter;
      state.variationLastMove = { from: moveRes.from, to: moveRes.to };
      soundManager.playMove(moveRes, { isOpponent: false });
      if (state.drillActive) {
        state.drillSolved++;
        const total = state.drillQueue.length;
        const doneAll = state.drillIndex + 1 >= total;
        els.drillProgress.textContent = doneAll
          ? `Drill Complete! Solved ${state.drillSolved}/${total}`
          : `Solved! (${state.drillSolved}/${total} · Move ${state.drillIndex + 1}/${total})`;
        els.btnDrillNext.textContent = doneAll ? 'Finish Drill' : 'Next Mistake →';
        els.btnDrillNext.classList.remove('hidden');
      }
      renderBoard();
    };

    if (bestUci && moveRes.uci === bestUci) {
      markSolved(`Spot on! ${moveRes.san} is the best move!`);
      return;
    }

    els.retryMessage.textContent = `Evaluating ${moveRes.san}...`;
    const evalAfterTry = await state.enginePool.analyzeSingle(moveRes.fenAfter, {
      depth: Math.min(state.settings.depth || 8, 12),
      depthUnit: 'moves',
      multiPv: 2
    });
    if (!evalAfterTry || evalAfterTry.aborted || !state.retryMode || runId !== state.retryRunId) {
      return;
    }
    const epBefore = analyzed.classification.epBefore;
    const epTry = window.AnalyzerModule.evalToPlayerExpectedPoints(
      evalAfterTry.cp,
      evalAfterTry.mate,
      moveRes.color,
      evalAfterTry.wdl
    );
    const loss = epBefore - epTry;

    if (loss <= 0.025) {
      markSolved(`Nice! ${moveRes.san} also keeps a strong position!`);
    } else {
      els.retryMessage.textContent = `${moveRes.san} still loses ground. Try another move!`;
      soundManager.play('illegal');
      renderBoard();
    }
  }

  function showRetryBestMove() {
    if (!state.retryMode || !state.retryTargetPly) return;
    const analyzed = state.reviewReport?.moves?.[state.retryTargetPly - 1];
    const bestUci = analyzed?.evalBefore?.bestMoveUci;
    if (!bestUci) return;
    state.retryShowBestMove = true;
    const bestSan = analyzed.evalBefore?.bestMoveSan || bestUci;
    els.retryMessage.textContent = `Best move: ${bestSan} (${bestUci.slice(0, 2)}→${bestUci.slice(2, 4)})`;
    renderBoard();
  }

  function exitRetryMode() {
    state.retryRunId++;
    state.retryMode = false;
    state.retryTargetPly = null;
    state.retryShowBestMove = false;
    state.retrySolved = false;
    state.variationFen = null;
    state.variationLastMove = null;
    els.retryBanner.classList.add('hidden');
    if (state.drillActive) {
      state.drillActive = false;
      els.drillBanner.classList.add('hidden');
    }
    updateCurrentMovePanel();
    renderBoard();
  }

  function getUserMistakePlies() {
    const moves = state.reviewReport?.moves || [];
    const userColor = personalSide(state.rawPayload, state.accountName);
    // Allow practice from either side for neutral imports and spectator games.
    return moves
      .filter((m) => (!userColor || m.color === userColor) && ['blunder', 'mistake', 'miss'].includes(m.classification?.key))
      .map((m) => m.ply);
  }

  function loadDrillStep(idx) {
    if (!state.drillActive || idx >= state.drillQueue.length) {
      exitRetryMode();
      setReviewSubView('overview');
      return;
    }
    state.drillIndex = idx;
    const ply = state.drillQueue[idx];
    const analyzed = state.reviewReport?.moves?.[ply - 1];
    if (!analyzed) {
      exitRetryMode();
      return;
    }
    stopFollowUp();
    state.currentPly = ply;
    state.retryRunId++;
    state.retryMode = true;
    state.retryTargetPly = ply;
    state.retryShowBestMove = false;
    state.retrySolved = false;
    state.variationFen = analyzed.fenBefore;
    state.variationLastMove = null;
    setReviewSubView('move-by-move');
    els.drillBanner.classList.remove('hidden');
    els.btnDrillNext.classList.add('hidden');
    els.drillProgress.textContent = `Practice Mistakes · ${idx + 1}/${state.drillQueue.length} (Solved: ${state.drillSolved})`;
    els.retryBanner.classList.remove('hidden');
    els.retryMessage.textContent = `Move ${analyzed.moveNumber}: You played ${analyzed.san} (${analyzed.classification.label}). Find a better move!`;
    renderBoard();
  }

  function startMistakeDrill() {
    const queue = getUserMistakePlies();
    if (queue.length === 0) return;
    state.drillActive = true;
    state.drillQueue = queue;
    state.drillIndex = 0;
    state.drillSolved = 0;
    loadDrillStep(0);
  }

  function exitVariationMode() {
    state.variationFen = null;
    state.variationEval = null;
    state.variationLastMove = null;
    state.selectedSq = null;
    state.legalTargets = [];
    els.variationBanner.classList.add('hidden');
    updateCurrentMovePanel();
    renderBoard();
  }

  /* -------------------- Play vs Stockfish Mode -------------------- */

  function checkPlayEngineTerminal(fen) {
    const g = new ChessGame(fen);
    if (g.legalMoves().length === 0) {
      if (g.inCheck(g.turn)) {
        return g.turn === state.playEngineUserColor
          ? 'Checkmate — Stockfish wins'
          : 'Checkmate! You win!';
      }
      return 'Draw by stalemate';
    }
    if (g.halfmove >= 100) return 'Draw (50-move rule)';
    if (g.isInsufficientMaterial()) return 'Draw (insufficient material)';
    const allFens = [state.playEngineStartFen, ...state.playEngineHistory.map((h) => h.fenAfter)];
    if (g.isThreefoldRepetition(allFens)) return 'Draw by repetition';
    return null;
  }

  function syncPlayEngineControls() {
    if (els.btnPlayEngineUndo) {
      els.btnPlayEngineUndo.disabled = !state.playEngineActive || state.playEngineHistory.length === 0;
    }
    const userTurn =
      Boolean(state.playEngineFen) && new ChessGame(state.playEngineFen).turn === state.playEngineUserColor;
    if (els.btnPlayEngineHint) {
      els.btnPlayEngineHint.disabled =
        !state.playEngineActive || state.playEngineThinking || state.playEngineGameOver || !userTurn;
    }
  }

  function updatePlayEngineStatusText(customText = null) {
    syncPlayEngineControls();
    if (!els.playEngineStatus) return;
    if (!customText && state.playEngineGameOver && state.playEngineFen) {
      customText = checkPlayEngineTerminal(state.playEngineFen);
    }
    if (customText) {
      els.playEngineStatus.textContent = customText;
      return;
    }
    const sideName = state.playEngineUserColor === 'w' ? 'White' : 'Black';
    if (state.playEngineThinking) {
      els.playEngineStatus.textContent = `Playing ${sideName} · Stockfish thinking...`;
      return;
    }
    const turn = state.playEngineFen ? new ChessGame(state.playEngineFen).turn : 'w';
    els.playEngineStatus.textContent =
      turn === state.playEngineUserColor
        ? `Playing ${sideName} vs Stockfish · Your turn`
        : `Playing ${sideName} vs Stockfish`;
  }

  function exitPlayEngineMode(silent = false) {
    if (!state.playEngineActive) return;
    state.playEngineRunId++;
    state.playEngineActive = false;
    state.playEngineStartFen = null;
    state.playEngineFen = null;
    state.playEngineHistory = [];
    state.playEngineThinking = false;
    state.playEngineHintUci = null;
    state.playEngineGameOver = false;
    state.selectedSq = null;
    state.legalTargets = [];
    if (els.playEngineBanner) els.playEngineBanner.classList.add('hidden');
    if (state.enginePool) state.enginePool.stopLive();
    if (!silent) {
      updateCurrentMovePanel();
      renderBoard();
    }
  }

  async function triggerPlayEngineReply(runId) {
    if (!state.playEngineActive || runId !== state.playEngineRunId || !state.playEngineFen) return;
    const termBefore = checkPlayEngineTerminal(state.playEngineFen);
    if (termBefore) {
      state.playEngineGameOver = true;
      state.playEngineThinking = false;
      updatePlayEngineStatusText(termBefore);
      return;
    }

    state.playEngineThinking = true;
    state.playEngineHintUci = null;
    updatePlayEngineStatusText();

    const preset = PLAY_ENGINE_PRESETS[state.playEngineLevel] || PLAY_ENGINE_PRESETS.club;
    let res = null;
    try {
      res = await state.enginePool.analyzeSingle(state.playEngineFen, {
        depth: preset.depth,
        depthUnit: 'plies',
        skillLevel: preset.skillLevel,
        multiPv: 1,
        maxTimeMs: preset.maxTimeMs,
        skipCache: true
      });
    } catch {}

    if (!state.playEngineActive || runId !== state.playEngineRunId) return;

    const g = new ChessGame(state.playEngineFen);
    let moveUci = res?.bestMoveUci;
    let engMove = moveUci ? g.move(moveUci) : null;
    if (!engMove) {
      const legal = g.legalMoves();
      if (legal.length > 0) {
        const fb = legal[0];
        const uci = `${sqToAlgebraic(fb.from)}${sqToAlgebraic(fb.to)}${fb.promotion || ''}`;
        engMove = g.move(uci);
      }
    }

    state.playEngineThinking = false;
    if (!engMove) {
      const termMsg = checkPlayEngineTerminal(state.playEngineFen);
      state.playEngineGameOver = Boolean(termMsg);
      updatePlayEngineStatusText(termMsg || 'Game over');
      renderBoard();
      return;
    }

    const fenBefore = state.playEngineFen;
    state.playEngineHistory.push({ fenBefore, fenAfter: engMove.fenAfter, move: engMove });
    state.playEngineFen = engMove.fenAfter;
    queueMoveSlideAnimation(engMove, false);
    if (res) {
      const dm = toDisplayMoveDepth(res, Math.max(1, Math.floor(preset.depth / 2)));
      updateEvalBar(res.cp, res.mate, res.wdl, {
        depth: dm.moves,
        plies: dm.plies,
        thinking: false
      });
    }
    const termAfter = checkPlayEngineTerminal(engMove.fenAfter);
    soundManager.playMove(engMove, { isOpponent: true, isGameEnd: Boolean(termAfter) });
    if (termAfter) {
      state.playEngineGameOver = true;
      updatePlayEngineStatusText(termAfter);
    } else {
      updatePlayEngineStatusText();
    }
    renderBoard();
  }

  async function handlePlayEngineUserMove(moveRes) {
    state.playEngineRunId++;
    const fenBefore = state.playEngineFen;
    state.playEngineHistory.push({ fenBefore, fenAfter: moveRes.fenAfter, move: moveRes });
    state.playEngineFen = moveRes.fenAfter;
    state.playEngineHintUci = null;

    const termMsg = checkPlayEngineTerminal(moveRes.fenAfter);
    soundManager.playMove(moveRes, { isOpponent: false, isGameEnd: Boolean(termMsg) });
    renderBoard();

    if (termMsg) {
      state.playEngineGameOver = true;
      updatePlayEngineStatusText(termMsg);
      return;
    }
    await triggerPlayEngineReply(state.playEngineRunId);
  }

  function startPlayVsEngine() {
    if (!state.parsedGame || state.isAnalyzing) return;
    stopFollowUp();
    stopLiveAnalysis();
    closePromotionChooser();
    if (state.autoPlayTimer) toggleAutoPlay();
    if (state.retryMode) exitRetryMode();

    let startFen = getDisplayedFen();
    let userColor = new ChessGame(startFen).turn;
    if (!state.variationFen && state.currentPly > 0) {
      const analyzed = state.reviewReport?.moves?.[state.currentPly - 1];
      if (analyzed && ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(analyzed.classification?.key)) {
        startFen = analyzed.fenBefore;
        userColor = analyzed.color;
      }
    }

    if (state.variationFen) {
      state.variationFen = null;
      state.variationEval = null;
      state.variationLastMove = null;
      els.variationBanner.classList.add('hidden');
    }

    state.playEngineActive = true;
    state.playEngineStartFen = startFen;
    state.playEngineFen = startFen;
    state.playEngineUserColor = userColor;
    state.playEngineHistory = [];
    state.playEngineThinking = false;
    state.playEngineHintUci = null;
    state.playEngineGameOver = false;
    state.selectedSq = null;
    state.legalTargets = [];
    state.playEngineRunId++;

    if (els.playEngineLevel) els.playEngineLevel.value = state.playEngineLevel;
    if (els.playEngineBanner) els.playEngineBanner.classList.remove('hidden');
    updatePlayEngineStatusText();
    renderBoard();

    const termInit = checkPlayEngineTerminal(startFen);
    if (termInit) {
      state.playEngineGameOver = true;
      updatePlayEngineStatusText(termInit);
    } else if (new ChessGame(startFen).turn !== userColor) {
      void triggerPlayEngineReply(state.playEngineRunId);
    }
  }

  function undoPlayEngineTurn() {
    if (!state.playEngineActive || state.playEngineHistory.length === 0) return;
    state.playEngineRunId++;
    state.playEngineThinking = false;
    state.playEngineGameOver = false;
    state.playEngineHintUci = null;
    state.selectedSq = null;
    state.legalTargets = [];
    if (state.enginePool) state.enginePool.stopLive();

    let lastPopped = state.playEngineHistory.pop();
    while (
      state.playEngineHistory.length > 0 &&
      new ChessGame(lastPopped.fenBefore).turn !== state.playEngineUserColor
    ) {
      lastPopped = state.playEngineHistory.pop();
    }
    state.playEngineFen = lastPopped ? lastPopped.fenBefore : state.playEngineStartFen;
    updatePlayEngineStatusText();
    renderBoard();
    if (!state.playEngineGameOver && state.playEngineFen && new ChessGame(state.playEngineFen).turn !== state.playEngineUserColor) {
      void triggerPlayEngineReply(state.playEngineRunId);
    }
  }

  function swapPlayEngineSide() {
    if (!state.playEngineActive) return;
    state.playEngineRunId++;
    state.playEngineThinking = false;
    state.playEngineHintUci = null;
    state.selectedSq = null;
    state.legalTargets = [];
    if (state.enginePool) state.enginePool.stopLive();
    state.playEngineUserColor = state.playEngineUserColor === 'w' ? 'b' : 'w';
    updatePlayEngineStatusText();
    renderBoard();
    if (!state.playEngineGameOver && state.playEngineFen && new ChessGame(state.playEngineFen).turn !== state.playEngineUserColor) {
      void triggerPlayEngineReply(state.playEngineRunId);
    }
  }

  async function requestPlayEngineHint() {
    if (!state.playEngineActive || state.playEngineThinking || state.playEngineGameOver || !state.playEngineFen) return;
    const turn = new ChessGame(state.playEngineFen).turn;
    if (turn !== state.playEngineUserColor) return;
    const runId = state.playEngineRunId;
    updatePlayEngineStatusText('Finding hint...');
    try {
      const res = await state.enginePool.analyzeSingle(state.playEngineFen, {
        depth: 12,
        depthUnit: 'plies',
        skillLevel: 20,
        multiPv: 1,
        maxTimeMs: 1200
      });
      if (!state.playEngineActive || runId !== state.playEngineRunId) return;
      if (res?.bestMoveUci) {
        state.playEngineHintUci = res.bestMoveUci;
        updatePlayEngineStatusText(`Hint: ${res.bestMoveSan || res.bestMoveUci}`);
        renderBoard();
      } else {
        updatePlayEngineStatusText();
      }
    } catch {
      if (state.playEngineActive && runId === state.playEngineRunId) updatePlayEngineStatusText();
    }
  }

  function resetPlayEngineSession() {
    if (!state.playEngineActive || !state.playEngineStartFen) return;
    state.playEngineRunId++;
    state.playEngineFen = state.playEngineStartFen;
    state.playEngineHistory = [];
    state.playEngineThinking = false;
    state.playEngineHintUci = null;
    state.playEngineGameOver = false;
    state.selectedSq = null;
    state.legalTargets = [];
    if (state.enginePool) state.enginePool.stopLive();
    const terminal = checkPlayEngineTerminal(state.playEngineFen);
    state.playEngineGameOver = Boolean(terminal);
    updatePlayEngineStatusText(terminal);
    renderBoard();
    if (!terminal && new ChessGame(state.playEngineFen).turn !== state.playEngineUserColor) {
      void triggerPlayEngineReply(state.playEngineRunId);
    }
  }

  /* -------------------- Follow-Up Animator (Show Moves) -------------------- */

  function stopFollowUp() {
    if (state.followUpTimer) {
      clearInterval(state.followUpTimer);
      state.followUpTimer = null;
      els.btnFollowUp.innerHTML = FOLLOWUP_PLAY_HTML;
    }
  }

  function toggleFollowUp() {
    if (state.followUpTimer) {
      stopFollowUp();
      exitVariationMode();
      return;
    }
    const analyzed = state.reviewReport?.moves?.[state.currentPly - 1];
    if (!analyzed || !analyzed.coach?.followUpUci?.length) return;

    const line = analyzed.coach.followUpUci;
    let simGame = new ChessGame(analyzed.coach.followUpStartFen);
    let step = 0;

    els.btnFollowUp.innerHTML = FOLLOWUP_STOP_HTML;
    els.variationBanner.classList.remove('hidden');
    els.variationMessage.textContent =
      analyzed.coach.followUpMode === 'punish'
        ? 'Showing engine refutation...'
        : 'Showing best continuation...';

    const playNext = () => {
      if (step >= line.length) {
        stopFollowUp();
        return;
      }
      const mv = simGame.move(line[step]);
      if (!mv) {
        stopFollowUp();
        return;
      }
      state.variationFen = mv.fenAfter;
      state.variationLastMove = { from: mv.from, to: mv.to };
      queueMoveSlideAnimation(mv, false);
      soundManager.playMove(mv, { isOpponent: state.isFlipped ? mv.color === 'w' : mv.color === 'b' });
      renderBoard();
      step++;
    };

    playNext();
    state.followUpTimer = setInterval(playNext, 850);
  }

  /* -------------------- Sidebar Panels, Coach & Move Strip -------------------- */

  function buildOverviewCoachSummaryText() {
    if (!state.reviewReport || !state.parsedGame) {
      return 'Evaluating your game locally with Stockfish 19...';
    }
    return generateOverviewCoachSummary(
      state.reviewReport.summary,
      state.parsedGame,
      state.rawPayload?.players || {}
    );
  }

  function renderHorizontalMoveStrip() {
    if (!state.parsedGame) {
      els.horizontalMoveStrip.innerHTML = '';
      return;
    }
    const moves = state.reviewReport?.moves || state.parsedGame.moves;
    if (moves.length === 0) {
      els.horizontalMoveStrip.innerHTML = '';
      return;
    }

    const centerIdx = Math.max(0, state.currentPly - 1);
    const startIdx = Math.max(0, centerIdx - 3);
    const endIdx = Math.min(moves.length - 1, startIdx + 6);

    els.horizontalMoveStrip.innerHTML = '';
    for (let i = startIdx; i <= endIdx; i++) {
      const m = moves[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `h-move-chip${state.currentPly === m.ply ? ' active' : ''}`;
      const numPrefix = m.color === 'w' ? `${m.moveNumber}.` : `${m.moveNumber}...`;
      const icon = m.classification ? getClassificationBadgeSvg(m.classification.key, 15) : '';
      chip.innerHTML = `<span>${numPrefix}</span>${icon}${formatSanWithFigurineHtml(m.san, m.color)}`;
      chip.addEventListener('click', () => goToPly(m.ply, true));
      els.horizontalMoveStrip.appendChild(chip);
    }
  }

  function renderEngineLines(pvLines, depth, baseFen, depthMeta = null) {
    const dNum = depth ?? (state.settings.depth || 8);
    const plies = depthMeta?.plies ?? dNum * 2;
    els.engineDepthBadge.textContent = `d${dNum} (${dNum}m · ${plies}p)`;
    if (!pvLines || pvLines.length === 0) {
      els.engineLinesList.innerHTML = '<div class="engine-line-empty">Terminal position.</div>';
      return;
    }

    const maxLines = state.settings.multiPv || 3;
    const fen = baseFen || getDisplayedFen();
    els.engineLinesList.innerHTML = '';
    for (const line of pvLines.slice(0, maxLines)) {
      const item = document.createElement('div');
      item.className = 'engine-line-item';
      const pawns =
        line.mate !== null && line.mate !== undefined
          ? formatEvalLabel(line.cp, line.mate)
          : ((line.cp || 0) >= 0 ? '+' : '') + ((line.cp || 0) / 100).toFixed(2);
      const isBlackAdv =
        line.mate !== null && line.mate !== undefined && line.mate !== 0
          ? line.mate < 0
          : (line.cp || 0) < 0;
      const pvFormatted = formatPvLineWithFigurines(line.pvSan || line.pvUci || [], fen);
        item.innerHTML = `
          <span class="engine-line-score ${isBlackAdv ? 'black-adv' : ''}">${escapeHtml(pawns)}</span>
          <span class="engine-line-pv" title="${escapeHtml(pvFormatted.text)}">${pvFormatted.html}</span>
          <span class="engine-line-chevron">⌄</span>
        `;
      item.addEventListener('mouseenter', () => {
        if (line.pvUci?.[0]) {
          state.previewArrowUci = line.pvUci[0];
          refreshBoardArrowsOnly();
        }
      });
      item.addEventListener('mouseleave', () => {
        if (state.previewArrowUci) {
          state.previewArrowUci = null;
          refreshBoardArrowsOnly();
        }
      });
      item.addEventListener('click', () => {
        state.previewArrowUci = null;
        if (line.pvUci?.[0]) {
          executeUserMoveOnBoard(line.pvUci[0]);
        }
      });
      els.engineLinesList.appendChild(item);
    }
  }

  function updateEvalGraphCursors() {
    if (!state.parsedGame || state.parsedGame.moves.length === 0) return;
    const x = ((state.currentPly / state.parsedGame.moves.length) * 400).toFixed(1);
    for (const svgEl of [els.evalGraphSvg, els.moveByMoveGraphSvg]) {
      const line = svgEl?.querySelector('.eval-cursor-line');
      if (line) {
        line.setAttribute('x1', x);
        line.setAttribute('x2', x);
      }
    }
  }

  function stopLiveAnalysis() {
    state.liveAnalysisFen = null;
    if (state.enginePool) state.enginePool.stopLive();
    if (els.liveEngineDot) els.liveEngineDot.classList.add('hidden');
  }

  function shouldStreamLiveEvalForCurrentView() {
    if (state.isAnalyzing || state.playEngineActive || !state.enginePool) return false;
    if (state.activeTab === 'moves') return true;
    // Also stream live deepening on the Eval Bar in Review tab (Overview, Pre-Analysis, or Move-by-Move)
    // whenever Unlimited (∞) or a custom Eval Bar depth was chosen.
    if (isUnlimitedDepthOption(state.settings.evalBarDepth) || state.evalBarManualLive) {
      return true;
    }
    return false;
  }

  function triggerLiveAnalysisIfNeeded(fen) {
    if (!shouldStreamLiveEvalForCurrentView() || !fen) {
      stopLiveAnalysis();
      return;
    }
    const unlimited = isUnlimitedDepthOption(state.settings.evalBarDepth);
    const liveDepth = unlimited
      ? 'infinite'
      : (parseInt(state.settings.evalBarDepth, 10) || 18);
    if (!unlimited && state.liveAnalysisFen === fen && state.liveAnalysisEval && state.liveAnalysisEval.depth >= liveDepth) {
      return;
    }
    state.liveAnalysisFen = fen;
    state.liveAnalysisEval = null;
    if (els.liveEngineDot) els.liveEngineDot.classList.remove('hidden');
    updateEvalDepthChip(0, true);

    state.enginePool.analyzeLive(
      fen,
      {
        depth: liveDepth,
        depthUnit: 'moves',
        multiPv: state.settings.multiPv || 3,
        maxTimeMs: unlimited ? 300000 : Math.max(state.settings.maxTimeMs || 12000, liveDepth * 2400)
      },
      (evalRes, isDone) => {
        if (!shouldStreamLiveEvalForCurrentView() || getDisplayedFen() !== fen) return;
        state.liveAnalysisEval = evalRes;
        if (els.liveEngineDot) els.liveEngineDot.classList.toggle('hidden', isDone);
        if (els.engineStatusPill && state.enginePool) {
          els.engineStatusPill.textContent = state.enginePool.engineLabel;
        }
        const dm = toDisplayMoveDepth(evalRes, 0);
        updateEvalBar(evalRes.cp, evalRes.mate, evalRes.wdl, {
          depth: dm.moves,
          plies: dm.plies,
          thinking: !isDone
        });
        renderEngineLines(evalRes.pvLines, dm.moves, fen, dm);
        refreshBoardArrowsOnly();
      }
    );
  }

  async function updateTablebasePanel(fenOverride = null) {
    const fen = fenOverride || getDisplayedFen();
    if (!TablebaseModule || !TablebaseModule.isTablebasePosition(fen)) {
      if (els.tablebasePanelWrap) els.tablebasePanelWrap.classList.add('hidden');
      if (els.coachTbPill) els.coachTbPill.classList.add('hidden');
      return;
    }

    const tb = await TablebaseModule.probeTablebase(fen);
    if (getDisplayedFen() !== fen) return;
    if (!tb) {
      if (els.tablebasePanelWrap) els.tablebasePanelWrap.classList.add('hidden');
      if (els.coachTbPill) els.coachTbPill.classList.add('hidden');
      return;
    }

    if (els.coachTbPill) {
      els.coachTbPill.textContent = `TB: ${tb.headline}`;
      els.coachTbPill.classList.remove('hidden');
    }

    if (els.tablebasePanelWrap && els.tablebaseHeadline && els.tablebaseMovesBody) {
      els.tablebasePanelWrap.classList.remove('hidden');
      els.tablebaseHeadline.textContent = tb.headline;
      els.tablebaseHeadline.className = `tb-headline-pill ${tb.tier}`;
      els.tablebaseMovesBody.innerHTML = '';
      const turn = tb.sideToMove || 'w';
      for (const mv of tb.moves.slice(0, 6)) {
        const row = document.createElement('div');
        row.className = 'tb-move-row';
        const tierCls = mv.moverScore >= 2 ? 'win' : mv.moverScore <= -2 ? 'loss' : '';
        row.innerHTML = `
          <span>${formatSanWithFigurineHtml(mv.san, turn)}</span>
          <span class="tb-move-badge ${tierCls}">${escapeHtml(mv.badge)}</span>
        `;
        row.addEventListener('click', () => playExplorerMove(mv.uci || mv.san));
        els.tablebaseMovesBody.appendChild(row);
      }
    }
  }

  function formatCompactCount(n) {
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
    return String(n);
  }

  function renderExplorerWdlBarHtml(w, d, b) {
    const total = Math.max(1, w + d + b);
    const wPct = Math.round((w / total) * 100);
    const bPct = Math.round((b / total) * 100);
    const dPct = Math.max(0, 100 - wPct - bPct);
    const wTxt = wPct >= 18 ? `${wPct}%` : '';
    const dTxt = dPct >= 20 ? `${dPct}%` : '';
    const bTxt = bPct >= 18 ? `${bPct}%` : '';
    return `
      <span class="explorer-seg-w" style="width:${wPct}%">${wTxt}</span>
      <span class="explorer-seg-d" style="width:${dPct}%">${dTxt}</span>
      <span class="explorer-seg-b" style="width:${bPct}%">${bTxt}</span>
    `;
  }

  function playExplorerMove(uciOrSan) {
    if (!uciOrSan) return;
    if (!state.variationFen && state.parsedGame) {
      const nextMainMove = state.parsedGame.moves[state.currentPly];
      if (nextMainMove && (nextMainMove.uci === uciOrSan || nextMainMove.san === uciOrSan)) {
        goToPly(state.currentPly + 1, false);
        return;
      }
    }
    const fen = getDisplayedFen();
    const g = new ChessGame(fen);
    const res = g.move(uciOrSan);
    if (res && res.uci) {
      executeUserMoveOnBoard(res.uci);
    }
  }

  async function updateOpeningExplorer() {
    if (!state.explorerOpen || !els.openingExplorerBody) return;
    const fen = getDisplayedFen();
    const turn = (fen.split(' ')[1] === 'b') ? 'b' : 'w';
    const sanSeq =
      !state.variationFen && state.parsedGame
        ? state.parsedGame.moves.slice(0, state.currentPly).map((m) => m.san)
        : [];
    const localBook = !state.variationFen ? getBookContinuations(sanSeq) : [];

    const renderLocalFallback = (note) => {
      if (els.explorerSourceLabel) els.explorerSourceLabel.textContent = 'Local ECO Opening Book';
      if (els.explorerGamesCount) els.explorerGamesCount.textContent = note || `${localBook.length} book moves`;
      if (els.explorerTotalBar) els.explorerTotalBar.classList.add('hidden');
      if (localBook.length === 0) {
        els.openingExplorerBody.innerHTML =
          '<div class="explorer-empty">Out of ECO book — Stockfish 19 Lite lines shown above.</div>';
        return;
      }
      els.openingExplorerBody.innerHTML = '';
      for (const item of localBook) {
        const row = document.createElement('div');
        row.className = 'explorer-row book-only';
        row.innerHTML = `
          <span class="explorer-move-san">${formatSanWithFigurineHtml(item.san, turn)}</span>
          <span class="eco-tag">${escapeHtml(item.eco)}</span>
          <span class="explorer-opening-sub" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
        `;
        row.addEventListener('click', () => playExplorerMove(item.san));
        els.openingExplorerBody.appendChild(row);
      }
    };

    const renderMastersData = (data) => {
      const total = (data.white || 0) + (data.draws || 0) + (data.black || 0);
      if (!total || !Array.isArray(data.moves) || data.moves.length === 0) {
        renderLocalFallback(localBook.length ? `${localBook.length} book moves` : 'Out of book');
        return;
      }
      if (els.explorerSourceLabel) els.explorerSourceLabel.textContent = 'Lichess Masters DB';
      if (els.explorerGamesCount) els.explorerGamesCount.textContent = `${total.toLocaleString()} games`;
      if (els.explorerTotalBar) {
        els.explorerTotalBar.innerHTML = renderExplorerWdlBarHtml(data.white || 0, data.draws || 0, data.black || 0);
        els.explorerTotalBar.classList.remove('hidden');
      }
      els.openingExplorerBody.innerHTML = '';
      for (const mv of data.moves.slice(0, 6)) {
        const mTotal = (mv.white || 0) + (mv.draws || 0) + (mv.black || 0);
        const row = document.createElement('div');
        row.className = 'explorer-row';
        row.title = mv.opening?.name ? `${mv.san} — ${mv.opening.name}` : mv.san;
        row.innerHTML = `
          <span class="explorer-move-san">${formatSanWithFigurineHtml(mv.san, turn)}</span>
          <span class="explorer-move-count">${formatCompactCount(mTotal)}</span>
          <div class="explorer-wdl-bar">${renderExplorerWdlBarHtml(mv.white || 0, mv.draws || 0, mv.black || 0)}</div>
        `;
        row.addEventListener('click', () => playExplorerMove(mv.uci || mv.san));
        els.openingExplorerBody.appendChild(row);
      }
    };

    if (explorerCache.has(fen)) {
      renderMastersData(explorerCache.get(fen));
      return;
    }

    renderLocalFallback(localBook.length ? 'Loading Masters...' : 'Checking Masters...');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const resp = await fetch(
        `https://explorer.lichess.ovh/masters?fen=${encodeURIComponent(fen)}&moves=6&topGames=0`,
        { signal: ctrl.signal }
      );
      clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      explorerCache.set(fen, json);
      if (getDisplayedFen() === fen && state.explorerOpen) {
        renderMastersData(json);
      }
    } catch {
      clearTimeout(timer);
      if (getDisplayedFen() === fen && state.explorerOpen) {
        renderLocalFallback(localBook.length ? `${localBook.length} book moves` : 'Offline ECO book');
      }
    }
  }

  let lastCoachMood = null;
  function setCoachMood(mood = 'neutral') {
    if (!els.coachAvatar || typeof getCoachAvatarSvg !== 'function') return;
    if (lastCoachMood === mood) return;
    lastCoachMood = mood;
    els.coachAvatar.innerHTML = getCoachAvatarSvg(mood);
  }

  function updateCurrentMovePanel() {
    if (!state.parsedGame) return;

    const activeAnalyzed = state.currentPly > 0 ? state.reviewReport?.moves?.[state.currentPly - 1] : null;
    const opening = activeAnalyzed?.opening || state.reviewReport?.summary?.opening;
    if (opening) {
      els.openingEco.textContent = opening.eco || 'A00';
      els.openingEco.classList.toggle('hidden', !opening.eco || opening.eco === 'A00');
      els.openingName.textContent = opening.name || 'Starting Position';
    }
    if (els.openingLeftBookPill) {
      const lastBookPly = state.reviewReport?.summary?.lastBookPly || 0;
      const isLeftBook = !state.variationFen && lastBookPly > 0 && state.currentPly === lastBookPly + 1;
      els.openingLeftBookPill.classList.toggle('hidden', !isLeftBook);
    }
    if (state.explorerOpen) {
      updateOpeningExplorer();
    }

    renderHorizontalMoveStrip();
    updateEvalGraphCursors();

    const curFen = getDisplayedFen();
    updateTablebasePanel(curFen);

    if (state.reviewSubView === 'overview' && state.reviewReport) {
      const curEval = activeAnalyzed
        ? activeAnalyzed.evalAfter
        : state.reviewReport.startEval || { cp: 20, mate: null, wdl: null, pvLines: [] };
      const curDm = toDisplayMoveDepth(curEval, state.settings.depth || 8);
      updateEvalBar(curEval.cp, curEval.mate, curEval.wdl, {
        depth: curDm.moves,
        plies: curDm.plies,
        thinking: false
      });
      const userAcc = state.reviewReport.summary.accuracy[personalSide(state.rawPayload, state.accountName)];
      setCoachMood(userAcc >= 82 ? 'positive' : 'neutral');
      els.coachBadgeIcon.innerHTML = '';
      els.coachHeadline.textContent = 'Game Review';
      els.coachEvalPill.textContent = `${state.reviewReport.summary.accuracy.w.toFixed(1)}% vs ${state.reviewReport.summary.accuracy.b.toFixed(1)}%`;
      els.coachText.textContent = buildOverviewCoachSummaryText();
      els.btnFollowUp.disabled = true;
      els.btnRetryMove.disabled = true;
      renderEngineLines(curEval.pvLines || [], curDm.moves, curFen, curDm);
    } else if (state.currentPly === 0) {
      const startEval = state.reviewReport?.startEval || { cp: 20, mate: null, wdl: null, pvLines: [] };
      const startDm = toDisplayMoveDepth(startEval, state.settings.depth || 8);
      updateEvalBar(startEval.cp, startEval.mate, startEval.wdl, {
        depth: startDm.moves,
        plies: startDm.plies,
        thinking: state.isAnalyzing
      });
      setCoachMood('neutral');
      els.coachBadgeIcon.innerHTML = '';
      els.coachHeadline.textContent = state.reviewReport ? 'Start' : 'Ready';
      els.coachEvalPill.textContent = state.reviewReport ? formatEvalLabel(startEval.cp, startEval.mate) : (state.parsedGame.result || '*');
      els.coachText.textContent = state.isAnalyzing
        ? 'Analyzing game...'
        : state.reviewReport
          ? 'Use ← / → or click Next Key Move.'
          : 'Click Run Game Review or switch to Analysis.';
      els.btnFollowUp.disabled = true;
      els.btnRetryMove.disabled = true;
      if (state.activeTab !== 'moves') {
        renderEngineLines(startEval.pvLines || [], startDm.moves, curFen, startDm);
      }
    } else if (activeAnalyzed) {
      const activeDm = toDisplayMoveDepth(activeAnalyzed.evalAfter, state.settings.depth || 8);
      updateEvalBar(activeAnalyzed.evalAfter.cp, activeAnalyzed.evalAfter.mate, activeAnalyzed.evalAfter.wdl, {
        depth: activeDm.moves,
        plies: activeDm.plies,
        thinking: false
      });
      const clsKey = activeAnalyzed.classification.key;
      if (['brilliant', 'great', 'best'].includes(clsKey)) setCoachMood('positive');
      else if (['inaccuracy', 'mistake', 'miss', 'blunder'].includes(clsKey)) setCoachMood('critical');
      else setCoachMood('neutral');

      els.coachBadgeIcon.innerHTML = getClassificationBadgeSvg(clsKey, 24);
      els.coachHeadline.textContent = activeAnalyzed.coach.headline;
      els.coachEvalPill.textContent = activeAnalyzed.evalLabel;
      els.coachText.textContent = activeAnalyzed.coach.text;

      els.btnFollowUp.disabled = !(activeAnalyzed.coach.followUpUci?.length > 0);
      els.btnRetryMove.disabled = !['inaccuracy', 'mistake', 'miss', 'blunder'].includes(clsKey);

      if (state.activeTab !== 'moves') {
        renderEngineLines(activeAnalyzed.evalAfter.pvLines || [], activeDm.moves, curFen, activeDm);
      }
    } else {
      const rawMove = state.parsedGame.moves[state.currentPly - 1];
      setCoachMood('neutral');
      els.coachBadgeIcon.innerHTML = '';
      els.coachHeadline.textContent = `${rawMove.moveNumber}.${rawMove.color === 'b' ? '..' : ''} ${rawMove.san}`;
      els.coachEvalPill.textContent = state.isAnalyzing ? '...' : (state.parsedGame.result || '*');
      els.coachText.textContent = state.isAnalyzing
        ? 'Analyzing game...'
        : 'Click Run Game Review to grade moves.';
      els.btnFollowUp.disabled = true;
      els.btnRetryMove.disabled = true;
    }

    if (els.btnPlayVsEngine) {
      els.btnPlayVsEngine.disabled = !state.parsedGame || state.isAnalyzing;
    }
    if (els.btnAnalysisPlayVsEngine) {
      els.btnAnalysisPlayVsEngine.disabled = !state.parsedGame || state.isAnalyzing;
    }

    if (!state.variationFen && shouldStreamLiveEvalForCurrentView()) {
      triggerLiveAnalysisIfNeeded(curFen);
    } else if (!state.variationFen) {
      stopLiveAnalysis();
    }

    document.querySelectorAll('.move-cell').forEach((cell) => {
      const isAct = Number(cell.dataset.ply) === state.currentPly;
      cell.classList.toggle('active', isAct);
      if (isAct && cell.offsetParent !== null) {
        cell.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  /* -------------------- 1:1 Chess.com Report Summary & Moves List -------------------- */

  function phaseAccuracyToBadgeKey(acc) {
    if (acc === null || acc === undefined) return null;
    if (acc >= 92) return 'best';
    if (acc >= 82) return 'excellent';
    if (acc >= 70) return 'good';
    if (acc >= 58) return 'inaccuracy';
    if (acc >= 45) return 'mistake';
    return 'blunder';
  }

  function renderEvalArcSvg(svgEl, moves, mode = 'eval', tooltipEl = null) {
    if (!svgEl) return;
    const width = 400;
    const height = 80;
    const total = Math.max(1, moves.length);
    const curX = ((state.currentPly || 0) / total) * width;

    if (mode === 'time') {
      const maxSec = Math.max(
        5,
        ...moves.map((m) => (typeof m.timeSpentSec === 'number' ? m.timeSpentSec : 0))
      );
      const barW = Math.max(2, (width / total) - 1);
      let bars = '';
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const sec = typeof m.timeSpentSec === 'number' ? m.timeSpentSec : 0;
        const barH = Math.min(height / 2 - 4, (sec / maxSec) * (height / 2 - 4));
        const x = (i / total) * width;
        const isW = m.color === 'w';
        const y = isW ? height / 2 - barH : height / 2;
        const fill = isW ? '#f0f0f0' : '#85827e';
        bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, barH).toFixed(1)}" fill="${fill}" rx="1" />`;
      }
      svgEl.innerHTML = `
        <rect x="0" y="0" width="${width}" height="${height}" fill="#35322f" />
        <line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" stroke="rgba(255,255,255,0.18)" stroke-width="1" />
        ${bars}
        <line class="eval-hover-line" x1="0" y1="0" x2="0" y2="${height}" stroke="rgba(255,255,255,0.35)" stroke-width="1" stroke-dasharray="2,2" opacity="0" />
        <line class="eval-cursor-line" x1="${curX.toFixed(1)}" y1="0" x2="${curX.toFixed(1)}" y2="${height}" stroke="#81b64c" stroke-width="2" />
      `;
    } else {
      const pts = [[0, height / 2]];
      for (let i = 0; i < moves.length; i++) {
        const x = ((i + 1) / total) * width;
        const y = (1 - moves[i].whiteWinProb) * (height - 8) + 4;
        pts.push([x, y]);
      }

      const curve = typeof buildMonotoneEvalSvgPath === 'function'
        ? buildMonotoneEvalSvgPath(pts, width, height)
        : null;

      let markers = '';
      for (let i = 0; i < moves.length; i++) {
        const k = moves[i].classification.key;
        if (['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(k)) {
          const [cx, cy] = pts[i + 1];
          markers += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.4" fill="${moves[i].classification.color}" stroke="#262421" stroke-width="1.2" data-ply="${moves[i].ply}" />`;
        }
      }

      const areaMarkup = curve && curve.areaPath
        ? `<path d="${curve.areaPath}" fill="var(--clgr-eval-white, #ffffff)" />`
        : `<polygon points="0,${height} ${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} ${width},${height}" fill="var(--clgr-eval-white, #ffffff)" />`;
      const lineMarkup = curve && curve.linePath
        ? `<path d="${curve.linePath}" fill="none" stroke="#c8c6c3" stroke-width="1.25" stroke-linejoin="round" />`
        : '';

      svgEl.innerHTML = `
        <rect x="0" y="0" width="${width}" height="${height}" fill="var(--clgr-eval-black, #403d39)" />
        ${areaMarkup}
        ${lineMarkup}
        <line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" stroke="#8c8a88" stroke-opacity="0.52" stroke-width="1" />
        <line class="eval-hover-line" x1="0" y1="0" x2="0" y2="${height}" stroke="rgba(255,255,255,0.45)" stroke-width="1" stroke-dasharray="2,2" opacity="0" />
        <line class="eval-cursor-line" x1="${curX.toFixed(1)}" y1="0" x2="${curX.toFixed(1)}" y2="${height}" stroke="#81b64c" stroke-width="2" />
        ${markers}
      `;
    }

    svgEl.onclick = (ev) => {
      const rect = svgEl.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const targetPly = Math.round(ratio * moves.length);
      goToPly(targetPly, true);
    };

    const hoverLine = svgEl.querySelector('.eval-hover-line');
    svgEl.onmousemove = (ev) => {
      if (!moves.length) return;
      const rect = svgEl.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const hx = (ratio * width).toFixed(1);
      if (hoverLine) {
        hoverLine.setAttribute('x1', hx);
        hoverLine.setAttribute('x2', hx);
        hoverLine.setAttribute('opacity', '1');
      }
      if (tooltipEl) {
        const idx = Math.max(0, Math.min(moves.length - 1, Math.round(ratio * moves.length) - 1));
        const m = moves[idx];
        if (!m) return;
        const prefix = m.color === 'w' ? `${m.moveNumber}.` : `${m.moveNumber}...`;
        const winPct = Math.round((m.whiteWinProb || 0.5) * 100);
        const timeStr = typeof m.timeSpentSec === 'number' ? ` · ${m.timeSpentSec.toFixed(1)}s` : '';
        tooltipEl.textContent = `${prefix} ${m.san} (${m.classification.label}) · ${m.evalLabel} · ${winPct}% W${timeStr}`;
        tooltipEl.classList.remove('hidden');
      }
    };
    svgEl.onmouseleave = () => {
      if (hoverLine) hoverLine.setAttribute('opacity', '0');
      if (tooltipEl) tooltipEl.classList.add('hidden');
    };
  }

  function renderClockReport() {
    const report = document.getElementById('clock-report');
    const limit = Number(document.getElementById('clock-threshold').value);
    const { w, b } = window.AnalyzerModule.clockPressure(state.reviewReport?.moves || [], limit);
    const visible = Boolean(w.timed + b.timed);
    report.classList.toggle('hidden', !visible);
    if (!visible) return;
    const count = w.errors.length + b.errors.length;
    document.getElementById('clock-summary').textContent =
      count + (count === 1 ? ' error' : ' errors') + ' at ' + limit + 's or less';
    const rows = document.getElementById('clock-rows');
    rows.replaceChildren();
    for (const [label, row] of [['White', w], ['Black', b]]) {
      if (!row.timed) continue;
      const line = document.createElement('div');
      line.className = 'clock-line';
      line.textContent = label + '  ·  ' + row.low + ' of ' + row.timed + ' timed moves under pressure';
      rows.append(line);
      for (const { move, seconds } of row.errors) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'clock-jump';
        btn.textContent = move.moveNumber + (move.color === 'w' ? '. ' : '... ') + move.san +
          '  ·  ' + move.classification.label + '  ·  ' + Number(seconds.toFixed(1)) + 's';
        btn.onclick = () => goToPly(move.ply, true);
        rows.append(btn);
      }
    }
  }

  function renderReportCard() {
    if (!state.reviewReport) return;
    if (els.preAnalysisCard) els.preAnalysisCard.classList.add('hidden');
    if (els.overviewEvalGraphWrap) els.overviewEvalGraphWrap.classList.remove('hidden');
    if (els.gameOverviewResultsCard) els.gameOverviewResultsCard.classList.remove('hidden');

    const { summary, moves } = state.reviewReport;
    const headers = state.parsedGame.headers;
    const p = state.rawPayload?.players || {};
    const res = state.parsedGame.result || '*';

    els.resultBadge.textContent = res;
    els.repWhiteName.textContent = p.white?.username || headers.White || 'White';
    els.repBlackName.textContent = p.black?.username || headers.Black || 'Black';
    els.repWhiteAcc.textContent = summary.accuracy.w.toFixed(1);
    els.repBlackAcc.textContent = summary.accuracy.b.toFixed(1);
    els.repWhiteElo.textContent = summary.estimatedRating.w;
    els.repBlackElo.textContent = summary.estimatedRating.b;

    if (els.repWhitePct && summary.percentile?.w) {
      els.repWhitePct.textContent = summary.percentile.w.label;
      els.repWhitePct.className = `percentile-pill tier-${summary.percentile.w.tier}`;
      els.repWhitePct.title = `Better than ${summary.percentile.w.percentile}% of games at this rating bracket`;
    }
    if (els.repBlackPct && summary.percentile?.b) {
      els.repBlackPct.textContent = summary.percentile.b.label;
      els.repBlackPct.className = `percentile-pill tier-${summary.percentile.b.tier}`;
      els.repBlackPct.title = `Better than ${summary.percentile.b.percentile}% of games at this rating bracket`;
    }

    setAvatarContent(els.repWhiteAvatar, p.white?.avatar, els.repWhiteName.textContent, 'w');
    setAvatarContent(els.repBlackAvatar, p.black?.avatar, els.repBlackName.textContent, 'b');

    els.repWhiteAvatar.classList.toggle('overview-avatar-winner', res === '1-0');
    els.repBlackAvatar.classList.toggle('overview-avatar-winner', res === '0-1');

    if (els.evalGraphModeBar) {
      els.evalGraphModeBar.classList.toggle('hidden', !summary.hasClockData);
      if (!summary.hasClockData) state.graphMode = 'eval';
    }
    renderEvalArcSvg(els.evalGraphSvg, moves, state.graphMode, els.evalGraphTooltip);
    renderEvalArcSvg(els.moveByMoveGraphSvg, moves, 'eval', null);
    renderClockReport();

    // Practice Mistakes Drill Button & Share/Re-run visibility
    const mistakePlies = getUserMistakePlies();
    if (els.btnDrillMistakes) {
      els.btnDrillMistakes.classList.toggle('hidden', mistakePlies.length === 0);
      if (els.btnDrillMistakesLabel) {
        els.btnDrillMistakesLabel.textContent = `Practice (${mistakePlies.length})`;
      }
    }
    if (els.overviewSubActions) {
      els.overviewSubActions.classList.remove('hidden');
    }

    // Official Chess.com row order: Book is 3rd (right below Great, above Best), and 0 counts keep their classification color
    const order = ['brilliant', 'great', 'book', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'];
    els.classificationTable.innerHTML = '';
    for (const key of order) {
      const cls = CLASSIFICATIONS[key];
      const wCount = summary.counts.w[key] || 0;
      const bCount = summary.counts.b[key] || 0;
      const row = document.createElement('div');
      row.className = 'cls-row';
      row.innerHTML = `
        <span class="cls-label">${cls.label}</span>
        <span class="cls-count-w" style="color:${cls.color}">${wCount}</span>
        <span class="cls-icon-cell">${getClassificationBadgeSvg(key, 24)}</span>
        <span class="cls-count-b" style="color:${cls.color}">${bCount}</span>
      `;
      row.addEventListener('click', () => jumpToClassification(key));
      els.classificationTable.appendChild(row);
    }

    const renderPhaseCell = (val) => {
      if (val === null || val === undefined) return '—';
      const bKey = phaseAccuracyToBadgeKey(val);
      const icon = bKey ? getClassificationBadgeSvg(bKey, 20) : '';
      return `${icon}<span>${val.toFixed(1)}%</span>`;
    };

    els.phaseGrid.innerHTML = `
      <div class="phase-row3">
        <span class="phase-label">Opening</span>
        <span class="phase-val">${renderPhaseCell(summary.phases.w.opening)}</span>
        <span class="phase-val">${renderPhaseCell(summary.phases.b.opening)}</span>
      </div>
      <div class="phase-row3">
        <span class="phase-label">Middlegame</span>
        <span class="phase-val">${renderPhaseCell(summary.phases.w.middlegame)}</span>
        <span class="phase-val">${renderPhaseCell(summary.phases.b.middlegame)}</span>
      </div>
      <div class="phase-row3">
        <span class="phase-label">Endgame</span>
        <span class="phase-val">${renderPhaseCell(summary.phases.w.endgame)}</span>
        <span class="phase-val">${renderPhaseCell(summary.phases.b.endgame)}</span>
      </div>
    `;
  }

  function renderMovesListInto(containerEl, switchSubViewOnClick = false) {
    if (!containerEl || !state.parsedGame) return;
    const moves = state.reviewReport?.moves || state.parsedGame.moves;
    containerEl.innerHTML = '';

    for (let i = 0; i < moves.length; i += 2) {
      const wMove = moves[i];
      const bMove = moves[i + 1];
      const row = document.createElement('div');
      row.className = 'move-pair-row';

      const buildCell = (m) => {
        if (!m) return '<div></div>';
        const badge = m.classification
          ? getClassificationBadgeSvg(m.classification.key, 16)
          : '';
        const timeTag =
          typeof m.timeSpentSec === 'number' && m.timeSpentSec > 0
            ? `<span class="move-time-tag">${m.timeSpentSec < 10 ? m.timeSpentSec.toFixed(1) : Math.round(m.timeSpentSec)}s</span>`
            : '';
        return `
          <div class="move-cell${state.currentPly === m.ply ? ' active' : ''}" data-ply="${m.ply}">
            <span class="move-cell-left">${formatSanWithFigurineHtml(m.san, m.color)}${timeTag}</span>
            <span class="move-cell-eval">${badge}</span>
          </div>
        `;
      };

      row.innerHTML = `
        <div class="move-num">${wMove.moveNumber}.</div>
        ${buildCell(wMove)}
        ${buildCell(bMove)}
      `;
      row.querySelectorAll('.move-cell').forEach((cell) => {
        cell.addEventListener('click', () => goToPly(Number(cell.dataset.ply), switchSubViewOnClick));
      });
      containerEl.appendChild(row);
    }
  }

  function renderMovesList() {
    renderMovesListInto(els.reviewMovesList, true);
    renderMovesListInto(els.movesList, false);
  }

  /* -------------------- Navigation & Playback -------------------- */

  function goToPly(ply, switchToMoveByMove = false) {
    if (!state.parsedGame) return;
    state.dragFromSq = null;
    stopFollowUp();
    clearUserDrawings();
    if (state.playEngineActive) exitPlayEngineMode(true);
    if (state.retryMode) exitRetryMode();
    if (state.variationFen) {
      state.variationFen = null;
      state.variationEval = null;
      state.variationLastMove = null;
      els.variationBanner.classList.add('hidden');
    }
    state.selectedSq = null;
    state.legalTargets = [];
    const prevPly = state.currentPly;
    const targetPly = Math.max(0, Math.min(state.parsedGame.moves.length, ply));
    state.currentPly = targetPly;

    if (targetPly === prevPly + 1) {
      queueMoveSlideAnimation(state.parsedGame.moves[targetPly - 1], false);
    } else if (targetPly === prevPly - 1 && prevPly > 0) {
      queueMoveSlideAnimation(state.parsedGame.moves[prevPly - 1], true);
    } else {
      state.pendingSlideAnim = null;
    }

    if (targetPly > 0 && targetPly !== prevPly) {
      const mv = state.parsedGame.moves[targetPly - 1];
      if (mv) {
        const isOpp = state.isFlipped ? mv.color === 'w' : mv.color === 'b';
        const isEnd = targetPly === state.parsedGame.moves.length;
        soundManager.playMove(mv, { isOpponent: isOpp, isGameEnd: isEnd });
      }
    }

    if (switchToMoveByMove && state.activeTab === 'review' && state.reviewSubView !== 'move-by-move') {
      setReviewSubView('move-by-move');
    } else {
      updateCurrentMovePanel();
    }
    renderBoard();
  }

  function jumpToClassification(key) {
    const moves = state.reviewReport?.moves;
    if (!moves) return;
    const after = moves.find((m) => m.ply > state.currentPly && m.classification.key === key);
    const wrapped = after || moves.find((m) => m.classification.key === key);
    if (wrapped) goToPly(wrapped.ply, true);
  }

  function goToNextKeyMove() {
    const keyPlies = state.reviewReport?.summary?.keyMoments || [];
    if (keyPlies.length === 0) {
      goToPly(state.currentPly + 1, true);
      return;
    }
    const nextPly = keyPlies.find((p) => p > state.currentPly) || keyPlies[0];
    goToPly(nextPly, true);
  }

  function startInteractiveReview() {
    if (!state.reviewReport) {
      if (!state.isAnalyzing && state.parsedGame) {
        runCurrentGameAnalysis();
      }
      return;
    }
    setReviewSubView('move-by-move');
    const firstKey = state.reviewReport?.summary?.keyMoments?.[0];
    const targetPly = state.currentPly > 0 ? state.currentPly : (firstKey || Math.min(1, state.parsedGame?.moves?.length || 1));
    goToPly(targetPly, true);
  }

  function updatePrimaryReviewCtaLabel() {
    const btn = document.getElementById('btn-start-review');
    if (!btn) return;
    const span = btn.querySelector('span') || btn;
    if (state.isAnalyzing) {
      span.textContent = 'Analyzing...';
      btn.disabled = true;
    } else if (state.reviewReport) {
      span.textContent = 'Start Review';
      btn.disabled = false;
    } else {
      span.textContent = 'Run Game Review';
      btn.disabled = false;
    }
  }

  function renderPreAnalysisOverviewCard() {
    if (!state.parsedGame) return;
    const headers = state.parsedGame.headers || {};
    const p = state.rawPayload?.players || {};
    const res = state.parsedGame.result || '*';
    const whiteName = p.white?.username || headers.White || 'White';
    const blackName = p.black?.username || headers.Black || 'Black';
    const whiteRating = p.white?.rating || headers.WhiteElo || '';
    const blackRating = p.black?.rating || headers.BlackElo || '';

    document.getElementById('clock-report').classList.add('hidden');
    if (els.preAnalysisCard) els.preAnalysisCard.classList.remove('hidden');
    if (els.overviewEvalGraphWrap) els.overviewEvalGraphWrap.classList.add('hidden');
    if (els.gameOverviewResultsCard) els.gameOverviewResultsCard.classList.add('hidden');

    if (els.preWhiteName) els.preWhiteName.textContent = whiteName;
    if (els.preBlackName) els.preBlackName.textContent = blackName;
    if (els.preWhiteRating) els.preWhiteRating.textContent = whiteRating ? `(${whiteRating})` : '';
    if (els.preBlackRating) els.preBlackRating.textContent = blackRating ? `(${blackRating})` : '';
    if (els.preResultBadge) els.preResultBadge.textContent = res;
    if (els.preMovesCount) {
      const fullMoves = Math.ceil((state.parsedGame.moves?.length || 0) / 2);
      els.preMovesCount.textContent = `${fullMoves} move${fullMoves === 1 ? '' : 's'}`;
    }
    if (els.preWhiteAvatar) {
      setAvatarContent(els.preWhiteAvatar, p.white?.avatar, whiteName, 'w');
      els.preWhiteAvatar.classList.toggle('overview-avatar-winner', res === '1-0');
    }
    if (els.preBlackAvatar) {
      setAvatarContent(els.preBlackAvatar, p.black?.avatar, blackName, 'b');
      els.preBlackAvatar.classList.toggle('overview-avatar-winner', res === '0-1');
    }
    if (els.preEngineTitle) {
      els.preEngineTitle.textContent = state.enginePool?.engineLabel || 'Stockfish 19 Lite';
    }
    if (els.preEngineMeta) {
      const d = state.settings.depth || 16;
      const tCount =
        state.settings.workers === 'auto' || !state.settings.workers
          ? getRecommendedWorkerCount()
          : state.settings.workers;
      els.preEngineMeta.textContent = `Depth ${d} · ${tCount} CPU`;
    }

    if (els.btnDrillMistakes) els.btnDrillMistakes.classList.add('hidden');
    if (els.overviewSubActions) els.overviewSubActions.classList.add('hidden');
  }

  async function loadCachedReport(cacheKey, expectedPlyCount) {
    if (!cacheKey) return null;
    try {
      const data = await storageGet(['cachedReportsBySig']);
      const map = data.cachedReportsBySig;
      if (!map || typeof map !== 'object') return null;
      const entry = map[cacheKey];
      const rep = entry?.report;
      if (!rep || !rep.summary?.accuracy || !Array.isArray(rep.moves)) return null;
      if (expectedPlyCount && rep.moves.length !== expectedPlyCount) return null;
      return rep;
    } catch {
      return null;
    }
  }

  async function saveCachedReport(cacheKey, report) {
    if (!cacheKey || !report) return;
    try {
      const data = await storageGet(['cachedReportsBySig']);
      const existing = data.cachedReportsBySig && typeof data.cachedReportsBySig === 'object'
        ? { ...data.cachedReportsBySig }
        : {};
      existing[cacheKey] = {
        savedAt: Date.now(),
        report
      };
      const sortedKeys = Object.keys(existing).sort(
        (a, b) => (existing[b]?.savedAt || 0) - (existing[a]?.savedAt || 0)
      );
      const pruned = {};
      for (const k of sortedKeys.slice(0, 15)) {
        pruned[k] = existing[k];
      }
      await storageSet({ cachedReportsBySig: pruned });
    } catch {}
  }

  async function savePersonalMistakesFromReport(report) {
    if (!report || typeof extractPersonalMistakePuzzles !== 'function') return;
    try {
      const userColor = personalSide(state.rawPayload, state.accountName);
      if (!userColor) return;
      const players = state.rawPayload?.players || {};
      const extracted = extractPersonalMistakePuzzles(report, userColor, players);
      if (extracted.length === 0) return;

      const data = await storageGet(['myMistakePuzzles']);
      const prevList = Array.isArray(data.myMistakePuzzles) ? data.myMistakePuzzles : [];
      const byId = new Map();
      for (const oldItem of prevList) {
        if (oldItem?.id) byId.set(oldItem.id, oldItem);
      }
      for (const fresh of extracted) {
        const prev = byId.get(fresh.id);
        byId.set(fresh.id, prev ? { ...fresh, solvedCount: prev.solvedCount || 0, lastSolvedAt: prev.lastSolvedAt || 0 } : fresh);
      }
      const getCreatedTs = (item) =>
        item?.meta?.createdAt || (item?.meta?.savedAt ? Date.parse(item.meta.savedAt) : 0) || 0;
      const merged = Array.from(byId.values())
        .sort((a, b) => getCreatedTs(b) - getCreatedTs(a))
        .slice(0, 300);
      await storageSet({ myMistakePuzzles: merged });
    } catch {}
  }

  function cancelCurrentAnalysis() {
    if (!state.isAnalyzing) return;
    state.analysisRunId++;
    state.isAnalyzing = false;
    if (state.enginePool) {
      state.enginePool.terminateAll();
    }
    els.progressWrap.classList.add('hidden');
    updatePrimaryReviewCtaLabel();
    updateCurrentMovePanel();
  }

  async function runCurrentGameAnalysis() {
    if (!state.parsedGame || state.isAnalyzing) return;
    stopLiveAnalysis();
    const runId = ++state.analysisRunId;
    state.isAnalyzing = true;
    updatePrimaryReviewCtaLabel();
    updateCurrentMovePanel();

    els.progressWrap.classList.remove('hidden');
    els.progressFill.style.width = '4%';
    els.progressPct.textContent = '0%';
    els.progressLabel.textContent = 'Initializing engine...';

    try {
      await state.enginePool.init();
      if (runId !== state.analysisRunId) return;
      els.engineStatusPill.textContent = state.enginePool.engineLabel;

      const report = await analyzeFullGame(state.parsedGame, state.enginePool, {
        depth: state.settings.depth || 8,
        depthUnit: 'moves',
        multiPv: state.settings.multiPv || 3,
        maxTimeMs: state.settings.maxTimeMs || 6500,
        onProgress: (done, total, meta) => {
          if (runId !== state.analysisRunId) return;
          const isVerify = meta?.phase === 'verify';
          const ratio = done / Math.max(1, total);
          const pct = isVerify
            ? Math.min(99, Math.round(78 + ratio * 22))
            : Math.min(78, Math.round(8 + ratio * 70));
          els.progressFill.style.width = `${pct}%`;
          els.progressPct.textContent = `${pct}%`;
          const plyHint = meta?.plyDepth ? ` · ${meta.plyDepth}p` : '';
          els.progressLabel.textContent = isVerify
            ? `Verifying key moves (${done}/${total} · d${meta.depth}${plyHint})`
            : `Analyzing (${done}/${total} · d${meta?.depth || state.settings.depth}${plyHint})`;
        }
      });

      if (runId !== state.analysisRunId) return;

      report.analysisDepth = state.settings.depth || 8;
      state.reviewReport = report;
      state.isAnalyzing = false;
      els.progressWrap.classList.add('hidden');
      updatePrimaryReviewCtaLabel();
      renderReportCard();
      renderMovesList();

      const cacheKey = computeReportCacheKey(state.parsedGame, state.settings.depth || 8);
      if (cacheKey) {
        saveCachedReport(cacheKey, report).catch(() => {});
      }
      savePersonalMistakesFromReport(report).catch(() => {});

      if (state.rawPayload && report?.summary) {
        persistAnalyzedSummaryToRecent(state.rawPayload, report.summary).catch(() => {});
      }

      setReviewSubView('overview');
      renderBoard();
    } catch (err) {
      if (runId !== state.analysisRunId) return;
      state.isAnalyzing = false;
      els.progressWrap.classList.add('hidden');
      updatePrimaryReviewCtaLabel();
      els.coachText.textContent = `Analysis stopped: ${err?.message || String(err)}`;
    }
  }

  function toggleAutoPlay() {
    const btn = document.getElementById('btn-play');
    if (state.autoPlayTimer) {
      clearInterval(state.autoPlayTimer);
      state.autoPlayTimer = null;
      btn.innerHTML = PLAY_DOTS_SVG;
      return;
    }
    btn.innerHTML = PAUSE_ICON_SVG;
    state.autoPlayTimer = setInterval(() => {
      if (!state.parsedGame || state.currentPly >= state.parsedGame.moves.length) {
        toggleAutoPlay();
        return;
      }
      goToPly(state.currentPly + 1, true);
    }, 900);
  }

  /* -------------------- Game Loading & Local Analysis -------------------- */

  async function loadAndAnalyzeGame(payload, options = {}) {
    const autoAnalyze = options.autoAnalyze === true;
    if (state.isAnalyzing) cancelCurrentAnalysis();
    exitPlayEngineMode(true);
    stopLiveAnalysis();
    stopFollowUp();
    if (state.autoPlayTimer) toggleAutoPlay();
    els.liveBlockedBanner.classList.add('hidden');

    if (payload.theme && typeof payload.theme === 'object') {
      const isGenericDefault =
        payload.theme.boardTheme === 'green' &&
        (!payload.theme.boardImageUrl || payload.theme.boardImageUrl.includes('/boards/green/')) &&
        state.activeTheme !== 'green';
      if (!isGenericDefault) {
        applySyncedChessComTheme(payload.theme);
      }
    }

    if (payload.orientation === 'black' || payload.theme?.isFlipped === true) {
      state.isFlipped = true;
    } else if (payload.orientation === 'white') {
      state.isFlipped = false;
    }

    let parsed;
    try {
      parsed = parsePgn(payload.pgn);
    } catch (err) {
      els.coachHeadline.textContent = 'Could Not Parse PGN';
      els.coachText.textContent = `Error reading game moves: ${err.message}. Click Games or New to paste the PGN directly.`;
      return;
    }

    if (!parsed.headers.WhiteElo && payload.players?.white?.rating) {
      parsed.headers.WhiteElo = String(payload.players.white.rating);
    }
    if (!parsed.headers.BlackElo && payload.players?.black?.rating) {
      parsed.headers.BlackElo = String(payload.players.black.rating);
    }

    state.rawPayload = payload;
    state.parsedGame = parsed;
    state.reviewReport = null;
    state.currentPly = 0;
    state.dragFromSq = null;
    state.variationFen = null;
    state.variationEval = null;
    state.variationLastMove = null;
    state.retryMode = false;
    state.retrySolved = false;
    state.retryRunId = (state.retryRunId || 0) + 1;
    state.drillActive = false;
    state.drillQueue = [];
    clearUserDrawings();
    els.variationBanner?.classList.add('hidden');
    els.retryBanner?.classList.add('hidden');
    els.drillBanner?.classList.add('hidden');
    closePromotionChooser();
    setReviewSubView('overview');

    const forceReanalyze = options.forceReanalyze === true;
    const cacheKey = !forceReanalyze ? computeReportCacheKey(parsed, state.settings.depth || 8) : '';
    const cachedReport = cacheKey ? await loadCachedReport(cacheKey, parsed.moves.length) : null;

    if (state.rawPayload !== payload) return;
    if (cachedReport) {
      state.reviewReport = cachedReport;
      persistAnalyzedSummaryToRecent(payload, cachedReport.summary).catch(() => {});
      renderReportCard();
      updatePrimaryReviewCtaLabel();
      renderMovesList();
      updateCurrentMovePanel();
      renderBoard();
      return;
    }

    renderPreAnalysisOverviewCard();
    updatePrimaryReviewCtaLabel();
    renderMovesList();
    updateCurrentMovePanel();
    renderBoard();

    if (autoAnalyze) {
      await runCurrentGameAnalysis();
    }
  }

  let localLibraryWriter;
  async function changeLibrary(action, payload, meta) {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage && chrome.runtime?.id) {
      const response = await chrome.runtime.sendMessage({ type: 'UPDATE_REVIEW_LIBRARY', action, payload, meta });
      if (!response?.ok) throw new Error(response?.error || 'Game library unavailable');
      return response.gameId;
    }
    localLibraryWriter ??= createGameLibrary({
      get: storageGet, set: storageSet, remove: storageRemoveKeys,
      getKeys: async () => Object.keys(localStorage).filter((k) => k.startsWith('clgr_')).map((k) => k.slice(5))
    });
    return localLibraryWriter({ action, payload, meta });
  }

  async function persistAnalyzedSummaryToRecent(payload, summary) {
    if (!payload?.pgn || !payload.result || payload.result === '*') return;
    const userColor = personalSide(payload, state.accountName);
    const cachedMeta = {
      cachedAccuracy: { w: summary.accuracy.w, b: summary.accuracy.b },
      cachedRating: { w: summary.estimatedRating.w, b: summary.estimatedRating.b },
      cachedOpening: summary.opening?.name || ''
    };
    const id = await changeLibrary('summary', { ...payload, userColor }, cachedMeta);
    if (id) payload.id = id;
  }

  /* -------------------- Modals & 3-Tab Settings Modal (Picture 3) -------------------- */

  function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  function switchSettingsModalTab(tabKey) {
    document.querySelectorAll('.settings-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.settingsTab === tabKey);
    });
    document.getElementById('settings-panel-engine').classList.toggle('hidden', tabKey !== 'engine');
    document.getElementById('settings-panel-interface').classList.toggle('hidden', tabKey !== 'interface');
    document.getElementById('settings-panel-board').classList.toggle('hidden', tabKey !== 'board');
  }

  function populateWorkersSelect() {
    const hw = getHardwareThreads();
    const rec = getRecommendedWorkerCount();
    const select = document.getElementById('setting-workers');
    const hint = document.getElementById('cpu-threads-hint');
    if (hint) {
      hint.textContent = `(${hw} logical cores detected)`;
    }
    if (!select) return;

    const presets = new Set([1, 2, 3, 4, 6, 8, 12, 16, 24, 32, rec, hw]);
    const saved = Number(state.settings.workers);
    if (Number.isInteger(saved) && saved > 0 && saved <= 32) presets.add(saved);
    const validCounts = Array.from(presets)
      .filter((n) => n >= 1 && (n <= Math.max(16, hw) || n === saved))
      .sort((a, b) => a - b);

    select.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = `Auto (${rec} Threads · Recommended)`;
    select.appendChild(autoOpt);

    for (const n of validCounts) {
      const opt = document.createElement('option');
      opt.value = String(n);
      let suffix = '';
      if (n === hw && hw > 4) suffix = ' (Max CPU)';
      else if (n === rec && n !== hw) suffix = ' (Balanced)';
      opt.textContent = `${n} Thread${n > 1 ? 's' : ''}${suffix}`;
      select.appendChild(opt);
    }
  }

  let initialForm = {};
  function populateSettingsForm() {
    renderThemeModalGrid();
    populateWorkersSelect();
    const nightModeCheckbox = document.getElementById('setting-night-mode');
    if (!state.nightEditor) {
      state.nightEditor = window.createNightEditor(document.getElementById('review-night-editor'), nightModeCheckbox, state.settings);
    } else state.nightEditor.update(state.settings);
    document.getElementById('setting-auto-open').checked =
      state.settings.autoOpenOnFinish === true && state.settings.userExplicitAutoOpen === true;
    document.getElementById('setting-play-sounds').checked =
      state.settings.playSounds !== false;
    const reviewDepth = document.getElementById('setting-depth');
    const depth = String(state.settings.depth || 8);
    if (!Array.from(reviewDepth.options).some(o => o.value === depth)) {
      reviewDepth.add(new Option(depth + ' moves', depth));
    }
    reviewDepth.value = depth;
    document.getElementById('setting-depth-val').textContent = depth;
    const evalDepthEl = document.getElementById('setting-eval-depth');
    if (evalDepthEl) {
      const dStr = isUnlimitedDepthOption(state.settings.evalBarDepth)
        ? 'infinite'
        : String(state.settings.evalBarDepth || 18);
      evalDepthEl.value = Array.from(evalDepthEl.options).some((o) => o.value === dStr) ? dStr : '18';
    }
    const workerVal = state.settings.workers === 'auto' || !state.settings.workers ? 'auto' : String(state.settings.workers);
    const workerSelect = document.getElementById('setting-workers');
    if (workerSelect) {
      workerSelect.value = Array.from(workerSelect.options).some((o) => o.value === workerVal) ? workerVal : 'auto';
    }
    document.getElementById('setting-multipv').value = String(state.settings.multiPv || 3);
    const maxTimeEl = document.getElementById('setting-max-time');
    const desiredMaxTime = String(state.settings.maxTimeMs || 5000);
    maxTimeEl.value = Array.from(maxTimeEl.options).some((o) => o.value === desiredMaxTime) ? desiredMaxTime : '5000';
    document.getElementById('setting-open-mode').value = 'tab';
    initialForm = readSettingsForm();
  }

  function readSettingsForm() {
    const rawWorkers = document.getElementById('setting-workers').value;
    const parsedWorkers = rawWorkers === 'auto' ? 'auto' : (parseInt(rawWorkers, 10) || 'auto');
    const autoOpenChecked = document.getElementById('setting-auto-open').checked;
    const rawEvalDepth = document.getElementById('setting-eval-depth')?.value || '18';
    const parsedEvalDepth = rawEvalDepth === 'infinite' ? 'infinite' : (parseInt(rawEvalDepth, 10) || 18);

    return {
      autoOpenOnFinish: autoOpenChecked,
      userExplicitAutoOpen: autoOpenChecked,
      ...state.nightEditor.read(),
      playSounds: document.getElementById('setting-play-sounds').checked,
      depth: parseInt(document.getElementById('setting-depth').value, 10) || 8,
      evalBarDepth: parsedEvalDepth,
      depthUnit: 'moves',
      workers: parsedWorkers,
      multiPv: parseInt(document.getElementById('setting-multipv').value, 10) || 3,
      maxTimeMs: parseInt(document.getElementById('setting-max-time').value, 10) || 5000,
      openMode: 'tab',
      userExplicitPopupMode: false
    };
  }

  // Refresh clean controls while leaving edits in an open dialog intact.
  function syncSettingsDraft(nextNight, nightChanged) {
    if (!state.nightEditor || document.getElementById('modal-settings').classList.contains('hidden')) return;
    const draft = readSettingsForm();
    const clean = key => draft[key] === initialForm[key];
    if (nightChanged) {
      const merged = { ...nextNight };
      for (const key of Object.keys(merged)) {
        if (!clean(key)) merged[key] = draft[key];
        initialForm[key] = nextNight[key];
      }
      state.nightEditor.update(merged);
    }
    const fields = {
      depth: 'setting-depth', evalBarDepth: 'setting-eval-depth', workers: 'setting-workers',
      multiPv: 'setting-multipv', maxTimeMs: 'setting-max-time', playSounds: 'setting-play-sounds'
    };
    for (const [key, id] of Object.entries(fields)) {
      const value = state.settings[key];
      if (value === initialForm[key]) continue;
      const field = document.getElementById(id);
      if (clean(key)) {
        if (key === 'playSounds') field.checked = value;
        else {
          if (key === 'workers') populateWorkersSelect();
          if (key === 'depth') {
            if (!Array.from(field.options).some(o => o.value === String(value))) {
              field.add(new Option(value + ' moves', String(value)));
            }
            document.getElementById('setting-depth-val').textContent = String(value);
          }
          field.value = String(value);
        }
      }
      initialForm[key] = value;
    }
  }

  async function saveSettingsFromForm(reanalyze = false) {
    const form = readSettingsForm();
    const patch = Object.fromEntries(Object.entries(form).filter(([key, value]) => initialForm[key] !== value));
    const statusEl = document.getElementById('settings-status');
    try {
      if (Object.keys(patch).length) await saveReviewPatch(patch);
    } catch {
      statusEl.textContent = 'Could not save settings. Try again.';
      statusEl.classList.remove('hidden');
      return;
    }
    initialForm = form;
    Object.assign(state.settings, patch);
    syncEvalDepthMenuActive();
    applySyncedChessComTheme(state.lastSyncedThemeObj || {
      boardTheme: state.activeTheme,
      boardImageUrl: state.activeBoardImageUrl,
      pieceSet: state.activePieceSet
    });
    renderBoard();
    soundManager.setEnabled(state.settings.playSounds !== false);
    updateSoundNavButton();
    if (state.enginePool) {
      state.enginePool.setPoolSize(state.settings.workers);
      if (els.engineStatusPill) els.engineStatusPill.textContent = state.enginePool.engineLabel;
    }
    if (!state.reviewReport && state.parsedGame) {
      renderPreAnalysisOverviewCard();
    }
    state.liveAnalysisFen = null;
    updateCurrentMovePanel();
    statusEl.textContent = 'Saved!';
    statusEl.classList.remove('hidden');
    setTimeout(() => statusEl.classList.add('hidden'), 2000);

    if (reanalyze && state.rawPayload) {
      closeModal('modal-settings');
      await loadAndAnalyzeGame(state.rawPayload, { autoAnalyze: true, forceReanalyze: true });
    }
  }

  function openExternalUrlInTab(url) {
    if (!url || !/^https:\/\//i.test(url)) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
        chrome.tabs.create({ url, active: true });
        return;
      }
    } catch {}
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function openGameInLichess(pgnText, statusCallback = null) {
    const cleanPgn = String(pgnText || '').trim();
    if (!cleanPgn) {
      if (statusCallback) statusCallback('No PGN available to export.');
      return;
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 6000) : null;
    try {
      const res = await fetch('https://lichess.org/api/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json'
        },
        body: `pgn=${encodeURIComponent(cleanPgn)}`,
        ...(controller ? { signal: controller.signal } : {})
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data?.url === 'string' && /^https:\/\/lichess\.org\//i.test(data.url)) {
          openExternalUrlInTab(data.url);
          if (statusCallback) statusCallback('Opened in Lichess Analysis!');
          return;
        }
      }
    } catch {} finally {
      if (timer) clearTimeout(timer);
    }

    try {
      await navigator.clipboard.writeText(cleanPgn);
    } catch {}
    openExternalUrlInTab('https://lichess.org/paste');
    if (statusCallback) statusCallback('Copied PGN — paste directly on Lichess!');
  }

  function switchLoadModalTab(tabKey) {
    state.loadModalTab = tabKey === 'import' ? 'import' : 'recent';
    document.querySelectorAll('.load-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.loadTab === state.loadModalTab);
    });
    const recentPanel = document.getElementById('load-panel-recent');
    const importPanel = document.getElementById('load-panel-import');
    if (recentPanel) recentPanel.classList.toggle('hidden', state.loadModalTab !== 'recent');
    if (importPanel) importPanel.classList.toggle('hidden', state.loadModalTab !== 'import');
  }

  function getRecentOutcomeForUser(g) {
    return personalOutcome(g, state.accountName);
  }

  function personalAccuracy(g) {
    const side = personalSide(g, state.accountName);
    return side ? g.cachedAccuracy?.[side] : undefined;
  }

  function formatRecentRelativeTime(iso) {
    if (!iso) return 'Saved game';
    const ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return 'Saved game';
    const mins = Math.floor(ms / 60000);
    if (mins < 2) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(iso).toLocaleDateString();
  }

  async function populateRecentGames(filterText = '', filterMode = state.recentFilter || 'all') {
    state.recentFilter = filterMode || 'all';
    const data = await storageGet(['recentGames']);
    const allList = Array.isArray(data.recentGames) ? data.recentGames : [];
    const wrap = document.getElementById('recent-games-wrap');
    const container = document.getElementById('recent-games-list');
    const statsBar = document.getElementById('recent-stats-bar');
    const emptyState = document.getElementById('recent-empty-state');
    const clearBtn = document.getElementById('btn-clear-recent');
    if (wrap) wrap.classList.remove('hidden');
    if (clearBtn) clearBtn.classList.toggle('hidden', allList.length === 0);

    document.querySelectorAll('.recent-filter-pill').forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.recentFilter === state.recentFilter);
    });

    const reviewed = allList.filter((g) => Number.isFinite(personalAccuracy(g)));
    if (statsBar) {
      if (reviewed.length > 0) {
        const avgAcc = reviewed.reduce((sum, g) => sum + personalAccuracy(g), 0) / reviewed.length;
        statsBar.textContent = `${allList.length} saved · Avg ${avgAcc.toFixed(1)}%`;
      } else {
        statsBar.textContent = `${allList.length} saved`;
      }
    }

    // Render Accuracy Trend Sparkline + Opening Stats Breakdown inside Recent Library
    let insightsEl = document.getElementById('recent-insights-panel');
    if (!insightsEl && wrap && container) {
      insightsEl = document.createElement('div');
      insightsEl.id = 'recent-insights-panel';
      insightsEl.className = 'recent-insights-panel hidden';
      wrap.insertBefore(insightsEl, container);
    }
    if (insightsEl) {
      if (reviewed.length >= 2) {
        const pts = reviewed
          .slice(0, 15)
          .reverse()
          .map(personalAccuracy);
        const minV = Math.max(0, Math.min(...pts) - 5);
        const maxV = Math.min(100, Math.max(...pts) + 5);
        const span = Math.max(10, maxV - minV);
        const w = 180;
        const h = 34;
        const coords = pts.map((v, i) => {
          const x = pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 8) + 4;
          const y = h - 4 - ((v - minV) / span) * (h - 8);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
        const delta = pts[pts.length - 1] - pts[0];
        const deltaStr = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`;
        const trendHtml = `<div class="recent-trend-row"><span class="recent-insight-lbl">Accuracy Trend (${pts.length} games)</span><svg class="recent-spark-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><polyline fill="none" stroke="#81b64c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${coords.join(' ')}"/></svg><span class="recent-trend-delta ${delta >= 0 ? 'up' : 'down'}">${escapeHtml(deltaStr)}</span></div>`;

        const byOpening = new Map();
        for (const g of reviewed) {
          const name = (g.cachedOpening || '').trim();
          if (!name || name === 'Starting Position') continue;
          const shortName = name.split(':')[0].trim();
          const cur = byOpening.get(shortName) || { name: shortName, games: 0, accSum: 0, w: 0, l: 0, d: 0 };
          const acc = personalAccuracy(g);
          cur.games++;
          cur.accSum += acc;
          const out = getRecentOutcomeForUser(g);
          if (out === 'win') cur.w++;
          else if (out === 'loss') cur.l++;
          else if (out === 'draw') cur.d++;
          byOpening.set(shortName, cur);
        }
        const opRows = Array.from(byOpening.values())
          .sort((a, b) => a.accSum / a.games - b.accSum / b.games)
          .slice(0, 4);
        const opHtml = opRows.length
          ? `<div class="recent-openings-list"><span class="recent-insight-lbl">Openings (Lowest Avg. Accuracy First)</span>${opRows
              .map(
                (o) =>
                  `<div class="recent-opening-item"><span class="op-name">${escapeHtml(o.name)}</span><span class="op-meta">${o.w}W/${o.l}L/${o.d}D · <strong>${(o.accSum / o.games).toFixed(1)}%</strong></span></div>`
              )
              .join('')}</div>`
          : '';
        insightsEl.innerHTML = trendHtml + opHtml;
        insightsEl.classList.remove('hidden');
      } else {
        insightsEl.classList.add('hidden');
        insightsEl.innerHTML = '';
      }
    }

    const q = (filterText || '').trim().toLowerCase();
    const filtered = allList.filter((g) => {
      if (state.recentFilter === 'reviewed' && !g.cachedAccuracy) return false;
      const outcome = getRecentOutcomeForUser(g);
      if (state.recentFilter === 'wins' && outcome !== 'win') return false;
      if (state.recentFilter === 'losses' && outcome !== 'loss') return false;
      if (state.recentFilter === 'draws' && outcome !== 'draw') return false;
      if (!q) return true;
      const w = (g.players?.white?.username || '').toLowerCase();
      const b = (g.players?.black?.username || '').toLowerCase();
      const r = (g.result || '').toLowerCase();
      const o = (g.cachedOpening || '').toLowerCase();
      return w.includes(q) || b.includes(q) || r.includes(q) || o.includes(q);
    });

    container.innerHTML = '';
    if (emptyState) {
      emptyState.classList.toggle('hidden', filtered.length > 0);
      emptyState.textContent =
        allList.length === 0
          ? 'No saved games yet. Finish a game on Chess.com or paste a PGN in Import!'
          : 'No saved games match the current filter.';
    }

    for (const g of filtered.slice(0, 30)) {
      const w = g.players?.white?.username || 'White';
      const b = g.players?.black?.username || 'Black';
      const wElo = g.players?.white?.rating ? ` (${g.players.white.rating})` : '';
      const bElo = g.players?.black?.rating ? ` (${g.players.black.rating})` : '';
      const outcome = getRecentOutcomeForUser(g);
      const outcomeCls =
        outcome === 'win' ? 'is-win' : outcome === 'loss' ? 'is-loss' : outcome === 'draw' ? 'is-draw' : '';

      const row = document.createElement('div');
      row.className = 'recent-game-row';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sample-btn';
      const hasValidAcc =
        g.cachedAccuracy && Number.isFinite(g.cachedAccuracy.w) && Number.isFinite(g.cachedAccuracy.b);
      const accHtml = hasValidAcc
        ? `<span class="recent-acc-row"><span class="recent-acc-pill">${g.cachedAccuracy.w.toFixed(1)}% vs ${g.cachedAccuracy.b.toFixed(1)}%</span>${g.cachedOpening ? `<span>${escapeHtml(g.cachedOpening)}</span>` : ''}</span>`
        : g.cachedOpening
          ? `<span class="recent-acc-row"><span>${escapeHtml(g.cachedOpening)}</span></span>`
          : '';
      btn.innerHTML = `<span class="recent-title-line"><span class="recent-result-pill ${outcomeCls}">${escapeHtml(g.result || '*')}</span><strong>${escapeHtml(w)}${escapeHtml(wElo)} vs ${escapeHtml(b)}${escapeHtml(bElo)}</strong></span>${accHtml}<span>${escapeHtml(formatRecentRelativeTime(g.savedAt))}</span>`;
      btn.addEventListener('click', () => {
        closeModal('modal-load');
        loadAndAnalyzeGame(g);
      });

      const liBtn = document.createElement('button');
      liBtn.type = 'button';
      liBtn.className = 'recent-lichess-btn';
      liBtn.title = 'Open game in Lichess Analysis';
      liBtn.textContent = 'Lichess';
      liBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (liBtn.disabled) return;
        liBtn.disabled = true;
        liBtn.textContent = '…';
        try {
          await openGameInLichess(g.pgn);
        } finally {
          liBtn.disabled = false;
          liBtn.textContent = 'Lichess';
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'recent-delete-btn';
      delBtn.title = 'Remove from history';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        await changeLibrary('remove', { id: g.id, savedAt: g.savedAt, pgn: g.pgn });
        populateRecentGames(document.getElementById('recent-search-input')?.value || '', state.recentFilter);
      });

      row.appendChild(btn);
      row.appendChild(liBtn);
      row.appendChild(delBtn);
      container.appendChild(row);
    }
    return allList.length;
  }

  function openExportModal() {
    if (!state.parsedGame) return;
    const fenInput = document.getElementById('export-fen-input');
    const pgnPreview = document.getElementById('export-pgn-preview');
    const statusEl = document.getElementById('export-status');
    if (statusEl) statusEl.classList.add('hidden');
    if (fenInput) fenInput.value = getDisplayedFen();
    if (pgnPreview) {
      pgnPreview.value = state.reviewReport
        ? exportAnnotatedPgn(state.reviewReport, state.rawPayload?.players || {})
        : (state.rawPayload?.pgn || '');
    }
    document.querySelector('label[for="export-pgn-preview"]').textContent = state.reviewReport ? 'Annotated PGN' : 'PGN';
    document.getElementById('btn-copy-annotated-pgn').classList.toggle('hidden', !state.reviewReport);
    document.getElementById('btn-download-summary-png').classList.toggle('hidden', !state.reviewReport);
    document.getElementById('btn-copy-raw-pgn').textContent = state.reviewReport ? 'Copy Raw PGN' : 'Copy PGN';
    document.getElementById('btn-game-recap').hidden =
      !window.canDownloadGameRecap(state.rawPayload, state.parsedGame);
    openModal('modal-export');
  }

  function showExportStatus(msg) {
    const statusEl = document.getElementById('export-status');
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.classList.remove('hidden');
    setTimeout(() => statusEl.classList.add('hidden'), 2400);
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  async function exportSummaryCardPng() {
    if (!state.reviewReport || !state.parsedGame) {
      showExportStatus('Run Game Review first to generate a Summary PNG card.');
      return;
    }

    const { summary, moves } = state.reviewReport;
    const headers = state.parsedGame.headers || {};
    const p = state.rawPayload?.players || {};
    const whiteName = p.white?.username || headers.White || 'White';
    const blackName = p.black?.username || headers.Black || 'Black';
    const whiteRating = p.white?.rating || headers.WhiteElo || '';
    const blackRating = p.black?.rating || headers.BlackElo || '';
    const result = state.parsedGame.result || '*';

    const W = 880;
    const H = 540;
    const dpr = 2;
    const canvas = document.createElement('canvas');
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // Outer background
    ctx.fillStyle = '#262421';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#81b64c';
    ctx.fillRect(0, 0, W, 5);
    ctx.strokeStyle = '#3a3733';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);

    // Header
    ctx.beginPath();
    ctx.arc(36, 36, 13, 0, Math.PI * 2);
    ctx.fillStyle = '#81b64c';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', 36, 37);

    ctx.textAlign = 'left';
    ctx.font = '800 21px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Game Review', 58, 37);

    const openingTxt = summary.opening?.name
      ? `${summary.opening.eco && summary.opening.eco !== 'A00' ? `${summary.opening.eco} · ` : ''}${summary.opening.name}`
      : 'Chess.com Local Game Review';
    ctx.textAlign = 'right';
    ctx.font = '700 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#a8a6a3';
    ctx.fillText(`${openingTxt.slice(0, 52)}  ·  Stockfish 19 Lite NNUE`, W - 28, 37);

    // Left Card: Matchup + Accuracy + Percentiles + Elo + Eval Graph
    drawRoundedRect(ctx, 26, 66, 396, 448, 8);
    ctx.fillStyle = '#1f1e1b';
    ctx.fill();
    ctx.strokeStyle = '#34322e';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Players Row
    ctx.textAlign = 'center';
    ctx.font = '800 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(whiteName.slice(0, 16), 124, 98);
    ctx.fillText(blackName.slice(0, 16), 324, 98);

    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#8b8987';
    ctx.fillText(whiteRating ? `(${whiteRating})` : '', 124, 116);
    ctx.fillText(blackRating ? `(${blackRating})` : '', 324, 116);

    drawRoundedRect(ctx, 194, 86, 60, 28, 5);
    ctx.fillStyle = '#302e2b';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(result, 224, 101);

    // Accuracy Boxes
    drawRoundedRect(ctx, 64, 138, 120, 62, 7);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = '#211f1c';
    ctx.font = '900 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`${summary.accuracy.w.toFixed(1)}%`, 124, 170);

    ctx.fillStyle = '#9e9c99';
    ctx.font = '800 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('ACCURACY', 224, 170);

    drawRoundedRect(ctx, 264, 138, 120, 62, 7);
    ctx.fillStyle = '#312e2b';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(`${summary.accuracy.b.toFixed(1)}%`, 324, 170);

    // Percentile Badges
    const wPctLabel = summary.percentile?.w?.label || '';
    const bPctLabel = summary.percentile?.b?.label || '';
    ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#95c85c';
    ctx.fillText(wPctLabel, 124, 218);
    ctx.fillText(bPctLabel, 324, 218);

    // Game Rating Row
    drawRoundedRect(ctx, 76, 240, 96, 34, 6);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = '#211f1c';
    ctx.font = '900 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(String(summary.estimatedRating.w), 124, 258);

    ctx.fillStyle = '#9e9c99';
    ctx.font = '800 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText('RATING', 224, 258);

    drawRoundedRect(ctx, 276, 240, 96, 34, 6);
    ctx.fillStyle = '#312e2b';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(String(summary.estimatedRating.b), 324, 258);

    // Mini Evaluation Graph (Smooth Cubic Curve on Chess.com #403d39 Charcoal)
    const gx = 44;
    const gy = 296;
    const gw = 360;
    const gh = 198;
    drawRoundedRect(ctx, gx, gy, gw, gh, 6);
    ctx.fillStyle = '#403d39';
    ctx.fill();

    ctx.save();
    drawRoundedRect(ctx, gx, gy, gw, gh, 6);
    ctx.clip();
    const total = Math.max(1, moves.length);
    const pts = [[gx, gy + gh / 2, null]];
    for (let i = 0; i < moves.length; i++) {
      const px = gx + ((i + 1) / total) * gw;
      const py = gy + (1 - (moves[i].whiteWinProb ?? 0.5)) * (gh - 12) + 6;
      pts.push([px, py, moves[i]]);
    }

    ctx.beginPath();
    ctx.moveTo(gx, gy + gh);
    ctx.lineTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const mx = (x0 + x1) * 0.5;
      ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1);
    }
    ctx.lineTo(gx + gw, gy + gh);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(gx, gy + gh / 2);
    ctx.lineTo(gx + gw, gy + gh / 2);
    ctx.strokeStyle = 'rgba(140, 138, 136, 0.52)';
    ctx.lineWidth = 1;
    ctx.stroke();

    for (const [px, py, mv] of pts) {
      if (!mv) continue;
      const k = mv.classification?.key;
      if (['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(k)) {
        ctx.beginPath();
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = mv.classification.color;
        ctx.fill();
        ctx.strokeStyle = '#262421';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
    }
    ctx.restore();

    // Right Card: 10 Move Classifications
    const rx = 440;
    const ry = 66;
    const rw = 414;
    const rh = 448;
    drawRoundedRect(ctx, rx, ry, rw, rh, 8);
    ctx.fillStyle = '#1f1e1b';
    ctx.fill();
    ctx.strokeStyle = '#34322e';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '800 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#9e9c99';
    ctx.textAlign = 'left';
    ctx.fillText('CLASSIFICATION', rx + 22, ry + 28);
    ctx.textAlign = 'center';
    ctx.fillText('WHITE', rx + 232, ry + 28);
    ctx.fillText('BLACK', rx + 358, ry + 28);

    const symbols = {
      brilliant: '!!',
      great: '!',
      book: 'B',
      best: '★',
      excellent: '✓',
      good: '✓',
      inaccuracy: '?!',
      mistake: '?',
      miss: '×',
      blunder: '??'
    };
    const order = ['brilliant', 'great', 'book', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'];
    let rowY = ry + 62;
    for (const key of order) {
      const cls = CLASSIFICATIONS[key];
      const wCount = summary.counts.w[key] || 0;
      const bCount = summary.counts.b[key] || 0;

      ctx.textAlign = 'left';
      ctx.font = '700 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillStyle = '#e2e1df';
      ctx.fillText(cls.label, rx + 22, rowY);

      ctx.textAlign = 'center';
      ctx.font = '800 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillStyle = cls.color;
      ctx.fillText(String(wCount), rx + 232, rowY);

      ctx.beginPath();
      ctx.arc(rx + 295, rowY - 1, 11, 0, Math.PI * 2);
      ctx.fillStyle = cls.color;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(symbols[key] || '', rx + 295, rowY);

      ctx.font = '800 15px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillStyle = cls.color;
      ctx.fillText(String(bCount), rx + 358, rowY);

      rowY += 39;
    }

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;

    let copied = false;
    if (navigator.clipboard && typeof window.ClipboardItem === 'function') {
      try {
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
        copied = true;
      } catch {}
    }

    const safeW = whiteName.replace(/[^a-z0-9_-]/gi, '_');
    const safeB = blackName.replace(/[^a-z0-9_-]/gi, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeW}_vs_${safeB}_game_review.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);

    const statusMsg = copied ? 'Copied to clipboard & saved PNG!' : 'Saved Game Review PNG!';
    showExportStatus(statusMsg);
    if (els.btnShareSummaryLabel) {
      const prev = els.btnShareSummaryLabel.textContent;
      els.btnShareSummaryLabel.textContent = copied ? 'Copied & Saved!' : 'Saved PNG!';
      setTimeout(() => {
        els.btnShareSummaryLabel.textContent = prev || 'Share Image';
      }, 2400);
    }
  }

  /* -------------------- Event Binding & Boot -------------------- */

  function bindEvents() {
    const tabReviewBtn = document.getElementById('tab-btn-review');
    const tabMovesBtn = document.getElementById('tab-btn-moves');
    const panelReview = document.getElementById('tab-panel-review');
    const panelMoves = document.getElementById('tab-panel-moves');

    const switchTab = (tab) => {
      stopFollowUp();
      state.activeTab = tab === 'moves' ? 'moves' : 'review';
      const isRev = state.activeTab === 'review';
      tabReviewBtn.classList.toggle('active', isRev);
      tabMovesBtn.classList.toggle('active', !isRev);
      panelReview.classList.toggle('active', isRev);
      panelMoves.classList.toggle('active', !isRev);
      if (isRev) stopLiveAnalysis();
      updateFooterAndHeaderVisibility();
      updateCurrentMovePanel();
      renderBoard();
    };

    tabReviewBtn.addEventListener('click', () => switchTab('review'));
    tabMovesBtn.addEventListener('click', () => switchTab('moves'));

    const headerSwitchAnalysisBtn = document.getElementById('btn-header-switch-analysis');
    if (headerSwitchAnalysisBtn) {
      headerSwitchAnalysisBtn.addEventListener('click', () => switchTab('moves'));
    }

    const preBrowseBtn = document.getElementById('btn-pre-browse');
    if (preBrowseBtn) {
      preBrowseBtn.addEventListener('click', () => switchTab('moves'));
    }

    const preSettingsBtn = document.getElementById('btn-pre-settings');
    if (preSettingsBtn) {
      preSettingsBtn.addEventListener('click', () => {
        populateSettingsForm();
        switchSettingsModalTab('engine');
        openModal('modal-settings');
      });
    }

    window.addEventListener('mousemove', (ev) => {
      if (!state.dragFromSq || !state.dragPieceChar || !els.board) return;
      if (!state.dragMoved) {
        if (Math.hypot(ev.clientX - state.dragStartX, ev.clientY - state.dragStartY) < 4) return;
        state.dragMoved = true;
        const origWrap = els.board.querySelector(`.square[data-sq="${state.dragFromSq}"] .piece-wrap`);
        if (origWrap) origWrap.classList.add('dragging-origin');
        const sqSize = Math.max(36, els.board.clientWidth / 8);
        const ghost = document.createElement('div');
        ghost.className = 'drag-piece-ghost';
        ghost.style.width = `${sqSize}px`;
        ghost.style.height = `${sqSize}px`;
        ghost.innerHTML = getPieceHtml(state.dragPieceChar, state.activePieceUrls);
        document.body.appendChild(ghost);
        state.dragGhostEl = ghost;
      }
      if (state.dragGhostEl) {
        state.dragGhostEl.style.transform = `translate3d(${ev.clientX}px, ${ev.clientY}px, 0) translate(-50%, -50%) scale(1.08)`;
      }
    }, { passive: true });

    window.addEventListener('mouseup', () => {
      state.rightDragFrom = null;
      state.dragFromSq = null;
      state.dragPieceChar = null;
      state.dragMoved = false;
      clearDragGhost();
    });

    if (els.promoOverlay) {
      els.promoOverlay.addEventListener('click', (ev) => {
        if (ev.target === els.promoOverlay) {
          closePromotionChooser();
        }
      });
    }

    if (els.boardWrapper) {
      els.boardWrapper.addEventListener(
        'wheel',
        (ev) => {
          if (!state.parsedGame || state.playEngineActive || document.querySelector('.modal-backdrop:not(.hidden)')) {
            return;
          }
          ev.preventDefault();
          const now = Date.now();
          if (now - state.lastWheelTs < 55) return;
          state.lastWheelTs = now;
          if (ev.deltaY < 0) {
            goToPly(state.currentPly - 1, false);
          } else if (ev.deltaY > 0) {
            goToPly(state.currentPly + 1, false);
          }
        },
        { passive: false }
      );
    }

    // Eval Bar Live Depth Chip & Popover Menu (including Unlimited ∞)
    const toggleEvalDepthMenu = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (els.evalDepthMenu) {
        syncEvalDepthMenuActive();
        els.evalDepthMenu.classList.toggle('hidden');
      }
    };
    if (els.evalDepthChip) els.evalDepthChip.addEventListener('click', toggleEvalDepthMenu);
    if (els.evalBar) els.evalBar.addEventListener('click', toggleEvalDepthMenu);
    if (els.evalDepthMenu) {
      els.evalDepthMenu.querySelectorAll('.eval-depth-opt').forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const raw = btn.dataset.depth;
          const nextD = raw === 'infinite' ? 'infinite' : (parseInt(raw, 10) || 18);
          state.settings.evalBarDepth = nextD;
          state.settings.depthUnit = 'moves';
          state.evalBarManualLive = true;
          els.evalDepthMenu.classList.add('hidden');
          syncEvalDepthMenuActive();
          updateEvalDepthChip(0, true);
          await saveReviewPatch({ evalBarDepth: nextD });
          state.liveAnalysisFen = null;
          state.liveAnalysisEval = null;
          if (state.variationFen) {
            updateCurrentMovePanel();
            triggerLiveAnalysisIfNeeded(state.variationFen);
          } else {
            if (state.activeTab === 'review' && state.reviewSubView === 'overview' && state.reviewReport) {
              setReviewSubView('move-by-move');
            }
            updateCurrentMovePanel();
            triggerLiveAnalysisIfNeeded(getDisplayedFen());
          }
        });
      });
      if (els.evalBestMoveToggle) {
        els.evalBestMoveToggle.addEventListener('click', async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const nextVal = state.settings.showBestMove === false;
          state.settings.showBestMove = nextVal;
          syncEvalDepthMenuActive();
          if (els.evalDepthMenu) els.evalDepthMenu.classList.add('hidden');
          renderBoard();
          await saveReviewPatch({ showBestMove: nextVal });
        });
      }
    }
    document.addEventListener('click', (ev) => {
      if (els.evalDepthMenu && !els.evalDepthMenu.classList.contains('hidden')) {
        if (!els.evalBarWrap?.contains(ev.target)) {
          els.evalDepthMenu.classList.add('hidden');
        }
      }
    });

    const toggleExplorer = (ev) => {
      if (ev) ev.stopPropagation();
      state.explorerOpen = !state.explorerOpen;
      if (els.openingExplorerWrap) {
        els.openingExplorerWrap.classList.toggle('hidden', !state.explorerOpen);
      }
      const btn = document.getElementById('btn-toggle-explorer');
      if (btn) btn.classList.toggle('active', state.explorerOpen);
      if (state.explorerOpen) {
        updateOpeningExplorer();
      }
    };
    const btnToggleExplorer = document.getElementById('btn-toggle-explorer');
    if (btnToggleExplorer) btnToggleExplorer.addEventListener('click', toggleExplorer);
    const openingBar = document.getElementById('analysis-opening-bar');
    if (openingBar) openingBar.addEventListener('click', toggleExplorer);

    const btnShareSummary = document.getElementById('btn-share-summary-img');
    if (btnShareSummary) btnShareSummary.addEventListener('click', exportSummaryCardPng);
    const btnOverviewLichess = document.getElementById('btn-overview-lichess');
    if (btnOverviewLichess) {
      btnOverviewLichess.addEventListener('click', async () => {
        if (btnOverviewLichess.disabled) return;
        const label = document.getElementById('btn-overview-lichess-label');
        const pgnText = state.reviewReport
          ? exportAnnotatedPgn(state.reviewReport, state.rawPayload?.players || {})
          : (state.rawPayload?.pgn || '');
        if (!pgnText) return;
        btnOverviewLichess.disabled = true;
        if (label) label.textContent = 'Opening...';
        try {
          await openGameInLichess(pgnText, (msg) => {
            if (label) {
              label.textContent = msg.includes('Copied') ? 'Copied!' : 'Opened!';
              setTimeout(() => { label.textContent = 'Lichess'; }, 2200);
            }
          });
        } finally {
          btnOverviewLichess.disabled = false;
        }
      });
    }
    const btnDownloadSummaryPng = document.getElementById('btn-download-summary-png');
    if (btnDownloadSummaryPng) btnDownloadSummaryPng.addEventListener('click', exportSummaryCardPng);
    const btnOpenLichess = document.getElementById('btn-open-lichess');
    if (btnOpenLichess) {
      btnOpenLichess.addEventListener('click', async () => {
        if (btnOpenLichess.disabled) return;
        const pgnText =
          document.getElementById('export-pgn-preview')?.value ||
          (state.reviewReport ? exportAnnotatedPgn(state.reviewReport, state.rawPayload?.players || {}) : state.rawPayload?.pgn || '');
        btnOpenLichess.disabled = true;
        try {
          await openGameInLichess(pgnText, showExportStatus);
        } finally {
          btnOpenLichess.disabled = false;
        }
      });
    }
    const btnRerunReview = document.getElementById('btn-rerun-review');
    if (btnRerunReview) {
      btnRerunReview.addEventListener('click', () => {
        if (state.rawPayload && !state.isAnalyzing) {
          loadAndAnalyzeGame(state.rawPayload, { autoAnalyze: true, forceReanalyze: true });
        }
      });
    }

    const togglePhasesBtn = document.getElementById('btn-toggle-phases');
    if (togglePhasesBtn) {
      togglePhasesBtn.addEventListener('click', () => {
        const isHidden = els.phaseGrid.classList.toggle('hidden');
        togglePhasesBtn.classList.toggle('expanded', !isHidden);
      });
    }

    document.getElementById('nav-review-btn').addEventListener('click', () => {
      if (state.activeTab !== 'review') {
        switchTab('review');
      } else {
        setReviewSubView(state.reviewSubView === 'overview' ? 'move-by-move' : 'overview');
      }
    });

    const openLoadGamesModal = async (forceTab = null) => {
      state.clearRecentArmedUntil = 0;
      const clearBtnEl = document.getElementById('btn-clear-recent');
      if (clearBtnEl) {
        clearBtnEl.textContent = 'Clear All';
        clearBtnEl.classList.remove('is-confirm');
      }
      const searchVal = document.getElementById('recent-search-input')?.value || '';
      const count = await populateRecentGames(searchVal, state.recentFilter || 'all');
      const targetTab = forceTab || (count > 0 ? 'recent' : 'import');
      switchLoadModalTab(targetTab);
      openModal('modal-load');
    };
    document.getElementById('nav-load-btn').addEventListener('click', () => void openLoadGamesModal());
    document.getElementById('btn-bottom-new').addEventListener('click', () => void openLoadGamesModal());
    document.getElementById('btn-edit-pgn').addEventListener('click', () => void openLoadGamesModal('import'));
    const btnHeaderLibrary = document.getElementById('btn-header-library');
    if (btnHeaderLibrary) btnHeaderLibrary.addEventListener('click', () => void openLoadGamesModal('recent'));
    const btnPreLibrary = document.getElementById('btn-pre-library');
    if (btnPreLibrary) btnPreLibrary.addEventListener('click', () => void openLoadGamesModal('recent'));

    document.querySelectorAll('.load-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchLoadModalTab(btn.dataset.loadTab));
    });
    document.querySelectorAll('.recent-filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const searchVal = document.getElementById('recent-search-input')?.value || '';
        void populateRecentGames(searchVal, pill.dataset.recentFilter || 'all');
      });
    });
    const btnClearRecent = document.getElementById('btn-clear-recent');
    if (btnClearRecent) {
      btnClearRecent.addEventListener('click', async () => {
        const now = Date.now();
        if (now > state.clearRecentArmedUntil) {
          state.clearRecentArmedUntil = now + 4000;
          btnClearRecent.textContent = 'Confirm Clear?';
          btnClearRecent.classList.add('is-confirm');
          setTimeout(() => {
            if (Date.now() >= state.clearRecentArmedUntil) {
              btnClearRecent.textContent = 'Clear All';
              btnClearRecent.classList.remove('is-confirm');
            }
          }, 4100);
          return;
        }
        state.clearRecentArmedUntil = 0;
        btnClearRecent.textContent = 'Clear All';
        btnClearRecent.classList.remove('is-confirm');
        await changeLibrary('clear');
        void populateRecentGames('', state.recentFilter);
      });
    }

    document.getElementById('nav-flip-btn').addEventListener('click', () => {
      state.isFlipped = !state.isFlipped;
      renderBoard();
      if (state.liveAnalysisEval && state.activeTab === 'moves') {
        updateEvalBar(state.liveAnalysisEval.cp, state.liveAnalysisEval.mate, state.liveAnalysisEval.wdl);
      } else if (state.reviewReport?.moves?.[state.currentPly - 1]) {
        const m = state.reviewReport.moves[state.currentPly - 1];
        updateEvalBar(m.evalAfter.cp, m.evalAfter.mate, m.evalAfter.wdl);
      } else {
        const startEval = state.reviewReport?.startEval || { cp: 20, mate: null, wdl: null };
        updateEvalBar(startEval.cp, startEval.mate, startEval.wdl);
      }
    });

    document.getElementById('nav-sound-btn').addEventListener('click', async () => {
      state.settings.playSounds = !(state.settings.playSounds !== false);
      soundManager.setEnabled(state.settings.playSounds);
      updateSoundNavButton();
      if (state.settings.playSounds) {
        soundManager.play('move-self');
      }
      await saveReviewPatch({ playSounds: state.settings.playSounds });
    });

    document.getElementById('nav-export-btn').addEventListener('click', openExportModal);
    document.getElementById('btn-game-recap').addEventListener('click', async event => {
      const button = event.currentTarget;
      if (button.hidden || button.disabled) return;
      button.disabled = true;
      try {
        await window.downloadGameRecap(state.rawPayload);
        showExportStatus('Game recap saved as PNG.');
      } catch {
        showExportStatus('Could not export this game recap.');
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById('nav-shortcuts-btn').addEventListener('click', () => openModal('modal-shortcuts'));

    document.getElementById('btn-copy-fen').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(getDisplayedFen());
        showExportStatus('Current FEN copied to clipboard!');
      } catch {}
    });

    document.getElementById('btn-copy-annotated-pgn').addEventListener('click', async () => {
      const text = document.getElementById('export-pgn-preview')?.value || '';
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        showExportStatus('Annotated PGN copied to clipboard!');
      } catch {}
    });

    document.getElementById('btn-copy-raw-pgn').addEventListener('click', async () => {
      const raw = state.rawPayload?.pgn || '';
      if (!raw) return;
      try {
        await navigator.clipboard.writeText(raw);
        showExportStatus('Raw PGN copied to clipboard!');
      } catch {}
    });

    document.getElementById('btn-download-pgn').addEventListener('click', () => {
      const text = document.getElementById('export-pgn-preview')?.value || state.rawPayload?.pgn || '';
      if (!text) return;
      const w = (state.parsedGame?.headers?.White || 'White').replace(/[^a-z0-9_-]/gi, '_');
      const b = (state.parsedGame?.headers?.Black || 'Black').replace(/[^a-z0-9_-]/gi, '_');
      const blob = new Blob([text], { type: 'application/x-chess-pgn;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${w}_vs_${b}${state.reviewReport ? "_reviewed" : ""}.pgn`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showExportStatus(state.reviewReport ? 'Downloaded annotated PGN.' : 'Downloaded PGN.');
    });

    const recentSearch = document.getElementById('recent-search-input');
    if (recentSearch) {
      recentSearch.addEventListener('input', (e) => populateRecentGames(e.target.value, state.recentFilter));
    }

    // Eval / Move-Time Graph Mode Toggle
    const setGraphMode = (mode) => {
      state.graphMode = mode === 'time' ? 'time' : 'eval';
      document.getElementById('btn-graph-mode-eval').classList.toggle('active', state.graphMode === 'eval');
      document.getElementById('btn-graph-mode-time').classList.toggle('active', state.graphMode === 'time');
      if (state.reviewReport?.moves) {
        renderEvalArcSvg(els.evalGraphSvg, state.reviewReport.moves, state.graphMode, els.evalGraphTooltip);
      }
    };
    document.getElementById('btn-graph-mode-eval').addEventListener('click', () => setGraphMode('eval'));
    document.getElementById('btn-graph-mode-time').addEventListener('click', () => setGraphMode('time'));

    // Practice Mistakes Drill Controls
    document.getElementById('btn-drill-mistakes').addEventListener('click', startMistakeDrill);
    document.getElementById('btn-drill-next').addEventListener('click', () => loadDrillStep(state.drillIndex + 1));
    document.getElementById('btn-exit-drill').addEventListener('click', exitRetryMode);

    const openSettingsModal = (defaultTab = 'engine') => {
      populateSettingsForm();
      switchSettingsModalTab(defaultTab);
      openModal('modal-settings');
    };
    document.getElementById('nav-settings-btn').addEventListener('click', () => openSettingsModal('engine'));
    document.getElementById('btn-inline-settings').addEventListener('click', () => openSettingsModal('engine'));

    document.querySelectorAll('.settings-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchSettingsModalTab(btn.dataset.settingsTab));
    });

    // Overview <-> Move-by-Move Flow Controls
    document.getElementById('btn-start-review').addEventListener('click', startInteractiveReview);
    document.getElementById('btn-back-to-overview').addEventListener('click', () => setReviewSubView('overview'));
    document.getElementById('btn-header-back').addEventListener('click', () => setReviewSubView('overview'));

    // Playback Controls
    document.getElementById('btn-next-key').addEventListener('click', goToNextKeyMove);
    document.getElementById('btn-next-big').addEventListener('click', () => goToPly(state.currentPly + 1, true));
    document.getElementById('btn-first').addEventListener('click', () => goToPly(0, true));
    document.getElementById('btn-prev').addEventListener('click', () => goToPly(state.currentPly - 1, true));
    document.getElementById('btn-play').addEventListener('click', toggleAutoPlay);
    document.getElementById('btn-next').addEventListener('click', () => goToPly(state.currentPly + 1, true));
    document.getElementById('btn-last').addEventListener('click', () =>
      goToPly(state.parsedGame ? state.parsedGame.moves.length : 0, true)
    );

    // Coach Buttons
    els.btnFollowUp.addEventListener('click', toggleFollowUp);
    els.btnRetryMove.addEventListener('click', () => {
      const analyzed = state.reviewReport?.moves?.[state.currentPly - 1];
      if (!analyzed) return;
      stopFollowUp();
      state.retryRunId++;
      state.retryMode = true;
      state.retryTargetPly = analyzed.ply;
      state.retryShowBestMove = false;
      state.retrySolved = false;
      state.variationFen = analyzed.fenBefore;
      state.variationLastMove = null;
      els.retryBanner.classList.remove('hidden');
      els.retryMessage.textContent = `Find a better move for ${analyzed.color === 'w' ? 'White' : 'Black'}!`;
      renderBoard();
    });
    const btnRetryBestMove = document.getElementById('btn-retry-best-move');
    if (btnRetryBestMove) btnRetryBestMove.addEventListener('click', showRetryBestMove);
    document.getElementById('btn-exit-retry').addEventListener('click', exitRetryMode);
    document.getElementById('btn-back-to-game').addEventListener('click', exitVariationMode);
    document.getElementById('btn-cancel-analysis').addEventListener('click', cancelCurrentAnalysis);

    // Play vs Stockfish Controls
    if (els.btnPlayVsEngine) els.btnPlayVsEngine.addEventListener('click', startPlayVsEngine);
    if (els.btnAnalysisPlayVsEngine) els.btnAnalysisPlayVsEngine.addEventListener('click', startPlayVsEngine);
    if (els.playEngineLevel) {
      els.playEngineLevel.addEventListener('change', (e) => {
        state.playEngineLevel = e.target.value || 'club';
      });
    }
    if (els.btnPlayEngineUndo) els.btnPlayEngineUndo.addEventListener('click', undoPlayEngineTurn);
    if (els.btnPlayEngineHint) els.btnPlayEngineHint.addEventListener('click', () => void requestPlayEngineHint());
    if (els.btnPlayEngineSwap) els.btnPlayEngineSwap.addEventListener('click', swapPlayEngineSide);
    if (els.btnPlayEngineReset) els.btnPlayEngineReset.addEventListener('click', resetPlayEngineSession);
    if (els.btnExitPlayEngine) els.btnExitPlayEngine.addEventListener('click', () => exitPlayEngineMode(false));

    // Load PGN & Samples
    document.getElementById('btn-import-pgn').addEventListener('click', () => {
      const raw = document.getElementById('pgn-input').value.trim();
      const errEl = document.getElementById('pgn-error');
      errEl.classList.add('hidden');
      try {
        const parsed = parsePgn(raw);
        if (!['1-0', '0-1', '1/2-1/2'].includes(parsed.result)) {
          throw new Error('Anti-cheat rule: Only finished games (1-0, 0-1, or 1/2-1/2) can be analyzed.');
        }
        closeModal('modal-load');
        loadAndAnalyzeGame({
          isFinished: true,
          result: parsed.result,
          pgn: raw,
          players: {
            white: { username: parsed.headers.White || 'White', rating: parsed.headers.WhiteElo || '' },
            black: { username: parsed.headers.Black || 'Black', rating: parsed.headers.BlackElo || '' }
          },
          theme: {
            boardTheme: state.activeTheme,
            boardImageUrl: state.activeBoardImageUrl,
            pieceSet: state.activePieceSet,
            pieceUrls: state.syncedPieceUrls
          },
          orientation: 'white'
        }, { autoAnalyze: true });
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });

    document.querySelectorAll('.sample-btn[data-sample]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = SAMPLE_GAMES[btn.dataset.sample];
        if (!s) return;
        const parsed = parsePgn(s.pgn);
        closeModal('modal-load');
        loadAndAnalyzeGame({
          isFinished: true,
          result: parsed.result,
          pgn: s.pgn,
          players: {
            white: { username: parsed.headers.White || 'White', rating: parsed.headers.WhiteElo || '' },
            black: { username: parsed.headers.Black || 'Black', rating: parsed.headers.BlackElo || '' }
          },
          theme: {
            boardTheme: state.activeTheme,
            boardImageUrl: state.activeBoardImageUrl,
            pieceSet: state.activePieceSet,
            pieceUrls: state.syncedPieceUrls
          },
          orientation: 'white'
        });
      });
    });

    // Settings
    document.getElementById('setting-depth').addEventListener('change', (e) => {
      document.getElementById('setting-depth-val').textContent = e.target.value;
    });
    document.getElementById('btn-save-settings').addEventListener('click', () => saveSettingsFromForm(false));
    document.getElementById('btn-reanalyze').addEventListener('click', () => saveSettingsFromForm(true));

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const lower = e.key.toLowerCase();
      if (e.key === 'Escape') {
        state.dragFromSq = null;
        document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
        closePromotionChooser();
        clearUserDrawings();
        if (state.playEngineActive) exitPlayEngineMode(false);
        else if (state.retryMode) exitRetryMode();
        else if (state.variationFen) {
          state.variationFen = null;
          state.variationEval = null;
          state.variationLastMove = null;
          els.variationBanner?.classList.add('hidden');
          updateCurrentMovePanel();
          renderBoard();
        }
        return;
      }
      if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
      if (state.playEngineActive && ['ArrowLeft', 'ArrowRight', 'Home', 'End', ' ', 'k', 'r', 's'].includes(lower === ' ' ? ' ' : (e.key.length === 1 ? lower : e.key))) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          undoPlayEngineTurn();
        }
        return;
      }
      if (['1', '2', '3'].includes(e.key) && state.activeTab === 'moves' && !state.playEngineActive) {
        const lineBtns = document.querySelectorAll('#engine-lines-list .engine-line-row');
        const idx = parseInt(e.key, 10) - 1;
        if (lineBtns[idx]) {
          e.preventDefault();
          lineBtns[idx].click();
          return;
        }
      }
      if (e.key === 'ArrowLeft') { e.preventDefault(); goToPly(state.currentPly - 1, true); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); goToPly(state.currentPly + 1, true); }
      else if (e.key === 'Home') { e.preventDefault(); goToPly(0, true); }
      else if (e.key === 'End') {
        e.preventDefault();
        goToPly(state.parsedGame ? state.parsedGame.moves.length : 0, true);
      } else if (e.key === ' ') {
        e.preventDefault();
        toggleAutoPlay();
      } else if (lower === 'f') {
        document.getElementById('nav-flip-btn').click();
      } else if (lower === 'm') {
        document.getElementById('nav-sound-btn').click();
      } else if (lower === 'a') {
        switchTab(state.activeTab === 'review' ? 'moves' : 'review');
      } else if (lower === 'k') {
        goToNextKeyMove();
      } else if ((lower === 'b' || lower === 'h') && state.retryMode) {
        showRetryBestMove();
      } else if (lower === 'r' && !els.btnRetryMove.disabled) {
        els.btnRetryMove.click();
      } else if (lower === 'p' && state.parsedGame && !state.isAnalyzing) {
        if (state.playEngineActive) exitPlayEngineMode(false);
        else startPlayVsEngine();
      } else if (lower === 's' && !els.btnFollowUp.disabled) {
        els.btnFollowUp.click();
      } else if (e.key === '?') {
        openModal('modal-shortcuts');
      }
    });

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.lastSyncedTheme?.newValue) {
          applySyncedChessComTheme(changes.lastSyncedTheme.newValue);
          renderBoard();
        }
        if (changes.clgrLoggedInUser) {
          state.accountName = changes.clgrLoggedInUser.newValue || '';
          void populateRecentGames(document.getElementById('recent-search-input')?.value || '', state.recentFilter);
        }
        if (changes.reviewSettings?.newValue) {
          const nextSettings = normalizeReviewSettingsDepth(changes.reviewSettings.newValue);
          const sound = nextSettings.playSounds !== false;
          if (sound !== state.settings.playSounds) {
            state.settings.playSounds = sound;
            soundManager.setEnabled(sound);
            updateSoundNavButton();
          }
          state.settings.depth = nextSettings.depth;
          if (nextSettings.evalBarDepth !== state.settings.evalBarDepth) {
            state.settings.evalBarDepth = nextSettings.evalBarDepth;
            syncEvalDepthMenuActive();
          }
          for (const key of ['multiPv', 'maxTimeMs', 'autoOpenOnFinish', 'userExplicitAutoOpen']) {
            if (Object.hasOwn(nextSettings, key)) state.settings[key] = nextSettings[key];
          }
          const prevShowBest = state.settings.showBestMove !== false;
          const nextShowBest = nextSettings.showBestMove !== false;
          if (prevShowBest !== nextShowBest) {
            state.settings.showBestMove = nextShowBest;
            syncEvalDepthMenuActive();
            renderBoard();
          }
          if (nextSettings.workers && nextSettings.workers !== state.settings.workers) {
            state.settings.workers = nextSettings.workers;
            if (state.enginePool) state.enginePool.setPoolSize(nextSettings.workers);
          }
          const nextNight = window.CLGRNight.options(nextSettings);
          const nightChanged = Object.keys(nextNight).some(key => state.settings[key] !== nextNight[key]);
          syncSettingsDraft(nextNight, nightChanged);
          if (nightChanged) {
            Object.assign(state.settings, nextNight);
            applySyncedChessComTheme(state.lastSyncedThemeObj || {
              boardTheme: state.activeTheme,
              boardImageUrl: state.activeBoardImageUrl,
              pieceSet: state.activePieceSet
            });
            renderBoard();
          }
        }
      });
    }
  }

  async function initApp() {
    bindEvents();
    document.getElementById('clock-threshold').addEventListener('change', renderClockReport);
    const stored = await storageGet(['reviewSettings', 'latestGame', 'lastSyncedTheme', 'clgrLoggedInUser']);
    state.accountName = stored.clgrLoggedInUser || '';
    if (stored.reviewSettings) {
      state.settings = {
        ...state.settings,
        ...normalizeReviewSettingsDepth(stored.reviewSettings),
        openMode: 'tab'
      };
      if (state.settings.userExplicitAutoOpen !== true) {
        state.settings.autoOpenOnFinish = false;
      }
    }

    if (stored.lastSyncedTheme) {
      applySyncedChessComTheme(stored.lastSyncedTheme);
    } else {
      applySyncedChessComTheme({
        boardTheme: state.settings.boardTheme || 'green',
        pieceSet: state.settings.pieceSet || 'neo',
        soundTheme: state.settings.soundTheme || 'default'
      });
    }

    state.enginePool = new EnginePool({
      stockfishPath: 'lib/stockfish-19-lite-single.js',
      workers: state.settings.workers
    });
    syncEvalDepthMenuActive();
    updateEvalDepthChip(state.settings.depth || 8, false);
    state.enginePool.init().then(() => {
      const preTitle = document.getElementById('pre-engine-title');
      if (preTitle) preTitle.textContent = state.enginePool.engineLabel;
      if (els.engineStatusPill) els.engineStatusPill.textContent = state.enginePool.engineLabel;
    }).catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const status = params.get('status');
    if (status === 'live_blocked') {
      els.liveBlockedBanner.classList.remove('hidden');
    }

    const customFen = params.get('fen');
    if (customFen) {
      try {
        const probeGame = new ChessGame(customFen);
        const fenTurn = probeGame.turn === 'b' ? 'black' : 'white';
        const fenPgn = `[Event "Position Analysis"]\n[SetUp "1"]\n[FEN "${customFen}"]\n[Result "*"]\n\n*`;
        await loadAndAnalyzeGame(
          {
            isFinished: true,
            result: '*',
            pgn: fenPgn,
            players: {
              white: { username: 'White', rating: '' },
              black: { username: 'Black', rating: '' }
            },
            theme: stored.lastSyncedTheme || {
              boardTheme: state.activeTheme,
              pieceSet: state.activePieceSet,
              soundTheme: state.activeSoundTheme
            },
            orientation: fenTurn
          },
          { autoAnalyze: false }
        );
        document.getElementById('tab-btn-moves')?.click();
        return;
      } catch {}
    }

    const gameId = params.get('gameId');
    let gamePayload = null;
    if (gameId) {
      const specific = await storageGet([`game_${gameId}`]);
      gamePayload = specific[`game_${gameId}`] || null;
    }
    if (!gameId) {
      gamePayload = stored.latestGame || null;
    }

    const autoAnalyzeParam = params.get('analyze') === '1';

    if (gamePayload && gamePayload.pgn) {
      await loadAndAnalyzeGame(gamePayload, { autoAnalyze: autoAnalyzeParam });
      if (status === 'live_blocked') {
        els.liveBlockedBanner.classList.remove('hidden');
      }
    } else {
      const demo = SAMPLE_GAMES.opera;
      const parsed = parsePgn(demo.pgn);
      await loadAndAnalyzeGame({
        isFinished: true,
        result: parsed.result,
        pgn: demo.pgn,
        players: {
          white: { username: parsed.headers.White, rating: parsed.headers.WhiteElo },
          black: { username: parsed.headers.Black, rating: parsed.headers.BlackElo }
        },
        theme: stored.lastSyncedTheme || {
          boardTheme: state.activeTheme,
          pieceSet: state.activePieceSet,
          soundTheme: state.activeSoundTheme
        },
        orientation: 'white'
      }, { autoAnalyze: false });
      if (status === 'live_blocked') {
        els.liveBlockedBanner.classList.remove('hidden');
      }
    }
  }

  window.addEventListener('beforeunload', () => {
    if (state.enginePool) state.enginePool.terminateAll();
  });

  document.addEventListener('DOMContentLoaded', initApp);
})();
